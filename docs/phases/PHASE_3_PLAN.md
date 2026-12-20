# HireOrbit — Phase 3 Implementation Plan (6 Subphases)

Canonical spec: [HIREORBIT_MASTER_PLAN_V4_2.md](../plan/HIREORBIT_MASTER_PLAN_V4_2.md) (§7, §11, §12.1–12.4, §13.1–13.2, §14, §16, §17 Phase 3)  
Folder layout: [FOLDER_STRUCTURE.md](../FOLDER_STRUCTURE.md) | Decisions: [DEVLOG.md](../DEVLOG.md) | Previous phase: [PHASE_2_PLAN.md](./PHASE_2_PLAN.md)

**Goal:** Deliver reliable, quiet-hours-aware reminders, daily briefings, and safe interactive quick actions via Telegram + in-app notification history while reusing Phase 2's durable job runner—and preserving full local workspace operation when `TELEGRAM_ENABLED=false`.  
**Estimated effort:** 5–7 focused blocks (completes the earliest useful personal remote-alert vertical slice: capture → Guardian → phone alert).  
**Status:** Locally complete (2026-12-15) — Subphases 3.1–3.6 local implementation and Neon PostgreSQL drills verified (`123` backend tests, `15` client tests); hosted HTTPS webhook, cold-start measurements, and closed-browser phone verification remain deferred pending deployment.

**Execution boundary:** Exactly six subphases, 3.1–3.6. Define an injectable transport contract in 3.1, test 3.2 against a fake transport, and wire the real Telegram client in 3.3; this ordering does not imply live delivery before pairing exists. Reuse the existing `jobs/` runner, `scheduler/` trigger, `NotificationOutbox`, and `BotAction` schema foundations rather than building a second queue or workflow builder.

**Backend audit (2026-12-15):** 121 PostgreSQL-backed tests passed with zero skips after correcting callback atomicity/capability binding, duplicate sends, command-reply fallback, re-pair fencing, Guardian enqueueing/cadence, complete summary counts and accepted-alert corrections. See the latest DEVLOG entry. This does not close the remaining 3.5 preference/UI boundary or 3.6 failure/live gates; deployment is deferred by the owner.

**Prerequisite baseline already in place:**
- **Phase 1 & Phase 2 schemas:** `NotificationOutbox` (`taskId`, `generation`, `dedupKey`, `state`, `leaseUntil`, `providerMessageId`), `BotAction` (`bindingId`, `actionType`, `targetId`, `expectedVersion`, `expiresAt`, `consumedAt`), `ActionTask` generation fencing (`assertNotSending` already blocks task mutations while outbox rows are `SENDING`), and `IntegrationConnection` / `CoverageGap`.
- **Job runner & scheduler:** `server/src/jobs/` (`FOR UPDATE SKIP LOCKED`, `fenceToken`, retries/dead-letter, `SchedulerHeartbeat`, signed `POST /api/v1/internal/jobs/tick`) plus `scheduler/worker.mjs` & `scripts/run-sync-tick.mjs`.
- **Environment & security baseline:** `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `WATCHDOG_ENABLED`, and `WATCHDOG_READ_SECRET` already validated cleanly in [env.js](../../server/src/config/env.js); [static-checks.mjs](../../scripts/static-checks.mjs) guards send bans and log redaction.
- **Approved frontend baseline:** Architectural / Aspekta (`client/src/styles/theme.css`). Keep Settings/Today additions concise, accessible, and consistent with existing coverage and task panels.

> **Documentation Rule:** After completing **every phase and subphase**, update `docs/DEVLOG.md`, mark progress in the active phase plan (`docs/phases/`), update `docs/FOLDER_STRUCTURE.md` if layout changed, and update `README.md` whenever status, setup steps, or commands change.

---

## Subphase 3.1 — Telegram & Hosting Feasibility Gate, Schema Extensions & Guardian Policy *(Core 3.1 Verified 2026-12-15; Hosted Checks Deferred)*

**Scope:** Verify zero-cost Telegram Bot API + hosted scheduling constraints up front, add minimal Telegram binding & read-tracking schema, and formalize pure Guardian notification rules.

### Tasks
1. **Telegram & scheduler hosting feasibility check (existing `spikes/telegram/` and `spikes/scheduler/` placeholders; reuse root `scheduler/` implementation):**
   - Kickoff review (2026-12-15): both spike folders are empty; no prior Telegram delivery/callback/webhook or hosted cold-start evidence exists. Existing Gmail spike and mocked signed-trigger tests passed 8/8. Bot creation alone does not complete feasibility; replace the token shared in chat before live testing. See [spike review](../../spikes/README.md).
   - Subsequent spike implementation: `spikes/telegram/check-telegram.mjs` now provides read-only bot checks, a consent-based private-chat polling/button experiment, and a loopback webhook security probe with synthetic tests. Live `getMe`/`getWebhookInfo` passed (no webhook configured). Public HTTPS delivery, hosting measurements, production pairing, and durable callbacks remain unverified; this does not complete 3.1 or introduce a migration.
   - User-reported live exercise passed (2026-12-15): private-chat Start, synthetic message acceptance, and matching inline-button callback verified in the terminal. This is polling-spike evidence only; hosted webhook/scheduler and durable task-action gates remain unchecked.
   - Create a disposable test bot via `@BotFather` (`TELEGRAM_BOT_TOKEN`), verify `sendMessage`, inline keyboard callbacks, and HTTPS `setWebhook` secret-header verification (`X-Telegram-Bot-Api-Secret-Token`).
   - Measure cold-start latency and request limits against the target free hosting + Cloudflare Worker Cron (`scheduler/worker.mjs`); record observed timeouts/sleep limits and fallbacks in `docs/DEVLOG.md`.
   - The optional watchdog has one cumulative two-hour investigation budget across Phase 0 and Phase 3; record time already spent rather than resetting it. If no budget remains or reliability/zero cost is unproven, defer it. Ordinary heartbeat, overdue recovery and native calendar/portal fallbacks remain mandatory.
   - No hosted backend or Cloudflare setup is currently available. Local unit/API development may proceed; live webhook, cold-start and closed-browser gates remain unchecked until an HTTPS backend, configured scheduler, consenting Telegram chat and test bot exist. Measure the existing five-minute cron against quotas, hosting policy and urgent-alert latency before approving that cadence.
2. **Phase 3 Neon PostgreSQL migration (`server/prisma/schema.prisma`):**
   - Add `TELEGRAM` to `IntegrationKind`.
   - Add `TelegramBinding` linked 1:1 to an owned `IntegrationConnection`, with owner-aware `(id, userId)` uniqueness and FKs. Store `telegramUserId`/`chatId` as validated canonical strings, `pairedAt` and `blockedAt`; enforce one active binding per owner and one active owner per chat/user identity with database constraints. Use `IntegrationConnection.status` and `.generation` as the canonical binding status/generation; re-pair/disconnect increments this generation. Derive effective privacy mode from `User.settings.telegramPrivacyMode`, avoiding a second writable preference.
   - Add `TelegramPairingAttempt` with hashed `codeHash`, expiry, consumed state, owner/session FKs and retention cleanup. Verify the issuing session remains valid at redemption; supersede prior unused codes when issuing a replacement. Pairing consumption and identity ownership claims commit atomically.
   - Extend `NotificationOutbox` with nullable owner-aware `bindingId`, `bindingGeneration`, nullable owned `reviewItemId`/`reviewVersion`, explicit priority and a worker `fenceToken`. Validate channel-specific required fields, add due/lease indexes, and add an inspectable `DEAD_LETTER` terminal state. Extend `BotAction` with an owned binding FK, `bindingGeneration` and a minimal persisted outcome receipt (code/result version), so retries can return the committed result.
   - Add bounded `TelegramUpdateReceipt` records keyed by bot identity/update ID, with owner when established, disposition and expiry (seven-day cleanup policy). Store no raw update payload, pairing code or conversation text. Command, pairing and callback retries must not repeat domain effects; durable reply/outbox intent is recorded before acknowledging processed updates.
   - Add `readAt DateTime?` (and index `(userId, channel, readAt, createdAt)`) on `NotificationOutbox` for bounded in-app history queries (`GET /api/v1/notifications`).
   - Verify `account.service.js` export (omitting internal tokens/hashes and private pairing codes) and `account.delete` cleanup/revocation ordering cover the new Telegram tables.
3. **Pure Guardian policy engine (`server/src/modules/notifications/guardian.policy.js`, `lifecycle/`):**
   - Codify configurable defaults from §11.2 cleanly in one pure policy module (respecting `User.settings` overrides from `PATCH /api/v1/me/preferences`):
     - Cold outreach: first follow-up after five calendar days, then six calendar days after a confirmed first follow-up (configurable within the master 5–7-day default range); max two unanswered confirmed follow-ups. Queuing, accepting or reading a reminder does not count as sending outreach. Stop on meaningful reply, terminal/archived application or contact opt-out.
     - Portal check-in after seven days; without a suitable contact this means inspect the portal. Post-interview follow-up starts three business days after **explicitly confirmed interview completion**, never merely after the scheduled appointment; a recruiter-supplied promised date takes precedence. Default business days exclude Saturday/Sunday; do not invent public holidays.
     - Reply required: prompt alert plus configurable 24-hour nudge while unanswered. Assessment/document/offer deadlines: initial plus 24-hour/2-hour warnings when still applicable. Interviews: initial confirmation plus 24-hour/1-hour warnings. Daily briefing: opt-in at 08:00 local. Stale application: derived after 21 days without meaningful activity, never auto-rejected.
   - Implement quiet hours scheduling (`22:00–08:00` user local timezone by default, shifting non-urgent alerts to next quiet-hours exit while honouring explicit opt-in override for confirmed urgent deadlines).
   - Ensure uncertain/ambiguous dates produce `CONFIRM_DETAILS` tasks and one appropriate urgent exception alert, never a fabricated appointment time. If deferral crosses the actual deadline, re-evaluate into an eligible deduplicated overdue summary instead of delivering an obsolete warning.
   - Extend the existing strict preferences schema/default resolver using `quietHoursStart`, `quietHoursEnd`, `allowUrgentDuringQuietHours` (false), `dailyBriefingEnabled` (false), `dailyBriefingTime` (08:00), `telegramPrivacyMode` (GENERIC), and bounded cadence settings: `followUpInitialDays` (5), `followUpRepeatDays` (6), `maxUnansweredFollowUps` (2, upper cap two), `portalCheckinDays` (7), `postInterviewBusinessDays` (3), `replyNudgeHours` (24). Validate timezone/HH:mm/ranges server-side and preserve defaults for existing users. Equal quiet-hour endpoints mean disabled quiet hours. Re-evaluate future work after timezone/preference changes.
   - Define the transport interface and safe acceptance/error result shape here; no new SDK is required when existing injectable fetch suffices.

### Deliverable & Exit Check *(2026-12-15)*
- [ ] Feasibility notes (Bot API behavior, cold-start timings, watchdog yes/defer decision) recorded in `docs/DEVLOG.md`. *(Replacement bot token verified and leftover webhook confirmed absent via live `check-telegram.mjs check`; hosted Render/Cloudflare cold-start timings and public HTTPS webhook remain deferred pending deployment.)*
- [x] Migration `phase3_notifications_telegram` applied cleanly to Neon; `account.export` and `account.delete` integration tests include Telegram bindings cleanly.
- [x] Pure unit tests verify quiet hours across DST/timezone boundaries, business-day follow-up calculations, overdue vs. expired deadline suppression, and stale application derivation.

---

## Subphase 3.2 — Durable Notification Outbox Dispatcher & In-App History APIs *(Completed — 2026-12-15)*

**Scope:** Execute pending `NotificationOutbox` rows safely on top of Phase 2's durable job runner and expose owner-scoped in-app alert history.

### Tasks
1. **Outbox dispatcher (`server/src/modules/notifications/notification.service.js`, `notification.dispatcher.js`):**
   - Atomically claim due `QUEUED` / retryable `FAILED` rows and recover expired `SENDING` leases using `SKIP LOCKED`; increment a fencing token on every claim, renew only unexpired owned leases, and condition completion/retry on the current fence, valid lease and binding/task/review generations. A crashed worker must not leave task mutation permanently blocked. Prioritize urgent deadlines/exceptions with bounded fair batches.
   - Immediately before external delivery, re-read the linked `ActionTask` (or `ReviewItem`) and `User` preferences:
     - If task `state !== 'OPEN'` or `task.generation !== outbox.generation`, mark outbox `CANCELLED` without sending.
     - If an urgent actual deadline (`dueAt`) has already passed and reminder was not an overdue summary, suppress stale pre-deadline alert and emit at most one deduped overdue summary if eligible.
     - Respect current quiet hours and re-read the owned Telegram binding/connection status and generation; unpaired/revoked destinations stay silent. A Gmail coverage gap does not suppress valid manual-task alerts: include an honest coverage warning instead. Review alerts also require a still-pending owned ReviewItem and matching version. Existing SENDING mutation guards must account for expired/reclaimed leases and uncertain delivery.
   - Use short transactions for claim and final eligibility/fence checks; release locks before provider HTTP. After I/O, commit only under the current lease/fence and binding generation. Persist Telegram acceptance only for HTTP success plus `ok: true` and a valid returned message identifier; `IN_APP` becomes ACCEPTED when eligible and available in history. Accepted is not proof of phone receipt or human reading.
   - External acceptance and local commit cannot be atomic. Record uncertain delivery distinctly (for example FAILED with `DELIVERY_UNCERTAIN`), define bounded conservative retries and surface possible duplicates. Never promise exactly-once delivery. Attempt exhaustion becomes DEAD_LETTER with a visible reason; do not keep claiming terminal failures.
   - Already-accepted alerts cannot reliably be unsent. Rescheduling/cancelling an already-notified event queues one versioned correction when relevant. Semantic keys include owner, logical task/request, generation, reminder kind and channel/recipient; same-event ingestion must not create duplicate intents, but IN_APP must not suppress TELEGRAM delivery.
   - Handle `429` (`parameters.retry_after`), transient `5xx`/network errors with bounded exponential backoff, and permanent failures (`403 blocked by user` / chat deactivated) by marking `TelegramBinding` / `IntegrationConnection` `REVOKED`/`ERROR`, cancelling pending Telegram outbox items for that binding, and opening an owner-visible `CoverageGap`.
2. **Scheduler & job integration (`server/src/jobs/`, `scheduler.service.js`):**
   - Reuse the scheduler orchestration while keeping notification policy/transport in notifications and Telegram feature services. Reserve an urgent notification slice before Gmail backfill/maintenance can exhaust the existing shared tick deadline; give routine work bounded fair service. Add validated MAX_NOTIFICATIONS_PER_TICK, channel rate/concurrency limits and separate sync/outbox backlog/heartbeat metrics.
   - Insert all eligible notification intents in the **same transaction** as their task/review changes, under semantic dedup constraints. Dispatch may be deferred; durable enqueueing is not best-effort. Existing deadline-confirmation, Done/Cancel, Review and undo paths must cancel/rebuild obsolete generations transactionally.
3. **In-app notifications & coverage endpoints (`modules/notifications/`, `modules/coverage/`):**
   - `GET /api/v1/notifications`: cursor-paginated owner-scoped notification feed (channel, state, type, task/review metadata, `readAt`; zero raw mail).
   - `POST /api/v1/notifications/:id/read`: owner + CSRF check marking an alert read atomically.
   - Extend `GET /api/v1/coverage` to include `TELEGRAM` source capability/health, oldest urgent outbox age, and degraded/unpaired reasons honestly.

### Deliverable & Exit Check *(Verified 2026-12-15 with Fake Telegram Transport)*
- [x] PostgreSQL tests prove stale `taskGeneration` prevents sending if a task was marked `DONE`, `CANCELLED`, or `INTERVIEW_RESCHEDULED` between queue creation and dispatch.
- [x] Tests verify `429 retry_after` backoff, permanent `403` bot-block auto-revocation + `CoverageGap` creation, quiet-hours deferral, and duplicate semantic `dedupKey` prevention.
- [x] `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`, and `GET /api/v1/coverage` enforce owner isolation, bounded cursors, and CSRF.

---

## Subphase 3.3 — Secure Telegram Client, Bot Pairing & Webhook Ingress *(Completed — 2026-12-15)*

**Scope:** Implement verified Telegram Bot API transport, cryptographic one-time pairing codes, disconnect revocation, and authenticated webhook handling.

### Tasks
1. **Telegram HTTP client & safe formatter (`server/src/modules/integrations/telegram/telegram.client.js`, `telegram.formatter.js`):**
   - Injectable `fetchImpl` wrapper for Bot API endpoints (`sendMessage`, `answerCallbackQuery`, `editMessageReplyMarkup`, `setWebhook`, `getMe`) with strict HTTP timeouts and structured error codes (`TELEGRAM_RATE_LIMITED`, `TELEGRAM_BOT_BLOCKED`, `TELEGRAM_UNAVAILABLE`).
   - Safe text escaping + privacy filter:
     - **Generic mode (default):** generic label + safe `APP_ORIGIN` deep link (`"HireOrbit — Action needed. Open dashboard for details."`), zero company/role disclosure.
     - **Minimal opted-in mode:** shows at most concise event label, company, role, and confirmed local deadline/timezone.
     - **Hard ban:** never send full JDs, resumes, interview meeting links, recruiter emails/phones, or session/CSRF tokens in any Telegram payload.
   - Redact bot tokens, identifiers, pairing codes and webhook headers; never log Bot API request URLs (which contain the token), raw updates or raw provider response bodies. Generic mode uses a neutral label plus authenticated app link; omit context-dependent inline mutation buttons when the user cannot identify the target safely. Minimal detail remains explicit opt-in.
   - Add an operator CLI such as `scripts/configure-telegram-webhook.mjs` that loads credentials from ignored environment/secrets, validates getMe, registers setWebhook with secret_token and allowed_updates for messages/callbacks, and checks getWebhookInfo without printing token-bearing URLs or raw responses. Keep webhook and polling modes mutually exclusive. This CLI is planned, not implemented yet.
2. **Pairing & disconnect APIs (`telegram.service.js`, `telegram.controller.js`, `telegram.validation.js`, `telegram.routes.js`):**
   - Mounted in `app.js` only when `env.TELEGRAM_ENABLED=true`.
   - `POST /api/v1/integrations/telegram/pair`: authenticated + CSRF protected; mints a short-lived (`10m`) single-use cryptographic pairing code bound to `(userId, sessionId)` (hashed in `TelegramPairingAttempt`, optionally generating a `https://t.me/<bot>?start=<code>` deep link).
   - `POST /api/v1/integrations/telegram/disconnect`: authenticated + CSRF protected; increments connection `generation`, marks binding `DISCONNECTED`, and cancels queued Telegram outbox notifications atomically.
   - `GET /api/v1/integrations/telegram/status`: returns paired status (`CONNECTED`/`DISCONNECTED`/`REVOKED`), `detailMode`, last accepted notification timestamp, and open gap info without leaking numeric chat tokens or hashes.
3. **Webhook security & binding (`POST /api/v1/webhooks/telegram`):**
   - Enforce constant-time verification of `X-Telegram-Bot-Api-Secret-Token` against `env.TELEGRAM_WEBHOOK_SECRET` before inspecting update payloads.
   - Require `message.chat.type === 'private'` (reject group/channel messages cleanly).
   - On `/start <code>`: atomically claim matching unused, unexpired `TelegramPairingAttempt` row and bind `(telegramUserId, chatId)` to the workspace `userId` via `TelegramBinding` (reject already-claimed/expired codes and reject cross-account steals if another active workspace holds that `chatId`).
   - Validate bounded message and callback update schemas separately: private chat, verified sender/chat identity, supported type and rate limits. Deduplicate update IDs durably with the domain operation or enqueued reply intent before HTTP 200; retryable persistence failures must not be falsely acknowledged. Unpaired/unsupported valid updates get a non-identifying response/ignore. Never resolve owner from a caller-supplied workspace ID.

### Deliverable & Exit Check
- [x] Integration tests verify cryptographic single-use pairing (`10m` expiry, replay rejection, cross-owner `chatId` conflict rejection, disconnect generation fencing).
- [x] Webhook rejects missing/invalid `X-Telegram-Bot-Api-Secret-Token` (`401/403`), ignores non-private group chats, and binds cleanly on `/start <code>`.
- [x] Formatter and logger tests prove generic privacy mode hides company/role details and zero meeting URLs, raw email content, or tokens appear in Telegram text or logs.

---

## Subphase 3.4 — Telegram Commands, Daily Briefing & Replay-Safe Quick Actions *(Completed — 2026-12-15)*

**Scope:** Enable low-friction mobile workflow via verified Telegram commands and atomic inline buttons without bypassing domain invariants.

### Tasks
1. **Command handlers (`server/src/modules/integrations/telegram/telegram.commands.js`):**
   - `/today`: concise summary of overdue/today confirmed deadlines & open urgent requests respecting user's local timezone and privacy setting.
   - `/followups`: unanswered outbound follow-ups & portal check-ins (explicitly stating *"no reply detected as of last successful sync"* rather than *"no reply"* whenever Gmail is stale/disconnected!).
   - `/interviews`: upcoming confirmed interview tasks with confirmed time & timezone.
   - `/review`: top 1–2 pending `ReviewItem` summaries (safe non-sensitive fields only + dashboard link for complex/terminal reviews).
   - `/status`: synced connection health (`Gmail`, `Telegram`, heartbeat freshness, and any open `CoverageGap` warnings).
   - `/sync`: triggers a bounded coalesced Gmail sync job (strictly rate-limited per user, ignored cleanly if Gmail is disconnected/disabled).
   - `/help`: concise command list & safety notice.
2. **Replay-safe inline actions (`BotAction` + `telegram.callbacks.js`):**
   - Generate cryptographically random opaque callback capabilities (do not rely on an ordinary database ID being secret), sized within Telegram callback_data limits. Bind each to owner, binding ID/generation, target, allowed action, expected version/generation and expiry (up to 48h; shorter if event validity ends earlier). Rate-limit invalid capabilities and retain only bounded outcome receipts.
   - Support safe actions only: `MARK_TASK_DONE`, `SNOZE_TASK` (e.g., `+2h` / `+1d`, returning explicit past-due warning if `remindAt > dueAt` while leaving factual deadline unchanged), `SKIP_TASK` / cancel, `MARK_SENT` (explicit user confirmation only; never auto-sends), and safe `CONFIRM_CAPTURE` / `IGNORE_CAPTURE` for simple non-terminal reviews.
   - Keep `OFFER_RECEIVED` acceptance, `REJECTED` confirmation, multi-record merges, and complex field edits strictly on the authenticated web UI (inline button links cleanly to `/review`).
   - Add transaction-aware domain entry points that accept an existing Prisma transaction; public service methods still open their own owner transaction. Never nest withOwnerTransaction calls. In one owner transaction, verify current binding identity/generation, action expiry/version and eligibility, claim the action, execute the domain operation, and persist its minimal outcome receipt plus any durable response intent. A failed domain write rolls back action consumption; a terminal stale outcome is recorded deliberately.
   - Commit first. Only then call answerCallbackQuery/editMessageReplyMarkup outside DB locks; retrying either HTTP operation must never repeat the domain action. Already-consumed capabilities return the persisted result. Acknowledge promptly without reporting success before the domain commit.
   - MARK_SENT records the explicitly confirmed outreach/follow-up through the capture/lifecycle boundary using a stable action-based causal key; it neither sends a message nor infers a send from reminder acceptance. Recheck opt-outs and terminal state. Simple capture confirmation requires one unambiguous non-terminal proposal; complex/ambiguous timing and sensitive edits go to authenticated Review.
3. **Daily briefing & overdue recovery:**
   - Schedule one logical briefing per opted-in owner/local date, with distinct channel/recipient delivery keys. Use IANA local dates: dispatch at most once through a repeated DST hour and shift a nonexistent configured time to the next valid instant. Quiet-hours deferral delivers only while the briefing is still useful that local day; do not dump previous days after an outage. Commands re-check privacy/preferences at execution. Telegram /capture remains Phase 5, as in the master roadmap.

### Deliverable & Exit Check
- [x] Callback tests prove `MARK_TASK_DONE`, `SNOZE_TASK`, `CONFIRM_CAPTURE`, and `IGNORE_CAPTURE` work atomically with `expectedGeneration`/`expectedVersion`, reject cross-user/expired/replayed tokens safely, and preserve actual `dueAt`/`dueDate` on snooze.
- [x] `/sync` enforces per-user cooldowns; `/followups` warns honestly when Gmail coverage is stale or disconnected; terminal actions stay blocked from bot shortcuts.
- [x] Daily briefing tests verify local-timezone dispatch once per local calendar day and skip cleanly when disabled or quiet hours block non-urgent alerts.

---

## Subphase 3.5 — Settings Preferences, Telegram Pairing & Notification UI *(Completed — 2026-12-15)*

**Scope:** Expose notification controls, Telegram pairing/disconnect, and in-app alert history inside the approved Architectural / Aspekta frontend.

### Tasks
1. **Preferences & Telegram integration UI (`client/src/features/coverage/TelegramIntegrationPanel.jsx`, `CoveragePage.jsx`, `SettingsPage.jsx`):**
   - Keep `api/` framework-independent and reuse `hooks/useResource.js`; place Telegram-specific fetching/pairing hooks with Coverage. Preserve the pearl/ink/Aspekta theme, current navigation and accessible shared components. No new animation library or separate notification route is required.
   - Verify preference changes against existing future intents: disabling/changing quiet hours, briefing time or timezone must reconcile pending work without replaying accepted briefings or overriding explicit manual snoozes. Close this backend/UI boundary as part of 3.5.
   - Update `SettingsPage.jsx` to edit and persist reminder & Guardian preferences via `PATCH /api/v1/me/preferences`: quiet hours (`quietHoursStart` / `quietHoursEnd`, `allowUrgentDuringQuietHours`), daily briefing toggle & local time, follow-up cadence defaults, and Telegram disclosure mode (`Generic minimal` default vs `Show company/role & confirmed time`).
   - Add `TelegramIntegrationPanel.jsx` in `CoveragePage.jsx` (gracefully handling `404` when `TELEGRAM_ENABLED=false` without fake error alerts):
     - Pair Telegram modal/inline flow displaying generated 10-minute one-time `/start <code>` command + copy button + `t.me` link, live pairing status badge, Disconnect button, blocked/revoked reconnect prompts, and last delivered alert freshness.
     - Poll status only during an active pairing flow; stop on success, expiry, dismissal or unmount. Keep codes in transient state, never local storage. Handle loading/empty/error/success states and duplicate submissions. Distinguish Telegram acceptance from phone receipt in labels.
2. **In-app notifications & Today health visibility (`TodayPage.jsx`, notification history drawer/section):**
   - Use one history drawer/section in the existing workspace with cursor pagination, channel/state labels, mark-read feedback and safe target links. Include correction and command-result receipts without exposing internal capabilities or bindings.
   - Display Telegram/notification delivery health or open delivery gaps subtly alongside coverage health on `TodayPage.jsx` (and warn honestly when remote alerts are disconnected/degraded, recommending native phone calendar reminders).
   - Surface recent `IN_APP` / `TELEGRAM` notification history (`GET /api/v1/notifications`) with one-click Mark read (`POST /api/v1/notifications/:id/read`) and deep links to the target application/review.
3. **Verification & Accessibility:**
   - Ensure full keyboard navigation, `Modal` focus containment for pairing instructions, `tabular-nums` alignment on notification timestamps, and pure Tailwind/CSS compatibility with `client/src/styles/`.
   - Use the existing Node test setup (no new test runner solely for this phase) (`client/test/`) for preference formatting, quiet-hours display, and notification API error handling.

### Deliverable & Exit Check
- [x] `Settings` persists quiet hours, briefing time, and privacy mode cleanly (`oxlint --deny-warnings`, Prettier, Vite build pass).
- [x] `Coverage` handles `TELEGRAM_ENABLED=false` cleanly, shows pairing/disconnect states accurately, and separates local pairing removal from failed remote delivery.
- [x] UI formatting, pagination deduplication, and component builds pass cleanly (`15/15` client tests); interactive desktop/390px browser walkthrough remains manual/local.

---

## Subphase 3.6 — Failure Drills, Hosted Closed-Browser Phone Verification & Phase 3 Gate *(Local Drills & Closeout Completed — 2026-12-15; Hosted Checks Deferred)*

**Scope:** Prove notification concurrency invariants, external failure recovery, and controlled real-phone delivery before Phase 4.

### Tasks
1. **Concurrency & failure-drill suite (`server/test/phase3-notifications.integration.test.js`, `phase3-telegram.integration.test.js`):**
   - Extend the new `phase3-audit.integration.test.js` cases; explicitly exercise same-owner web/bot mutations, context changes after keyboard preparation, repeated lease expiry and bound capability arguments. Verify confirmed interview completion and promised-date follow-up behavior through real domain entry points, not just pure policy tests.
   - **Reschedule / Done race while queued:** Task rescheduled (`INTERVIEW_RESCHEDULED`) or marked `DONE` while `QUEUED` outbox alert exists → old generation cancelled, new generation has one semantic notification intent; stale work is suppressed before send where possible and accepted obsolete alerts receive a correction.
   - **Mid-dispatch `SENDING` lock & retry:** Concurrent `/internal/jobs/tick` invocations claim disjoint outbox leases (`SKIP LOCKED`), handle `429 retry_after` & transient `500`, and verify duplicate Telegram webhook/callback redelivery leaves domain state unchanged.
   - **Missed schedule recovery:** Simulate missed tick intervals → overdue deadlines recover via one summary rather than firing stale obsolete pre-deadline reminders.
   - **Cross-source dedup:** Gmail confirmation + simulated extension capture converging on one application produce one semantic urgent/action intent per task generation, reminder kind and channel/recipient; separately exercise the documented external acceptance/commit duplicate window.
   - **Feature isolation:** Full test pass with `TELEGRAM_ENABLED=false` confirming Phases 1 & 2 work completely unblocked.
2. **Controlled real-device verification (when hosted URL + test bot configured):**
   - Deployment is deferred by the owner. Finish local/mock-provider drills first; do not create Render services, tunnels or hosted triggers without a new explicit request. Keep all live gates unchecked while deployment is deferred. Local implementation completion and external release verification must be reported separately.
   - Deploy/run protected tick + Telegram bot webhook in test environment, pair your consenting Telegram chat, close browser completely, trigger synthetic interview/assessment + due follow-up tasks, confirm receipt on phone, and test inline `Done` & `Snooze`.
   - Record observed end-to-end delivery latency, cold-start behavior, and any remaining limitations honestly in `docs/DEVLOG.md`.
3. **Phase 3 final checks & documentation closeout:**
   - Run `node scripts/static-checks.mjs`, `node scripts/parser-report.mjs`, `REQUIRE_DB_TESTS=1 npm test` (server), `npm run format:check && npm run lint && npm test && npm run build` (client), `npx prisma validate`, `npx prisma migrate status`.
   - Update [DEVLOG.md](../DEVLOG.md), [FOLDER_STRUCTURE.md](../FOLDER_STRUCTURE.md), root [README.md](../../README.md), and mark only verified checkboxes complete in this plan.

### Deliverable & Exit Check
- [x] Expired SENDING recovery, lease renewal, stale worker completion, binding disconnect/re-pair during HTTP, acceptance-before-commit crash, attempt exhaustion and accepted-alert corrections pass deterministic PostgreSQL/mock-provider drills.
- [x] Callback rollback/retry, persisted action outcomes, duplicate update IDs, issuing-session expiry and cross-owner binding constraints pass; provider acknowledgments/edits happen outside transactions.
- [x] PostgreSQL + mock-Telegram tests pass for stale-generation suppression, `429` backoff, `403` permanent-block revocation, quiet hours, replay-safe `BotAction`, privacy-mode filtering, and `TELEGRAM_ENABLED=false` independence.
- [ ] Controlled end-to-end phone test receives real reminders via Telegram with Chrome completely closed, and inline `Done` / `Snooze` update durable PostgreSQL state *(or stays explicitly unchecked until hosted test bot + public webhook run is executed).*
- [ ] Observed delivery latencies, cold-start measurements, and fallback guidance (native phone calendar alerts if remote cron/bot is degraded) are recorded in `docs/DEVLOG.md`.
- [x] All static security checks, Prisma validation, backend suite, and client lint/test/build pass with zero skipped database tests.

Provider references for implementation verification: [Telegram bot creation](https://core.telegram.org/bots/tutorial#obtain-your-bot-token), [Bot API requests](https://core.telegram.org/bots/api#making-requests), [setWebhook](https://core.telegram.org/bots/api#setwebhook). Re-check limits during the feasibility spike; documentation review does not establish deployed delivery.

## Audit follow-up � five reliability fixes

- Scoped interview promises by owner, application, source conversation/origin and current interview creation boundary. Select the latest relevant promise, ignoring cancelled requests. Both promise entry points schedule the following calendar day at 09:00 in the task timezone.
- Dispatch existing due alerts before briefing preparation, bound preparation by the tick deadline, and dispatch newly prepared briefings with remaining capacity. Every fifth claim prefers routine work when available within a dispatcher instance.
- Restore same-day CANCELLED/DAILY_BRIEFING_DISABLED rows on re-enable, preserving ACCEPTED rows.
- Discard obsolete Load more responses after filter changes or refresh.
- Persist acceptedAt separately from read/update time. Historical rows retain null.
- Desktop 1440x900 and mobile 390x844 walkthrough used an isolated synthetic account. Checked Settings, Coverage, empty/populated notification history, pagination/filter switching, mark-read and Escape dismissal. Mobile dialog width was 341px with no page overflow. Real Telegram pairing remained disabled during this walkthrough.
- Hosted gates remain unchecked.
