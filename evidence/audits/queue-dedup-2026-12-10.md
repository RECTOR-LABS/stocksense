# T60 Phase A — queue/dedup audit (2026-12-10)

- Resource: `vercel integration resource inspect stocksense-upstash --scope rectors-primary-workspace` → ● Available, Upstash for Redis (upstash-kv), Plan Pay As You Go, resource `store_5MX4PkEiJQpUUKna`, connected to project `stocksense` (production, preview, development).
- Store read path: production env pair `KV_REST_API_URL`/`KV_REST_API_TOKEN` REST API, pulled to a temp dir OUTSIDE the repo (`/tmp/t60a-audit`, removed after audit), sourced in a guarded subshell; values never printed, never aliased, never written into any repo env file. `grep -c '^UPSTASH_' .env.local` in the repo = **0** (G2 guard holds). App code (`src/lib/store/kv.ts:50-51`) selects the store via `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`; both pairs are provisioned from the same resource (`store_5MX4PkEiJQpUUKna`), whose keyspace is a single Redis DB.
- Store reachability: REST `PING` → `{"result":"PONG"}`.

## Counters (post-block, ~14:42Z)

| Check | Result |
|---|---|
| `DBSIZE` | **0** (keyspace empty) |
| `SCAN jupq:*` (all cursors) | **0 keys** — no `jupq:stream`, no `jupq:normal`, no `jupq:reserve`, no `jupq:dedup:*` |
| `SCAN *receipt*` | **0 keys** |
| Per-minute admission rate | **0 normal / 0 reserve per minute** — held ≤ 24 + ≤ 6 (nothing was admitted) |

## Interpretation

- **No queue admission and no dedup write occurred during either block.** Attempt 1: runs 1–2 returned fail-closed `STALE_REFERENCE` (blocked before the quote stage; the Jupiter queue is not touched); runs 3–10 and all ten attempt-2 runs returned `503 {"provider":"xstocks"}` — per the code path this 503 is raised from `readMultiplierState` (`receipt-pipeline.ts:304-309` → `toTransportError`), i.e. the xstocks multiplier + multiplier-history fetch; every failure precedes `JupiterQueue.acquire`. The empty admission streams and empty dedup namespace are the coherent expected state, not a store fault.
- **Upstream state (evidence of record):** the exact app-called endpoints returned 200 with valid payloads on direct probes — 2 consecutive healthy probes ~60s apart at ~14:47–14:48Z (controller also verified healthy ~15:15Z), and again the multiplier + history endpoints at 14:49Z — while the production app returned 503 on every run from 14:30:41Z through 14:59:11Z. Recorded wording: **"xstocks provider transport failures 14:30–14:59Z; API verified healthy by direct probe — cause unconfirmed."** Not asserted as a standing upstream outage.
- **Dedup-keys-quote-only:** vacuously held — no dedup keys exist, hence no taker transaction or requestId ever entered the dedup namespace; there are no keys of any other shape (`jupq:*` total = 0).
- **No taker tx reuse:** no taker request reached the reserve path (preflight taker calls returned the same fail-closed states); no reserve-stream entries exist.
- **Shared-store confirmation:** the store is the real Upstash PAYG resource (PONG + production env wiring verified in the leg-9 record); the block's failure states never wrote queue state, so this audit cannot by itself distinguish store paths — the leg-9 env/deploy verification is the store-path evidence of record.
- Residual audit gap for Phase A close: counters here prove **budget ceiling not breached** (0 admissions across 20 runs), but the ≤ 24 + ≤ 6 **under load** behavior and the two-previews ⇒ two-`/order`-calls assertion remain untested — they need a healthy (non-503, non-stale) run window and belong with the Phase B preview runs per the prep brief.

- Audited 2026-12-10 ~14:42Z (post attempt 1) and re-audited ~15:00Z (post attempt 2: PING PONG, DBSIZE 0, `jupq:*` 0, `*receipt*` 0) from branch `feat/t60a-clean-run-audits`.
