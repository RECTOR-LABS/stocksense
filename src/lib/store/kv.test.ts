import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIXTURE_OK_NVDA } from "../contracts/fixtures";
import { makeKvStore, type KvStore } from "./kv";
import {
  MemoryKv,
  runJupiterAcquireInMemory,
  runJupiterDedupInMemory,
  type MemoryEntries,
  type MemoryZSets,
} from "./memory-kv";
import { JUPITER_ACQUIRE_LUA, JUPITER_DEDUP_LUA, UpstashKv } from "./upstash-kv";
import { loadReceipt, saveReceipt } from "./receipt-store";

/** A public-looking base58 address used as redaction input (fixture, not real). */
const REDACT_INPUT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

interface StubState {
  entries: MemoryEntries;
  zsets: MemoryZSets;
  commands: unknown[][];
}

function stubGetEntry(entries: MemoryEntries, key: string) {
  const entry = entries.get(key);
  if (entry === undefined) {
    return null;
  }
  if (entry.expiresAtMs !== undefined && entry.expiresAtMs <= Date.now()) {
    entries.delete(key);
    return null;
  }
  return entry;
}

function stubSetEntry(entries: MemoryEntries, key: string, value: string, exSeconds?: number) {
  entries.set(key, {
    value,
    expiresAtMs: exSeconds === undefined ? undefined : Date.now() + exSeconds * 1000,
  });
}

function stubExecute(state: StubState, cmd: unknown[]): { result?: unknown; error?: string } {
  switch (cmd[0]) {
    case "get": {
      const entry = stubGetEntry(state.entries, cmd[1] as string);
      return { result: entry === null ? null : entry.value };
    }
    case "set": {
      let exSeconds: number | undefined;
      for (let i = 3; i < cmd.length; i++) {
        if (cmd[i] === "ex") {
          exSeconds = Number(cmd[i + 1]);
        }
      }
      stubSetEntry(state.entries, cmd[1] as string, cmd[2] as string, exSeconds);
      return { result: "OK" };
    }
    case "del": {
      state.entries.delete(cmd[1] as string);
      return { result: 1 };
    }
    case "ping":
      return { result: "PONG" };
    case "eval": {
      const script = cmd[1] as string;
      const numKeys = Number(cmd[2]);
      const keys = cmd.slice(3, 3 + numKeys).map(String);
      const args = cmd.slice(3 + numKeys).map(String);
      if (script === JUPITER_ACQUIRE_LUA) {
        return { result: runJupiterAcquireInMemory(state.zsets, keys, args) };
      }
      if (script === JUPITER_DEDUP_LUA) {
        return { result: runJupiterDedupInMemory(state.entries, keys, args) };
      }
      return { error: "stub transport: unknown script" };
    }
    default:
      return { error: `stub transport: unexpected command ${String(cmd[0])}` };
  }
}

/**
 * Minimal Upstash REST server over in-memory state, stubbed at the global
 * `fetch` layer: the client built by makeKvStore (url/token form, raw-string
 * deserialization) is exercised end-to-end — backend → client → HTTP wire →
 * response envelope — without a live service. EVAL reuses the exported
 * in-memory script implementations, so the acquire/dedup math is written once
 * and both backends run it.
 */
function stubUpstashFetch(state: StubState): void {
  vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
    const cmd = JSON.parse(String(init?.body)) as unknown[];
    state.commands.push(cmd);
    const envelope = stubExecute(state, cmd);
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
}

function upstashStoreFromEnv(): KvStore {
  return makeKvStore({
    UPSTASH_REDIS_REST_URL: "https://cache.example.test",
    UPSTASH_REDIS_REST_TOKEN: "stub-token",
  } as Parameters<typeof makeKvStore>[0]);
}

/** One behavior suite run against both backends (plan Task 11, Step 1). */
function sharedBehaviorSuite(makeKv: () => KvStore) {
  let kv: KvStore;

  beforeEach(() => {
    kv = makeKv();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("roundtrips set/get", async () => {
    await kv.set("suite:key", "value-1");
    expect(await kv.get("suite:key")).toBe("value-1");
  });

  it("returns null for a missing key", async () => {
    expect(await kv.get("suite:missing")).toBeNull();
  });

  it("expires a value after exSeconds under fake timers", async () => {
    vi.useFakeTimers();
    await kv.set("suite:exp", "value", { exSeconds: 5 });
    expect(await kv.get("suite:exp")).toBe("value");
    vi.advanceTimersByTime(4_999);
    expect(await kv.get("suite:exp")).toBe("value");
    vi.advanceTimersByTime(1);
    expect(await kv.get("suite:exp")).toBeNull();
  });

  it("keeps a value written without exSeconds", async () => {
    vi.useFakeTimers();
    await kv.set("suite:keep", "value");
    vi.advanceTimersByTime(10 * 60_000);
    expect(await kv.get("suite:keep")).toBe("value");
  });

  it("deletes a key", async () => {
    await kv.set("suite:del", "value");
    await kv.del("suite:del");
    expect(await kv.get("suite:del")).toBeNull();
  });

  it("pings", async () => {
    expect(await kv.ping()).toBe(true);
  });

  describe("jupiterAcquire", () => {
    const STREAM = "suite:jup:stream";
    const KIND = "suite:jup:kind:normal";
    const NOW = 1_000_000;

    function acquire(opts?: {
      now?: number;
      globalBudget?: number;
      kindBudget?: number;
      spacingMs?: number;
    }) {
      const now = opts?.now ?? NOW;
      return kv.runScript(
        "jupiterAcquire",
        [STREAM, KIND],
        [
          String(now),
          "60000",
          String(opts?.globalBudget ?? 30),
          String(opts?.kindBudget ?? 24),
          String(opts?.spacingMs ?? 0),
        ],
      ) as Promise<[number, number]>;
    }

    it("admits within budget and returns the [count, ts] shape", async () => {
      expect(await acquire()).toEqual([1, NOW]);
      expect(await acquire()).toEqual([2, NOW]);
      expect(await acquire()).toEqual([3, NOW]);
    });

    it("enforces the minimum spacing on the shared stream", async () => {
      expect(await acquire({ spacingMs: 2100 })).toEqual([1, NOW]);
      const denied = await acquire({ spacingMs: 2100 });
      expect(denied).toEqual([1, NOW + 2100]);
    });

    it("denies with a retry time when the global window budget is full", async () => {
      await acquire({ globalBudget: 3 });
      await acquire({ globalBudget: 3 });
      await acquire({ globalBudget: 3 });
      const denied = await acquire({ globalBudget: 3 });
      expect(denied).toEqual([3, NOW + 60_000]);
    });

    it("denies with a retry time when the kind window budget is full", async () => {
      await acquire({ kindBudget: 2 });
      await acquire({ kindBudget: 2 });
      const denied = await acquire({ kindBudget: 2 });
      expect(denied).toEqual([2, NOW + 60_000]);
    });

    it("slides the window forward", async () => {
      await acquire();
      await acquire();
      const later = await acquire({ now: NOW + 60_001 });
      expect(later).toEqual([1, NOW + 60_001]);
    });

    it("never over-admits under concurrency", async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => acquire({ kindBudget: 3 })),
      );
      const admitted = results.filter(([, ts]) => ts <= NOW);
      expect(admitted.length).toBe(3);
      expect([...new Set(admitted.map(([count]) => count))].sort()).toEqual([1, 2, 3]);
      for (const [, ts] of results.filter(([, ts]) => ts > NOW)) {
        expect(ts).toBe(NOW + 60_000);
      }
    });
  });

  describe("jupiterDedup", () => {
    const KEY = "suite:jup:dedup";

    it("stores a payload once and never overwrites an existing entry", async () => {
      const first = await kv.runScript("jupiterDedup", [KEY], ['{"payload":"first"}', "60"]);
      expect(first).toBe(1);
      expect(await kv.get(KEY)).toBe('{"payload":"first"}');
      const second = await kv.runScript("jupiterDedup", [KEY], ['{"payload":"second"}', "60"]);
      expect(second).toBe(0);
      expect(await kv.get(KEY)).toBe('{"payload":"first"}');
    });

    it("allows a new write once the entry TTL has passed", async () => {
      vi.useFakeTimers();
      expect(await kv.runScript("jupiterDedup", [KEY], ['{"payload":"first"}', "60"])).toBe(1);
      vi.advanceTimersByTime(61_000);
      expect(await kv.runScript("jupiterDedup", [KEY], ['{"payload":"second"}', "60"])).toBe(1);
      expect(await kv.get(KEY)).toBe('{"payload":"second"}');
    });
  });

  describe("receipt store", () => {
    it("roundtrips a ReceiptSchema-valid receipt over 24h TTL storage", async () => {
      await saveReceipt(kv, FIXTURE_OK_NVDA);
      expect(await loadReceipt(kv, FIXTURE_OK_NVDA.receiptId)).toEqual(FIXTURE_OK_NVDA);
    });

    it("returns null for an unknown receipt id", async () => {
      expect(await loadReceipt(kv, "rcpt_unknown")).toBeNull();
    });
  });
}

describe("MemoryKv", () => {
  sharedBehaviorSuite(() => new MemoryKv());
});

describe("UpstashKv", () => {
  let state: StubState;

  beforeEach(() => {
    state = { entries: new Map(), zsets: new Map(), commands: [] };
    stubUpstashFetch(state);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  sharedBehaviorSuite(() => upstashStoreFromEnv());

  it("maps a named script to its Lua body over EVAL verbatim", async () => {
    const kv = upstashStoreFromEnv();
    await kv.runScript(
      "jupiterAcquire",
      ["jup:stream", "jup:kind:normal"],
      ["1000000", "60000", "30", "24", "2100"],
    );
    expect(state.commands[0]).toEqual([
      "eval",
      JUPITER_ACQUIRE_LUA,
      2,
      "jup:stream",
      "jup:kind:normal",
      "1000000",
      "60000",
      "30",
      "24",
      "2100",
    ]);
  });

  it("passes exSeconds as SET EX", async () => {
    const kv = upstashStoreFromEnv();
    await kv.set("suite:key", "value", { exSeconds: 60 });
    expect(state.commands[0]).toEqual(["set", "suite:key", "value", "ex", 60]);
  });

  it("stores receipts under receipt:<id> with a 86400s expiry", async () => {
    const kv = upstashStoreFromEnv();
    await saveReceipt(kv, FIXTURE_OK_NVDA);
    const cmd = state.commands[0] as unknown[];
    expect(cmd[0]).toBe("set");
    expect(cmd[1]).toBe(`receipt:${FIXTURE_OK_NVDA.receiptId}`);
    expect(cmd[2]).toBe(JSON.stringify(FIXTURE_OK_NVDA));
    expect(cmd[3]).toBe("ex");
    expect(Number(cmd[4])).toBe(86_400);
  });

  it("returns the raw string for a stored value (no auto-deserialization)", async () => {
    const kv = upstashStoreFromEnv();
    await kv.set("suite:json", '{"a":1}');
    expect(await kv.get("suite:json")).toBe('{"a":1}');
  });
});

describe("makeKvStore", () => {
  it("builds the Upstash backend when both UPSTASH_* vars are set", () => {
    const env = {
      UPSTASH_REDIS_REST_URL: "https://cache.example.test",
      UPSTASH_REDIS_REST_TOKEN: "stub-token",
    } as Parameters<typeof makeKvStore>[0];
    expect(makeKvStore(env)).toBeInstanceOf(UpstashKv);
  });

  it("falls back to MemoryKv when UPSTASH_* vars are absent", () => {
    const env = {} as Parameters<typeof makeKvStore>[0];
    expect(makeKvStore(env)).toBeInstanceOf(MemoryKv);
  });
});

describe("redactAddress", () => {
  // Static import cannot work here: the diagnostic salt is captured when the
  // module is first evaluated, so each salt scenario needs a fresh module
  // load (a module-loading boundary exercised deliberately by this test).
  async function loadReceiptStoreWithSalt(salt: string | undefined) {
    vi.resetModules();
    const previous = process.env.DIAGNOSTIC_SALT;
    if (salt === undefined) {
      delete process.env.DIAGNOSTIC_SALT;
    } else {
      process.env.DIAGNOSTIC_SALT = salt;
    }
    try {
      return await import("./receipt-store");
    } finally {
      if (previous === undefined) {
        delete process.env.DIAGNOSTIC_SALT;
      } else {
        process.env.DIAGNOSTIC_SALT = previous;
      }
    }
  }

  it("is deterministic per salt", async () => {
    const { redactAddress } = await loadReceiptStoreWithSalt("unit-salt-a");
    expect(redactAddress(REDACT_INPUT)).toBe(redactAddress(REDACT_INPUT));
  });

  it("changes when the salt changes", async () => {
    const a = (await loadReceiptStoreWithSalt("unit-salt-a")).redactAddress(REDACT_INPUT);
    const b = (await loadReceiptStoreWithSalt("unit-salt-b")).redactAddress(REDACT_INPUT);
    expect(a).not.toBe(b);
  });

  it("never returns the input and matches the diagnostic hash form", async () => {
    const { redactAddress } = await loadReceiptStoreWithSalt("unit-salt-a");
    const redacted = redactAddress(REDACT_INPUT);
    expect(redacted).not.toBe(REDACT_INPUT);
    expect(redacted).not.toContain(REDACT_INPUT);
    expect(redacted).toMatch(/^addr:[0-9a-f]{16}$/);
  });

  it("works with a per-process salt when none is configured", async () => {
    const { redactAddress } = await loadReceiptStoreWithSalt(undefined);
    const redacted = redactAddress(REDACT_INPUT);
    expect(redacted).toMatch(/^addr:[0-9a-f]{16}$/);
    expect(redactAddress(REDACT_INPUT)).toBe(redacted);
  });

  it("distinguishes addresses under the same salt", async () => {
    const { redactAddress } = await loadReceiptStoreWithSalt("unit-salt-a");
    expect(redactAddress(REDACT_INPUT)).not.toBe(redactAddress(FIXTURE_OK_NVDA.variant.mint));
  });
});
