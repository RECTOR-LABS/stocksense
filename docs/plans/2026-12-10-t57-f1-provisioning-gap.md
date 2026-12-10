# T57-F1 provisioning gap — `config/reference-semantics.json` (2026-12-10)

State of record at 2026-12-10T13:00Z. Written by the T57 audit-fix leg after the
13:30Z push deadline made an in-window Gate C recording unreachable today.

## Root cause (code-verified)

`loadReferenceSemantics()` (`src/lib/config/reference-semantics.ts`) reads
`config/reference-semantics.json` from `process.cwd()` at request time
(`src/lib/pipeline/receipt-pipeline.ts`). The file **has never existed**: the
repo has no `config/` directory at all — it is not gitignored, it was simply
never generated. The generator of record is **Gate C**
(`scripts/gate-c-alpaca-semantics.ts`), which only records a checkpoint during
its scheduled windows on a trading day (1630: 16:25–16:45 ET; pre_market:
04:00–09:30 ET) and refuses out-of-window runs and faked timestamps by design
("rerun inside the window, never with a faked timestamp"). The README runbook
scheduled the in-window re-entry for Mon 2026-12-07; it never ran.

Until the file exists and ships, every off-hours session renders
`STALE_REFERENCE` with detail `referenceReason: "reference semantics config is
missing or has no verified checkpoint for this session"` — observed live on
production (`https://stocksense.rectorspace.com/api/receipt?…`, 2026-12-10).
This is a provisioning gap, not a product limitation. The build plumbing is
already correct: `next.config.ts` lists `./config/reference-semantics.json`
under `outputFileTracingIncludes` for `/api/receipt` and `/api/preview`, so a
committed file lands in the serverless bundle on the next deploy. Deploys are
Git-integration driven: a push to `main` (e.g. a PR merge) triggers the
production deploy automatically.

## Attempted today (all honest, nothing fabricated)

- 09:46Z (04:46 ET, inside the pre_market window, trading day): ran
  `pnpm gate:c --checkpoint pre_market` live. The gate **aborted at its
  session-currency guard**: Alpaca's NVDA `prevDailyBar` is still dated
  2026-12-08 while the calendar expects 2026-12-09 — the feed had not rolled
  and zero IEX quotes had printed all day (snapshot `latestQuote.t` frozen at
  `2026-12-09T21:00:03Z`). Fail record: `evidence/day-1/gate-c-pre_market-2026-12-10.json`.
- Paced snapshot probes every 8 minutes from 09:50Z to the 13:10Z cutoff: no
  roll (no NVDA IEX tape yet this session).

Fabricating the checkpoint is forbidden twice over: the assignment rule ("do
not fabricate checkpoint data") and the gate's own abort-on-ambiguity design.
A recorded checkpoint must come from an in-window run; nothing else ships.

## Landing paths (successor: run verbatim)

1. **RECTOR-owned — tonight (Thu 2026-12-10), the load-bearing one.** The 1630
   checkpoint covers AFTER_HOURS and CLOSED directly and PRE_MARKET via
   `semanticsFor`'s fallback (`pre_market ?? "1630"`), so this single run makes
   every off-hours state work. In the checkout with lane credentials in `.env`:

   ```
   pnpm gate:c --checkpoint 1630   # 16:25–16:45 ET (21:25–21:45Z), trading day only
   git add config/reference-semantics.json evidence/day-1/gate-c-1630-2026-12-10.json
   git commit -m "chore(config): record in-window 1630 Gate C checkpoint"
   git push   # PR or direct main per convention; push triggers the production deploy
   ```

   Verify after deploy: `curl "https://stocksense.rectorspace.com/api/receipt?asset=NVDA&amountUsd=100&side=buy"`
   returns a receipt whose reference renders (no `STALE_REFERENCE`) while the
   market is closed.

2. **Agent-executable — tomorrow (Fri 2026-12-11) pre-market.** Same as
   today's attempt; the IEX tape may print earlier on a normal session:

   ```
   pnpm gate:c --checkpoint pre_market   # 04:00–09:30 ET (09:00–14:30Z), trading day only
   ```

   Then commit `config/reference-semantics.json` +
   `evidence/day-1/gate-c-pre_market-2026-12-11.json` and push. Credentials
   are local-only on this host (`.env`), so the run happens here. The gate
   needs the feed to have rolled (`prevDailyBar` dated the previous trading
   day); if the guard aborts with "ambiguous reference session", retry later
   inside the window — never outside it.

After either run: production needs **one** deploy containing the committed
config (Git integration handles it on push to `main`), and the demo path can
be verified off-hours. Update README runbook item 3 (it still says the
re-entry "runs Mon 2026-12-07") to the actual record when the run lands.

## Ten-run block readiness (Phase A)

Production has served a single stable build (192e402) since ~10:05Z. The
14:30Z block runs during REGULAR, where the reference takes the fresh-quote
path and does not need the semantics file — the block is unaffected by this
gap either way.
