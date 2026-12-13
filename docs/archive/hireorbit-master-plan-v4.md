# HireOrbit — Personal Job Search Autopilot

**Product & engineering master plan | Version 4.0 (merged)**  
**Owner:** Sahil Sameer Siddique  
**Updated:** 9 December 2026  
**Status:** Proposed implementation; nothing in this plan is claimed to have been built.  
**Audience:** Sahil and a small invite-only circle of friends. No public launch planned.  
**Budget:** ₹0 additional service expenditure; no automatic paid upgrades.  
**Primary platform:** Desktop Chrome/Chromium + responsive web app + Telegram phone notifications.

> **You apply. HireOrbit tracks. You act when something needs attention.**

This document **merges two earlier plans into one canonical specification**: *HireOrbit Master Plan v3.0* (the automation-first, notification-first design, used here as the base) and *Job Application Tracker: Product and Engineering Plan v3.0* (market and portal research, saved job descriptions, API and screen detail, and its decision log). It replaces both and is the canonical roadmap, not a third backlog to complete alongside them. All proposed thresholds, estimates and schedules are hypotheses to be measured, not commitments. Facts are labelled **(confirmed)** when checked against a named source in December 2026, **(reported)** when they come from third-party pages or your own notes and were not independently checked, and **(verify)** when you must check them before relying on them. Section 19.3 lists exactly what was taken from each source and which conflicts were resolved.

## Contents

1. [Product goal and scope](#1-product-goal-and-scope)
2. [Requirements and priorities](#2-requirements-and-priorities)
3. [Architecture and technology decisions](#3-architecture-and-technology-decisions)
4. [Capture sources and coverage](#4-capture-sources-and-coverage)
5. [Chrome extension](#5-chrome-extension)
6. [Gmail integration](#6-gmail-integration)
7. [Mobile and additional capture](#7-mobile-and-additional-capture)
8. [Unified event pipeline and parsing](#8-unified-event-pipeline-and-parsing)
9. [Data model and transactional integrity](#9-data-model-and-transactional-integrity)
10. [Matching, review and lifecycle](#10-matching-review-and-lifecycle)
11. [Opportunity Guardian and automation](#11-opportunity-guardian-and-automation)
12. [Notifications and scheduling](#12-notifications-and-scheduling)
13. [API and UI specification](#13-api-and-ui-specification)
14. [Security, privacy and AI](#14-security-privacy-and-ai)
15. [Zero-cost deployment and operations](#15-zero-cost-deployment-and-operations)
16. [Testing and acceptance criteria](#16-testing-and-acceptance-criteria)
17. [Canonical implementation roadmap](#17-canonical-implementation-roadmap)
18. [Pilot, metrics and professional write-up](#18-pilot-metrics-and-professional-write-up)
19. [Risks, open questions and merge log](#19-risks-open-questions-and-merge-log)
20. [Decision log](#20-decision-log)
21. [Appendices](#21-appendices)
22. [Glossary](#22-glossary)
23. [References](#23-references)

---

# 1. Product goal and scope

## 1.1 Problem

An active Indian job seeker may apply through LinkedIn, Naukri, Wellfound, Internshala, Cutshort, Instahyre, company career sites, email, referrals, WhatsApp and recruiter conversations. The same opportunity can involve multiple contacts and platforms. A spreadsheet depends on the candidate remembering to maintain it, so records drift, deadlines are missed and follow-ups are forgotten. The product must reduce tracking effort, not give the candidate another inbox to manage.

**Why volume makes this hard.** Published figures are blog-level and rough, so treat them as direction, not fact. One 2026 summary puts the typical cold-application interview rate at about 2 to 3 percent (30 to 50 applications per interview) and roughly 3 to 5 interviews per offer, which is on the order of 90 to 250 applications per offer through cold channels (my arithmetic). Another new-graduate guide says interview rates on cold online applications are often well under 5 percent. At that volume, remembering every application, contact and deadline without a system is not realistic.

## 1.2 North star

A candidate spends a week applying normally without having to maintain application rows manually. HireOrbit captures supported activity, identifies meaningful recruitment events, keeps a coherent timeline and sends actionable phone notifications. When a source is unavailable or cannot be observed legitimately, HireOrbit makes the limitation visible and offers a one-click or few-tap fallback.

**Automatic tracking is the goal. Complete cross-platform automation is not a promise.** There is no legitimate universal API for every personal job portal, chat app or phone call. An application may be invisible if it has no confirmation email, permitted browser signal or user-shared evidence. Never imply that an empty dashboard proves there are no outstanding opportunities.

## 1.3 Product boundaries

| In scope | Out of scope |
|---|---|
| Automatic capture on supported sources | Auto-apply bots, form autofill, bulk recruiter messaging |
| Assisted capture where access is unavailable | Unauthorized scraping, private APIs, cookies or passwords |
| Recruiter response, assessment, interview and offer tracking | Job discovery engine, resume builder or ATS scorer |
| Deadline and follow-up notifications | Automatic sending, accepting offers or submitting assessments |
| Cross-channel activity, duplicate warnings and analytics | Public SaaS, monetization, marketing, SEO, public extension listing |
| Invite-only accounts and private backups | Native mobile apps, enterprise teams, microservices |
| Rules-first automation; optional AI experiments | RAG/agents merely for portfolio keywords |

Keep HireOrbit separate from InForge, VaultDrive and PrepStack. Reuse tested engineering patterns from those projects, not their databases, tokens or personal information. A future explicit, consented handoff of job requirements and interview dates to PrepStack is optional and outside the MVP.

## 1.4 Product pillars

| Module | Responsibility |
|---|---|
| HireOrbit Capture | Extension, quick capture, PWA and imports |
| HireOrbit Sync | Authorized Gmail integration, later other supported providers |
| HireOrbit Intelligence | Normalization, classification, matching, event timeline, exceptions |
| HireOrbit Guardian | Action tasks, deadline monitoring, follow-up policies and reminders |
| HireOrbit Notify | Telegram delivery, in-app history, optional calendar and web push |

These are modules in one application, not five services.

## 1.5 Existing tools (researched December 2026)

| Tool | What it does | Gaps and limits | How sure |
|---|---|---|---|
| **Huntr** | Kanban board, contacts, Chrome job clipper with job-description parsing | Free plan capped at 100 tracked jobs, Pro about $40 a month. No native Gmail sync was reported | Cap and price **(confirmed)** from Huntr's pricing and help pages. "No Gmail sync" **(reported)** |
| **Teal** | Table-style tracker, resume keyword matching, Chrome clipper | Status updates are manual, paid tier about $29 per 30 days | **(reported)** |
| **Simplify** | Autofill, auto-apply credits, application tracker | **Has a Gmail integration** that suggests status updates you can approve. Paid plan about $40 a month. Complaints about credit limits, autofill errors and low-intent application spam | Gmail integration **(confirmed)** from Simplify's help pages. The rest **(reported)** |
| **Careerflow.ai** | LinkedIn optimiser plus tracker | Free tier is capped (reported 10 jobs on free boards), no native Naukri support | **(reported)** |
| **Eztrackr, Notion** | One-click Kanban clipping; a fully manual database | No deep email sync; Notion has no automation | **(reported)** |
| **ApplyRadar** (India) | Chrome extension for Naukri, LinkedIn and Internshala with Kanban, reminders and an ATS checker | No Gmail reply or status sync, no cross-source duplicate matching | **(reported)** |
| **JobScrape** (India) | Scrapes Naukri, Instahyre, LinkedIn and Indeed search results into CSV or dashboards | Built around search scraping, not a personal follow-up tracker | **(reported)** |
| **NextRaise** (India) | Extension tracker, AI resume and ATS tools, credit-based HR email finder (about $12 to $25 a month) | Heavy on AI and resume features | **(reported)** |
| **Small Gmail-based trackers** (for example ApplyTrack, JobSnap) | Read Gmail to update a tracker | Not evaluated | Seen in search results only, so "Gmail sync" is **not unique** |

Re-check prices and features before printing any of them in a README, and add the date you checked.

## 1.6 How Indian portals behave (reported; verify with your own inbox in Phase 0)

| Portal or channel | Confirmation email on apply? | Status updates | What it means for HireOrbit |
|---|---|---|---|
| **Naukri** | Usually yes, at high volume | In-app status rarely changes unless you are shortlisted | Gmail capture works; status rarely changes |
| **Internshala** | Yes, immediately | Updates in-app (viewed, shortlisted, rejected) | Email plus extension |
| **Wellfound** | Yes | Viewed and archived shown in-app; founders often reply by email | Gmail captures replies |
| **Instahyre** | **Reportedly no.** It emails only when a company unlocks your profile or messages you | In-app | Gmail misses these applications, so the extension is needed |
| **Cutshort** | Partial alerts on interest or replies | Chat-first; early interaction often stays in-app | Extension or manual entry |
| **LinkedIn** | Easy Apply: yes. External "Apply" redirects: no | Mixed | Extension for external applies; platform rules apply (section 5) |
| **Cold email and referrals** | No portal at all | Replies arrive by email | Captured from the Gmail Sent folder and the outreach flow |

**Why multi-source capture is mandatory.** Gmail alone misses Instahyre, Cutshort and external LinkedIn applies. An extension alone misses recruiter replies and company ATS emails. Extension plus Gmail plus the review queue plus duplicate matching covers both. If Phase 0 shows a portal behaves differently from this table, change the table, not the reality.

## 1.7 Positioning (honest version)

A lightweight, privacy-first personal job tracker for multi-channel searches in India: one-click capture with a saved job-description snapshot, rule-first Gmail reply detection, an exception-only review queue with undo, cross-source duplicate matching, an Opportunity Guardian for deadlines and phone alerts, and daily follow-up discipline. It is free, with no autofill and no resume scoring. Do **not** claim to be the only tool with Gmail sync (Simplify has it) or the only one with a clipper and job-description parsing (Huntr has it). The defensible edge is India-portal coverage, cross-source matching, the Guardian with phone alerts, and the privacy design.

## 1.8 Users

- **Primary:** Sahil, an active fresher running a multi-channel search and checking Gmail many times a day. Technical enough to load an unpacked extension and reconnect Gmail weekly if it takes seconds.
- **Secondary:** a few invited friends in the same situation, with less patience for setup. For them Gmail must be optional and the app must be useful before anything is connected.
- **Public users:** not planned. If a public launch is ever considered, see Appendix A. A public version would have to work without restricted Gmail permissions.

## 1.9 Hypothesis to test in the pilot

> If every automatic capture needs at most one tap to confirm (and trusted rule types need none), a job seeker keeps a *complete* record with much less effort, follows up on time, and learns which channel works. This is testable: measure coverage, logging effort, follow-ups acted on, and channel results (section 18).


# 2. Requirements and priorities

P0 = required for the useful private MVP. P1 = after core works. P2 = optional. Security applies from the first phase.

| ID | Requirement | Priority |
|---|---|---|
| R01 | Invite-only sign-in; separate user records and revocable sessions | P0 |
| R02 | Application record with multiple contacts, channels, touchpoints and evidence | P0 |
| R03 | Confirmed application capture on supported sources without retyping | P0 |
| R04 | Extension quick-save and confirmed-submission adapters where permitted | P0 |
| R05 | Gmail inbound and sent-mail capture, optional connection | P0 |
| R06 | Unified, idempotent ingest; conservative cross-source matching | P0 |
| R07 | Automatically attach high-certainty non-destructive events; review exceptions only | P0 |
| R08 | Follow-ups, replies owed, interviews, assessments, documents, offer deadlines | P0 |
| R09 | Phone alerts via Telegram when website and browser are closed, subject to infrastructure availability | P0 |
| R10 | Durable scheduler, retry, cancellation, overdue catch-up and integration health | P0 |
| R11 | One-tap / few-tap manual fallback for missing information | P0 |
| R12 | No automatic recruiter communication; confirm sending separately | P0 |
| R13 | Delete/export, disconnect, revocation, minimal retention | P0 |
| R14 | Responsive Today page, timeline and review queue | P0 |
| R15 | Mobile PWA share target on supported devices; paste fallback | P1 (simple paste P0) |
| R16 | Calendar export, channel analytics, templates | P1 |
| R17 | Optional authorized Calendar integration and web push | P2 |
| R18 | CSV imports; optional inbound forwarding if actually free | P1/P2 |
| R19 | Optional local OCR or local classifier; no AI dependency | P2 |
| R20 | Saved plain-text job-description snapshot for jobs captured by the extension (user-initiated, size-capped, never raw HTML) | P1 |
| R21 | Platform capability registry: sites are disabled for automatic observation by default until their rules are reviewed | P0 |
| R22 | Table-first applications list with filters and search; Kanban deferred beyond version 1 | P1 |

## User experience requirements

- Capture an ordinary supported application automatically, or confirm suggested fields in one action. Aim for under 10 seconds for assisted capture, measure from actual user action rather than API response time.
- Capture confirmations even if the application already exists. Do not create a second opportunity just because it arrived from another channel.
- Notify about important events before all fields have been resolved: an ambiguous interview belongs in urgent review, not a hidden queue.
- Notifications provide context, a next action, a deep link and a way to snooze or dismiss. Do not require the user to open the dashboard every day to learn what is due.
- Treat disconnected/stale integrations as incomplete coverage. Provide visible last-success times, pending counts, last scheduler run and recoverable errors.
- The user controls reminders, hours, source permissions, contact preferences and deletion.

# 3. Architecture and technology decisions

## 3.1 Logical architecture

```mermaid
flowchart TD
    Ext[Chrome extension] --> Ingest[Unified capture API]
    Gmail[Gmail API and Pub/Sub] --> Sync[Mailbox sync adapter]
    Sync --> Ingest
    Mobile[PWA / quick paste] --> Ingest
    Bot[Telegram commands] --> Ingest
    Import[CSV / manual fallback] --> Ingest
    Ingest --> Normalize[Normalize and validate]
    Normalize --> Match[Classify and match]
    Match --> Policy{Evidence and safety policy}
    Policy -->|Clear| Tx[Transactional event application]
    Policy -->|Uncertain| Review[Exception review]
    Review --> Tx
    Tx --> DB[(PostgreSQL)]
    Tx --> Tasks[Task planner and notification outbox]
    Scheduler[External scheduled trigger] --> Drain[Bounded job drain]
    Drain --> DB
    Drain --> Sync
    Drain --> Notify[Notification dispatcher]
    Tasks --> DB
    Notify --> TG[Telegram phone alerts]
    Notify --> App[In-app notification history]
    DB --> UI[React Today and timeline]
```

## 3.2 Stack

| Layer | Proposed choice | Rationale |
|---|---|---|
| UI | React + Vite + Tailwind CSS, React Router | Reuse existing UI conventions |
| API | Node.js + Express, Zod | Familiar modular service architecture |
| Database | PostgreSQL + Prisma, Neon free tier if quota fits | Relational constraints, transactions, durable tasks |
| Sessions | Opaque random tokens, hashed in DB, HttpOnly cookies | Revocable sessions; no bearer secrets in page JS |
| Extension | Chrome Manifest V3, service worker, popup, optional side panel | Scoped browser capture |
| Scheduling | Candidates to test in Phase 0: a Cloudflare Workers Cron Trigger, GitHub Actions on a cron schedule, or cron-job.org. Pick by measurement | Calls a protected due-work endpoint; independent of open tabs. Scheduled GitHub Actions runs can be delayed and may be paused on inactive public repositories **(verify)** |
| Durable work | PostgreSQL jobs and notification outbox initially | No mandatory Redis or continuously running worker |
| Queue upgrade | BullMQ + Redis only if needed and compatible with hosting | Reuse InForge experience after measurement. Upstash's free tier allows 500K commands a month **(confirmed from Upstash's docs, December 2026)**, about 11 to 12 a minute on average (my arithmetic), and BullMQ workers poll even when idle, so measure before adopting |
| Mail | Gmail API, authenticated Pub/Sub push, incremental history | Efficient authorized mailbox synchronization |
| Notifications | Telegram Bot API; in-app history; optional ICS/Web Push | Phone-first with no routine per-message charge |
| Parsing | Data-driven rules, local date parsing, typed schemas | Predictable, free, testable |
| Tests | Vitest or node:test, Supertest, real PostgreSQL, Playwright | Pure logic + real concurrency + browser coverage |
| CI | GitHub Actions within account allowances | Lint, tests, builds, migration checks |

Prefer a **same-origin deployment**: Express serves the Vite production build and `/api` under one origin. This avoids depending on third-party cookies between Vercel and Render. Separate Vercel hosting is optional only after testing authentication and free-tier constraints. Use `localhost` for development and a Vite proxy. No paid custom domain is needed for the proposed baseline.

## 3.3 Repository structure

```text
hireorbit/
  client/src/
    api/  components/  context/  hooks/  pages/  routes/
    features/{today,applications,review,integrations,settings}/
    pwa/
  server/
    prisma/{schema.prisma,migrations/}
    src/
      app.js  config/  middleware/  shared/
      modules/
        auth/  applications/  contacts/  capture/  review/
        matching/  lifecycle/  tasks/  notifications/  analytics/
        integrations/{gmail,extension,telegram,calendar}/
      jobs/  security/  observability/
  extension/
    manifest.json  background/  adapters/  capture/  popup/  shared/
  scheduler/
    src/worker.js  wrangler.toml
  packages/contracts/         # shared schemas, enums, event types if useful
  tests/{unit,integration,e2e,fixtures,chaos}/
  scripts/{parser-report,smoke,backup,restore}/
  docs/{PLAN.md,DEVLOG.md,PRIVACY.md,OPERATIONS.md,TESTING.md}
  .github/workflows/ci.yml
```

Use JavaScript initially if that allows fast reuse; TypeScript for shared contracts or new modules is optional. Avoid migrating unrelated code just to change languages.

# 4. Capture sources and coverage

| Source | Primary mechanism | Coverage expectation | If unavailable |
|---|---|---|---|
| Supported career portal | Permitted browser confirmation adapter | Automatic on validated pages while browser is active | One-click confirmed save |
| LinkedIn | Authorized confirmation email, user-entered/shareable job details | Partial; no unauthorized DOM scraping or automated activity | Quick paste outside site |
| Naukri, Wellfound, Internshala | Confirmation emails (reported to be sent); platform-specific capture only after policy check | Partial; test actual site behaviour | Quick capture |
| Instahyre, Cutshort | **Reportedly no apply confirmation email** (section 1.6). Extension quick-save after policy check, or assisted entry | Partial to manual; verify in your own inbox in Phase 0 | Quick capture |
| Cold email | Gmail Sent + reply synchronization | Automatic for recognized outreach; ambiguous cases reviewed | Template + confirmed send or paste |
| WhatsApp personal messages | User-selected text sharing/paste | Assisted, not continuous monitoring | Quick notes |
| LinkedIn DMs / other chats | User-selected permitted information | Assisted | Paste |
| Referrals and calls | Shared message or quick capture | Partial/manual | Record action in seconds |
| Google Calendar | Optional explicit import of interview event; ICS export | Confirmed events only; not evidence that an application was submitted | User-confirmed date |
| Existing tracker | CSV import with preview | Batch assisted | Manual correction |

Maintain a `platform-capabilities.json` registry with host, policy link, reviewed date, capture mode (`DISABLED`, `USER_INITIATED`, `AUTO_CONFIRMED`), adapter version and fixture tests. Default unknown sites to **disabled for automatic page observation**. A technical ability to read a DOM does not constitute permission. Verify actual platform terms before adding support; personal use is not an exemption. LinkedIn explicitly restricts unauthorized extensions that scrape, modify or automate its site [S7]. No background browsing, private API calls, session-cookie access, CAPTCHA bypass or form submission.

# 5. Chrome extension

## 5.1 Two distinct capture modes

**User-initiated capture (first implementation).** On a permitted page, the candidate opens the popup or shortcut, sees detected company, title, URL and evidence type, then chooses `Save opportunity` or `I submitted this application`. A click on Apply, opening an ATS page or viewing a listing must never be interpreted as a successful submission. The confirmation in the extension is sufficient; don't force a second web-dashboard review unless matching is ambiguous.

**Automatic confirmed-submission capture (after validation).** Opt in separately for each permitted host. A content script observes the relevant supported confirmation state (not all browsing). Capture only known successful-submission evidence: a tested success route/banner/structured confirmation, bound to known job identity. Use DOM changes for permitted SPA pages, debounce and bound observation. Do not inspect form fields, resumes, passwords or entire pages. Missing job identity or ambiguous success creates a review proposal, not a fake applied record. Start with one permitted site the user actually uses; expand only when policy and fixtures support it.

## 5.2 Permissions and lifecycle

- Manifest V3: `storage`, `activeTab`, `scripting`; `alarms` and `notifications` only if used; API host permission limited to the HireOrbit API. Request optional site host permissions only for explicitly enabled automatic adapters. `activeTab` is temporary and user-triggered; it cannot implement persistent passive monitoring [S8].
- Prefer a separate token per installation, random high entropy, hashed server-side, scoped to capture/status operations, expiring and revocable. Pair using a single-use code from signed-in settings. Keep token in extension service-worker-accessible storage; restrict content script access and never expose it to page JS. Validate sender/origin, message types and data lengths. CORS is not authentication.
- Use persistent `chrome.storage.local` or IndexedDB for a minimal offline queue. Do not store page HTML or private message bodies. MV3 workers can stop when idle [S9]; recreate required alarms on startup and persist all critical state.
- On capture, generate a stable UUID for that capture before first send. Retry the same UUID until server acknowledges durable receipt. A network timeout after a successful insert must not create a second event. Distinguish `pending`, `synced`, `needs review`, `failed`. Bound queue size and retention; show failures rather than dropping silently.
- No automatic capture when Chrome is closed, the source is not supported, or an adapter cannot identify a confirmation. Telegram/server tasks remain independent.

## 5.3 Adapter contract

```ts
interface CaptureAdapter {
  id: string;
  version: string;
  matches(url: URL): boolean;
  extractOpportunity(document: Document): MinimalOpportunity | null;
  extractDescription?(document: Document): string | null;   // optional: plain-text job description (section 5.5)
  detectConfirmation(document: Document): ConfirmationEvidence | null;
}
```

Read only necessary visible/structured fields on allowed pages. Use site-specific job IDs and canonical URLs when trustworthy. A generic reader may use page title, canonical URL and authorized `JobPosting` JSON-LD after explicit activation. Never execute page-provided scripts or fetch job URLs on the backend. Validate URLs (http/https, no credentials or dangerous schemes), preserve job-identifying query parameters; remove only known tracking parameters.

## 5.4 User interface and acceptance

Popup: current page details, Saved/Applied choice, possible duplicate warning, last sync, offline count, permitted adapter status and a link to Today. Optional side panel shows existing records. Do not inject overlays on sites unless expressly permitted. Provide private unpacked-install instructions (`chrome://extensions`, developer mode, Load unpacked) and versioned release archive. No Chrome Web Store fee or public listing.

Acceptance: fixture-confirmed submissions capture exactly once; listing views and failed submits create no APPLIED event; retries after browser restart preserve capture; revoked token fails; unsupported hosts do not get scripts injected; one real permitted site works, or fall back honestly to assisted capture.

## 5.5 Saved job-description snapshot

**Why.** Portals take postings down once hiring closes, so weeks later, when an interview arrives, the description is gone. A plain-text copy saved at capture time keeps it. This is a useful feature, not a unique selling point (Huntr's clipper already parses job descriptions, section 1.5).

**What is stored.** On the application, an optional snapshot: `jdText` (plain text or Markdown, at most 25,000 characters), `jdSource` (`EXTENSION_SELECTION`, `JSON_LD`, `EXTENSION_DOM` or `MANUAL`) and `jdCapturedAt`, plus optional `location` and `salaryText` on the application itself. It lives in its own table so list queries stay light.

**Extraction priority** (one function, covered by table-driven tests):
1. Text the user highlighted on the page, if not empty.
2. Structured `JobPosting` data (JSON-LD), only after explicit activation: title, `hiringOrganization.name`, `description`, `jobLocation`, `baseSalary`.
3. The site adapter's optional `extractDescription` for a permitted host.
4. Fallback: `og:title`, `og:site_name` and `document.title`, with every field editable in the popup.

**Rules.**
- The extension converts HTML to plain text **before** sending. Raw HTML is never sent or stored.
- Capture happens only when the user opens the popup and saves. Nothing is read passively.
- The popup shows "Job description: captured / empty" and lets the user clear it.
- The list route never returns `jdText`. A separate `GET /applications/:id/snapshot` loads it when the user opens the Job description tab.
- The text is always rendered as text (never as HTML) under a strict Content Security Policy.
- Export and account deletion include snapshots.
- Start with the generic reader. Add a site adapter only for a portal you actually use, and only after the platform-capabilities review in section 4. Check each site's terms before storing its text **(verify)**.

**Acceptance.** Saving a job from three permitted pages stores a snapshot; opening the application later shows the description even if the posting is gone; a `<script>` tag inside `jdText` is shown as text and never runs; an over-limit `jdText` is rejected; the list route never contains it.


# 6. Gmail integration

Gmail is an **independent optional adapter**. Its absence must not prevent extension capture, task scheduling or notifications for known opportunities. Reuse InForge's Gmail/Pub/Sub/crypto patterns after checking their assumptions; do not import mailbox credentials from InForge.

## 6.1 Setup and permissions

- Separate Google Cloud project/client credentials for local and private deployed environments. Invite only personally known users. Verify eligibility for limited-audience OAuth exemptions [S1, S2]. Testing mode with non-basic scopes generally issues refresh tokens expiring after seven days [S3]. Track connection health and notify before/when reconnect is needed. Do not suggest bypassing verification or ignoring policies.
- Use the narrowest scope that works, decided by the Phase 0 experiment. `gmail.metadata` and `gmail.readonly` are both restricted [S4]. Google's API reference says the `q` filter cannot be used on `messages.list` with the metadata scope **(confirmed, [S5])**, so a metadata-only design backfills with bounded listing and labels, and it can read headers (including the subject) but not message text. **Decision rule:** run the labelled-email experiment in Phase 0. If metadata-only extracts every event type you actually need (including interview and assessment dates, which often sit in the body), stay with metadata. If it cannot, request `gmail.readonly`, read body text only transiently in memory, and never store it. Either way, the privacy page must say plainly what the permission technically allows. Do not claim filtered queries reduce the OAuth grant itself. No compose, modify, send or delete scopes.
- Server-side OAuth authorization code flow, single-use state tied to authenticated user and short expiry, PKCE where supported, exact redirect URI, verified account identity. Encrypt refresh tokens (AES-256-GCM with unique random nonce, authenticated context and key version); access tokens held only as necessary. Revoke on disconnect and prevent any in-flight job from using stale credentials after disconnect.

## 6.2 Push + reconciliation, not polling every mailbox every five minutes

1. On connect, establish a scoped initial sync boundary (default proposed last 14 days; offer user-selected range and caps). Record initial watch/history cursor and avoid a gap between snapshot and live events. Backfill using the method allowed by the chosen scope; metadata-only uses bounded listing/labels, not `q`.
2. Configure Cloud Pub/Sub for Gmail `watch`; authenticated HTTPS push. Validate signature/JWT issuer, audience and expected service account; map notification to a connected mailbox. Verify project/topic IAM and budget. A Gmail notification is a signal that history changed, not an email body.
3. Store a durable sync-request row or coalesced wake-up signal **before acknowledging** a push. Return retryable failure if durable write fails. Only process bounded work inline; deferred work remains in DB. Redelivery is expected.
4. Per mailbox, claim a sync lease with fencing/version protection. Fetch `history.list` pages starting from the last committed history ID. Treat IDs as opaque numeric strings; avoid JS Number precision loss. Inspect new messages and relevant Sent activity; distinguish actual sent message from draft, template creation, bounce and auto-acknowledgment.
5. Fetch minimal headers for relevant candidate messages, and permitted additional text only when necessary. Known threads and user-approved contacts must be considered even if a sender is not on a portal allowlist. An automated ATS invitation can be important; do not discard all auto-generated messages.
6. Normalize in memory. Store only allowed extracted fields, message IDs, thread ID and disposition. Durable jobs contain identifiers, not raw email text. Commit the cursor only after all earlier page work has durable disposition or retryable state; if any required message remains unprocessed, preserve the recoverable cursor boundary. Do not overwrite the cursor with every push/watch ID. Duplicate processing must be harmless.
7. On expired history (`404`), run bounded full/recovery sync with visible gap warning if older content is outside configured caps. Do not claim complete coverage after a truncated backfill.
8. Renew watches daily when possible; Gmail requires renewal within seven days [S6]. Use periodic reconciliation because push notifications can be delayed/dropped. A scheduled run checks due sync work; manual `/sync` is a fallback. Reconnection catches up under explicit bounds.
9. **Fallback if Pub/Sub cannot be enabled at zero cost (verify the billing requirement for your project):** use a bounded scheduled sync every 15 to 30 minutes from the same protected tick, and show freshness honestly on Today. Because the history cursor is durable, a late run simply catches up.

Gmail IDs: unique `(userId, connectionId, messageId)`; thread ID is a *matching* signal, not a unique message identity. Different messages in one thread must all be considered. Keep dedup tombstones separate from expiring review items for the configured history horizon; remove them on authorized deletion.

## 6.3 Gmail event types

`APPLICATION_CONFIRMED`, `OUTREACH_SENT`, `FOLLOWUP_SENT`, `RECRUITER_REPLY`, `ACKNOWLEDGMENT`, `ASSESSMENT_REQUESTED`, `INTERVIEW_INVITED`, `INTERVIEW_RESCHEDULED`, `INTERVIEW_CANCELLED`, `DOCUMENTS_REQUESTED`, `REJECTED`, `OFFER_RECEIVED`, `BOUNCE`, `OUT_OF_OFFICE`, `UNKNOWN_RELEVANT`.

Cold outreach: detect approved sent patterns/recipients and known threads. Do not classify every outgoing email as a job application. Record outreach separately from a confirmed portal application. A compose link is not evidence of a send. Use the observed sent event or explicit user confirmation; suppress duplicate reminders on detected follow-up sends.

# 7. Mobile and additional capture

- **Quick Capture (P0):** a small form with paste box, source, optional company/role, and a preview. Local or server rules extract likely fields, user confirms unknowns. A recruiter call needs at least a brief user note; no call recording or phone permissions.
- **PWA (P1):** manifest, installability, icons, service worker caching static assets only. Support `share_target` where available (test Android/Chrome); receive text/URL via a same-origin controlled endpoint with authentication, safe validation and explicit confirmation. Do not assume every WhatsApp version or iOS app exposes a text share target. Fallback to copy/paste [S10]. Avoid caching authenticated API responses or raw recruitment messages offline.
- **Telegram capture (P1):** `/capture` followed by minimal selected information, or a structured command; preview ambiguous fields. Explicitly initiated messages only. Telegram bots are not private end-to-end encrypted secret chats; don't forward whole private conversations, interview links, resumes or confidential attachments. Telegram remains P0 for notifications.
- **CSV (P1):** preview columns, validate row limits, stable import batch/row IDs, warn duplicates; escape spreadsheet formula prefixes on CSV export. No programmatic export from job boards without permission.
- **Calendar (P1/P2):** export `.ics` for confirmed interviews/deadlines, with stable UID, timezone and clear rescheduling behavior (manual ICS imports might not update automatically). Calendar API integration later with minimum scopes and explicit consent; track remote IDs and version to avoid duplicates.
- **Forwarding (P2):** only if a genuinely free inbound provider and domain are available; otherwise leave disabled. Unguessable rotatable address, authenticated signed webhook, replay protection, size limits, transient parsing, no attachments. Verify provider retention and abuse risks. No domain purchase for MVP.
- **Screenshot OCR (P2):** local OCR only if useful; confirm every field and do not retain screenshot. Not needed for first usable version.

# 8. Unified event pipeline and parsing

## 8.1 Standard capture envelope

All adapters produce a shared validated contract. The server determines authenticated user/connection from credentials, not a client-supplied user ID.

```json
{
  "schemaVersion": 1,
  "captureId": "d2da2ba3-003d-4e77-9731-84c8a7327b6e",
  "captureSource": "EXTENSION",
  "externalEventId": "optional-provider-message-id",
  "externalThreadId": null,
  "kind": "APPLICATION_CONFIRMED",
  "channel": "CAREERS_PAGE",
  "occurredAt": "2026-12-09T10:00:00Z",
  "fields": {
    "company": "Example Technologies",
    "roleTitle": "Junior Backend Developer",
    "externalJobId": "job-123",
    "jobUrl": "https://example.com/jobs/job-123",
    "location": "Delhi NCR"
  },
  "evidence": {
    "type": "SUPPORTED_CONFIRMATION",
    "adapterVersion": "1.0.0"
  }
}
```

`captureSource` is how HireOrbit learned about the event, while `channel` is where the actual interaction occurred. Distinguish unknown channel from Gmail as capture source. `receivedAt` is server time; `occurredAt` is source time; do not substitute received time for an uncertain interview date. Enforce strict schema, maximum lengths, allowable kinds and safe URL types. Confidence is a rule category with explanation, not an LLM probability.

## 8.2 Processing and trust policy

```text
Authenticate → validate → persist minimal event/idempotency key
  → classify and normalize → find candidates → decision policy
  → atomic record/event/touchpoint/task/outbox update OR exception review
  → dispatch notification from durable outbox → reconcile failures
```

| Evidence | Default action |
|---|---|
| Exact duplicate provider event | No new record; return existing acknowledgement |
| Explicit user-confirmed capture | Commit once, unless identity conflict needs review |
| Validated confirmation + stable identity, no conflict | Auto-create/attach after rule passes pilot gate |
| Reliable message in unambiguous known thread | Attach event; safe stage advancement if allowed |
| Unknown company, ambiguous job or competing candidates | Queue review; no guessed merge |
| Interview/assessment/offer detected but date unknown | Urgent review notification; no guessed calendar entry |
| Rejection, offer acceptance, irreversible merge or deletion | Explicit approval; no destructive automation |
| Clearly non-job-related message | Ignore, with minimal non-content disposition if needed |

During the initial dry-run, compare all automatic decisions to ground truth. Enable auto-commit only rule-by-rule after real tests; offer disable switch and explanation. **Every new rule type starts in review-everything mode:** all of its captures go to the review list until it passes the gate in section 16.3, and only then does it auto-commit. Unknown potentially important messages must be surfaced, not silently discarded for low confidence. A review queue should contain exceptions rather than every ordinary capture.

## 8.3 Deterministic parser

Data-driven rules with sender/domain checks, subject patterns, named groups, event types and field validators. First build 3–5 real templates from your own authorized sanitized messages: confirmation, sent outreach, reply, interview, assessment/rejection. Extend for offers, bounces, reschedules, documents and automated receipts. Do not rely only on phrases such as `interview`: “we will not schedule an interview” is not an invitation. Strip quoted history/signatures in memory where practical; treat new message content separately from earlier quoted text. Distinguish bulk acknowledgments from meaningful recruiter replies and automatic OOO from automated assessments.

Example rule object (synthetic, not a real portal template):

```js
const rule = {
  id: 'confirmation-example-v1',
  senderDomains: ['example.com'],
  subjectPattern: /^Application received: (?<role>.+)$/i,
  eventKind: 'APPLICATION_CONFIRMED',
  requiredFields: ['company', 'roleTitle'],
  decisionClass: 'EXACT_TEMPLATE'
};
```

Date parser: record raw date *meaning* only as minimal structured fields (local date, time, timezone source, precision, ambiguity flag); use date-only due dates as local day values instead of pretending midnight UTC. Convert confirmed instants to UTC, keep IANA timezone. Resolve relative phrases using message send time and explicitly known timezone. If `Friday`, `11 AM`, `within 48 hours`, `IST` or an international timezone is ambiguous, ask for a one-tap correction; never invent an exact deadline. Rescheduling invalidates the previous reminder generation.

AI is **off by default**. See §14. No paid LLM or background AI needed. Optional local classifiers later must pass the same validation gates and never have write authority.

# 9. Data model and transactional integrity

## 9.1 Proposed relational model

This is the canonical logical schema; generate and test the executable Prisma migration in Phase 1, not from an unreviewed copy/paste. `userId` is mandatory on tenant-scoped records; use composite owner-aware foreign keys for relationships or equivalent DB constraints plus transactional ownership checks. All IDs opaque. All times UTC except explicit date-only fields and timezone.

| Table | Important fields / relations | Constraints and indexes |
|---|---|---|
| `User` | id, email, passwordHash, timezone, settings, createdAt | unique normalized email; invite-only |
| `Invite` | tokenHash, allowedEmail, expiresAt, usedAt | unique token hash, single-use |
| `Session` | userId, tokenHash, expiresAt, revokedAt | unique token hash; expiry index |
| `Application` | id, userId, company, companyKey, roleTitle, roleKey, jobUrl, jobUrlKey, externalJobId, externalJobNamespace, location, salaryText, stage, appliedAt nullable, version, createdAt, updatedAt, archivedAt | index user/stage, companyKey, URL key, external job namespace/id; not blindly unique by company/role/URL |
| `Contact` | id, userId, name, company, role, optional email/link, kind | index user/company |
| `ApplicationContact` | userId, applicationId, contactId | unique relation; both owned by same user |
| `Touchpoint` | id, userId, applicationId, channel, direction, purpose, contactId nullable, occurredAt, captureEventId | source provenance, unique link where applicable; index application/time |
| `CaptureEvent` | id, userId, connectionId, captureId, externalEventId, externalThreadId, kind, normalizedFields, evidenceClass, ruleVersion, occurredAt, receivedAt, state | unique `(userId,captureId)`; partial unique provider identity `(userId,connectionId,externalEventId)` when present |
| `SourceReceipt` | userId, sourceKey, externalEventKey, disposition, processedAt, expiryAt | durable dedup key unique; retention covers bounded backfill |
| `ApplicationEvent` | id, userId, applicationId, captureEventId nullable, eventType, occurredAt, recordedAt, typed metadata, previousStage/newStage | append-only event history; unique causal key per applicable event |
| `ApplicationSnapshot` | applicationId, userId, jdText, jdSource (`EXTENSION_SELECTION`, `JSON_LD`, `EXTENSION_DOM`, `MANUAL`), jdCapturedAt | One per application (unique `applicationId`). Plain text only, `jdText` at most 25,000 characters by validation. Never returned by list routes. Deleted with the application |
| `ApplicationThread` | userId, applicationId, connectionId, gmailThreadId | Unique `(userId, connectionId, gmailThreadId)`. An indexed lookup for reply matching. Many threads per application, but a thread belongs to one application. **De-duplication uses the message id, never this table** |
| `ReviewItem` | userId, captureEventId, candidates, proposedChanges, reason, priority, state, version, resolvedAt | unique review per capture/proposal; pending index |
| `ActionTask` | id, userId, applicationId nullable, type, dueAt or dueDate, timezone, state, generation, originEventId, policyKey, contactId nullable | index `(userId,state,dueAt)`, unique logical task key; dueDate queries supported |
| `NotificationOutbox` | id, userId, taskId nullable, generation, type, channel, dedupKey, scheduledAt, state, attempts, nextAttemptAt, leaseUntil, lastErrorCode, providerMessageId | unique dedupKey scoped to user; due/lease index |
| `NotificationDelivery` | id, userId, outboxId, attempt, attemptedAt, outcome, providerRef | minimal receipt log, no message body |
| `IntegrationConnection` | id, userId, kind, externalAccountKey, status, lastAttemptAt, lastSuccessAt, lastErrorCode, coverageStart, expiresAt | unique provider account per user, no silent overlap |
| `GmailConnection` | connectionId, encryptedRefreshToken, keyVersion, historyId, watchExpiresAt, syncGeneration | one-to-one integration; encrypted secrets |
| `ExtensionInstallation` | connectionId, tokenHash, label, expiresAt, revokedAt | unique token hash; scoped actions |
| `TelegramBinding` | userId, chatId, telegramUserId, status, pairedAt | unique chat/user binding; never use unverified chat IDs |
| `Job` | type, userId/connectionId, payloadIds, dedupKey, state, attempts, runAfter, leaseUntil, fenceToken | durable retry; due index and unique coalescing key |
| `AutomationPreference` | userId, ruleKey, enabled, config | unique user/rule |
| `EmailTemplate` | userId, name, subjectTemplate, bodyTemplate | user-authored template only; not imported email content |
| `AuditLog` | userId, entityType/id, action, before/after allowed field diff, expectedVersion, revertedAt | minimal data; index user/time |

Capture source: `EXTENSION`, `GMAIL`, `PWA_SHARE`, `QUICK_CAPTURE`, `TELEGRAM`, `CSV`, `CALENDAR`, `FORWARD`, `MANUAL`. Interaction channel: `LINKEDIN`, `NAUKRI`, `WELLFOUND`, `INTERNSHALA`, `INSTAHYRE`, `CUTSHORT`, `CAREERS_PAGE`, `COLD_EMAIL`, `WHATSAPP`, `TELEGRAM`, `REFERRAL`, `PHONE`, `OTHER`, `UNKNOWN`. Purpose: `DISCOVERED`, `SUBMITTED`, `OUTREACH`, `FOLLOWUP`, `REPLY`, `INTERVIEW`, etc. Capture source and channel are deliberately separate.

## 9.2 Atomic processing

The earlier tracker plan claimed the review item first and only then opened a transaction. That flaw is fixed here: compare-and-swap, application update/create, event, touchpoint, task generation, audit and outbox rows belong in a single transaction. Example pseudocode:

```js
await prisma.$transaction(async (tx) => {
  // Authenticated owner and expected version are part of every predicate.
  const claimed = await claimPendingReview(tx, { userId, reviewId, expectedVersion });
  if (!claimed) throw new ConflictError();
  const app = await applyValidatedDecision(tx, claimed);
  await appendEventAndTouchpoint(tx, app, claimed);
  await reconcileActionTasks(tx, app);
  await insertNotificationOutbox(tx, app);
  await writeAuditDiff(tx, app, claimed);
});
```

No network calls inside the DB transaction. For simultaneous different-source captures of the same opening, serialize on owner + strong opportunity identity (transaction-scoped advisory lock or identity row) and re-read candidates, with bounded retry for conflicts. If identity is ambiguous, retain a review item instead of guessing. Use real PostgreSQL integration tests; mocked ORM cannot prove locking guarantees.

Undo: claim audit and verify current application/version within the same transaction. Reject stale undo if later changes would be lost; offer a new correction/compensating event. Cancel or regenerate tasks and outbox rows affected by corrections. Do not delete newer history or promise undo of already delivered external notifications. Keep audit diffs minimal, scoped and expiring. User export/delete handles associated audit and jobs too.

## 9.3 Durable job semantics

Use short transactions to claim due rows (`FOR UPDATE SKIP LOCKED` or equivalent atomic lease); persist lease, retry count and fencing token. Release lock before I/O, then conditionally commit only if lease/generation still valid. Expired leases can be reclaimed; idempotent consumers handle at-least-once work. One transaction can both change business state and enqueue durable work, preventing a crash gap. Use bounded exponential backoff + jitter, rate-limit handling and inspectable terminal failures. Redis/BullMQ can be added later, with Postgres as source of truth and a recoverable dispatcher. Never treat an in-memory timer as durable.

# 10. Matching, review and lifecycle

## 10.1 Identity matching is not event deduplication

Three different questions must remain separate:

1. **Is this the same captured event?** Use provider message ID / capture UUID and source receipts. Reprocessing is a no-op.
2. **Is this the same job opening?** Compare verified requisition IDs and namespaces, stable portal identifiers, canonical job URLs, company, role, location and timing.
3. **Is this the same application attempt?** Even the same opening may be re-applied to after withdrawal or a previous recruitment cycle. Do not collapse attempts blindly.

Candidate ranking order:

| Signal | Decision |
|---|---|
| Exact provider message ID in same connection | Ignore duplicate event |
| Exact application reference or verified requisition + employer + compatible current attempt | Strong match; attach evidence if no conflict |
| Existing thread linked to exactly one application, compatible event and role | Strong contextual match; attach after validation |
| Same company + title + location + close dates, no stable ID | Candidate match; require confirmation |
| Similar company name or generic job title only | Weak candidate; never auto-merge |
| Conflicting requisition, location, employment type, or multiple active applications | Exception review |
| No reliable existing candidate and verified submission | New application |

Normalize casing, whitespace and known employer suffixes conservatively; retain original display values. Maintain company aliases only after confirmation. Never let generic recruiter domain or ATS domain alone imply employer identity. Do not collapse internships and full-time jobs, remote and onsite roles, or distinct requisitions with identical names. Job portal URLs may represent discovery, not successful application. Store provenance for every extracted field and prefer user-confirmed values over weaker evidence. For high-risk field disagreements, create an exception rather than overwriting.

**Normalization and matching details** (URL parameters that must be kept, company suffixes, role tokens) and the edge-case test list are in Appendix B.

## 10.2 Application stages and separate action tasks

Suggested stage enum:

```text
SAVED | OUTREACH_SENT | APPLIED | IN_CONTACT | SCREENING | ASSESSMENT |
INTERVIEW | OFFER | ACCEPTED | JOINED | REJECTED | WITHDRAWN | CLOSED
```

Stages are a current summary derived from known events plus explicit corrections, not a rigid pipeline that all companies follow. `NO_REPLY` / `STALE` is a computed flag (age + last meaningful interaction), not proof of rejection. Interview rounds and repeated assessments are distinct events/tasks, not overwrites. An offer or rejection is attached immediately as important evidence; the user confirms consequential stage changes or closing. A bounce marks a contact/channel problem, not a rejected application. A template-created or unsent draft never becomes `OUTREACH_SENT`.

| Event | Stage / behavior | Guardian behavior |
|---|---|---|
| Listing saved | SAVED | Optional application reminder only |
| Cold outreach actually sent | OUTREACH_SENT | Start follow-up clock when contact is known |
| Submission confirmed | APPLIED (unless later stage exists) | Start application check-in policy |
| Confirmation / generic receipt | Preserve stage | No positive-response credit |
| Meaningful recruiter reply | IN_CONTACT or retain more advanced stage | Cancel unanswered-outreach reminders; create reply task if needed |
| Screening request | SCREENING / proposed if ambiguous | Schedule confirmed call and preparation |
| Assessment requested | ASSESSMENT or retain later stage | New assessment task and deadline |
| Interview invitation | INTERVIEW or proposed if ambiguous | Confirm date/time, create interview task |
| Reschedule/cancel | Keep appropriate stage | Replace/cancel affected task generation |
| Offer evidence | OFFER proposal, urgent alert | Offer response deadline, confirm details |
| Rejection evidence | REJECTED proposal | Suppress inappropriate outreach pending review; confirm terminal stage |
| User withdraws / accepts / joins | Explicit action | Cancel only superseded tasks; retain history |
| Older event arrives late | Append history | Do not regress later validated stage or restart cancelled reminders |

Keep state transitions in a pure domain function `reduceApplication(previousState, validatedEvent)` returning state changes, task changes and rationale. Support user correction with version checks. When a new message appears after a terminal state, surface it as a possible reopening, not an automatic reactivation.

## 10.3 Exception review

Review item states: `PENDING`, `APPROVED`, `REJECTED`, `SUPERSEDED`. Show the proposed action, evidence source, matched candidates and why uncertain. Allow confirm, correct fields, attach to another application, create new attempt, ignore and undo when safe. Urgent incomplete deadlines appear at the top of Today and can trigger a single minimal phone alert. Never auto-delete applications, auto-merge distinct existing records, auto-close uncertain jobs or auto-send messages. Make review decisions quick with keyboard shortcuts and mobile-friendly controls.

# 11. Opportunity Guardian and automation

## 11.1 Rules are the product, not AI

Implement a small deterministic trigger–condition–action engine using predefined, typed rules. Do not build a general no-code workflow builder. Each rule evaluates an event or current durable task, produces a proposed or committed task/event, and is versioned. Automation settings are per user. Event replay must not create repeated reminders.

| Trigger | Condition | Action |
|---|---|---|
| Confirmed application | No conflicting later event | Create follow-up/check-in task with policy and contact if known |
| Confirmed cold email | Relevant outreach, no meaningful response | Schedule follow-up |
| Follow-up actually sent | Unanswered count below user cap | Schedule next follow-up from real sent time |
| Meaningful response | Same application/conversation | Cancel superseded unanswered reminders; create reply-required task if appropriate |
| Recruiter requests availability | No reply recorded | Notify and create reply task |
| Assessment invitation | Deadline known | Create assessment task, alert and scheduled warnings |
| Interview invitation | Date/time confirmed | Create interview task and reminders; optional calendar export |
| Interview rescheduled | Event reliably matches existing appointment | Supersede old task and pending reminders; notify about change |
| Interview completed | No promised decision timeline or user-provided follow-up date | Schedule post-interview check-in |
| Rejection / withdrawal / offer | Evidence validated or explicit decision | Cancel irrelevant tasks; preserve any meaningful offer/document actions |
| Unclear important event | Missing identity or date | Urgent exception review alert |
| Gmail OAuth expiry / sync gap | Connection stale | Notify user to reconnect or inspect gap; throttle repeats |
| Pending extension captures | Upload retry needed | Show pending count; retry with backoff when browser available |
| Daily briefing time | User opted in and timezone valid | Send due/overdue summary and integration coverage |
| Weekly summary time | User opted in | Aggregate captured activity, outcomes and coverage, no AI |

## 11.2 Default reminder policy (configurable, not fixed hiring advice)

| Task type | Suggested default |
|---|---|
| Cold email follow-up | 5 calendar days after sending, then 5–7 days after a confirmed first follow-up; max 2 unanswered follow-ups |
| Portal application check-in | 7 days after submission; contact recruiter only when an appropriate contact exists |
| Post-interview follow-up | 3 business days after confirmed interview completion if no promised timeline; otherwise after promised date |
| Recruiter reply required | Notify once promptly, then configurable reminder after 24 hours if still unanswered |
| Assessment/document deadline | Initial alert, then 24 h and 2 h before confirmed deadline when applicable |
| Interview | Initial confirmation alert, 24 h and 1 h before confirmed appointment |
| Offer deadline | Prompt alert, then 24 h / 2 h before if applicable |
| Daily briefing | 08:00 local time (optional) |
| Quiet hours | 22:00–08:00 local time by default; explicit opt-in exception for urgent confirmed deadlines |
| Stale application | Derived after 21 days without meaningful activity; no auto-rejection |

Use configurable business-day rules for post-interview follow-up; don't hard-code Indian public holidays without a maintained calendar. Respect recruiter requests not to follow up. Never use a fixed policy when a recruiter has supplied a different timeline. If no contact exists, a check-in task means inspect the portal, not send unsolicited email. Snooze should not silently change an actual interview/deadline. Distinguish `actualDueAt` from `remindAt`; show when a reminder is snoozed beyond due time. Completed tasks, cancelled tasks and superseded versions are not dispatched. When email sync is stale, say **no reply detected as of last successful sync**, not **no reply**. Offer a direct link to check the source before sending a follow-up.

## 11.3 Action task lifecycle

`OPEN → DONE / CANCELLED / SUPERSEDED`; snooze changes reminder scheduling, not factual deadlines. Marking task as done must be idempotent. A new task version increments generation; unique notification key includes generation, reminder type and recipient. Use server time and timezone-aware computations. Due/overdue tasks are computed from stored state even if an earlier scheduled trigger was missed. Uncertain dates create a `CONFIRM_DETAILS` action instead of fabricated timed events.

## 11.4 Example end-to-end flow

1. 10:00: supported browser adapter detects actual submission and records one application.
2. 10:02: confirmation email arrives; matcher links email evidence to the existing application, not a duplicate.
3. 10:05: Guardian schedules check-in based on the user's policy.
4. 2 days later: recruiter sends an assessment invitation; sync attaches it, cancels the unanswered follow-up, creates an assessment deadline task and Telegram alert.
5. User completes assessment and marks task done, or a reliable completion event resolves it.
6. Recruiter sends interview invitation; extract/confirm exact time, schedule reminders and offer optional calendar export.
7. Interview happens; if completion is confirmed, schedule post-interview check-in only if appropriate.
8. No daily manual status spreadsheet. Dashboard retains evidence, exception review and all actions for inspection.

# 12. Notifications and scheduling

## 12.1 Notification channels

| Channel | Role | Priority |
|---|---|---|
| Telegram bot | Primary phone alerts, commands, quick actions | P0 |
| In-app history | Persistent audit of alert delivery and pending actions | P0 |
| Extension | Capture status and desktop reminders while browser available | P0 for capture status; P1 for desktop reminders |
| ICS export / calendar reminders | Independent support for confirmed dates | P1 |
| Web Push | Optional secondary phone/desktop alerts on supported devices | P2 |
| Transactional email / SMS / WhatsApp API | Not needed; paid/permission concerns | Deferred |

The bot cannot initiate chats before a user starts it. Use a one-time expiring signed pairing code issued by authenticated settings; verify bot update, user/chat ID and private-chat type, and bind the code exactly once. Do not pair by display name or phone number. Telegram's normal Bot API use is free within its limits [S11]. Disable any paid broadcast features. Users can revoke a binding and re-pair.

Example message (synthetic):

```text
HireOrbit — Action needed

Assessment deadline: Junior Backend Developer, Example Technologies
Due: 12 Dec, 6:00 PM IST (confirmed)
Open HireOrbit for details.

[Open task] [Mark done] [Snooze reminder]
```

Telegram inline buttons use short opaque server-issued action IDs or signed, expiring capabilities bound to the paired user, task and generation; validate current task state on click. A callback cannot directly send recruiter email. Handle duplicate callback delivery and stale button clicks safely. Use fixed allowed links; never include private interview meeting links, emails, phone numbers, full job descriptions, resumes or tokens in alerts. Make detailed company/role notifications opt-in; offer generic “New recruiter action” for users preferring minimal disclosure. Escape Telegram formatting. Respect bot block/unpair, HTTP 429 with `retry_after`, transient failures, and disable repeated attempts after permanent failures.

Commands: `/today`, `/followups`, `/interviews`, `/status`, `/sync` (rate limited), `/capture` (minimal explicit input), `/help`. Daily briefing combines nonurgent reminders; urgent confirmed actions can notify individually. Use semantic keys to prevent duplicates when the same event enters through browser and Gmail.

## 12.2 Reliable-enough background processing on free services

**Do not equate an installed extension, an in-memory interval, or a BullMQ queue with an always-on scheduler.** Free Render services can sleep after 15 minutes without inbound traffic [S12], so background work cannot depend solely on their uptime. Browser extension alarms run only under browser availability and may be delayed; they are not a replacement for server scheduling.

Candidate deployment: one small Cloudflare Worker Cron Trigger periodically calls a protected internal due-work endpoint on the Express service. Use a schedule based on actual quota/cold-start measurements (start with 15–30 minute cadence; adjust if justified). Cloudflare supports Cron Triggers within plan limits [S13]. A run performs legitimate bounded due processing, not idle keep-alive pings. Confirm host policy, free quota and billing settings for all services; the architecture is conditional on an end-to-end spike in Phase 0. A single account's free instance-hours may already be consumed by other projects. Do not assume separate projects each get unlimited compute.

```text
Scheduled trigger (UTC)
  → POST /internal/jobs/tick with authenticated scheduler credential
  → claim due jobs + reconcile due tasks/outbox (bounded batch/time budget)
  → deliver eligible notifications / process pending sync signals
  → persist attempts, outcomes, leases, next retry and heartbeat
  → leave remaining work durable for next run
```

Authenticate scheduler with a high-entropy secret stored in Worker/server secrets, preferably signed timestamp + nonce with replay prevention, constant-time comparison and rate limits; keep it separate from user/API tokens. Do not rely on a hidden URL. Endpoint returns a bounded processing summary, never user records. Do not let requests wait indefinitely for cold starts or fan out unboundedly. Verify actual request limits, CPU time, wall time and provider sleep/timeout behavior. On retry, duplicate scheduled ticks must be harmless. Track heartbeat and oldest due age. If a cold start or host quota makes this topology unreliable, use the documented fallback or test a free platform that supports the necessary workload; do not silently enable paid hosting.

**Fallbacks:** (a) local Node scheduler for personal testing/while the owner's machine is running; (b) on-demand drain on application opening or manual sync; (c) confirmed calendar events with native calendar reminders. If remote scheduling cannot be made reliable within ₹0, explicitly mark phone alerts as degraded and retain existing portal/Gmail notification systems for critical deadlines. Local-only operation does not provide continuous off-device alerts. Do not claim the product prevents every missed opportunity.

## 12.3 Notification delivery semantics

- Insert outbox records in the same transaction as task creation/state updates. A due worker claims with lease and checks current task generation/preferences immediately before external send.
- Record provider accepted response and message ID; distinguish **queued**, **accepted by provider**, **failed**, **cancelled**. Accepted is not proof that a person saw the notification.
- External send + local database commit are not atomic. If Telegram accepts a message and the process crashes before recording the result, a retry may duplicate the alert. Do not promise exactly-once external delivery. Dedup keys, leases, conservative retry and reconciliation minimize duplicates; generation validation prevents stale tasks from sending where possible. A notification already delivered cannot be unsent reliably.
- Use delivery backoff, retry after provider throttling, attempt caps, durable error reason and user-visible degraded state. Do not send obsolete deadline reminders after expiry; send one overdue summary if appropriate. Never drop pending high-priority events merely because an interval was missed.
- On cancellation/reschedule, update pending outbox records atomically; if old alert already arrived, send a correction when relevant.

# 13. API and UI specification

## 13.1 API contract

All APIs versioned `/api/v1`. Use Zod validation, consistent errors, bounded pagination, rate limits and request IDs. Authenticated user identity comes from session or scoped credential. Return `404` for other-user resources; `409` for stale decisions/version conflicts, `422` for invalid domain transitions, `429` for throttling, `503` for recoverable infrastructure unavailability. Return `202` only after durable acceptance of async work. Do not mark capture synced before acknowledgement.

| Method / route (relative to `/api/v1`) | Purpose |
|---|---|
| `POST /auth/invite/accept`, `/auth/login`, `/auth/logout` | Invite-only access and revocable session |
| `GET /me`, `PATCH /me/preferences` | Account and reminder settings |
| `GET /applications`, `GET /applications/:id` | Filtered list and timeline |
| `GET /applications/:id/snapshot` | Saved job description, loaded only when the user opens it |
| `POST /applications`, `PATCH /applications/:id` | Explicit manual creation/correction |
| `POST /applications/:id/archive` | Explicit archive; preserve history |
| `POST /applications/:id/events` | User-confirmed event (e.g. interview completed) |
| `GET /applications/:id/touchpoints`, `/contacts` | Cross-channel evidence, contact management |
| `POST /capture` | User-initiated structured capture / preview |
| `POST /extension/capture` | Scoped installation token; durable idempotent ingestion. Accepts optional job-description fields (`jdText` of at most 25,000 characters, `jdSource`, `location`, `salaryText`) and returns any duplicate match so the popup can warn |
| `POST /extension/pair`, `GET /integrations/extension` | Pair and inspect installations |
| `DELETE /integrations/extension/:id` | Revoke token |
| `GET /review`, `POST /review/:id/resolve` | Resolve exception with expected version |
| `POST /audit/:id/undo` | Safe version-aware compensation |
| `GET /today`, `GET /tasks` | Due, upcoming, overdue and uncertain actions |
| `POST /tasks/:id/done`, `/snooze`, `/cancel` | Idempotent user actions |
| `GET /integrations`, `GET /integrations/gmail/status` | Coverage and health |
| `GET /integrations/gmail/connect`, `/callback` | OAuth authorization |
| `POST /integrations/gmail/:id/sync` | Request bounded reconciliation |
| `DELETE /integrations/gmail/:id` | Disconnect and revoke |
| `POST /webhooks/gmail/pubsub` | Authenticated push; durable ack |
| `POST /integrations/telegram/pair`, `/disconnect` | Pair/unpair bot |
| `POST /webhooks/telegram` | Validate secret and bound chat/user |
| `GET /notifications`, `POST /notifications/:id/read` | In-app alert history |
| `GET /analytics/channels`, `/analytics/funnel` | Personal metrics, cohort-aware filters |
| `POST /templates/render` | Render draft locally/server; never send |
| `GET /tasks/:id/calendar.ics` | Confirmed date export |
| `POST /imports/csv/preview`, `/commit` | Bounded import with review |
| `GET /account/export`, `DELETE /account` | Export/delete with reauthentication |
| `GET /health`, `/ready` | Coarse public liveness/readiness; no personal or secret data |
| `POST /internal/jobs/tick` | Scheduler-only credential; bounded drain |

The listed routes are a design catalog; implement only phase-required routes, not every route upfront. Webhooks are not session-authenticated, but must validate provider authentication independently. Session state-changing routes require CSRF protections. Paginated cursor binds filter/order and stable tie-breaker. No open registration endpoint.

## 13.2 Main navigation

**Today** (default) | Applications | Review | Analytics | Settings. A capture button available globally. Integration health and pending count visible on Today.

- **Today:** prioritize urgent confirmed deadlines, reply-required tasks, ambiguous urgent events, follow-ups and upcoming appointments; show alert and sync health, not vanity charts. Always show date/time zone and source freshness. An empty state with a disconnected source says coverage is incomplete.
- **Applications:** a filterable, searchable **table first** (it scales to 100 to 250+ rows; a Kanban board is deferred beyond version 1) with company, role, stage, last meaningful event, next action and channels. The detail page has the chronological event history, contacts, source references, editable fields, tasks and a **Job description** tab that shows the saved snapshot as text. Distinguish saved opportunities from actual submissions and outreach.
- **Review:** exception-only list, confirm/merge/correct/ignore with evidence and candidate choices; urgent first. Support undo only where version permits.
- **Analytics:** counts, meaningful-response and interview conversion, application age/cohort, discovery/application/outreach/response channels as different dimensions. Small samples must be labeled; no causal claims about channel effectiveness.
- **Settings:** invite-only account, connection health, preferences, bot pairing, extension install/revoke, timezone, quiet hours, retention, export/delete. Clear no-Gmail and disconnected states.

## 13.3 Outreach helper (P1)

User-authored templates with allowed placeholders (`company`, `role`, `contact`, `lastInteractionDate`). Resolve only confirmed values, highlight missing placeholders. Render subject/body with preview and copy or open Gmail compose link if appropriate; test URL encoding/length and fall back to clipboard. Do not call Gmail send/draft/modify API. No automated mass messaging. Opening compose is not a sent event; observe confirmed Sent message later, or let user explicitly confirm sent when sync is unavailable. Respect opt-out and contact-specific follow-up history.

# 14. Security, privacy and AI

## 14.1 Security baseline (P0)

- Invite-only accounts with hashed one-time expiring codes or manually provisioned users. Passwords use Argon2id or an appropriate maintained password hashing library, rate limit attempts, generic authentication errors. Optional basic Google identity login separate from Gmail consent. Session tokens random, hashed server-side, rotated on login, expiring, revocable, HttpOnly Secure SameSite cookies in production. Same-origin architecture simplifies CSRF; validate Origin and CSRF token for state changes. No wildcard credentialed CORS.
- Tenant isolation: every query, foreign key link, attachment, notification, task, job and review is owner-scoped; verify ownership server-side. Test two users throughout. Owner/operator cannot see friends' private records through an admin dashboard; disclose that the infrastructure operator may technically have DB access. Avoid shared credentials and data exports.
- HTTPS, restrictive CSP, safe rendering of extracted text, URL validation, body-size limits, sanitization against HTML injection, safe error responses and redacted structured logs. No server-side fetching arbitrary job URLs, links in emails or attachments (SSRF prevention). Never execute untrusted page/email instructions.
- OAuth tokens encrypted at rest using authenticated encryption (AES-256-GCM), random nonce per encryption, key ID, securely generated key from environment secret; never log credentials. Rotate/revoke and document recovery. Keep Telegram bot token, webhook secrets, OAuth secret, scheduler secret and DB credentials separate. Fail startup/feature activation on missing required secret.
- Telegram webhook: verify `X-Telegram-Bot-Api-Secret-Token` or supported provider authentication; accept only bound user/private chat and valid action IDs; dedup update IDs; rate limit. Pub/Sub authenticated push: validate provider-signed token claims and expected subscription/service identity. Webhooks fail closed; untrusted payload cannot pick another user's mailbox/account.
- Disconnect should disable connection, revoke external token where supported, remove stored secrets, invalidate queued jobs and show any failed revocation. Reconnection cannot silently resurrect deleted account jobs. Account deletion cancels tasks/outbox, revokes tokens, removes capture receipts, export data and user-scoped records; disclose backup expiry and external provider retention limitations.
- **Enforced by tests, not only by intent:** a static check fails the build if any code calls a Gmail send method (`messages.send`, `drafts.send`); another fails if a log statement references message body, subject or snippet fields; a database scan confirms no column stores email content. The adversarial suite covers the scheduler endpoint (wrong, missing or replayed credentials), extension payloads (forged, oversized, wrong token) and saved job-description text (oversized, containing script).

## 14.2 Data minimization and retention

| Data | Proposed handling |
|---|---|
| Raw email body, subject, snippet, attachments | Process only necessary authorized text transiently; do not persist in DB, queues, logs, analytics, crash reports or external AI |
| Parsed company/role/date/status, contact reference | Store necessary validated structured fields; these can still be personal data |
| User notes and templates | Store user-authored text; clearly distinguish from imported raw mail |
| Provider message/thread IDs, capture receipts | Store minimal IDs for matching/dedup within configured retention and backfill horizon |
| Pending exceptions | Keep minimal structured fields; do not expire urgent unresolved actions silently; warn before retention cleanup |
| Resolved review / audit / delivery metadata | Proposed 90 days configurable; keep important event history and minimal dedup separately |
| Job/task data | Only IDs and typed minimal payload; no raw message text |
| Local extension queue | Minimal structured capture, bounded retention and deletion on sign-out/revoke where possible |
| Backup | Encrypted owner-controlled export, separate per user; expire according to documented policy |

If an email is unavailable later, show extracted evidence and uncertainty instead of pretending it can be recovered. An optional "open source" link must use authorized provider routing and avoid exposing tokens. No telemetry containing recruiter content or personal data. Privacy settings state what gets read, stored, sent to Telegram and retained. Private use does not eliminate the need for consent and data handling obligations.

## 14.3 AI policy: no paid or private-message LLM dependency

`AI_ENABLED=false` by default. Rules, date parsing, matching, templates, SQL aggregation and action scheduling cover the core workflow. Unrecognized cases route to review. Never send raw or sensitive recruiter messages, resumes, meeting links, subject lines or snippets to unpaid Gemini/Groq or any external AI service without a valid policy basis, consent and verified permitted data handling. Redaction of a few identifiers is not necessarily anonymization. If later experimenting with a local classifier or truly non-personal synthetic examples, keep validation, quotas, kill switch and review; model output has no direct database-write or send authority. Any optional model costs must stay zero with no automatic paid fallback. Do not force AI/RAG into this personal tool just to fill resume keywords. This replaces the Gemini or Groq fallback on subjects and snippets that the earlier tracker plan proposed. Free-tier provider terms may allow reuse of submitted content **(verify)**, so private messages stay off external AI. PrepStack's model-fallback pattern is not reused here unless a later experiment passes a written policy review.

# 15. Zero-cost deployment and operations

## 15.1 Budget contract

| Service | Proposed use | ₹0 condition / risk |
|---|---|---|
| Render free web service | Single Express + static SPA | Confirm shared instance-hour/bandwidth limits, cold starts and current policy; no dedicated paid worker |
| Neon free PostgreSQL | Application data + jobs + outbox | Check storage, compute, connection, branch and recovery allowances; connection pooling |
| Cloudflare Workers free | Actual scheduled due-work dispatch | Check cron/request/CPU quotas; no paid plan or automatic upgrade |
| GitHub Actions cron or cron-job.org (alternative dispatchers) | Scheduled dispatch if Cloudflare does not fit | Scheduled GitHub runs can be delayed and may be paused on inactive public repositories **(verify)**. Check cron-job.org's free limits **(verify)** |
| Google Cloud / Gmail API + Pub/Sub | Optional mailbox notifications | Confirm project setup, billing requirements, free allowance and usage caps; if hard-zero cannot be ensured, use approved bounded sync or disable push |
| Telegram bot | Normal private messages | No paid broadcasts; respect limits |
| Chrome unpacked extension | Private use | No store publication fee |
| Vercel (optional) | Separate frontend only if needed | Verify Hobby terms and cookie behavior; default same-origin avoids separate service |
| Redis / BullMQ (optional) | Later queue upgrade | Not required in MVP. Upstash's free tier allows 500K commands a month **(confirmed, December 2026)** and idle BullMQ workers keep polling, so measure real command use before adopting it |
| AI | Disabled | No AI API spend |
| Custom domain / inbound provider / SMS | Not required | Do not purchase for MVP |

Free quotas are not an availability SLA. Check real account dashboards including other projects. Some cloud services require billing setup; budget alerts alone are not hard spending caps. Do not enable a billable service just because it has a free allowance. If hard-zero operation cannot be verified, keep that feature disabled and document fallback. No background workaround that violates provider policies. This is an engineering proposal, not a verified cost/uptime guarantee.

## 15.2 Deployment shape

- Local: Vite dev server with API proxy, local Postgres or separate dev DB, fake Gmail/Telegram servers, fake clock for scheduler tests; optional Docker Compose for reproducible Postgres/test services. No production user data in dev or fixtures.
- Private deployed: single origin HTTPS, separate secrets and DB, invite allowlist, optional scheduler and integrations only after configuration. Serve built SPA routes with fallback that does not swallow `/api` or webhook errors. Use pooled runtime DB connections, appropriate direct migration connection if needed, bounded connection pool.
- CI: lint, unit, real DB integration tests, extension fixture tests, client build, dependency review, migration checks. PR checks before deploy. Validate config at boot using Zod; optional modules remain disabled if not configured. Graceful shutdown stops new job claims and leaves leases recoverable. Use `prisma migrate deploy` in controlled release process; no `db push` on deployed data. Prefer backward-compatible expand/migrate/contract; verify rollback behavior and test restore.

Example environment names (values intentionally absent):

```dotenv
NODE_ENV=production
APP_ORIGIN=
DATABASE_URL=
DIRECT_URL=
SESSION_SECRET=
TOKEN_ENCRYPTION_KEY=
TOKEN_KEY_VERSION=
INVITE_ONLY=true
GMAIL_ENABLED=false
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=
PUBSUB_EXPECTED_AUDIENCE=
PUBSUB_EXPECTED_SERVICE_ACCOUNT=
TELEGRAM_ENABLED=false
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=
SCHEDULER_ENABLED=false
SCHEDULER_SECRET=
AI_ENABLED=false
MAX_JOBS_PER_TICK=10
MAX_SYNC_MESSAGES_PER_RUN=100
```

Tune batch caps after measurements; not claimed provider quotas. Keep secrets out of repo, extension bundle and client build. Worker stores only dispatcher credential, not user tokens. Do not expose private APIs through health checks.

## 15.3 Operational dashboard and recovery

Show per source: connection status, last successful sync/capture, pending/failed counts, scope/coverage, watch expiry and reconnect status. Scheduler: last run, oldest due task delay, job/outbox backlog and failure counts. Logs: event IDs and durations, not private content. Add alerts on stale scheduler heartbeat, broken sync, failed urgent notifications, database outage when possible; a down system may be unable to alert about its own outage, so show the last observed heartbeat on return and retain independent calendar/portal reminders. Manual `sync now`, bounded retry and export available.

Weekly: review failed jobs and adapter fixtures; reconnect as needed; check free quotas and DB size; export encrypted backup; verify restoration periodically; review reminder correctness. Do not claim full backup recovery until restore tested. Test cold boot, long idle, browser closed, connectivity interruption and token expiration. If quotas run out, stop expensive ingestion safely and preserve task data; do not trigger paid tier.

# 16. Testing and acceptance criteria

## 16.1 Test strategy

| Layer | Focus | Suggested tools |
|---|---|---|
| Unit | Parser rules, date conversion, normalizers, matcher, lifecycle reducer, policies, template rendering | Vitest or node:test |
| Database integration | Real unique constraints, ownership, transactions, concurrent ingestion, leases, retries | PostgreSQL test DB, Supertest |
| Adapter fixtures | Allowed portal snapshots/synthetic DOM, confirmation signals, changed layouts, missing data | Local HTML fixtures, jsdom/Playwright |
| Integration contracts | Fake Gmail API/history, Pub/Sub signed push, Telegram API, scheduler | Mock servers with explicit failure fixtures |
| End-to-end | Pair extension, capture, match, alert, resolve, revoke, export/delete | Playwright, unpacked MV3 Chromium test profile |
| Fault injection | Cold start, crash after durable receipt, DB outage, expired lease, duplicate provider response | Controlled local test harness |
| Security | Cross-user access, forged webhooks, XSS, URL abuse, replay, scoped token misuse, no-send checks | Integration tests, secret scan, code review |
| Deployment smoke | Real consented test mailbox, private bot and scheduler; browser/site availability | Manually controlled pilot, synthetic notifications |

Do not rely on fake services alone for launch readiness. Mocks verify logic and fault paths; real-account tests verify actual integration behavior within permissions. Never commit actual private emails, resumes, passwords, interview links or OAuth tokens. Use synthetic examples or carefully sanitized fixtures, no production captures copied to shared test environments.

## 16.2 Critical regression matrix

| Scenario | Expected result |
|---|---|
| Portal listing viewed, Apply clicked, submission fails | Not marked APPLIED |
| Supported successful confirmation observed twice | One durable capture, one application/event as appropriate |
| Same opportunity enters extension and Gmail concurrently | One application if strong identity matches; otherwise exception, no false merge |
| Same job URL reused for a later application attempt | Distinct attempt when appropriate; no blind dedup |
| Similar roles at same employer / multiple requisitions | Distinct or review; no destructive merge |
| Several Gmail messages in one thread | All distinct events considered; no thread-level suppression |
| Sent draft created but not sent | No outreach event or follow-up clock |
| Automated ATS invitation vs out-of-office reply | Invitation surfaced; OOO recorded separately if relevant |
| Unknown sender sends a reply in known thread | Consider and surface; don't drop on domain alone |
| Ambiguous interview date / timezone | Urgent confirm-details task, no fabricated time |
| Interview rescheduled or cancelled | Old generation cancelled; new confirmed task when appropriate |
| Older confirmation arrives after interview | History updated without stage regression |
| User replies before follow-up becomes due | Cancel stale unanswered-outreach task |
| User chooses snooze beyond deadline | Explicit warning; actual deadline unchanged |
| Rejection or bounce | No inappropriate repeated outreach; distinguish statuses |
| Two concurrent review approvals | One transaction wins; no double application |
| Crash after review claim before app insert | All local state rolls back |
| Undo after later valid event | Reject stale undo or safe compensating correction; keep newer history |
| Browser closed / extension worker restarts | Server notifications continue when scheduler available; queued browser captures persist until reconnection |
| Backend unavailable during extension upload | Capture remains pending; retry same UUID |
| API accepts capture but client times out | Retry resolves to original receipt |
| Pub/Sub redelivery and missed push | Durable dedup and periodic reconciliation |
| Gmail cursor 404 / partial page failure | Bounded recovery, no cursor advancement over lost required work, visible gaps |
| OAuth token revoked or testing consent expires | Disconnect state and reconnect alert; other adapters work |
| Scheduler misses several runs | Overdue work recovered; no reminder storm |
| Worker lease expires during processing | Reclaim and fence stale writes |
| Telegram 429 or network failure | Retry after provider limit, bounded backoff |
| Crash after Telegram accepts send | Potential duplicate is handled/documented; no false exactly-once claim |
| Another user's application/task/connection ID | No access or data leak |
| Forged scheduler/webhook or replayed callback | Rejected or idempotent no-op |
| Malicious HTML/URL/message instruction | Safe text, no execution, no backend URL fetch |
| Logs/queues/DB after parse | No raw email bodies, snippets, credentials or attachments |
| Account deletion during pending work | Jobs invalidated, data removed, no further authorized processing |
| All AI services absent | All P0 workflows remain usable |
| Gmail disconnected completely | Extension, manual capture, previously known tasks, notification engine still work |
| Two messages in one Gmail thread (an initial email, then a recruiter reply) | Both are processed separately; the reply is never swallowed by thread-level dedup |
| Accept or merge fails halfway | The whole transaction rolls back; the item stays pending; no half-applied state |
| Job URLs that differ only by tracking parameters | Same `jobUrlKey` and a duplicate warning |
| Two different jobs on one ATS that differ only by `gh_jid` or `jobId` | Not merged; the job-id parameter is kept |
| Application saved from the extension, then its confirmation email arrives | One application; the second source is attached; no duplicate |
| Highlighted text, JSON-LD and a site adapter are all available | Highlighted text wins, then JSON-LD, then the adapter, then page meta tags |
| Saved job description contains `<script>` or exceeds 25,000 characters | Shown as text and never executed; the oversized one is rejected; never present in list responses |
| Metadata-only scope with a `q` filter | Never attempted; backfill uses bounded listing and labels |
| Apply on a portal that sends no confirmation (reported for Instahyre and Cutshort) | Extension or manual capture still records it; Today shows source coverage honestly |

## 16.3 Pilot release gates

- [ ] An actual supported browser capture reaches the server without manually typing company and role; unsupported pages offer the correct fallback.
- [ ] A known Gmail confirmation and reply in the same thread are captured separately, if Gmail has been enabled under its applicable policies.
- [ ] Two independent sources converge on the same opportunity without losing history.
- [ ] A saved job description is still readable after the original posting is gone, and no list response ever contains it.
- [ ] Confirmed application, follow-up, interview and assessment each create appropriate action tasks.
- [ ] A scheduled Telegram reminder is received on a phone with website and desktop browser closed, and a missed scheduler run is recovered. Verify actual cold-start behavior on the chosen hosting topology.
- [ ] An interrupted sync produces a visible warning instead of implying an empty inbox.
- [ ] Automated high-confidence captures pass a labelled dry-run before auto-commit is enabled. The exception path works for unknowns.
- [ ] Isolation, transaction rollback, revocation, deletion, backup restore and secret scans pass.
- [ ] All deployed services have confirmed zero-cost configurations and a documented disable/fallback path if limits are hit.

If a gate fails, keep the affected integration in dry-run/disabled mode and disclose the limitation. Do not postpone core security until the end of development.

# 17. Canonical implementation roadmap

**Follow this sequence instead of the separate 15 + 1 phase roadmap of the earlier tracker plan.** Each phase ends with a usable capability. Do not build a polished manual tracker for several weeks before validating the capture and notification engines. Estimates below are rough focused development blocks (one block is roughly one focused day of 4 to 5 hours), not commitments; reuse from InForge may help but existing code must be inspected and adapted. Phase 0 should establish whether the proposed free scheduling topology works. Your current job search takes priority over development.

**Estimate.** About **34 focused blocks** (range 29 to 39, the sum of the phase ranges below), excluding ongoing pilot usage and unpredictable integration debugging. This is larger than HireOrbit v3.0's 17 to 30 because Phase 1 now carries the full ingest contract and normalization utilities, Phase 2 includes the saved job description, and Phase 3 builds tasks, outbox, Telegram and the scheduler together. The earlier range looked optimistic for that scope.

**Calendar at 5 blocks a week (assumption: you can give that much):**

| Week | Work | Milestone |
|---|---|---|
| 1 | Phase 0, start of Phase 1 | Feasibility decisions recorded |
| 2 | Finish Phase 1, start Phase 2 | Core data model and review work |
| 3 | Finish Phase 2, start Phase 3 | Extension saves jobs with descriptions |
| 4 | Finish Phase 3, start Phase 4 | **Earliest useful release (Phases 0 to 3):** capture plus phone reminders |
| 5 | Finish Phase 4, start Phase 5 | Gmail capture with measured accuracy |
| 6 | Finish Phase 5, Phase 6 | Mobile capture and personal analytics |
| 7 | Phase 7, buffer | Pilot, hardening and write-up |

Keep applying every day and keep your portal and email alerts on while you build. The tool supports the job search; it does not replace it.


## Phase 0 — Validate capture and background feasibility (2 focused blocks)

Goal: remove the greatest uncertainties before building a large application.

- [ ] Identify your actual application channels and collect a small set of sanitized example confirmations, cold outreach, recruiter replies, interviews and assessments.
- [ ] Build the **labelled email set**: about 50 sanitised, real job-related emails (confirmations, recruiter replies, interviews, assessments, rejections and noise) with the expected result for each. It is the test for the Gmail scope decision, the parser and the pilot metrics.
- [ ] **Check which portals really send an apply confirmation email.** The table in section 1.6 is reported, not confirmed, especially for Instahyre, Cutshort and LinkedIn external applies. Update section 1.6 with what your inbox shows.
- [ ] **Gmail scope experiment:** run the labelled set against a metadata-only design and a `gmail.readonly` design, then apply the decision rule in section 6.1.
- [ ] Compare the scheduler candidates (Cloudflare cron, GitHub Actions cron, cron-job.org) on delay, reliability and quota.
- [ ] Check whether Gmail push (Pub/Sub) can be enabled without billing exposure. If not, plan the polling fallback in section 6.2.
- [ ] List your most frequent career portals. Check their terms and permitted APIs/extension behavior; record capability registry. Keep LinkedIn browser automation disabled.
- [ ] Prototype a minimal unpacked MV3 quick-capture extension on an allowed test page; verify required permissions, upload, retry and offline persistence.
- [ ] Create a private Telegram bot, pair a test chat safely, send a synthetic notification.
- [ ] Test candidate scheduler → protected endpoint → durable due task → Telegram delivery with browser closed. Measure cold-start and missed-tick behavior; check all service quotas and billing constraints before enabling cloud resources.
- [ ] Verify OAuth testing/limited-audience eligibility and read-scope requirements on your actual Google project. Decide whether Gmail push is viable without paid exposure.
- [ ] Record decisions in `docs/DEVLOG.md`: source permissions, zero-cost topology, notification cadence, Gmail scope, no-send policy.

**Deliverable / gate:** one minimal capture and one actual off-browser reminder work in a controlled test, or the limitation is documented with an explicit fallback. No false guarantee of continuous alerts.

## Phase 1 — Core event and tracking infrastructure (5–7 focused blocks)

Dependencies: Phase 0 decisions. Goal: one durable data model shared by all adapters, rather than separate tracker logic for every source.

- [ ] Create repo, lint/build scripts, CI, validated config, error handler and health/readiness endpoints.
- [ ] Implement invite-only authentication and revocable session, tenant-aware schema, ownership checks and test helper for two users.
- [ ] Migrate minimum tables: User/Invite/Session, Application, Contact/ApplicationContact, Touchpoint, CaptureEvent/SourceReceipt, ApplicationEvent, ReviewItem, ActionTask, Job, NotificationOutbox, AuditLog.
- [ ] Implement common capture contract, explicit user-confirmed application creation, normalization, provider identity and request idempotency.
- [ ] Implement `normalizeUrl`, `normalizeCompany` and role-token utilities with fixtures (Appendix B): strip only known tracking parameters and keep job-id parameters such as `gh_jid` and `jobId`.
- [ ] Make the state check and every write of a review or capture decision happen in **one transaction**, so a crash can never leave an item claimed but unprocessed.
- [ ] Add the static checks from section 14.1 to CI (no Gmail send call, no content fields in logs).
- [ ] Implement strong/weak matching, transactional review/capture commit and version-aware undo; pure lifecycle reducer.
- [ ] Implement minimum Today, application detail, timeline, tasks and review UI, not polished analytics.
- [ ] Add user correction, export/delete baseline and integration-independent behavior.

Files/modules: `server/modules/{auth,capture,matching,applications,lifecycle,review,tasks}`, migrations, shared schemas, `client/features/{today,applications,review}`. Endpoints: invite/login/me, capture, applications, review resolve, task actions, export/delete.

**Gate:** concurrent captures and transaction rollback pass against real Postgres; a confirmed capture creates a timeline and task; user isolation tests pass. No reliance on Gmail.

## Phase 2 — Desktop capture engine (3–5 focused blocks)

Dependencies: Phase 1. Goal: reduce actual logging effort on the job sites you use.

- [ ] Extension token pairing, revocation, scope checks and rate limits.
- [ ] Generic user-initiated capture on permitted pages, with Saved versus Applied choice and editable extracted fields.
- [ ] **Saved job-description snapshot (section 5.5):** `ApplicationSnapshot` migration, the extraction priority function with table-driven tests, plain-text conversion inside the extension, the popup indicator and clear button, `GET /applications/:id/snapshot`, the Job description tab, and copying the snapshot when a capture is accepted or merged.
- [ ] Start with the generic reader. Add a site adapter only for the one or two portals you actually use, after the terms review, each with fixture tests.
- [ ] One validated automatic confirmed-submission adapter, only on an allowed host; implement permission opt-in and explicit disabled modes. If no permitted automatic site can be confirmed, ship assisted capture honestly.
- [ ] Persistent queue, stable capture UUIDs, acknowledgements, retries, offline/error status and popup health display.
- [ ] Duplicate warnings and one-tap fallback outside restricted sites; no repeated dashboard approval for already confirmed data unless ambiguous.
- [ ] Unpacked installation/update instructions for yourself and friends; test after Chrome restart.

Files: `extension/manifest.json`, `background/`, `adapters/`, `capture/`, `popup/`, `platform-capabilities.json`; extension pair/capture/status endpoints.

**Gate:** capture a real allowed-site submission or user-confirmed application with minimal typing; repeated capture, failed submission and backend outage behave correctly. Unsupported source does not produce a fake success.

## Phase 3 — Guardian and notification engine (5–7 focused blocks)

Dependencies: Phase 1; can develop alongside Phase 2 after contracts stabilize. Goal: actually receive useful reminders, not just see due dates on a website.

- [ ] Implement typed task rules for cold outreach, portal check-in, recruiter response, assessment, interview, reschedule/cancel and offer deadlines.
- [ ] Add timezone/quiet hours, preference settings, priority ordering, confirmed versus ambiguous dates, snooze versus actual due date.
- [ ] Implement durable job claim/lease/retry and notification outbox, semantic dedup keys and task generations.
- [ ] Secure bot pairing, webhook/callback validation, `/today`, `/followups`, `/status`, open/done/snooze actions.
- [ ] Integrate external scheduler tested in Phase 0, protected tick, bounded processing, catch-up, heartbeat and degraded status.
- [ ] Implement concise urgent alerts and optional daily briefing. Do not send recruiter messages.
- [ ] Test closed browser, missed schedules, reschedule race, 429, duplicate deliveries, expired leases and stale alerts.

Files: `server/modules/{tasks,notifications,integrations/telegram}`, `server/jobs/`, `scheduler/`, Today/settings UI. Endpoints: task actions, notifications, bot pair/webhook, internal tick.

**Gate:** receive synthetic and real controlled follow-up/deadline reminders on phone while dashboard is closed; acknowledgement and snooze work; no stale generation dispatched intentionally. Publish observed latency and limits.

**Earliest useful personal release:** Phases 0–3 complete. Use it immediately for supported desktop activity and notifications, even before Gmail is connected. Keep existing job-portal and email alerts enabled; do not switch off your safety net.

## Phase 4 — Independent Gmail Sync (5–7 focused blocks)

Dependencies: Phase 1 and notification core; approved zero-cost OAuth/push path. Goal: automatically capture relevant sent/inbound recruitment communications, including when Chrome is closed.

- [ ] Configure authorized OAuth test/limited-audience users, minimal read-only scope, encrypted token vault, revocation, expiry and reconnect UI.
- [ ] Implement initial bounded sync, message-level dedup, sent outreach detection and rule parser based on real fixtures.
- [ ] Migrate `ApplicationThread` and record the Gmail thread id for each application, so replies match through an indexed lookup. De-duplicate by message id, never by thread id.
- [ ] Add authenticated Pub/Sub receiver if budget/policy allow, durable coalesced sync job, watch renewal and periodic reconciliation. If push is unavailable, use approved bounded sync and clearly label freshness.
- [ ] Implement per-mailbox concurrency fencing, safe paginated cursor commits, bounded backfill, retry/dead-letter state and gap warning.
- [ ] Add reply, assessment, interview, rejection, bounce and offer handling; distinguish automatic receipts and OOO from meaningful recruiter replies.
- [ ] Connect extracted events to existing application and Guardian; send urgent exception alerts for uncertain identities/dates.
- [ ] Dry-run on labelled samples, measure coverage and precision, enable only trusted automatic rules after evaluation.
- [ ] Run real-account smoke tests with your consent; test expired OAuth, revoked permissions, missed push, cursor 404, duplicate delivery and no raw message persistence.

Files: `server/modules/integrations/gmail/`, parser rules, webhook auth, jobs, integration status UI. Endpoints: connect/callback/status/sync/disconnect/pubsub.

**Gate:** independently captures a sent job outreach, an incoming confirmation and subsequent distinct reply/assessment/interview event in an approved mailbox; existing extension capture is matched; Gmail disabled or disconnected leaves other features functioning.

## Phase 5 — Mobile and alternative capture (3 focused blocks)

Dependencies: core capture pipeline. Goal: close the desktop/email gaps without unauthorized access.

- [ ] Mobile-first quick paste for WhatsApp, LinkedIn messages, referrals, calls and other sources; parse and confirm only missing fields.
- [ ] Installable PWA and supported Android share target; test actual device and fallback to copy/paste.
- [ ] Telegram `/capture` with explicit minimal input and confirmation; no private conversation scraping.
- [ ] CSV import/export with preview and duplicate review.
- [ ] Confirmed calendar ICS export; stable identifiers and documented rescheduling limits.
- [ ] Add browser-side desktop capture status alerts only if useful.

Files: PWA manifest/share handling, `capture` adapters, bot commands, import and ICS modules. Endpoints: capture preview/commit, CSV import, calendar export.

**Gate:** selected recruitment text can be captured from a phone in a few taps, and a confirmed interview becomes a task. No mobile background monitoring claim.

## Phase 6 — Personal intelligence and outreach (3 focused blocks)

Dependencies: enough real captured history. Goal: actionable insight without adding manual work or AI cost.

- [ ] Separate discovery/application/outreach/reply channels; support multiple contacts.
- [ ] Compute application counts, meaningful reply/interview conversion, age-aware cohorts and weekly counts; show uncertainty for small samples.
- [ ] Add templates with resolved placeholders, copy/open compose, confirmed-sent detection and reminder updates.
- [ ] Implement optional weekly report and useful integration health summary.
- [ ] Profile core queries with realistic fixtures, indexes and p95 warm latency; optimize only measured bottlenecks.

**Gate:** reports reconcile with event history, acknowledgment/rejection isn't counted as a positive response, multi-touch attribution does not double-count the same application, no automatic sending.

## Phase 7 — Private pilot and hardening (3–5 focused blocks + real use)

- [ ] Run all security, failure and restore checks from §16. Re-test actual hosted cold starts and quota consumption.
- [ ] Onboard yourself first. Compare a sample of real applications against independent evidence for 7–14 days.
- [ ] Invite 1–3 friends only if they want to use it; provide consent/privacy and weekly OAuth reconnect guidance; verify account isolation and delete/export.
- [ ] Fix actual capture gaps, nuisance notifications and user corrections; update adapter registry and regression fixtures.
- [ ] Measure outcomes; publish an honest README with architecture, screenshots using fake data, tests, observed limits and decisions. Keep public code free of private data; deployment remains invite-only.

**Gate:** measured usefulness during a real search and acceptable security/reliability. No minimum friend count is required for personal success; private user consent is required.

## 17.1 Cut list and sequencing rules

Total estimate is approximately 34 focused blocks (range 29 to 39), excluding ongoing pilot usage and unpredictable integration debugging (see the estimate and calendar at the start of this section). It is not necessary to complete every phase before getting personal value. If time is limited, finish the smallest vertical slice: capture → application → due task → actual phone alert. Then add Gmail and mobile channels as the next useful increments. Do not spend your job-search time building optional dashboards.

**Cut first:** site adapters beyond the generic reader and your first one or two portals, separate frontend hosting, forwarding domain, OCR, optional AI, browser side panel, elaborate charts, full Calendar sync, Web Push and secondary mail providers. **Do not cut:** ownership checks, durable idempotency, deadline validation, notification failure visibility, scope compliance, manual fallback and zero-cost controls. Reuse proven patterns rather than introducing BullMQ before measurements justify it.

Definition of done for each phase: tests pass; migration reviewed; no leaked secrets/raw email; user isolation maintained; acceptance gate exercised; documentation records observed limitations; no paid service enabled unintentionally.

# 18. Pilot, metrics and professional write-up

## 18.1 Personal validation

For a short baseline period, keep an independent list of actual applications and important events from your portal/email/chat records (a temporary audit sample, not permanent manual tracking). Compare it with HireOrbit. Avoid a denominator that includes only items the tracker already knows about. For the pilot, 30–50 sanitized examples are a reasonable starting fixture set, not a statistically representative sample. Include unknown senders, failed submissions, multi-role threads, stale events, ambiguous dates and no-confirmation channels.

| Metric | Definition | Proposed initial target (not achieved claim) |
|---|---|---|
| Coverage | Correctly tracked actual applications / independently observed applications | Measure overall and separately per supported channel; aim >=90% on supported sources after tuning |
| Important-event recall | Correctly detected recruiter action events / independently observed important events | Aim >=95% on labelled supported-source set; investigate every miss |
| Capture precision | Correct captured application/event candidates / captures classified as such | Aim >=95% for auto-commit candidates; keep unsafe rules disabled |
| Manual effort | Total capture/review/correction time per application | Aim >=50% less than baseline; track zero-entry share separately |
| Job-description capture | Extension saves with a non-empty snapshot ÷ all extension saves | Track; set a target only after you have a baseline |
| False merge rate | Incorrect links / evaluated cross-source links | Target zero in pilot; any false merge disables offending auto-link rule |
| Reminder correctness | Correct due/action alerts / tested required alerts | Target all critical cases in controlled tests |
| Delivery latency | Time from eligible scheduled action to provider acceptance | Report median/p95 and cold-start tail, not assumed instant |
| Follow-up action | Eligible due tasks acted on within chosen window | Track without rewarding unnecessary recruiter messages |
| Integration health | Missed syncs, gap duration, scheduler staleness, dead-letter jobs | Every failure visible and explained |
| Cost | Actual billed service charges | ₹0; include any billing prerequisites and quota use |

Distinguish actual user-visible alerts from provider-accepted delivery; do not claim read receipts. Record disabled-source coverage separately so good Gmail metrics do not hide missing WhatsApp/portal activity. Stop rules that create unsafe reminders or false certainty. For friends, ask whether the system reduces effort and whether any important communications were missed, not whether they like the dashboard.

## 18.2 Personal analytics definitions

- Count distinct confirmed applications and separately confirmed cold outreach; saved opportunities do not count as applied.
- Meaningful response excludes receipts, generic acknowledgments and bounce notices; rejection counts separately from positive recruiter response.
- Show distinct applications reaching interview/offer; never count multiple rounds as distinct applicants.
- Compare channel cohorts at comparable application ages; recent applications have had less time to receive replies.
- For multi-touch journeys, show first discovery, submission channel, outreach channels and actual response channel. Avoid asserting that a single channel caused a conversion.
- Report unknown source/coverage and small denominators, not false precision.

## 18.3 Professional engineering value

This is a personal automation and reliability project, not a public product traction story. Strong interview material includes:

| Skill | Evidence to build |
|---|---|
| Event-driven backend | Durable ingestion, cursor recovery, transactional outbox, at-least-once processing |
| Relational design | Multiple touchpoints, owner-aware constraints, idempotency and concurrency tests |
| Extension engineering | MV3 permissions, adapters, persisted offline queue and user-confirmed evidence |
| Security | OAuth token vault, scoped pairing, authenticated webhooks, redaction and cross-user tests |
| Business logic | State reducer, match policy, task cancellation and date semantics |
| Reliability | Real scheduler/cold-start tests, retries, visibility and fault recovery |
| Product judgment | Less manual work, measured capture coverage, useful alerts and known limitations |

Future resume bullet templates — **fill only after measurement**:

- Built a private multi-channel job-search automation system using React, Node.js, PostgreSQL, Chrome MV3 and Telegram, capturing [measured count/coverage] across [implemented sources].
- Implemented idempotent ingestion, transactional event/task updates and failure recovery; validated [actual test count] regression scenarios including concurrent duplicate captures and stale reminders.
- Reduced tracking effort by [measured percentage] in a [duration] personal pilot; monitored notification delivery and integration gaps under [actual deployment conditions].

No invented user counts, production throughput, AI capabilities or claims of guaranteed tracking. Document the choice to avoid LLMs and paid infrastructure; it is a legitimate engineering trade-off.

# 19. Risks, open questions and merge log

## 19.1 Risk register

| Risk | Impact | Mitigation / decision gate |
|---|---|---|
| Some platforms emit no accessible confirmation | Missed applications | Source coverage registry, quick capture, independent validation; never promise universal capture |
| Unauthorized portal extension | Account restriction | Disable automatic observation until terms/permission verified; no private APIs or automated actions |
| OAuth scope/verification restrictions | Gmail unavailable | Limited audience eligibility check, narrow read-only consent, independent extension/mobile capture |
| Seven-day test token expiry | Silent email gap | Reconnect warning/alert, visible last successful sync, bounded catch-up |
| Pub/Sub delay or lost push | Missed email events | Durable sync request, periodic reconciliation, watch renewal |
| Free hosting sleep, quotas or cold boot | Delayed phone alerts | External due-work scheduler spike, durable outbox, fallback and honest status |
| Free quota shared with existing projects | Service suspension or cost | Check actual account allowances; disable rather than auto-upgrade |
| Cross-source incorrect merge | Lost opportunity | Strong identity gate, ambiguity review, versioned correction |
| Incorrect date/time extraction | Missed interview or assessment | Confirm ambiguous details, separate deadline and reminder time, source provenance |
| Notification flood / duplicate sends | Users ignore alerts | Semantic dedup, batching, quiet hours, bounded retries, documented external-send gap |
| Leaked secrets or private recruitment data | Harm to owner/friends | Least privilege, encryption, transient parsing, tenant constraints, delete/revoke |
| Untrusted input or injected instructions | Bad data/action | Strict schemas, safe text rendering, no autonomous tools, no URL fetch |
| Scope creep | Delays job search | Vertical slice, optional phases, no public SaaS work |
| Misleading analytics | Poor channel decisions | Independent coverage denominator, meaningful replies, age-aware cohorts |
| Similar tools already cover parts of this (Simplify has Gmail sync, Huntr has a clipper with job-description parsing) | Weak differentiation | Position on India portals, cross-source matching, the Guardian and privacy. Never claim "only" or "first" |
| Reported portal behaviour (for example Instahyre sending no confirmation email) is wrong or changes | Wrong coverage assumptions | Verify in your own inbox in Phase 0. Keep rules and adapters data-driven |
| Idle queue polling uses a free Redis quota, if BullMQ is added later | Throttled or suspended service | Stay on PostgreSQL jobs. Measure before adopting Redis (section 15.1) |
| Saved job-description text contains script or is huge | XSS or storage growth | Plain text only, 25,000-character cap, rendered as text, separate table, strict CSP |
| Scope is larger than the time available | An unfinished project and a delayed job search | Vertical slice, cut list, keep applying daily with portal alerts on |

## 19.2 Questions to settle with experiments

- Which of your actual portals can support lawful confirmed-submission observation? Which require confirmation email or manual fallback?
- Does Gmail metadata-only parsing achieve useful coverage with your real permitted messages? If not, is read-only body access justified and allowed for the private group? (The `q` limitation on the metadata scope is confirmed; the open question is whether headers alone are enough. Phase 0 decides, section 6.1.)
- Can Pub/Sub be enabled with a verified hard-zero billing setup on the chosen project? What are actual quotas and watch/reconnect behavior?
- Does the Cloudflare scheduled-dispatch + sleeping API topology deliver useful alerts at acceptable delay within the account's shared free allowances? If not, choose a fallback before claiming off-browser automation.
- Which phone/OS can install the share target? Does the actual WhatsApp share/copy workflow reduce effort?
- Which event rules are reliable enough for automatic commit? Which require review forever?
- How many applications have multiple contacts/repeated attempts? What matching rules should be adjusted from real errors?
- What is the observed time saved and capture coverage, not just successful captures already in DB?
- Which portals do you actually apply on, and which send an apply confirmation email? (Instahyre, Cutshort and LinkedIn external applies are reported not to.)
- Which sites' terms allow reading the page you are on to save a plain-text job description?
- Do scheduled GitHub Actions runs keep firing for your repository, or is another dispatcher more reliable?
- Is Gmail push (Pub/Sub) viable at zero cost, or does the polling fallback in section 6.2 apply?

## 19.3 Merge log: what came from each source

| Earlier tracker plan (v3.0) | Decision kept from HireOrbit (v3.0), now canonical |
|---|---|
| Smart manual tracker before capture | Early vertical slice with desktop capture + actual notifications |
| Gmail polling and later browser extension | Independent extension and Gmail adapters; push + reconciliation when feasible |
| Review every captured item | Dry-run, safe validated auto-commit and exception-only review |
| Single application channel and one contact | Multi-channel touchpoints and multiple contacts |
| Thread ID as ingestion dedup key | Message ID per mailbox + capture UUID; thread only for matching |
| Claim review before transaction | CAS and all associated DB writes in one transaction |
| One follow-up date / interview state stops reminders | Independent action tasks for replies, assessments, interviews, documents and offers |
| Dashboard-driven reminders | Phone-first Telegram notifications, durable scheduler and in-app fallback |
| AI fallback on raw email snippet | No external AI for private communications; rules and review first |
| BullMQ required from early stages | Postgres durable jobs/outbox first; optional BullMQ upgrade |
| Cross-origin Vercel/Render session setup | Prefer same-origin deployment to reduce cookie/CSRF complexity |
| Public launch/verification/extension-store phase | Private invite-only use. No public-launch phase; Appendix A keeps the verification facts in case you decide later |
| Fixed 6–8 week plan | Incremental phase gates and early personal utility |

### What was taken from the tracker plan

| Item | Where it lives now |
|---|---|
| Problem evidence, competitor and portal research, with confirmed / reported labels | 1.1, 1.5, 1.6, 1.7 |
| Saved job-description snapshot (plain text, separate table, extraction priority) | 5.5, 9.1, R20 |
| `ApplicationThread` table and indexed thread lookup | 9.1, Phase 4 |
| `normalizeUrl` keeps job-id parameters; company and role normalization; edge-case tests | Appendix B, Phase 1 |
| Honest positioning (never "only" or "first") | 1.7 |
| Table-first interface, Kanban deferred; no autofill or resume builder | 1.3, R22, 13.2, D16 and D17 |
| Gmail scope facts and the polling fallback | 6.1, 6.2 |
| Static checks (no send call, no content in logs) | 14.1, 16.2 |
| Google verification options for a possible later public launch | Appendix A |
| Decision log with alternatives and revisit conditions | Section 20 |
| Glossary, cost and source notes | Section 22, 15.1, 23 |

### Conflicts and how they were resolved

| Topic | Tracker plan said | HireOrbit said | v4.0 decision |
|---|---|---|---|
| Queue and cache | BullMQ plus Redis | PostgreSQL jobs and outbox | PostgreSQL first; Redis only after measurement (Upstash free tier is 500K commands a month, confirmed) |
| AI on email text | Gemini, then Groq, on subject and snippet | No external AI for private messages | AI off by default (D4) |
| Review policy | Review every item, no auto-accept in v1 | Exception-only review, auto-commit after a dry run | New rule types start in review-everything mode and auto-commit only after the gate (8.2, 16.3) |
| Gmail scope | Lock `gmail.readonly` | Prototype metadata-only first | A Phase 0 experiment with a decision rule (6.1, D15) |
| Hosting | Vercel plus Render, cross-origin | Same-origin Express plus SPA | Same-origin (3.2). The whole site sleeps with the free host, so show a waking-up state |
| Scheduler | GitHub Actions or cron-job.org calling a tick | Cloudflare Workers cron | Test all three in Phase 0; protected tick with a signed timestamp and nonce |
| Reminders | One follow-up date, then "stale" | Typed action tasks | Typed action tasks (11) |
| Notifications | In-app Due today plus an optional digest email | Telegram bot with an outbox | Telegram first, in-app fallback (12) |
| Roadmap | 15 + 1 phases, about 36 days | 8 phases, 17 to 30 blocks | 8 phases (0 to 7), about 34 blocks (29 to 39), 7 weeks plus a buffer (17) |
| Public launch | An optional gate (Phase 16) | None | None in the plan; Appendix A kept |
| Extension timing | After duplicate matching | Phase 2, after the core | Phase 2, after Phase 1 |
| Thread id as the dedup key | Used it (a bug) | Message id | Message id; thread id only for matching |
| Accept flow | Claimed the item, then opened a transaction (a bug) | Everything in one transaction | One transaction |


**Final product test:** HireOrbit should remove tracking work while preserving trust. It is successful if a week of normal job-search activity requires minimal manual logging, important events are surfaced, known gaps are explicit, and no money is spent. It cannot guarantee visibility into activity it is not authorized or able to observe.

# 20. Decision log

| # | Decision | Alternatives considered | Why | Revisit when |
|---|---|---|---|---|
| D1 | **Never send email automatically** | Mail merge from the tool | Irreversible, spam risk, and a compose link needs no extra permission. A static test enforces it | Not in version 1 |
| D2 | **Gmail is an optional adapter, not the foundation** | Gmail as the core | The extension, manual capture and reminders must work without it, and restricted scopes block a public launch | After the pilot, if Gmail capture proves essential |
| D3 | **Exception-only review, with every new rule starting in review-everything mode** | Review everything forever; auto-accept from day one | Parsing mistakes must never corrupt the record, but reviewing every ordinary capture defeats the purpose | After measured precision per rule |
| D4 | **Rules first; AI off by default; no private messages to external AI** | Gemini then Groq fallback on subjects and snippets | Rules are free, instant, testable and private. Free-tier AI terms may allow reuse of submitted content **(verify)** | If a written policy review allows a local or contractual option |
| D5 | **Store parsed fields only, plus plain-text job descriptions the user chose to save** | Store full emails or HTML | Privacy and smaller breach impact | If review quality suffers badly |
| D6 | **PostgreSQL jobs and a notification outbox; no Redis in the MVP** | BullMQ plus Redis | Durable, simpler, no extra free-tier quota (Upstash allows 500K commands a month, confirmed) | If measured load needs a queue |
| D7 | **Same-origin deployment (Express serves the SPA)** | Separate Vercel frontend | Avoids third-party cookie and CSRF complexity. The cost is that the whole site sleeps with the free host | If you move to an always-on host |
| D8 | **Gmail push plus reconciliation, with a polling fallback** | Polling only | Fresher and cheaper when push is available. Pub/Sub billing must be verified | If push cannot be enabled at zero cost |
| D9 | **Bounded sync that still considers known threads and contacts** | Read the whole inbox; strict sender allowlist only | Reads less personal data without missing important automated or recruiter mail | If the allowlist misses real events |
| D10 | **No server-side fetching of job URLs** | Fetch pages to extract details | Avoids SSRF and terms problems. The extension supplies the text | If page reading proves too fragile |
| D11 | **Unpacked private extension with a platform-capability registry** | Public Chrome Web Store listing; automatic capture everywhere | No store fee or review, and unknown sites stay disabled until their terms are reviewed | At a public launch |
| D12 | **Invite-only, per-user ownership** | Single-user only; open sign-up | Friends can use it with strict isolation and no public-service burden | Only if a public launch is chosen |
| D13 | **Opaque hashed web sessions; per-installation extension tokens paired by a single-use code** | One mechanism for both | Different threat models; extension tokens are scoped and revocable | Not expected |
| D14 | **Save the job description as plain text in a separate table** | Raw HTML; URL only | Postings vanish when hiring closes. Plain text avoids XSS and keeps size small | If storage grows too large |
| D15 | **Gmail scope decided by a Phase 0 experiment** (`gmail.metadata` if enough, else `gmail.readonly` with transient body reads) | Lock `gmail.readonly` now; metadata only | The `q` filter is unavailable with the metadata scope (confirmed), but whether headers suffice depends on your real emails | After the Phase 0 result |
| D16 | **No autofill, no auto-apply, no resume builder or ATS scorer** | Add them for completeness | They break across thousands of forms and distract from capture, matching, tasks and alerts | Not expected |
| D17 | **Table-first interface; Kanban deferred** | Kanban board | 100 to 250+ applications are easier to filter in a table | After version 1, for active interview stages |
| D18 | **Vertical slice first, with a Phase 0 feasibility spike** | A manual tracker first, automation later | The riskiest pieces (capture, scheduler, phone alerts, Gmail scope) are proven before the big build | Not expected |
| D19 | **De-duplicate Gmail by message id; keep thread links in `ApplicationThread`** | Thread id as the dedup key; one thread column on `Application` | A thread holds many messages, and one application can span several threads | Not expected |
| D20 | **External scheduler with a protected tick** (signed timestamp and nonce) | Always-on paid host; in-process cron only | Free hosts sleep and freeze scheduled jobs | If you move to an always-on host |
| D21 | **Telegram as the primary phone channel** | In-app only; email digest; web push | Reaches you when the site and browser are closed, at no per-message cost | If Telegram becomes unsuitable |
| D22 | **Every decision and its writes in one transaction** | Claim first, then transact | A crash can never leave a claimed but unprocessed item | Not expected |
| D23 | **No public-launch phase in the plan** | A launch-gate phase | Verification cost and time are heavy (Appendix A) | After the pilot, if you want to reconsider |
| D24 | **Label facts as confirmed, reported or verify** | Unlabelled claims | Keeps the plan honest about what was actually checked | Always |

---

# 21. Appendices

## Appendix A: Google verification and public-launch options (only if you ever reconsider)

These facts come from Google's documentation and one third-party guide [S18]. Google changes the rules, so re-check the current pages before depending on any of them.

**Testing mode (what you and invited friends use)**
- The OAuth consent screen is External and in Testing, with up to **100 test users** added by email.
- Each person sees an "unverified app" warning once.
- Authorizations for test users expire about **7 days** after consent, including refresh tokens, except for apps that use only basic sign-in scopes. So friends reconnect Gmail roughly weekly, inside your app (a reconnect banner), not in the Cloud console [S3].
- Adding a test user is done once in the console.
- Google's documentation describes exceptions for personal or limited-audience use [S1]. **Verify your eligibility** before assuming it.

**Options**

| Option | What it means |
|---|---|
| **A. Stay in Testing mode** | Up to 100 friends, weekly reconnect, an unverified warning, no Google review |
| **B. In production, unverified** | May remove the 7-day expiry **(verify with a test account in your console)**. Users still see the warning, and there is a lifetime cap of 100 new users that cannot be reset |
| **C. Full verification** | Brand verification (Google lists about 2 to 3 business days), extra requirements for specific scopes (about 10 business days), and for restricted scopes an annual third-party security assessment (Google lists about 6 weeks). One third-party estimate puts the assessment at roughly $5K to $20K a year, a rough figure to verify |
| **D. Public version without Gmail** | Extension, mobile capture, Telegram and manual entry only. No Google review needed |

**Recommended path:** run the private pilot in option A. Decide on B, C or D only after you see how much anyone actually used Gmail capture. A public version would also need a hosted privacy policy, terms, sign-up abuse protection and a support address.

## Appendix B: Normalization and matching details

These support section 10.1. Matching uses the categories in section 10 (same event, same opening, same attempt); this appendix defines the keys.

**B.1 Job URL**
- Lowercase the host, remove fragments.
- Strip **only known tracking parameters**: `utm_*`, `trk`, `ref`, `refId`, `source`, `fbclid`, `gclid`, `mc_*`.
- **Keep parameters that carry the job id**, for example `gh_jid`, `jobId`, `id`, `req`. Many ATS pages put the job id in the query string, so stripping every parameter would merge different jobs.
- For known sites, extract the stable job id from the path **(verify each site's URL format)**.
- The result is `jobUrlKey`.

**B.2 Company.** Lowercase, remove punctuation, collapse spaces, remove common suffixes (`pvt`, `ltd`, `private limited`, `llp`, `inc`, and `technologies` only if the rest is still distinctive). The result is `companyKey`.

**B.3 Role.** Lowercase, remove punctuation and filler words, split into tokens (`roleKey`).

**B.4 Edge cases to test**

| Case | Expected |
|---|---|
| Same company, two genuinely different roles | Not the same opening |
| Same job reached by URLs that differ only by tracking parameters | Same `jobUrlKey` |
| Two jobs on one ATS that differ only by `gh_jid` or `jobId` | Different jobs |
| Same company and similar role, 30 or more days apart | A possible re-application, not an automatic merge |
| "Acme Pvt. Ltd." and "ACME" | Same `companyKey` |
| Two companies with similar names | Different keys |
| Missing role on the incoming event | Falls back to company plus date, and only proposes a match |

**B.5 Attaching an event to an existing application.** Keep the existing application. Add the new source as a touchpoint or capture reference. Fill only empty fields, including a missing job-description snapshot, and never overwrite fields the user edited. Write an audit entry with the previous state so version-aware undo works.

---

# 22. Glossary

| Term | Meaning |
|---|---|
| **ADR** | Architecture decision record: a short note explaining a decision and why |
| **Allowlist** | A configured list of sender domains and known threads the Gmail sync pays attention to |
| **Capture event** | One normalized observation from a source (extension, Gmail, paste and so on) before it is matched to an application |
| **CAS** | Compare-and-swap: update a row only if it is still in the expected state, so only one request wins |
| **Coverage** | The share of your real applications that the tool actually tracked, measured against an independent list |
| **Dead-letter** | A job that has used up its retries and is parked for inspection |
| **Guardian** | The HireOrbit component that turns events into action tasks and reminders |
| **historyId** | Gmail's cursor for "what changed since last time" |
| **JD snapshot** | A plain-text copy of a job description saved at capture time |
| **Lease and fencing** | A time-limited claim on a job plus a version token, so a stale worker cannot overwrite newer work |
| **MV3** | Chrome extension Manifest version 3 |
| **Outbox** | A table of notifications to send, written in the same transaction as the event that caused them |
| **Restricted scope** | A Gmail permission that requires verification and a security assessment for public apps |
| **Review item** | An exception that waits for you to confirm, merge, correct or ignore |
| **Source receipt** | A durable record that a source event was already processed, used to avoid duplicates |
| **Tick** | A protected request from an external scheduler that wakes the server and drains due work |

---

# 23. References

Source basis: *HireOrbit Master Plan v3.0* (the base) and *Job Application Tracker: Product and Engineering Plan v3.0* (research, saved job descriptions, API and screen detail, decision log), both supplied by Sahil on 8 to 9 December 2026, plus our subsequent discussion about personal-only scope, zero-cost automation, multi-source capture and proactive reminders.

Official platform documentation checked for this revision on 9 December 2026 (policies and account-specific quotas can change):

- **[S1] Google — When verification is not needed:** https://support.google.com/cloud/answer/13464323 — personal/limited audience exceptions, conditional on eligibility.
- **[S2] Google — Workspace API user data and developer policy:** https://developers.google.com/workspace/workspace-api-user-data-developer-policy — permitted use, least privilege and data protection obligations.
- **[S3] Google — OAuth 2.0:** https://developers.google.com/identity/protocols/oauth2 — seven-day expiry in external Testing mode except qualifying basic identity scopes.
- **[S4] Google — Gmail API scopes:** https://developers.google.com/workspace/gmail/api/auth/scopes — restricted scope classification and applicable assessment requirements.
- **[S5] Google — `users.messages.list`:** https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list — `q` unavailable with `gmail.metadata`.
- **[S6] Google — Gmail push and sync:** https://developers.google.com/workspace/gmail/api/guides/push and https://developers.google.com/workspace/gmail/api/guides/sync — watch renewal, incremental history and recovery after expired cursor.
- **[S7] LinkedIn — Automated activity:** https://www.linkedin.com/help/linkedin/answer/a1341543 — restrictions on unauthorized scraping, modification and automation.
- **[S8] Chrome — Scripting permissions:** https://developer.chrome.com/docs/extensions/reference/api/scripting — `scripting` plus host access or temporary `activeTab`.
- **[S9] Chrome — Extension service worker lifecycle:** https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle — service worker can terminate; persistent state required.
- **[S10] Chrome — Web Share Target:** https://developer.chrome.com/docs/capabilities/web-apis/web-share-target — supported installed PWA share behavior; device test required.
- **[S11] Telegram — Bots overview and FAQ:** https://core.telegram.org/bots and https://core.telegram.org/bots/faq — ordinary bot usage and rate limits; user initiates conversation.
- **[S12] Render — Deploy for free:** https://render.com/docs/free — free web service inactivity sleep and limits.
- **[S13] Cloudflare — Cron Triggers and Workers limits:** https://developers.cloudflare.com/workers/configuration/cron-triggers/ and https://developers.cloudflare.com/workers/platform/limits/ — scheduled execution and free plan resource constraints.
- **[S14] Huntr — Pricing:** https://huntr.co/pricing — free plan cap of 100 tracked jobs and Pro price **(confirmed, December 2026)**.
- **[S15] Huntr Help — FAQ:** https://help.huntr.co/en/articles/9806024-faq — free plan features including the Chrome job clipper.
- **[S16] Simplify — Email integration:** https://help.simplify.jobs/articles/0236686-email-integration — Gmail integration with suggested status updates **(confirmed, December 2026)**.
- **[S17] Upstash — Redis billing:** https://upstash.com/docs/redis/overall/billing — free tier of 500K commands a month; worker-style setups hit Redis continuously **(confirmed, December 2026)**.
- **[S18] Google — OAuth consent screen, verification FAQ and user caps (used in Appendix A):** https://support.google.com/cloud/answer/10311615 , https://support.google.com/cloud/answer/13463817 , https://support.google.com/cloud/answer/15549945 ; and the Nylas guide https://developer.nylas.com/docs/cookbook/use-cases/build/fix-google-access-denied/ .
- **[S19] Job-search volume and response-rate figures (blog-level, rough):** https://dev.to/afraz_ch_f24ae1b35b501993/how-many-job-applications-does-it-take-to-get-an-interview-2026-data-4cp0 , https://dev.to/fzsheik/how-many-applications-does-it-take-to-get-a-job-as-a-new-grad-4ge7 , https://dev.to/nitin_singh_44dfd28c4929f/i-tracked-200-job-applications-and-the-data-changed-how-i-job-hunt-7p1 .
- **Reported, not independently checked:** the Teal, Careerflow, Eztrackr, ApplyRadar, JobScrape and NextRaise details in section 1.5 and the Indian portal behaviours in section 1.6, which come from the owner's research notes.

Additional implementation checks before enabling integrations: actual job-board terms, Google Pub/Sub authenticated push setup and pricing, Neon account limits/backup policy, current Telegram webhook configuration, hosting policies, and device-specific PWA support. These have not been verified against the owner's private accounts or an implemented system. For provider-specific implementation details, consult their current official docs at build time.

---

**Recommended repository location:** `docs/HIREORBIT_MASTER_PLAN.md` (this v4.0 file). Archive both source plans and keep §17 as the only canonical execution roadmap. Log actual changes, tests and trade-offs in `DEVLOG.md` rather than maintaining multiple plans.
