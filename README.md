# HireOrbit

A personal, invite-only, zero-budget job search tracking and follow-up system built around explicit user control, durable event history, and optional low-risk integrations.

[![CI](https://github.com/SahilSameer18/HireOrbit/actions/workflows/ci.yml/badge.svg)](https://github.com/SahilSameer18/HireOrbit/actions/workflows/ci.yml)
![Node.js >= 24](https://img.shields.io/badge/node-%3E%3D24.0.0-339933)
![Status: Local Development](https://img.shields.io/badge/status-local%20development-4a5568)

[Documentation](#documentation) · [Quick Start](#quick-start) · [Architecture](#architecture) · [Report an Issue](https://github.com/SahilSameer18/HireOrbit/issues)

> **You apply. HireOrbit tracks. You act when something needs attention.**

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Quick Start](#quick-start)
- [Architecture](#architecture)
- [Configuration](#configuration)
- [Usage](#usage)
- [API Overview](#api-overview)
- [Project Structure](#project-structure)
- [Development & Testing](#development--testing)
- [Deployment](#deployment)
- [Security Model](#security-model)
- [Troubleshooting](#troubleshooting)
- [Status, Limitations & Roadmap](#status-limitations--roadmap)
- [Documentation](#documentation)
- [License & Maintainer](#license--maintainer)

## Overview

Job searches fragment quickly across job portals, direct recruiter emails, cold outreach, and manual notes. HireOrbit centralizes that workflow into one private PostgreSQL-backed workspace without requiring paid APIs, scraping accounts, or granting outbound email permissions.

Every core action preserves an explicit audit trail and ownership boundary. Manual tracking works completely standalone—Gmail, Telegram, and the browser extension are all optional layers that can stay disabled or disconnected without interrupting the main workspace.

Core product invariants:

- **No outbound sending:** Gmail integration requests `gmail.readonly` only; static checks block send/compose/modify scopes and APIs.
- **No raw email persistence:** Email parsing extracts structured events and dates transiently in memory and stores only minimal metadata and dedup receipts.
- **Explicit confirmation:** Viewing a job page or clicking a portal's Apply link never records a submission; ambiguous captures route to a review queue instead of silently merging records.
- **Zero-budget architecture:** Runs locally or on free-tier PostgreSQL (Neon), optional free-tier Bot API (Telegram), and optional Cloudflare Cron triggers.

## Features

### Implemented (Verified Locally)

- **Invite-only accounts:** Argon2id password hashing, HttpOnly session cookies, CSRF + Origin enforcement, CLI-generated single-use invites, JSON data export, and reauthenticated account deletion.
- **Core tracking & lifecycle:** Applications, contacts, touchpoints, typed lifecycle events (`LISTING_SAVED`, `APPLICATION_CONFIRMED`, `INTERVIEW_INVITED`, `FOLLOWUP_SENT`, etc.), owner-confirmed company aliases, soft-archive, and version-checked undo.
- **Review queue & matching:** Strong/weak identity matching, urgent-first cursor-paginated review queue (`NEW`, `ATTACH`, `IGNORE`), and generation-fenced task reconciliation.
- **Tasks & Guardian policies:** Today agenda grouped by actual deadlines (keeping date-only deadlines distinct from instants), snoozing without hiding overdue deadlines, quiet hours, urgent deadline warnings, cold/portal/post-interview follow-up cadences, and `promisedDate` precedence.
- **Notification outbox & history:** Transactional dual-channel (`IN_APP` + optional `TELEGRAM`) outbox with `SKIP LOCKED` claims, lease fencing, retries/`DEAD_LETTER`, cursor-paginated Alerts drawer, independent mark-read state, and versioned task corrections.
- **Optional Gmail adapter (`GMAIL_ENABLED=true`):** PKCE OAuth with AES-256-GCM context-bound token vault, incremental/backfill sync jobs, OIDC-verified Pub/Sub wake-ups, `SHADOW`-default recognition rules with kill switches, and multi-role conversation request tracking.
- **Optional Telegram bot (`TELEGRAM_ENABLED=true`):** 10-minute hashed `/start` pairing, secret-header webhook verification, `GENERIC` (default) vs. `MINIMAL_DETAILS` privacy modes, commands (`/today`, `/followups`, `/interviews`, `/review`, `/status`, `/sync`, `/help`), daily briefings, and replay-safe `BotAction` inline callbacks.
- **Browser extension (`0.2.0`, local unpacked MV3):** Scoped 90-day installation tokens, user-confirmed Saved/Applied capture, persistent multi-item queue with fenced claims and backoff, JSON queue export, and a 7-portal assisted capability registry (no real-site scraping or passive observers).

- **Job-description snapshot:** One owner-scoped plain-text copy per application (25,000 characters), explicit revision-checked replacement, provenance and export/delete. Paste through the application detail or optional popup field; text stays out of offline queues.

### Planned / Deferred

- **Hosted verification:** Public HTTPS deployment, live Google OAuth/Pub/Sub round-trip, deployed Cloudflare Cron execution, live Telegram webhook delivery, and closed-browser real-phone verification.
- **Local Phase 4 verification complete:** native Edge walkthrough plus isolated Chromium action-popup checks cover full browser restart, lost-response replay, ambiguous Review and revoked credentials. Hosted/provider verification remains separate.
- **Upcoming roadmap:** Mobile quick-paste / Telegram `/capture` / optional PWA & ICS export, reconciliation improvements, and basic analytics.

## Quick Start

### Prerequisites

- **Node.js `>= 24.0.0`** and **npm**
- **PostgreSQL database** (local PostgreSQL or a free [Neon](https://neon.tech/) project)
- **Git**

### 1. Clone and configure the server

```powershell
git clone https://github.com/SahilSameer18/HireOrbit.git
cd HireOrbit/server
npm ci
Copy-Item .env.example .env
```

Edit `server/.env` and set at least `DATABASE_URL` and `DIRECT_URL` (for Neon, pooled and direct connection strings respectively). Leave `GMAIL_ENABLED=false`, `TELEGRAM_ENABLED=false`, and `SCHEDULER_ENABLED=false` for the standalone workspace.

### 2. Run migrations and generate Prisma client

```powershell
npx prisma migrate deploy
npx prisma generate
```

### 3. Create your first invite and start the backend

From the repository root:

```powershell
node scripts/create-invite.mjs --email you@example.com --days 7
cd server
npm run dev
```

Verify the server is up:

- Liveness: `GET http://localhost:3000/api/v1/health`
- Readiness (checks DB): `GET http://localhost:3000/api/v1/ready`

### 4. Start the frontend

In a second terminal:

```powershell
cd client
npm ci
npm run dev
```

Open `http://localhost:5173/invite`, accept your generated invite code with the matching email, and sign in. Vite proxies `/api/*` requests to `http://localhost:3000`.

## Architecture

```mermaid
flowchart LR
  Web["React Client<br/>(Vite, Tailwind v4)"] -->|Session + CSRF| API["Express 5 API<br/>(server/src/app.js)"]
  Ext["MV3 Extension<br/>(extension/)"] -->|Bearer Install Token| API
  API --> DB[("PostgreSQL / Neon<br/>(Prisma 7)")]
  API --> Outbox["Job & Notification<br/>Outbox (SKIP LOCKED)"]
  Outbox -->|Optional, readonly| Gmail["Gmail API<br/>(gmail.readonly)"]
  Outbox -->|Optional| TG["Telegram Bot API<br/>(Private Chat)"]
  Cron["Cloudflare Worker Cron<br/>(or local tick CLI)"] -->|HMAC + Nonce| API
```

### Technology Stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS v4, React Router 7, Radix Select | Local-first Architectural / Aspekta UI with bundled Aspekta font |
| Backend | Node.js 24+, Express 5, Zod 4, Pino, Helmet | Feature-based REST API, boundary validation, redaction, rate limits |
| Database | PostgreSQL (Neon), Prisma 7 (`@prisma/adapter-pg`) | Owner-isolated records, advisory locks, migrations, job/outbox queues |
| Auth & Crypto | Argon2id, `node:crypto` (SHA-256, AES-256-GCM) | Password hashing, opaque tokens, context-bound OAuth token vault |
| Extension | Chrome/Edge Manifest V3 (vanilla ESM) | Assisted capture popup, persistent local queue, fixed-origin transport |
| Scheduler | Cloudflare Worker Cron (`scheduler/worker.mjs`) / local CLI | Signed HMAC-SHA256 periodic tick calling `/api/v1/internal/jobs/tick` |
| Testing & CI | `node --test`, Supertest, `oxlint`, Prettier, GitHub Actions | Unit, Neon integration, static security, and parser holdout checks |

### Key Design Decisions

- **HttpOnly sessions + CSRF over browser-stored JWTs:** Web sessions use server-side revocable tokens and `X-CSRF-Token` checks bound to `APP_ORIGIN`, never implicit `Host` trust.
- **Transactional outbox & fencing:** Domain mutations enqueue `IN_APP`/`TELEGRAM` intents inside the same owner transaction (`withOwnerTransaction`). Workers claim rows with `FOR UPDATE SKIP LOCKED`, increment `fenceToken`, and revalidate ownership, generation, lease, and privacy preferences before external HTTP calls.
- **Feature-based module boundaries:** Each backend feature separates `*.routes.js`, `*.controller.js`, `*.service.js`, and `*.validation.js`. `server/src/app.js` constructs and injects dependencies.
- **`SHADOW`-first automation:** Recognition rules run purely in memory and default to `SHADOW` until validated against held-out fixtures (`scripts/parser-report.mjs`). Owners can disable any rule immediately.

## Configuration

Copy `server/.env.example` to `server/.env`. Never commit `.env` files or secrets.

### Core Server & Database

| Variable | Purpose | Required | Default |
|---|---|---|---|
| `NODE_ENV` | Runtime mode (`development`, `test`, `production`) | No | `development` |
| `PORT` | Express listen port | No | `3000` |
| `APP_ORIGIN` | Exact browser origin trusted for CORS/Origin/CSRF checks | No | `http://localhost:5173` |
| `TRUST_PROXY` | Comma-separated proxy IPs/CIDRs; empty disables proxy trust | No | `""` |
| `LOG_LEVEL` | Pino log level | No | `info` |
| `DATABASE_URL` | Pooled PostgreSQL connection string | Yes (for app/DB tests) | `""` |
| `DIRECT_URL` | Direct PostgreSQL connection string for Prisma migrations | Yes (for migrations) | `""` |
| `SESSION_SECRET` | Optional session configuration secret | No | `""` |
| `TOKEN_ENCRYPTION_KEY` | 32-byte key (64-char hex or base64/url) for AES-256-GCM vault | When `GMAIL_ENABLED=true` | `""` |
| `TOKEN_KEY_VERSION` | Active encryption key version integer | No | `1` |
| `INVITE_ONLY` | Restrict registration to CLI-issued invites | No | `true` |

### Optional Integrations, Scheduler & Limits

| Variable | Purpose | Required | Default |
|---|---|---|---|
| `GMAIL_ENABLED` | Enable Gmail OAuth, sync, and Pub/Sub routes | No | `false` |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | When `GMAIL_ENABLED=true` | `""` |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | When `GMAIL_ENABLED=true` | `""` |
| `GOOGLE_REDIRECT_URI` | Exact `http`/`https` OAuth callback URL | When `GMAIL_ENABLED=true` | `""` |
| `PUBSUB_TOPIC_NAME` | Gmail watch topic (`projects/<id>/topics/<topic>`) | Optional | `""` |
| `PUBSUB_EXPECTED_AUDIENCE` | Expected OIDC JWT audience on Pub/Sub push | Optional | `""` |
| `PUBSUB_EXPECTED_SERVICE_ACCOUNT` | Expected OIDC JWT service account email | Optional | `""` |
| `TELEGRAM_ENABLED` | Enable Telegram pairing, status, disconnect, and webhook routes | No | `false` |
| `TELEGRAM_BOT_TOKEN` | Telegram BotFather token | When `TELEGRAM_ENABLED=true` | `""` |
| `TELEGRAM_WEBHOOK_SECRET` | Shared secret verified against `X-Telegram-Bot-Api-Secret-Token` | When `TELEGRAM_ENABLED=true` | `""` |
| `API_ORIGIN` | Backend origin used by the local/hosted tick CLI (not Vite URL) | For tick CLI/Worker | `""` |
| `SCHEDULER_ENABLED` | Mount `POST /api/v1/internal/jobs/tick` | No | `false` |
| `SCHEDULER_SECRET` | Random secret (`>= 32` chars) for HMAC tick signatures | When `SCHEDULER_ENABLED=true` | `""` |
| `WATCHDOG_ENABLED` | Reserved watchdog feature flag | No | `false` |
| `WATCHDOG_READ_SECRET` | Secret when `WATCHDOG_ENABLED=true` | When `WATCHDOG_ENABLED=true` | `""` |
| `AI_ENABLED` | AI feature kill switch | No | `false` |
| `MAX_JOBS_PER_TICK` | Max background jobs claimed per tick (`1..100`) | No | `10` |
| `MAX_SYNC_MESSAGES_PER_RUN` | Max Gmail messages processed per sync run (`1..500`) | No | `100` |
| `MAX_NOTIFICATIONS_PER_TICK` | Reserved notification dispatch batch per tick (`1..200`) | No | `25` |

## Usage

### Manual Capture Request Example

Authenticated browser sessions send session cookies plus `X-CSRF-Token`. Use a new UUID for each distinct event; retrying with the same UUID and unchanged payload is idempotent:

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

- `201`: committed directly
- `202`: routed to the review queue (ambiguous identity or unconfirmed evidence)
- `200`: duplicate acknowledgement for an identical retry
- `409`: conflicting payload reuse of an existing `captureId`

### Operator CLIs (from repository root)

```powershell
# Generate a 7-day single-use invite token
node scripts/create-invite.mjs --email friend@example.com --days 7

# Trigger one signed scheduler tick against a running local backend
node --env-file=server/.env scripts/run-sync-tick.mjs --local

# Register or delete a deployed HTTPS Telegram webhook (never prints token URLs)
node --env-file=server/.env scripts/configure-telegram-webhook.mjs --url=https://your-host.example/api/v1/webhooks/telegram
```

### Browser Extension (`extension/`, local unpacked `0.2.0`)

```powershell
node extension/build.mjs
node --test extension/test/*.test.mjs
```

1. Open Chrome or Edge extensions page, enable **Developer mode**, click **Load unpacked**, and select `HireOrbit/extension/dist` (not `extension/`). Keep Developer mode enabled while using the unpacked build.
2. In HireOrbit, go to **Settings → Source coverage → Browser capture** and click **Pair a browser**.
3. Paste the 10-minute code into the extension popup. Installation tokens last 90 days and can be revoked anytime in Settings.
4. To test the synthetic reader fixture, run `npm run fixture` inside `extension/` and open `http://localhost:4174/job?id=42`.
5. **Assisted portal coverage:** Indeed, Instahyre, Naukri, Wellfound, LinkedIn, Cutshort, and Internshala use manual company/role entry with the safe current URL—no real-site DOM scraping, passive observers, or automatic Applied detection are enabled. The canonical registry is `server/src/config/platform-capabilities.json`.
6. **Optional description:** Expand Job description to paste text you want saved. It is sent once alongside an online capture and stored separately only after identity resolves. Offline/Review/failed description uploads require checking and explicitly saving later in **Application → Job description**. Clear draft affects only unsaved text; existing changed descriptions require explicit replacement in the workspace.
7. **Local queue guarantees:** Up to `100` entries / `1 MiB` persisted in `chrome.storage.local` before upload, `8` automatic retry attempts with exponential jitter + `Retry-After`, `7`-day retention on pending items, `24`-hour retention on acknowledged receipts, JSON export (excluding credentials), and strict installation/account isolation.

The snapshot API is `GET` / `PUT /api/v1/applications/:id/snapshot`. Writes require session + CSRF, text, `expectedRevision` (`0` for an empty snapshot) and `replace: true` for a changed saved copy. Snapshot changes never advance application stage. Account export includes the current copy; account deletion cascades it. Snapshot history/diffs are not retained.

To create a private local archive after building (PowerShell):

```powershell
New-Item -ItemType Directory -Path extension/releases -Force | Out-Null
Compress-Archive -Path extension/dist/* -DestinationPath extension/releases/hireorbit-capture-0.2.0.zip -Force
```

After synthetic browser verification, the server-side test account was removed. If the installed popup still shows test work, check/discard those synthetic entries and disconnect before pairing your personal workspace. Server deletion cannot erase offline browser storage.

Archives are ignored by Git. Keep the local server/client running; this package has no deployed backend. Phase 4 local verification passed, including pairing, Saved/Applied/JD, offline queue/export, full isolated browser restart, original-UUID replay, Review and revocation; see the [Phase 4 verification record](docs/phases/PHASE_4_PLAN.md#45--46-verification-record--2026-12-21).

### Isolated extension acceptance checks

`tests/e2e/phase4-browser.mjs` runs the actual MV3 worker/action popup in a fresh Chromium profile. It verifies a full browser-process restart with two offline captures, original-UUID replay after a dropped acknowledgement, ambiguous Review resolution and revoked-credential recovery. No existing Edge/Chrome profile is read or reused.

Start the client at `http://localhost:5173`, leave local ports 3000/3001 free, and use the configured development/test PostgreSQL database. The harness starts its own loopback backend/proxy, creates one synthetic account and removes that account/profile in `finally`. It aborts on occupied ports without stopping other processes. Install the optional test-only runtime into ignored logs (no production dependency change):

```powershell
npm install --prefix server/logs/phase4-browser-run --no-save --package-lock=false playwright@1.66.1
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) 'server/logs/phase4-browser-run/browsers'
node server/logs/phase4-browser-run/node_modules/playwright/cli.js install chromium --no-shell
$env:PLAYWRIGHT_MODULE_PATH = Join-Path (Get-Location) 'server/logs/phase4-browser-run/node_modules/playwright/index.mjs'
node tests/e2e/phase4-browser.mjs
```

Results are written to ignored `server/logs/phase4-browser-run/report.json`. Normal retry/alarm delays are preserved. The harness uses a real browser-action popup because the sender guard rejects the popup opened as a regular tab. Browser setup follows [Playwright's persistent-context extension guidance](https://playwright.dev/docs/chrome-extensions).

## API Overview

All workspace routes live under `/api/v1`, require session authentication (with CSRF on mutations), and respond with `Cache-Control: no-store`.

| Area | Endpoints | Notes |
|---|---|---|
| Health | `GET /health`, `GET /ready` | Liveness and DB readiness |
| Auth & Account | `POST /auth/invite/accept`, `POST /auth/login`, `POST /auth/logout`, `GET /me`, `PATCH /me/preferences`, `GET /account/export`, `DELETE /account` | Preferences reconcile pending briefings/quiet hours transactionally; export omits secrets |
| Capture & Review | `POST /capture`, `GET /review`, `POST /review/:id/resolve`, `POST /audit/:id/undo` | Idempotent capture UUIDs, urgent-first review, compensating undo |
| Records | `/applications`, `/applications/:id`, `/archive`, `/events`, `/touchpoints`, `/contacts`, `/tasks`, `/today`, `/coverage` | Cursor-paginated, version/generation-fenced mutations |
| Job description | `GET /applications/:id/snapshot`, `PUT /applications/:id/snapshot` | Dedicated owner-only text endpoint; explicit version-checked replacement |
| Notifications | `GET /notifications`, `POST /notifications/:id/read` | History feed (`channel`, `state`, `unreadOnly`); `ACCEPTED` on Telegram ≠ delivered/read |
| Gmail *(optional)* | `POST /integrations/gmail/connect`, `GET .../callback`, `GET .../status`, `POST .../:id/sync`, `DELETE .../:id`, `POST /webhooks/gmail/pubsub`, `/requests`, `/applications/:id/conversations`, `/recognition/rules` | Mounted only when `GMAIL_ENABLED=true` |
| Telegram *(optional)* | `POST /integrations/telegram/pair`, `POST .../disconnect`, `GET .../status`, `POST /webhooks/telegram` | Mounted only when `TELEGRAM_ENABLED=true`; webhook verifies secret header first |
| Extension | `POST /integrations/extension/pairing`, `GET /integrations/extension`, `DELETE /integrations/extension/:id`, `POST /extension/pair`, `POST /extension/capture`, `GET /extension/status` | Installation bearer token is scoped strictly to capture and self-status |
| Scheduler *(optional)* | `POST /internal/jobs/tick` | Mounted when `SCHEDULER_ENABLED=true`; HMAC-SHA256 + single-use nonce |

## Project Structure

```text
HireOrbit/
├── .github/workflows/ci.yml   # CI checks (security, tests, builds)
├── client/                    # React 19 + Vite + Tailwind v4 frontend
│   ├── src/
│   │   ├── api/               # HTTP/CSRF/error client
│   │   ├── components/        # Shared UI, Modal, Select, AppLayout
│   │   ├── context/           # Auth and workspace providers
│   │   ├── features/          # Feature pages (today, applications, review, settings, coverage, notifications, requests, tasks, capture, auth)
│   │   ├── hooks/             # useAuth, useResource, useWorkspace
│   │   ├── routes/            # Route declarations and ProtectedRoute
│   │   └── styles/            # theme.css tokens and feature stylesheets
│   └── test/                  # Client unit tests (node --test)
├── server/                    # Express 5 + Prisma 7 backend
│   ├── prisma/                # schema.prisma and SQL migrations
│   ├── src/
│   │   ├── config/            # env validation, platform-capabilities.json
│   │   ├── jobs/              # SKIP LOCKED runner, scheduler, signed tick auth
│   │   ├── middleware/        # session, CSRF, rateLimit, errorHandler, validate
│   │   ├── modules/           # auth, capture, matching, lifecycle, review, applications, contacts, tasks, audit, coverage, conversations, recognition, notifications, integrations/{gmail,telegram,extension}
│   │   ├── observability/     # health controller/routes
│   │   ├── shared/            # db, crypto, logger, pagination, retention, transaction
│   │   └── utils/             # errors, timezone
│   ├── test/                  # Unit and PostgreSQL integration suites
│   └── .env.example           # Placeholder environment template
├── extension/                 # Manifest V3 browser extension (vanilla ESM)
│   ├── adapters/              # Exact-host capability checks
│   ├── background/            # Service worker, queue, fixed-origin transport
│   ├── capture/               # Bounded JobPosting reader & event builder
│   ├── popup/                 # Popup UI and queue presentation
│   └── test/                  # Extension tests & local fixture server
├── scheduler/                 # Cloudflare Worker Cron trigger & wrangler.jsonc
├── scripts/                   # static-checks, parser-report, create-invite, tick & webhook CLIs
├── spikes/                    # Isolated Gmail and Telegram feasibility spikes
├── tests/fixtures/            # Sanitized email/portal fixtures (private/ is gitignored)
└── docs/                      # Master plan, phase plans, DEVLOG, FOLDER_STRUCTURE
```

## Development & Testing

### Backend (`server/`)

Use bounded concurrency when running PostgreSQL integration tests against remote Neon databases:

```powershell
cd server
$env:REQUIRE_DB_TESTS='1'; node --test --test-concurrency=2
npx prisma validate
npx prisma migrate status
```

### Frontend (`client/`)

```powershell
cd client
npm run format:check
npm run lint
npm test
npm run build
```

### Extension (`extension/` / root)

```powershell
node extension/build.mjs
node --test extension/test/*.test.mjs
```

### Root Security, Parser & Spike Checks

```powershell
node scripts/static-checks.mjs
node scripts/parser-report.mjs
node --test spikes/gmail-scope/check-gmail.test.mjs spikes/telegram/check-telegram.test.mjs
```

## Deployment

Nothing is currently deployed; all verification so far is local against Neon PostgreSQL with mocked external providers where noted.

When deploying:

1. Build `client/` (`npm run build`) and serve behind HTTPS with `APP_ORIGIN` set to the exact frontend origin.
2. Run `npm run prisma:deploy` in `server/` and configure `TRUST_PROXY` with only your actual reverse proxy IPs/CIDRs.
3. Keep unused optional flags (`GMAIL_ENABLED`, `TELEGRAM_ENABLED`, `SCHEDULER_ENABLED`) set to `false` until their secrets are configured.
4. For scheduled sync/notifications via Cloudflare Cron, deploy `scheduler/wrangler.jsonc` (`npx wrangler deploy --config scheduler/wrangler.jsonc`) and set Worker secrets `API_ORIGIN` and `SCHEDULER_SECRET` via `wrangler secret put`.
5. For Telegram webhooks, run `scripts/configure-telegram-webhook.mjs --url=https://<host>/api/v1/webhooks/telegram` after configuring `TELEGRAM_WEBHOOK_SECRET`.

## Security Model

- **Credential storage:** Passwords use Argon2id; session tokens, invite tokens, pairing codes, `BotAction` capabilities, and extension tokens are stored as SHA-256 hashes only. Gmail refresh tokens use AES-256-GCM with owner/purpose/connection AAD.
- **Request boundaries:** Strict Zod schemas on body/query/params, `Cache-Control: no-store` on authenticated responses, explicit `APP_ORIGIN` checks, CSRF double-submit cookies on browser mutations, Helmet CSP, and rate limiting.
- **Webhook & tick auth:** Telegram webhooks verify `X-Telegram-Bot-Api-Secret-Token` in constant time before parsing payloads; scheduler ticks verify HMAC-SHA256 signatures, timestamp skew, and DB-backed single-use nonces.
- **Static guardrails:** `scripts/static-checks.mjs` fails on Gmail send/compose/modify scopes, raw mail fields in logger calls, or tracked secret/private fixture files.
- **Privacy defaults:** Telegram defaults to `GENERIC` mode (no company, role, date, or target-revealing buttons). Extension tokens live in trusted-context-only storage and cannot access workspace endpoints.

## Troubleshooting

- **CSRF / origin errors (`403`):** Ensure `APP_ORIGIN` in `server/.env` matches the exact browser origin (`http://localhost:5173` locally, no trailing slash mismatch) and send the matching `X-CSRF-Token` header on mutations.
- **Neon integration tests time out under `npm test`:** Remote interactive transactions can contend under unbounded parallelism. Run `node --test --test-concurrency=2` in `server/` instead.
- **Telegram endpoints return `404`:** Expected when `TELEGRAM_ENABLED=false`. Set `TELEGRAM_ENABLED=true` with `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` to mount them.
- **Unpacked Edge extension disables itself:** Edge disables unpacked extensions loaded in Developer mode if Developer mode is toggled back off. Keep Developer mode enabled for local `extension/dist` use.
- **Extension queue shows paused or failed items:** Revoked/expired credentials pause uploads without deleting local pending items. Check HireOrbit before discarding uncertain uploads, export the queue if needed, and re-pair cleanly.

## Status, Limitations & Roadmap

| Area | Status | Notes |
|---|---|---|
| Core workspace (auth, capture, matching, review, tasks, undo) | Complete (local) | Verified against Neon PostgreSQL |
| Gmail OAuth, sync, parser, conversation requests | Complete (local) | Live Google OAuth/Pub/Sub & hosted cron deferred |
| Guardian policies, outbox dispatcher, Telegram bot & UI | Complete (local) | Hosted HTTPS webhook, cold-start & closed-browser phone test deferred |
| Browser extension pairing & reader/popup (`0.1.0`) | Verified in Edge | Unpacked Edge pairing, Saved→Applied, revocation verified |
| Extension queue & 7-portal assisted registry (`0.2.0`) | Complete (local Phase 4) | Native Edge walkthrough and isolated Chromium restart, replay, Review, revocation/discard checks passed |
| Single JD snapshot (4.5) | Implemented and verified locally | Paste-only; desktop and 375 × 667 emulated mobile save/error/retry checked |
| Mobile capture, reconciliation, analytics | Planned | Phases 5–7 in master plan |

Latest Phase 4 checks in [docs/DEVLOG.md](docs/DEVLOG.md): **126 backend tests** (full bounded run, zero skips), **15 client tests**, **17 extension tests**, **5 isolated-browser acceptance groups**, **30 parser holdout fixtures**, builds/lint/format/static checks and Prisma validation/status (**8 migrations**). Earlier spike results remain historical; live provider tests were not rerun for snapshot delivery.

## Documentation

- Master specification: [docs/plan/HIREORBIT_MASTER_PLAN_V4_2.md](docs/plan/HIREORBIT_MASTER_PLAN_V4_2.md)
- Phase plans: [Phase 1](docs/phases/PHASE_1_PLAN.md) · [Phase 2](docs/phases/PHASE_2_PLAN.md) · [Phase 3](docs/phases/PHASE_3_PLAN.md) · [Phase 4](docs/phases/PHASE_4_PLAN.md)
- Decision & progress log: [docs/DEVLOG.md](docs/DEVLOG.md)
- Folder structure reference: [docs/FOLDER_STRUCTURE.md](docs/FOLDER_STRUCTURE.md)
- Engineering rules: [AGENTS.md](AGENTS.md)
- Phase 0 feasibility spikes: [spikes/README.md](spikes/README.md)

## License & Maintainer

- **Maintainer:** [@SahilSameer18](https://github.com/SahilSameer18)
- **License:** No root `LICENSE` file is currently committed (`server/package.json` contains npm's default `"ISC"`). All rights remain reserved unless a license is explicitly added.
