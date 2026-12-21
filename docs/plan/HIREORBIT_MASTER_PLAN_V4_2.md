# HireOrbit — Personal Job Search Autopilot

**Product & engineering master plan | Version 4.2 — Execution & Scope Refinement**  
**Owner:** Sahil Sameer Siddique  
**Updated:** 13 December 2026

**Status:** Phases 1–3 core are implemented and locally verified; live/hosted gates remain open. Phase 4.1 pairing and 4.2 reader/popup are implemented and locally verified in the actual unpacked Edge extension; 4.3 queue and 4.4 assisted capture are implemented and automatically tested; 4.5 paste-only snapshots and 4.6 regression/workspace UI/packaging checks are delivered. Native 0.2.0 pairing, Saved/Applied/JD, offline multi-item queue/export and worker/alarm recovery passed. Full browser restart and remaining native fault/Review checks remain open. Detailed evidence is recorded in the phase plans and development log.

**Audience:** Sahil and a small invite-only circle of friends. No public launch planned.  
**Budget:** ₹0 additional service expenditure; no automatic paid upgrades.  
**Primary platform:** Desktop Chrome/Chromium + responsive web app + Telegram phone notifications.

> **You apply. HireOrbit tracks. You act when something needs attention.**

This document **merges two earlier plans into one canonical specification**: *HireOrbit Master Plan v3.0* (the automation-first, notification-first design, used here as the base) and *Job Application Tracker: Product and Engineering Plan v3.0* (market and portal research, saved job descriptions, API and screen detail, and its decision log). It replaces both and is the canonical roadmap, not a third backlog to complete alongside them. All proposed thresholds, estimates and schedules are hypotheses to be measured, not commitments. Facts are labelled **(confirmed)** when checked against a named source in December 2026, **(reported)** when they come from third-party pages or your own notes and were not independently checked, and **(verify)** when you must check them before relying on them. Section 19.3 lists exactly what was taken from each source and which conflicts were resolved.

**v4.1 revision (historical):** Added capture coverage, conversation intelligence, correction-driven recognition, versioned job descriptions, Telegram exception actions, optional independent monitoring and risk-specific gates.

**v4.2 revision:** Supersedes v4.1. Retains the modular monolith, PostgreSQL durable jobs, optional Gmail, scoped Chrome capture and Telegram. Time-box discovery and optional scope, not correctness. Defer adaptive rule generation, JD versions/diffs and advanced conversation corrections; investigate the watchdog for at most two hours. Keep validated automatic recognition, independent action tasks and exception-only review. External source checks remain research references. Phase 1 code and browser verification are recorded in [PHASE_1_PLAN.md](../phases/PHASE_1_PLAN.md); Phase 2 Gmail implementation is locally verified, while live Gmail/hosted execution remain unverified; Phase 3 notification delivery is locally implemented; hosted verification remains open.

**Product acceptance rule:** Optimize for zero routine logging and zero mandatory daily dashboard visits, while preserving accurate records and surfacing unknowns. A supported-source success rate alone is not proof of complete coverage. A rule that saves clicks but causes unsafe merges, incorrect deadlines or missed recruiter requests is not ready.

## Execution summary

**Goal:** correct tracking with very little manual work, at ₹0 additional cost. Build a usable capture-to-reminder path before optional features.

- **Phase 0:** cap at 3–4 focused days (including at most two hours on the optional watchdog). Record a safe fallback or disable an unresolved integration; no open-ended extension.
- **Checkpoint 1 — end of week 2:** channel, Gmail scope, scheduler and Telegram decisions documented; core capture/event infrastructure works against real PostgreSQL.
- **Checkpoint 2 — around week 5:** at least one validated source tracks real applications and a phone reminder arrives while the website and browser are closed. If a remote path fails, record the limitation, use native reminders and do not claim this checkpoint passed.
- **Checkpoint 3 — around week 8:** personal system is safe enough for an invite-only pilot; aim to invite two consenting friends, but their participation is not a gate. Begin the personal pilot earlier if the vertical slice is ready.
- If a checkpoint slips by more than one week, freeze optional scope, apply the cut order in §17.1, and re-estimate. Do not waive security, data integrity or safety gates.
- **Provisional effort:** 30–41 focused blocks (one block = one focused workday), roughly 6–8.2 working weeks at five per week, or 7–9 calendar weeks with a modest buffer. Re-estimate after Phase 0; Phases 1–3 carry most of the reliability and conversation work. Pilot observation takes 7–14 calendar days of real use separately, and may overlap late development if the release gates pass. Plan to review pilot results around weeks 9–10, not promise a release date.

Keep normal job applications and native portal/email/calendar alerts active throughout. Read §17 for the only execution roadmap and §16 for readiness gates.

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

**Why multi-source capture is mandatory.** Gmail alone may miss submissions without accessible confirmations, including the reported Instahyre, Cutshort and external LinkedIn cases. An extension alone may miss recruiter replies and ATS emails. Combining permitted extension capture, Gmail and exception review improves coverage; it does not guarantee complete capture. If Phase 0 shows a portal behaves differently from this table, change the table, not the reality.

## 1.7 Positioning (honest version)

A lightweight, privacy-first personal job tracker for multi-channel searches in India: one-click capture with a saved job-description snapshot, rule-first Gmail reply detection, an exception-only review queue with undo, cross-source duplicate matching, an Opportunity Guardian for deadlines and phone alerts, and daily follow-up discipline. It is free, with no autofill and no resume scoring. Do **not** claim to be the only tool with Gmail sync (Simplify has it) or the only one with a clipper and job-description parsing (Huntr has it). The defensible edge is India-portal coverage, cross-source matching, the Guardian with phone alerts, and the privacy design.

## 1.8 Users

- **Primary:** Sahil, an active fresher running a multi-channel search and checking Gmail many times a day. Technical enough to load an unpacked extension and reconnect Gmail weekly if it takes seconds.
- **Secondary:** a few invited friends in the same situation, with less patience for setup. For them Gmail must be optional and the app must be useful before anything is connected.
- **Public users:** not planned. If a public launch is ever considered, see Appendix A. A public version would have to work without restricted Gmail permissions.

## 1.9 Hypothesis to test in the pilot

> If validated ordinary captures require no action and uncertain captures can usually be resolved in one or two taps, a job seeker maintains a more complete record with much less effort, follows up on time, and learns which channel works. Unobservable activity remains a measured limitation. This is testable: measure coverage, logging effort, follow-ups acted on, and channel results (section 18).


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
| R23 | Telegram quick actions for routine exceptions and tasks, without opening dashboard | P0 |
| R24 | Per-source status, last successful sync/observation and honest gap notice; capability separate from health | P0; independent coverage audit in Phase 8; advanced gap history P1 |
| R25 | Four typed recruiter requests, promised timelines and safe multi-role exception handling | P0; advanced concurrent-correction UX P1 |
| R26 | Deterministic rule validation, disable/rollback and owner-confirmed aliases; adaptive rule candidates after pilot | P0 for validation and aliases; P2 for adaptive learning |
| R27 | One permitted job-description snapshot per application | P1; structured requirement extraction, version history and diffs P2 after pilot |
| R28 | Optional separate watchdog only if a free, permitted solution is proven in a two-hour Phase 0 spike; otherwise disclose no remote-alert guarantee | P2 optional; P0 ordinary heartbeat and fallback |
| R29 | Measure end-to-end manual effort, including reviews, corrections, reconnects and uncovered sources | Phase 8 pilot; basic event/task timestamps P0 |

## User experience requirements

- Capture an ordinary supported application automatically, or confirm suggested fields in one action. Aim for under 10 seconds for assisted capture, measure from actual user action rather than API response time.
- Capture confirmations even if the application already exists. Do not create a second opportunity just because it arrived from another channel.
- Notify about important events before all fields have been resolved: an ambiguous interview belongs in urgent review, not a hidden queue.
- Notifications provide context, a next action, a deep link and a way to snooze or dismiss. Do not require the user to open the dashboard every day to learn what is due.
- Treat disconnected/stale integrations as incomplete coverage. Provide visible last-success times, pending counts, last scheduler run and recoverable errors.
- The user controls reminders, hours, source permissions, contact preferences and deletion.
- Routine successful captures are silent or grouped in an optional digest. Urgent actionable events are not hidden behind a digest. Allow one-tap review only for simple, safe decisions; complex or sensitive changes use authenticated web review.
- Never require repeated manual entry of information already confirmed. Measure repeat corrections and unnecessary alerts, not just API throughput.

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
    api/  assets/fonts/  components/  context/  hooks/  routes/  styles/
    features/{today,applications,review,integrations,settings}/
    pwa/
  client/test/                # frontend HTTP/format regression tests
  server/
    prisma/{schema.prisma,migrations/}
    src/
      app.js  config/  middleware/  shared/
      modules/
        auth/  applications/  contacts/  capture/  review/
        matching/  lifecycle/  tasks/  notifications/  analytics/
        integrations/{gmail,extension,telegram,calendar}/
      jobs/  security/  observability/
    test/                     # backend unit, HTTP and PostgreSQL integration tests
  extension/
    manifest.json  background/  adapters/  capture/  popup/  shared/
  scheduler/
    worker.mjs  trigger.mjs  wrangler.jsonc
  packages/contracts/         # shared schemas, enums, event types if useful
  tests/{fixtures,e2e}/        # shared fixtures; E2E added when needed
  scripts/{parser-report,smoke,backup,restore}/
  docs/{plan/,phases/,DEVLOG.md,FOLDER_STRUCTURE.md}
  # PRIVACY.md, OPERATIONS.md and TESTING.md remain proposed documentation paths.
  .github/workflows/ci.yml
```

Use JavaScript initially if that allows fast reuse; TypeScript for shared contracts or new modules is optional. Avoid migrating unrelated code just to change languages.

This is a phased layout sketch, not an instruction to create empty folders. See `docs/FOLDER_STRUCTURE.md` for existing paths; feature pages stay in `features/`, with no parallel generic `pages/` hierarchy.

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

## 4.1 Capture Coverage Engine (P0 baseline; Phase 8 measurement)

Keep **capability** (what can legitimately be observed) separate from **health** (whether it currently works). Connection is not proof of coverage.

| Source capability | Meaning |
|---|---|
| `AUTOMATIC_VALIDATED` | Specific supported event types passed permitted-source tests; not universal coverage |
| `ASSISTED` | Explicit user capture, paste or approved share |
| `UNSUPPORTED` | No permitted signal known; quick capture fallback |
| `DISABLED` | Opted out or policy/quota/quality check failed |

**P0:** display per-user/source capability, health (`HEALTHY`, `STALE`, `DISCONNECTED`, `DEGRADED`, `UNKNOWN`), last successful observation or sync and a gap notice with reconnect/quick capture. A successful empty check is different from a failed or unavailable check. Preserve actual mailbox recovery boundaries and known unresolved gaps; do not infer missed counts from browser-closed periods or silence. Basic pending/failed counts and scheduler heartbeat remain visible. Recover only through approved history/export with stable receipts; no private API scraping. Detailed gap history, grouped recovery UI and extra reporting are P1 when useful.

**Phase 0:** a small channel inventory and accessible-signal/manual-effort baseline for sequencing only. **Phase 8:** independently compare actual applications and important events with captured records, including unsupported sources, and report overall, supported and per-channel coverage. Use a short consented sample, not permanent manual audits.

**Acceptance:** disconnect Gmail, stop the extension, simulate stale sync and unsupported sources. Today and `/status` show distinct gaps; reconciliation advances only verified coverage and never hides an unresolved gap.

# 5. Chrome extension

## 5.1 Two distinct capture modes

**User-initiated capture (first implementation).** On a permitted page, the candidate opens the popup or shortcut, sees detected company, title, URL and evidence type, then chooses `Save opportunity` or `I submitted this application`. A click on Apply, opening an ATS page or viewing a listing must never be interpreted as a successful submission. The confirmation in the extension is sufficient; don't force a second web-dashboard review unless matching is ambiguous.

**Automatic confirmed-submission capture (deferred; owner selected assisted capture for 4.4).** Opt in separately for each permitted host. A content script observes the relevant supported confirmation state (not all browsing). Capture only known successful-submission evidence: a tested success route/banner/structured confirmation, bound to known job identity. Use DOM changes for permitted SPA pages, debounce and bound observation. Do not inspect form fields, resumes, passwords or entire pages. Missing job identity or ambiguous success creates a review proposal, not a fake applied record. Start with one permitted site the user actually uses; expand only when policy and fixtures support it.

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

## 5.5 Job-description archiver (P1; one snapshot in version 1)

Postings can disappear before interviews. Save permitted plain-text job requirements without treating a description as proof of submission.

**Sources and consent:** user-initiated extension save on a permitted page or user-pasted/shared job description. Gmail parsing may extract necessary structured fields transiently, but never store raw email bodies, subjects, snippets or attachments. Do not archive email text automatically or send private data to external AI. Additional explicitly approved JD sources can be considered later only if permitted and compatible with the no-raw-mail rule. No passive JD capture or arbitrary server-side URL fetching.

**Current Phase 4 delivery:** user paste only, explicitly approved by the owner. No real portal reading or selected-text extraction is enabled. The following extraction priority remains a future permitted-source contract, not a shipped portal capability.

**Extraction priority:**
1. Explicitly highlighted permitted text.
2. Permitted `JobPosting` JSON-LD after user activation.
3. Permitted adapter's `extractDescription`.
4. Page metadata/title for identity only; no invented description.

**Storage:** one `ApplicationSnapshot` per application, plain text up to 25,000 characters, source, capture time, content hash and optional source reference. Identical repeat save is a no-op. A changed description replaces the single snapshot only after explicit confirmation with owner/version checks; no history or diff in v1. Do not duplicate JD text in audit logs, list responses or queues; retain only minimal metadata in audit. A snapshot never changes stage or confirmed job identity. Render as text under CSP, never HTML.

**UX:** popup shows captured/empty and clear option. Job description tab shows the saved snapshot, provenance and date. Export/delete includes the snapshot. Optional structured requirements, multiple historical versions, diffs, additional JD sources and PrepStack handoff are P2 after the pilot demonstrates need; no shared credentials.

**Acceptance:** save a permitted description, read it after posting disappears, repeat save without duplicate, explicitly replace changed text, reject stale/unauthorized updates and oversize text, render script-like text inertly, exclude JD from list endpoints and verify export/delete and no raw email leakage. Automatic application capture succeeds independently of JD save.

# 6. Gmail integration

Gmail is an **independent optional adapter**. Its absence must not prevent extension capture, task scheduling or notifications for known opportunities. Reuse InForge's Gmail/Pub/Sub/crypto patterns after checking their assumptions; do not import mailbox credentials from InForge.

## 6.1 Setup and permissions

- Separate Google Cloud project/client credentials for local and private deployed environments. Invite only personally known users. Verify eligibility for limited-audience OAuth exemptions [S1, S2]. Testing mode with non-basic scopes generally issues refresh tokens expiring after seven days [S3]. Track connection health and notify before/when reconnect is needed. Do not suggest bypassing verification or ignoring policies.
- Use the narrowest scope that works, decided by the Phase 0 experiment. `gmail.metadata` and `gmail.readonly` are both restricted [S4]. Google's API reference says the `q` filter cannot be used on `messages.list` with the metadata scope **(confirmed, [S5])**, so a metadata-only design backfills with bounded listing and labels, and it can read headers (including the subject) but not message text. **Decision rule:** run the labelled-email experiment in Phase 0. If metadata-only extracts every event type you actually need (including interview and assessment dates, which often sit in the body), stay with metadata. If it cannot, request `gmail.readonly`, read body text only transiently in memory, and never store it. Either way, the privacy page must say plainly what the permission technically allows. Do not claim filtered queries reduce the OAuth grant itself. No compose, modify, send or delete scopes.
- Server-side OAuth authorization code flow, single-use state tied to authenticated user and short expiry, PKCE where supported, exact redirect URI, verified account identity. Encrypt refresh tokens (AES-256-GCM with unique random nonce, authenticated context and key version); access tokens held only as necessary. Revoke on disconnect and prevent any in-flight job from using stale credentials after disconnect.
- Phase 2 stores hashed OAuth state and encrypted PKCE material in a short-lived owner/session-bound attempt record, consumed atomically across workers. AAD distinguishes refresh-token connection context from PKCE attempt context. Exclude token ciphertext/state/verifiers from account exports, logs and general job payloads. Disconnect fences local work even if provider revocation fails; show remote revocation failure separately and remove locally usable credentials.

## 6.2 Push + reconciliation, not polling every mailbox every five minutes

1. On connect, establish a scoped initial sync boundary (default proposed last 14 days; offer user-selected range and caps). Record initial watch/history cursor and avoid a gap between snapshot and live events. Backfill using the method allowed by the chosen scope; metadata-only uses bounded listing/labels, not `q`.
2. Configure Cloud Pub/Sub for Gmail `watch`; authenticated HTTPS push. Validate signature/JWT issuer, audience and expected service account; map notification to a connected mailbox. Verify project/topic IAM and budget. A Gmail notification is a signal that history changed, not an email body.
3. Store a durable sync-request row or coalesced wake-up signal **before acknowledging** a push. Return retryable failure if durable write fails. Only process bounded work inline; deferred work remains in DB. Redelivery is expected.
4. Per mailbox, claim a sync lease with fencing/version protection. Fetch `history.list` pages starting from the last committed history ID. Treat IDs as opaque numeric strings; avoid JS Number precision loss. Inspect new messages and relevant Sent activity; distinguish actual sent message from draft, template creation, bounce and auto-acknowledgment.
5. Fetch minimal headers for relevant candidate messages, and permitted additional text only when necessary. Known threads and user-approved contacts must be considered even if a sender is not on a portal allowlist. An automated ATS invitation can be important; do not discard all auto-generated messages.
6. Normalize in memory. Store only allowed extracted fields, message IDs, thread ID and disposition. Durable jobs contain identifiers, not raw email text. In Phase 2, commit the cursor only after every required message through that boundary has completed durable disposition (including safely ignored or review-queued evidence). A pending retry or gap warning alone cannot advance the cursor; preserve the recoverable boundary and replay idempotently. Do not overwrite the cursor with every push/watch ID. Duplicate processing must be harmless.
7. On expired history (`404`), run bounded full/recovery sync with visible gap warning if older content is outside configured caps. Do not claim complete coverage after a truncated backfill.
8. Renew watches daily when possible; Gmail requires renewal within seven days [S6]. Use periodic reconciliation because push notifications can be delayed/dropped. A scheduled run checks due sync work; manual `/sync` is a fallback. Reconnection catches up under explicit bounds.
9. **Fallback if Pub/Sub cannot be enabled at zero cost (verify the billing requirement for your project):** use a bounded scheduled sync every 15 to 30 minutes from the same protected tick, and show freshness honestly on Today. Because the history cursor is durable, a late run simply catches up.

**Avoid lost sync wake-ups:** maintain a monotonically increasing local request generation and processed generation per mailbox (separate from Gmail history IDs). Every authenticated push or reconciliation updates requested generation durably. A worker snapshots the generation at claim; if a newer request arrived during I/O, leave/requeue work pending in the same fenced commit. Coalescing must never discard a newer wake-up. Watch renewal must not advance the last processed cursor. During initial/recovery sync, record a start boundary, finish bounded snapshot and replay history from that boundary, with durable dispositions and explicit gaps if the boundary expired or caps were reached. If recovery cannot establish continuous coverage, show the actual coverage interval and keep unresolved gaps until deliberately resolved or acknowledged.

Gmail IDs: unique `(userId, connectionId, messageId)`; thread ID is a *matching* signal, not a unique message identity. Different messages in one thread must all be considered. Keep dedup tombstones separate from expiring review items for the configured history horizon; remove them on authorized deletion.

## 6.3 Gmail event types

`APPLICATION_CONFIRMED`, `OUTREACH_SENT`, `FOLLOWUP_SENT`, `RECRUITER_REPLY`, `ACKNOWLEDGMENT`, `ASSESSMENT_REQUESTED`, `INTERVIEW_INVITED`, `INTERVIEW_RESCHEDULED`, `INTERVIEW_CANCELLED`, `DOCUMENTS_REQUESTED`, `REJECTED`, `OFFER_RECEIVED`, `BOUNCE`, `OUT_OF_OFFICE`, `UNKNOWN_RELEVANT`.

Cold outreach: detect approved sent patterns/recipients and known threads. Do not classify every outgoing email as a job application. Record outreach separately from a confirmed portal application. A compose link is not evidence of a send. Use the observed sent event or explicit user confirmation; suppress duplicate reminders on detected follow-up sends.

These are parser classifications, not a promise that every label is already a Phase 1 lifecycle enum. Phase 2.5 defines bridge contracts: `RECRUITER_REPLY` maps to `RECRUITER_REPLIED`, `ACKNOWLEDGMENT` to `RECEIPT_RECEIVED`; follow-up/document classifications require tested validated-kind and reducer/request extensions. OOO/bounce are non-terminal channel/contact evidence with no meaningful-response credit, non-job mail gets minimal ignored disposition, and plausible important unknowns become review-only proposals. Keep `evidence: { type }` compatible with the existing capture envelope; add server-established rule/version/date metadata through an explicit internal extension. Public manual capture cannot assert Gmail identity or trusted rule activation.

# 7. Mobile and additional capture

- **Quick Capture (P0):** a small form with paste box, source, optional company/role, and a preview. Local or server rules extract likely fields, user confirms unknowns. A recruiter call needs at least a brief user note; no call recording or phone permissions.
- **PWA (P1):** manifest, installability, icons, service worker caching static assets only. Support `share_target` where available (test Android/Chrome); receive text/URL via a same-origin controlled endpoint with authentication, safe validation and explicit confirmation. Do not assume every WhatsApp version or iOS app exposes a text share target. Fallback to copy/paste [S10]. Avoid caching authenticated API responses or raw recruitment messages offline.
- **Telegram capture (P1; routine task and exception actions P0):** `/capture` followed by minimal selected information, or a structured command; preview ambiguous fields. Explicitly initiated messages only. Telegram bots are not private end-to-end encrypted secret chats; don't forward whole private conversations, interview links, resumes or confidential attachments. Telegram remains P0 for notifications.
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

## 8.4 Correction-driven recognition (Deferred P2 — starts after pilot)

Version 1 reuses confirmed aliases for the same user only. Explicitly confirmed role/thread associations remain usable through normal message-specific matching in §10; never learn a new parser or generalize across users or unrelated roles from a correction. Deterministic parsing and the risk gates in §16.4 remain P0.

After the pilot, consider structured correction feedback and candidate rule generation only if repeated corrections and sufficient independent labelled examples justify it. Keep proposed rules in shadow until independently validated, owner-scoped and explicitly activated; no executable generated code, raw email archive, cross-user learning or private content to external AI. Defer the feedback/candidate schema, APIs and UI until then.

# 9. Data model and transactional integrity

## 9.1 Proposed relational model

This is the canonical logical schema; migrate only the tables needed by each phase, not the whole catalog in Phase 1. P2 entries are future design notes, not v1 migrations. Generate and test executable Prisma migrations, not from unreviewed copy/paste. `userId` is mandatory on tenant-scoped records; use composite owner-aware foreign keys for relationships or equivalent DB constraints plus transactional ownership checks. All IDs opaque. All times UTC except explicit date-only fields and timezone.

| Table | Important fields / relations | Constraints and indexes |
|---|---|---|
| `User` | id, email, passwordHash, timezone, settings, createdAt | unique normalized email; invite-only |
| `Invite` | tokenHash, allowedEmail, expiresAt, usedAt | unique token hash, single-use |
| `Session` | userId, tokenHash, expiresAt, revokedAt | unique token hash; expiry index |
| `OAuthAttempt` (Phase 2) | userId, sessionId, stateHash, encryptedPkceVerifier, keyVersion, redirectUri, connection/generation context when applicable, expiresAt, consumedAt | unique state hash; atomic single use; owner/session binding; expiry cleanup; never export secret material |
| `Application` | id, userId, company, companyKey, roleTitle, roleKey, jobUrl, jobUrlKey, externalJobId, externalJobNamespace, location, salaryText, stage, appliedAt nullable, version, createdAt, updatedAt, archivedAt | index user/stage, companyKey, URL key, external job namespace/id; not blindly unique by company/role/URL |
| `Contact` | id, userId, name, company, role, optional email/link, kind | index user/company |
| `ApplicationContact` | userId, applicationId, contactId | unique relation; both owned by same user |
| `Touchpoint` | id, userId, applicationId, channel, direction, purpose, contactId nullable, occurredAt, captureEventId | source provenance, unique link where applicable; index application/time |
| `CaptureEvent` | id, userId, connectionId, captureId, externalEventId, externalThreadId, kind, normalizedFields, evidenceClass, ruleVersion, occurredAt, receivedAt, state | unique `(userId,captureId)`; partial unique provider identity `(userId,connectionId,externalEventId)` when present |
| `SourceReceipt` | userId, sourceKey, externalEventKey, disposition, processedAt, expiryAt | durable dedup key unique; retention covers bounded backfill |
| `ApplicationEvent` | id, userId, applicationId, captureEventId nullable, eventType, occurredAt, recordedAt, typed metadata, previousStage/newStage | append-only event history; unique causal key per applicable event |
| `ApplicationSnapshot` (P1) | applicationId, userId, jdText, jdSource (`EXTENSION_SELECTION`, `JSON_LD`, `EXTENSION_DOM`, `MANUAL`), jdCapturedAt, contentHash, sourceEventId nullable, revision | unique applicationId; owner-aware FK; plain text ≤25,000 characters; no list text; explicit replacement with revision check; cascade delete |
| `Conversation` | id, userId, connectionId, externalThreadId, lastMessageAt, version | unique `(userId, connectionId, externalThreadId)`; no raw message text |
| `ApplicationThread` | userId, applicationId, conversationId, associationState, evidenceEventId nullable | unique `(userId, applicationId, conversationId)`; indexed lookup by owner/conversation; multiple roles per conversation permitted; owner-aware relationships; never dedup by thread |
| `ConversationRequest` | id, userId, conversationId, applicationId nullable, requestKind (four v1 types in §10.1a), requestKey, originEventId, contactId nullable, state, actualDueAt/dueDate nullable, timezone, promisedDate nullable, resolutionEventId nullable, version | unique `(userId,conversationId,originEventId,requestKey)` causal key; stable non-content request identity distinguishes same-category requests; unresolved request may have unknown role; index owner/state/due; no raw mail; owner-aware ActionTask linkage |
| `ReviewItem` | userId, captureEventId, candidates, proposedChanges, reason, priority, state, version, resolvedAt | unique review per capture/proposal; pending index |
| `ActionTask` | id, userId, applicationId nullable, conversationRequestId nullable (Phase 2), type, dueAt or dueDate, timezone, state, generation, originEventId, policyKey, contactId nullable | index `(userId,state,dueAt)`, unique logical task key; dueDate queries and owner-aware request links supported |
| `NotificationOutbox` | id, userId, taskId nullable, generation, type, channel, dedupKey, scheduledAt, state, attempts, nextAttemptAt, leaseUntil, lastErrorCode, providerMessageId | unique dedupKey scoped to user; due/lease index |
| `NotificationDelivery` | id, userId, outboxId, attempt, attemptedAt, outcome, providerRef | minimal receipt log, no message body |
| `IntegrationConnection` | id, userId, kind, externalAccountKey, status, lastAttemptAt, lastSuccessAt, lastErrorCode, coverageStart, expiresAt | unique provider account per user, no silent overlap |
| `GmailConnection` | connectionId, encryptedRefreshToken, keyVersion, historyId, watchExpiresAt, syncGeneration, requestedGeneration, processedGeneration | one-to-one integration; encrypted secrets |
| `ExtensionInstallation` | connectionId, tokenHash, label, expiresAt, revokedAt | unique token hash; scoped actions |
| `TelegramBinding` | id, userId, owned connectionId, chatId/telegramUserId as strings, pairedAt, blockedAt | owner-aware FKs; unique active owner/chat/user identity; canonical status/generation from IntegrationConnection; privacy from User.settings |
| `Job` | type, userId/connectionId, payloadIds, dedupKey, state, attempts, runAfter, leaseUntil, fenceToken | durable retry; due index and unique coalescing key |
| `AutomationPreference` | userId, ruleKey, enabled, config | unique user/rule |
| `RecognitionRule` (P0 config or minimal persisted registry) | ruleKey, version, ownerScope, eventKind, validatedConfig, state, qualityGateRef | one active version per scope/key; versioned manually authored rules and disable switch; no learned candidates in v1 |
| `RuleFeedback` (P2 post-pilot only; no v1 migration) | proposed minimal structured correction reason, owner, rule version and event reference | no raw messages or cross-user learning; evaluate need/retention before implementation |
| `CompanyAlias` (P0) | userId, aliasKey, confirmedCompanyKey, confirmedAt | unique owner/alias; explicit confirmation; conflicting mappings reviewed |
| `CoverageGap` (minimal P0; detailed history P1) | userId, sourceKey, connectionId nullable, observedFrom, observedUntil nullable, reason, state | owner/source/state index; preserve unresolved gaps, no guessed missed counts; advanced merge/history deferred |
| `BotAction` | userId, owned bindingId, bindingGeneration, actionType, targetId, expectedVersion, expiresAt, consumedAt, minimal outcome receipt | cryptographically random capability; owner/binding/generation checks; transactionally persisted replay result |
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
| Existing conversation with one compatible application association, no conflicting role evidence | Strong contextual match; attach after validation |
| Same company + title + location + close dates, no stable ID | Candidate match; require confirmation |
| Similar company name or generic job title only | Weak candidate; never auto-merge |
| Conflicting requisition, location, employment type, or multiple active applications | Exception review |
| No reliable existing candidate and verified submission | New application |

Normalize casing, whitespace and known employer suffixes conservatively; retain original display values. Maintain company aliases only after confirmation. Never let generic recruiter domain or ATS domain alone imply employer identity. Do not collapse internships and full-time jobs, remote and onsite roles, or distinct requisitions with identical names. Job portal URLs may represent discovery, not successful application. Store provenance for every extracted field and prefer user-confirmed values over weaker evidence. For high-risk field disagreements, create an exception rather than overwriting.

**Normalization and matching details** (URL parameters that must be kept, company suffixes, role tokens) and the edge-case test list are in Appendix B.

## 10.1a Multi-role conversations and recruiter requests (P0)

A conversation is not an application. A recruiter can introduce another role in an existing thread. The same opening can also have multiple threads. `Conversation` is uniquely identified within one authorized mailbox; `ApplicationThread` is a many-to-many association, not an event identity. Use message ID for dedup; attach each message/event to the application attempt only when its own role/requisition/context is compatible. If there are several plausible applications or the recruiter changes the role, create a single urgent/nonurgent exception according to the content. Do not auto-attach to the first or most recent role. An event may stay at conversation level with unknown application until resolved; a confirmed association must not automatically relink older messages. Explicitly validate association state and same-user ownership.

Maintain four typed open requests in v1: `REPLY_REQUIRED` (availability, salary/notice period and other questions), `DOCUMENT_REQUIRED` (resume or requested documents), `ASSESSMENT_REQUIRED` (test/assignment) and `INTERVIEW_CONFIRMATION` (scheduling/confirmation). Offer deadlines, cancellation and rescheduling remain typed events/tasks; unknown actionable requests create urgent exceptions when appropriate, never disappear. Keep promised dates, no-follow-up preferences and observed responses. A message may create multiple requests with stable causal IDs. A reply resolves only the request supported by its own evidence, not every request in the thread. Ambiguous important requests can stay conversation-level. Preserve date precision; no invented deadlines. Apply changes transactionally with ownership, version checks and safe compensation. Advanced concurrent-correction UI/workflows are P1; basic stale-write rejection, transactional safety and concurrency regression tests are P0.

| Example | Expected behavior |
|---|---|
| Recruiter asks for resume and availability | Two typed requests or one grouped alert with both actions |
| Recruiter promises an update next week | Defer ordinary follow-up according to known/confirmed timeline; ambiguous date needs confirmation only if consequential |
| Recruiter introduces a different role | New candidate opportunity; never merge merely because thread matches |
| User replies about availability only | Resolve that request; keep resume request open if not confirmed |
| Recruiter says no follow-ups | Record contact/conversation restriction; cancel superseded reminders |

**Acceptance:** simulate multiple roles, two requests in one message, unrelated reply, late event and stale/concurrent writes; no false merge, lost request or automatic communication. Advanced concurrent-correction resolution UX is P1 and requires separate tests.

## 10.2 Application stages and separate action tasks

Suggested stage enum:

```text
SAVED | OUTREACH_SENT | APPLIED | IN_CONTACT | SCREENING | ASSESSMENT |
INTERVIEW | OFFER | ACCEPTED | JOINED | REJECTED | WITHDRAWN | CLOSED
```

Stages are a current summary derived from known events plus explicit corrections, not a rigid pipeline that all companies follow. `NO_REPLY` / `STALE` is a computed flag (age + last meaningful interaction), not proof of rejection. Interview rounds and repeated assessments are distinct events/tasks, not overwrites. An offer or rejection is attached immediately as important evidence; the user confirms consequential stage changes or closing. Suppress clearly inappropriate unanswered-outreach reminders while awaiting that decision; never suppress unrelated active requests. A bounce marks a contact/channel problem, not a rejected application. A template-created or unsent draft never becomes `OUTREACH_SENT`.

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

Review item states: `PENDING`, `APPROVED`, `REJECTED`, `SUPERSEDED`. Show the proposed action, evidence source, matched candidates and why uncertain. Allow confirm, correct fields, attach to another application, create new attempt, ignore and undo when safe. Urgent incomplete deadlines appear at the top of Today and can trigger a single minimal phone alert. Never auto-delete applications, auto-merge distinct existing records, auto-close uncertain jobs or auto-send messages. Make review decisions quick with keyboard shortcuts, mobile-friendly controls and safe Telegram actions (§12.1). Group multiple issues from the same evidence to avoid repeated prompts.

# 11. Opportunity Guardian and automation

## 11.1 Rules are the product, not AI

Implement a small deterministic trigger–condition–action engine using predefined, typed rules. Do not build a general no-code workflow builder. Each rule evaluates an event or current durable task, produces a proposed or committed task/event, and is versioned. Automation settings are per user. Event replay must not create repeated reminders.

| Trigger | Condition | Action |
|---|---|---|
| Confirmed application | No conflicting later event | Create follow-up/check-in task with policy and contact if known |
| Confirmed cold email | Relevant outreach, no meaningful response | Schedule follow-up |
| Follow-up actually sent | Unanswered count below user cap | Schedule next follow-up from real sent time |
| Meaningful response | Same application/compatible request context | Cancel only superseded unanswered reminders; create or resolve typed reply-required requests as appropriate |
| Recruiter requests availability, resume, documents or information | Specific request not already resolved | Create one durable request/task per distinct requirement; group alert |
| Recruiter promises an update | Reliable promised timeline | Defer relevant check-in, preserve actual date precision |
| Recruiter requests no follow-up | Applicable contact/conversation identified | Suppress corresponding reminders, retain evidence |
| Confirmed outbound response | Matches a specific open request | Resolve only supported requests, update relevant reminder generation |
| Assessment invitation | Deadline known | Create assessment task, alert and scheduled warnings |
| Interview invitation | Date/time confirmed | Create interview task and reminders; optional calendar export |
| Interview rescheduled | Event reliably matches existing appointment | Supersede old task and pending reminders; notify about change |
| Interview completed | Completion confirmed by user or reliable event; no promised decision timeline or user-provided follow-up date | Schedule post-interview check-in |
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

Commands: `/today`, `/followups`, `/interviews`, `/review`, `/status`, `/sync` (rate limited), `/capture` (minimal explicit input), `/help`. Daily briefing combines nonurgent reminders; urgent confirmed or ambiguous actionable events can notify individually. Use semantic keys to prevent duplicates when the same event enters through browser and Gmail. Routine successful capture is silent by default or summarized in an opt-in digest.

**Telegram as daily interaction layer (R23):** expose only server-approved actions, not arbitrary commands or full mailbox content. Actions are presented only if the current entity state permits them.

| Situation | Quick action(s) | Safety boundary |
|---|---|---|
| Simple new capture exception | Confirm suggested fields / ignore / open details | Only non-sensitive fields and one unambiguous proposal |
| Possible duplicate | Same opportunity / different opportunity / open review | Only attach the pending event when policy allows and user confirms; merging two existing records requires authenticated web review |
| Interview/assessment missing time | Confirm one clearly proposed date/time or open details | Never invent time or accept ambiguous timezone; complex correction on web |
| Reply/follow-up due | Prepare draft / already sent (explicit confirmation) / snooze / skip | Never send email; open authenticated compose helper or copy user-approved template; observed Gmail Sent resolves automatically where possible |
| Completed task | Done / snooze reminder | Actual deadline unchanged; warn if snooze exceeds it |
| Source failure | Reconnect / view gap / request bounded sync | OAuth and sensitive details stay on authenticated web |

Pairing, callback identity, expiry, version/generation and action consumption are checked atomically with the domain operation; replay returns the existing outcome or a stale-action message. Never trust a callback-provided user ID. Callback retry and Telegram message edits must not repeat business actions. Use transaction-aware domain entry points under one owner transaction, persist action outcomes, and perform Telegram acknowledgments/edits only after commit outside database locks. Deduplicate webhook update IDs; a disconnect/re-pair invalidates old binding generations and buttons. If generic privacy mode is enabled, send only a generic action label and a safe authenticated deep link where context would expose private data. Explicitly opted-in detail mode can show only minimal company/role and confirmed time. Terminal rejection/offer decisions, sensitive edits and destructive operations remain in authenticated dashboard. Do not auto-send recruiter messages, apply or accept offers. Measure the share of necessary interactions completed without visiting the dashboard (eventual target 90% of eligible low-risk interactions).

## 12.2 Reliable-enough background processing on free services

**Do not equate an installed extension, an in-memory interval, or a BullMQ queue with an always-on scheduler.** Free Render services can sleep after 15 minutes without inbound traffic [S12], so background work cannot depend solely on their uptime. Browser extension alarms run only under browser availability and may be delayed; they are not a replacement for server scheduling.

Candidate deployment: one small Cloudflare Worker Cron Trigger periodically calls a protected internal due-work endpoint on the Express service. Use a schedule based on actual quota/cold-start measurements and the required urgent-alert latency. The implemented Phase 2 configuration currently declares five minutes; the earlier 15–30-minute suggestion is not an approved production cadence. Phase 3 feasibility must validate or adjust the actual configured schedule and record the decision. Cloudflare supports Cron Triggers within plan limits [S13]. A run performs legitimate bounded due processing, not idle keep-alive pings. Confirm host policy, free quota and billing settings for all services; the architecture is conditional on an end-to-end spike in Phase 0. A single account's free instance-hours may already be consumed by other projects. Do not assume separate projects each get unlimited compute.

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

- Insert eligible outbox records atomically with task/review changes; enqueueing is not best-effort. Claim/recover leases with fencing, renew valid leases and bound attempts/terminal failures. Re-check owned task/review version, current recipient binding generation and preferences before sending. Release locks before provider I/O and fence result commits; reserve urgent-drain time ahead of sync backfill.
- Record provider accepted response and message ID; distinguish **queued**, **accepted by provider**, **failed**, **cancelled**. Accepted is not proof that a person saw the notification.
- External send + local database commit are not atomic. If Telegram accepts a message and the process crashes before recording the result, a retry may duplicate the alert. Do not promise exactly-once external delivery. Dedup keys, leases, conservative retry and reconciliation minimize duplicates; generation validation prevents stale tasks from sending where possible. A notification already delivered cannot be unsent reliably.
- Use delivery backoff, retry after provider throttling, attempt caps, durable error reason and user-visible degraded state. Do not send obsolete deadline reminders after expiry; send one overdue summary if appropriate. Never drop pending high-priority events merely because an interval was missed.
- On cancellation/reschedule, update pending outbox records atomically; if old alert already arrived, send a correction when relevant.

## 12.4 Independent failure watchdog (R28, optional; two-hour Phase 0 time-box)

The primary scheduler cannot reliably report its own outage. Spend at most two hours in Phase 0 checking a second independently scheduled monitor in a different failure domain/provider at verified ₹0. This is optional: deploy only if a simple solution passes the spike and fits the schedule. Otherwise defer until after the pilot, record **no remote-alert guarantee**, and use native phone calendar reminders for interviews and other known deadlines alongside existing portal/email alerts. Ordinary heartbeat, stale sync warnings, overdue recovery and failure visibility remain mandatory. It must not be the same sleeping API process or the same primary scheduler cron. No mandatory new paid service. A separate monitor calls a narrowly scoped, authenticated health-summary endpoint with bounded timeout; checks last successful drain/heartbeat, oldest urgent outbox age, scheduler delay and coarse integration failures. Never expose user records, email content, secrets or contact details. Keep monitoring credentials separate from scheduler credentials and permit only read access to redacted health. A direct watchdog-to-Telegram operator alert path must not rely on the failing API/outbox; use independently configured secret and a consenting operator chat, minimal generic text. Do not duplicate personal alerts or disclose friends' recruitment data to the operator.

Store watchdog dedup/cooldown and recovery state independently of the primary service where feasible. Alert on repeated missed expected intervals or critical backlog beyond calibrated limits; distinguish API unreachable, stale heartbeat, failed delivery and monitor unknown. Suppress storming during outage; send one recovery notice. Monitor health itself has a last-observed timestamp, not a proof of availability. Test by stopping primary scheduler, failing API/DB, and disabling the monitor. If both fail or Telegram is unavailable, no guarantee of remote alert exists. If separate infrastructure cannot be verified free/reliable, mark watchdog unavailable, retain ordinary heartbeat checks and native calendar/portal/Gmail alerts, and do not claim continuous monitoring. Avoid artificial keep-alive pings: probes check actual health and must comply with provider terms.

# 13. API and UI specification

## 13.1 API contract

All APIs versioned `/api/v1`. Use Zod validation, consistent errors, bounded pagination, rate limits and request IDs. Authenticated user identity comes from session or scoped credential. Return `404` for other-user resources; `409` for stale decisions/version conflicts, `422` for invalid domain transitions, `429` for throttling, `503` for recoverable infrastructure unavailability. Return `202` only after durable acceptance of async work. Do not mark capture synced before acknowledgement.

| Method / route (relative to `/api/v1`) | Purpose |
|---|---|
| `POST /auth/invite/accept`, `/auth/login`, `/auth/logout` | Invite-only access and revocable session |
| `GET /me`, `PATCH /me/preferences` | Account and reminder settings |
| `GET /applications`, `GET /applications/:id` | Filtered list and timeline |
| `GET /applications/:id/snapshot` | Load the single saved JD on explicit request; no version-list endpoint in v1 (P1) |
| `PUT /applications/:id/snapshot` | Explicit permitted save/replacement, owner and expected revision checks (P1) |
| `GET /applications/:id/conversations`, `GET /requests` | Owner-scoped associations and open recruiter requests |
| `POST /requests/:id/resolve` | Explicit selected-request resolution with expected version; atomically reconcile only its task/reminder generation |
| `PATCH /requests/:id/timing` | Owner/CSRF/version-checked confirmation of an exact instant or calendar deadline; reconcile the existing task without resolving the request |
| `GET /coverage` | Owner-scoped capability, health and known gap summary |
| `POST /applications`, `PATCH /applications/:id` | Explicit manual creation/correction |
| `POST /applications/:id/archive` | Explicit archive; preserve history |
| `POST /applications/:id/events` | User-confirmed event (e.g. interview completed) |
| `GET /applications/:id/touchpoints`, `/contacts` | Cross-channel evidence, contact management |
| `POST /capture` | User-initiated structured capture / preview |
| `POST /extension/capture` | Scoped installation token; durable idempotent ingestion. Accepts optional user-approved JD fields (`jdText` up to 25,000 characters, `jdSource`) and identity fields (`location`, `salaryText`); save JD only in the snapshot table when identity is resolved, otherwise omit it and offer explicit save later; returns duplicate warning. JD is not stored in general event payloads or durable jobs |
| `POST /integrations/extension/pairing` | Session + CSRF issuance of a ten-minute single-use pairing code |
| `POST /extension/pair`, `GET /integrations/extension` | Redeem pairing code and inspect owned installations |
| `GET /extension/status` | Bearer-authenticated self-installation status only |
| `DELETE /integrations/extension/:id` | Revoke token |
| `GET /review`, `POST /review/:id/resolve` | Resolve exception with expected version |
| `POST /audit/:id/undo` | Safe version-aware compensation |
| `GET /today`, `GET /tasks` | Due, upcoming, overdue and uncertain actions |
| `POST /tasks/:id/done`, `/snooze`, `/cancel` | Idempotent user actions |
| `GET /integrations`, `GET /integrations/gmail/status` | Coverage and health |
| `POST /integrations/gmail/connect`, `GET /integrations/gmail/callback` | Authenticated + CSRF-protected connect initiation; owner/session-bound single-use OAuth callback |
| `POST /integrations/gmail/:id/sync` | Request bounded reconciliation |
| `DELETE /integrations/gmail/:id` | Disconnect and revoke |
| `POST /webhooks/gmail/pubsub` | Authenticated push; durable ack |
| `POST /integrations/telegram/pair`, `/disconnect` | Pair/unpair bot |
| `POST /webhooks/telegram` | Validate secret and bound chat/user |
| `GET /notifications`, `POST /notifications/:id/read` | In-app alert history |
| `GET /analytics/channels` | Basic counts by channel/stage (P1); funnel/cohort endpoints P2 after pilot |
| `POST /templates/render` | Render draft locally/server; never send |
| `GET /tasks/:id/calendar.ics` | Confirmed date export |
| `POST /imports/csv/preview`, `/commit` | Bounded import with review |
| `GET /account/export`, `DELETE /account` | Export/delete with reauthentication |
| `GET /health`, `/ready` | Coarse public liveness/readiness; no personal or secret data |
| `POST /internal/jobs/tick` | Scheduler-only credential; bounded drain |
| `GET /internal/monitor/health` | Optional watchdog only if proven; separate read-only credential, coarse aggregate health, no private records |
| `GET /recognition/rules`, `POST /recognition/rules/:id/disable` | Inspect and disable rules; activation only via validated owner/admin workflow, not arbitrary code upload |

The listed routes are a design catalog; implement only phase-required routes, not every route upfront. Webhooks are not session-authenticated, but must validate provider authentication independently. Session state-changing routes require CSRF protections. Paginated cursor binds filter/order and stable tie-breaker. No open registration endpoint.

## 13.2 Main navigation

**Today** (default) | Applications | Review | Analytics | Settings. A capture button available globally. Integration health, source coverage and pending count visible on Today. Dedicated Coverage view expands capabilities, gaps and recovery actions without requiring routine visits.

- **Today:** prioritize urgent confirmed deadlines, reply-required tasks, ambiguous urgent events, follow-ups and upcoming appointments; show alert and sync health, not vanity charts. Always show date/time zone and source freshness. An empty state with a disconnected source says coverage is incomplete.
- **Applications:** a filterable, searchable **table first** (it scales to 100 to 250+ rows; a Kanban board is deferred beyond version 1) with company, role, stage, last meaningful event, next action and channels. The detail page has the chronological event history, contacts, source references, editable fields, tasks and a **Job description** tab with the single permitted saved snapshot, and a conversation/request section showing pending actions. Distinguish saved opportunities from actual submissions and outreach.
- **Review:** exception-only list, confirm/merge/correct/ignore with evidence and candidate choices; urgent first; group related corrections and expose safe quick actions in Telegram. Support undo only where version permits.
- **Analytics:** basic counts by channel/stage first (P1). Meaningful-response and interview conversion, cohorts and richer breakdowns are P2 unless the pilot supports them; keep channel dimensions distinct. Small samples must be labeled; no causal claims about channel effectiveness.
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
- **Enforced by tests, not only by intent:** a static check fails the build if any code calls a Gmail send method (`messages.send`, `drafts.send`); another fails if a log statement references message body, subject or snippet fields; schema/fixture and persistence scans verify no raw email content is retained; permitted user-saved JD text is stored only via the dedicated snapshot path in §5.5, never imported raw email content. The adversarial suite covers the scheduler endpoint (wrong, missing or replayed credentials), extension payloads (forged, oversized, wrong token) and saved job-description text (oversized, containing script).

## 14.2 Data minimization and retention

| Data | Proposed handling |
|---|---|
| Raw email body, subject, snippet, attachments | Process only necessary authorized text transiently; do not persist in DB, queues, logs, analytics, crash reports or external AI |
| Parsed company/role/date/status, contact reference | Store necessary validated structured fields; these can still be personal data |
| User notes and templates | Store user-authored text; clearly distinguish from imported raw mail |
| Selected JD snapshot | Explicitly approved permitted plain text, one per application, separate table, export/delete; no raw email archive; versions P2 |
| Conversation requests and confirmed aliases | Minimal structured fields, owner-only scope, bounded retention; no raw quoted history. Adaptive feedback P2 after pilot |
| Watchdog health | Coarse aggregate status only; no user/company/recruiter details, separate credentials and minimal retention |
| Provider message/thread IDs, capture receipts | Store minimal IDs for matching/dedup within configured retention and backfill horizon |
| Pending exceptions | Keep minimal structured fields; do not expire urgent unresolved actions silently; warn before retention cleanup |
| Resolved review / audit / delivery metadata | Proposed 90 days configurable; keep important event history and minimal dedup separately |
| Job/task data | Only IDs and typed minimal payload; no raw message text |
| Local extension queue | Minimal structured capture, bounded retention and deletion on sign-out/revoke where possible |
| Backup | Encrypted owner-controlled export, separate per user; expire according to documented policy |

If an email is unavailable later, show extracted evidence and uncertainty instead of pretending it can be recovered. An optional "open source" link must use authorized provider routing and avoid exposing tokens. No telemetry containing recruiter content or personal data. Privacy settings state what gets read, stored, sent to Telegram and retained. Private use does not eliminate the need for consent and data handling obligations.

## 14.3 AI policy: no paid or private-message LLM dependency

`AI_ENABLED=false` by default. Rules, date parsing, matching, templates, SQL aggregation and action scheduling cover the core workflow. Unrecognized cases route to review. Never send raw or sensitive recruiter messages, resumes, meeting links, subject lines or snippets to unpaid Gemini/Groq or any external AI service without a valid policy basis, consent and verified permitted data handling. Redaction of a few identifiers is not necessarily anonymization. If later experimenting with a local classifier or truly non-personal synthetic examples, keep validation, quotas, kill switch and review; correction-driven recognition (§8.4) is deferred P2 after pilot; v1 rules are deterministic and confirmed aliases are owner-scoped; model output has no direct database-write or send authority. Any optional model costs must stay zero with no automatic paid fallback. Do not force AI/RAG into this personal tool just to fill resume keywords. This replaces the Gemini or Groq fallback on subjects and snippets that the earlier tracker plan proposed. Free-tier provider terms may allow reuse of submitted content **(verify)**, so private messages stay off external AI. PrepStack's model-fallback pattern is not reused here unless a later experiment passes a written policy review.

# 15. Zero-cost deployment and operations

## 15.1 Budget contract

| Service | Proposed use | ₹0 condition / risk |
|---|---|---|
| Render free web service | Single Express + static SPA | Confirm shared instance-hour/bandwidth limits, cold starts and current policy; no dedicated paid worker |
| Neon free PostgreSQL | Application data + jobs + outbox | Check storage, compute, connection, branch and recovery allowances; connection pooling |
| Cloudflare Workers free | Actual scheduled due-work dispatch | Check cron/request/CPU quotas; no paid plan or automatic upgrade |
| Independent watchdog candidate (different scheduler/provider) | Coarse health check and direct operator alert | Verify independent execution, quotas, secrets and zero-cost terms; otherwise disable and disclose limitation |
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
WATCHDOG_ENABLED=false
WATCHDOG_READ_SECRET=
AI_ENABLED=false
MAX_JOBS_PER_TICK=10
MAX_SYNC_MESSAGES_PER_RUN=100
```

Tune batch caps after measurements; not claimed provider quotas. Keep secrets out of repo, extension bundle and client build. Worker stores only dispatcher credential, not user tokens. Do not expose private APIs through health checks.

## 15.3 Operational dashboard and recovery

Show per source: connection status, last successful sync/capture, pending/failed counts, scope/coverage, watch expiry and reconnect status. Scheduler: last run, oldest due task delay, job/outbox backlog and failure counts. Logs: event IDs and durations, not private content. Add alerts on stale scheduler heartbeat, broken sync, failed urgent notifications, database outage when possible; a down system may be unable to alert about its own outage, so show the last observed heartbeat on return and retain independent calendar/portal reminders. Manual `sync now`, bounded retry and export available. Optional independent watchdog (§12.4) only if the two-hour Phase 0 spike proves feasibility and schedule permits; otherwise no remote-alert guarantee and native phone calendar reminders. Prioritize urgent notification dispatch and time-sensitive sync requests over analytics/backfill, with bounded fair batches so routine work is not starved. Test actual delay under concurrent load.

Automate grouped health summaries, quota warnings and safe retries where possible. Review unresolved failures and adapter changes when alerted, reconnect as needed, and periodically check free quotas and DB size; export encrypted backup; verify restoration periodically; review reminder correctness. Do not claim full backup recovery until restore tested. Test cold boot, long idle, browser closed, connectivity interruption and token expiration. If quotas run out, stop expensive ingestion safely and preserve task data; do not trigger paid tier.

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

Additional regression cases (v4.2 scope):

| Scenario | Expected result |
|---|---|
| New Gmail push arrives while an existing sync job is running | New request generation remains pending; no lost wake-up or stale cursor |
| One conversation mentions two roles | Message-specific match or exception; no automatic reassignment of older events |
| Recruiter requests two things; one reply addresses only one | Only matching request resolved, remaining request stays open |
| New manually authored or changed recognition rule | Remains shadow-only until independent validation and activation; adaptive candidate generation is a P2 test, not v1 work |
| Rule precision degrades or false merge occurs | Disable offending auto-commit path; preserve receipts, create safe correction/compensation, alert operator/user as appropriate |
| User repeats same correction on same confirmed alias | Reuse authorized owner-scoped association without cross-user leakage |
| Expired, forged or repeated bot action; same action simultaneously on web | Reject or one idempotent outcome; no stale mutation |
| Telegram reports routine capture success repeatedly | Silent or one opted-in digest; urgent actions unaffected |
| JD update, duplicate text, oversized text, unapproved raw email | Explicit replacement or no-op; stale update rejected; one snapshot; reject prohibited content, enforce size and export/delete |
| Primary scheduler stops or API unreachable | Independent monitor raises minimal alert if available; no claim of monitoring if disabled |
| Important email has unknown sender and no known thread | Evaluate permitted relevance signals and surface plausible important exception; do not rely on a strict domain allowlist |
| Capture source is active but has an unobservable period | Separate health from capability; explicit gap, no fabricated count |
| Heavy backfill competes with due deadline | Urgent work prioritized within bounded drain; remaining work durable |

## 16.3 Pilot release gates

- [ ] At least one real validated capture source works with minimal typing; if browser capture is enabled, test an actual supported page and unsupported-page fallback.
- [ ] A known Gmail confirmation and reply in the same thread are captured separately, if Gmail has been enabled under its applicable policies.
- [ ] Where two independent permitted sources are enabled, they converge on the same opportunity without losing history; otherwise test convergence with fixtures and disclose the single-source limitation.
- [ ] If the P1 snapshot feature is shipped, saved JD remains readable after the posting is gone and no list response contains it.
- [ ] Confirmed application, follow-up, interview and assessment each create appropriate action tasks.
- [ ] For a remote-alert release, a scheduled Telegram reminder is received on a phone with website and browser closed, and a missed run is recovered; verify actual cold-start behavior. If infeasible at ₹0, do not claim remote readiness: explicitly label degraded personal use and retain native phone calendar reminders.
- [ ] An interrupted sync produces a visible warning instead of implying an empty inbox.
- [ ] Automated high-confidence captures pass the risk-specific gates in §16.4 before auto-commit is enabled. The exception path works for unknowns; a rule can be disabled independently.
- [ ] Isolation, transaction rollback, revocation, deletion, backup restore and secret scans pass.
- [ ] All deployed services have confirmed zero-cost configurations and a documented disable/fallback path if limits are hit.
- [ ] Routine successful captures need no dashboard approval; simple exception/task actions work safely from Telegram, including stale and replayed buttons.
- [ ] Coverage states and independently sampled overall/source-specific capture rates are visible; an unsupported source cannot appear as fully covered.
- [ ] Multi-role conversation, partial request resolution, rule disable and single JD snapshot tests pass where enabled; advanced workflows and JD history are deferred.
- [ ] Independent watchdog outage test passes if enabled; otherwise its unavailable status and alternative native alerts are explicitly documented.

If a gate fails, keep the affected integration in dry-run/disabled mode and disclose the limitation. Optional features are gated only if shipped; core security and integrity always apply. Do not postpone core security until the end of development.

## 16.4 Risk-specific automation gates (P0)

The target metrics in §18 are product goals, not authorization to automate. Validate each rule version and event type separately. Use an independent labelled holdout (not the examples used to tune the rule), negative/edge-case fixtures and a consented shadow run on actual sources. A small starting set of 30–50 messages across all types is useful for finding gaps but cannot establish 99% precision for each rule. Record sample counts, errors, source mix, measured precision/recall and limitations; if evidence is sparse, keep the rule in review mode. Expand coverage through measured improvements, not lower safety thresholds.

| Risk class | Automatic behavior and required gate |
|---|---|
| Routine reversible event (receipt, verified submission, known outreach) | Strong evidence + stable identity, no conflict, passing fixtures and shadow pilot; eventual 99%+ measured trusted-update precision; any material failure is reviewed |
| Important action detection (reply, interview, assessment, offer) | Prioritize recall; aim 98%+ on supported sources; plausible unknowns get urgent review even when date/identity cannot be extracted |
| Cross-source association | Strong verified identity/compatible attempt and no competing role; zero observed false auto-links in evaluated cases, negative fixtures must pass; weak matches reviewed; never auto-merge existing records |
| Actual deadline/date/time | Exact validated source evidence, timezone and precision; no inferred exact timestamp; zero observed incorrect confirmed dates in evaluated critical cases; otherwise request confirmation and alert without guessed time |
| Terminal stage, destructive change, external send | Evidence may be attached automatically, but explicit user decision required for terminal closure/merge/deletion and all external communication; no metric can authorize bypass |

For manually authored deterministic rules (P0), rule lifecycle: `DRAFT → SHADOW → ACTIVE → DISABLED` (activation recorded with evaluation and owner/scope). A changed parser/template/threshold starts a new version in shadow. Each version has a disable switch. Any incorrect confirmed deadline or false automatic link disables the implicated auto-action immediately, preserves the evidence, surfaces affected records for version-aware correction and prevents unsafe reminders; investigate before reactivation. Track errors per rule, not just global average. Keep already observed important evidence visible. Fix issues with compensating events/undo, not broad destructive replays. Do not promote a rule merely because a single pilot had zero errors. Automated candidate generation and feedback-driven learning are P2 after pilot (§8.4); the gate table above remains mandatory for all active rules.

# 17. Canonical implementation roadmap

**This is the only current execution order.** Build a useful automation-first vertical slice. The phase gates, not a fixed duration, determine readiness. Dates control optional scope, not quality or safety. Reuse tested patterns from InForge only after adapting them to the privacy and durable-job contract.

**Default order:** 0 → 1 → 2 (Gmail) → 3 (Guardian/Telegram) → 4 (desktop) → 5 (mobile) → 6 (reconciliation) → 7 (basic analytics/outreach) → 8 (pilot/hardening). If Gmail is unavailable or desktop yields better permitted coverage, swap the relevant capture work and record the decision. Phase 3 can begin once core contracts stabilize. Defer optional channels and analytics until the phone-alert path works. Keep normal application activity and native alerts active.

**Time budget:** 30–41 focused blocks (one block = one focused workday; 5 days/week), about 7–9 calendar weeks including a modest buffer. Re-estimate after Phase 0, particularly Phases 1–3. The 7–14-day real-use pilot observation is separate from coding blocks and may overlap late work only after readiness gates pass. Optional P2 features are excluded from this estimate.

| Week (approximate) | Work / expected outcome |
|---|---|
| 1 | Phase 0 capped at 3–4 days; start Phase 1 |
| 2 | Core capture, security, transaction tests; checkpoint 1 |
| 3 | Gmail or first permitted adapter; deterministic rules and shadow tests |
| 4 | Guardian, durable scheduler and Telegram; integrate first adapter |
| 5 | Complete capture-to-phone vertical slice, controlled failure tests; checkpoint 2 |
| 6 | Desktop capture and single JD snapshot if capacity permits |
| 7 | Quick mobile capture, reconciliation and basic coverage fixes |
| 8 | Basic counts/outreach only if time remains; hardening and pilot readiness; checkpoint 3 |
| 9 (buffer) | Resolve essential defects and complete remaining release gates; invite consenting friends if safe |
| 9–10 (indicative) | Review 7–14 days of real pilot observations; re-estimate if start slips |

If a checkpoint slips by more than one week, stop adding scope, use §17.1, and record the revised dates and fallback in DEVLOG. No unsafe release or forced public launch.

## Phase 0 — Validate capture and background feasibility (time-boxed: 3–4 focused days)

Goal: resolve highest-impact uncertainties; unresolved items receive a documented safe fallback, not an extension.

- [ ] Inventory actual channels and most frequent portals; check accessible confirmation emails, terms and permitted extension/API signals. Update capability registry and §1.6; keep unauthorized browser observation disabled.
- [ ] Collect a small consented sanitized labelled sample (aim 30–50 if available, not a mandatory count). Include confirmations, outreach, replies, interviews, assessments, offers/rejections, noise, unknown senders, multi-role and ambiguous dates. Reserve independent holdout examples; sparse types stay in review. No raw private email in repo.
- [ ] Compare metadata-only vs read-only Gmail against the sample; verify actual Google project eligibility, scope/consent, token expiry and Pub/Sub billing requirements together. If not resolved, choose permitted polling or disable Gmail and use desktop/assisted capture. Never broaden access without consent.
- [ ] Prototype permitted MV3 quick capture on a test page; verify upload, stable receipt, retry and offline persistence. Record browser/source limitations.
- [ ] Test scheduler candidates (Cloudflare cron, GitHub Actions cron, cron-job.org as feasible); verify quotas, cold start, policy, billing and protected tick. Pair a private Telegram test chat and exercise scheduler → durable due task → phone reminder with browser closed.
- [ ] Optional watchdog: spend at most two hours inside the cap; verify a separate free monitor/direct generic alert or defer it and record no remote-alert guarantee. Retain native phone calendar reminders for interviews.
- [ ] Record channel inventory, small manual-effort baseline, Gmail-first/desktop-first choice, scope, scheduler, Telegram, zero-cost decisions and fallbacks in `docs/DEVLOG.md`. No independent full coverage audit until Phase 8.

**Deliverable / gate:** one minimal capture and one controlled off-browser reminder tested where feasible; unresolved paths receive written fallbacks (assisted capture, disabled Gmail, native phone calendar alerts, etc.), not extra Phase 0 time. Never label an untested or failed path ready. Proceed with safe independent components; a failed remote path cannot pass the remote-alert checkpoint.

## Phase 1 — Core event and tracking infrastructure (5–7 focused blocks)

**Status: Complete — 2026-12-13.** Verified PostgreSQL concurrency/rollback/isolation and the browser invite, capture, review, task, undo, and JSON-download flow; see `docs/phases/PHASE_1_PLAN.md` and `docs/DEVLOG.md` for evidence.

Dependencies: Phase 0 decisions. Goal: one durable data model shared by all adapters, rather than separate tracker logic for every source.

- [x] Create repo, lint/build scripts, CI, validated config, error handler and health/readiness endpoints.
- [x] Implement invite-only authentication and revocable session, tenant-aware schema, ownership checks and test helper for two users.
- [x] Migrate minimum tables: User/Invite/Session, Application, Contact/ApplicationContact, Touchpoint, CaptureEvent/SourceReceipt, ApplicationEvent, ReviewItem, ActionTask, Job, NotificationOutbox, AuditLog.
- [x] Implement common capture contract, explicit user-confirmed application creation, normalization, provider identity and request idempotency.
- [x] Implement `normalizeUrl`, `normalizeCompany` and role-token utilities with fixtures (Appendix B): strip only known tracking parameters and keep job-id parameters such as `gh_jid` and `jobId`.
- [x] Make the state check and every write of a review or capture decision happen in **one transaction**, so a crash can never leave an item claimed but unprocessed.
- [x] Add the static checks from section 14.1 to CI (no Gmail send call, no content fields in logs).
- [x] Implement strong/weak matching, transactional review/capture commit and version-aware undo; pure lifecycle reducer.
- [x] Implement minimum Today, application detail, timeline, tasks and review UI, not polished analytics.
- [x] Add user correction, export/delete baseline and integration-independent behavior.

Files/modules: `server/modules/{auth,capture,matching,applications,lifecycle,review,tasks}`, migrations, shared schemas, `client/features/{today,applications,review}`. Endpoints: invite/login/me, capture, applications, review resolve, task actions, export/delete.

- [x] Add minimal owner-scoped source status/gap and four-request contracts; prepare manually authored recognition-rule lifecycle and risk gates; no adaptive feedback schema. Implement source receipt and application attempt identity separately.
- [x] Define typed BotAction contracts with expected version/generation for future safe quick actions.

**Gate:** concurrent captures and transaction rollback pass against real Postgres; a confirmed capture creates a timeline and task; user isolation tests pass. No reliance on Gmail.

## Phase 2 — Independent Gmail Sync (5–7 focused blocks)

**Status:** All six subphases are implemented; local audit corrections verified on 2026-12-14 (99 backend tests, zero skips). Live Google mailbox validation and deployed browser-independent scheduling remain open release gates. See [PHASE_2_PLAN.md](../phases/PHASE_2_PLAN.md).

Dependencies: Phase 1; Guardian integration completes in Phase 3; approved zero-cost OAuth/push path. Goal: automatically capture relevant sent/inbound recruitment communications, including when Chrome is closed.

- [ ] Configure authorized OAuth test/limited-audience users, minimal read-only scope, encrypted token vault, revocation, expiry and reconnect UI.
- [ ] Implement initial bounded sync, message-level dedup, sent outreach detection and rule parser based on real fixtures.
- [x] Define and test parser-classification → capture/lifecycle/request mapping, backward-compatible rule/date metadata, token-free exports, causal request/task links and receipt retention covering recovery. Manual ingestion remains manual-only.
- [x] Migrate Conversation, ApplicationThread (many-to-many) and ConversationRequest; link each message by compatible role/attempt evidence. De-duplicate by message id, never by thread id.
- [x] Add authenticated Pub/Sub receiver if budget/policy allow, durable coalesced sync job, watch renewal and periodic reconciliation. If push is unavailable, use approved bounded sync and clearly label freshness.
- [ ] Deliver the minimum protected sync tick, leases/fencing, heartbeat and approved zero-cost scheduled trigger in 2.3 so reconciliation/watch renewal do not wait for Phase 3. Test duplicate/replayed ticks, missed runs and browser-closed sync; disclose unavailable remote execution without claiming independent readiness.
- [x] Implement per-mailbox concurrency fencing, safe paginated cursor commits, bounded backfill, retry/dead-letter state and gap warning.
- [x] Add reply, assessment, interview, rejection, bounce and offer handling; distinguish automatic receipts and OOO from meaningful recruiter replies.
- [x] Persist extracted events, four typed open request categories, promised dates and urgent exceptions; Phase 3 connects these durable events to phone alerts.
- [x] Dry-run on labelled samples, measure coverage and precision, enable only trusted automatic rules after evaluation.
- [ ] Run real-account smoke tests with your consent; test expired OAuth, revoked permissions, missed push, cursor 404, duplicate delivery and no raw message persistence.

Files: `server/src/modules/integrations/gmail/`, parser rules, webhook auth, jobs, integration status UI. Endpoints: connect/callback/status/sync/disconnect/pubsub.

- [x] Implement requested/processed sync generations; test a push arriving during processing, initial snapshot/history overlap and partial recovery gaps.
- [x] Exercise unknown senders, multiple roles in one thread, partial replies and exact/ambiguous dates; apply risk-specific shadow gates before activation.
- [x] Expose bounded request/conversation reads, version-checked request resolution, scoped rule inspection/disable, privacy/consent explanations and accurate remote-revocation failure states. Verify initial snapshot/history overlap, same-thread distinct events and fixture extension/Gmail convergence.

The Phase 2 breakdown remains exactly six subphases (2.1–2.6). Use the API methods/paths in §13.1; implementation does not establish that all readiness gates have passed. Safe cross-source evidence attachment is distinct from merging existing records; offer detection is distinct from user acceptance.

**Gate:** if enabled, independently capture sent outreach, an incoming confirmation and a distinct reply/assessment/interview event in an approved mailbox (controlled real-account test or observed real event; unavailable types remain in review). Match a fixture extension capture and repeat with the real extension in Phase 4. If Gmail is unavailable, disable it, document the gap and use the validated alternative; Gmail disabled/disconnected must leave other features functioning.

## Phase 3 — Guardian and notification engine (5–7 focused blocks)

Dependencies: Phase 1 and the implemented Phase 2 job/capture contracts; local development does not require live Gmail. Goal: actually receive useful reminders, not just see due dates on a website. The detailed plan remains exactly six subphases (3.1–3.6): [PHASE_3_PLAN.md](../phases/PHASE_3_PLAN.md). Remote readiness remains gated on real hosting, bot pairing and controlled phone receipt.

- [ ] Implement typed task rules for cold outreach, portal check-in, recruiter response, assessment, interview, reschedule/cancel and offer deadlines.
- [ ] Add timezone/quiet hours, preference settings, priority ordering, confirmed versus ambiguous dates, snooze versus actual due date.
- [ ] Reuse the Phase 2 sync runner's job claim/lease/retry and protected tick when available, adding notification outbox dispatch, semantic dedup keys and task-generation checks. If Gmail was disabled and no runner shipped, implement the same minimum runner here rather than introducing a separate scheduler design.
- [ ] Secure bot pairing, webhook/callback validation, `/today`, `/followups`, `/status`, `/review`, safe exception and task actions with expiry, owner/version checks and replay protection.
- [ ] Extend the external trigger/protected tick from Phase 2 for notification work, or integrate the approved scheduler here when not previously shipped; retain bounded processing, catch-up, heartbeat and degraded status.
- [ ] Implement concise urgent alerts and optional daily briefing. Do not send recruiter messages.
- [ ] Test closed browser, missed schedules, reschedule race, 429, duplicate deliveries, expired leases and stale alerts.

Files: `server/src/modules/{tasks,notifications,integrations/telegram}`, `server/src/jobs/`, `scheduler/`, Today/settings UI. Endpoints: task actions, notifications, bot pair/webhook, internal tick.

- [ ] Add conversation request resolution, promise/opt-out policies, grouped urgent actions and silent routine captures; verify no unnecessary dashboard approval.
- [ ] Make capability, health and current gaps visible in Today and `/status` before the first personal release. Configure optional independent watchdog only if the two-hour Phase 0 spike proved feasibility and the schedule permits; otherwise record no remote-alert guarantee and use native phone calendar reminders. Keep primary heartbeat and recovery tests.
- [ ] Prioritize urgent outbox/sync work over backfill; test backlog and cross-source alert dedup.

**Gate:** for remote-ready release, receive synthetic and controlled real follow-up/deadline reminders on phone while dashboard and browser are closed; acknowledgement and snooze work; no stale generation dispatched intentionally. Publish observed latency and limits. If unavailable at ₹0, document degraded personal-only use and native calendar fallback; remote checkpoint remains unmet.

**Earliest useful personal remote-alert release:** Phases 0, 1, 3 and at least one validated capture adapter (default Phase 2 Gmail; otherwise Phase 4 desktop) pass their applicable gates. A degraded local-only trial is not remote readiness. Keep existing notification channels on; only claim tested coverage and delivery.

## Phase 4 — Desktop capture engine (3–5 focused blocks)

Detailed implementation and popup-state plan: [PHASE_4_PLAN.md](../phases/PHASE_4_PLAN.md). Six subphases are defined; 4.1 and 4.2 are locally verified, including actual unpacked Edge pairing and fixture captures. The owner chose assisted capture for seven portals (manual fields plus URL; no real-site reading/automatic observation). Queue and capability implementation passed automated checks; native 0.2.0 reload/queue/restart verification remains open. The owner included the single P1 snapshot: paste-only workspace/popup saving, verified in 4.5. Full regression, desktop/mobile workspace checks and local packaging passed in 4.6; native pairing, capture/JD and queue/worker recovery passed; full browser restart and remaining fault/Review gates remain open.

Dependencies: Phase 1. Goal: reduce actual logging effort on the job sites you use.

- [x] Extension token pairing, revocation, scope checks and rate limits (4.1).
- [x] Generic user-initiated capture on the permitted local synthetic fixture, with Saved versus Applied choice and editable extracted fields; real portals remain gated by 4.4.
- [x] **Single saved job-description snapshot (P1, §5.5; paste-only delivery):** one-row `ApplicationSnapshot` migration, extraction priority tests, plain-text conversion, popup indicator/clear, `GET`/`PUT /applications/:id/snapshot`, explicit replacement with revision check, XSS/size/export/delete tests. No versions or diffs in v1.
- [x] Start with the owned-fixture reader; deliver an exact-host capability registry and assisted fallback for seven portals, with synthetic state fixtures (4.4). No real portal reader is enabled.
- [x] Ship the owner-selected assisted capture mode honestly: seven manual portal entries, explicit Saved/Applied and no automatic observation. Automatic adapters/permission opt-in remain deferred.
- [x] Implement persistent bounded queue, immutable capture UUIDs, receipts, retries, offline/error status, export/discard and ownership fencing (4.3). Automated checks pass; native offline/restart verification is still an open gate.
- [x] Duplicate receipts and manual fallback without page injection; no repeated dashboard approval for unambiguous user-confirmed captures.
- [ ] Unpacked installation/update instructions for yourself and friends; test after Chrome restart.

Files: `extension/manifest.json`, `background/`, `adapters/`, `capture/`, `popup/`, `platform-capabilities.json`; extension pair/capture/status endpoints.

- [ ] Connect adapter availability to coverage states and gap notifications. Repeat actual cross-source concurrent matching with Gmail if enabled.

**Gate:** capture a real allowed-site submission or user-confirmed application with minimal typing; repeated capture, failed submission and backend outage behave correctly. Unsupported source does not produce a fake success.

## Phase 5 — Mobile and alternative capture (2–3 focused blocks)

Dependencies: core capture pipeline. Goal: close the desktop/email gaps without unauthorized access.

- [ ] Mobile-first quick paste for WhatsApp, LinkedIn messages, referrals, calls and other sources; parse and confirm only missing fields.
- [ ] Optional P1 installable PWA and supported Android share target if time remains; test actual device and fallback to copy/paste.
- [ ] Telegram `/capture` with explicit minimal input and confirmation; no private conversation scraping.
- [ ] Optional P1 CSV import with preview and duplicate review; mandatory account export is separate.
- [ ] Optional P1 confirmed calendar ICS export; native calendar reminders remain the fallback even without ICS; stable identifiers and documented rescheduling limits.
- [ ] Add browser-side desktop capture status alerts only if useful.

Files: PWA manifest/share handling, `capture` adapters, bot commands, import and ICS modules. Endpoints: capture preview/commit, CSV import, calendar export.

- [ ] Measure taps and time from share/paste to durable receipt; support user-pasted permitted JD text in the single snapshot if shipped; no raw conversation archive or version history.

**Gate:** selected recruitment text can be captured from a phone in a few taps, and a confirmed interview becomes a task. No mobile background monitoring claim.

## Phase 6 — Reconciliation and coverage improvement (2–3 focused blocks)

Dependencies: core and at least one validated adapter. Goal: close known recoverable gaps and reduce routine effort without speculative features.

- [ ] Reuse explicitly confirmed owner-specific company aliases; never generalize across owners or conflicting roles. Keep ordinary verified association logic and rule disable/rollback.
- [ ] Check bounded Gmail reconciliation, extension retries, gap warnings, recovery boundaries and pending/failed status; repair known recoverable gaps through permitted sources. Optional detailed gap history only if time remains.
- [ ] Exercise false-link prevention, unknown-sender urgent review, exact deadlines and nuisance alerts; disable unsafe rules and compensate affected state.
- [ ] Prepare the Phase 8 independent audit sample and manual-effort measurements without requiring permanent tracking. Adaptive rule learning, JD history/diffs and advanced correction UI remain deferred.

**Gate:** validated aliases are reused safely, disabled rules fall back to review, and a known recoverable gap either recovers or remains visibly unresolved. No paid AI or private data sharing.

## Phase 7 — Basic analytics and outreach (2 focused blocks; optional P1)

Dependencies: enough real captured history. Goal: actionable insight without adding manual work or AI cost.

- [ ] Separate discovery/application/outreach/reply channels; support multiple contacts.
- [ ] Basic application counts by stage/channel; show small denominators. Defer conversion/cohorts/advanced reports until justified by pilot data.
- [ ] Add templates with resolved placeholders, copy/open compose, confirmed-sent detection and reminder updates.
- [ ] Simple health summary if useful; weekly report after pilot.
- [ ] Profile core queries with realistic fixtures, indexes and p95 warm latency; optimize only measured bottlenecks.

**Gate (if shipped):** basic counts reconcile with event history without double-counting applications; no automatic sending. Later conversion reports must exclude acknowledgment/rejection from positive response counts.

## Phase 8 — Private pilot and hardening (3 focused blocks + 7–14 calendar days of real use)

- [ ] Run all security, failure and restore checks from §16. Re-test actual hosted cold starts and quota consumption.
- [ ] Onboard yourself first. Compare a sample of real applications against independent evidence for 7–14 days.
- [ ] Aim to invite two consenting friends around week 8 if ready; participation is optional; provide consent/privacy and weekly OAuth reconnect guidance; verify account isolation and delete/export.
- [ ] Fix actual capture gaps, nuisance notifications and user corrections; update adapter registry and regression fixtures.
- [ ] Measure outcomes; publish an honest README with architecture, screenshots using fake data, tests, observed limits and decisions. Keep public code free of private data; deployment remains invite-only.

- [ ] Measure risk-specific precision/recall with denominators, false merges, deadline errors, manual interaction rate, Telegram action completion and overall vs supported-source coverage; exercise primary outages and quota exhaustion, plus monitor outages only if enabled.
- [ ] Review every important missed event and serious automation error; keep unsupported sources and failed rules disabled or assisted. Re-test deletion, single-snapshot handling if shipped, bot revocation and multi-role isolation.

**Gate:** §16.3–16.4 and §18.1 pilot acceptance pass for enabled features. No unsafe automatic action, false auto-link, incorrect confirmed deadline or urgent event missed in the evaluated sample; working reminders for enabled remote alerts and observable manual-effort improvement. Sparse or untested types remain reviewed/disabled. No minimum friend count is required; consent is mandatory. A degraded personal-only fallback does not establish remote readiness.

## 17.1 Cut order and never-cut rules

Time-box optional scope, not the quality of the automation. If a checkpoint is more than one week late, freeze additions, apply this order, and revise the estimate. The first items are already deferred; do not start them before pilot evidence.

**Cut/defer in order:**
1. Adaptive rule learning (§8.4, P2).
2. JD versions and diffs (P2); preserve a single snapshot if shipped.
3. Optional independent watchdog if not proven or not within budget; retain core heartbeat and native calendar fallback.
4. Advanced concurrent-correction workflows (P1); keep version checks and atomic writes.
5. Analytics beyond a count table, optional reports and outreach enhancements.
6. Extra mobile features (PWA/share target, CSV, desktop reminders, optional calendar export); keep simple quick paste/assisted capture.

Other P2 work (extra portal adapters, external AI, public launch, forwarding domain, OCR, Web Push, full Calendar sync, extra mail providers) is outside v1 unless separately justified after the pilot. If even essential work cannot meet dates, re-estimate or disable the affected integration with a clear fallback rather than shipping unsafe behavior.

**Never cut:**
- Authentication, user isolation, consent, scoped credentials, revocation and deletion/export safety.
- No automatic recruiter communication, no unauthorized external action, no stored raw email content; explicit approval for terminal decisions, merges, destructive actions or external recruitment actions.
- Durable idempotent receipts, atomic transactions, safe retries, fencing/generation checks and failure recovery; duplicate delivery must not create duplicate business effects (external notifications may still duplicate).
- Conservative identity/attempt matching, message-level dedup, exact validated deadlines and urgent unknown-event review.
- Deterministic trusted-event automation, risk-specific gates and independent disable switch; exceptions only after validation.
- Durable task/outbox reminders, scheduler heartbeat, visible failures and overdue catch-up; native phone calendar reminders if remote alerting cannot be verified.
- Honest coverage status and gaps, minimal quick capture for unsupported sources, no unnecessary daily dashboard review.
- Strict ₹0 additional expenditure with no auto-upgrades.

**Definition of done:** tests pass; migrations reviewed; no secrets/raw mail leakage; isolation, rule and real acceptance gates pass for enabled features; observed limitations recorded; no unintended billing; manual effort or correctness improved. Dates never authorize an unsafe deployment.

# 18. Pilot, metrics and professional write-up

## 18.1 Personal validation and quality metrics

In Phase 8 use a short independent baseline/audit period (Phase 0 only collects a small sequencing baseline): sample actual applications, sent messages, portal confirmations, recruiter requests, deadlines and chats with consent. Compare against HireOrbit, including unobservable/unsupported sources and failures. Avoid permanent manual logging; record only minimal audit facts and delete test samples according to policy. Start with 30–50 varied sanitized examples for discovery, extend independent holdout and real pilot by rule/event type; small samples do not establish reliable percentages. Report numerator/denominator and period, label unmeasured metrics, and distinguish shadow vs active rules.

| Metric | Definition | Eventual design target (not measured) |
|---|---|---|
| Overall application coverage | Correctly tracked actual applications / independently observed actual applications, including unsupported sources | Measure and improve; no universal percentage promise |
| Supported-source capture coverage | Correctly tracked actual supported events / independently observed supported events, by channel and type | 95%+ |
| Trusted automatic update precision | Correct automatic committed updates / all evaluated auto-committed updates | 99%+; risk-specific activation gates still apply |
| Important-event recall | Detected actionable events / independently observed important recruitment events, report supported and overall separately | 98%+ on supported sources |
| Manual typing rate | Applications needing typed information / all independently observed applications; separately report uncaptured applications and typing rate among captured applications to avoid hiding misses | Below 5% eventual goal, conditional on source mix |
| Total manual tracking effort | Capture, review, correction, reconnection and tracker-specific maintenance time per actual application/event; compare like-for-like baseline | 85–90% reduction |
| Zero-touch capture | Applications correctly tracked without tracker-specific user action / actual applications | Measure separately by source and overall |
| Routine dashboard dependency | Days user must open dashboard to discover ordinary due work | Zero target |
| Telegram quick-action success | Eligible simple interactions completed without web visit / all eligible simple interactions | 90%+ |
| Exception burden | Prompts per 100 observed events; time/taps to resolve; repeat corrections per rule | Ordinary exceptions 1–2 taps; reduce repeat prompts |
| False automatic links | Incorrect automatic associations / evaluated automatic associations | Zero observed target; any serious error disables offending path |
| Incorrect confirmed deadline | Incorrect confirmed time/date/timezone / evaluated confirmed critical dates | Zero observed target; disable offending path on error |
| Job-description coverage | Retained useful permitted single snapshots / eligible user-approved saves | Measure usefulness, provenance and storage; versions deferred |
| Deadline notification correctness | Correct timely alert for known required action / independently evaluated required alerts | Zero missed known critical deadlines due to system failure target, not a guarantee |
| Delivery latency | Source event → durable capture → task/outbox → provider acceptance; separate scheduler lag and cold-start tail | Report median/p95, overdue age and observed misses |
| Integration health | Gap duration, stale runs, failed jobs, monitor status and recovery | Every known failure visible; independent alert if available |
| Cost | Actual billed additional service charges, quotas and billing prerequisites | ₹0; hard-zero configuration required |

**Initial pilot acceptance (separate from eventual targets):** over 7–14 days of real use, record actual denominators and independently observed events. No observed unsafe automatic action, false automatic association, incorrect confirmed deadline or urgent request missed in the evaluated sample. Confirm actual phone receipt for controlled and real reminders where remote alerting is enabled, including a recovered missed tick; native calendar fallback is not proof of remote delivery. Demonstrate measurable manual-effort improvement, honest coverage gaps, passing security/integrity checks and zero additional cost. A missed urgent event or unsafe result blocks the affected path until fixed or disabled and re-evaluated; keep the limitation visible. If a critical event type did not occur, mark it untested and keep it in review rather than claiming success from a zero denominator. The 99% precision and 98% recall figures are eventual goals, not small-pilot pass thresholds or automatic-rule activation permission. No minimum number of friends is required.

Provider acceptance does not prove phone display or reading. Check received alerts on consenting test devices with browser closed. A manual completion of the actual job-search action (sending a reply, attending an interview, submitting an assessment) is not tracking effort; tracker-specific confirmation of it is. Record both separately. Do not artificially improve metrics by excluding ambiguous or unsupported activity; disclose denominator limitations, missed events, unclassified traffic and unavailable sources. User review/correction should get easier over time without loosening safety. Stop unsafe rules and use version-aware correction. No resume claim until measured in real use.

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
| Free hosting sleep, quotas or cold boot | Delayed phone alerts | External due-work scheduler spike, durable outbox, urgency priority, fallback and honest status |
| Primary scheduler or notification process fails silently | Missed alerts | Optional two-hour watchdog spike; if not proven, record no remote-alert guarantee and use native phone calendar reminders; primary heartbeat remains |
| New push coalesced into running sync | Lost wake-up | Requested/processed generations and fenced completion; reconciliation |
| Multi-role thread or partial reply | Wrong association or falsely closed request | Conversation/request model, message-level evidence and exception review |
| Repeated corrections or overfitted new rule | Review fatigue or unsafe automation | Owner-confirmed aliases, manually authored rule shadow tests, disable/compensation and risk gates; adaptive feedback deferred |
| Detailed bot messages expose private data | Privacy loss | Generic by default or explicit minimal detail consent; authenticated web for sensitive actions |
| Free quota shared with existing projects | Service suspension or cost | Check actual account allowances; disable rather than auto-upgrade |
| Cross-source incorrect merge | Lost opportunity | Strong identity gate, ambiguity review, versioned correction |
| Incorrect date/time extraction | Missed interview or assessment | Confirm ambiguous details, separate deadline and reminder time, source provenance |
| Notification flood / duplicate sends | Users ignore alerts | Semantic dedup, batching, quiet hours, bounded retries, documented external-send gap |
| Leaked secrets or private recruitment data | Harm to owner/friends | Least privilege, encryption, transient parsing, tenant constraints, delete/revoke |
| Untrusted input or injected instructions | Bad data/action | Strict schemas, safe text rendering, no autonomous tools, no URL fetch |
| Scope creep | Unvalidated features add maintenance without reducing effort | Week 2/5/8 checkpoints and §17.1 cut order; freeze optional scope if >1 week late |
| Phase 0 never ends | No working product or real evidence | Cap at 3–4 focused days; watchdog spike ≤2 hours; document safe fallback/disable unresolved items rather than extend |
| Misleading analytics | Poor channel decisions | Independent coverage denominator, meaningful replies, age-aware cohorts |
| Similar tools already cover parts of this (Simplify has Gmail sync, Huntr has a clipper with job-description parsing) | Weak differentiation | Position on India portals, cross-source matching, the Guardian and privacy. Never claim "only" or "first" |
| Reported portal behaviour (for example Instahyre sending no confirmation email) is wrong or changes | Wrong coverage assumptions | Verify in your own inbox in Phase 0. Keep rules and adapters data-driven |
| Idle queue polling uses a free Redis quota, if BullMQ is added later | Throttled or suspended service | Stay on PostgreSQL jobs. Measure before adopting Redis (section 15.1) |
| Saved job-description text contains script or is huge | XSS or storage growth | Plain text only, 25,000-character cap, rendered as text, separate table, strict CSP |
| Project remains unvalidated despite feature breadth | False confidence during active job search | Phase gates, real pilot, keep portal alerts on; do not use size as a reason to cut correctness |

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

Additional v4.2 experiments: Phase 0 checks permitted source coverage, Gmail scope, scheduler/Telegram and a two-hour optional watchdog spike. Phase 8 measures real multi-role cases, rule sample counts, Telegram tap burden, overall vs supported coverage and remaining manual effort. Investigate adaptive learning or JD history only after the pilot demonstrates need and enough evidence.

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
| Fixed 6–8 week plan | Time-boxed v4.2 roadmap, phase gates and early personal utility (§17) |

### What was taken from the tracker plan

| Item | Where it lives now |
|---|---|
| Problem evidence, competitor and portal research, with confirmed / reported labels | 1.1, 1.5, 1.6, 1.7 |
| Saved job-description snapshot (plain text, separate table, extraction priority) | 5.5, 9.1, R20 |
| `ApplicationThread` table and indexed thread lookup (extended to conversation/role associations in v4.1) | 9.1, Phase 2 |
| `normalizeUrl` keeps job-id parameters; company and role normalization; edge-case tests | Appendix B, Phase 1 |
| Honest positioning (never "only" or "first") | 1.7 |
| Table-first interface, Kanban deferred; no autofill or resume builder | 1.3, R22, 13.2, D16 and D17 |
| Gmail scope facts and the polling fallback | 6.1, 6.2 |
| Static checks (no send call, no content in logs) | 14.1, 16.2 |
| Google verification options for a possible later public launch | Appendix A |
| Decision log with alternatives and revisit conditions | Section 20 |
| Glossary, cost and source notes | Section 22, 15.1, 23 |

### Earlier plan conflicts and current resolutions (v4.2 supersedes prior roadmaps)

| Topic | Tracker plan said | HireOrbit said | Current decision |
|---|---|---|---|
| Queue and cache | BullMQ plus Redis | PostgreSQL jobs and outbox | PostgreSQL first; Redis only after measurement (Upstash free tier is 500K commands a month, confirmed) |
| AI on email text | Gemini, then Groq, on subject and snippet | No external AI for private messages | AI off by default (D4) |
| Review policy | Review every item, no auto-accept in v1 | Exception-only review, auto-commit after a dry run | New rule types start in review-everything mode and auto-commit only after the gate (§8.2, §16.4) |
| Gmail scope | Lock `gmail.readonly` | Prototype metadata-only first | A Phase 0 experiment with a decision rule (6.1, D15) |
| Hosting | Vercel plus Render, cross-origin | Same-origin Express plus SPA | Same-origin (3.2). The whole site sleeps with the free host, so show a waking-up state |
| Scheduler | GitHub Actions or cron-job.org calling a tick | Cloudflare Workers cron | Test all three in Phase 0; protected tick with a signed timestamp and nonce |
| Reminders | One follow-up date, then "stale" | Typed action tasks | Typed action tasks (11) |
| Notifications | In-app Due today plus an optional digest email | Telegram bot with an outbox | Telegram first, in-app fallback (12) |
| Roadmap | 15 + 1 phases, about 36 days | 8 phases, 17 to 30 blocks | 9 phases (0 to 8); see §17 for time-boxed estimates and checkpoints |
| Public launch | An optional gate (Phase 16) | None | None in the plan; Appendix A kept |
| Extension timing | After duplicate matching | Phase 2, after the core | Phase 4 by default; may move ahead of Gmail after Phase 1 based on Phase 0 |
| Thread id as the dedup key | Used it (a bug) | Message id | Message id; thread id only for matching |
| Accept flow | Claimed the item, then opened a transaction (a bug) | Everything in one transaction | One transaction |


**Final product test:** HireOrbit should remove tracking work while preserving trust. It is successful if a week of normal job-search activity requires minimal manual logging, important events are surfaced, known gaps are explicit, and no money is spent. It cannot guarantee visibility into activity it is not authorized or able to observe.

## 19.4 Revision history and resolved decisions

### v4.1 (historical; superseded where v4.2 differs)

| Area | v4.1 decision |
|---|---|
| Product | Minimal tracking work and correctness are primary; project size is not the acceptance constraint |
| Telegram | Safe task and simple exception interactions, silent routine capture, authenticated web for sensitive operations |
| Coverage | Capability separate from health; independent overall and supported-source measurement; explicit gaps and permitted recovery |
| Recognition | Correction-driven candidate rules, owner-scoped structured feedback, versioned shadow validation, risk-specific activation/disable |
| Conversations | Many-to-many thread/application associations and typed request-level state, message-level dedup retained |
| JD | Versioned permitted snapshots, selected text only; no raw mail archive; no passive JD read by default |
| Scheduler | Existing PostgreSQL job/outbox remains; generation-safe coalescing and independent watchdog subject to verified free feasibility |
| Roadmap | Nine phases (0–8), Gmail-first by default if evidence supports it; desktop-first alternative, no fixed total estimate |
| Quality | Independent denominators, eventual targets and risk-specific gates, not a blanket accuracy threshold |

### v4.2 — 12 December 2026 (current)

| Area | Change |
|---|---|
| Execution | 3–4-day Phase 0 cap, 30–41 focused blocks, week 2/5/8 checkpoints, cut order and never-cut rules |
| Recognition | Defer candidate rule learning to P2 after pilot; retain deterministic gates and confirmed aliases |
| JD | One snapshot in v1; versions/diffs deferred; schema, routes, tests and retention aligned |
| Conversations | Four broad request types, safe multi-role matching and basic transaction/version safety; advanced concurrent-correction UX P1 |
| Monitoring | Optional two-hour spike; if not proven, no remote-alert guarantee and native calendar fallback |
| Coverage | P0 status/freshness/gap notice; independent measurement in Phase 8 |
| Pilot | Eventual 99%/98% goals separated from observed sample acceptance; friends optional, observation period separate |
| Traceability | Preserved D1–D31; added D32–D34; fixed outdated merge-table phase references |

No automatic external recruitment action is introduced. External provider facts and policy assumptions remain inherited and must be verified in Phase 0; no new empirical results are claimed.

# 20. Decision log

| # | Decision | Alternatives considered | Why | Revisit when |
|---|---|---|---|---|
| D1 | **Never send email automatically** | Mail merge from the tool | Irreversible, spam risk, and a compose link needs no extra permission. A static test enforces it | Not in version 1 |
| D2 | **Gmail is an optional adapter, not the foundation** | Gmail as the mandatory core | The extension, manual capture and reminders must work without it, and restricted scopes block a public launch | After the pilot, if Gmail capture proves essential |
| D3 | **Exception-only review, with every new rule starting in review-everything mode** | Review everything forever; auto-accept from day one | Parsing mistakes must never corrupt the record, but reviewing every ordinary capture defeats the purpose | After measured precision per rule |
| D4 | **Rules first; AI off by default; no private messages to external AI** | Gemini then Groq fallback on subjects and snippets | Rules are free, instant, testable and private. Free-tier AI terms may allow reuse of submitted content **(verify)** | If a written policy review allows a local or contractual option |
| D5 | **Store parsed fields only, plus explicitly approved permitted single plain-text job description per application** | Store full emails or HTML | Privacy and smaller breach impact | If review quality suffers badly |
| D6 | **PostgreSQL jobs and a notification outbox; no Redis in the MVP** | BullMQ plus Redis | Durable, simpler, no extra free-tier quota (Upstash allows 500K commands a month, confirmed) | If measured load needs a queue |
| D7 | **Same-origin deployment (Express serves the SPA)** | Separate Vercel frontend | Avoids third-party cookie and CSRF complexity. The cost is that the whole site sleeps with the free host | If you move to an always-on host |
| D8 | **Gmail push plus reconciliation, with a polling fallback** | Polling only | Fresher and cheaper when push is available. Pub/Sub billing must be verified | If push cannot be enabled at zero cost |
| D9 | **Bounded sync that still considers known threads and contacts** | Read the whole inbox; strict sender allowlist only | Reads less personal data without missing important automated or recruiter mail | If the allowlist misses real events |
| D10 | **No server-side fetching of job URLs** | Fetch pages to extract details | Avoids SSRF and terms problems. The extension supplies the text | If page reading proves too fragile |
| D11 | **Unpacked private extension with a platform-capability registry** | Public Chrome Web Store listing; automatic capture everywhere | No store fee or review, and unknown sites stay disabled until their terms are reviewed | At a public launch |
| D12 | **Invite-only, per-user ownership** | Single-user only; open sign-up | Friends can use it with strict isolation and no public-service burden | Only if a public launch is chosen |
| D13 | **Opaque hashed web sessions; per-installation extension tokens paired by a single-use code** | One mechanism for both | Different threat models; extension tokens are scoped and revocable | Not expected |
| D14 | **Save one permitted job description as plain text in a separate table; history P2** | Raw HTML; URL only | Postings vanish when hiring closes. Plain text avoids XSS and keeps size small | If storage grows too large |
| D15 | **Gmail scope decided by a Phase 0 experiment** (`gmail.metadata` if enough, else `gmail.readonly` with transient body reads) | Lock `gmail.readonly` now; metadata only | The `q` filter is unavailable with the metadata scope (confirmed), but whether headers suffice depends on your real emails | After the Phase 0 result |
| D16 | **No autofill, no auto-apply, no resume builder or ATS scorer** | Add them for completeness | They break across thousands of forms and distract from capture, matching, tasks and alerts | Not expected |
| D17 | **Table-first interface; Kanban deferred** | Kanban board | 100 to 250+ applications are easier to filter in a table | After version 1, for active interview stages |
| D18 | **Vertical slice first, with a Phase 0 feasibility spike** | A manual tracker first, automation later | The riskiest pieces (capture, scheduler, phone alerts, Gmail scope) are proven before the big build | Not expected |
| D19 | **De-duplicate Gmail by message id; use Conversation and many-to-many ApplicationThread links** | Thread dedup; one application per thread | Multiple messages and roles can share one conversation; message-specific evidence matters | After real multi-role cases |
| D20 | **External scheduler with a protected tick** (signed timestamp and nonce) | Always-on paid host; in-process cron only | Free hosts sleep and freeze scheduled jobs | If you move to an always-on host |
| D21 | **Telegram as the primary phone channel** | In-app only; email digest; web push | Reaches you when the site and browser are closed, at no per-message cost | If Telegram becomes unsuitable |
| D22 | **Every decision and its writes in one transaction** | Claim first, then transact | A crash can never leave a claimed but unprocessed item | Not expected |
| D23 | **No public-launch phase in the plan** | A launch-gate phase | Verification cost and time are heavy (Appendix A) | After the pilot, if you want to reconsider |
| D24 | **Label facts as confirmed, reported or verify** | Unlabelled claims | Keeps the plan honest about what was actually checked | Always |
| D25 | **Telegram-first safe interaction, silent routine captures** | Mandatory dashboard review or alert on every capture | Reduce manual effort without weakening permissions | After nuisance-alert and tap measurements |
| D26 | **Separate capability, health and measured coverage** | Treat connected source as complete | Unobservable events and silent failure must remain visible | As adapters change |
| D27 | **Owner-confirmed aliases and versioned risk gates; adaptive feedback deferred P2** | Learn from every correction automatically | Avoid overfitting and unsafe matches; no raw email training | With independent evaluation |
| D28 | **Optional independent watchdog only if separate free path verified in a two-hour spike and schedule permits** | Monitor from same scheduler only; paid monitor | Detect primary failure without unapproved billing | Phase 0 and quota changes |
| D29 | **Gmail-first conditional roadmap** | Fixed desktop-first sequence | Prioritize source with measured permitted coverage | Phase 0 |
| D30 | **Request-level state and precise deadline policy** | One stage or reply clears all actions | Avoid lost recruiter requests and invented deadlines | After pilot errors |
| D31 | **Generation-safe sync coalescing** | Drop new wake-ups when a job exists | Preserve newer signals during in-flight work | Concurrency tests |
| D32 | **Time-box Phase 0 and use checkpoints** | Open-ended feasibility; rigid deadline regardless of readiness | 3–4 days, provisional 30–41 focused blocks; weeks 2/5/8 checkpoints and cut order; gates still decide readiness | After Phase 0 and any checkpoint slip >1 week |
| D33 | **Defer adaptive learning and JD versions/diffs until after pilot; watchdog optional** | Build all v4.1 features upfront | Avoid speculative features; only a two-hour watchdog spike now, deploy only if verified free and simple; otherwise no remote-alert guarantee and native reminders | After pilot evidence; watchdog feasibility in Phase 0 |
| D34 | **Never-cut safety and minimum automation rules (§17.1)** | Cut core safeguards to meet dates | Correctness, low recurring effort, privacy, durable reminders, honest coverage and zero cost are non-negotiable | Never waive for a deadline |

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

**B.5 Attaching an event to an existing application.** Keep the existing application. Add the new source as a touchpoint or capture reference. Fill only empty fields, including a missing permitted job-description snapshot, and never overwrite fields the user edited. If a different approved description is supplied, offer an explicit single-snapshot replacement with revision checks according to §5.5; never silently overwrite it. Audit only minimal metadata for snapshot changes, not previous JD text; snapshot history and text rollback are not promised in v1. Other field corrections remain eligible for version-aware undo.

---

# 22. Glossary

| Term | Meaning |
|---|---|
| **ADR** | Architecture decision record: a short note explaining a decision and why |
| **Allowlist** | A configured list of sender domains and known threads the Gmail sync pays attention to |
| **Capture event** | One normalized observation from a source (extension, Gmail, paste and so on) before it is matched to an application |
| **CAS** | Compare-and-swap: update a row only if it is still in the expected state, so only one request wins |
| **Coverage** | The share of actual applications/events tracked against an independent denominator, overall and by supported source |
| **Coverage gap** | A known period or capability limitation where activity may not have been observed; not a count of missed events |
| **Conversation request** | One specific recruiter-required action, independently resolved from other requests and stages |
| **Shadow mode** | Evaluate a rule without allowing it to auto-commit changes |
| **Watchdog** | Independently scheduled health monitor that can report primary scheduler/API failure where feasible |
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

Official platform documentation cited by the supplied v4.0 plan as checked on 9 December 2026 (inherited references, not independently rechecked for v4.2; policies and account-specific quotas can change):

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

**Recommended repository location:** `docs/HIREORBIT_MASTER_PLAN.md` (this v4.2 file). Archive v4.1, v4.0 and both earlier source plans and keep §17 as the only canonical execution roadmap. Log actual changes, tests and trade-offs in `DEVLOG.md` rather than maintaining multiple plans.


### Phase 3 contract clarification — 2026-12-15

The planned migration adds owner/session-bound TelegramPairingAttempt and bounded TelegramUpdateReceipt retention; outbox binding ID/generation, owned ReviewItem/version, priority, fence token, readAt and DEAD_LETTER state; and the BotAction binding relation/outcome receipt. These schema changes are implemented through Phase 3 migrations; hosted verification remains pending. Telegram acceptance requires HTTP/API success (ok=true and a valid result identifier), and does not imply phone receipt. The watchdog investigation retains one cumulative two-hour optional budget across phases. Preferences keep existing quietHoursStart/quietHoursEnd and telegramPrivacyMode keys and add validated briefing/cadence/urgent-override defaults as specified in Phase 3.1.

### Phase 3 audit checkpoint

Phase 3 is locally implemented. Hosted phone and cron gates remain open. Audit fixes scope interview promises to the current context, restore unsent disabled briefings, protect history pagination, persist acceptedAt, and bound scheduler preparation with routine-claim fairness. See the active phase plan and DEVLOG for evidence.
