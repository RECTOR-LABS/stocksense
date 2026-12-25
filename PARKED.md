# PARKED — 2026-12-25

Hackathon lost; announcement published. Site stays live as portfolio at stocksense.rectorspace.com.

Stopped: nothing to stop — on-demand only (no vercel.json schedules). No local processes were running. STALE_REFERENCE honest state preserved.

Restore: no deployment change was made; nothing to restore.

## API gate — 2026-12-25

All `/api/*` routes (e.g. `/api/receipt`, `/api/preview`) return HTTP 410 with body `{"status":"parked","reason":"project parked — hackathon wind-down 2026-12-25"}` from `src/middleware.ts`, before any route handler, provider, RPC, or KV call. Page routes, static assets, and server-rendered pages are unaffected; the UI degrades to its `status:error` state on non-OK API responses.

To re-enable APIs: set `API_PARKED=0` (unset defaults to parked).
