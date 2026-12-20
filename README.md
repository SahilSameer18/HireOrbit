# HireOrbit

> **You apply. HireOrbit tracks. You act when something needs attention.**

Personal, invite-only, ₹0-budget job search tracking and follow-up system.

**Status:** Phase 1 & Phase 2 core implemented (open live Google/deployed cron gates); Phase 3 (Subphases 3.1–3.6) implemented and verified locally against Neon PostgreSQL (`123` backend tests, `15` client tests). Phase 4.1 pairing and Phase 4.2 reader/popup are implemented and verified through the actual unpacked Edge extension; Phase 4.3 queue and 4.4 assisted portal capture are implemented with automated verification; native 0.2.0 queue/restart checks and 4.5–4.6 remain open. Hosted webhook/cron/closed-browser checks remain deferred.

## Documentation
- Master plan: [docs/plan/HIREORBIT_MASTER_PLAN_V4_2.md](docs/plan/HIREORBIT_MASTER_PLAN_V4_2.md)
- Phase 1 plan (6 subphases): [docs/phases/PHASE_1_PLAN.md](docs/phases/PHASE_1_PLAN.md)
- Phase 2 plan and open verification gates: [docs/phases/PHASE_2_PLAN.md](docs/phases/PHASE_2_PLAN.md)
- Phase 3 plan (6 subphases; local 3.1–3.6 verified, hosted checks deferred): [docs/phases/PHASE_3_PLAN.md](docs/phases/PHASE_3_PLAN.md)
- Phase 4 extension plan (4.1–4.4 implementation and remaining gates): [docs/phases/PHASE_4_PLAN.md](docs/phases/PHASE_4_PLAN.md)
- Decision & progress log: [docs/DEVLOG.md](docs/DEVLOG.md)
- Target folder structure: [docs/FOLDER_STRUCTURE.md](docs/FOLDER_STRUCTURE.md)
- Phase 0 spikes: [spikes/README.md](spikes/README.md)

## Local Development

### Server (`http://localhost:3000`)
```powershell
cd server
npm ci
Copy-Item .env.example .env   # add Neon DATABASE_URL (pooled) & DIRECT_URL (direct)
npx prisma generate
npm run dev
```
- Liveness: `GET http://localhost:3000/api/v1/health`
- Readiness (checks DB if configured): `GET http://localhost:3000/api/v1/ready`
- Migrations: `npm run prisma:migrate` (dev) / `npm run prisma:deploy` (prod)
- Tests: `npm test` (`node --test`). Database integration tests use the configured
  `DATABASE_URL` and create/delete uniquely named test records; use a dedicated
  test database. Without a database URL they skip locally. Set `REQUIRE_DB_TESTS=1`
  to fail instead of skipping; CI enables this with disposable PostgreSQL.
- Previous full baseline (Phase 4.1/4.2): 125 backend tests passed against configured PostgreSQL with zero skips using `node --test --test-concurrency=2`; 15 client tests and 4 extension tests passed. Client/extension builds, lint, formatting, static checks, 30 synthetic parser fixtures and Prisma validation/status (`7` migrations) passed. Unbounded parallel backend testing hit Phase 3 transaction timeouts; those suites passed independently and the full bounded rerun passed. Actual unpacked Edge pairing, fixture extraction, Saved→Applied, application links, revocation and pending-discard flow passed after explicit installation approval. Live Google/Telegram webhook hosting and deployed cron execution remain unverified externally. Hosting remains deferred by the owner.
- Gmail spike tests (from repository root): `node --test spikes/gmail-scope/check-gmail.test.mjs`.
- Telegram feasibility spike: see [commands and verification limits](spikes/README.md#telegram-commands-repository-root). Runs separately with application Telegram disabled; production delivery remains planned.

Proxy trust is disabled by default. When deploying behind a reverse proxy, set
`TRUST_PROXY` to its actual comma-separated IP addresses or CIDR ranges. Avoid
broad ranges: trusted proxies must overwrite forwarded headers, and the app
must not be directly reachable through a trusted address by untrusted clients.

Set `APP_ORIGIN` to the exact browser-facing application origin (for example,
`http://localhost:5173` locally or your HTTPS deployment origin). Requests do not
implicitly gain origin trust from their `Host` header.

### Backend Layout

Feature routes, controllers, services, validation, and auth-specific helpers live
under `server/src/modules/`. Routes register endpoints; `app.js` constructs and
injects dependencies. Session/CSRF middleware are separate, and health handlers
live in `observability/health.controller.js`. See [engineering rules](AGENTS.md)
and [folder structure](docs/FOLDER_STRUCTURE.md).

### Client (`http://localhost:5173`)
```powershell
cd client
npm ci
npm run dev
```
Vite proxies `/api/*` requests to `http://localhost:3000`. Keep both development
servers running. Run `npm test`, `npm run lint`, `npm run build`, and
`npm run format:check` in `client/` to verify. Use `npm run format` to format source
and tests.

Open `/login` for existing accounts or `/invite` to accept a CLI-created invitation.
The invitation form accepts the generated code and matching email; no public
signup or social sign-in is implemented. An optional `/invite?token=...` link is
read once and its token removed from the visible URL.

### Frontend Layout and Theme

- `components/layout/AppLayout.jsx` owns navigation and global capture;
  `routes/AppRoutes.jsx` contains route declarations only.
- `api/http.js` handles HTTP, CSRF, and structured errors. Shared React hooks live
  in `hooks/`, providers in `context/`, and page/form implementations in `features/`.
- Change semantic colours, font, radii, and motion in `src/styles/theme.css`.
  Shared UI, auth artwork, and custom dropdown styles live in separate stylesheets.
- Aspekta is bundled in `src/assets/fonts/` with its OFL license; it needs no external font
  request. Radix Select supplies accessible menu behavior; React Router handles
  navigation. No Three.js, Lenis, or GSAP runtime is required for this UI.
- Today shows each task once beside pending captures. Applications include a
  selected-row inspector and full history; Review compares captured evidence
  with the proposed change before showing optional correction controls.
- Coverage settings expose optional read-only Gmail connection, sync,
  disconnect, and recognition rule disable controls when `GMAIL_ENABLED=true`,
  and Today/Application detail surface open email requests. External browser
  extension capture and notification delivery remain later phases; the UI
  displays actual API capability and health rather than treating configuration
  flags as working coverage.

### Repository Static Checks, Holdout Report & Invites
```powershell
node scripts/static-checks.mjs
node scripts/parser-report.mjs
node scripts/create-invite.mjs --email friend@example.com --days 7
```

## Capture, Review, and Undo (Subphase 1.4)

Use Node.js 24 or later. Run the existing migrations on a fresh database before
starting the server. No new schema migration or dependency was needed for 1.3–1.4.

All endpoints below require a session cookie. Mutations also require the CSRF
cookie plus the matching `X-CSRF-Token` returned by login/invite acceptance. Browser
requests must use the configured `APP_ORIGIN`.

| Method | Endpoint | Behavior |
|---|---|---|
| POST | `/api/v1/capture` | `201` committed; `202` pending review; `200` duplicate acknowledgement; `409` conflicting reuse of event identity |
| GET | `/api/v1/review?limit=50&cursor=...` | Pending owner-scoped exceptions, urgent first, with `nextCursor` |
| POST | `/api/v1/review/:id/resolve` | Apply `NEW`, `ATTACH`, or `IGNORE` with `expectedVersion` |
| POST | `/api/v1/audit/:id/undo` | Compensate an eligible change; reject stale versions/task edits with `409` |

Example manual capture body (use a new UUID for each distinct event):

```json
{
  "schemaVersion": 1,
  "captureId": "11111111-1111-4111-8111-111111111111",
  "captureSource": "MANUAL",
  "channel": "CAREERS_PAGE",
  "kind": "APPLICATION_CONFIRMED",
  "occurredAt": "2026-12-13T10:00:00Z",
  "fields": {
    "company": "Example Company",
    "roleTitle": "Backend Engineer",
    "jobUrl": "https://example.com/jobs/backend-engineer"
  },
  "evidence": { "type": "USER_CONFIRMED" }
}
```

Retry with the same UUID and unchanged body. Captures return `captureEventId`,
`applicationId`, `auditId`, and a nullable `review` acknowledgement. Review decisions
use `{ "expectedVersion": 1, "decision": "NEW" }`, optionally with corrected
`fields`, `kind`, or `timing`. `ATTACH` additionally requires `applicationId` and
`expectedApplicationVersion`; closed/archived attempts require `confirmReopen`.
Undo accepts `{}` and preserves history; undoing creation archives the application.

The HTTP capture boundary currently accepts `MANUAL`/`QUICK_CAPTURE` only. Future
integration adapters must resolve their owner/provider identity server-side;
automated evidence remains review-only in the ingestion service. Company aliases
are owner-confirmed; weak/conflicting identity never silently merges records.

Optional `timing` uses `timezone` and `confirmed`, with either an offset-bearing
`dueAt` or a calendar `dueDate`, plus optional `remindAt`. Unconfirmed interview,
assessment, or offer timing creates `CONFIRM_DETAILS`. Reminder policies and
notification delivery belong to Phase 3; current explicitly scheduled outbox items
are `IN_APP` only. Undo preserves already accepted notifications.

## Record and Account APIs (Subphase 1.5)

All routes require a session; mutations also require the CSRF cookie/header.
Private authenticated responses use `Cache-Control: no-store`.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/applications` | Stable cursor pages; `limit`, `cursor`, `search`, `stage`, `channel`, `archived=true/false` |
| POST | `/api/v1/applications` | Create through the manual capture contract above; company/role required |
| GET | `/api/v1/applications/:id` | Application, chronological events, linked contacts, touchpoints, tasks |
| PATCH | `/api/v1/applications/:id` | Correct metadata with `expectedVersion`; returns an undo `auditId` |
| POST | `/api/v1/applications/:id/archive` | Soft-archive with `expectedVersion`; cancels open actions, supports undo |
| POST | `/api/v1/applications/:id/events` | Record a version-checked manual lifecycle event using `captureId` |
| GET/POST | `/api/v1/applications/:id/touchpoints` | Read or append explicit channel/direction/purpose evidence |
| GET/POST | `/api/v1/contacts` | Search/page contacts or create an owner-scoped contact |
| POST | `/api/v1/applications/:id/contacts` | Link an existing owned `contactId` with `expectedVersion` |
| GET | `/api/v1/tasks` | Cursor pages with `state`, `type`, and optional owned `applicationId` |
| GET | `/api/v1/today` | Open tasks grouped by actual deadlines, confirmation needs, review count, coverage |
| POST | `/api/v1/tasks/:id/done`, `/cancel` | Idempotent actions with `expectedGeneration` |
| POST | `/api/v1/tasks/:id/snooze` | `expectedGeneration` + future `remindAt`; returns `snoozedPastDue` |
| GET | `/api/v1/coverage` | Per-source capability/health and the current owner's unresolved gaps |
| GET | `/api/v1/account/export` | Download a consistent JSON snapshot without password/session/invite credential hashes |
| DELETE | `/api/v1/account` | Reauthenticate with `{ "password": "your-current-password" }`, erase owned records, clear cookies |

Metadata PATCH fields are `company`, `roleTitle`, `jobUrl`, `externalJobId`,
`externalJobNamespace`, `location`, and `salaryText`. Nullable optional fields can
be cleared; edit/clear the external job ID and namespace together. Stage changes
use `/events`, for example:

```json
{
  "expectedVersion": 1,
  "captureId": "22222222-2222-4222-8222-222222222222",
  "kind": "USER_CORRECTED",
  "channel": "OTHER",
  "occurredAt": "2026-12-13T12:00:00Z",
  "fields": { "stage": "IN_CONTACT" }
}
```

Events may also include confirmed `timing` and interview target task/generation
fields from the capture contract. Retry with the same capture UUID and unchanged
input. Refresh the application after a mutation to obtain its new version.

Touchpoint creation uses `expectedVersion`, `captureId`, `channel`, `direction`,
`purpose`, `occurredAt`, and optional `contactId`. A referenced contact must already
be linked to the application. Plain touchpoints record evidence; use typed events
for lifecycle/task changes. Contact links and task actions are audited; the undo
endpoint supports capture/review decisions, metadata edits, and archives.

Snooze changes only reminder timing. Actual `dueAt`/`dueDate` stay unchanged, and
an overdue deadline stays visible on Today. Public task responses return date-only
`dueDate` as `YYYY-MM-DD`, interpreted in the task timezone. In-app reminder
outbox generations are fenced; Phase 3 adds notification delivery and policies.

Account deletion rejects notifications/jobs in flight, removes owned jobs/rules/
invitations which do not cascade, fences integrations, then deletes the owner and
cascading records in one transaction before attempting external provider token
revocation. Export covers the Phase 1 and non-secret Phase 2 schema and excludes
password hashes, session hashes, encrypted refresh tokens, and OAuth/PKCE attempts.

## Gmail OAuth, Sync, Recognition & Conversations (Phase 2)

- Requires `GMAIL_ENABLED=true`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
  `GOOGLE_REDIRECT_URI`, and a 32-byte `TOKEN_ENCRYPTION_KEY`. When
  `GMAIL_ENABLED=false` (default), Gmail integration routes remain disabled and
  Phase 1 tracking operates independently.
- Optional push/scheduler configuration: `PUBSUB_TOPIC_NAME` (for `watch`),
  `PUBSUB_EXPECTED_AUDIENCE`, `PUBSUB_EXPECTED_SERVICE_ACCOUNT`,
  `SCHEDULER_ENABLED=true`, and `SCHEDULER_SECRET`.
- Endpoints:
  - `POST /api/v1/integrations/gmail/connect` — starts session-bound PKCE +
    state flow and returns `authUrl` + upfront consent disclosure (when enabled).
  - `GET /api/v1/integrations/gmail/callback` — validates session & single-use
    state, exchanges code outside DB locks, encrypts refresh token with
    purpose/owner/connection AAD, and redirects to `/settings/coverage`.
  - `GET /api/v1/integrations/gmail/status` — returns owner connection health,
    Testing-mode expiry warnings, and open gaps without credentials.
  - `POST /api/v1/integrations/gmail/:id/sync` — bumps `requestedGeneration`,
    queues coalesced `GMAIL_SYNC` job, returns `202`.
  - `DELETE /api/v1/integrations/gmail/:id` — wipes local encrypted tokens,
    fences queued/stale work, and reports Google revocation status separately.
  - `POST /api/v1/webhooks/gmail/pubsub` — validates Google OIDC JWT bearer and
    coalesces durable sync wake-ups before returning `204`.
  - `POST /api/v1/internal/jobs/tick` — runs bounded `SKIP LOCKED` job leases,
    periodic catch-up/watch renewal, and heartbeat logging via signed HMAC
    timestamp + single-use nonce headers (when `SCHEDULER_ENABLED=true`).
  - `GET /api/v1/requests`, `POST /api/v1/requests/:id/resolve` — owner-scoped
    reads and version-checked individual resolution of open email requests (`REPLY_REQUIRED`,
    `DOCUMENT_REQUIRED`, `ASSESSMENT_REQUIRED`, `INTERVIEW_CONFIRMATION`).
  - `GET /api/v1/applications/:id/conversations` — linked email thread metadata and
    open/resolved request context without raw mail bodies.
  - `GET /api/v1/recognition/rules`, `POST /api/v1/recognition/rules/:id/disable` —
    inspect effective rule state (`SHADOW`/`ACTIVE`/`DISABLED`) and apply instant
    owner kill switches so future matches route to Review.
- Recognition rules (`modules/recognition/`) extract structured events and exact
  vs. flagged ambiguous dates purely in memory and default new rules to
  `SHADOW` until validated against held-out samples (`scripts/parser-report.mjs`).


### Phase 2 scheduled sync and local fallback

The minimum signed trigger is implemented in `scheduler/worker.mjs` and `scheduler/trigger.mjs`; `scheduler/wrangler.jsonc` declares the five-minute schedule. There are no new runtime dependencies. The trigger uses HMAC-SHA256, fresh nonces, HTTPS, bounded retries and visible failure results. It calls the existing protected tick rather than keeping an idle backend awake. [Cloudflare Cron Trigger configuration](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

For a running local backend, configure `SCHEDULER_ENABLED=true` and a random `SCHEDULER_SECRET` of at least 32 characters in the ignored `server/.env`, then run:

```powershell
node --env-file=server/.env scripts/run-sync-tick.mjs --local
```

This is an explicit local tick, not independent hosted capture. Deployment requires a hosted HTTPS backend and a Cloudflare account. Deploy with `npx wrangler deploy --config scheduler/wrangler.jsonc`, then configure Worker secrets `API_ORIGIN` (the backend origin) and `SCHEDULER_SECRET` (matching the backend) with `npx wrangler secret put <NAME> --config scheduler/wrangler.jsonc`. Never commit these values. Verify scheduled capture and catch-up with the browser closed before closing the Phase 2 gate.

Request deadlines can be confirmed with **Set deadline** on Today or application detail. `PATCH /api/v1/requests/:id/timing` requires `{ expectedVersion, timing }`; timing must include `confirmed: true`, an IANA `timezone`, and either `dueAt` or `dueDate`. This changes the existing task without resolving the request.

## Notifications, Guardian Policies & Telegram Bot (Subphases 3.1–3.4)

- Reminder & Telegram preferences live on `PATCH /api/v1/me/preferences` (`quietHoursStart`/`End`, `allowUrgentDuringQuietHours`, `dailyBriefingEnabled`/`Time`, `telegramPrivacyMode`, and bounded follow-up/check-in/nudge cadences), preserving defaults cleanly for existing users.
- Protected ticks (`POST /api/v1/internal/jobs/tick`) reconcile opt-in local daily briefings, drain due notifications first inside a reserved slice (`MAX_NOTIFICATIONS_PER_TICK`, default `25`) ahead of Gmail maintenance/backfill, and persist backlog/dispatch counters on `SchedulerHeartbeat`.
- Requires `TELEGRAM_ENABLED=true`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_WEBHOOK_SECRET` to mount Telegram routes (`TELEGRAM_ENABLED=false` keeps `IN_APP` alerts and Phases 1–2 running cleanly).
- Endpoints:
  - `GET /api/v1/notifications` — cursor-paginated owner-scoped notification feed (`channel`, `state`, `unreadOnly`).
  - `POST /api/v1/notifications/:id/read` — CSRF/owner-checked read acknowledgment.
  - `GET /api/v1/coverage` — includes `notificationBacklog` (`queuedCount`, `failedCount`, `deadLetterCount`, `oldestPendingAgeSec`) and `TELEGRAM` binding health (`DISABLED` when `TELEGRAM_ENABLED=false`, `DEGRADED` on permanent block/gap).
  - `POST /api/v1/integrations/telegram/pair`, `POST /api/v1/integrations/telegram/disconnect`, `GET /api/v1/integrations/telegram/status` — 10-minute cryptographic `/start` pairing, generation-fenced disconnect, and redacted health checks.
  - `POST /api/v1/webhooks/telegram` — `X-Telegram-Bot-Api-Secret-Token` authenticated private-chat webhook supporting pairing, `/today`, `/followups`, `/interviews`, `/review`, `/status`, `/sync`, `/help`, and replay-safe inline `BotAction` callbacks.
- Configure or remove a deployed HTTPS Telegram webhook safely without printing token URLs:

```powershell
node --env-file=server/.env scripts/configure-telegram-webhook.mjs --url=https://your-host.example/api/v1/webhooks/telegram
```

Phase 3 audit follow-up fixes scope interview promises to the current interview context,
use the next local morning for promised-date follow-ups, restore unsent disabled briefings,
and reserve routine notification claims after four urgent claims per dispatcher instance.
Telegram status now uses immutable acceptance times. Historical acceptance times remain unknown.
Migration `20261215180000_notification_acceptance_time` adds the nullable timestamp.

### Browser extension (local Phase 4.1 / 4.4)

Keep the server and client running at their default local origins. Apply server migrations and regenerate Prisma after pulling these changes. Build from the repository root:

```powershell
node extension/build.mjs
node --test extension/test/*.test.mjs
```

In Chrome or Edge, open the extensions page, enable Developer mode and choose **Load unpacked**, selecting `HireOrbit/extension/dist`. Keep Developer mode on while using this unpacked Edge build; turning it off disabled the build during testing. After source changes, rebuild and use **Reload** on the extension card; this build is version **0.2.0**. Do not select the source `extension/` folder: the build includes the shared theme and local Aspekta assets.

1. In HireOrbit **Settings → Coverage → Browser capture**, choose **Pair a browser**.
2. Enter the ten-minute code in the extension popup. A replacement code invalidates earlier unused codes. Credentials expire after 90 days and can be revoked in Coverage.
3. For the synthetic reader fixture, run `npm run fixture` from `extension/`, open `http://localhost:4174/job?id=42`, then open the popup. This server exposes only the synthetic HTML listing. Other sites use manual fields with the current safe page URL; no scripts are injected on those sites.
4. Check the editable company/role/URL. **Save opportunity** records Saved; **I submitted** explicitly records Applied. Merely viewing a page or clicking a portal’s Apply button does not record submission. Open the acknowledged application or Review result.
5. If upload fails, captures remain in the expandable local queue. You can add another opportunity, retry the unchanged capture, export the queue as JSON or explicitly confirm removal. Check HireOrbit before discarding uncertain uploads: the server may already have accepted them. Rejected/conflicting fields require checking the original, exporting/removing it, then explicitly creating a corrected capture.
6. Queue limits are **100 total entries / 1 MiB**. Pending work expires after **7 days** and acknowledged receipts after **24 hours**, cleaned on the next worker/UI/alarm wake. Expired local work may have an unknown server outcome. Capacity/storage errors reject new captures without clearing existing work. Export files contain job details; keep them private. Automatic recovery makes at most **8 attempts**, with backoff and Retry-After cooldown; browser shutdown/suspension delays retries. Retry can restart the attempt budget after connection issues are resolved.
7. Revoked/expired credentials pause uploads. Export/check pending work before disconnecting and explicitly discarding it. Disconnect removes the local credential; use Coverage to revoke it server-side. Re-pairing cannot transfer unresolved captures to another account. Revocation/account deletion cannot remotely erase offline browser storage or downloaded exports.

This build has `storage`, `activeTab`, `scripting` and **`alarms`** permissions plus local API host access. Transport is fixed to `http://localhost:3000`; workspace links target `http://localhost:5173`. Chrome host patterns cannot constrain a port, so the manifest grants localhost while transport code fixes the API origin. Changing origins later requires reviewing `extension/config.js`, manifest permissions and rebuilding.

**Assisted portal coverage:** Indeed, Instahyre, Naukri, Wellfound, LinkedIn, Cutshort and Internshala use manual company/role entry and the safe browser URL. No real portal DOM reader, passive observer, automatic Applied detection or optional portal permission is enabled. Unknown sites have the same fallback. Only the owned local fixture supports extraction. The canonical capability registry is `server/src/config/platform-capabilities.json`; builds include it and Coverage displays its portal inventory. Indeed currently uses the existing OTHER channel; the original job URL is retained.

**Verification:** 4.1/4.2 actual unpacked Edge pairing, Saved→Applied and revocation passed on 0.1.0. For 0.2.0, 17 extension tests (including persisted worker recreation and packaging), 15 client tests and 11 targeted PostgreSQL tests passed. Native manifest reload was not confirmed after interrupted browser automation. Queue UI/export, native offline recovery and real worker/browser restart remain pending; see the [exact checklist](docs/phases/PHASE_4_PLAN.md#pending-native-verification--020). No deployment or production host is configured.
