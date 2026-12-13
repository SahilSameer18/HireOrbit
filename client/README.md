# HireOrbit Client

React + Vite frontend for the completed Phase 1 tracking core. Phase 2 Gmail
integration is planned; Gmail sync and notification delivery are not connected.

## Development

Use Node.js 24 or later. From this directory:

```powershell
npm ci
npm run dev
```

Keep the Express server running at `http://localhost:3000`. Vite serves the client
at `http://localhost:5173` and proxies `/api` to Express. Open `/login`, or `/invite`
with a CLI-generated invitation. See the [root README](../README.md) for server
setup, invitation creation, and production same-origin hosting.

## Features and Structure

- Private login/invite acceptance, Today, applications and full history, Review,
  Quick Capture, account preferences, export/delete, and source coverage.
- `routes/` declares routes and protects sessions; `components/layout/AppLayout.jsx`
  owns navigation and global capture. Feature pages and forms live in `features/`.
- `api/` handles framework-independent HTTP/CSRF/errors; shared React hooks live
  in `hooks/`, with providers in `context/`.
- The approved Architectural / Aspekta theme uses pearl surfaces and ink controls.
  Change semantic tokens in `src/styles/theme.css`. The local variable font and
  OFL license live in `src/assets/fonts/`; Radix Select supplies keyboard menus.
- Shared styles, workspace layouts, dropdowns, and auth artwork have separate
  stylesheets. Existing responsive and reduced-motion rules apply across features.

## Verification

```powershell
npm test
npm run lint
npm run format:check
npm run build
```

Use `npm run format` to format source/tests. Phase 1 browser exit evidence and
later-phase scope are recorded in the [Phase 1 plan](../docs/phases/PHASE_1_PLAN.md)
and [development log](../docs/DEVLOG.md). The [Phase 2 plan](../docs/phases/PHASE_2_PLAN.md)
describes the next six subphases; implementation has not started.
