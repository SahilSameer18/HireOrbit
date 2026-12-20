# HireOrbit — Phase 4 Implementation Plan

Canonical specification [master plan](../plan/HIREORBIT_MASTER_PLAN_V4_2.md), sections 5, 13, 14, 16 and Phase 4 of section 17.
Previous phase [Phase 3](PHASE_3_PLAN.md). Supporting references [folder structure](../FOLDER_STRUCTURE.md) and [DEVLOG](../DEVLOG.md).

**Status — 4.1 and 4.2 implemented and verified locally, including actual unpacked Edge pairing, fixture extraction, Saved→Applied capture and revocation. 4.3–4.6 remain unstarted; their broader queue/restart/portal/release gates remain open.**

The six subphases below capture the discussed implementation sequence. The popup uses the approved pearl/ink theme and bundled Aspekta font. The first portal is undecided. The job-description snapshot remains optional P1 and requires a scope decision before 4.5 implementation.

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

### Exit checks

- [ ] Popup close, worker termination, browser restart and connection loss preserve pending captures.
- [ ] Server acceptance followed by a client timeout resolves to the original receipt on retry.
- [ ] Rapid clicks, concurrent wake-ups, partial failures and queue limits do not lose or duplicate captures.
- [ ] Expired/revoked credentials and changed accounts cannot silently redirect queued data.

## 4.4 — Capability registry and first portal adapter

### Implementation

1. Select one portal based on actual usage and review its permitted behavior. Record the decision and evidence before enabling an adapter.
2. Maintain the canonical platform-capabilities.json under server/src/config/ and copy it into the extension through its build. Record host, mode, policy URL, review date, adapter version and fixture references.
3. Implement the master adapter interface for URL matching, opportunity extraction and confirmation evidence. Support DISABLED, USER_INITIATED and AUTO_CONFIRMED modes.
4. Build sanitized listing/success/failure/layout-change fixtures. Bind success to known job identity. Debounce repeated DOM signals and bound observers across navigation.
5. Request optional host permission when the user enables that adapter. Reflect denied/revoked permissions and browser availability in source health.
6. Wire capability and installation health into Coverage without inferring missed-event counts from silence.

### Exit checks

- [ ] Listing views, Apply clicks and failed submissions never become automatic applied events.
- [ ] Repeated confirmation signals produce one semantic capture.
- [ ] Missing identity or ambiguous success produces an appropriate exception or assisted flow.
- [ ] One real permitted site is validated, or assisted capture is explicitly recorded as the delivered mode.
- [ ] Registry changes cannot silently enable automatic observation on unknown hosts.

## 4.5 — Optional single saved job description

**Scope decision pending.** The master marks this feature P1. If deferred, record that decision and proceed with core verification in 4.6.

### Implementation if included

1. Add one owner-aware ApplicationSnapshot per application with plain text capped at 25,000 characters, source, capture time, content hash and revision.
2. Extract only after user activation and consent. Priority is highlighted permitted text, permitted JobPosting structured data, then the allowed adapter's description extractor. Metadata alone supplies identity only.
3. Keep JD text out of general capture envelopes, audit content, durable jobs and persistent extension queues. Optional capture-request JD fields go directly to the dedicated snapshot path only when identity resolves safely.
4. Preserve core capture success independently of snapshot upload. On offline capture or unresolved identity, show that the description was not saved and offer explicit saving later.
5. Identical content is a no-op. Changed content requires explicit replacement and owner/revision checks. Define how the popup Clear control affects an unsaved draft versus a persisted snapshot before implementation.
6. Implement GET/PUT /applications/:id/snapshot and application-detail display, provenance and export/delete integration. Render plain text under CSP.

### Exit checks

- [ ] Save/read after source removal, identical saves and explicit replacement work.
- [ ] Concurrent/stale replacements, oversized text and cross-owner access are rejected.
- [ ] Script-like text stays inert. List responses/logs/general queues contain no JD text.
- [ ] Export/delete includes the snapshot, and raw Gmail content never enters this feature.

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

- [ ] One allowed-site or explicitly confirmed assisted capture reaches a durable record with minimal typing.
- [ ] Queue/restart/timeout and false-submission scenarios pass with accurate UI outcomes.
- [ ] Installation auth, owner isolation, revocation, export/delete and cross-source matching pass.
- [ ] Popup state walkthrough and workspace integration are verified with synthetic data.
- [ ] Optional snapshot is verified or explicitly deferred.
- [ ] Installation/update instructions and documentation match the implementation.
- [ ] External release gates are reported with their actual verification status.

## Proposed responsibilities

- extension/manifest.json defines permissions and entry points.
- extension/background/ owns authenticated transport, persistent queue and message routing.
- extension/capture/ owns bounded extraction and validated capture construction.
- extension/adapters/ owns permitted host-specific extraction/confirmation.
- extension/popup/ owns presentation and user actions.
- extension/shared/ holds concrete shared contracts/helpers when needed.
- server/src/modules/integrations/extension/ owns installation pairing, credentials and capture boundary adapters with the existing routes/controller/service/validation separation.
- Existing Settings/Coverage and application-detail features receive the necessary controls. Keep application matching and lifecycle behavior in their current modules.

## Decisions before implementation

- [ ] Select the first portal after the usage and permission review.
- [ ] Confirm whether the P1 snapshot is included in this phase.
- [x] Finalize popup action wording and optional-field expansion against the mockups.
- [x] Specify pairing issuance/redemption, installation status and queue ownership/retention contracts in 4.1.

## Delivered contract — 4.1 and 4.2

- Authenticated `POST /integrations/extension/pairing` requires CSRF and returns a ten-minute, one-time code. Issuing a new code supersedes earlier unused owner codes. Redemption also checks the issuing session.
- `POST /extension/pair` returns a 90-day opaque installation token once. Only its hash is persisted server-side. The bearer credential permits `POST /extension/capture` and `GET /extension/status`; it cannot authenticate workspace routes.
- Session-authenticated `GET /integrations/extension` and CSRF-protected `DELETE /integrations/extension/:id` inspect/revoke only owned installations. Owner deletion cascades installations/pairings; exports include installation metadata without secrets. Expired/consumed codes are purged by existing retention.
- Captures accept only UUID, kind, timestamp, company, role, HTTP(S) URL and optional location/salary. Owner, source, evidence and installation are assigned by the server. Explicit confirmation bypasses redundant Review only when matching is unambiguous. Existing manual/provider boundaries remain intact.
- A durable acknowledgement returns the same capture UUID, capture event, application or Review disposition. Retries use that UUID. The worker persists one in-flight capture before upload, blocks new captures/re-pairing while unresolved, and clears it only after a matching receipt or explicit discard. This is **not** the multi-item queue, automatic retry/backoff or restart verification promised in 4.3.
- Credentials stay in trusted-context-only extension storage, never popup/page messages. Popup sender validation, fixed-origin cookie-free transport, no redirects, CSP and API rate limits apply.
- The native-JavaScript MV3 build adds no runtime packages. It copies semantic tokens and local licensed Aspekta into `extension/dist`. Page reading is user-activated and currently allowlisted only for the synthetic `http://localhost:4174` fixture. Unknown sites receive manual entry plus the browser-provided safe URL, without script injection. No real portal or automatic submission observer is enabled.
- Reader bounds JSON-LD parsing and rejects conflicting postings into manual correction; it preserves the current job URL rather than trusting arbitrary canonical links. Optional fields remain editable. Navigation/tab-change checks prevent combining identities. No job-description snapshot is implemented.
- Popup states include Connect, reading geometry, editable capture, validation, Saved, Applied, duplicate/Review receipts, retained upload and explicit disconnect/discard controls. Revocation invalidates upload authorization; the server cannot erase offline browser storage remotely. Local disconnect removes the browser credential; server revocation remains an explicit Settings action.

Verification details and actual remaining gates are recorded in [DEVLOG](../DEVLOG.md). Local build/install/fixture instructions are in [README](../../README.md#browser-extension-local-phase-41--42).

### Native Edge verification — 2026-12-20

With explicit owner approval, loaded `extension/dist` through Edge’s Load unpacked control. Used an isolated synthetic account and real local API, without a transport mock. Settings issued the code; native popup paired and extracted the synthetic fixture. Saved created one application; reopening the popup and choosing I submitted updated the same application to Applied. Both Open application links resolved to the same record, whose history showed Listing saved and Application confirmed with Extension / User confirmed evidence. Database inspection confirmed exactly one Applied application and two captures.

Settings showed the installation and successfully revoked it. The next native-popup upload was rejected with reconnect guidance and retained the pending capture. Closing/reopening the popup preserved it. Disconnect without explicit discard was blocked; explicit discard/disconnect returned the popup to Connect. Removed the synthetic owner and its records, leaving the extension installed and locally disconnected. Restored Developer mode to its previous off setting and closed test tabs. Full browser restart, worker-termination, automatic retry and live portal checks remain later-phase gates. Nothing was deployed or committed.
