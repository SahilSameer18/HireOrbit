# HireOrbit — Phase 1 Implementation Plan (6 Subphases)

Canonical spec: [HIREORBIT_MASTER_PLAN_V4_2.md](../plan/HIREORBIT_MASTER_PLAN_V4_2.md) (§9, §10, §13, §14.1, §16, §17 Phase 1)  
Folder layout: [FOLDER_STRUCTURE.md](../FOLDER_STRUCTURE.md) | Decisions: [DEVLOG.md](../DEVLOG.md)

**Goal:** Build one durable, owner-isolated PostgreSQL event, matching, review, and task core—plus the minimal UI slice—that works completely independently of Gmail, Telegram, and the Chrome extension.  
**Estimated effort:** 5–7 focused blocks (Checkpoint 1 target: end of Week 2).  
**Baseline already in place:** Express 5 + Zod env + Pino redaction + Helmet + rate limits + Prisma 7.10.1 (`@prisma/adapter-pg`) connected to Neon PostgreSQL + Vite/React/Tailwind v4 client scaffold.

> **Documentation Rule:** After completing **every phase and subphase**, update `docs/DEVLOG.md`, mark progress in the active phase plan (`docs/phases/`), update `docs/FOLDER_STRUCTURE.md` if layout changed, and update `README.md` whenever status, setup steps, or commands change.

---

## Subphase 1.1 — CI Static Guardrails & Core Neon Schema *(Completed — 2026-12-13)*

**Scope:** Lock down security invariants in CI and migrate only the Phase 1 database tables onto Neon.

### Tasks
1. **Static security checks (`scripts/static-checks.mjs`):**
   - Fail if any source file references Gmail send APIs (`messages.send`, `drafts.send`).
   - Fail if any `logger.*` call logs raw mail fields (`emailBody`, `rawBody`, `snippet`, `subject`) outside logger redaction config.
   - Fail if any file under `tests/fixtures/private/` or `spikes/**/private/` is tracked by git.
2. **Core crypto helpers (`server/src/shared/crypto.js`):**
   - High-entropy random token generator, SHA-256 token hashing (for invites/sessions), and constant-time comparison.
3. **Phase 1 Prisma schema (`server/prisma/schema.prisma`):**
   Migrate only Phase 1 tables (defer Phase 2 `Conversation`/`ApplicationThread`, Phase 4 `ApplicationSnapshot`, and P2 `RuleFeedback`):
   - **Auth:** `User`, `Invite`, `Session`
   - **Core tracking:** `Application`, `Contact`, `ApplicationContact`, `Touchpoint`, `CaptureEvent`, `SourceReceipt`, `ApplicationEvent`, `CompanyAlias`
   - **Workflow & reliability:** `ReviewItem`, `ActionTask`, `Job`, `NotificationOutbox`, `AuditLog`, `CoverageGap`
   - **v4.2 contracts & gates:** 4 request enums (`REPLY_REQUIRED`, `DOCUMENT_REQUIRED`, `ASSESSMENT_REQUIRED`, `INTERVIEW_CONFIRMATION`), manually authored `RecognitionRule` registry (`DRAFT | SHADOW | ACTIVE | DISABLED`), and `BotAction` contract types.
   - Enforce `userId` on all tenant-scoped tables and owner-aware composite foreign keys / indexes.
4. **Migration & CI workflow (`.github/workflows/ci.yml`):**
   - Run `npx prisma migrate dev --name phase1_core` against Neon `DIRECT_URL`.
   - Set up CI running `static-checks.mjs`, `server` tests, and `client` lint + build.

### Deliverable & Exit Check *(Verified 2026-12-13)*
- [x] `node scripts/static-checks.mjs` passes.
- [x] Migration `20261213120543_phase1_core` (with partial unique index on `CaptureEvent`) applied to Neon; `npx prisma migrate status` up to date.
- [x] `server/src/shared/crypto.js` (`crypto.test.js`) and `server` `npm test` (`11/11`) pass; `client` lint (`0` warnings/errors) & build pass.
- [x] `.github/workflows/ci.yml` added.

---

## Subphase 1.2 — Invite-Only Auth, Sessions, CSRF & Tenant Isolation *(Implemented — 2026-12-13; expanded database verification pending)*

**Scope:** Private invite-only authentication with revocable sessions and strict server-side owner isolation.

### Tasks
1. **Packages (`server/`):** Install `argon2` (password hashing) and `-D supertest` (HTTP + DB integration tests).
2. **Middleware extraction (`server/src/middleware/`):**
   - Move `requestId`, `rateLimit`, and `errorHandler` out of `app.js` and add typed domain errors (`ConflictError` → `409`, `DomainError` → `422`, `NotFoundError` → `404`).
   - Add `requireSession` (resolves user from SHA-256 hashed `HttpOnly` cookie, rejects expired/revoked sessions).
   - Add `requireCsrfOrigin` (same-origin `Origin` + CSRF token validation on state-changing routes).
3. **Auth module (`server/src/modules/auth/`):**
   - `POST /api/v1/auth/invite/accept` — validates single-use expiring `Invite`, hashes password with Argon2id, creates `User` + initial `Session` cookie inside a transaction.
   - `POST /api/v1/auth/login` — verifies password, issues a fresh session token, generic auth error on failure, strict login rate limit. Other active device sessions remain valid until expiry or logout.
   - `POST /api/v1/auth/logout` — revokes current `Session` and clears cookie.
   - `GET /api/v1/me` & `PATCH /api/v1/me/preferences` — timezone, quiet hours, reminder preferences.
   - `scripts/create-invite.mjs` — CLI helper to mint a single-use invite token for Sahil / invited friends (no public signup route).

### Deliverable & Exit Check *(Verified 2026-12-13)*
- [x] `argon2` and `supertest` installed; `server/src/utils/` (`errors.js`, `asyncHandler.js`, `timezone.js`) and `server/src/middleware/` (`requestId.js`, `rateLimit.js`, `validate.js`, `errorHandler.js`, `requireSession.js`, `csrf.js`) wired into `app.js`. Auth cookie helpers now live in the auth module.
- [x] `server/src/modules/auth/` (`auth.validation.js`, `auth.controller.js`, `auth.service.js`, `auth.routes.js`, `auth.cookies.js`, `auth.utils.js`) and `scripts/create-invite.mjs` implemented.
- [x] Original delivery recorded a passing live Neon PostgreSQL integration test (`server/test/auth.integration.test.js`): single-use invite acceptance, CSRF/Origin checks, logout session revocation, fresh login tokens, and two-user isolation (`assertOwned` → `404` and composite FK enforcement). This historical result does not cover the expanded tests added in the review below.

---

### Review Follow-up (2026-12-13)

- [x] Readability follow-up: expanded dense routes, nested objects, test setup, and error handling; added intent comments and saved the spacing/comment conventions in `AGENTS.md`. Re-ran 21 backend tests, backend lint, and static checks successfully; database verification remains pending below.
- [x] Routes contain endpoint wiring only; `app.js` constructs dependencies. Health handlers moved into `health.controller.js`; session lookup remains in the auth service.
- [x] Session and CSRF middleware separated; auth cookies/email helpers placed in the auth module; test layout documented accurately.
- [x] Fixed parser-error data disclosure, invalid quiet-hour acceptance, and Host-based origin trust. Preference merges now use an owner row lock in a transaction.
- [x] Added local regression coverage: 21 backend tests pass; 6 Gmail spike tests pass. Backend lint, client lint/build, static checks, and Prisma validation pass.
- [x] CI configured with disposable PostgreSQL, migrations, required database tests, and Gmail spike tests. Verified missing required DB configuration fails instead of skipping.
- [ ] Run the expanded PostgreSQL integration suite (concurrent preference edits, expired invite, concurrent invite acceptance) successfully. No local PostgreSQL/Docker is available; live Neon was not modified during this review. CI workflow execution is also pending.

---

## Subphase 1.3 — Normalizers, Matching & Pure Lifecycle Reducer

**Scope:** Deterministic, unit-tested domain logic before wiring database writes.

### Tasks
1. **Normalization utilities (`server/src/shared/normalizers.js`):**
   - `normalizeUrl(rawUrl)`: validates `http`/`https` (blocks credentials/dangerous schemes), lowercases host, removes fragments, strips **only** known tracking params (`utm_*`, `trk`, `ref`, `refId`, `source`, `fbclid`, `gclid`, `mc_*`), and **keeps** job-id params (`gh_jid`, `jobId`, `id`, `req`).
   - `normalizeCompany(name)`: conservative lowercasing, punctuation/whitespace collapse, trailing legal suffix removal (`pvt`, `ltd`, `private limited`, `llp`, `inc`, conditional `technologies`), while retaining original display string.
   - `roleKey(title)`: lowercases, strips filler words, builds normalized role tokens.
2. **Candidate matching (`server/src/modules/matching/`):**
   - Separate 3 questions: same event (`captureId`/`SourceReceipt`), same opening (`externalJobId`+namespace, `jobUrlKey`, `companyKey`+`roleKey`), same attempt (do not auto-collapse re-applications ≥30 days apart or internships vs. full-time).
   - Support owner-scoped `CompanyAlias` lookups.
   - Weak or conflicting candidates always produce `NEEDS_REVIEW`, never silent merges.
3. **Pure lifecycle reducer (`server/src/modules/lifecycle/`):**
   - Pure `reduceApplication(previousState, validatedEvent)` covering `SAVED`, `OUTREACH_SENT`, `APPLIED`, `IN_CONTACT`, `SCREENING`, `ASSESSMENT`, `INTERVIEW`, `OFFER`, `ACCEPTED`, `JOINED`, `REJECTED`, `WITHDRAWN`, `CLOSED`.
   - Enforces stage monotonicity for late-arriving older events, rejects auto-regression, and computes required `ActionTask` changes.

### Deliverable & Exit Check
- Unit test suite passes for every Appendix B edge case (URL tracking vs. `gh_jid`, `Acme Pvt. Ltd.` vs. `ACME`, 30+ day re-application, late older event, non-destructive stage changes).

---

## Subphase 1.4 — Idempotent Capture, One-Transaction Review & Undo

**Scope:** Unified capture ingestion and crash-safe transactional state updates.

### Tasks
1. **Unified capture contract & ingest (`server/src/modules/capture/`):**
   - Zod-validated `CaptureEnvelope` (`captureId`, `captureSource`, `channel`, `kind`, `occurredAt`, `fields`, `evidence`), separating `captureSource` from `channel`.
   - `POST /api/v1/capture`: checks `(userId, captureId)` and `SourceReceipt` `(userId, sourceKey, externalEventKey)` idempotently; serializes concurrent captures on owner + strong opening identity (transaction-scoped advisory lock `pg_advisory_xact_lock`) so simultaneous identical captures never create duplicate applications.
   - Auto-commits only explicit user-confirmed captures without identity conflict (all automated rules start in `SHADOW`/review mode per §8.2 & §16.4); uncertain captures create a `ReviewItem`.
2. **Atomic one-transaction review (`server/src/modules/review/`):**
   - `GET /api/v1/review` — lists `PENDING` exceptions (urgent first) with evidence and candidate choices.
   - `POST /api/v1/review/:id/resolve` — executes **one `prisma.$transaction`**: CAS claim `ReviewItem` (`userId` + `expectedVersion`, `409` on conflict) → create/attach `Application` → append `ApplicationEvent` + `Touchpoint` → reconcile `ActionTask` + `NotificationOutbox` → write `AuditLog` diff.
3. **Version-aware undo (`server/src/modules/audit/`):**
   - `POST /api/v1/audit/:id/undo` — claims audit row in one transaction, checks current `Application.version` (`409` if newer edits exist), restores prior allowed fields, logs compensating event, and cancels/regenerates affected open tasks/pending outbox rows.

### Deliverable & Exit Check
- Real Neon PostgreSQL concurrency tests pass:
  - Two simultaneous identical captures produce exactly 1 `Application` and 1 `SourceReceipt`.
  - Two simultaneous `review/:id/resolve` calls result in one `200` and one `409`.
  - Simulated crash mid-transaction leaves `ReviewItem` pending with zero partial writes.
  - Stale undo after a subsequent edit returns `409`.

---

## Subphase 1.5 — Applications, Tasks, Coverage & Export/Delete APIs

**Scope:** Remaining Phase 1 REST endpoints under `/api/v1` (with strict owner scoping).

### Tasks
1. **Applications & Contacts (`modules/applications/`, `modules/contacts/`):**
   - `GET /api/v1/applications` (cursor-paginated, filter by stage/channel/search; never returns JD text).
   - `GET /api/v1/applications/:id` (full details, chronological `ApplicationEvent` timeline, `Touchpoint`s, `Contact`s, `ActionTask`s).
   - `POST /api/v1/applications`, `PATCH /api/v1/applications/:id` (with `expectedVersion`), `POST /api/v1/applications/:id/archive`, `POST /api/v1/applications/:id/events`, `GET/POST /api/v1/applications/:id/touchpoints`, and `/contacts`.
2. **Tasks & Today (`modules/tasks/`):**
   - `GET /api/v1/today` & `GET /api/v1/tasks` (due, overdue, upcoming, and `CONFIRM_DETAILS` actions).
   - `POST /api/v1/tasks/:id/done` (idempotent), `POST /api/v1/tasks/:id/snooze` (updates `remindAt` without altering `actualDueAt`; returns warning flag if snoozed past due), `POST /api/v1/tasks/:id/cancel`.
3. **Coverage baseline (`modules/coverage/`):**
   - `GET /api/v1/coverage` — reports capability (`ASSISTED`, `DISABLED`, `UNSUPPORTED`) vs. health (`UNKNOWN` / `DISCONNECTED`) and explicit gaps (honest no-Gmail state).
4. **Account Export & Deletion (`modules/auth/`):**
   - `GET /api/v1/account/export` — streams/returns complete owner-scoped JSON export.
   - `DELETE /api/v1/account` — requires password re-authentication; deletes all user data, tasks, outbox, receipts, audit logs, and sessions.

### Deliverable & Exit Check
- Supertest suite passes against Neon for pagination stability, `409` version conflicts, `404` cross-user isolation, task snooze/done, and full account deletion.

---

## Subphase 1.6 — Minimal Phase 1 UI & Exit Gate Verification

**Scope:** Pure Tailwind CSS frontend for the first working vertical slice and final Phase 1 sign-off.

### Tasks
1. **Client core (`client/src/`):**
   - `api/` fetch wrapper (credentials included, CSRF header, typed `401`/`409`/`422` handling).
   - `context/` Auth & Coverage context; `routes/` protected route guard; `components/` pure Tailwind primitives (layout shell, table, badges, modal, toast).
2. **Essential Phase 1 screens only (`client/src/features/`):**
   - **Auth:** Invite Accept & Login screens.
   - **Today (`features/today/`):** Due/overdue/upcoming tasks (`Done` / `Snooze` actions), pending review count, and honest source coverage notice.
   - **Applications (`features/applications/`):** Filterable/searchable table-first list (`100–250+` rows friendly) + Application Detail view (timeline, touchpoints, contacts, manual status/event edits) + global **Quick Capture** modal.
   - **Review (`features/review/`):** Exception queue showing matched candidates & evidence, one-click confirm/attach/new-attempt/ignore, and **Undo** toast.
3. **Phase 1 Exit Gate Verification:**
   - Run `node scripts/static-checks.mjs`, `server` `npm test` (real Neon concurrency + isolation), and `client` `npm run lint` + `npm run build`.
   - Verify end-to-end manual flow in browser: Accept invite → Login → Quick Capture → Review/Confirm → Application timeline & ActionTask appear on Today → Done/Snooze & Undo work → Export JSON works—with **zero reliance on Gmail or Telegram**.
