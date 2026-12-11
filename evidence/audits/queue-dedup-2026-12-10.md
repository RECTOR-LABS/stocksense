# Queue / dedup audit — Jupiter keyless budget (2026-12-10/11, leg 10 pre-submission)

Rulebook of record: 30 rpm keyless — 24 normal + 6 preview reserve, ≥2.1 s spacing
(`src/lib/queue/jupiter-queue.ts` header; `.env.example`; DESIGN-ADR ADR-007).
Resolves the dangling reference from `attribution.md` §3 (this file did not exist at
attribution-audit time; audit performed 2026-12-11 from the working tree @ 6bfcc6a-family).

## Findings (all file:line citations against main @ f22036c)

- **Budget split VERIFIED**: defaults 24/6 (`src/lib/config/env.ts:88-89`), wired
  (`src/lib/pipeline/receipt-pipeline.ts:139-141`), `QUEUE_MIN_SPACING_MS = 2100` (`:123`);
  atomic enforcement in `JUPITER_ACQUIRE_LUA` (`src/lib/store/upstash-kv.ts:9-46`):
  global budget vs shared stream (`:33-36`), per-kind vs kind stream (`:38-42`) — 24/6
  against one shared stream (`jupiter-queue.ts:81`, `kv.ts:24-27`, `.env.example:47-49`).
- **Kind assignment VERIFIED**: comparison quotes → `normal` (`quote.ts:398`); funded taker
  → `reserve`, never deduped (`quote.ts:419-422`, `receipt-pipeline.ts:882`).
- **Spacing VERIFIED**: gate runs BEFORE budget gates, denies with retry at
  `lastTs + spacingMs` without consuming budget (`upstash-kv.ts:23-30`; consumer
  `jupiter-queue.ts:92-94` per `kv.ts:31-33`).
- **Dedup VERIFIED**: key = mints + amount + side + slippage + session state
  (`jupiter-queue.ts:99-110`); atomic put-if-absent + TTL (`upstash-kv.ts:50-56`);
  hash mismatch → `{hit:false}` (no cache-hit conflation, `jupiter-queue.ts:117-141`);
  dedup lookup BEFORE HTTP and BEFORE admission — cache hits burn no budget (`quote.ts:390-422`).
- **Shared store**: Upstash when `UPSTASH_REDIS_REST_URL/TOKEN` set (`kv.ts:48-54`,
  per-command atomic EVAL, cross-instance shared counters); MemoryKv per-process fallback
  (`kv.ts:54`), documented honestly at README:120. Ask ③ landed 2026-12-10 ~08:12Z
  (correctly named envs on Production; see ledger).
- **Tests**: `pnpm vitest run src/lib/queue src/lib/store` → 2 files, 53 passed. Caveat:
  tests exercise the memory twin (`memory-kv.ts`); the Upstash Lua body is
  parity-by-inspection, not exercised against real Redis.
- **Config caveat**: 24/6 are env defaults with no upper cap in code (`env.ts:88-89`) —
  the 30 rpm rulebook is default configuration, overridable (documented `.env.example:47-49`).
- **Wording drift (fixed on main f22036c)**: queue header said "per deployment"; with
  Upstash the queue is shared across instances — aligned to `kv.ts:24` ("one shared queue").

Verdict: **no behavioral drift** between code, ADR-007, and the header/.env.example claims.
