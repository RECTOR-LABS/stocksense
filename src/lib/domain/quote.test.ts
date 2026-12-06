import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { RoutePlanStep } from "../contracts/entities";
import { JupiterQueue } from "../queue/jupiter-queue";
import { ProviderUnavailableError } from "../providers/http";
import { MemoryKv } from "../store/memory-kv";
import {
  assertOrderResponse,
  externalFeeLamports,
  getComparisonQuote,
  getTakerTransaction,
  InvalidOrderResponseError,
  jupiterOrderParams,
  routerSetHashOf,
  type ComparisonQuoteInput,
  type QuoteResult,
  type TakerQuoteResult,
} from "./quote";

// Public token constants; the sanitized NVDAx mint matches the route fixtures.
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NVDAX_MINT = "FxtureNVDaXMintFxtureNVDaXMint11111";
const TAKER = "HWgropqe86PEQPLJF9pw5S71Atb91SCSFbmcEnv3KfYA";

const UNITS = { m: "1.001701196801074", decimals: 6 } as const;
const NOW_MS = Date.parse("2026-12-06T12:00:00Z");
const BUDGETS = { normalPerMinute: 24, reservePerMinute: 6, minSpacingMs: 0 };

const QUOTE_ONLY_FIXTURE = JSON.parse(
  readFileSync(join("fixtures", "providers", "jupiter", "order-quote-only.json"), "utf8"),
) as Record<string, unknown>;

const WITH_TAKER_FIXTURE = JSON.parse(
  readFileSync(join("fixtures", "providers", "jupiter", "order-with-taker.json"), "utf8"),
) as Record<string, unknown>;

const ERROR_CODES_FIXTURE = JSON.parse(
  readFileSync(join("fixtures", "providers", "jupiter", "order-error-codes.json"), "utf8"),
) as Record<string, unknown>;

const COMPARISON_INPUT: ComparisonQuoteInput = {
  inputMint: USDC_MINT,
  outputMint: NVDAX_MINT,
  amountBase: "100000000",
  sessionState: "REGULAR",
  units: UNITS,
  nowMs: NOW_MS,
};

const TAKER_INPUT = {
  inputMint: USDC_MINT,
  outputMint: NVDAX_MINT,
  amountBase: "100000000",
  taker: TAKER,
  units: UNITS,
  nowMs: NOW_MS,
};

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function orderedRoute(): RoutePlanStep[] {
  return QUOTE_ONLY_FIXTURE.routePlan as RoutePlanStep[];
}

describe("jupiterOrderParams", () => {
  it("always applies the ADR-007 router policy", () => {
    const params = jupiterOrderParams({
      inputMint: USDC_MINT,
      outputMint: NVDAX_MINT,
      amountBase: "100000000",
    });
    expect(params.get("excludeRouters")).toBe("jupiterz");
    expect(params.get("slippageBps")).toBe("50");
    expect(params.get("swapMode")).toBe("ExactIn");
    expect(params.get("inputMint")).toBe(USDC_MINT);
    expect(params.get("outputMint")).toBe(NVDAX_MINT);
    expect(params.get("amount")).toBe("100000000");
  });

  it("never sets receiver or payer, with or without a taker", () => {
    for (const input of [
      { inputMint: USDC_MINT, outputMint: NVDAX_MINT, amountBase: "100000000" },
      { inputMint: USDC_MINT, outputMint: NVDAX_MINT, amountBase: "100000000", taker: TAKER },
    ]) {
      const params = jupiterOrderParams(input);
      expect(params.has("receiver")).toBe(false);
      expect(params.has("payer")).toBe(false);
    }
  });

  it("builds identical params for comparison vs taker, minus the taker key", () => {
    const takerParams = jupiterOrderParams({
      inputMint: USDC_MINT,
      outputMint: NVDAX_MINT,
      amountBase: "100000000",
      taker: TAKER,
    });
    expect(takerParams.get("taker")).toBe(TAKER);
    takerParams.delete("taker");
    const plainParams = jupiterOrderParams({
      inputMint: USDC_MINT,
      outputMint: NVDAX_MINT,
      amountBase: "100000000",
    });
    expect(takerParams.toString()).toBe(plainParams.toString());
  });
});

describe("routerSetHashOf", () => {
  it("is stable for the same route", () => {
    const route = orderedRoute();
    expect(routerSetHashOf(route)).toBe(routerSetHashOf(route));
  });

  it("is insensitive to leg order (sorted amm-key list)", () => {
    const route = orderedRoute();
    expect(routerSetHashOf(route)).toBe(routerSetHashOf([...route].reverse()));
  });

  it("changes when the pool set changes", () => {
    const route = structuredClone(orderedRoute());
    const other = structuredClone(route);
    other[0].swapInfo.ammKey = "AnotherAmmKey1111111111111111111111111111111";
    expect(routerSetHashOf(route)).not.toBe(routerSetHashOf(other));
  });
});

describe("externalFeeLamports", () => {
  it("adds the signature fee to the response's prioritization fee", () => {
    expect(externalFeeLamports({ prioritizationFeeLamports: 0 })).toBe(5000);
    expect(externalFeeLamports({ prioritizationFeeLamports: 25000 })).toBe(30000);
  });

  it("defaults to the 100000 prioritization fee when the response omits it", () => {
    expect(externalFeeLamports({})).toBe(105000);
    expect(externalFeeLamports({ prioritizationFeeLamports: null })).toBe(105000);
  });
});

describe("assertOrderResponse", () => {
  it("passes a valid manual quote-only response", () => {
    expect(() => assertOrderResponse(QUOTE_ONLY_FIXTURE)).not.toThrow();
  });

  it("throws with ROUTER_MISMATCH when mode is not manual", () => {
    expect(() => assertOrderResponse({ ...QUOTE_ONLY_FIXTURE, mode: "ultra" })).toThrow(
      InvalidOrderResponseError,
    );
    try {
      assertOrderResponse({ ...QUOTE_ONLY_FIXTURE, mode: "ultra" });
      expect.unreachable("assertOrderResponse must throw on mode ultra");
    } catch (err) {
      if (!(err instanceof InvalidOrderResponseError)) throw err;
      expect(err.blocked.reason).toBe("ROUTER_MISMATCH");
    }
  });

  it("throws with FUNDED_TAKER_INSUFFICIENT on an empty transaction, carrying the code", () => {
    try {
      assertOrderResponse({ ...ERROR_CODES_FIXTURE, errorCode: 2 });
      expect.unreachable("assertOrderResponse must throw on an empty transaction");
    } catch (err) {
      if (!(err instanceof InvalidOrderResponseError)) throw err;
      expect(err.blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
      expect(err.blocked.detail.errorCode).toBe(2);
    }
  });

  it("throws with CG_INSUFFICIENT_LIQUIDITY on an empty routePlan, naming jupiter", () => {
    try {
      assertOrderResponse({ ...QUOTE_ONLY_FIXTURE, routePlan: [] });
      expect.unreachable("assertOrderResponse must throw on an empty routePlan");
    } catch (err) {
      if (!(err instanceof InvalidOrderResponseError)) throw err;
      expect(err.blocked.reason).toBe("CG_INSUFFICIENT_LIQUIDITY");
      expect(err.blocked.detail.source).toBe("jupiter");
    }
  });
});

describe("getComparisonQuote", () => {
  let queue: JupiterQueue;
  let fetchImpl: Mock;

  beforeEach(() => {
    queue = new JupiterQueue(new MemoryKv(), BUDGETS);
    fetchImpl = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("fetches one /order and serves the second identical request from the dedup cache", async () => {
    fetchImpl.mockImplementation(() => okResponse(QUOTE_ONLY_FIXTURE));
    const getSpy = vi.spyOn(queue, "getDedupQuote");
    const putSpy = vi.spyOn(queue, "putDedupQuote");

    const first = (await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl)) as Extract<
      QuoteResult,
      { quote: unknown }
    >;
    const second = (await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl)) as Extract<
      QuoteResult,
      { quote: unknown }
    >;

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(second.quote).toEqual(first.quote);
    expect(second.routePlan).toEqual(first.routePlan);
  });

  it("carries the response fields into a full ExecutableQuote", async () => {
    fetchImpl.mockImplementation(() => okResponse(QUOTE_ONLY_FIXTURE));

    const result = await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);
    if (!("quote" in result)) throw new Error(`expected a quote, got ${JSON.stringify(result)}`);
    const { quote, routePlan } = result;

    expect(quote.mode).toBe("manual");
    expect(quote.side).toBe("buy");
    expect(quote.inputMint).toBe(USDC_MINT);
    expect(quote.outputMint).toBe(NVDAX_MINT);
    expect(quote.inAmountBase).toBe("100000000");
    expect(quote.outAmountBase).toBe("984431");
    // 0.984431 raw NVDAx x 1.001701196801074 multiplier, exact decimal product.
    expect(quote.outAmountDisplay).toBe("0.986105710868078078894");
    expect(quote.slippageBps).toBe(50);
    expect(quote.feeBps).toBe(10);
    expect(quote.takerHash).toBeNull();
    expect(quote.requestId).toBe("fixture-request-id-order-quote-only");
    // Quote-only payloads never carry a blockhash context (live no-taker
    // capture, ruling 2026-12-06): the quote carries null, never a guess.
    expect(quote.lastValidBlockHeight).toBeNull();
    expect(quote.routers).toEqual(["Raydium CLMM"]);
    expect(quote.routerSetHash).toBe(routerSetHashOf(routePlan));
    expect(quote.routePlan).toEqual(routePlan);
    expect(quote.createdAt).toBe("2026-12-06T12:00:00.000Z");
    expect(quote.expiresAt).toBe("2026-12-06T12:00:20.000Z");
    expect(quote.price).toEqual({
      value: 101.409006,
      unit: "usd",
      priceBasis: "display",
      amountBasis: "display",
      sourceRef: "jupiter:swap/v2/order",
      asOf: "2026-12-06T12:00:00.000Z",
      formulaVersion: "quote-price@1",
    });
    expect(fetchImpl.mock.calls[0][0]).toContain("https://api.jup.ag/swap/v2/order?");
    expect(fetchImpl.mock.calls[0][0]).toContain("excludeRouters=jupiterz");
  });

  it("waits once on a queue refusal, then returns the transport result on the second", async () => {
    vi.useFakeTimers();
    const acquireSpy = vi
      .spyOn(queue, "acquire")
      .mockResolvedValueOnce({ admitted: false, retryAfterMs: 500 })
      .mockResolvedValueOnce({ admitted: false, retryAfterMs: 750 });
    const setTimeoutSpy = vi.spyOn(global, "setTimeout");

    const pending = getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;

    expect(acquireSpy).toHaveBeenCalledTimes(2);
    expect(acquireSpy.mock.calls[0][0]).toBe("normal");
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy.mock.calls[0][1]).toBe(500);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({ transport: { provider: "jupiter", retryAfterMs: 750 } });
  });

  it("treats a mismatching stored routerSetHash as a miss and refetches", async () => {
    fetchImpl.mockImplementation(() => okResponse(QUOTE_ONLY_FIXTURE));
    const freshHash = routerSetHashOf(orderedRoute());

    await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);

    const stale = await getComparisonQuote(
      { ...COMPARISON_INPUT, expectedRouterSetHash: "sha256:stale-policy" },
      queue,
      fetchImpl,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    if (!("quote" in stale)) throw new Error("expected a quote after the mismatch refetch");

    fetchImpl.mockClear();
    const hit = await getComparisonQuote(
      { ...COMPARISON_INPUT, expectedRouterSetHash: freshHash },
      queue,
      fetchImpl,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    if (!("quote" in hit)) throw new Error("expected a cache hit for the fresh hash");
    expect(hit.quote).toEqual(stale.quote);
  });

  it("maps a no-route response to CG_INSUFFICIENT_LIQUIDITY naming jupiter", async () => {
    fetchImpl.mockImplementation(() => okResponse({ ...QUOTE_ONLY_FIXTURE, routePlan: [] }));

    const result = await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);

    if (!("blocked" in result)) throw new Error("expected a blocked result");
    expect(result.blocked.reason).toBe("CG_INSUFFICIENT_LIQUIDITY");
    expect(result.blocked.detail.source).toBe("jupiter");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps an empty-transaction response to FUNDED_TAKER_INSUFFICIENT with the code", async () => {
    fetchImpl.mockImplementation(() => okResponse({ ...ERROR_CODES_FIXTURE, errorCode: 2 }));

    const result = await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);

    if (!("blocked" in result)) throw new Error("expected a blocked result");
    expect(result.blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(result.blocked.detail.errorCode).toBe(2);
  });

  it("returns the provider error as transport on a network failure", async () => {
    fetchImpl.mockRejectedValue(new TypeError("fetch failed"));

    const result = await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);

    if (!("transport" in result) || !("status" in result.transport)) {
      throw new Error("expected a ProviderUnavailableError transport");
    }
    expect(result.transport).toBeInstanceOf(ProviderUnavailableError);
    expect(result.transport.status).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns the provider error as transport on a non-ok response", async () => {
    fetchImpl.mockResolvedValue(new Response("rate limited upstream", { status: 503 }));

    const result = await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);

    if (!("transport" in result) || !("status" in result.transport)) {
      throw new Error("expected a ProviderUnavailableError transport");
    }
    expect(result.transport.status).toBe(503);
  });

  it("carries a present blockhash context through, string or number", async () => {
    for (const lastValidBlockHeight of ["300000001", 315000456]) {
      const loopQueue = new JupiterQueue(new MemoryKv(), BUDGETS);
      fetchImpl.mockImplementation(() => okResponse({ ...QUOTE_ONLY_FIXTURE, lastValidBlockHeight }));
      const result = await getComparisonQuote(COMPARISON_INPUT, loopQueue, fetchImpl);
      if (!("quote" in result)) throw new Error("expected a quote with a present context");
      expect(result.quote.lastValidBlockHeight).toBe(Number(lastValidBlockHeight));
    }
  });

  it("fails closed on a present-but-invalid blockhash context", async () => {
    fetchImpl.mockImplementation(() => okResponse({ ...QUOTE_ONLY_FIXTURE, lastValidBlockHeight: 0 }));

    const result = await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);

    if (!("transport" in result) || !("status" in result.transport)) {
      throw new Error("expected a ProviderUnavailableError transport");
    }
    expect(result.transport.status).toBe(0);
  });

  it("refetches when only the session state differs (dedup key separates them)", async () => {
    fetchImpl.mockImplementation(() => okResponse(QUOTE_ONLY_FIXTURE));

    await getComparisonQuote(COMPARISON_INPUT, queue, fetchImpl);
    await getComparisonQuote(
      { ...COMPARISON_INPUT, sessionState: "AFTER_HOURS" },
      queue,
      fetchImpl,
    );

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("getTakerTransaction", () => {
  let queue: JupiterQueue;
  let fetchImpl: Mock;

  beforeEach(() => {
    queue = new JupiterQueue(new MemoryKv(), BUDGETS);
    fetchImpl = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("always acquires kind reserve and never touches the dedup cache", async () => {
    fetchImpl.mockImplementation(() => okResponse(WITH_TAKER_FIXTURE));
    const acquireSpy = vi.spyOn(queue, "acquire");
    const getSpy = vi.spyOn(queue, "getDedupQuote");
    const putSpy = vi.spyOn(queue, "putDedupQuote");

    const result = (await getTakerTransaction(TAKER_INPUT, queue, fetchImpl)) as Extract<
      TakerQuoteResult,
      { quote: unknown }
    >;

    expect(acquireSpy).toHaveBeenCalledTimes(1);
    expect(acquireSpy.mock.calls[0][0]).toBe("reserve");
    expect(getSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = String(fetchImpl.mock.calls[0][0]);
    expect(url).toContain("taker=");
    expect(url).toContain("excludeRouters=jupiterz");
    expect(result.quote.mode).toBe("manual");
  });

  it("issues a fresh /order on every taker call", async () => {
    fetchImpl.mockImplementation(() => okResponse(WITH_TAKER_FIXTURE));

    await getTakerTransaction(TAKER_INPUT, queue, fetchImpl);
    await getTakerTransaction(TAKER_INPUT, queue, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0][0])).not.toBe("");
  });

  it("refuses through the reserve pool on a queue refusal", async () => {
    vi.useFakeTimers();
    const acquireSpy = vi
      .spyOn(queue, "acquire")
      .mockResolvedValueOnce({ admitted: false, retryAfterMs: 500 })
      .mockResolvedValueOnce({ admitted: false, retryAfterMs: 900 });

    const pending = getTakerTransaction(TAKER_INPUT, queue, fetchImpl);
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;

    expect(acquireSpy.mock.calls[0][0]).toBe("reserve");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({ transport: { provider: "jupiter", retryAfterMs: 900 } });
  });

  it("maps the Gate B error fixture to FUNDED_TAKER_INSUFFICIENT with the code", async () => {
    fetchImpl.mockImplementation(() => okResponse(ERROR_CODES_FIXTURE));

    const result = await getTakerTransaction(TAKER_INPUT, queue, fetchImpl);

    if (!("blocked" in result)) throw new Error("expected a blocked result");
    expect(result.blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(result.blocked.detail.errorCode).toBe(1);
    expect("unsignedTransaction" in result).toBe(false);
  });

  it("fails closed when a transaction-bearing order lacks the blockhash context", async () => {
    const withoutBlockhash: Record<string, unknown> = structuredClone(WITH_TAKER_FIXTURE);
    delete withoutBlockhash.lastValidBlockHeight;
    fetchImpl.mockImplementation(() => okResponse(withoutBlockhash));

    const result = await getTakerTransaction(TAKER_INPUT, queue, fetchImpl);

    expect("quote" in result).toBe(false);
    expect("transport" in result).toBe(true);
  });

  it("returns the unsigned transaction and a redacted taker hash on success", async () => {
    fetchImpl.mockImplementation(() => okResponse(WITH_TAKER_FIXTURE));

    const result = await getTakerTransaction(TAKER_INPUT, queue, fetchImpl);
    if (!("quote" in result) || !("unsignedTransaction" in result)) {
      throw new Error(`expected an unsigned transaction, got ${JSON.stringify(result)}`);
    }

    expect(result.unsignedTransaction).toBe(WITH_TAKER_FIXTURE.transaction);
    expect(result.routePlan).toEqual(WITH_TAKER_FIXTURE.routePlan);
    expect(result.quote.lastValidBlockHeight).toBe(300000000);
    expect(result.quote.feeBps).toBeNull();
    expect(result.quote.platformFee).toBeNull();
    expect(result.quote.takerHash).toMatch(/^addr:/);
    expect(result.quote.takerHash).not.toContain(TAKER);
    // 97.854123 raw NVDAx x 1.001701196801074 multiplier.
    expect(result.quote.outAmountBase).toBe("97854123");
    expect(result.quote.outAmountDisplay.startsWith("98.02")).toBe(true);
  });
});
