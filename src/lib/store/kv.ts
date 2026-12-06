import { Redis } from "@upstash/redis";

import type { Env } from "../config/env";
import { MemoryKv } from "./memory-kv";
import { UpstashKv } from "./upstash-kv";

/** The named scripts a KvStore executes; each backend maps a name to its body. */
export type KvScriptName = "jupiterAcquire" | "jupiterDedup";

export interface KvStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { exSeconds?: number }): Promise<void>;
  del(key: string): Promise<void>;
  runScript(name: KvScriptName, keys: string[], args: string[]): Promise<unknown>;
  ping(): Promise<boolean>;
}

/**
 * Script contracts (the queue consumer is Task 12, `JupiterQueue`).
 *
 * `jupiterAcquire` — atomic sliding-window admission for the shared Jupiter
 * queue (SPEC-BE §5.7: one shared queue, 24 normal + 6 preview-reserve per
 * minute, ≥2.1s spacing):
 *
 * - `keys`: `[sharedStreamKey, kindStreamKey]` — the stream of every admission
 *   this minute (all kinds) and the stream of the calling kind.
 * - `args`: `[nowMs, windowMs, globalBudget, kindBudget, minSpacingMs]` as
 *   decimal strings, e.g. normal pool → kindBudget 24, reserve pool →
 *   kindBudget 6 against the same `sharedStreamKey`.
 * - returns `[count, ts]`:
 *     - `count` — admissions recorded in the shared window after this call
 *       (unchanged when the call is denied);
 *     - `ts` — the admission timestamp (`nowMs`) when admitted, otherwise the
 *       earliest millisecond at which a retry could succeed (spacing gate:
 *       last admit + minSpacingMs; budget gate: oldest admit + windowMs).
 * - derived by the consumer: `admitted ⇔ ts <= nowMs`;
 *   `retryAfterMs = max(0, ts - nowMs)`.
 *
 * `jupiterDedup` — atomic put-if-absent for the quote-only dedup cache
 * (only quote-only flows share dedup keys; the first writer wins):
 *
 * - `keys`: `[dedupKey]`.
 * - `args`: `[payloadJson, ttlSeconds]`.
 * - returns `1` when the payload was stored, `0` when an entry already exists
 *   (left untouched). Reads go through plain `get`; the stored
 *   `routerSetHash` is compared by the consumer, never by the store.
 */

export function makeKvStore(env: Env): KvStore {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    // automaticDeserialization: false keeps get/eval results as the raw
    // strings and arrays the KvStore contract promises (a JSON receipt body
    // must round-trip verbatim, never be parsed into an object).
    // enableAutoPipelining: false keeps every command on its own request so
    // each EVAL executes as a single atomic unit with its own admission
    // result — the queue's spacing and budget decisions are per-command.
    return new UpstashKv(
      new Redis({
        url,
        token,
        automaticDeserialization: false,
        enableAutoPipelining: false,
      }),
    );
  }
  return new MemoryKv();
}
