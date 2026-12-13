# HireOrbit

> **You apply. HireOrbit tracks. You act when something needs attention.**

Personal, invite-only, ₹0-budget job search tracking and follow-up system.

**Status:** Phase 1 — Subphase 1.2 implemented; expanded PostgreSQL integration verification pending after review. Core PostgreSQL/Neon schema, CI static security checks, invite-only auth/sessions/CSRF, Express health/readiness server, and Vite/React/Tailwind client scaffold are in place.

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
- Current review: 21 backend tests passed without database access; the expanded
  PostgreSQL integration suite and updated CI workflow have not yet been run.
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
npm run dev
```
Vite proxies `/api/*` requests to `http://localhost:3000`. Run `npm run lint` and `npm run build` to verify.

### Repository Static Checks & Invites
```powershell
node scripts/static-checks.mjs
node scripts/create-invite.mjs --email friend@example.com --days 7
```
