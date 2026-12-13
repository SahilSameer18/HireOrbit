# HireOrbit

> **You apply. HireOrbit tracks. You act when something needs attention.**

Personal, invite-only, ₹0-budget job search tracking and follow-up system.

**Status:** Phase 1 — Subphases 1.1–1.4 complete. The backend includes invite-only authentication, conservative matching, a pure lifecycle reducer, transactional capture/review, and version-aware undo. Subphase 1.5 APIs and the 1.6 UI are next; the client remains a scaffold.

## Documentation
- Master plan: [docs/plan/HIREORBIT_MASTER_PLAN_V4_2.md](docs/plan/HIREORBIT_MASTER_PLAN_V4_2.md)
- Phase 1 plan (6 subphases): [docs/phases/PHASE_1_PLAN.md](docs/phases/PHASE_1_PLAN.md)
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
- Current verification: 53 backend tests passed against the configured PostgreSQL
  database, with no skips. Client lint/build, backend lint, Prisma validation, static
  checks, and 6 Gmail spike tests passed. The updated GitHub CI run was not observed.
- Gmail spike tests (from repository root): `node --test spikes/gmail-scope/check-gmail.test.mjs`.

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
Vite proxies `/api/*` requests to `http://localhost:3000`. Run `npm run lint` and `npm run build` to verify.

### Repository Static Checks & Invites
```powershell
node scripts/static-checks.mjs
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
