# HireOrbit Phase 0 Spikes

Throwaway experiments for Phase 0 (time-boxed to 3–4 focused days; optional watchdog ≤ 2 hours). Keep experimental code out of `server/` and `client/` until decisions are locked in [docs/DEVLOG.md](../docs/DEVLOG.md).

## Subfolders
- `gmail-scope/` — Exploratory headers-vs-body check (`D15`). **Provisional (2026-12-13):** 250-message scan suggests `gmail.readonly` body access is useful; counts remain unvalidated pending manual labelled examples in Phase 2.
- `telegram/` — Private bot pairing and synthetic notification delivery check.
- `scheduler/` — External cron trigger test (Cloudflare Workers / GitHub Actions / cron-job.org) and Render cold-start measurements.
- `extension/` — Minimal unpacked MV3 quick-capture + `chrome.storage.local` retry prototype.

## Rules
- **Never commit real emails, OAuth tokens, or personal details.** Put raw private test samples in gitignored `private/` folders (`tests/fixtures/private/` or `spikes/**/private/`).
- Record final decisions and measurements in [docs/DEVLOG.md](../docs/DEVLOG.md).
