# HireOrbit Development & Decision Log

Canonical plan: [HIREORBIT_MASTER_PLAN_V4_2.md](plan/HIREORBIT_MASTER_PLAN_V4_2.md)  
Target layout: [FOLDER_STRUCTURE.md](FOLDER_STRUCTURE.md)  
Phase 1 breakdown: [PHASE_1_PLAN.md](phases/PHASE_1_PLAN.md)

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

## Subphase 1.6 — Client Implementation and Pearl + Ink Theme (In Progress, 2026-12-13)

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
- **Remaining exit checks:** full review resolution and confirmed export download
  in the browser; browser invite acceptance remains unverified (API acceptance
  was exercised). A previous in-app browser download wait timed out, so no download
  success is claimed. Phase 1.6 and Phase 1 remain in progress.
- Updated the existing plan, folder guide, README, and engineering boundaries;
  no separate planning document was created. External adapters and delivery remain
  later phases; this UI does not imply connected sources or notifications.
