# T57-F1 provisioning gap — `config/reference-semantics.json` (2026-12-10)

State of record at 2026-12-10T13:00Z, coverage model corrected 2026-12-10T14:10Z
(session-date scoping — see "Checkpoint session-date coverage" below). Written
by the T57 audit-fix leg after the 13:30Z push deadline made an in-window Gate
C recording unreachable today.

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
  roll (no NVDA IEX tape printed the entire session).

Fabricating the checkpoint is forbidden twice over: the assignment rule ("do
not fabricate checkpoint data") and the gate's own abort-on-ambiguity design.
A recorded checkpoint must come from an in-window run; nothing else ships.

## Checkpoint session-date coverage (why one run is not durable)

Each recorded checkpoint carries `sessionDateEt` = the session it verified,
and `selectLastClose` (`src/lib/domain/reference.ts`) only accepts a candidate
bar (`dailyBar` / `prevDailyBar`) whose ET date **equals** that session date;
a mismatch off-hours answers `STALE_REFERENCE` ("no daily bar matches the
Day-1 verified session"). Gate C also **replaces** the `1630`/`pre_market` key
per run (`scripts/gate-c-alpaca-semantics.ts:1244`) — only one record per key
exists, tied to one session date.

Consequence: a 1630 run on trading day **D** covers **D evening, all of the
next trading day D+1 (pre-market via `dailyBar`=D, regular as verified
context, evening via `prevDailyBar`=D), and D+2 pre-market** (still
`prevDailyBar`=D); it goes stale once D+2's bar forms (D+2 evening, D+3
pre-market). A pre_market run on D verifies session D−1 with the same
stretch.

**Novice test Mon 2026-12-14:** tonight's (Thu) run covers Mon PRE_MARKET and
Mon REGULAR-context but **NOT Mon AFTER_HOURS/CLOSED** (bars 12-14/12-11 ≠
12-10) and not Tue 12-15. An in-window `pnpm gate:c --checkpoint 1630`
(16:25–16:45 ET) + commit/push is needed on **each trading day whose evening
or next-day off-hours demo must work** — i.e. Mon 12-14 16:25–16:45 ET if the
novice test runs after 16:00 ET.

## Landing paths (successor: run verbatim)

1. **RECTOR-owned — tonight (Thu 2026-12-10) 16:25–16:45 ET (21:25–21:45Z).**
   Covers Thu evening, all of Fri 12-11, and Mon 12-14 PRE_MARKET. In the
   checkout with lane credentials in `.env`:

   ```
   pnpm gate:c --checkpoint 1630   # 16:25–16:45 ET, trading day only
   git add config/reference-semantics.json evidence/day-1/gate-c-1630-2026-12-10.json
   git commit -m "chore(config): record in-window 1630 Gate C checkpoint"
   git push   # PR or direct main per convention; push triggers the production deploy
   ```

2. **Agent-executable — Fri 2026-12-11 pre-market (04:00–09:30 ET /
   09:00–14:30Z).** Credentials are local-only on this host (`.env`), so the
   run happens here. **Gate the fire on a probe, not the clock:** today's IEX
   tape was dead through 07:48 ET, and the pre_market run needs the feed
   rolled (`prevDailyBar` dated the previous trading day). Probe
   `GET /v2/stocks/NVDA/snapshot?feed=iex` first and only fire when
   `dailyBar.t` = `2026-12-11T05:00:00Z` (⇒ `prevDailyBar` = 12-10); keep
   probing every ~8 min inside the window otherwise. Then commit
   `config/reference-semantics.json` +
   `evidence/day-1/gate-c-pre_market-2026-12-11.json` and push.

3. **Before the novice test, whichever state it runs in (RECTOR decision):**
   - test before 16:00 ET Mon 12-14 → tonight's run + Friday's pre_market run
     suffice (Mon PRE_MARKET verified; Mon REGULAR needs no checkpoint);
   - test after 16:00 ET Mon 12-14 → **`pnpm gate:c --checkpoint 1630` must
     also run Mon 12-14 16:25–16:45 ET** and land (commit + push) before the
     test;
   - any Tue 12-15 off-hours demo → Tue's own 1630 run.

Verify after any deploy: `curl "https://stocksense.rectorspace.com/api/receipt?asset=NVDA&amountUsd=100&side=buy"`
returns a receipt whose reference renders (no `STALE_REFERENCE`) in the
off-hours state being demoed. Update README runbook item 3 (it still says the
re-entry "runs Mon 2026-12-07") to the actual record when a run lands.

**Durable fix (RECTOR's call, not executed here):** either a scheduled daily
in-window `gate:c --checkpoint 1630` run with auto commit/push (needs Alpaca
credentials in CI — a provisioning decision), or relaxing the session-date
match in SPEC-BE §5.5 / `selectLastClose` to accept a verified checkpoint
within N sessions (a product-honesty spec change — a stale-but-verified close
would be labelled from an older session). Neither was attempted.

## Ten-run block readiness (Phase A)

Production has served a single stable build (192e402) since ~10:05Z. The
14:30Z block runs during REGULAR, where the reference takes the fresh-quote
path and does not need the semantics file — the block is unaffected by this
gap either way.
