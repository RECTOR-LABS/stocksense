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

- **No queue admission and no dedup write occurred during the block.** Runs 1–2 returned fail-closed `STALE_REFERENCE` (blocked before the reference/quote stage; the Jupiter queue is not touched); runs 3–10 returned `503 {"provider":"xstocks"}` (pipeline failed at the issuer/reference stage before any Jupiter `/order` call). Both failure modes precede `JupiterQueue.acquire`, so the empty admission streams and empty dedup namespace are the coherent expected state, not a store fault.
- **Dedup-keys-quote-only:** vacuously held — no dedup keys exist, hence no taker transaction or requestId ever entered the dedup namespace; there are no keys of any other shape (`jupq:*` total = 0).
- **No taker tx reuse:** no taker request reached the reserve path (preflight taker calls returned the same fail-closed states); no reserve-stream entries exist.
- **Shared-store confirmation:** the store is the real Upstash PAYG resource (PONG + production env wiring verified in the leg-9 record); a per-instance `MemoryKv` would not be observable here, and the block's failure states never wrote queue state, so this audit cannot by itself distinguish store paths — the leg-9 env/deploy verification is the store-path evidence of record.
- Residual audit gap for Phase A close: counters here prove **budget ceiling not breached** (0 admissions), but the ≤ 24 + ≤ 6 **under load** behavior and the two-previews ⇒ two-`/order`-calls assertion remain untested — they need a healthy (non-503, non-stale) run window and belong with the Phase B preview runs per the prep brief.

- Audited at 2026-12-10 ~14:42Z from branch `feat/t60a-clean-run-audits`.
