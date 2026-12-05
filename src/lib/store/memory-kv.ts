import type { KvScriptName, KvStore } from "./kv";

export type MemoryEntry = { value: string; expiresAtMs?: number };
export type MemoryEntries = Map<string, MemoryEntry>;
export type MemoryZSetEntry = { member: string; score: number };
export type MemoryZSets = Map<string, MemoryZSetEntry[]>;

function zsetOf(zsets: MemoryZSets, key: string): MemoryZSetEntry[] {
  let entries = zsets.get(key);
  if (entries === undefined) {
    entries = [];
    zsets.set(key, entries);
  }
  return entries;
}

/** Drops entries at or below the cutoff score (mirrors ZREMRANGEBYSCORE). */
function trimZset(zsets: MemoryZSets, key: string, cutoff: number): void {
  const entries = zsetOf(zsets, key);
  let write = 0;
  for (let read = 0; read < entries.length; read++) {
    if (entries[read].score > cutoff) {
      entries[write++] = entries[read];
    }
  }
  entries.length = write;
}

/**
 * In-memory twin of the `jupiterAcquire` Lua body (upstash-kv.ts). The whole
 * function is synchronous, so concurrent calls serialize and can never
 * over-admit — the same guarantee EVAL's single-threaded execution gives on
 * Redis. Returns `[count, ts]` per the contract on `KvStore.runScript`.
 */
export function runJupiterAcquireInMemory(
  zsets: MemoryZSets,
  keys: string[],
  args: string[],
): [number, number] {
  const now = Number(args[0]);
  const windowMs = Number(args[1]);
  const globalBudget = Number(args[2]);
  const kindBudget = Number(args[3]);
  const spacingMs = Number(args[4]);
  const streamKey = keys[0];
  const kindKey = keys[1];

  trimZset(zsets, streamKey, now - windowMs);
  trimZset(zsets, kindKey, now - windowMs);

  const stream = zsets.get(streamKey) ?? [];
  const count = stream.length;
  const kindCount = zsets.get(kindKey)?.length ?? 0;

  const last = stream[stream.length - 1];
  if (last !== undefined && now - last.score < spacingMs) {
    return [count, last.score + spacingMs];
  }

  if (count >= globalBudget) {
    return [count, stream[0].score + windowMs];
  }

  const kind = zsets.get(kindKey) ?? [];
  if (kindCount >= kindBudget) {
    return [count, kind[0].score + windowMs];
  }

  const member = `${now}:${count + 1}`;
  stream.push({ member, score: now });
  kind.push({ member, score: now });
  return [count + 1, now];
}

/**
 * In-memory twin of the `jupiterDedup` Lua body: put-if-absent with a TTL in
 * seconds. Returns 1 when stored, 0 when a live entry already exists.
 */
export function runJupiterDedupInMemory(
  entries: MemoryEntries,
  keys: string[],
  args: string[],
): 0 | 1 {
  const key = keys[0];
  const payload = args[0];
  const ttlSeconds = Number(args[1]);

  const existing = entries.get(key);
  const live =
    existing !== undefined &&
    (existing.expiresAtMs === undefined || existing.expiresAtMs > Date.now());
  if (live) {
    return 0;
  }
  entries.set(key, { value: payload, expiresAtMs: Date.now() + ttlSeconds * 1000 });
  return 1;
}

/**
 * In-process KvStore. No Lua engine: the two named scripts run as their
 * exported in-memory twins above, with identical semantics and atomicity.
 */
export class MemoryKv implements KvStore {
  private readonly entries: MemoryEntries = new Map();
  private readonly zsets: MemoryZSets = new Map();

  async get(key: string): Promise<string | null> {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return null;
    }
    if (entry.expiresAtMs !== undefined && entry.expiresAtMs <= Date.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, opts?: { exSeconds?: number }): Promise<void> {
    const exSeconds = opts?.exSeconds;
    this.entries.set(key, {
      value,
      expiresAtMs: exSeconds === undefined ? undefined : Date.now() + exSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async runScript(name: KvScriptName, keys: string[], args: string[]): Promise<unknown> {
    switch (name) {
      case "jupiterAcquire":
        return runJupiterAcquireInMemory(this.zsets, keys, args);
      case "jupiterDedup":
        return runJupiterDedupInMemory(this.entries, keys, args);
    }
  }

  async ping(): Promise<boolean> {
    return true;
  }
}
