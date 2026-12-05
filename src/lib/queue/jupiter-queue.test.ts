import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIXTURE_OK_NVDA, NVDAX_MINT, USDC_MINT } from "../contracts/fixtures";
import { MemoryKv } from "../store/memory-kv";
import { JupiterQueue, type QuoteOnlyRequest } from "./jupiter-queue";

const REQ: QuoteOnlyRequest = {
  inputMint: USDC_MINT,
  outputMint: NVDAX_MINT,
  amountBase: "101200000",
  side: "buy",
  slippageBps: 50,
  sessionState: "REGULAR",
};

const PAYLOAD = {
  routerSetHash: "rs:policy-a",
  quote: FIXTURE_OK_NVDA.quote,
  routePlan: FIXTURE_OK_NVDA.quote.routePlan,
  externalFeeLamports: 105_000,
};

/** Keyless budgets (SPEC-BE §5.7): 24 normal + 6 preview-reserve per minute. */
const KEYLESS_BUDGETS = { normalPerMinute: 24, reservePerMinute: 6, minSpacingMs: 0 };
const SPACING_BUDGETS = { normalPerMinute: 24, reservePerMinute: 6, minSpacingMs: 2100 };

async function admitN(queue: JupiterQueue, kind: "normal" | "reserve", n: number): Promise<boolean> {
  let lastAdmitted = true;
  for (let i = 0; i < n; i++) {
    const { admitted } = await queue.acquire(kind);
    lastAdmitted = admitted;
  }
  return lastAdmitted;
}

/**
 * Stand-in for Task 23's `getTakerTransaction`: a taker flow admits through
 * the queue and fetches a fresh /order — it never reads or writes the dedup
 * cache (taker transactions and requestIds are never shared, SPEC-BE §5.7).
 * Asserted here against this stub; re-asserted against the real
 * implementation in Task 23.
 */
async function stubGetTakerTransaction(queue: JupiterQueue): Promise<boolean> {
  const { admitted } = await queue.acquire("normal");
  if (!admitted) {
    return false;
  }
  // A fresh Jupiter /order would be fetched here — no dedup lookup.
  return true;
}

describe("JupiterQueue admission", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("admits 24 normal requests then refuses the 25th with retryAfterMs > 0", async () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);

    const last = await admitN(queue, "normal", 24);
    expect(last).toBe(true);

    const refused = await queue.acquire("normal");
    expect(refused.admitted).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
  });

  it("admits 6 reserve requests then refuses the 7th once the minute window resets", async () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);

    await admitN(queue, "reserve", 6);
    expect((await queue.acquire("reserve")).admitted).toBe(false);

    vi.advanceTimersByTime(61_000);

    expect((await queue.acquire("reserve")).admitted).toBe(true);
    const seventh = await admitN(queue, "reserve", 5);
    expect(seventh).toBe(true);
    const refused = await queue.acquire("reserve");
    expect(refused.admitted).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
  });

  it("refuses normal when its budget is spent even though reserve remains", async () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);

    await admitN(queue, "normal", 24);
    expect((await queue.acquire("normal")).admitted).toBe(false);

    // Reserve is a separate pool, not a normal overflow.
    const reserve = await queue.acquire("reserve");
    expect(reserve.admitted).toBe(true);
  });

  it("spaces admissions at least minSpacingMs apart in the shared stream", async () => {
    const queue = new JupiterQueue(new MemoryKv(), SPACING_BUDGETS);

    expect((await queue.acquire("normal")).admitted).toBe(true);

    vi.advanceTimersByTime(1000);
    const tooSoon = await queue.acquire("normal");
    expect(tooSoon.admitted).toBe(false);
    expect(tooSoon.retryAfterMs).toBe(1100);

    // Spacing is a property of the one shared stream: a reserve call is bound
    // by the normal admit's spacing too (SPEC-BE §5.7 one shared queue).
    const reserveTooSoon = await queue.acquire("reserve");
    expect(reserveTooSoon.admitted).toBe(false);
    expect(reserveTooSoon.retryAfterMs).toBe(1100);

    vi.advanceTimersByTime(1100); // 2100 ms after the first admit
    expect((await queue.acquire("normal")).admitted).toBe(true);

    vi.advanceTimersByTime(1000);
    const thirdTooSoon = await queue.acquire("normal");
    expect(thirdTooSoon.admitted).toBe(false);
    expect(thirdTooSoon.retryAfterMs).toBe(1100);

    vi.advanceTimersByTime(1100); // 2100 ms after the second admit
    expect((await queue.acquire("normal")).admitted).toBe(true);

    vi.advanceTimersByTime(1000);
    const reserveAfterNormal = await queue.acquire("reserve");
    expect(reserveAfterNormal.admitted).toBe(false);
    expect(reserveAfterNormal.retryAfterMs).toBe(1100);
  });
});

describe("JupiterQueue quote-only dedup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("builds a key carrying mints, amount, side, slippage and session state", () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);
    const key = queue.dedupKeyFor(REQ);

    expect(queue.dedupKeyFor(REQ)).toBe(key);
    expect(queue.dedupKeyFor({ ...REQ, amountBase: "202400000" })).not.toBe(key);
    expect(queue.dedupKeyFor({ ...REQ, sessionState: "CLOSED" })).not.toBe(key);
    expect(queue.dedupKeyFor({ ...REQ, slippageBps: 100 })).not.toBe(key);
    expect(queue.dedupKeyFor({ ...REQ, outputMint: "OtherMint" })).not.toBe(key);
  });

  it("misses until a payload is stored, then hits for the same request only", async () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);
    const key = queue.dedupKeyFor(REQ);

    expect(await queue.getDedupQuote(key)).toEqual({ hit: false });

    await queue.putDedupQuote(key, 20, PAYLOAD);

    expect(await queue.getDedupQuote(key)).toEqual({
      hit: true,
      quote: PAYLOAD.quote,
      routePlan: PAYLOAD.routePlan,
      routerSetHash: PAYLOAD.routerSetHash,
      externalFeeLamports: PAYLOAD.externalFeeLamports,
    });
    expect(await queue.getDedupQuote(queue.dedupKeyFor({ ...REQ, amountBase: "202400000" }))).toEqual({
      hit: false,
    });
    expect(await queue.getDedupQuote(queue.dedupKeyFor({ ...REQ, sessionState: "AFTER_HOURS" }))).toEqual({
      hit: false,
    });
  });

  it("serves a hit only when the stored routerSetHash equals the expected one", async () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);
    const key = queue.dedupKeyFor(REQ);
    await queue.putDedupQuote(key, 60, PAYLOAD);

    expect(await queue.getDedupQuote(key, "rs:policy-a")).toEqual({
      hit: true,
      quote: PAYLOAD.quote,
      routePlan: PAYLOAD.routePlan,
      routerSetHash: "rs:policy-a",
      externalFeeLamports: PAYLOAD.externalFeeLamports,
    });
    // Hash mismatch is a miss, never a conflated boolean.
    expect(await queue.getDedupQuote(key, "rs:policy-b")).toEqual({ hit: false });
    // No expectation given: the hit carries the stored hash for the caller to compare.
    expect(await queue.getDedupQuote(key)).toMatchObject({ hit: true, routerSetHash: "rs:policy-a" });
  });

  it("expires the dedup entry with the quote ttl", async () => {
    const queue = new JupiterQueue(new MemoryKv(), KEYLESS_BUDGETS);
    const key = queue.dedupKeyFor(REQ);
    await queue.putDedupQuote(key, 20, PAYLOAD);

    vi.advanceTimersByTime(19_000);
    expect((await queue.getDedupQuote(key)).hit).toBe(true);

    vi.advanceTimersByTime(1_000);
    expect(await queue.getDedupQuote(key)).toEqual({ hit: false });
  });
});

describe("JupiterQueue taker isolation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("a taker flow never reads or writes the dedup cache", async () => {
    const kv = new MemoryKv();
    const runScript = vi.spyOn(kv, "runScript");
    const queue = new JupiterQueue(kv, KEYLESS_BUDGETS);
    const getDedup = vi.spyOn(queue, "getDedupQuote");
    const putDedup = vi.spyOn(queue, "putDedupQuote");

    expect(await stubGetTakerTransaction(queue)).toBe(true);

    expect(getDedup).not.toHaveBeenCalled();
    expect(putDedup).not.toHaveBeenCalled();
    expect(runScript).toHaveBeenCalled();
    for (const [name] of runScript.mock.calls) {
      expect(name).toBe("jupiterAcquire");
    }
  });

  it("a refuser still routes takers away from the dedup cache", async () => {
    const kv = new MemoryKv();
    const runScript = vi.spyOn(kv, "runScript");
    const queue = new JupiterQueue(kv, KEYLESS_BUDGETS);
    const getDedup = vi.spyOn(queue, "getDedupQuote");
    const putDedup = vi.spyOn(queue, "putDedupQuote");

    await admitN(queue, "normal", 24);
    expect(await stubGetTakerTransaction(queue)).toBe(false);

    expect(getDedup).not.toHaveBeenCalled();
    expect(putDedup).not.toHaveBeenCalled();
    for (const [name] of runScript.mock.calls) {
      expect(name).toBe("jupiterAcquire");
    }
  });
});
