# HireOrbit Development & Decision Log

Canonical plan: [HIREORBIT_MASTER_PLAN_V4_2.md](plan/HIREORBIT_MASTER_PLAN_V4_2.md)  
Target layout: [FOLDER_STRUCTURE.md](FOLDER_STRUCTURE.md)  
Phase 1 breakdown: [PHASE_1_PLAN.md](phases/PHASE_1_PLAN.md)
Phase 2 breakdown: [PHASE_2_PLAN.md](phases/PHASE_2_PLAN.md)

**Current status (2026-12-20):** Phases 1–3 core are implemented and locally verified; live Google/hosted webhook, cron and closed-browser gates remain open. Phase 4.1 installation pairing and Phase 4.2 reader/popup are implemented with local backend, worker/reader and browser-rendered presentation checks. The real unpacked Edge pairing/capture/revocation walkthrough also passed after explicit approval; 4.3–4.6 remain unstarted. The approved UI is Architectural / Aspekta. Earlier entries describe historical checkpoints; the latest verification below supersedes them.

---

## 2026-12-12 — Initial Repository Baseline
- Renamed canonical specification references from ApplyPilot to **HireOrbit**.
- Added root `.gitignore` (protecting `.env`, `.dev.vars`, secrets, and private email fixtures), `server/.env.example`, and baseline Express `/api/v1/health` + `/api/v1/ready` endpoints.
- **Naming & Phase 1 Guardrails:**
  - Canonical package name (when needed): `@hireorbit/contracts`; Telegram bot display name: `HireOrbit` (`hireorbit_*_bot`).
  - Keep **one** `platform-capabilities.json` source and copy/serve it to `extension/` at build/runtime rather than maintaining two copies.
  - `integrations/*` handles external I/O only; `capture/` converts adapter outputs into the unified capture envelope.
  - Phase 1 UI starts strictly with `today`, `applications`, and `review` (plus Vite `/api` dev proxy and Express same-origin `client/dist` serving).
  - CI static check must fail if any file in `tests/fixtures/private/` or `spikes/**/private/` is tracked by git.
  - **Documentation update rule:** After every completed phase and subphase, always update `docs/DEVLOG.md`, the active `docs/phases/PHASE_*.md` plan, `docs/FOLDER_STRUCTURE.md` (if structure changed), and `README.md` (if status, setup, or commands changed).

---

## Phase 0 — Feasibility Spike Checklist & Decisions (3–4 Focused Days Cap)

### 1. Channel & Portal Confirmation Audit
Checked 365-day Gmail sender presence via `spikes/gmail-scope/check-portals.mjs` (`messages.list` counts only, no bodies read; `Apply/Reply-Matched` counts are unvalidated keyword-filter estimates, not manually audited confirmation totals):
- **Internshala:** `385` total / `370` apply/reply-matched
- **LinkedIn:** `284` total / `60` apply/reply-matched *(Easy Apply & alerts; external Apply still requires extension/assisted capture)*
- **Naukri:** `139` total / `134` apply/reply-matched
- **Wellfound:** `45` total / `44` apply/reply-matched
- **Cutshort:** `24` total / `5` apply/reply-matched *(chat-first; partial email coverage)*
- **Instahyre:** `10` total / `2` apply/reply-matched *(sparse email footprint; matches §1.6 profile-unlock behavior)*
- **Foundit (`7`/`1`), Unstop (`2`/`0`), Ashby (`1`/`1`), Hirist/Superset/Greenhouse/Lever/Workday/SmartRecruiters/Workable/Zoho/Darwinbox (`0`)**
- **Cold email / direct recruiter threads:** Active (`15` `OUTREACH_SENT` + `Direct/Unknown` threads in 180d exploratory scan).
- **Chosen v1 adapter order:** **Phase 1 (Core) → Phase 2 (Gmail-first, provisional `gmail.readonly`) → Phase 3 (Guardian + Telegram) → Phase 4 (Desktop Extension for Instahyre/Cutshort/external LinkedIn).** *(Telegram + external scheduler Phase 0 spike deferred to Phase 3 kickoff by owner decision.)*

### 2. Gmail Scope & Sync Experiment (Decision Rule D15)
- **Exploratory scan (250 messages, 180d window, `qFilter=true`, in-memory only):** Re-ran tightened `spikes/gmail-scope/check-gmail.mjs` (`6/6` synthetic unit tests passing) via Desktop OAuth Testing mode on `hireorbit-517610`.
- **Cleaned exploratory counts (unvalidated regex signals, not manually audited ground truth):**
  - `NEWSLETTER_OR_DIGEST`: `73` (separated out from job events)
  - `OUTREACH_SENT`: `15` (headers-only) vs `15` (with body)
  - `APPLICATION_CONFIRMED`: `2` vs `8` (`Direct/Unknown=6`, `Internshala=2`)
  - `ASSESSMENT_REQUESTED`: `1` vs `2`
  - `INTERVIEW_INVITED`: `0` vs `1`
  - `OFFER_RECEIVED`: `0` vs `1`
  - `REJECTED`: `0` vs `2`
  - `RECRUITER_OR_PORTAL_UPDATE`: `7` vs `47`
  - Actionable date-token check (`4` candidates): `0` in Subject, `2` ONLY in Body, `2` unmatched.
- **Provisional `D15` decision:** Keep **`gmail.readonly`** (transient in-memory parsing only, zero raw email persisted) as the **provisional** scope choice. The exploratory scan suggests body access catches confirmations, updates, and body-only dates missed by headers, while the small actionable count (`4`) and unvalidated regexes require confirmation against manually labelled examples in Phase 2 `SHADOW` evaluation. Note also that `qFilter=true` uses body search (unavailable under `gmail.metadata`).
- **API throttling observation:** Confirmed structured `403` error reason **`rateLimitExceeded`** during the 250-message full fetch; shared cooldown + exponential jittered backoff recovered cleanly. In Phase 2, keep `MAX_SYNC_MESSAGES_PER_RUN` bounded (`50–100`), pre-screen headers before fetching full bodies, and handle `429` + `403 (rateLimitExceeded/userRateLimitExceeded)` backoff cleanly.
- **Google OAuth Testing mode / 7-day token expiry notes:** Verified Desktop OAuth Testing mode works with test user added; 7-day refresh UX required in Phase 2.
- **Pub/Sub ₹0 feasibility vs. 15–30 min polling fallback:** `Cloud Pub/Sub API` enabled without billing prompt; still verify topic/push subscription creation billing-free in Phase 2 (polling fallback ready).

### 3. External Scheduler & Hosting Cold-Start Spike
- **Host / DB quotas checked:** Neon PostgreSQL live connection & Prisma 7 `@prisma/adapter-pg` verified (`DATABASE_URL` pooled + `DIRECT_URL` direct). Render & Cloudflare Cron deferred to Phase 3 kickoff.
- **Chosen scheduler / Telegram off-browser test:** Deferred to Phase 3 (per owner decision; keep native portal/calendar reminders active until Phase 3 verifies remote alerting at ₹0).

### 4. Optional Independent Watchdog (Hard Cap: ≤ 2 Hours)
- **Status:** Deferred to Phase 3 (optional P2).

### 5. Re-estimated Phase 1–8 Effort
- **Phase 1 broken into 6 subphases:** See [PHASE_1_PLAN.md](phases/PHASE_1_PLAN.md).

---

## Phase 1 — Subphase 1.1 Completed (2026-12-13)
- Added `scripts/static-checks.mjs` banning Gmail send calls/scopes, raw email fields in logs, missing `.gitignore` rules, and git-tracked private fixtures/secrets.
- Added `server/src/shared/crypto.js` (`generateOpaqueToken`, `hashToken`, `timingSafeEqualText`) with unit tests (`server/test/crypto.test.js`).
- Defined Phase 1 relational tables in `server/prisma/schema.prisma` (with owner-aware composite foreign keys) and applied migration `20261213120543_phase1_core` (including partial unique index on `CaptureEvent(userId, connectionId, externalEventId)`) onto Neon PostgreSQL.
- Added `.github/workflows/ci.yml`.
- **Verified:** `node scripts/static-checks.mjs` passed, `npx prisma migrate status` up to date, `server` `npm test` passed (`11/11`), and `client` `npm run lint` + `npm run build` passed.

## Phase 1 — Subphase 1.2 Completed (2026-12-13)
- Installed `argon2` (Argon2id password hashing) and `supertest` in `server/`.
- Extracted `server/src/middleware/` (`requestId.js`, `rateLimit.js`, `validate.js`, `errorHandler.js`, `auth.js`) and `server/src/utils/` (`errors.js`, `asyncHandler.js`, `cookies.js`, `timezone.js`) so services never import from `middleware/`.
- Implemented `server/src/modules/auth/` with clean 4-file separation (`auth.validation.js`, `auth.controller.js`, `auth.service.js`, `auth.routes.js`) covering `POST /api/v1/auth/invite/accept` (CAS single-use invite claim), `POST /api/v1/auth/login` (session rotation), `POST /api/v1/auth/logout`, `GET /api/v1/me`, and `PATCH /api/v1/me/preferences` (IANA timezone validation), plus `scripts/create-invite.mjs`.
- **Verified:** `node scripts/static-checks.mjs` passed, `server` `npm test` passed (`12/12`, including live Neon integration tests for invite replay, CSRF/Origin rejection, logout revocation, and two-user isolation/composite FKs), and `client` `npm run lint` + `npm run build` passed.

## Phase 1.2 — Review Fixes and Structure Cleanup (2026-12-13)

- Made auth/health route files registration-only and moved dependency construction into `app.js`. Added `observability/health.controller.js` without a pass-through service.
- Replaced combined `middleware/auth.js` with `requireSession.js` and `csrf.js`. Session database lookups now live in `auth.service.js`. Moved cookie/email helpers to `auth.cookies.js` / `auth.utils.js`; timezone utilities contain timezone logic only.
- Prevented parser/third-party error messages from echoing submitted data into logs/responses; added an `INVALID_JSON` response and regression test.
- Limited quiet hours to valid clock values. Removed request-Host origin trust and rejected malformed/null Origin values.
- Serialized owner preference merges with a parameterized PostgreSQL row lock inside a transaction to prevent lost concurrent partial updates. No schema migration required.
- Added tests for session expiry/revocation, CSRF rejection, origin rules, cookie flags, auth limiting, input privacy, and preferences. Expanded database tests for simultaneous preference edits, expired invites, and simultaneous invite acceptance.
- CI now provisions disposable PostgreSQL 17, applies migrations, requires DB tests via `REQUIRE_DB_TESTS=1`, and runs Gmail spike regression tests.
- **Actually verified locally:** 21 backend tests passed with DB access disabled; 1 DB integration test skipped. All 6 Gmail spike tests passed; backend lint, client lint/build, static security checks, and Prisma schema validation passed. Confirmed the required-DB guard fails when configuration is absent. Reviewed changed files and imports; Git metadata is unavailable.
- **Pending:** Expanded PostgreSQL tests and actual GitHub CI execution. No local PostgreSQL/Docker is installed; no live Neon data or schema was changed. Gmail parser validation and later phase features remain outside this cleanup.

## Phase 1.2 — Readability Follow-up (2026-12-13)

- Expanded long route registrations, dependency construction, nested database selects, and test setup. Added blank lines between logical steps and replaced nested error-message ternaries with straightforward conditionals.
- Added comments explaining token hashing, invite claims and rollback, session lifetime, preference locking, cookie access, CSRF checks, and safe error responses. No intended behavior changes.
- Saved the spacing, explicit control flow, and intent-comment conventions in `AGENTS.md` for future work.
- **Verified:** 21 backend tests passed; 1 PostgreSQL integration test skipped with database access explicitly disabled. Backend lint and static checks passed. Reviewed the changed files. README and folder documentation were reviewed and remain accurate; no setup or layout changes in this follow-up. Database/CI verification remains pending as recorded above.

### Function Comments Follow-up

- Added concise comments immediately above every controller/service/router factory, service function, and controller handler in the current auth and health modules, plus endpoint-purpose and transaction callback comments.
- Updated `AGENTS.md` to require these function comments in future controller, service, and route files.
- **Verified:** lint, syntax checks on all five affected JavaScript files, and static security checks passed. Comments only; behavior tests were not rerun. README, phase status, and file layout remain unchanged.

## Subphase 1.3 Completed — Normalization, Matching, Lifecycle (2026-12-13)

- Added pure URL/company/role normalizers with conservative suffix handling, preserved job-ID parameters, missing-input safety, and role technology/seniority distinctions.
- Added a pure matching policy and bounded owner-scoped candidate/alias reads. Event dedup, opening identity, and application attempts remain separate; ambiguous, conflicting, closed, and 30+ day reapplication evidence goes to review.
- Added deterministic lifecycle reduction for existing stages, confirmed terminal decisions, late events, targeted rescheduling/cancellation, and task intents. Routine follow-up confirmations do not restart superseded tasks.
- **Choices:** retain `technologies` in company keys until an owner-confirmed alias establishes equivalence. Preserve explicit employment distinctions in role keys; no structured employment-type column was added.
- Function comments and readable logical spacing follow `AGENTS.md`. Updated the existing phase plan and folder guide; no extra planning document created.

## Subphase 1.4 Completed — Transactional Capture, Review, Undo (2026-12-13)

- Added authenticated, CSRF-protected manual capture, pending-review pagination/resolution, and undo endpoints. Public capture rejects spoofed integration identity and raw mail fields; source/channel remain separate.
- Added input fingerprints, durable receipts, provider/manual event dedup, and owner-scoped PostgreSQL advisory transactions. Owner-level locking deliberately serializes different identity paths for this personal-scale app.
- Approved capture/review changes atomically update applications, timelines, touchpoints, tasks, queued in-app notifications, receipts, and audit snapshots. Automated evidence remains review-only.
- Added version-aware undo that archives new applications, preserves history/accepted notifications, rejects stale task/application changes and notifications in flight, and restores cancelled tasks as fresh generations. Ignored reviews can be reopened through undo.
- Replaced the hardcoded failed-login hash with a fresh in-memory Argon2id hash generated once at startup, as requested. It belongs to no account and preserves generic failed-login verification behavior.
- **Actually verified:** all **53 backend tests passed against the configured PostgreSQL/Neon database, with zero skips**. This includes expanded 1.2 auth, duplicate races, competing review resolutions, owner/alias isolation, injected rollback, date validation, targeted rescheduling, stale/repeated undo, and explicit reopening. Test fixtures were uniquely named and cleaned up; no schema migrations were applied.
- **Other checks passed:** backend lint, client lint/build, Prisma validation, static security checks, and 6 Gmail spike tests. Reviewed changed/new source files and the Git diff; final diff whitespace checks passed; documentation references use the existing plan and source paths.
- **Remaining scope:** general application/task/coverage/export/delete APIs are 1.5; UI is 1.6; external capture adapters, reminder policies, and notification dispatch are later phases. Current outbox records are in-app only. No new dependencies or schema changes. Actual GitHub CI execution was not checked.

## Subphase 1.5 Completed — Records, Today/Tasks, Coverage, Account APIs (2026-12-13)

- Added stable owner-scoped application/contact pagination, text/stage/channel filters, full detail/timeline reads, metadata corrections, archive, contacts/linking, and manual touchpoint/event APIs. Event/touchpoint retries reuse capture receipts and explicit application versions.
- Added metadata/archive undo through existing audit snapshots, retaining legacy snapshot compatibility. Capture touchpoint directions describe the actual interaction (submission/outreach outbound; recruiter events inbound); plain user-entered touchpoints preserve their explicit direction/purpose.
- Added Today and task APIs. Done/cancel are retry-safe; snooze changes only `remindAt`, increments notification generations, cancels stale queued reminders, and reports when it passes the actual deadline. Date-only public values remain `YYYY-MM-DD` and use the task timezone.
- Added truthful per-source coverage and owner-only gap reads; flags alone do not imply connected Gmail/extension adapters. Private session-authenticated responses now use `Cache-Control: no-store`.
- Added consistent-snapshot JSON export without password/session/invite hashes, and password-confirmed account deletion. Deletion blocks active notification/job work, removes non-cascading owned jobs/rules/invitations, and atomically cascades the remaining owner records and sessions. Other accounts remain intact.
- **Verified:** all **66 backend tests passed against PostgreSQL/Neon, zero skips**, including the existing auth/capture/undo suites and new pagination, concurrency, contact/touchpoint ownership, snooze/deadline, archive/undo, coverage, export, and deletion tests. The 1.5 PostgreSQL suite passed again after the final touchpoint-direction correction (10 tests). Only uniquely named synthetic fixtures were created/deleted.
- **Other checks passed:** 6 Gmail spike tests, backend/client lint, client production build, Prisma validation, static security checks, and Git diff whitespace checks. Reviewed implementation structure and function comments.
- Updated this log, the existing Phase 1 plan, folder guide, and README/API contracts. No new plan documents, dependencies, schema migrations, commits, or pushes. UI implementation remains 1.6; notification delivery and external integration work remain later phases. GitHub Actions execution was not observed here.

## Subphase 1.6 — Initial Client and Pearl + Ink Theme (Historical Checkpoint, 2026-12-13)

- Implemented the React client against existing auth, application/contact, capture,
  task, review/undo, settings/export/delete, and coverage APIs. Real session cookies
  and CSRF headers are used; 202 captures go to review, stale writes remain explicit,
  and date-only deadlines keep their calendar day. Capture/event retries preserve
  intent UUIDs. Wrong deletion passwords no longer clear an otherwise valid session.
- Separated route-only `AppRoutes.jsx`, guarded `ProtectedRoute.jsx`, shared
  `components/layout/AppLayout.jsx`, framework-independent `api/`, React `hooks/`,
  context providers, and feature pages/forms. Added Prettier for readable source.
- Replaced the initial cobalt direction with the user-approved Option 3: Pearl +
  Ink semantic tokens, locally bundled Geist, restrained monochrome navigation and
  actions, a light pearl sphere/orbit auth composition, and matching favicon.
- Added accessible Radix dropdowns with keyboard/typeahead behavior, selected
  indicators, original form values, and dialog-aware portal containers. Shared,
  auth, and dropdown styles have separate files; colours remain in `theme.css`.
- Browser evidence: real login/capture/detail, interview events and Today task,
  snooze-past-deadline warning with unchanged date, Done, metadata undo, contacts
  and touchpoints were observed. Theme verification confirmed rendered Geist,
  filter submission (`stage=INTERVIEW`), dialog menus, keyboard selection, desktop
  sign-in and 390px invite composition without horizontal overflow.
- **Verified:** 8 client tests, warning-free client lint, production build,
  formatting checks, static security checks, 6 Gmail spike tests, and all 66 backend
  tests against configured PostgreSQL (zero skips). Git diff whitespace checks
  passed. CI now also runs client tests and formatting; actual Actions execution
  remains unobserved. No schema changes, commits, or pushes.
- **Exit checks outstanding at this checkpoint:** full review resolution, confirmed
  export download, and browser invite acceptance. These were completed in the final
  Phase 1 pass documented below; this earlier pass verified API acceptance only
  and its browser download wait timed out.
- Updated the existing plan, folder guide, README, and engineering boundaries;
  no separate planning document was created. External adapters and delivery remain
  later phases; this UI does not imply connected sources or notifications.

## Phase 1 Completion — Architectural / Aspekta (2026-12-13)

- Implemented the owner's selected reference: pearl/porcelain surfaces, ink
  controls, underlined navigation, and locally bundled Aspekta with its OFL
  license. Removed the unused Geist dependency. Semantic theme tokens remain
  centralized; no animation dependency or schema migration was added.
- Today shows each task once in an agenda with a highlighted focus row, exact
  time/date-only distinction, compact Done/Snooze controls, and a separate light
  pending-capture preview. The reminder time is distinct from the real deadline.
- Applications retain URL filters and opaque cursor pagination, with one activity
  column and a selected-application inspector fetching actual tasks/history.
  Full history and version-checked mutations remain available.
- Review now compares captured evidence with the proposed action, uses a light
  queue and explicit decision choices, and keeps correction/matching controls
  expandable. Required invalid fields open their containing details; empty
  application searches receive feedback. Authentication matches the split orbital
  composition and sets the correct browser title.
- **Browser exit flow passed using a separate synthetic account:** accepted an
  invitation, captured an applied application, sent a second weak-identity capture
  to Review, attached it with the correction section collapsed, and received the
  undo acknowledgement. Recorded a confirmed interview at 15:30, observed its
  application timeline and Today task, snoozed to 16:30 with a past-deadline warning
  while the deadline stayed 15:30, and completed the task. Sign-out/login passed.
- Observed the actual JSON download in the browser and parsed the saved file:
  one synthetic-owned application, interview history and completed task were
  present; owner IDs matched and credential hashes were absent. The test export
  contains synthetic data only. Temporary test-account setup stays outside Git.
- Verified the real local Aspekta font and desktop auth. A live 390px iframe
  verified Today, the application inspector/table, and full history; page-level
  scroll width matched the viewport. This checks responsive layout, not physical
  mobile-device behavior.
- **Final checks passed:** 66 backend tests against PostgreSQL, zero skips;
  9 client tests; client lint, build, and formatting; 6 Gmail spike tests; static
  security checks; Prisma validation and migration status (up to date). The first
  sandboxed DB attempt could not connect; the network-enabled rerun passed.
- Updated README, this log, folder documentation, and the existing phase plans.
  Phase 1 and 1.6 exit gates are complete. GitHub Actions execution remains
  unobserved; Gmail synchronization, external capture adapters, remote scheduling,
  and notification delivery remain later phases. No commit or push was performed.

## Documentation Alignment After Phase 1 (2026-12-13)

- Aligned the root/client READMEs, master plan, Phase 1/2 plans, folder guide,
  engineering design guidance, and this log with completed Phase 1 verification
  and the approved Architectural / Aspekta theme.
- Removed the stale Phase 2 prerequisite blocker. Phase 2 remains planned and
  unstarted; no Phase 2 implementation gate was marked complete.
- Kept the archived v4.0 plan unchanged and retained earlier development-log
  results as explicitly historical checkpoints. No application code changed in
  this documentation pass; reviewed local links and Git whitespace checks.

## Phase 1/2 Master-Plan Contract Review (2026-12-13)

- Kept Phase 2 at exactly six subphases (2.1–2.6), all not started. Corrected the
  existing master/phase plans without creating another planning file or changing
  application code. Phase 1 completion and its tested manual boundary remain intact.
- Aligned Gmail routes: CSRF-protected POST connect, GET callback/status,
  connection-ID POST sync and DELETE disconnect, and authenticated-provider POST
  webhook under `/api/v1/webhooks/gmail/pubsub`. Added explicit request/conversation
  reads, versioned request resolution, and scoped rule inspect/disable contracts.
- Defined classification-to-core mapping and the required internal contract
  extensions, preserving `evidence: { type }` and manual-only public capture.
  Distinguished safe cross-source attachment from merging existing records, and
  offer evidence from user acceptance/terminal decisions.
- Assigned the minimum durable sync runner, protected scheduled tick and trigger
  to 2.3; Phase 3 extends the same infrastructure for Guardian/notifications.
  Pending message retries retain the committed cursor boundary; a gap warning is
  not proof of processing. Documented fake-consumer tests versus real integration
  readiness and explicit degraded/unmet gates.
- Added durable owner/session-bound OAuth attempts, purpose-specific encryption
  context, nullable application request links, causal keys for same-category
  requests, task ownership, receipt retention, token-free exports, deletion fencing,
  consent disclosures and visible provider-revocation failure handling.
- Added acceptance coverage for unknown senders, distinct same-thread messages,
  initial snapshot/history overlap, fixture extension/Gmail convergence, per-rule
  risk failures/disable, browser-closed sync and request/rule UI actions. Physical
  extension testing stays Phase 4; phone delivery stays Phase 3.
- Verification for this documentation-only change: six-subphase/status/route
  consistency assertions, local link checks and Git whitespace review. Runtime
  tests were not rerun; no Phase 2 implementation or verification is claimed.

## Subphases 2.1 & 2.2 Completed — Phase 2 Schema, Vault & Gmail OAuth Endpoints (2026-12-14)

- **AES-256-GCM vault & logger/env hardening (`shared/crypto.js`, `shared/logger.js`, `config/env.js`):**
  - Added versioned authenticated encryption (`encryptSecret`, `decryptSecret`, `createSecretBox`) with 12-byte random nonces and mandatory purpose/context AAD binding (`(userId, connectionId)` for refresh tokens and `(userId, attemptId)` for PKCE verifiers).
  - Validated `TOKEN_ENCRYPTION_KEY` (32-byte hex or base64/base64url) and `GOOGLE_REDIRECT_URI` (http/https without credentials or fragments) in `env.js`, and added PKCE/OAuth secret redaction paths to `logger.js`.
- **Phase 2 schema migration & account boundaries (`prisma/schema.prisma`, `shared/retention.js`, `auth/account.service.js`):**
  - Applied migration `20261214104600_phase2_gmail_conversations` adding `IntegrationConnection`, `GmailConnection`, `OAuthAttempt`, `Conversation`, `ApplicationThread`, `ConversationRequest`, and `AutomationPreference`, owner-aware `ActionTask -> ConversationRequest` linkage, and a partial unique index enforcing single active owner claims per `(kind, externalAccountKey)`.
  - Added bounded `SourceReceipt` 90-day retention helpers (`retention.js`) and wired `capture.service.js` to set receipt expiry on insert.
  - Updated `account.service.js` to allowlist-export non-secret Phase 2 metadata (omitting `encryptedRefreshToken` and `oAuthAttempt`), fence connections and delete owned records atomically before invoking external provider token revocation outside DB transactions.
- **Gmail OAuth, status, sync trigger & disconnect (`modules/integrations/gmail/`, `middleware/validate.js`, `coverage/coverage.service.js`, `app.js`):**
  - Implemented `gmail.client.js` (`gmail.readonly` + `users/me/profile` + `oauth2.googleapis.com/revoke`), `gmail.validation.js`, `gmail.service.js`, `gmail.controller.js`, and `gmail.routes.js`.
  - Added CSRF-protected `POST /integrations/gmail/connect`, session-verified `GET /integrations/gmail/callback` (atomic single-use `OAuthAttempt` consumption + external token exchange outside locks + `302` redirect without secrets/state), `GET /integrations/gmail/status`, `POST /integrations/gmail/:id/sync` (`202` after coalesced `Job` + `requestedGeneration` bump), and `DELETE /integrations/gmail/:id` (token wipe, generation fencing, and external revocation with explicit failure disclosure).
  - Kept Gmail endpoints unmounted when `GMAIL_ENABLED=false` while extending `coverage.service.js` to report real owner `IntegrationConnection` health and expiry warnings when connected.
- **Verified:** all **71/71 backend tests passed against Neon PostgreSQL with zero skips** (including `crypto.test.js`, `phase2-schema.integration.test.js`, and `gmail-oauth.integration.test.js` with mocked Google OAuth HTTP); **9/9 client tests**, warning-free client lint, Prettier check, Vite build, **6/6 Gmail spike tests**, Prisma validate/migrate status (`2 migrations`, up to date), and `node scripts/static-checks.mjs` passed.
- **Remaining limitations:** Gmail OAuth integration tests mocked Google's token/profile/revoke HTTP endpoints via injectable `fetchImpl` rather than executing live Google OAuth consent; Gmail sync execution (`2.3`), deterministic mail parser (`2.4`), conversation/request APIs (`2.5`), holdout evaluation & Gmail Settings UI (`2.6`), and GitHub Actions execution remain pending/unobserved.

## Subphases 2.3 & 2.4 Completed — Fenced Gmail Sync, Protected Tick & Transient Parser (2026-12-14)

- **Sync & scheduler schema (`prisma/schema.prisma`, `config/env.js`, `.env.example`):**
  - Applied migration `20261214111500_phase2_sync_scheduler_state` adding `SchedulerHeartbeat`, `SchedulerNonce`, and `GmailConnection.syncCursorMeta`. Added optional `PUBSUB_TOPIC_NAME` topic validation in `env.js`.
- **Reusable durable job runner & protected tick (`server/src/jobs/`, `server.js`):**
  - Implemented Postgres `FOR UPDATE SKIP LOCKED` job claiming, `fenceToken` lease checks, expired-lease recovery, bounded exponential backoff/dead-letter transitions, and shutdown lease release in `job.service.js`, `scheduler.service.js`, `scheduler.controller.js`, `scheduler.routes.js`, and `server.js`.
  - Protected `POST /api/v1/internal/jobs/tick` via `tick.auth.js` using HMAC-SHA256 timestamp/nonce signatures and DB-backed nonce replay rejection, persisting `SchedulerHeartbeat` counts cleanly.
- **Fenced Gmail sync, Pub/Sub & watch renewal (`modules/integrations/gmail/`):**
  - Extended `gmail.client.js` (`refreshAccessToken`, `listMessages`, `listHistory`, `getMessage`, `watchMailbox`, shared rate-limit backoff) and extracted shared `gmail.queue.js`.
  - Implemented `pubsub.auth.js` (Google OIDC RS256 JWKS verification, audience/service-account/issuer checks) and `POST /api/v1/webhooks/gmail/pubsub` coalescing `requestedGeneration++` + `Job` durably before `204` without writing push cursors directly.
  - Built `gmail.sync.js` enforcing opaque-string `historyId` safety, bounded initial snapshot + history overlap, contiguous boundary cursor advances (halting cursor before failed messages), `404` expired-cursor bounded recovery + `CoverageGap` logging, `syncGeneration`/`fenceToken` commit fencing, mid-sync wake-up re-queueing, and watch renewal / 20m fallback scheduling. Tested with `defaultReceiptOnlyConsumer` / injected consumer; parser-to-capture bridge remains 2.5.
- **Transient MIME extractor & deterministic parser (`gmail.extractor.js`, `modules/recognition/`):**
  - Implemented `gmail.extractor.js` (text/plain priority over HTML, attachment exclusion, quote/signature stripping in memory), `date-parser.js` (exact instants, calendar dates, strict ambiguity flags on relative hours/weekdays/missing or ambiguous TZ abbreviations), `recognition.rules.js` (all 16 rule types defaulting to `SHADOW`), `recognition.parser.js` (negative-phrasing, OOO/Calendly, DSN bounce, Sent-vs-draft/non-job, unknown-sender/known-thread/contact handling with zero raw text returned), and `recognition.service.js` (DB rule overrides + `AutomationPreference` kill switches).
- **Verified:** all **78/78 backend tests passed concurrently against Neon PostgreSQL with zero skips** (including `gmail-sync.integration.test.js` & `recognition-parser.test.js`), **9/9 client tests**, warning-free client lint, Prettier check, Vite build, **6/6 spike tests**, Prisma validate/migrate status (`3 migrations`, up to date), and `node scripts/static-checks.mjs`.
- **Remaining limitations:** External cron/Cloudflare Worker remote trigger has not been deployed/tested against a live hosted URL (`scheduler/` remote trigger stays pending/local fallback); Google OAuth/Gmail API/Pub/Sub verification used mock HTTP/OIDC verifiers in automated tests; capture/conversation integration (`2.5`) and holdout scoring + Settings/Gmail UI (`2.6`) remain next.

## Subphases 2.5 & 2.6 Completed — Capture Bridge, Conversation Requests, Holdout Evaluation & Phase 2 UI (2026-12-14)

- **Lifecycle, capture bridge & review resolution (`lifecycle/`, `applications/`, `capture/`, `review/`):**
  - Added `FOLLOWUP_SENT` and `DOCUMENTS_REQUESTED` across `lifecycle.reducer.js`, `application.service.js`, `capture.validation.js`, and `client/src/features/shared/format.js`.
  - Added `ingestInternal` in `capture.service.js` enforcing `ACTIVE` + trusted `EvidenceClass` gates (routing `SHADOW`, `DISABLED`, `UNKNOWN_RELEVANT`, and ambiguous dates to Review) while keeping public `POST /capture` strictly manual-only and recording `ruleVersion` and capture metadata.
  - Updated `review.service.js` to attach `ApplicationThread` and backfill `applicationId` on originating `ConversationRequest` items when resolved.
- **Conversations, typed requests, multi-role safety & rule APIs (`modules/conversations/`, `modules/recognition/`):**
  - Built `conversation.service.js` + `gmail.consumer.js` wiring `gmail.sync.js` end-to-end: `extractTransientMail` → `recognitionService.evaluateMessage` → `ingestParsedGmailMessage`, enforcing multi-role thread ambiguity (`MULTI_ROLE_THREAD_AMBIGUOUS`), selective partial outbound closing (`resolvedKeys`), promised-date follow-up deferral, no-follow-up suppression, and non-advancing `BOUNCE`/`OUT_OF_OFFICE` handling.
  - Added owner-scoped endpoints `GET /api/v1/requests`, `POST /api/v1/requests/:id/resolve`, `GET /api/v1/applications/:id/conversations`, `GET /api/v1/recognition/rules`, and `POST /api/v1/recognition/rules/:id/disable`.
- **Holdout fixtures, evaluation script & Phase 2 UI (`tests/fixtures/emails/`, `scripts/parser-report.mjs`, `client/src/features/`):**
  - Created 25 sanitized holdout email fixtures in `tests/fixtures/emails/gmail-holdout.json` and `scripts/parser-report.mjs` (§16.4 per-rule precision/recall, date accuracy, request-hint checks, `SHADOW` default check, and kill-switch enforcement).
  - Updated `CoveragePage.jsx` (`GmailIntegrationPanel.jsx` with pre-consent disclosure modal, Gmail status/sync/disconnect/7-day warning/remote-revoke failure guidance, and rule disable controls), `TodayPage.jsx` (independent open email request list + resolve), `ApplicationPage.jsx` (linked threads + requests), and `ReviewPage.jsx` (source/evidence/rule display + multi-role warning).
- **Verified (2026-12-14):**
  - **80/80** server unit & integration tests passed against Neon PostgreSQL (`REQUIRE_DB_TESTS=1 npm test`, zero skips), including `phase2-conversations-bridge.integration.test.js` and `GMAIL_ENABLED=false` Phase 1 fallback.
  - **25/25** sanitized fixtures in `node scripts/parser-report.mjs` (`1.000` precision/recall across all evaluated rules, `100.0%` date-gate accuracy, `100.0%` request-hint accuracy, `0` §16.4 safety issues).
  - **10/10** client unit tests, warning-free `oxlint --deny-warnings`, Prettier check, and Vite build passed.
  - **6/6** Gmail spike tests, `node scripts/static-checks.mjs`, `npx prisma validate`, and `npx prisma migrate status` (`3 migrations`, up to date) passed.
- **Remaining limitations / explicit external boundaries:**
  - Google OAuth (`oauth2.googleapis.com`), Gmail REST API, and Pub/Sub OIDC token verification were exercised using deterministic HTTP/JWKS mocks in Neon tests; a live Google account round-trip, interactive browser walkthrough against live Google, and deployed external Cloudflare Cron worker execution remain outside this local offline-provider environment (the minimum remote Gmail trigger remains an open Phase 2.3 gate; Phase 3 extends the runner for notification delivery).


## Phase 2 Audit and UI Follow-up — 2026-12-14

- Audited the six-subphase plan against the master plan and reviewed Gmail OAuth/sync, jobs, parser/date rules, conversation requests, Review/task effects, privacy boundaries, tests, and frontend screens. Phase 2 is not ready for final sign-off.
- Focused in-memory reproductions demonstrated: a two-message sync cap commits response historyId 100 after reading only page one despite a next-page token; an older owner ACTIVE rule replaces a newer SHADOW version; invalid February 30 ISO input becomes a confirmed March 2 timestamp; an earlier application date is combined with a later interview time; and a DISABLED outbound rule resolves two existing requests while its capture remains NEEDS_REVIEW.
- Further code-review findings remain open: outbound resolution needs role/attempt and event-time constraints; Review approval/ignore does not reconcile linked request tasks; interview/assessment capture can create both lifecycle and request tasks; job completion can lose a coalesced wake-up; lease checks omit expiry; source health ignores sync freshness; untargeted OAuth callbacks can reactivate a connection disconnected during authorization; and application conversation reads are not bounded. These require regression tests and fixes before readiness claims.
- Fixed the Coverage fragment/grid bug that placed Gmail panels into the 200px navigation column. Gmail controls now lead the page; recognition controls and unused sources expand in place. Added wrapping connection controls and readable rule headings, corrected ERROR/EXPIRED reconnect handling, and changed the sync toast to acknowledge queued work rather than completed execution.
- Improved Today request layout, loading/error visibility, exact deadline display, and unmatched task navigation to Review. Application requests share deadline formatting and human-readable conversation names. Preserved existing theme tokens, local Aspekta, and dependency set.
- Replaced an incomplete canned-response browser preview with the actual backend and an isolated synthetic account. The initial preview Review crash was caused by a missing reason field in the test data; the real backend response renders Review, suggested matching, and correction fields. No product Review fallback was added solely to hide a faulty fixture. The preview does not connect to Google.
- Verification: 76/76 backend tests passed against configured PostgreSQL with REQUIRE_DB_TESTS=1 in the repeat, excluding gmail-sync.integration.test.js and phase2-conversations-bridge.integration.test.js because their teardown deletes all scheduler nonces/heartbeats. Do not treat those two suites as independently reverified by this audit. Client 11/11 tests, lint, formatting, production build, static security checks, and git diff --check passed; parser report matched 25/25 fixtures and Gmail spike tests passed 6/6. Date scoring currently checks flags/precision rather than exact resolved instants, so the fixture score does not establish deadline correctness.
- Reviewed README and folder documentation; updated status/verification claims and reopened failed phase gates. No file-layout change required a folder-structure update. Live Google OAuth/PubSub, remote cron, and browser-closed capture remain unverified; Google consent and the minimum independent trigger still belong to Phase 2.


## Phase 2 integrity fixes and local completion — 2026-12-14

- Fixed exact-cap cursor skips, receipt starvation inside large history records, and unbounded history-page traversal. Initial snapshot boundaries persist before backfill retries. Google calls respect abortable run budgets; scheduled work is bounded and rotated.
- Completion serializes with incoming generation updates; expired leases cannot complete/requeue/renew, and long-running jobs renew valid leases. Jobs are claimed just before execution. Maintenance failures remain visible in heartbeat/results.
- Rule selection uses newest versions, owner overrides only at equal versions, and ACTIVE requires matching deployed rule metadata plus a quality-gate reference. No real rule was promoted.
- Date parsing rejects invalid dates/clocks/offsets, competing/unrelated tokens, DST gaps and folds. Recruiter promises are separate from applicant deadlines. Scoring checks labelled instants/calendar dates across 30 sanitized synthetic fixtures.
- SHADOW/DISABLED captures preserve evidence and requests but cannot resolve requests, change opt-outs, or defer follow-ups. Approved outbound effects require an unambiguous older committed request in the matching role. Negative/question replies do not imply completion.
- Review approval/ignore, Done/Cancel, timing confirmation, request tasks and reminders reconcile transactionally. Added version-guarded request/task undo and evidence-link cleanup; explicit contact opt-outs remain respected on undo. Added a CSRF/owner/version-checked timing PATCH endpoint and client dialog.
- Fenced untargeted callbacks against disconnects during Google HTTP. Added operator-access disclosure and persistent remote-revocation guidance. Coverage now checks completed sync freshness, pending generations, failures, gaps, runner heartbeat and multiple inboxes.
- Conversation/request reads and client views paginate; request and audit responsibilities have concrete separate service files. Scheduler test cleanup uses only owned nonces and isolated heartbeat keys. Runtime retention purges bounded expired batches.
- Implemented dependency-free signed trigger/local CLI and Cloudflare config; checked current provider documentation. No external service/account/deployment was created. The user confirmed no deployed backend or Cloudflare setup.
- Verification: full backend suite 99/99 passed against PostgreSQL with REQUIRE_DB_TESTS=1, zero skips. Client 11/11, lint, format check and build passed; parser 30/30, spike 6/6, static checks, Prisma validation and three-migration status passed. Render checks used actual API responses from the existing isolated synthetic account for Today, list/detail, Review, account/coverage, login and deadline dialog. Browser automation failed after reset, so final visual click-through was not completed.
- Updated README, folder map, master plan and six-subphase plan. Only live Google OAuth/mailbox/PubSub and hosted browser-closed capture gates remain unverified; Phase 2 is locally implemented, not independently deployed/production signed off. No commit or push performed.


## Phase 3 plan review corrections — 2026-12-15

- Corrected the existing six-subphase plan and master contracts; no Phase 3 runtime implementation, migration, bot creation, messaging or deployment performed.
- Specified single-owner transaction-aware actions with durable outcome receipts; provider acknowledgments/edits remain outside transactions. Added outbox crash/expired-lease recovery, worker/binding generation fencing, bounded retries/dead-letter handling, uncertain acceptance and correction semantics.
- Made enqueueing atomic, reserved urgent dispatch budget, and specified owner-aware schema relations, update deduplication, pairing/session expiry and cleanup. Clarified confirmed-send counters, confirmed interview completion, promised dates, DST/quiet-hour behavior and existing preference key compatibility.
- Aligned local-vs-hosted prerequisites, current five-minute trigger versus earlier cadence suggestion, cumulative watchdog budget, canonical privacy settings and Phase 5 /capture deferral. Checked official Telegram creation/API/webhook documentation; live feasibility remains unverified.
- Documentation-only validation: reviewed diff, preserved exactly six subphases and unchecked implementation gates, checked local Markdown links. Application tests were not rerun because no application code changed. README reviewed; its existing planned Phase 3 link/status remains accurate. Folder structure unchanged.

## Phase 3 kickoff — existing spike review — 2026-12-15

- Inspected all spike files, prior Phase 0 decisions, the Phase 3.1 gate, and the existing scheduler implementation/configuration. Telegram, scheduler, and extension spike directories are empty placeholders; the earlier Telegram and hosting experiments were explicitly deferred, not completed.
- Verified 8/8 local tests using `node --test spikes/gmail-scope/check-gmail.test.mjs server/test/scheduler-trigger.test.js`. This verifies six Gmail regression cases and two mocked scheduler-trigger tests, not real Telegram delivery, hosted cron, quotas, cold starts, or phone receipt.
- Corrected the Phase 3.1 spike path to reuse the existing directories and root scheduler, documented remaining experiments in `spikes/README.md`, and corrected stale Phase 2 status/placeholder labels in the folder reference. README reviewed; no setup/status change required there.
- No live Telegram request, message, webhook change, deployment, migration, or Phase 3 application implementation performed. Before live tests: replace the token exposed in chat, establish a consenting private test chat and HTTPS endpoint, then measure delivery/callback/webhook and hosted trigger behavior. Feasibility exit gates remain unchecked; optional watchdog remains deferred and no watchdog investigation time was spent.

## Phase 3 kickoff — Telegram feasibility tooling — 2026-12-15

- Added a dependency-free standalone spike and seven tests under `spikes/telegram/`. CLI modes check bot identity/webhook status, exercise an expiring private-chat Start link plus one synthetic message/button, or serve a bounded loopback secret-header probe. No application module, schema, migration, deployment, or integration enablement was added.
- Polling refuses an existing webhook. Private-chat identity, random callback capability, message target, expiry and one-time consumption are checked in memory. This state is experimental and not durable production pairing/replay protection. Provider errors are sanitized, redirects refused, requests time-bounded, and ambiguous sends never automatically retried. No token, provider URL, chat identifier or raw update is logged; the user-facing one-time Start link is intentionally displayed for consent.
- Verified 15/15 local tests: seven Telegram tests, six Gmail tests, two scheduler trigger tests. `node scripts/static-checks.mjs` and `git diff --check` passed. Checked current official Bot API documentation. Live read-only `getMe` and `getWebhookInfo` passed: bot verified, no configured webhook, zero pending updates at the check. Initial sandbox network attempt failed; network-enabled read-only retry succeeded.
- Live private-chat exercise launched and awaits user Start/button interaction; no phone delivery or callback success is claimed without observed completion. Public HTTPS webhook delivery, cold-start/quota/cadence measurements and production durability remain open. The previously exposed token remains unchanged and still needs rotation through BotFather.
- Updated spike usage, README, folder reference, and the existing six-subphase plan. Phase 3.1 exit gates remain unchecked; no commit or push performed.

## Telegram live polling spike result — 2026-12-15

- User supplied a successful `node spikes/telegram/check-telegram.mjs exercise` terminal run: one-time Start redeemed, synthetic message accepted by Telegram, and private-chat inline-button callback verified. No real application or task was modified.
- Recorded this user-observed evidence in the spike README and Phase 3.1 plan. It does not prove public HTTPS webhook delivery, hosted scheduler reliability, cold-start latency, durable pairing/actions, or closed-browser production task delivery; those gates remain open.
- Documentation-only follow-up; application tests were not rerun. README reviewed and remains accurate; no folder changes or new setup commands. Diff whitespace check passed.


## Subphases 3.1 & 3.2 Completed — Phase 3 Schema, Guardian Policy, Outbox Dispatcher & Notification APIs (2026-12-15)

- **Spike cleanup verification:** Ran `node spikes/telegram/check-telegram.mjs check` against the replacement bot token (`{"botVerified":true,"webhookConfigured":false,"pendingUpdates":0}`), confirming clean webhook removal and token validity. Hosted backend cold-start and public HTTPS webhook measurements remain deferred pending deployment.
- **Subphase 3.1 — Schema, retention, account export/delete & Guardian policy (`prisma/`, `shared/retention.js`, `auth/`, `modules/notifications/`):**
  - Applied migration `20261215115000_phase3_notifications_telegram` adding `IntegrationKind.TELEGRAM`, `OutboxState.DEAD_LETTER`, `NotificationPriority`, `TelegramBinding` (partial unique indexes enforcing 1 active binding per owner/chatId/telegramUserId), `TelegramPairingAttempt` (SHA-256 `codeHash` only), `TelegramUpdateReceipt` (7-day dedup), and extending `NotificationOutbox` (`bindingId`, `bindingGeneration`, `reviewItemId`, `reviewVersion`, `priority`, `fenceToken`, `readAt`, `CHECK` binding constraint), `BotAction`, and `SchedulerHeartbeat`.
  - Updated `retention.js` (`TELEGRAM_PAIRING_TTL_MINUTES`, `TELEGRAM_RECEIPT_RETENTION_DAYS`, bounded purge), `account.service.js` (safe export excluding pairing hashes/chat IDs; deletion fencing & expired-lease `SENDING` check), and extended `PATCH /api/v1/me/preferences` (`allowUrgentDuringQuietHours`, `dailyBriefingTime`, bounded follow-up/check-in/nudge cadences) while preserving defaults for legacy users via `resolveGuardianPreferences`.
  - Built pure DST-safe `guardian.policy.js` (default 22:00–08:00 quiet hours with equal-endpoint disable, cold/repeat/portal/post-interview business-day rules, stop on reply/terminal/archive/opt-out, promised-date precedence, 21-day derived staleness, obsolete pre-deadline suppression, pre-dispatch check honoring user timezone) and `transport.contract.js`.
- **Subphase 3.2 — Transactional outbox, fenced dispatcher, scheduler slice & APIs (`modules/notifications/`, `tasks/`, `jobs/`, `coverage/`, `app.js`):**
  - Added `notification.intents.js` queueing `IN_APP` and active paired `TELEGRAM` intents atomically across task/review/undo writes (`assertNotSending` and cancellation ignore expired worker leases cleanly).
  - Implemented `notification.dispatcher.js` (`SKIP LOCKED` priority-ordered claims, expired-lease recovery, fence-token conditional commits outside DB transactions, `429 retry_after`, `DELIVERY_UNCERTAIN` retry caps, permanent `403` auto-revocation + `CoverageGap`, quiet-hours deferral, overdue summary conversion).
  - Reserved an urgent/due notification dispatch window in `scheduler.service.js` ahead of Gmail maintenance/backfill (bounded by `MAX_NOTIFICATIONS_PER_TICK`), persisting notification counts in `SchedulerHeartbeat`.
  - Added owner-scoped `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`, and extended `GET /api/v1/coverage` with `notificationBacklog` and `TELEGRAM` health/revocation status.
- **Verified (2026-12-15):**
  - **107/107** server tests passed against Neon PostgreSQL (`REQUIRE_DB_TESTS=1 npm test`, zero skips), including `phase3-guardian-policy.test.js`, `phase3-schema.integration.test.js`, and `phase3-notifications.integration.test.js` (using fake Telegram transport).
  - **11/11** client unit tests, Prettier format check, `oxlint --deny-warnings` (`0` warnings/errors), Vite build, **15/15** spike tests (`gmail-scope` + `telegram`), **30/30** parser holdout fixtures, `static-checks.mjs`, `prisma validate`, and `prisma migrate status` (`4 migrations`, up to date) passed.

## Subphases 3.3 & 3.4 Completed — Telegram Client, Pairing, Webhooks, Commands, Briefings & Replay-Safe Callbacks (2026-12-15)

- **Subphase 3.3 — Telegram client, formatter, pairing & webhook ingress (`modules/integrations/telegram/`, `scripts/configure-telegram-webhook.mjs`, `app.js`):**
  - Built injectable `createTelegramClient` mapping Bot API responses cleanly into `transport.contract.js` (`ACCEPTED`, `429 retry_after`, `403`/`bot was blocked` permanent block, `5xx` transient, `UNCERTAIN`), hashing the bot key (`deriveTelegramBotKey`) and redacting tokens, chat IDs, and raw payloads from logs and errors.
  - Built `telegram.formatter.js` enforcing `GENERIC` privacy by default (neutral alert + safe `APP_ORIGIN` link, zero company/role/time/mutation buttons) and `MINIMAL_DETAILS` sanitization (stripping URLs, emails, and phones); added `createTelegramTransport` wired in `app.js` when `TELEGRAM_ENABLED=true`.
  - Implemented `telegram.auth.js` (`requireTelegramWebhookSecret` with `timingSafeEqual`), `telegram.validation.js`, `telegram.service.js`, `telegram.controller.js`, and `telegram.routes.js` exposing `POST /api/v1/integrations/telegram/pair` (10-minute hashed single-use `/start` codes, superseding old unused attempts), `POST /api/v1/integrations/telegram/disconnect` (generation increment, binding deactivation, outbox cancellation), redacted `GET /api/v1/integrations/telegram/status`, and `POST /api/v1/webhooks/telegram` (private-chat enforcement, active-session verification, cross-account takeover rejection, `TelegramUpdateReceipt` dedup inside TX, replies strictly post-commit). Added operator CLI `scripts/configure-telegram-webhook.mjs`.
- **Subphase 3.4 — Commands, daily briefings & replay-safe callbacks (`prisma/`, `shared/retention.js`, `tasks/`, `review/`, `notifications/`, `scheduler.service.js`):**
  - Applied additive migration `20261215123000_bot_action_token_hash` adding `tokenHash @unique` and expiry indexing to `BotAction`, and updated `retention.js` (`BOT_ACTION_RECEIPT_RETENTION_DAYS = 7`) to prune expired capability receipts cleanly.
  - Added non-nesting `*WithTx` entry points in `task-management.service.js` (`actWithTx`) and `review.service.js` (`resolveWithTx`).
  - Built `telegram.commands.js` (`/today`, `/followups` with Gmail coverage honesty, `/interviews`, `/review` keeping offers/rejections/complex cases web-only, `/status`, `/sync` with 5-minute cooldown via `enqueueCoalescedSyncJob`, `/help`) and `telegram.callbacks.js` (random `BotAction` capabilities within Telegram's 64-byte limit, `MARK_TASK_DONE`, `SNOZE_TASK` preserving `dueAt`/`dueDate` with `SNOZE_PAST_DUE` alerts, `SKIP_TASK`, `MARK_SENT` recording `FOLLOWUP_SENT` causally while blocking opt-outs/terminal records, `CONFIRM_CAPTURE`/`IGNORE_CAPTURE` on simple non-terminal reviews, invalid-capability rate limits, idempotent replay receipts, and post-commit `answerCallbackQuery`/`editMessageReplyMarkup`).
  - Extended `guardian.policy.js`, `notification.intents.js`, `notification.dispatcher.js`, and `scheduler.service.js` (`preNotificationHooks`) for DST-safe per-owner local calendar `DAILY_BRIEFING` scheduling, stale-date cancellation, and live count summarization.
- **Verified (2026-12-15):**
  - **112/112** server unit & integration tests passed against Neon PostgreSQL (`REQUIRE_DB_TESTS=1 npm test`, zero skips), including `phase3-guardian-policy.test.js`, `phase3-telegram.integration.test.js`, and `phase3-telegram-workflows.integration.test.js` (using mocked Bot API `fetchImpl`).
  - **11/11** client unit tests, Prettier check, `oxlint --deny-warnings` (`0` warnings/errors across `37` files), Vite build, **30/30** parser holdout fixtures, **15/15** spike tests, `node scripts/static-checks.mjs`, `npx prisma validate`, `npx prisma migrate status` (`5` migrations, up to date), and `git diff --check` passed.
- **Remaining boundaries:** Phase 3 UI controls (`3.5`), live HTTPS Bot API webhook registration/delivery, and closed-browser hosted phone verification (`3.6`) remain open until frontend wiring and remote deployment.

## Subphase 3.5 Completed — Preferences Reconciliation, Telegram Coverage UI & Notification Drawer (2026-12-15)

- **Preference scheduling consequences (`auth.service.js`, `notification.intents.js`):**
  - Added `reconcilePreferencesOutbox` inside `updatePreferences` (serialized under owner advisory + `User` row locks): disabling daily briefings cancels pending `DAILY_BRIEFING` rows (`DAILY_BRIEFING_DISABLED`), changing `dailyBriefingTime` or `timezone` updates pending briefings, re-enabling preserves already-`ACCEPTED` briefings without replay, quiet-hour/urgent-override edits release or defer eligible `QUEUED` alerts cleanly, and cadence edits preserve existing manual reminders/snoozes.
- **Settings, Coverage & Notification UI (`client/src/features/`, `AppLayout.jsx`, `Icon.jsx`):**
  - Extended `SettingsPage.jsx` (`preferences.js`) with `allowUrgentDuringQuietHours`, `dailyBriefingTime`, and bounded reminder cadences (`followUpInitialDays`, `followUpRepeatDays`, `maxUnansweredFollowUps`, `portalCheckinDays`, `postInterviewBusinessDays`, `replyNudgeHours`).
  - Built `TelegramIntegrationPanel.jsx` (`telegramStatus.js`) in `CoveragePage.jsx` handling `404` disabled mode cleanly, explicit-click `/start` code generation with `4s` modal polling (stopping on pair/expiry/dismissal/unmount), local disconnect vs. Telegram bot-block (`REVOKED`) distinction, and redacted timestamps.
  - Built `NotificationHistoryDrawer.jsx` (`notificationFormat.js`) accessible via `Alerts` in `AppLayout.jsx` with cursor pagination, row deduplication, channel/state labels (`"Accepted by Telegram"` distinct from `"Delivered"`/`"Read"`), separate read state (`POST /api/v1/notifications/:id/read`), and restrained health visibility in `TodayPage.jsx`.
- **Verified (2026-12-15):**
  - `phase3-preferences.integration.test.js` passed against Neon PostgreSQL (`REQUIRE_DB_TESTS=1`), verifying quiet-hour release/deferral, briefing time updates, disable cancellation, non-replay of `ACCEPTED` briefings, preserved manual `remindAt`, and concurrent partial merges.
  - **15/15** client tests (`phase3-notifications.test.js` added), Prettier check, `oxlint --deny-warnings` (`0` warnings/errors on `43` files), and Vite production build passed.
- **Remaining boundaries:** Live hosted HTTPS webhook/cron/closed-browser delivery remains deferred (`3.6` hosted gates), and desktop/390px interactive browser inspection was verified by build/CSS/unit tests rather than automated live-browser screenshots.

## Subphase 3.6 Local Closeout — Real-Workflow Wiring, Failure Drills & Phase 3 Gate (2026-12-15)

- **Domain wiring fixes revealed by real-workflow tracing:**
  - `task-management.service.js`: wired explicit `INTERVIEW` completion (`action === 'done'`) to schedule `POST_INTERVIEW_FOLLOWUP` using `postInterviewBusinessDays` (default 3 business days) or `ConversationRequest.promisedDate` precedence (suppressing on terminal/archived/opt-out records), ensuring elapsed `INTERVIEW.dueAt` alone never implies completion.
  - `conversation-request.service.js`: extended `promisedDate` deferral to include `POST_INTERVIEW_FOLLOWUP` alongside `COLD_FOLLOWUP` and `PORTAL_CHECKIN`.
- **Failure drills (`server/test/phase3-drills.integration.test.js`):**
  - Verified full `capture -> task -> outbox -> tick -> notifications history -> mark read` (notification `readAt` remains independent from task completion and enforces cross-owner `404`).
  - Verified elapsed interview time creates zero post-interview follow-up, explicit `done` creates `POST_INTERVIEW_FOLLOWUP` honoring `promisedDate`, expired-lease recovery fences stale worker commits, `DELIVERY_UNCERTAIN` retries 5 times before `DEAD_LETTER`, `beforeSend` aborts mid-dispatch if privacy flips from `MINIMAL_DETAILS` to `GENERIC`, missed past-date `DAILY_BRIEFING` cancels cleanly, and `URGENT` priority drains ahead of routine work.
- **Final local Phase 3 checks (2026-12-15):**
  - **123/123** server unit & integration tests passed against Neon PostgreSQL (`REQUIRE_DB_TESTS=1 npm test`, zero skips).
  - **15/15** client tests, Prettier check, `oxlint --deny-warnings` (`0` warnings/errors on `43` files), and Vite build passed.
  - **30/30** parser holdout fixtures, **15/15** spike tests, `node scripts/static-checks.mjs`, `npx prisma validate`, `npx prisma migrate status` (`5` migrations, up to date), and `git diff --check` passed.
- **Deferred hosted gates:** No hosting service, Cloudflare Cron worker deployment, public HTTPS Telegram webhook registration, or closed-browser real-phone verification was executed locally; those remain open for deployment.
- **Verification boundary:** The 3.3–3.4 integration suites use mocked provider HTTP against real PostgreSQL. They establish local contracts; live hosted delivery remains a separate gate.

## Phase 3 backend audit and corrections through 3.4 — 2026-12-15

- Reviewed the existing six-subphase plan, schema/migrations, notification policy/intents/dispatcher, Telegram transport/pairing/commands/callbacks, owner transactions, task mutations, integration tests, and current Settings UI. Preserved the user's staged work; no deployment, live bot request, commit or push performed.
- Serialized webhook effects with the existing owner lock and update-ID lock. Pair redemption follows the same owner/attempt lock order and holds a session share lock against concurrent revocation. Unique-constraint errors are acknowledged as duplicates only when a matching processed receipt actually exists.
- Added savepoint rollback around multi-step callback mutations, preventing a rejected capture from committing an earlier task completion. Separate Mark Sent capabilities for the same task generation cannot record multiple sends. Portal inspection uses Done instead of Mark Sent. Snooze arguments are cryptographically bound to the stored capability hash, and expired target validity is no longer extended. Previously issued unbound Snooze buttons are rejected; request a fresh keyboard using /today.
- Added transactional neutral command-result fallback intents without persisting raw updates, private reply text or plaintext callback capabilities. Immediate replies remain post-commit, recheck destination generation/privacy, and mark the fallback accepted only after provider acceptance. A failed reply or process crash leaves a safe dashboard receipt for the dispatcher; duplicate webhook delivery does not rerun the command/action.
- Fenced send completion and permanent-block handling against disconnect/re-pair and domain changes; recheck lease/context/privacy after keyboard preparation. Reclaimed uncertain sends count toward bounded exhaustion. Empty owner scopes no longer become global scopes. Briefing enqueueing serializes per owner.
- Wired Guardian deadline warnings and reply nudges into transactional outbox creation, including the actual OFFER_DEADLINE task type. Initial cold/portal reminders use configured cadence anchored to the event; confirmed cold follow-ups create at most the remaining allowed repeat. Added versioned correction alerts for already-accepted task notifications. Summary counts query the complete task set instead of reporting preview sizes as totals.
- Added `server/test/phase3-audit.integration.test.js` covering rollback, tampered Snooze arguments, duplicate Mark Sent capabilities, durable fallback/update deduplication, totals beyond 100 tasks, real warning enqueueing, preference-based follow-up cadence/caps, correction dispatch and re-pair races. Updated existing assertions to include future policy warnings.
- Verification: full PostgreSQL-backed suite 121/121 passed with REQUIRE_DB_TESTS=1, zero skips; client 11/11, lint, formatting and production build passed. Changed backend modules passed warning-free oxlint; 15 spike tests, 30 parser fixtures, static security checks, Prisma validation and migration status (five migrations, current) passed. Initial restricted-network database run failed; network-enabled runs succeeded. No new schema migration was required by these fixes.
- After the final immediate-reply privacy/generation guard, all 13 affected Telegram/audit tests passed against PostgreSQL with zero skips. Corrected a missing NotFoundError import on invalid interview targets. Final static checks, backend lint, local documentation links and both working/staged diff whitespace checks passed.
- Reviewed and updated README, folder reference and existing Phase 3 plan. 3.5 and 3.6 remain unstarted: preference-change reconciliation, frontend pairing/history/accessibility, remaining concurrency/domain drills and real hosted closed-browser verification are explicitly planned, not marked complete. Deployment remains deferred; do not create services or tunnels without a new request.

## Five audit fixes and responsive UI verification

- Scoped interview promises to the current interview boundary and conversation/origin, excluding cancelled requests. Both entry points schedule 09:00 on the next local calendar date. Regression fixtures include an older unrelated promise and UTC+14/UTC-12 dates.
- Dispatch existing alerts before bounded briefing preparation, then use remaining capacity for prepared briefings. Every fifth claim prefers routine work within a dispatcher instance.
- Restore same-day unsent briefings cancelled by disabling, while preserving accepted rows. Discard obsolete history Load more responses after filter changes/refresh.
- Applied additive migration 20261215180000_notification_acceptance_time to the configured development database. New acceptedAt is independent of read/update time. Historical timestamps remain unknown.
- Verification: full backend 123/123 with zero skips after initial fixes, followed by 11 affected edge tests after timezone/scheduler changes. Client 15/15, lint, formatting, build, static checks, parser 30 fixtures and spike 15 tests passed.
- Real browser walkthrough used isolated synthetic account at 1440x900 and 390x844. Checked Settings, Coverage, empty/populated notification history, pagination/filter switching, mark-read and Escape. Mobile dialog width 341px with no horizontal page overflow. Telegram stayed disabled. Initial sign-in needed a network-enabled local backend for database access.
- Reviewed README and updated existing phase/master/folder documentation. Hosted gates remain open.

- Final rerun of the two affected interview/scheduler and Telegram workflow suites passed after the final scheduling refinement. Prisma validation and all six migration records are current. Synthetic UI account/fixtures were removed. Final diff whitespace check passed.

## Phase 4 extension plan documented

- Added the explicitly requested PHASE_4_PLAN.md, covering six proposed subphases, installation security, permitted extraction, durable queue/receipts, portal capability registry, optional P1 snapshot and unpacked-extension verification.
- Recorded popup states and the Architectural / Aspekta direction. Removed the companion mockup's unintended account selector and pin/close controls from the planned design. Portal choice, optional snapshot scope and final interaction details remain pending discussion.
- Linked the plan from README/master plan/folder reference. This is documentation work; no implementation or exit check is marked complete.
- Checked local Markdown targets, six-subphase structure and Git diff whitespace. Runtime tests were not rerun because application code did not change.

## 2026-12-20 — Phase 4.1 pairing and Phase 4.2 capture popup

- Added additive migration `20261215200000_extension_installations` with hashed installation credentials and single-use owner/session-bound pairing capabilities. Applied it to the configured development database; Prisma validates and all seven migrations are current. No deployment occurred.
- Added feature-local extension routes/controller/service/validation, composed in `app.js`. Settings issues ten-minute codes with CSRF; concurrent redemption has one winner, replacement codes supersede unused codes, and revoked/expired issuing sessions cannot redeem. Installation tokens expire after 90 days, are scoped to capture/self-status and can be revoked by their owner. Pairing has a separate auth limiter; the existing API limiter also applies.
- Strict capture input accepts only explicit Saved/Applied events and bounded metadata. Server resolves ownership, installation, source and confirmation. Added an internal-only explicit confirmation option to existing ingestion so unambiguous user-confirmed extension events commit directly while ambiguous matches still enter Review. Public manual/provider restrictions remain intact. Existing owner transaction and receipt handling preserve atomicity and retries.
- Export includes safe installation metadata, never token/code hashes. Account deletion cascades installation/pairing records. Operational retention purges expired/consumed pairing capabilities. Coverage describes assisted capture with UNKNOWN browser health and makes no automatic-portal/live-browser coverage claim.
- Added dependency-free MV3 source under `extension/`: fixed-origin cookie-free API transport, exact popup sender checks, trusted-context-only local credential storage, restrictive CSP, bounded JSON-LD reader, editable fields and user-confirmed event construction. Only the synthetic local fixture origin is enabled for extraction; other sites get manual entry and a safe browser URL without injection. Current URL is preserved instead of trusting page canonical links. No real portal policy/automatic observer is enabled before 4.4.
- Popup reuses pearl/ink semantic tokens and bundled licensed Aspekta. Implemented Connect, reading geometry, editable fields, native field validation, Saved/Applied/duplicate/Review acknowledgements, retained-upload retry and explicit local disconnect/discard controls. Buttons have restrained active motion, visible keyboard focus and reduced-motion handling. Result headings receive focus and identity text is rendered as text. Settings pairing codes disappear on expiry and controls handle loading/errors/empty lists.
- One in-flight capture is persisted before upload and retained until a matching durable receipt or explicit discard. Retries preserve UUID and fields. Re-pairing is blocked while pending; disconnect requires explicit pending discard. This is the minimum ambiguous-upload recovery needed for 4.2, **not** delivery of 4.3's multi-item queue, backoff, automatic wake-ups, retention or browser-restart guarantees. Remote revocation cannot erase offline local storage; it prevents subsequent uploads.
- Added synthetic `tests/fixtures/portals/generic-job.html`, a loopback fixture-only server, extension reader/worker tests, PostgreSQL integration coverage and CI extension test/build steps. Build copies the existing font/license/theme into ignored `extension/dist`; no new runtime dependency or empty adapter scaffolding was added.

### Checks actually run

- Full PostgreSQL backend: `REQUIRE_DB_TESTS=1 node --test --test-concurrency=2` — **125 passed, zero failed/skipped**. Initial unbounded `npm test` reported Phase 3 failures (including a five-second interactive transaction timeout); independent rerun of the two affected suites passed **10/10**, followed by the full bounded run. No unrelated timeout increase was introduced.
- New integration checks include pairing CSRF, supersession, concurrent redemption, expiry/revoked session, token expiry/scope, forged owner/evidence, unsafe URLs, oversized fields, Saved→Applied identity, stable duplicate receipts, changed-payload conflict, cross-owner revoke, secret-free export, revocation and owner-deletion cascades.
- Extension tests: **4/4**; cover explicit kind/field validation, job-query preservation, unsafe URLs, competing postings, malformed/oversized metadata, trusted message senders/storage access, restricted/unknown/missing tabs, navigation changes, no unauthorized injection, durable pending UUID/retry, re-pair blocking and explicit discard. Extension build passed.
- Client: **15/15 tests**, lint, formatting and production build passed after final component changes. Extension/new backend module lint and formatting passed. Root static security checks, parser holdout (**30** sanitized fixtures), Prisma validate/status and Git diff whitespace checks passed. Existing Gmail/Telegram spike suites were not rerun for this extension-only change.
- Browser-rendered popup walkthrough used actual built markup/CSS/font with a **test-only transport bridge**, not Chrome extension APIs. Checked Connect, editable fields, optional-field expansion, Saved, Applied, pending and Review. At 390×600, the available content width and scroll width both measured 375px with the vertical scrollbar; fixed the initial horizontal overflow. Computed font was Aspekta. This verifies presentation, not actual MV3 transport or permissions.

### Remaining verification and approval boundary

- Attempted the actual Edge unpacked installation after explaining the local test. Automatic approval review blocked **Load unpacked** because the user's “what” then “continue” was not considered specific installation/permission approval. Nothing was installed. Restored Developer mode to its prior off state. Asked explicitly for installation approval; real extension pairing/fixture-to-backend, popup-close/worker-restart and browser-restart drills remain unverified.
- The synthetic UI account created in preparation was removed by exact ID/email. The temporary transport preview was kept outside tracked source. No real messages/job submissions were read or sent; external adapters stayed disabled for local test preparation.
- Reviewed/updated README, master plan, active Phase 4 plan and folder reference. Phase 4.1 automated gates are checked; 4.2 implementation is documented with the real runtime gate explicitly open. Later subphases and hosted release gates remain open. No commit or push was made.
- Browser implementation references reviewed: [Chrome storage access levels](https://developer.chrome.com/docs/extensions/reference/api/storage) and [cross-origin extension requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests). Real portal terms/capability review remains in 4.4.

## 2026-12-20 — Actual unpacked Edge verification completed

- The owner explicitly approved installing the local `extension/dist` build in Edge, resolving the earlier approval blocker. Loaded it through Edge’s normal extension manager; HireOrbit Capture 0.1.0 appeared as an enabled unpacked extension. No deployment or marketplace publishing occurred.
- Used the real local backend and client with Gmail, Telegram and scheduler disabled, plus the loopback synthetic job fixture. Created one isolated synthetic account, signed in through the normal login UI and issued a pairing code through Settings → Source coverage → Browser capture. Did not save its password in Edge.
- Opened the real native popup from Edge’s Extensions menu. Pairing succeeded, credential persisted across popup reopen, and JobPosting extraction populated Orbit Studio / Frontend Engineer / current job URL. The local Aspekta/pearl/ink design, keyboard focus and scrollable 390px popup rendered correctly.
- Save opportunity returned Opportunity saved and Open application reached a Saved application. Reopened the popup, selected I submitted, received Application recorded and opened the **same** application ID. Workspace history showed Listing saved and Application confirmed with Extension / User confirmed provenance and the stage advanced to Applied without extra Review approval.
- Refreshed Settings to verify installation metadata, then revoked the test installation through its Revoke control. The next popup capture was rejected with reconnect guidance and retained locally. Closing/reopening preserved the pending company/role. Disconnect without checking discard was rejected; explicitly checking discard and disconnecting returned to Connect.
- Final direct database inspection confirmed **one Applied application, two capture rows and one revoked installation** for the synthetic owner. The rejected post-revocation upload created no extra capture. Removed that owner by exact ID/email and its cascaded test records. The installed extension remains locally disconnected; no test credential/pending capture remains in it. Restored Edge Developer mode to its prior off setting and closed the test tabs. Stopped only the local processes started for this verification.
- No application code changed during this follow-up, so the previous 125-backend/15-client/4-extension automated results remain the baseline. Updated README, master/Phase 4 plans, folder reference and this log; checked local Markdown links and diff whitespace. Full browser restart, deliberate worker termination, network-loss/ambiguous-ack drills, multi-item queue and real portal validation remain their planned 4.3–4.6 gates. No commit or push was made.


## 2026-12-20 — Phase 4.3 queue and 4.4 assisted capture implementation

### Delivered

- Implemented the owner-selected assisted workflow: open popup, enter/verify job identity, explicitly confirm Saved/Applied. No real portal scraper, passive observer, success-page detector or optional portal host permission is enabled. Indeed, Instahyre, Naukri, Wellfound, LinkedIn, Cutshort and Internshala use manual fields with a safe browser URL; only the owned localhost fixture can run the reader.
- Added one canonical capability registry under `server/src/config/`, copied/inlined into the build and exposed through authenticated installation inventory to Coverage. Exact host matching excludes lookalikes. Runtime/build restrictions pin the reader to `http://localhost:4174` even if registry entries change. Server attribution uses known channel enums; Indeed uses OTHER, retaining its URL. No migration or new dependency was needed.
- Replaced single pending storage with a versioned, serialized multi-item queue, idempotent legacy migration, immutable payload/UUID, installation binding and fenced 60-second claims. Persist before sending; network I/O does not hold storage mutation locks. Late responses cannot restore discarded claims. Unchanged UI reads do not rewrite storage.
- Added bounded automatic retry (eight attempts), exponential jitter, Retry-After cooldown, startup/install/alarm recovery and typed safe HTTP errors. Storage failures/overflow do not acknowledge or erase new work. Authentication pauses the installation; reconnect cannot transfer pending work to another account. Rejected/conflicting corrections require checking/exporting/discarding the original before a new explicit capture.
- Queue limits: 100 entries / 1 MiB; seven-day unresolved payload retention, 24-hour acknowledged receipts, cleanup on worker/UI/alarm wake. Expiry warns that server status can be unknown; closed browsers cannot run cleanup or uploads. Rapid identical unresolved commands coalesce for 60 seconds; Saved and Applied stay distinct.
- Added expandable queue statuses, stable keyboard focus/confirmation controls, retry, internal receipt links, confirmed removal and credential-free JSON export. Refresh does not overwrite editable form state. Terminal failures/reconnect/expired entries stop promising automatic retries. Existing local Aspekta, pearl/ink tokens, keyboard focus and reduced-motion rules remain in use.

### Verification actually run

- `node --test extension/test/*.test.mjs`: **17 passed, zero failed/skipped** after final changes. Tests cover queue migration, concurrency/fencing, lost response/stable UUID, storage failure, installation isolation, throttle/retry bounds, capacity/retention, immutable payloads, schema preservation, real worker-module recreation with mocked Chrome storage/startup events, transport errors, reader safety, seven portals across synthetic page states and the self-contained built package.
- `REQUIRE_DB_TESTS=1 node --test --test-concurrency=1 test/phase4-extension.integration.test.js test/records.integration.test.js`: **11 passed, zero failed/skipped** against configured PostgreSQL. Added authenticated seven-portal inventory and LinkedIn manual source attribution; existing tests verify pairing, ownership, stable receipts, revocation, records, export and deletion. Initial sandboxed run failed to connect to PostgreSQL; authorized network-enabled rerun passed. This is a targeted rerun, not a new full-backend result. The earlier full 125-test result remains the 4.1/4.2 baseline.
- Client **15 passed**; lint, format check and production build passed. Extension/new backend module lint, formatting, extension packaging and root static security checks passed. No schema change; Prisma migration commands and unrelated spike/live Gmail/Telegram tests were not rerun.
- Reviewed changes and documentation consistency; final diff whitespace and local documentation links checked. README, master plan, active Phase 4 plan and folder reference updated with actual scope and open gates. Fixed the folder tree's misplaced root extension entry.

### Native verification limits and cleanup

- Earlier Edge Reload attempts were interrupted by physical-Escape computer-use stop signals. A successful **0.2.0** manifest reload was not observed. The user explicitly authorized completing unaffected tests/docs and reporting pending browser work. Historical actual 0.1.0 pairing/Saved→Applied/revocation checks do not validate the new queue.
- Still pending: native 0.2.0 reload/alarms permission; popup queue states, keyboard/scroll and export download; Coverage portal-mode walkthrough; two captures across backend outage and popup close; actual worker termination/full browser restart with alarm recovery; real-runtime revoked/429/accepted-but-lost-response drills. Exact steps are in the active Phase 4 plan. Deterministic automation covers the underlying fault paths but does not replace these gates.
- Edge Developer mode must remain enabled for this unpacked build; turning it off disabled it during testing. Corrected local setup instructions. No real portal page reading or application submission was performed.
- Removed the uniquely identified synthetic queue UI owner by exact ID/email (one record plus owned cascades). Stopped only the three local backend/client/fixture sessions created for this verification. No private user data was removed. Nothing was deployed, committed or pushed.

### References reviewed for capability and worker behavior

- [Chrome alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms) and [worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle): critical state is persisted; alarms are rebuilt on wake and browser suspension can delay work.
- Policy sources recorded in the registry: [Indeed](https://www.indeed.com/legal), [LinkedIn](https://www.linkedin.com/help/linkedin/answer/a1341387), [Wellfound](https://wellfound.com/terms), [Cutshort](https://cutshort.io/terms). Reviewed restrictions keep real-site readers disabled. [Instahyre](https://www.instahyre.com/terms-and-conditions/) and [Naukri](https://www.naukri.com/termsconditions) could not be retrieved for complete first-party review; [Internshala](https://internshala.com/terms) did not establish authorization for this reader. Those entries remain UNVERIFIED, not declared permitted or subject to an invented blanket prohibition.


## 2026-12-21 — Phase 4.5 snapshot and 4.6 local verification

- Added a single owner-aware ApplicationSnapshot, additive migration, 25,000-character/source/revision constraints, explicit replacement, metadata-only audit and current-copy export/cascading deletion. GET/PUT snapshot routes remain separate from general application responses; same-text saves are no-ops and stale/concurrent replacements conflict. Eight migrations are applied to the configured development database; Prisma generate/validate/status passed. No deployment occurred.
- Added an on-demand Job description tab with local Aspekta/pearl/ink styling, keyboard-accessible tabs, retained drafts and explicit stale-revision reconciliation. Snapshot changes never advance stage. User paste is the delivered source; no real-site reader, selected-text extraction, arbitrary fetching or Gmail text persistence was added.
- Optional popup description is sent once in memory for its matching upload, never persisted in queue/storage. Core capture commits independently of a failing snapshot transaction. Existing different snapshots cannot be replaced through capture retry. Clear draft clears only unsaved text; offline/Review/unknown outcomes require explicit saving/checking in the workspace.
- Full PostgreSQL backend: REQUIRE_DB_TESTS=1 node --test --test-concurrency=2 — **126 passed, zero failed/skipped** (365 seconds). New snapshot coverage includes owner/CSRF/input boundaries, inert text, idempotence, concurrent replacement, unchanged application version, generic-record exclusions, optional-failure isolation and export/delete. Client **15 passed**; extension **17 passed**, including ephemeral JD/storage/export exclusions. Client lint/format/build, extension/new-module lint/format/build, root static checks and 30 parser holdout fixtures passed. No live Google/Telegram tests rerun.
- Real Edge workspace walkthrough used one synthetic owner: normal sign-in/Quick capture, snapshot empty/editor/save/read, literal script-like text, explicit replacement, local backend outage with preserved draft, successful recovered replacement. Desktop and iPhone SE **375 × 667 emulation** were inspected; Coverage showed all seven manual portal modes. No physical mobile-device claim.
- Initial Edge extension inventory appeared empty while still loading; after owner confirmation, the refreshed list showed existing 0.2.0 and it was reloaded successfully. Native popup paired, saved an optional JD and performed Saved→Applied on the same application. Database inspection confirmed one native Applied application, two captures and one snapshot. Receipt Open application reached that record.
- Controlled native outage: queued two distinct opportunities, one with JD; both survived popup close/reopen and extension reload/worker recreation. Restoring the backend triggered automatic alarm recovery to zero pending, one Saved application each, and no snapshot for the offline JD. Queue JSON download contained four entries without credentials or description text. Export file and test data are synthetic only.
- Prepared and validated ignored extension/releases/hireorbit-capture-0.2.0.zip (15 runtime entries, local font/license, manifest alarms permission, no env/test fixtures). A temporary ignored loopback-only fault proxy forwards only to the local test backend and injects 429/lost responses without logging credentials or request bodies; no production code or environment files were altered for fault injection.
- Real 429 left the native capture queued with a persisted cooldown. Additional final fault outcomes and cleanup are recorded below. Full browser restart in an isolated profile, ambiguous Review popup and any uncompleted native fault drill remain explicitly open. Automated checks do not substitute for these gates. No unrelated user tabs were closed.
- Reviewed/updated README, master plan, Phase 4 plan and folder reference. Phase 4 implementation is delivered; unchecked native gates prevent claiming every release check complete. Nothing deployed, committed or pushed.

- Final fault evidence: native 429 remained pending; a local proxy then dropped exactly one real backend acknowledgement after commit. The queue retained its original UUID and uncertain state. Direct inspection confirmed one application/event for Rate Limit Orbit. A completed native duplicate-receipt walkthrough was not conclusively observed; deterministic retry/idempotency tests pass. Full browser restart, native ambiguous Review and final revoked/uncertain-receipt UI drills remain open.
- Cleanup removed the synthetic owner by exact ID/email and invalidated its server installation. Only our three browser test tabs were closed; unrelated tabs were preserved. The installed extension can retain synthetic local receipts/invalid test credentials (and an uncertain test entry); before personal pairing, check/discard only this synthetic work through Connection settings and disconnect. No browser storage was edited through hidden APIs. Stopped our local client/backend/fixture/fault-proxy sessions. Moved the validated synthetic export into ignored server logs.


## 2026-12-21 — Phase 4 remaining local gates closed in isolated Chromium

- Added repeatable `tests/e2e/phase4-browser.mjs` for the actual unpacked MV3 extension worker/action popup and existing local API. Playwright 1.66.1 and Chromium 161 were installed only under ignored server logs; no production package/lockfile changed. No personal browser profile or existing tabs were opened or altered.
- **Five acceptance groups passed:** real Settings/popup pairing; full browser process exit/relaunch preserving two offline captures and automatic alarm recovery; committed-but-dropped HTTP acknowledgement replay with original UUID and exactly one event; ambiguous Review routing and explicit separate-application resolution with both existing candidates untouched; Settings revocation preventing ingestion and requiring explicit discard before disconnect.
- Restart proof checked the old process had exited and the reopened browser had a different PID. Normal retry/alarm delays were preserved. The lost-response run exercised Chromium's automatic HTTP replay and observed Already recorded; assertions verified repeated requests retained one capture ID and one durable application event.
- Harness corrections during verification: ordinary extension-tab loading was correctly rejected by the trusted-sender guard, so the runner now attaches to the actual browser-action popup through Chrome target sessions (DOM actions only). The Settings pairing-code locator was scoped to the 32-character code. The lost-response assertion accepts either browser-level replay or explicit Retry because Chromium can recover before a pending screen appears. Production application/security code was unchanged.
- Cleanup passed: the exact synthetic owner and fresh profile were removed in finally; browser and loopback servers closed. The credential-free ignored report records completed=true and both cleanup flags=true. Removed the earlier exploratory smoke profile as well. Temporary browser/runtime cache remains ignored for reruns; no user profile data was copied. The client process started for these checks was stopped.
- Checks actually rerun: isolated acceptance **5/5**, extension unit/regression **17/17**, new runner lint/format, root static security and diff/local Markdown link checks. The preceding full **126 backend**, **15 client**, builds, Prisma **8-migration** and **30 parser-fixture** results remain the baseline; no production code changed to justify repeating those suites.
- Updated README, master plan, active Phase 4 plan and folder reference. Phase 4 (4.1–4.6) is now complete for the approved local assisted-capture scope. Live Google/Telegram/hosted cron and later phases remain separate; nothing deployed, committed or pushed.
