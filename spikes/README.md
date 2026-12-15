# HireOrbit Phase 0 Spikes

Throwaway experiments for Phase 0 (time-boxed to 3–4 focused days; optional watchdog ≤ 2 hours). Keep experimental code out of `server/` and `client/` until decisions are locked in [docs/DEVLOG.md](../docs/DEVLOG.md).

## Subfolders
- `gmail-scope/` — Exploratory headers-vs-body check (`D15`). **Provisional (2026-12-13):** 250-message scan suggests `gmail.readonly` body access is useful; counts remain unvalidated pending manual labelled examples in Phase 2.
- `telegram/` — Standalone bot identity check, consent-based private-chat message/button experiment, and local webhook secret-header probe. No production pairing or database effects.
- `scheduler/` — Empty placeholder; deployed cron and cold-start measurements remain unverified. Reuse the implemented signed trigger in `../scheduler/` rather than building another scheduler.
- `extension/` — Empty placeholder; MV3 quick-capture and local retry experiments remain planned for Phase 4.

## Phase 3 kickoff review — 2026-12-15

- Gmail and Telegram contain experiment code; scheduler and extension spike folders contain only `.gitkeep`. Creating a Telegram bot alone does not establish pairing, delivery, or callback feasibility.
- Local regression command: `node --test spikes/gmail-scope/check-gmail.test.mjs server/test/scheduler-trigger.test.js` — 8/8 passed. Scheduler tests use injected HTTP mocks; they do not measure hosted delivery or cold starts.
- Live read-only check passed: bot identity verified, no webhook configured, zero pending updates at check time. The token previously shared in chat still needs replacement; no token is stored in spike code or output.
- Live private-chat exercise passed per the user's terminal output: one-time Start redeemed, synthetic message accepted, and matching inline-button callback verified. This proves the standalone polling interaction, not hosted scheduling, durable task actions, or production pairing.
- Local webhook tests verify correct/missing/incorrect secrets and malformed/oversized payloads. This is a bounded security probe, not durable webhook processing, pairing, or production replay protection. Live HTTPS webhook verification still requires a public endpoint.
- Next hosting experiment: measure the existing signed trigger against an actual deployed backend, including cold-start latency and five-minute cadence suitability. Keep phone/off-browser gates open until measured. Optional watchdog remains deferred; no investigation time was spent during this review.

## Telegram commands (repository root)

Settings load from ignored `server/.env`, with shell environment overrides. `TELEGRAM_ENABLED=false` may remain unchanged; these commands run independently of the application.

```powershell
node --test spikes/telegram/check-telegram.test.mjs
node spikes/telegram/check-telegram.mjs check
node spikes/telegram/check-telegram.mjs exercise
node spikes/telegram/check-telegram.mjs serve
```

- `check`: read-only `getMe`/`getWebhookInfo`; prints no token, webhook URL, or chat ID.
- `exercise`: refuses an existing webhook, prints a one-time private-chat Start link, waits up to three minutes, sends one synthetic message after consent, and verifies its button. Uses in-memory expiring capabilities and duplicate suppression; restarting loses that state. Uses polling and may acknowledge pending test-bot updates; use only a dedicated test bot with no other consumer. Send requests are never automatically retried after ambiguous failure. Open the link, press Start, then tap Confirm test.
- `serve`: listens only on `127.0.0.1:8788/telegram-spike`, checking `X-Telegram-Bot-Api-Secret-Token` against `TELEGRAM_WEBHOOK_SECRET`. It acknowledges valid update envelopes but performs no business actions or durable storage. No tunnel, webhook registration, or deployment is created. This local probe alone does not verify Telegram-to-HTTPS delivery.

Provider reference: [Telegram Bot API](https://core.telegram.org/bots/api).

## Rules
- **Never commit real emails, OAuth tokens, or personal details.** Put raw private test samples in gitignored `private/` folders (`tests/fixtures/private/` or `spikes/**/private/`).
- Record final decisions and measurements in [docs/DEVLOG.md](../docs/DEVLOG.md).
