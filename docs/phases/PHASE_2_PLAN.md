# HireOrbit — Phase 2 Implementation Plan (6 Subphases)

Canonical spec: [HIREORBIT_MASTER_PLAN_V4_2.md](../plan/HIREORBIT_MASTER_PLAN_V4_2.md) (§6, §8.1–8.3, §9.1–9.3, §10.1a, §14.1–14.3, §16.3–16.4, §17 Phase 2)  
Folder layout: [FOLDER_STRUCTURE.md](../FOLDER_STRUCTURE.md) | Decisions: [DEVLOG.md](../DEVLOG.md) | Previous phase: [PHASE_1_PLAN.md](./PHASE_1_PLAN.md)

**Goal:** Automatically capture relevant sent outreach and inbound recruitment emails—including while Chrome is closed—through an independent, revocable `gmail.readonly` adapter without persisting raw email bodies or creating any dependency that breaks Phase 1 when Gmail is disabled.  
**Estimated effort:** 5–7 focused blocks (Checkpoint 2 track after Phase 1 gate sign-off).  
**Status:** All six subphases are implemented and local integrity corrections are verified (2026-12-14). The 99-test PostgreSQL suite passes with zero skips. Live Google OAuth/PubSub and deployed browser-independent execution remain open release gates because no backend deployment/Cloudflare account is configured.

**Execution boundary:** Exactly six subphases, 2.1–2.6. The contracts and checks below belong within those subphases; they do not introduce additional phases. Subphase 2.3 delivers the minimum independent Gmail sync runner/scheduled trigger. Phase 3 extends that runner for Guardian policies and notification delivery.

**Audit corrections delivered (2026-12-14):** Fixed cursor/page-cap loss and large-record replay starvation; generation-safe job completion, lease expiry/renewal and bounded processing; latest-version rule selection with activation evidence; invalid/multiple/DST date handling and separate recruiter promises; Review/request/task reconciliation and guarded undo; role/time-scoped outbound resolution; untargeted OAuth callback fencing; truthful multi-inbox freshness; bounded paginated conversation/request reads; and test-owned scheduler cleanup. A signed Cloudflare trigger and explicit local tick CLI are implemented. See DEVLOG for actual verification and remaining external boundaries.

**UI follow-up delivered (2026-12-14):** Coverage now occupies one settings content column; Gmail controls come first, recognition controls and other sources disclose in place, rule names are readable, and connection controls wrap on narrow screens. Today and application requests show exact deadline times; unmatched Today tasks point to Review instead of `/applications/null`. Production-build browser checks use the real backend with an isolated synthetic account; an earlier canned-data preview was replaced after incomplete Review data caused a crash. No live Google or user account data is used. This does not close the backend or external gates above.

**Prerequisite baseline already in place:**
- **Phase 0:** `gmail.readonly` selected provisionally over `gmail.metadata`; 18-portal presence audit recorded in [DEVLOG.md](../DEVLOG.md); private fixtures stay under gitignored `tests/fixtures/private/`.
- **Phase 1 backend:** Owner-isolated `CaptureEvent`, `SourceReceipt`, `ApplicationEvent`, `ReviewItem`, `ActionTask`, `Job`, `CoverageGap`, `RecognitionRule`, and `RequestKind` schema; `capture/`, `matching/`, `lifecycle/`, `review/`, `tasks/`, `coverage/`, and `audit/` services; Zod Gmail/PubSub/crypto config flags already validated in [env.js](../../server/src/config/env.js); static guardrails banning Gmail send calls, raw mail field logs, and tracked private fixtures in [static-checks.mjs](../../scripts/static-checks.mjs).
- **Phase 1 exit gate complete:** Browser invite acceptance, subsequent login, manual capture, review attachment, undo, interview task creation, snooze/Done, and a verified JSON download passed in an isolated synthetic account. The 66-test PostgreSQL suite passed with zero skips; see [PHASE_1_PLAN.md](./PHASE_1_PLAN.md) and [DEVLOG.md](../DEVLOG.md).
- **Approved frontend baseline:** Architectural / Aspekta, with locally hosted fonts, pearl surfaces, ink controls, underlined navigation, and feature styles built on centralized semantic tokens. Extend this system for Gmail screens.

> **Documentation Rule:** After completing **every phase and subphase**, update `docs/DEVLOG.md`, mark progress in the active phase plan (`docs/phases/`), update `docs/FOLDER_STRUCTURE.md` if layout changed, and update `README.md` whenever status, setup steps, or commands change.

---

## Subphase 2.1 — Phase 2 Database Schema & Token Crypto Vault *(Completed — 2026-12-14)*

**Scope:** Migrate only the tables required for Gmail connections, multi-role threads, typed open requests, and rule preferences, and add authenticated encryption for OAuth refresh tokens.

### Tasks
1. **Token encryption vault (`server/src/shared/crypto.js`):**
   - Add AES-256-GCM encrypt/decrypt helpers backed by `TOKEN_ENCRYPTION_KEY` and `TOKEN_KEY_VERSION`, generating a unique random nonce per write and binding authenticated associated data (AAD) to purpose plus `(userId, connectionId)` for refresh tokens, or purpose plus `(userId, attemptId)` for PKCE material. Ciphertext cannot be swapped across purposes, owners, connections or attempts.
   - Reject decryption on key/context mismatch without exposing secret material in logs or error responses.
2. **Phase 2 Prisma schema (`server/prisma/schema.prisma`):**
   Migrate the Phase 2 models (deferring Phase 4 `ApplicationSnapshot`, Phase 3 `TelegramBinding`/`NotificationDelivery`, and P2 `RuleFeedback`):
   - **Connections:** `IntegrationConnection` (unique provider account per user, `status`, `lastAttemptAt`, `lastSuccessAt`, `lastErrorCode`, `coverageStart`, `expiresAt`) and `GmailConnection` (`connectionId`, `encryptedRefreshToken`, `keyVersion`, opaque-string `historyId`, `watchExpiresAt`, `syncGeneration`, `requestedGeneration`, `processedGeneration`).
   - **Multi-role conversations:** `Conversation` (unique `(userId, connectionId, externalThreadId)`, `lastMessageAt`, `version`—zero raw message text), `ApplicationThread` (many-to-many `(userId, applicationId, conversationId)` with `associationState` and `evidenceEventId`; never dedup by thread ID), and `ConversationRequest` (`userId`, `conversationId`, nullable `applicationId`, `requestKind` via existing `RequestKind` enum: `REPLY_REQUIRED`, `DOCUMENT_REQUIRED`, `ASSESSMENT_REQUIRED`, `INTERVIEW_CONFIRMATION`, `originEventId`, `contactId?`, `state`, `actualDueAt`/`dueDate?`, `timezone`, `promisedDate?`, `resolutionEventId?`, `version`).
   - **Request identity and task linkage:** unique causal request key `(userId, conversationId, originEventId, requestKey)`, with a deterministic non-content `requestKey` distinguishing separately actionable requests, including multiple requests of the same category in one message. Add explicit owner-aware `ActionTask` → `ConversationRequest` linkage. A request can remain conversation-level with no guessed application. Keep actual deadlines, reminder times and promised date precision separate.
   - **OAuth attempts:** a minimal durable `OAuthAttempt` with owner/session binding, unique hashed state, encrypted PKCE verifier, exact redirect URI, expiry, consumed timestamp, and connection generation where applicable. Claim state atomically; never depend on process memory for replay prevention. Purge expired/consumed secret material.
   - **Rule controls:** `AutomationPreference` (unique `(userId, ruleKey)` toggle/config overrides for per-rule kill switches).
   - Maintain mandatory `userId` ownership, owner-aware composite FKs/indexes, and account-deletion cascade behavior.
   - Define bounded receipt retention covering the maximum configured backfill/recovery horizon. Minimal dedup tombstones survive review/audit cleanup; never silently expire unresolved urgent requests. Account deletion removes these records too.
   - Export only allowlisted connection/request/rule metadata; exclude encrypted refresh tokens, access tokens, OAuth state, PKCE verifiers and credential hashes. Extend account deletion to cancel/fence connection work, remove all new owned records and attempt provider revocation outside database transactions; failed revocation must be recorded/disclosed without retaining a locally usable token.
3. **Migration & tests:**
   - Generate and apply migration `phase2_gmail_conversations` against Neon `DIRECT_URL`.
   - Unit test AES-256-GCM encryption/decryption (tamper, wrong AAD/userId, key version mismatch) and test account export/deletion cleanup across the new Phase 2 tables in PostgreSQL.

### Deliverable & Exit Check *(Verified 2026-12-14)*
- [x] AES-256-GCM encrypt/decrypt helpers implemented with random nonces, AAD binding, and key-version checks; zero tokens written to logs.
- [x] Phase 2 Prisma migration (`20261214104600_phase2_gmail_conversations`, with active-mailbox partial unique index) applied cleanly to Neon; `npx prisma migrate status` up to date.
- [x] Owner isolation and Phase 1 account export/deletion still pass cleanly with the new tables present.
- [x] Tests cover nullable application requests, causal uniqueness, task ownership, OAuth attempt expiry/replay, receipt retention, and export exclusion of all token/state/PKCE material. Account deletion fences a simulated in-flight sync and removes the new owned records without touching another owner.

---

## Subphase 2.2 — Gmail OAuth Flow, Revocation & Integration Endpoints *(Completed — 2026-12-14)*

**Scope:** Implement server-side `gmail.readonly` OAuth connect, callback, status, revocation/disconnect, and expiry tracking strictly isolated from core Phase 1 tracking.

### Tasks
1. **Gmail integration boundary (`server/src/modules/integrations/gmail/`):**
   - Separate `gmail.validation.js`, `gmail.controller.js`, `gmail.service.js`, `gmail.routes.js`, and focused API client/OAuth helpers under `integrations/gmail/`.
   - Keep external Google API calls inside `integrations/gmail/`; never import or construct raw mail write/send calls (`gmail.send`, `gmail.compose`, `gmail.modify`).
2. **OAuth 2.0 Authorization Code + PKCE flow:**
   - `POST /api/v1/integrations/gmail/connect` (authenticated + CSRF): mints single-use short-expiry state bound to the authenticated `userId` plus PKCE verifier, returning the Google consent URL configured for `gmail.readonly` (`GOOGLE_CLIENT_ID`, `GOOGLE_REDIRECT_URI`).
   - `GET /api/v1/integrations/gmail/callback`: verifies single-use state, user ownership, exact redirect URI, and Google account identity; encrypts the refresh token via `shared/crypto.js`; creates/updates `IntegrationConnection` + `GmailConnection`; and enqueues initial bounded sync without storing raw access tokens at rest.
   - Bind the attempt to the initiating authenticated owner/session, use the durable 2.1 attempt record for atomic consumption, and perform Google HTTP calls outside DB transactions. Reject account/connection reassignment and stale disconnect generations; an unsuccessful consumed attempt requires a fresh connect flow.
   - Before consent, explain that the grant technically permits reading mailbox messages, while HireOrbit processes only necessary authorized content transiently and stores minimal extracted fields/IDs. Filtered queries do not narrow the OAuth grant. Document retention, disconnect, operator-access limitations and the configured Testing-mode reconnect requirement; verify actual account policy/configuration before enabling consent.
3. **Connection status, disconnect & expiry handling:**
   - `GET /api/v1/integrations/gmail/status` (and extend `coverage/` read state when Gmail is connected): report health, `coverageStart`, `lastSuccessAt`, token expiry warnings (including Google Testing-mode 7-day refresh token expiration), and unresolved gaps.
   - `POST /api/v1/integrations/gmail/:id/sync` (authenticated + CSRF): request bounded reconciliation for the owned connection and return `202` only after its coalesced wake-up is durable.
   - `DELETE /api/v1/integrations/gmail/:id` (authenticated + CSRF): disable/fence the owned connection and invalidate queued work, attempt provider revocation outside DB locks, wipe stored tokens, and report local disconnection separately from confirmed remote revocation. Provider failure must remain visible with safe instructions for removing consent directly; do not claim successful revocation when unavailable. Reconnection uses a new generation and cannot resurrect stale work.
4. **Module enablement & safety checks:**
   - Ensure `GMAIL_ENABLED=false` disables Gmail routes cleanly while all Phase 1 functionality and `/coverage` remain intact.

### Deliverable & Exit Check *(Verified 2026-12-14; mocked Google OAuth HTTP in integration tests)*
- [x] OAuth state/PKCE validation rejects expired, replayed, cross-user, or mismatched-redirect callbacks.
- [x] Disconnect revokes tokens, clears stored credentials, and aborts/fences stale in-flight sync commits.
- [x] Provider revocation failure still disconnects locally, removes credentials, and shows the unresolved remote-revocation result. Concurrent reconnect/callback cannot restore an invalidated generation; denied consent and callbacks without a usable refresh token have explicit recoverable states.
- [x] Integration status surfaces 7-day Testing-mode token expiry warnings and `CoverageGap` states accurately.
- [x] `node scripts/static-checks.mjs` confirms zero Gmail send/compose APIs or raw mail logging.

---

## Subphase 2.3 — Fenced Sync Engine, Cursor Safety, Pub/Sub & Catch-Up *(Completed — 2026-12-14; external cron trigger unverified)*

**Scope:** Build durable mailbox sync leasing, monotonically fenced sync generations, safe `history.list` cursor commits, authenticated Cloud Pub/Sub push ingestion, watch renewal, and a zero-cost scheduled fallback.

### Tasks
1. **Durable sync leasing & generation fencing (`server/src/jobs/`, `modules/integrations/gmail/`):**
   - Claim per-mailbox sync work using short transactions (`FOR UPDATE SKIP LOCKED` + `fenceToken` via `Job`) with bounded retry/backoff and inspectable terminal failure states.
   - Track `requestedGeneration` and `processedGeneration` on `GmailConnection`: snapshot `requestedGeneration` at claim, release DB locks before Google HTTP I/O, and if a newer wake-up arrived during I/O, keep work pending rather than clearing it.
   - Enforce `MAX_SYNC_MESSAGES_PER_RUN` and `MAX_JOBS_PER_TICK` bounds.
2. **Initial bounded sync & `history.list` cursor commit rules:**
   - On first connect, record an initial start boundary and `historyId`, backfill a bounded window (default 14 days / user cap), and replay history from that boundary without leaving a snapshot-to-live gap.
   - Treat Gmail `historyId` values strictly as **opaque numeric strings** (no JS `Number` precision loss).
   - Advance the committed `historyId` cursor **only after** every required message through that boundary has a completed durable disposition. In Phase 2, a failed/unprocessed message holds the recoverable cursor boundary; a pending retry or `CoverageGap` alone is not completed processing. Retry idempotently using `SourceReceipt` provider identity `(userId, connectionId, messageId)`, mapped onto the existing `(userId, sourceKey, externalEventKey)` storage contract. Never overwrite `historyId` directly from a Pub/Sub push or `watch` renewal payload.
   - On expired `historyId` (`404`), run a bounded recovery backfill and persist an explicit `CoverageGap` warning if history fell outside configured caps.
3. **Authenticated Cloud Pub/Sub push & scheduled fallback:**
   - `POST /api/v1/webhooks/gmail/pubsub`: verify Google-signed OIDC/JWT bearer signature, issuer, `PUBSUB_EXPECTED_AUDIENCE`, and `PUBSUB_EXPECTED_SERVICE_ACCOUNT`; map mailbox identity only to authorized owned connections; persist a durable coalesced sync wake-up (`requestedGeneration++` + `Job`) **before returning `2xx`**; return `5xx` so Pub/Sub retries if the durable write fails. Provider authentication replaces session/CSRF authentication for this route only.
   - Daily / pre-expiry Gmail `watch` renewal (within Gmail's 7-day limit) without clobbering the processed cursor.
   - If Pub/Sub push cannot be enabled at ₹0, support bounded 15–30 minute scheduled reconciliation from the protected job tick and surface honest freshness timestamps.
4. **Minimum independent sync runner (delivered here, extended in Phase 3):**
   - Implement `POST /api/v1/internal/jobs/tick` with a dedicated scheduler credential, signed timestamp/nonce, replay rejection, rate limits, bounded work and a non-personal processing summary. Persist heartbeat, retry/failure state and oldest due-work age; release leases safely on shutdown.
   - Wire an approved external zero-cost trigger for mailbox reconciliation and watch renewal, with duplicate ticks harmless and no idle keep-alive behavior. Test browser-closed execution and a missed tick. If no remote trigger is verified, expose local/manual fallback and keep the independent-sync gate explicitly unmet or Gmail disabled.
   - Phase 3 reuses these job leases, fencing, protected tick and trigger for Guardian/Telegram dispatch; do not build a second scheduler. Subphase 2.3 tests sync against a minimal fake message-disposition consumer; real parser/capture processing is connected in 2.5 and verified in 2.6. Test doubles do not count as real Gmail capture readiness.

### Deliverable & Exit Check *(Verified 2026-12-14; mocked Google/PubSub HTTP, Neon PostgreSQL)*
- [x] Concurrent push arriving mid-sync leaves `requestedGeneration > processedGeneration` and triggers a follow-up sync instead of dropping events. *(Regression cases passed against PostgreSQL and deterministic fixtures.)*
- [x] Simulated partial batch failure halts cursor advancement so the next run replays unprocessed message IDs idempotently via `SourceReceipt`.
- [x] Simulated `historyId` `404` triggers bounded recovery sync and records a visible `CoverageGap`.
- [x] Pub/Sub endpoint rejects unauthenticated or wrong-audience/service-account requests and coalesces duplicate push deliveries cleanly.
- [x] Initial snapshot/history overlap and capped/expired recovery retain every in-bound event or an explicit unresolved coverage interval; a pending retry cannot advance the committed cursor. Expired leases fence stale commits and preserve newer requested generations. *(Regression cases passed against PostgreSQL and deterministic fixtures.)*
- [ ] Protected tick rejects missing, forged and replayed credentials; bounds work; recovers a missed run; and records heartbeat/failures. *(Local tick auth, replay rejection, bounds, recovery, lease release, and heartbeat verified on Neon; an external zero-cost cron/Cloudflare Worker trigger independent of local runs has not yet been deployed/verified, so remote independent-sync remains pending/fallback-only.)*

---

## Subphase 2.4 — Transient Email Extractor & Deterministic Rule Parser *(Completed — 2026-12-14)*

**Scope:** Parse candidate Gmail messages purely in memory using manually authored deterministic templates, extracting structured event envelopes and preserving exact vs. ambiguous date semantics.

### Tasks
1. **In-memory MIME & reply-chain extractor (`integrations/gmail/`):**
   - Select one primary body representation (`text/plain` cleanly normalized, falling back to stripped `text/html`), excluding unrelated text attachments.
   - Strip quoted reply threads and signatures where practical so old interview details do not contaminate new message classification.
   - Never persist raw email bodies, raw subjects, or message snippets to database columns, jobs, audits, or logs.
2. **Deterministic recognition rule registry (`server/src/modules/recognition/`):**
   - Implement manually authored, versioned rule objects (`DRAFT -> SHADOW -> ACTIVE -> DISABLED` lifecycle on `RecognitionRule` plus per-rule kill switch via `AutomationPreference`).
   - Author initial rule templates from sanitized personal job-email patterns covering:
     - Outbound: `OUTREACH_SENT`, `FOLLOWUP_SENT` (verifying actual sent message vs. drafts, templates, or bounces).
     - Inbound routine / noise: `APPLICATION_CONFIRMED`, `ACKNOWLEDGMENT`, `BOUNCE`, `OUT_OF_OFFICE`, non-job newsletters/digests.
     - Inbound high-signal: `RECRUITER_REPLY`, `DOCUMENTS_REQUESTED`, `ASSESSMENT_REQUESTED`, `INTERVIEW_INVITED`, `INTERVIEW_RESCHEDULED`, `INTERVIEW_CANCELLED`, `REJECTED`, `OFFER_RECEIVED`, `UNKNOWN_RELEVANT`.
   - Explicitly guard negative phrasings (e.g., *"we will not schedule an interview"* or promo interview guides never classify as `INTERVIEW_INVITED`).
   - Consider compatible known threads and approved contacts even when sender domains are unfamiliar. Also evaluate permitted relevance signals from new senders without known threads; plausible important unknowns go to Review rather than being silently discarded by an allowlist.
3. **Structured date & timezone extraction:**
   - Extract confirmed date/time with explicit source timezone precision (converting confirmed instants to UTC + IANA timezone; preserving date-only values as calendar dates).
   - Flag ambiguous or relative expressions (`"Friday"`, `"11 AM"`, `"within 48 hours"`, missing timezone) as unresolved date candidates so downstream tasks request one-tap confirmation rather than guessing deadlines.

### Deliverable & Exit Check *(Verified 2026-12-14)*
- [x] Unit tests verify MIME selection, quoted-history stripping, negative phrasing rejections, OOO vs. interview separation, and Sent-vs-draft/bounce handling.
- [x] Ambiguous date inputs preserve `precision`/`ambiguity` flags and never invent UTC timestamps. *(Regression cases passed against PostgreSQL and deterministic fixtures.)*
- [x] Rule lifecycle enforces `SHADOW` default for newly added rule types and honours instant disable switches. *(Regression cases passed against PostgreSQL and deterministic fixtures.)*
- [x] Static checks and unit assertions confirm zero raw email text leaks into outputs, logs, or persisted payloads.
- [x] Fixtures cover unknown senders in known threads, approved contacts outside portal domains, important new senders with no known thread, and unrelated outgoing mail; important unknowns remain visible without turning every sent message into outreach.

---

## Subphase 2.5 — Multi-Role Conversations, Open Requests & Capture Bridge *(Completed — 2026-12-14)*

**Scope:** Hand normalized Gmail events across the single `capture/` boundary into Phase 1's atomic transaction engine while handling multi-role recruiter threads and the four typed open requests.

### Tasks
1. **Integrations-to-capture boundary (`integrations/gmail/` → `capture/`):**
   - Translate parser classifications into the validated capture contract: `captureSource: 'GMAIL'`, distinct interaction `channel`, server-resolved `connectionId`, `externalEventId: messageId`, `externalThreadId: threadId`, and existing `evidence: { type }`. Rule identity/version and validated date meaning require an explicit backward-compatible internal contract extension; do not send unsupported top-level `evidenceClass`/`ruleVersion` to the current strict envelope or allow clients to assert trusted evidence.
   - Keep public `POST /capture` manual-only. Gmail calls owner/connection-resolved internal ingestion. Validated rule metadata and activation are established server-side; preserve existing Phase 1 manual/review behavior and idempotent acknowledgements.
   - Map `RECRUITER_REPLY` → `RECRUITER_REPLIED`, `ACKNOWLEDGMENT` → `RECEIPT_RECEIVED`; existing confirmation/outreach/assessment/interview/rejection/offer event names remain unchanged. Extend validated kinds and pure reducer/request policies for `FOLLOWUP_SENT` and `DOCUMENTS_REQUESTED` in this subphase, with regression tests and structured fields only. `BOUNCE` and `OUT_OF_OFFICE` are non-terminal channel/contact evidence, not rejection or meaningful-response credit; retain minimal typed disposition/evidence without advancing application stage. Clearly non-job mail gets a minimal ignored receipt; `UNKNOWN_RELEVANT` gets a review-only proposal and any justified confirm-details task, without guessing a lifecycle transition. Freeze this mapping in bridge contract tests before enabling real sync.
   - Enforce §8.2 & §16.4 trust policy: any rule in `SHADOW` routes relevant captures to `ReviewItem`; `ACTIVE` permits only evaluated reversible automatic actions with unambiguous identity and zero conflicts. Distinguish attaching evidence to one strongly identified existing application from merging two existing applications. Validated cross-source attachment can be automatic after its risk gate; ambiguous attachment stays in Review, and existing-record merges remain explicit user decisions outside this adapter's automatic actions.
   - Offer detection (`OFFER_RECEIVED`) is not user acceptance (`USER_ACCEPTED`). Preserve important offer/rejection evidence and surface response/deadline work promptly, while consequential offer/rejection stage changes and terminal reopening require explicit user confirmation. No rule may accept an offer, close an application destructively or communicate externally on the user's behalf.
2. **Multi-role threads & matching (`server/src/modules/conversations/`, `matching/`):**
   - Persist/update `Conversation` keyed by `(userId, connectionId, externalThreadId)` and consult `ApplicationThread` links as contextual matching evidence—never message deduplication.
   - Attach an incoming event to an `Application` **only** when role/requisition/context aligns cleanly. If a recruiter introduces a new role on an existing thread or multiple candidate applications match ambiguously, keep the event at conversation/review level rather than auto-attaching to the most recent role.
   - Maintain explicit `FOLLOWUP_SENT` recognition so observed outbound follow-ups resolve/suppress redundant reminder tasks.
3. **Four open request categories & promised dates (`conversations/` + `tasks/`):**
   - Create and transactionally manage `ConversationRequest` entries (`REPLY_REQUIRED`, `DOCUMENT_REQUIRED`, `ASSESSMENT_REQUIRED`, `INTERVIEW_CONFIRMATION`) with causal IDs so one email asking for both availability and a resume creates distinct open requests.
   - Resolve only the specific request supported by outbound reply evidence (leaving unrelated open requests intact).
   - Record recruiter-promised update dates (deferring ordinary follow-up tasks appropriately) and explicit no-follow-up / opt-out signals (cancelling superseded reminder tasks).
   - Create/update linked `ActionTask` items (`urgent` exception tasks when dates are missing on interview/assessment/offer signals) so Phase 3 Guardian notifications can dispatch alerts directly from durable state.
4. **Owner-scoped request/conversation and rule APIs:**
   - `GET /api/v1/requests` and `GET /api/v1/applications/:id/conversations`: bounded owner-scoped reads with request state, association context and confirmed/ambiguous timing; no raw mail or secrets.
   - `POST /api/v1/requests/:id/resolve`: explicit authenticated + CSRF action with `expectedVersion`; resolve only the selected request and its task/reminder generation atomically, preserve unrelated requests, and audit safe compensation. Date corrections reuse the version-checked Review/capture path rather than accepting guessed timestamps.
   - `GET /api/v1/recognition/rules` and `POST /api/v1/recognition/rules/:id/disable`: inspect effective scoped rule/version state and immediately disable with authenticated owner/admin authorization, CSRF and expected version. Owner overrides cannot modify another user's/global rule. Activation remains an explicit authorized workflow tied to evaluation evidence, not an arbitrary rule-upload endpoint.

### Deliverable & Exit Check *(Verified 2026-12-14)*
- [x] Real PostgreSQL integration tests exercise: multi-role thread splitting, two typed requests in one email, partial reply closing one request only, late-arriving event ordering, promised-date follow-up deferral, and stale-write `409` conflicts.
- [x] Multiple separately actionable requests of the same category keep distinct stable causal keys; replay creates no duplicate, and a partial response cannot close an unsupported sibling request. *(Regression cases passed against PostgreSQL and deterministic fixtures.)*
- [x] `FOLLOWUP_SENT` events suppress duplicate pending follow-up tasks transactionally.
- [x] `SHADOW` rules strictly produce `ReviewItem` records; `ACTIVE` auto-commit never merges ambiguous records or executes terminal closures without confirmation. *(Regression cases passed against PostgreSQL and deterministic fixtures.)*
- [x] Bridge contract tests reject unsupported event/evidence payloads, spoofed rule trust and provider identity; preserve manual Phase 1 ingestion; and distinguish receipt/OOO/bounce/follow-up/document effects. Request/conversation/rule routes enforce ownership, versions, bounded reads and CSRF on writes.

---

## Subphase 2.6 — Holdout Scoring, Failure Drills, Gmail UI & Phase 2 Gate *(Implemented — 2026-12-14; mocked Google/cron boundaries noted below)*

**Scope:** Validate rule precision/recall against held-out real/synthetic samples, expose minimal Gmail management and request UI, and prove all Phase 2 failure and disconnected-fallback gates.

### Tasks
1. **Holdout evaluation & risk gates (`scripts/parser-report.mjs`):**
   - Build a holdout evaluation runner reading sanitized fixtures in `tests/fixtures/` and consented local gitignored fixtures in `tests/fixtures/private/` (when present).
   - Output per-rule sample counts, precision, recall, error breakdown, and date-accuracy diagnostics matching §16.4 risk classes; keep under-sampled or failing rules in `SHADOW` / `DISABLED`.
   - Confirm immediate rule kill-switch disables unsafe auto-commits while keeping captured evidence visible in review.
   - Apply the separate §16.4 gates: report routine trusted-update precision (eventual 99%+ target), important-event recall (98%+ supported-source target), and zero observed false automatic links/incorrect confirmed critical dates in evaluated cases. Targets alone never authorize activation; insufficient independent samples or a single zero-error pilot leave the rule in shadow. Changed versions re-enter shadow. Inject a false link/confirmed-date error and verify immediate disable, visible affected evidence, and version-safe correction without destructive replay.
2. **Minimal Phase 2 client UI (`client/src/features/`):**
   - **Settings / Integrations:** Connect Gmail button (OAuth flow), account status, `coverageStart` & freshness timestamp, manual Sync now trigger, disconnect/revoke action, and clear 7-day reconnect / `CoverageGap` warnings.
   - **Today / Review / Application Detail:** Display open `ConversationRequest` pills (`Reply required`, `Documents requested`, `Assessment`, `Confirm interview`), multi-role/conversation association context in Review, and resolve/confirm date flows.
   - Wire the 2.5 read/resolve/rule-disable APIs into these views. Show effective rule state and a disable control, real source freshness/coverage boundaries, and separate local disconnection from failed remote revocation. Preserve consent/privacy explanations from 2.2.
   - Keep Phase 1 experience cohesive (build cleanly inside the approved frontend design system).
3. **Controlled failure drills & Phase 2 Gate verification:**
   - Exercise real-account smoke tests (with user consent) and integration failure simulations: expired OAuth refresh token, externally revoked consent, missed Pub/Sub push (caught by periodic reconciliation), `historyId` `404` gap recovery, duplicate Pub/Sub redelivery, concurrent push during active sync, and **full Phase 1 operation with `GMAIL_ENABLED=false` or Gmail disconnected**.
   - Run full regression suite (`scripts/static-checks.mjs`, backend PostgreSQL suite, `parser-report.mjs`, client lint/test/build).

### Deliverable & Exit Check *(2026-12-14 — Local/Neon/Mocked Verified; External Live Gates Kept Open)*
- [x] `scripts/parser-report.mjs` runs cleanly and documents measured per-rule accuracy, sample sizes, and which rules (if any) pass promotion from `SHADOW` to `ACTIVE`. *(30 sanitized fixtures evaluated, including exact resolved date/time assertions and invalid/DST cases, at 100.0% fixture accuracy with default rules remaining in `SHADOW` until live holdout validation.)*
- [ ] If Gmail is enabled, controlled real-account + fixture tests prove capture of sent outreach, incoming confirmation, and distinct reply/assessment/interview/rejection events—with unavailable/low-sample types remaining safely in Review. *(Fixture/mocked end-to-end tests passed against Neon; live real Google inbox OAuth round-trip remains pending user interactive smoke test.)*
- [x] Failure drills (expired OAuth, revoked access, `historyId` `404`, duplicate delivery, mid-sync push, disconnected fallback) all pass against PostgreSQL with zero raw mail persistence.
- [x] A confirmation and subsequent reply in the same Gmail thread produce distinct durable events. Unknown-sender and partial-reply fixtures preserve plausible important evidence and unrelated open requests.
- [x] A fixture extension capture plus Gmail confirmation converge on one strongly identified compatible attempt without losing provenance; ambiguous identities remain in Review. Repeat with the real extension in Phase 4, not as a Phase 2 dependency.
- [x] Contract/API, receipt-retention, initial-overlap, revoked/deleted-account fencing, risk-gate failure/disable, and token-free export checks pass. *(Server HTTP/Neon integration + client unit/build/lint passed; interactive live-browser click-through of new Phase 2 modals against live Google remains unexecuted here.)*
- [ ] If Gmail is enabled as independent sync, verify scheduled capture/catch-up with Chrome closed. This does not establish phone notification readiness; Telegram delivery and its remote-alert gate remain Phase 3. *(Signed `/api/v1/internal/jobs/tick` verified against Neon in integration tests; remote hosted Cloudflare Cron deployment remains unverified externally.)*
- [x] If Google Testing-mode limits or zero-cost Pub/Sub restrictions apply, document the exact limitation and verified fallback honestly in `DEVLOG.md` and `CoverageGap`; do not mark unmet gates complete.


### Final local verification — 2026-12-14

- 99/99 backend tests passed against PostgreSQL with REQUIRE_DB_TESTS=1 and zero skips; 11/11 client tests, lint, formatting and production build passed.
- Parser report: 30/30 synthetic sanitized fixtures; six Gmail spike tests passed. Static security checks, Prisma validate/migrate status (three migrations, current), and diff checks passed.
- Rendered Today, Applications, Review, Settings, Coverage, three application detail pages, sign-in and the deadline dialog with actual synthetic-account API responses. Browser click-through automation became unavailable after its runtime reset; this is not a completed final visual/device audit.
- Added PATCH /api/v1/requests/:id/timing with owner/version/CSRF checks; confirmation updates the existing task and leaves the request open. Today and application detail expose this flow and pagination.
- Remote trigger code/config is ready at scheduler/worker.mjs, scheduler/trigger.mjs and scheduler/wrangler.jsonc. Local fallback: node --env-file=server/.env scripts/run-sync-tick.mjs --local against a running backend with SCHEDULER_ENABLED=true. No idle keep-alive trigger is used.
- Keep the two external gates unchecked: real Google mailbox/OAuth/PubSub smoke, and hosted capture/catch-up with Chrome closed. No account/deployment is available; do not claim independent production readiness. All default rules remain SHADOW.
