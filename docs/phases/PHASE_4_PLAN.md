# HireOrbit — Phase 4 Implementation Plan

Canonical specification [master plan](../plan/HIREORBIT_MASTER_PLAN_V4_2.md), sections 5, 13, 14, 16 and Phase 4 of section 17.
Previous phase [Phase 3](PHASE_3_PLAN.md). Supporting references [folder structure](../FOLDER_STRUCTURE.md) and [DEVLOG](../DEVLOG.md).

**Status — Phase 4 (4.1–4.6) is complete for the approved local assisted-capture scope. The remaining restart, uncertain-response replay, ambiguous Review and revoked-credential checks passed in an isolated Chromium profile using the actual extension worker/action popup and local backend. Existing Edge tabs/profile were not touched. Hosted/provider gates from earlier phases remain deferred; nothing is deployed or published.**

The six subphases retain the approved pearl/ink theme and bundled Aspekta. The owner selected **assisted capture**: open the popup, verify or enter details, explicitly confirm Saved/Applied. Real portal extraction and automatic confirmation are outside this delivery. The owner approved the optional P1 job-description snapshot in 4.5, delivered through explicit paste without expanding real-site reading permissions.

## Outcome and boundaries

Reduce desktop application logging effort through a privately installed Manifest V3 extension. The primary flow is open a permitted job page, open HireOrbit, check editable details, choose Saved or Applied, and receive an accurate capture status.

- Reuse the existing capture, matching, Review, lifecycle, task, notification and ownership contracts. Inspect current code before extending it.
- Saved opportunity maps to LISTING_SAVED. Explicit submission confirmation maps to APPLICATION_CONFIRMED. Viewing a listing, clicking Apply or reaching an ATS page does not establish submission.
- User confirmation in the popup is sufficient when identity is unambiguous. Ambiguous identity follows the existing Review flow.
- Automatic capture requires a separately enabled, permitted host and tested submission evidence bound to job identity. Unsupported automatic observation stays disabled.
- Keep local development and unpacked installation independent of deployment. Hosted release gates from earlier phases remain open until separately verified.
- Preserve readable feature-based code and function comments required by AGENTS.md. Define proposed files only when their responsibility is needed.
- Review current browser documentation and selected platform terms during implementation. Record verified behavior, limits and sources in DEVLOG.

## 4.1 — Installation pairing, credentials and capture contracts

### Implementation

1. Inspect existing Prisma models, manual capture boundaries, internal ingestion, rate limits, source receipts, export/delete and Coverage. Identify which installation and pairing records must be added.
2. Define code issuance and redemption contracts before building the UI. The master names POST /extension/pair, GET /integrations/extension and DELETE /integrations/extension/:id. Document the additional authenticated code-issuance operation if needed in the existing API table.
3. Issue short-lived, single-use pairing codes from authenticated Settings with CSRF protection. Bind codes to the owner and issuing session. Store only hashes and validate session validity at redemption.
4. Redeem atomically into a credential per installation. Return the plaintext installation token only at issuance. Store its hash, expiry, revocation and narrow capture/status scopes server-side.
5. Implement POST /extension/capture with boundary validation, token authentication and rate limits. Resolve owner, installation and trusted source on the server. Keep the existing manual endpoint's restrictions intact.
6. Specify the durable acknowledgement, including capture identity, duplicate disposition, Review disposition and resolved application link where available. Reuse the same capture UUID after ambiguous network outcomes.
7. Limit API permissions to the configured HireOrbit origin. Validate extension messages and senders. Restrict token storage access to trusted extension contexts. Keep credentials out of page JavaScript and content-script payloads.
8. Cover installation revocation, account deletion, token expiry and installation inspection in Settings. Authentication is required regardless of CORS configuration.

### Exit checks

- [x] Pairing code expiry, concurrent redemption, superseded codes and revoked sessions behave correctly.
- [x] Installation tokens cannot access another owner or unrelated account operations.
- [x] Malformed, forged and oversized captures are rejected without leaking payloads or credentials.
- [x] Capture effects and durable acknowledgement preserve existing transaction/idempotency guarantees.
- [x] Export/delete and installation revocation cover the new records and pending work.

## 4.2 — Generic reader and capture popup

### Implementation

1. Build the minimum MV3 package with storage, activeTab and scripting. Add alarms only for implemented queue scheduling. Request optional site access separately for automatic adapters.
2. Implement user-activated reading on permitted pages. Prefer authorized JobPosting structured data and trustworthy canonical URLs, then bounded visible identity fields. Never execute page-provided scripts or fetch arbitrary job URLs on the backend.
3. Extract company, role and URL, with optional location and salary text. Keep missing or conflicting fields editable. Multiple job records on one page require an explicit selection or manual correction.
4. Separate page reading from event construction. Bind extraction results to the tab/page that initiated them. Navigation or switching tabs must not silently combine identities.
5. Build the popup's disconnected, reading, editable-ready, missing-fields and acknowledged states using the design contract below.
6. Capture fixture opportunities through the real local backend and open the resulting application or Review item.

### Exit checks

Automated backend/reader/worker checks cover the items below. The real unpacked Edge installation and fixture-to-backend walkthrough (implementation step 6) also passed on 2026-12-20; see the latest DEVLOG entry.

- [x] Saved and Applied create the intended distinct lifecycle events.
- [x] Restricted browser URLs, unavailable tabs, missing structured data and SPA navigation have useful fallbacks.
- [x] URL handling preserves job IDs and rejects credentials/dangerous schemes.
- [x] Unknown or restricted hosts receive no unauthorized script injection.
- [x] Explicit confirmation needs no duplicate dashboard approval when matching is unambiguous.

## 4.3 — Persistent queue, receipts and recovery

### Implementation

1. Persist a minimal structured capture and stable UUID before first upload. Keep critical state in chrome.storage.local or IndexedDB so worker shutdown cannot erase it.
2. Serialize queue mutation and upload claims so popup, retry and alarm events cannot overwrite each other's writes or send conflicting edits.
3. Distinguish pending, synced, needs review and failed. A local queue write may be described as saved on this browser. Server success requires a durable acknowledgement.
4. Implement bounded retry/backoff and startup reconciliation. Recreate required alarms and resume pending work after restart. Stop retries that require reconnection or input correction.
5. Define queue count/size/retention limits and explicit overflow behavior. Preserve a visible failure when retention or capacity prevents accepting new work.
6. Preserve account/installation ownership on queued items. Re-pairing to a different account must never upload the previous owner's pending captures automatically. Define discard/export/reconnect behavior before clearing credentials.
7. Provide an expandable queue with recognizable company/role, disposition and appropriate retry/reconnect action. Preserve the UUID for transport retries. Editing a rejected capture requires defined revision/identity semantics.

### Delivered behavior and limits

- Versioned local queue persists before upload; claim fencing and serialized mutations protect concurrent popup/alarm operations. Network I/O does not hold the mutation lock. Legacy one-item pending storage migrates idempotently.
- At most 100 entries and 1 MiB serialized queue. Capacity/storage failures reject new work visibly without erasing existing entries. Pending payloads expire after seven days; acknowledged receipts after 24 hours. Cleanup runs on worker/UI/alarm wake, not while the browser is fully closed. Expiry notices warn that server status may be uncertain.
- Claims expire after 60 seconds. Up to eight automatic attempts use exponential jittered backoff (starting around one minute), respect Retry-After and share rate-limit cooldown. Startup/installation/alarm wakes rebuild recovery scheduling. Browser suspension may delay alarms.
- Stable UUID and immutable fields survive transport retries. A matching COMMITTED/NEEDS_REVIEW receipt is required for server success. Unknown network outcomes remain local pending work.
- Authentication failure pauses the installation. Re-pairing requires resolving or explicitly discarding pending work; old work cannot move into another account. JSON export excludes credentials. Rejected/conflicting payload correction requires checking HireOrbit, exporting/discarding, then a new explicit capture; no uncertain payload is silently edited.
- Expandable queue shows company/role, status, retry, receipt links and confirmed removal. Polling refreshes presentation without overwriting form inputs or writing unchanged storage. Rapid identical unresolved captures within 60 seconds coalesce; Saved and Applied remain distinct.

### Exit checks

- [x] Automated worker-module recreation and persisted-queue recovery pass with mocked Chrome APIs.
- [x] Server acceptance/client-response loss preserves the original UUID and resolves one receipt in deterministic tests; backend idempotency integration checks pass separately.
- [x] Concurrent enqueue/claims, stale responses, storage errors, retry limits, capacity and retention tests pass.
- [x] Revoked credentials, installation binding, reconnect and explicit discard prevent silent account transfer.
- [x] Native 0.2.0 multi-item outage, popup close/reopen, extension reload/worker recreation and automatic alarm recovery passed.
- [x] Full isolated browser process exit/relaunch preserves two queued captures; actual browser alarms recover both without duplicates.

## 4.4 — Capability registry and assisted portal capture

### Delivered scope (owner decision)

1. One canonical `server/src/config/platform-capabilities.json` records exact hosts, policy source/review date/status, mode, delivered mode, adapter version and synthetic fixture references. The build includes its data in the extension; the server exposes the same portal inventory to authenticated Coverage.
2. Indeed, Instahyre, Naukri, Wellfound, LinkedIn, Cutshort and Internshala use **manual entry plus the safe current browser URL**. No real portal receives DOM injection, observers or automatic submission detection. Unknown sites use the same fallback.
3. Policy review records restrictions where verified and UNVERIFIED where first-party terms/access authorization could not be established. This is no claim of complete legal review or automatic portal coverage. Only the owned `http://localhost:4174` fixture permits user-initiated JSON-LD reading.
4. Registry/build guards fail closed: changing registry modes cannot silently turn on real-site reading or automatic observation. There are no optional portal host permissions to request or observer/debounce scaffolds to maintain in this assisted scope.
5. Synthetic listing, Apply-click, success, failure and layout-change states across all seven hosts verify that none creates submission evidence. Only explicit Saved/Applied commands construct capture events.
6. Coverage shows portal capture modes and policy status independently from installation expiry/revocation. A paired browser does not establish healthy continuous observation. Server source attribution uses exact registered URL hosts; Indeed uses existing OTHER rather than an unplanned schema change.

### Exit checks

- [x] Listing views, Apply clicks and failed submissions never become automatic Applied events.
- [x] Explicit capture retries preserve one identity; rapid repeated pending actions coalesce.
- [x] Missing/ambiguous page identity falls back to editable manual fields; no invented success.
- [x] Assisted capture is explicitly recorded as the delivered mode for all seven portals.
- [x] Registry changes cannot silently enable observation or reading on unknown/real hosts.
- [x] Native 0.2.0 manual-entry popup and desktop/mobile Coverage walkthrough passed after reload.

Automatic adapter extraction/confirmation, optional portal permissions and live site observer validation are **deferred by the assisted-capture scope decision**, not marked as implemented.

## 4.5 — Single saved job description (included)

**Implemented and verified.** The owner approved inclusion. Delivery uses user-pasted text in the workspace/popup; highlighted-text, real-site JSON-LD and adapter description extraction remain disabled under the assisted scope.

### Implemented contract

1. Add one owner-aware ApplicationSnapshot per application with plain text capped at 25,000 characters, source, capture time, content hash and revision.
2. Accept explicit user-pasted text only. Source is server-assigned USER_PASTE and the source URL comes from the owned application. No automatic extraction, raw-mail input path, page fetching or new host permission is added.
3. Keep JD text out of general capture envelopes, audit content, durable jobs and persistent extension queues. Optional capture-request JD fields go directly to the dedicated snapshot path only when identity resolves safely.
4. Preserve core capture success independently of snapshot upload. On offline capture or unresolved identity, show that the description was not saved and offer explicit saving later.
5. Identical content is a no-op. Changed content requires replace=true plus expectedRevision. Popup Clear draft affects only its unsaved textarea; no persisted snapshot delete is implied. The extension can fill an empty snapshot or confirm identical content; it cannot replace changed existing text. Use the workspace to review and explicitly replace it.
6. Implement GET/PUT /applications/:id/snapshot and application-detail display, provenance and export/delete integration. Render plain text under CSP.

### Exit checks

- [x] Save/read independent of the original posting, identical saves and explicit replacement pass.
- [x] Concurrent/stale replacements, oversized text and cross-owner access are rejected.
- [x] Script-like text stays inert. Snapshot regression tests confirm generic records, receipts, audit and jobs exclude JD text; worker tests confirm queue/storage/export exclusion.
- [x] Account export/delete includes snapshots. This feature adds no Gmail text persistence path.

## Popup design contract

Use the existing Architectural / Aspekta direction, local licensed font, semantic pearl/ink tokens, restrained sage feedback and clear error states. Target roughly 380–400px width, subject to real extension constraints verified during implementation. Keep headers/actions consistent and longer content scrollable.

Use the main mockup as visual direction. The companion image's account selector and custom pin/close controls were unrequested additions and are excluded from the planned UI. Implement actual local Aspekta typography rather than relying on the generated image's approximate font rendering.

| State | Required content and behavior |
| --- | --- |
| Connect browser | Pairing-code input, Connect, Open Settings, progress and errors |
| Reading page | Form-shaped skeletons, concise status and disabled capture actions |
| Ready | Editable company/role/URL, expandable optional fields, distinct Saved/Applied actions |
| Missing details | Inline field errors, preserved inputs and actionable validation |
| Syncing | State that the capture is saved locally and awaiting acknowledgement |
| Opportunity saved | Saved outcome, company/role and Open application |
| Application recorded | Applied outcome, company/role and Open application |
| Already recorded | Existing receipt/application outcome with no accidental resubmission |
| Saved for review | Explain ambiguity and link to the actual Review flow |
| Offline queue | Local-only acknowledgement, pending count and expandable queue |
| Upload failed | Retained capture, useful cause and retry/edit/reconnect as appropriate |
| Connection expired/revoked | Reconnect flow with explicit pending-capture handling |
| Pairing error | Expired/invalid code feedback and a way to obtain a new code |
| Page unavailable | Manual entry fallback and accurate page-access status |
| JD preview/replacement | Optional P1 plain-text preview, provenance and explicit replacement |

Expose Open Today when connected. Avoid automatic mode switches and success labels before durable acknowledgement. Keyboard focus, accessible labels, visible focus states and reduced motion apply throughout. UI copy should describe capture outcomes and next actions without implementation details.

## 4.6 — Real extension verification and documentation

1. Load the actual unpacked extension in a test browser profile. Pair it with an isolated synthetic HireOrbit account and inspect popup states at the real popup dimensions.
2. Exercise pair, Saved/Applied, duplicate capture, ambiguous Review, offline queue, worker/browser restart, reconnect and revoke through normal entry points.
3. Verify concurrent extension/Gmail evidence matching and multi-role false-link prevention with deterministic fixtures. Run live cross-source checks only for enabled/authorized integrations.
4. Verify tokens, queue data and optional snapshots are removed or invalidated as specified during revocation/account deletion. Test stale installation uploads after deletion.
5. Verify source coverage is accurate when the extension is stopped, unsupported or disconnected. Previously known server tasks retain their existing behavior.
6. Run applicable backend PostgreSQL tests, extension fixtures/build checks, client tests/lint/format/build, static checks, parser regressions, Prisma validation/migration checks and diff review.
7. Document unpacked installation, updates, browser/source limitations, queue limits, permissions, real verified adapter coverage and versioned archive creation.
8. Update DEVLOG and this plan after every subphase. Review README and update setup/status/commands as applicable. Update the folder reference when paths are introduced. Mark only observed exit checks complete.

### Final exit checks

- [x] Explicit assisted Saved/Applied capture reaches durable records through the native popup.
- [x] Queue/restart/uncertain-response and false-submission checks pass with accurate UI outcomes; real action-popup replay returns Already recorded for the original UUID.
- [x] Automated installation auth, owner isolation, revocation, export/delete and cross-source matching pass; native runtime gates remain separate.
- [x] Native pairing, editable/validation, Saved/Applied/JD, offline queue, receipt links and export were verified with synthetic data. Isolated action-popup Review routing/resolution and revocation/discard also passed.
- [x] Optional snapshot is implemented and verified with paste-only scope.
- [x] Installation/update instructions, generated local archive and documentation match the implementation.
- [x] External/native release gates are reported with their actual verification status.

## Proposed responsibilities

- extension/manifest.json defines permissions and entry points.
- extension/background/ owns authenticated transport, persistent queue and message routing.
- extension/capture/ owns bounded extraction and validated capture construction.
- extension/adapters/ owns exact-host capability checks and assisted fallback; no real portal reader is enabled.
- extension/popup/ owns presentation and user actions.
- extension/shared/ holds concrete shared contracts/helpers when needed.
- server/src/modules/integrations/extension/ owns installation pairing, credentials and capture boundary adapters with the existing routes/controller/service/validation separation.
- Existing Settings/Coverage and application-detail features receive the necessary controls. Keep application matching and lifecycle behavior in their current modules.

## Decisions before implementation

- [x] Owner chose assisted capture for seven portals; no first automatic adapter is enabled.
- [x] Owner approved the single P1 snapshot; user paste is implemented.
- [x] Finalize popup action wording and optional-field expansion against the mockups.
- [x] Specify pairing issuance/redemption, installation status and queue ownership/retention contracts in 4.1.

## Initial contract — 4.1 and 4.2 (queue superseded by 4.3 above)

- Authenticated `POST /integrations/extension/pairing` requires CSRF and returns a ten-minute, one-time code. Issuing a new code supersedes earlier unused owner codes. Redemption also checks the issuing session.
- `POST /extension/pair` returns a 90-day opaque installation token once. Only its hash is persisted server-side. The bearer credential permits `POST /extension/capture` and `GET /extension/status`; it cannot authenticate workspace routes.
- Session-authenticated `GET /integrations/extension` and CSRF-protected `DELETE /integrations/extension/:id` inspect/revoke only owned installations. Owner deletion cascades installations/pairings; exports include installation metadata without secrets. Expired/consumed codes are purged by existing retention.
- Captures accept only UUID, kind, timestamp, company, role, HTTP(S) URL and optional location/salary. Owner, source, evidence and installation are assigned by the server. Explicit confirmation bypasses redundant Review only when matching is unambiguous. Existing manual/provider boundaries remain intact.
- A durable acknowledgement returns the same capture UUID, capture event, application or Review disposition. Retries use that UUID. The worker persists one in-flight capture before upload, blocks new captures/re-pairing while unresolved, and clears it only after a matching receipt or explicit discard. This is **not** the multi-item queue, automatic retry/backoff or restart verification promised in 4.3.
- Credentials stay in trusted-context-only extension storage, never popup/page messages. Popup sender validation, fixed-origin cookie-free transport, no redirects, CSP and API rate limits apply.
- The native-JavaScript MV3 build adds no runtime packages. It copies semantic tokens and local licensed Aspekta into `extension/dist`. Page reading is user-activated and currently allowlisted only for the synthetic `http://localhost:4174` fixture. Unknown sites receive manual entry plus the browser-provided safe URL, without script injection. No real portal or automatic submission observer is enabled.
- Reader bounds JSON-LD parsing and rejects conflicting postings into manual correction; it preserves the current job URL rather than trusting arbitrary canonical links. Optional fields remain editable. Navigation/tab-change checks prevent combining identities. No job-description snapshot is implemented.
- Popup states include Connect, reading geometry, editable capture, validation, Saved, Applied, duplicate/Review receipts, retained upload and explicit disconnect/discard controls. Revocation invalidates upload authorization; the server cannot erase offline browser storage remotely. Local disconnect removes the browser credential; server revocation remains an explicit Settings action.

Verification details and actual remaining gates are recorded in [DEVLOG](../DEVLOG.md). Local build/install/fixture instructions are in [README](../../README.md#browser-extension-extension-local-unpacked-020).

### Native Edge verification — 2026-12-20

With explicit owner approval, loaded `extension/dist` through Edge’s Load unpacked control. Used an isolated synthetic account and real local API, without a transport mock. Settings issued the code; native popup paired and extracted the synthetic fixture. Saved created one application; reopening the popup and choosing I submitted updated the same application to Applied. Both Open application links resolved to the same record, whose history showed Listing saved and Application confirmed with Extension / User confirmed evidence. Database inspection confirmed exactly one Applied application and two captures.

Settings showed the installation and successfully revoked it. The next native-popup upload was rejected with reconnect guidance and retained the pending capture. Closing/reopening the popup preserved it. Disconnect without explicit discard was blocked; explicit discard/disconnect returned the popup to Connect. Removed the synthetic owner and its records, leaving the extension installed and locally disconnected. Restored Developer mode to its previous off setting and closed test tabs. Full browser restart, worker-termination, automatic retry and live portal checks remain later-phase gates. Nothing was deployed or committed.


## Earlier native verification checklist — 0.2.0 (closed below)

Previous 0.1.0 pairing/Saved→Applied/revocation results remain historical evidence, not validation of the new queue. Reload attempts in Edge were interrupted by computer-use physical-Escape stop signals; no successful 0.2.0 manifest reload was observed. This historical checklist is superseded by the completed isolated-browser verification record below:

1. Reload `extension/dist` in Edge; confirm version 0.2.0 and the alarms permission. Keep Developer mode on for the unpacked build (turning it off disabled this build during testing).
2. Pair a synthetic account, verify pearl/Aspekta layout, keyboard/focus/scroll behavior and Coverage's seven manual portal entries. Check manual fields and safe URL fallback without injecting scripts on real portals.
3. Stop only the local test backend, explicitly queue two distinct synthetic opportunities, close/reopen the popup and verify both remain. Check per-item retry, export download, confirmed removal and immutable correction guidance.
4. Terminate/restart the native service worker and restart the browser; restore the backend and verify alarm recovery, durable receipt links and no duplicate application/event. Do not close unrelated unsaved user tabs to force this check.
5. Exercise 429, revoked credentials and an accepted-but-lost response in the real runtime; verify queue text never claims server success or automatic retry after a terminal failure.

This earlier checklist was completed by the 4.5/4.6 deliveries and isolated-browser closure below. No deployment is authorized.


## 4.5 / 4.6 verification record — 2026-12-21

- Full backend: `REQUIRE_DB_TESTS=1 node --test --test-concurrency=2` — **126 passed, zero failures/skips**. Snapshot integration covers owner/CSRF/schema limits, same-content no-op, simultaneous/stale replacements, unchanged application version, dedicated-only text reads, extension capture independence during injected snapshot failure, immutable existing descriptions, export and cascading deletion.
- Extension: **17 passed**, including ephemeral JD transmission, NOT_SAVED on outage, no JD in persistent storage/export and native-package integrity. Client: **15 passed**; lint, format and builds pass. Root static checks and 30 sanitized parser holdout fixtures pass. Prisma generation/validation pass; all **8 migrations** are applied to the configured development database.
- Real Edge workspace UI: synthetic owner signed in, Quick capture created a Saved application, Job description empty/editor/save/read states passed. Literal script-like text remained inert. Explicit replacement checkbox was required. A controlled local backend outage produced an error with the edited draft preserved; retry after restart saved the replacement. Desktop and iPhone SE **375 × 667 emulated viewport** layouts were inspected. Coverage rendered all seven manual portal entries; no native-device claim is made.
- Built and inspected ignored `extension/releases/hireorbit-capture-0.2.0.zip`. It contains only unpacked runtime/font/theme/registry files, not credentials, test accounts or source test fixtures. README documents rebuilding/reloading and local archive creation.
- The owner confirmed local installation/testing. The initial empty Edge inventory was transient while loading; the refreshed inventory showed existing 0.2.0, which was reloaded successfully. No duplicate installation was needed. Native pairing, manual entry, optional JD save and Saved→Applied passed; database inspection confirmed one Applied native application with two captures and one snapshot.
- Native queue drill: stopped the local backend, queued two different opportunities (one with optional JD), observed two local pending captures and honest unsaved-JD guidance, closed the popup and reloaded the extension. Both pending entries survived. Restoring the backend produced automatic recovery with zero pending and one Saved application per opportunity. The offline description was absent server-side. Downloaded/exported four queue entries; verified no credential or JD text. A loopback-only fault harness exercised a real 429 response; further fault details are in DEVLOG.
- The remaining restart, Review and revocation/lost-response checks were subsequently completed in the isolated-browser closure below. The earlier partial result remains historical context. Unrelated user tabs were preserved.
- Phase 4 implementation, automated checks, workspace UI, packaging, documentation and remaining local runtime gates are complete. Hosted Google/Telegram/cron validation remains separately deferred. Nothing deployed, committed or pushed.


## Isolated browser closure — 2026-12-21

`tests/e2e/phase4-browser.mjs` passed all five acceptance groups against the real local backend and actual unpacked MV3 action popup in headless Chromium 161 (Playwright 1.66.1). A fresh persistent profile was created under ignored test logs; no existing Edge/Chrome profile was opened, copied, changed or closed.

- **Pairing:** normal Settings pairing and action-popup Connect completed. Opening the popup as an ordinary browser tab was correctly rejected by the trusted-sender guard; the runner attaches to the actual browser-action popup instead. Production sender validation was unchanged.
- **Full restart:** with the proxy/backend connection stopped, two opportunities were queued. The browser process fully exited (PID no longer existed); a different process reopened the same test profile. Normal browser alarms recovered both captures to zero pending. Database counts showed exactly two applications and two captures. Retry timestamps were not edited or accelerated.
- **Lost response:** a loopback-only proxy dropped one real committed acknowledgement. The browser replayed the same UUID and the popup displayed Already recorded. Exactly one capture row and one application event existed. Chromium automatically replayed the failed HTTP exchange in this run; the runner also supports explicit popup Retry when the pending state is exposed.
- **Review:** two plausible existing applications remained unchanged until explicit resolution. The popup showed Saved for review, Open Review reached the actual workspace, and Create separate application created a third application while both original stages/versions remained unchanged.
- **Revocation:** Settings Revoke invalidated the installation. The next popup capture showed reconnect guidance and remained local; database capture count did not increase. Disconnect without discard was rejected; explicit discard/disconnect returned the popup to Connect.
- **Cleanup:** the runner closed its browser/servers, removed its exact synthetic owner and fresh profile, and wrote a credential-free outcome report under ignored `server/logs/phase4-browser-run/report.json`. Temporary runtime/browser binaries remain only as ignored test tooling. README contains repeatable commands. All four remaining local checks are now closed; no hosted release claim is made.
