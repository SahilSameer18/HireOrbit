# HireOrbit — Target Folder Structure & Phased Growth

Canonical plan: [HIREORBIT_MASTER_PLAN_V4_2.md](plan/HIREORBIT_MASTER_PLAN_V4_2.md)  
Naming: **HireOrbit** | Shared package (when needed): `@hireorbit/contracts` | Tagline: *"You apply. HireOrbit tracks. You act when something needs attention."*

**Current state:** Phases 1–3 core are implemented and locally verified; external hosted gates remain open. Phase 4.1 installation pairing and 4.2 reader/popup are implemented and locally verified through the actual unpacked Edge extension; 4.3 persistent queue and 4.4 assisted capability registry are implemented and automatically tested. 4.5 paste-only snapshots and 4.6 regression/workspace UI/local packaging are delivered. Phase 4 local verification is complete: native Edge walkthrough and isolated Chromium restart, replay, Review and revocation/discard passed. Later-phase entries are proposed paths unless marked `exists`.

> **Rule:** Add folders only when their phase begins. Do not pre-create empty Phase 1+ module scaffolds during Phase 0.

---

## Target Layout (By Phase)

```text
HireOrbit/
├── .gitignore                          [Day 1]
├── AGENTS.md                           [Day 1: project rules & doc-update policy]
├── README.md                           [Day 1]
├── docker-compose.yml                  [Phase 1: local PostgreSQL]
├── .github/workflows/ci.yml            [Phase 1: lint, unit + Postgres tests, static checks, build]
│
├── docs/
│   ├── DEVLOG.md                       [Day 1: Phase 0 decisions & re-estimates]
│   ├── FOLDER_STRUCTURE.md             [Day 1: this reference]
│   ├── plan/
│   │   └── HIREORBIT_MASTER_PLAN_V4_2.md  [Day 1: single canonical specification]
│   ├── phases/                        [exists: PHASE_1_PLAN.md, PHASE_2_PLAN.md, and subphase progress]
│   ├── archive/
│   │   └── hireorbit-master-plan-v4.md [Day 1: archived v4.0]
│   ├── PRIVACY.md                      [Phase 1/8]
│   ├── OPERATIONS.md                   [Phase 3/8]
│   └── TESTING.md                      [Phase 1/8]
│
├── spikes/                             [Day 1 / Phase 0 throwaway experiments only]
│   ├── README.md
│   ├── gmail-scope/                    [metadata vs. readonly check]
│   ├── telegram/                       [exists: standalone feasibility CLI and synthetic tests]
│   ├── scheduler/                      [empty placeholder: hosted measurements pending]
│   └── extension/                      [empty placeholder: Phase 4 experiment pending]
│
├── tests/
│   ├── fixtures/
│   │   ├── emails/                     [Day 1: committed sanitized email fixtures]
│   │   ├── portals/                    [Phase 4: synthetic portal HTML fixtures]
│   │   └── private/                    [Day 1, gitignored: raw Phase 0 samples only]
│   └── e2e/phase4-browser.mjs          [exists: isolated real-MV3 restart/replay/Review/revocation acceptance harness]
│
├── client/                             [Day 1]
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js                  [Phase 1: add @tailwindcss/vite + /api proxy]
│   ├── public/                         [exists: monochrome favicon; PWA remains Phase 5]
│   ├── test/                           [exists: HTTP, timezone/date, and safe-link regressions]
│   └── src/
│       ├── App.jsx
│       ├── main.jsx
│       ├── index.css
│       ├── api/                        [exists: framework-independent HTTP, CSRF, errors]
│       ├── assets/fonts/               [exists: local Aspekta variable font and OFL license]
│       ├── components/                 [exists: shared UI, Modal, Select, AuthBoundary]
│       │   └── layout/                 [exists: AppLayout.jsx navigation/outlet/global capture]
│       ├── context/                    [exists: auth & workspace/coverage providers]
│       ├── hooks/                      [exists: useAuth, useWorkspace, useResource]
│       ├── routes/                     [exists: route-only AppRoutes + ProtectedRoute]
│       ├── styles/                     [exists: theme tokens, components, workspace layouts, auth, dropdowns]
│       ├── pwa/                        [Phase 5: optional SW static cache + share target]
│       └── features/
│           ├── auth/                   [exists: AuthPage + decorative AuthArtwork]
│           ├── shared/                 [exists: enum labels, dates, safe external links]
│           ├── tasks/                  [exists: generation-checked task action controls]
│           ├── today/                  [exists: single task agenda + pending review preview]
│           ├── applications/           [exists: table, inspector, full history and mutation dialog]
│           ├── review/                 [exists: exception queue, captured/proposed comparison and resolution]
│           ├── capture/                [exists: QuickCapture; extended mobile capture remains Phase 5]
│           ├── coverage/               [exists: capability/health; adapter recovery remains Phase 6]
│           ├── settings/               [exists: preferences, export/delete; pairings remain later phases]
│           └── analytics/              [Phase 7: basic counts by channel/stage]
│
├── server/                             [Day 1]
│   ├── .env.example                    [Day 1]
│   ├── package.json                    [Day 1]
│   ├── server.js                       [Day 1: HTTP boot + graceful shutdown]
│   ├── prisma.config.js                [exists: migration CLI configuration]
│   ├── test/                           [exists: backend unit/HTTP and Postgres integration tests]
│   ├── prisma/                         [exists: schema.prisma + 3 Phase 1 & 2 migrations]
│   └── src/
│       ├── app.js                      [Day 1: Express + same-origin client/dist serving]
│       ├── config/
│       │   ├── env.js                  [Day 1: Zod-validated env]
│       │   └── platform-capabilities.json  [Phase 0/4: single source of truth; copy/serve to extension]
│       ├── middleware/                 [exists: requireSession, csrf, requestId, rateLimit, validate, errorHandler]
│       ├── utils/                      [exists: errors, asyncHandler, timezone only]
│       ├── shared/                     [exists: logger, db, crypto, normalizers, transaction]
│       │   ├── logger.js               [exists: Pino logger with secret/mail redaction]
│       │   ├── db.js                   [exists: Prisma 7 + pg driver adapter]
│       │   ├── crypto.js               [exists: opaque tokens, SHA-256 hashing & AES-256-GCM vault]
│       │   ├── retention.js            [exists: bounded receipt/audit/oauth retention cleanup]
│       │   ├── normalizers.js          [exists: pure URL/company/role keys]
│       │   ├── transaction.js          [exists: owner-scoped advisory transaction lock]
│       │   └── pagination.js           [exists: pure keyset cursor parsing/results]
│       ├── security/                   [Phase 1: owner guards, URL/text sanitizers]
│       ├── observability/
│       │   ├── health.routes.js        [exists: endpoint registration only]
│       │   ├── health.controller.js    [exists: liveness/readiness handlers]
│       │   └── monitor.routes.js       [Optional Phase 0/3: /internal/monitor/health]
│       ├── jobs/                       [exists: Postgres SKIP LOCKED lease/fence + /internal/jobs/tick; Phase 3 adds notification drain]
│       └── modules/                    [exists — split each into routes/controller/service/validation]
│           ├── auth/                   [exists: auth.* and account.* routes/controllers/services/validation, cookie/email helpers]
│           ├── applications/           [exists: capture write + record management services, controller/routes/validation]
│           ├── capture/                [exists: validation/routes/controller/service; manual API + durable ingest]
│           ├── matching/               [exists: pure policy + owner-scoped candidate/alias service]
│           ├── lifecycle/              [exists: lifecycle.reducer.js with stage/task intents]
│           ├── review/                 [exists: validation/routes/controller/service; CAS resolution]
│           ├── audit/                  [exists: validation/routes/controller/service; compensating undo]
│           ├── coverage/               [exists: coverage service/controller/routes; adapter recovery in Phase 6]
│           ├── contacts/               [exists: contact service/controller/routes/validation and owner-safe links]
│           ├── conversations/          [exists: conversations, request lifecycle/timing and guarded undo]
│           ├── recognition/            [exists: deterministic rules, date parser & SHADOW/kill switches]
│           ├── tasks/                  [exists: task persistence/management/policy + API files; Guardian Phase 3]
│           ├── notifications/          [Phase 3: NotificationOutbox & delivery receipts]
│           ├── analytics/              [Phase 7: basic counts & outreach templates]
│           └── integrations/           [Phase 2–5: external I/O only -> hands raw data to capture/]
│               ├── gmail/              [exists: OAuth, Pub/Sub, fenced sync, extractor and capture bridge]
│               ├── telegram/           [Phase 3: pairing, BotAction callbacks, commands]
│               └── extension/          [exists: pairing/capture routes, controller, service, validation]
│
├── extension/                          [exists: local MV3 source; no runtime dependencies]
│   ├── manifest.json                   [exists: storage/activeTab/scripting/alarms + local API host]
│   ├── config.js                       [exists: fixed local API/app origins]
│   ├── build.mjs                       [exists: copies theme, Aspekta and canonical registry to dist/]
│   ├── adapters/capabilities.js         [exists: exact-host policy and assisted manual fallback]
│   ├── background/
│   │   ├── worker.js                   [exists: trusted messages, claims, alarm/startup orchestration]
│   │   ├── queue.js                    [exists: bounded versioned storage, retry, retention and fencing]
│   │   └── transport.js                [exists: fixed-origin HTTP, safe errors and Retry-After]
│   ├── capture/reader.js               [exists: bounded owned-fixture reader + capture construction]
│   ├── popup/                          [exists: HTML/CSS, popup.js form and queue-view.js rendering]
│   └── test/                           [exists: reader/worker/queue/transport/capability/build tests]
│
├── scheduler/                          [exists: signed sync caller; deployment unverified]
│   ├── worker.mjs
│   ├── trigger.mjs
│   └── wrangler.jsonc
│
├── packages/contracts/                 [Later: `@hireorbit/contracts` once client & server share code]
│
└── scripts/
    ├── static-checks.mjs               [exists: ban Gmail send calls, raw mail logs, & tracked private fixtures]
    ├── create-invite.mjs               [exists: CLI helper to mint single-use invite tokens]
    ├── parser-report.mjs               [Phase 2: shadow rule accuracy scoring]
    ├── smoke.mjs                       [Phase 8: controlled pilot smoke test]
    └── backup-restore.mjs              [Phase 8: encrypted export & restore check]
```

---

## Architectural Guardrails for Future Phases
1. **Single `platform-capabilities.json`:** Maintain one canonical file (`server/src/config/platform-capabilities.json`) and copy it into `extension/` during its build step (or serve it from the API) so rules never drift.
2. **Same-origin dev & prod:** Express serves `client/dist` in production ([server/src/app.js](../server/src/app.js)); Vite proxies `/api` to Express in dev (`client/vite.config.js` in Phase 1).
3. **`integrations/*` → `capture/` boundary:** Integration adapters talk to external APIs and return minimal normalized inputs; `capture/` is the single owner of building standard capture envelopes and `SourceReceipt` idempotency.
4. **Minimal Phase 1 frontend:** Start with `today`, `applications`, and `review` only—avoid empty feature directories until needed.
5. **Secrets & private fixtures:** Keep `.env*`, `.dev.vars*`, `*token*.json`, `tests/fixtures/private/`, and `spikes/**/private/` gitignored, and enforce with a CI check failing if any file under `tests/fixtures/private/` is tracked.
6. **Workspaces:** Only add a root `package.json` for npm workspaces once `client/`, `server/`, or `@hireorbit/contracts` actually share code.

## Implemented Backend Boundaries (Phase 1.2 Review)

- `app.js` constructs services/controllers and injects dependencies into routers.
- Routes register paths and middleware only; controllers handle HTTP responses.
- Auth database operations, including session lookup, live in `auth.service.js`.
- `middleware/requireSession.js` handles authentication context; `middleware/csrf.js`
  handles Origin/Referer and CSRF checks. Only configured `APP_ORIGIN` is trusted.
- Auth cookie and email helpers belong to the auth module. Backend tests live in
  `server/test/`; root `tests/fixtures/` holds shared sanitized fixtures.
- CI provisions disposable PostgreSQL, applies migrations, and requires database
  tests. All 66 backend tests now pass against the configured PostgreSQL database;
  actual GitHub CI execution remains unobserved.

## Subphases 1.3–1.4 Implemented Boundaries

- `matching/`: `matching.policy.js` makes pure recommendations;
  `matching.service.js` reads candidates and confirmed aliases for one owner.
- `lifecycle/lifecycle.reducer.js`: proposes stages and task changes without I/O.
- `capture/`, `review/`, `audit/`: each has validation, routes, controller, service.
  Routes only wire middleware/handlers; `app.js` constructs dependencies.
- `applications/application.service.js`: persists approved capture effects and
  audit snapshots using the caller's transaction. Record APIs now live in `application-management.service.js`.
- `tasks/task.service.js`: reconciles affected tasks and unsent in-app outbox rows
  within that transaction. Notification dispatch remains Phase 3.
- `shared/transaction.js`: serializes capture/review/undo per owner. No schema changes.
- New backend tests: `normalizers.test.js`, `matching.test.js`, `lifecycle.test.js`,
  `capture.validation.test.js`, and `capture.integration.test.js`. Matching owner
  isolation is exercised in the shared PostgreSQL capture integration suite.

## Subphase 1.5 Implemented Boundaries

- `applications/application-management.service.js` owns list/detail, metadata edits,
  archive, and version-checked manual event/touchpoint coordination. Existing
  `application.service.js` remains the transaction-local capture writer.
- Applications have dedicated routes/controller/validation. Metadata corrections
  and archives reuse audit snapshots and task reconciliation rather than bypassing them.
- `contacts/` contains contact routes/controller/service/validation; explicit links
  verify both owners and the application's version.
- `tasks/task-management.service.js` owns read/Today and done/cancel/snooze APIs;
  `task.service.js` remains transactional persistence/outbox generation helpers.
  `task.policy.js` owns pure deadline grouping and snooze warnings.
- `coverage/` contains read-only routes/controller/service. No empty validation file
  was added because it accepts no request payload or filters.
- `auth/account.*` handles export/deletion separately from login/session operations.
- `shared/pagination.js` contains pure cursor helpers, with all database predicates
  and owner checks remaining in feature services.
- Added `records.integration.test.js` and `task.policy.test.js`. Frontend files and
  user-provided UI references remain outside this backend subphase.

## Subphase 1.6 Implemented Frontend Boundaries (Complete)

- `App.jsx` composes router, authentication, and startup boundary. `AppRoutes.jsx`
  declares routes; `ProtectedRoute.jsx` guards private features. `AppLayout.jsx`
  owns navigation, page outlet, and global Quick Capture.
- `api/http.js` is independent of React. Shared hooks live in `hooks/`, with auth
  and workspace providers in `context/`. Feature pages/forms remain with their feature.
- `components/Select.jsx` shares keyboard/typeahead behavior via Radix Select,
  retains original values for native FormData, and portals menus inside dialogs.
- `styles/theme.css` owns Architectural / Aspekta design tokens. Shared component
  rules, feature layouts (`styles/workspace.css`), dropdowns, and decorative auth
  composition have separate stylesheets. Aspekta and its OFL license live in
  `assets/fonts/`; no external font host is required.
- `features/applications/ApplicationInspector.jsx` reads the selected application's
  tasks and timeline beside the paginated table. Full history and mutation forms
  remain in the same feature folder.
- `client/test/` covers HTTP/CSRF/error semantics, date-only timezone handling,
  timestamp precision, and safe external URLs. Prettier supplies consistent spacing.
- Phase 1 browser exit checks are complete; see the existing Phase 1 plan and
  development log for verification evidence and later-phase boundaries.

## Subphases 2.1–2.2 Implemented Boundaries

- `shared/crypto.js` & `shared/retention.js`: AES-256-GCM purpose/context-bound
  token encryption and bounded `SourceReceipt`/`OAuthAttempt`/`AuditLog` cleanup.
- `prisma/schema.prisma`: Phase 2 tables (`IntegrationConnection`,
  `GmailConnection`, `OAuthAttempt`, `Conversation`, `ApplicationThread`,
  `ConversationRequest`, `AutomationPreference`) plus owner-aware task linkage.
- `auth/account.service.js`: allowlisted Phase 2 exports (no refresh tokens or
  `OAuthAttempt` state) and fenced deletion with out-of-transaction revocation.
- `modules/integrations/gmail/`: separated `gmail.client.js`,
  `gmail.validation.js`, `gmail.service.js`, `gmail.controller.js`, and
  `gmail.routes.js`, mounted in `app.js` only when `GMAIL_ENABLED=true`. Sync
  workers, Pub/Sub webhook, parser, conversation APIs, and UI remain 2.3–2.6.

## Subphases 2.3–2.4 Implemented Boundaries

- `jobs/`: reusable `job.service.js` (`FOR UPDATE SKIP LOCKED`, `fenceToken`,
  backoff/dead-letter, graceful shutdown lease release), `tick.auth.js` (signed
  timestamp/nonce + `SchedulerNonce` replay rejection), and `scheduler.*` for
  `POST /api/v1/internal/jobs/tick` (mounted when `SCHEDULER_ENABLED=true`).
- `modules/integrations/gmail/`: added `gmail.queue.js`, `pubsub.auth.js`
  (`POST /api/v1/webhooks/gmail/pubsub` OIDC verification), `gmail.sync.js`
  (fenced incremental/backfill/`404` sync engine + watch renewal), and
  `gmail.extractor.js` (in-memory MIME & quote/signature stripping).
- `modules/recognition/`: added `recognition.rules.js`, `date-parser.js`,
  `recognition.parser.js`, and `recognition.service.js` (versioned deterministic
  rules defaulting to `SHADOW`, `AutomationPreference` kill switches, exact vs.
  flagged ambiguous dates, zero persisted raw text). Conversation/capture bridge
  and UI remain 2.5–2.6.

## Subphases 2.5–2.6 Implemented Boundaries

- `lifecycle/lifecycle.reducer.js`, `applications/application.service.js`,
  `capture/capture.validation.js`, `capture/capture.service.js`, and
  `review/review.service.js`: extended capture events for `FOLLOWUP_SENT` and
  `DOCUMENTS_REQUESTED`, added internal-only `ingestInternal` (preserving strict
  manual-only public `POST /capture`), added rule-version auditing and `SHADOW`
  vs. `ACTIVE` routing, and attached `ApplicationThread` + open requests on review resolution.
- `modules/conversations/`: added `conversation.validation.js`,
  `conversation.service.js`, `conversation.controller.js`, and
  `conversation.routes.js` owning `ingestParsedGmailMessage`, multi-role thread
  safety (`MULTI_ROLE_THREAD_AMBIGUOUS`), selective partial-reply request
  resolution, promised update dates, opt-out suppression, and `/api/v1/requests`
  + `/api/v1/applications/:id/conversations`.
- `modules/recognition/`: added `recognition.validation.js`,
  `recognition.controller.js`, and `recognition.routes.js` exposing
  `GET /api/v1/recognition/rules` and `POST /api/v1/recognition/rules/:id/disable`.
- `modules/integrations/gmail/gmail.consumer.js` + `gmail.sync.js`: connected
  fenced sync directly into transient extraction -> parser -> conversation capture.
- `tests/fixtures/emails/gmail-holdout.json` & `scripts/parser-report.mjs`:
  sanitized holdout evaluation fixtures and §16.4 precision/recall/date-gate runner.
- `client/src/features/`: added `coverage/GmailIntegrationPanel.jsx` (pre-consent
  disclosure modal, status/sync/disconnect, rule disable controls) and updated
  `CoveragePage.jsx`, `TodayPage.jsx`, `ApplicationPage.jsx`, `ReviewPage.jsx`,
  and `shared/format.js` inside the Architectural / Aspekta design system.
- `server/test/phase2-conversations-bridge.integration.test.js`: Neon PostgreSQL
  end-to-end suite covering live capture bridge, partial requests, multi-role threads,
  cross-source convergence, rule disable, zero raw mail persistence, and `GMAIL_ENABLED=false`.


### Implemented Phase 2 audit corrections (2026-12-14)

- `server/src/modules/conversations/conversation-request.service.js`: causal request/task persistence, timing confirmation reconciliation and approved reply/contact-policy effects.
- `server/src/modules/conversations/conversation-audit.service.js`: bounded request/task snapshots and version-checked compensating undo.
- `client/src/features/applications/ApplicationConversations.jsx`: bounded conversation and request pagination.
- `client/src/features/requests/RequestTimingDialog.jsx`: explicit deadline confirmation, leaving the request open.
- `scheduler/worker.mjs`, `scheduler/trigger.mjs`, `scheduler/wrangler.jsonc`: implemented Cloudflare caller and configuration, not a deployed service.
- `scripts/run-sync-tick.mjs`: explicit signed local/remote tick CLI.
- `server/test/phase2-regressions.test.js`, `server/test/phase2-integrity.integration.test.js`, `server/test/scheduler-trigger.test.js`: date, rule, cursor, policy, Review/undo, lease, OAuth, pagination and trigger regressions.

## Subphases 3.1–3.2 Implemented Boundaries

- `server/prisma/schema.prisma` (`20261215115000_phase3_notifications_telegram`):
  added `TelegramBinding` (single active owner/chat/user partial indexes),
  `TelegramPairingAttempt`, `TelegramUpdateReceipt`, extended `NotificationOutbox`
  (`bindingId`, `bindingGeneration`, `reviewItemId`, `reviewVersion`, `priority`,
  `fenceToken`, `readAt`, `DEAD_LETTER`), `BotAction`, and `SchedulerHeartbeat`.
- `modules/notifications/`: added `guardian.policy.js` (pure DST-safe quiet hours,
  cadence defaults, obsolete-warning & stale checks), `transport.contract.js`,
  `notification.intents.js` (dual-channel transactional enqueueing & lease-safe
  cancellation), `notification.dispatcher.js` (priority `SKIP LOCKED` claims,
  expired-lease recovery, fence-conditioned commits outside HTTP), plus
  `notification.validation.js`, `notification.service.js`,
  `notification.controller.js`, and `notification.routes.js` for `/notifications`.
- `auth/`, `shared/retention.js`, `tasks/`, `jobs/scheduler.service.js`, `coverage/`:
  extended preferences, 7d/10m Telegram retention & safe account export/deletion,
  reserved pre-maintenance urgent notification dispatch in ticks, and added
  `notificationBacklog` + `TELEGRAM` health to `/coverage`.
- `server/test/`: added `phase3-guardian-policy.test.js`,
  `phase3-schema.integration.test.js`, and `phase3-notifications.integration.test.js`.

## Subphases 3.3–3.4 Implemented Boundaries

- `server/prisma/schema.prisma` (`20261215123000_bot_action_token_hash`):
  added `tokenHash @unique` and expiry indexing on `BotAction`; extended
  `shared/retention.js` with 7-day `BotAction` capability cleanup.
- `modules/integrations/telegram/`: separated `telegram.client.js`
  (injectable redacted Bot API HTTP wrapper), `telegram.formatter.js`
  (privacy-filtered `GENERIC` default vs. `MINIMAL_DETAILS` escaping and
  `createTelegramTransport`), `telegram.auth.js` (`requireTelegramWebhookSecret`),
  `telegram.validation.js`, `telegram.service.js`, `telegram.controller.js`,
  `telegram.routes.js`, `telegram.commands.js`, and `telegram.callbacks.js`,
  mounted in `app.js` only when `TELEGRAM_ENABLED=true`.
- `tasks/task-management.service.js` & `review/review.service.js`: exported
  transaction-aware `actWithTx` and `resolveWithTx` helpers so bot callbacks
  compose single-transaction mutations without nesting `withOwnerTransaction`.
- `guardian.policy.js`, `notification.intents.js`, `notification.dispatcher.js`,
  & `scheduler.service.js`: added opt-in local-date `DAILY_BRIEFING` scheduling
  via `preNotificationHooks` and dispatch-time summary/coverage enrichment.
- `scripts/configure-telegram-webhook.mjs`: safe Bot API webhook registration/removal CLI.
- `server/test/`: added `phase3-telegram.integration.test.js` and
  `phase3-telegram-workflows.integration.test.js`.

## Subphase 3.5 Implemented Boundaries

- `server/src/modules/notifications/notification.intents.js` & `auth/auth.service.js`:
  added `reconcilePreferencesOutbox` inside `updatePreferences` under owner advisory
  and row locks.
- `client/src/features/settings/`: added `preferences.js` and extended
  `SettingsPage.jsx` with urgent quiet-hour overrides, daily briefing time, and
  bounded Guardian cadence fields.
- `client/src/features/coverage/`: added `TelegramIntegrationPanel.jsx` and
  `telegramStatus.js` for explicit-click pairing, bounded polling, local
  disconnect, `REVOKED` guidance, and `404` disabled handling.
- `client/src/features/notifications/` & `components/layout/AppLayout.jsx` &
  `features/today/TodayPage.jsx`: added `NotificationHistoryDrawer.jsx`,
  `notificationFormat.js`, topbar `Alerts` trigger, and restrained Today health
  visibility.
- `client/test/phase3-notifications.test.js` & `server/test/phase3-preferences.integration.test.js`.

## Subphase 3.6 Implemented Boundaries

- `server/src/modules/tasks/task-management.service.js` &
  `conversations/conversation-request.service.js`: explicit `INTERVIEW`
  completion post-interview follow-up creation with `promisedDate` precedence.
- `server/test/phase3-drills.integration.test.js` & `server/test/phase3-audit.integration.test.js`:
  concurrency, lease-fencing, uncertain delivery, callback atomicity, and
  priority/recovery drills.
- `server/test/phase3-audit.integration.test.js`: action rollback, capability arguments,
  duplicate sends, durable reply fallback, complete summaries, Guardian enqueueing,
  follow-up cadence, correction alerts and re-pair fencing regression coverage.
  Real Telegram pairing/webhooks/commands (`3.3–3.4`) and UI (`3.5`) remain pending.

- `server/prisma/migrations/20261215180000_notification_acceptance_time/`: adds the immutable nullable notification acceptance timestamp.

Phase 4 extension implementation is planned in [PHASE_4_PLAN.md](phases/PHASE_4_PLAN.md). Proposed extension paths become implemented only as the corresponding subphases are delivered.

### Phase 4.1 / 4.2 additions

- `server/src/modules/integrations/extension/extension.{routes,controller,service,validation}.js`: installation boundary and existing capture-pipeline integration; composed in `app.js`.
- `server/prisma/migrations/20261215200000_extension_installations/`: additive installation/pairing tables with owner/session cascades.
- `server/test/phase4-extension.integration.test.js`: PostgreSQL ownership, pairing race/expiry, scope, receipts, lifecycle, export and deletion checks.
- `client/src/features/coverage/ExtensionIntegrationPanel.jsx`: session-based pairing and per-browser revocation alongside existing Coverage controls.
- `tests/fixtures/portals/generic-job.html`: synthetic single-job reader fixture; contains no personal data.
- `extension/dist/` is generated and ignored. The canonical capability registry and queue additions are documented below; no empty shared/observer scaffolds are created.


### Phase 4.3 / 4.4 additions

- `server/src/config/platform-capabilities.json`: canonical seven-portal manual inventory plus owned local fixture; consumed by the server and copied/inlined during extension build.
- `extension/background/queue.js`, `transport.js`: serialized persisted state and bounded retry transport. `worker.js` owns credential transitions, claims and recovery alarms.
- `extension/adapters/capabilities.js`: exact-host matching and manual URL fallback; only the owned fixture can inject the existing reader.
- `extension/popup/queue-view.js`: expandable queue rendering, stable focus, per-item retry/open/confirmed removal; main popup module owns editable form and export.
- `tests/fixtures/portals/assisted-states.json`: synthetic listing/apply/success/failure/layout states, not captured portal HTML.
- `extension/test/{queue,transport,capabilities,build}.test.mjs` plus updated worker test: persistence/failure/policy/package checks. Existing backend extension tests cover portal inventory and exact-host channel attribution.
- No database migration, new dependency, automatic portal observer or optional portal host permission was added. The remaining native runtime checks were closed by the isolated acceptance runner below.


### Phase 4.5 / 4.6 additions

- `server/prisma/migrations/20261220160000_application_snapshot/`: additive single-snapshot table, owner-aware application foreign key, size/source/revision constraints and cascading deletion; eight migrations now applied locally.
- `server/src/modules/applications/snapshot.{routes,controller,service,validation}.js`: dedicated owner/CSRF/revision-checked GET/PUT, plain-text normalization, metadata-only audit and current snapshot persistence. Constructed in `app.js` and reused by extension capture through a separate transaction.
- `client/src/features/applications/ApplicationSnapshot.jsx`: on-demand Job description tab, read/paste/replace states, retained drafts and explicit conflict reconciliation. Existing `ApplicationPage.jsx` provides keyboard-accessible history/description tabs; styles extend `workspace.css`.
- Extension worker/popup: optional pasted JD exists in memory for the matching first upload only; it never enters local queue storage. `extension.service.js` separates optional snapshot failure from durable capture success and never silently replaces changed text.
- `server/test/phase4-snapshot.integration.test.js`: ownership, input boundaries, idempotence/concurrency, generic-payload exclusions, snapshot failure isolation and export/deletion coverage. Existing worker tests cover ephemeral description behavior.
- `extension/releases/hireorbit-capture-0.2.0.zip`: generated private unpacked archive, ignored by Git. Source runtime structure and dependencies otherwise unchanged. Native UI and isolated-browser restart/replay/Review/revocation checks passed; see the Phase 4 plan.


### Phase 4 remaining-browser acceptance checks

- `tests/e2e/phase4-browser.mjs`: optional explicit acceptance runner. Its actual browser-action popup uses Chrome target sessions for DOM actions only; credentials/queue state are never seeded or edited by the harness. Fresh Chromium profile, real backend transactions, controlled loopback faults and normal alarm timing cover the four remaining checks.
- `server/logs/phase4-browser-run/`: ignored optional Playwright/browser cache and outcome report. Fresh profiles and synthetic owners are removed in `finally`; no production dependency or personal browser profile is changed. Setup/run commands are in README.
