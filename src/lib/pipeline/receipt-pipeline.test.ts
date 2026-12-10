/**
 * Receipt/preview pipeline tests (Task 26): the stub-condition table covers
 * all 20 canonical block reasons with the flow trigger named, plus the
 * success rows (NVDA judge path at the ADR-008 known answer, TSLA's
 * identical pipeline, preview success, preflight-from-env, shortfall
 * stays educational, deck-filled non-advisory copy, transport mapping).
 * Every row is a `Deps` stub over the fake world; nothing hits a network.
 */
import { describe, expect, it } from "vitest";

import { BlockedReceiptSchema, type BlockedReceipt } from "../contracts/blocked";
import type { PoolDocument } from "../providers/coingecko";
import { PreviewSuccessSchema, type PreviewSuccess } from "../contracts/preview";
import { ReceiptSchema, type Receipt } from "../contracts/receipt";
import { COPY_DECK } from "../copy/blocked-copy";
import { ProviderUnavailableError } from "../providers/http";
import { loadReceipt, saveReceipt } from "../store/receipt-store";
import {
  AMM_KEY,
  buildUnsignedTx,
  makeWorld,
  NVDAX_MINT,
  NOW_MS,
  orderBody,
  OTHER_MINT,
  serveDefaultOrders,
  TAKER,
  TSLAX_MINT,
  type World,
} from "./pipeline-fakes";
import { runPreviewFlow, runReceiptFlow, type PreviewFlowResult } from "./receipt-pipeline";

function expectBlocked(value: object): BlockedReceipt {
  if (!("status" in value) || value.status !== "blocked") {
    throw new Error(`expected a blocked receipt, got ${JSON.stringify(value).slice(0, 120)}`);
  }
  return BlockedReceiptSchema.parse(value);
}

function expectOk(value: Receipt | BlockedReceipt): Receipt {
  if (value.status !== "ok")
    throw new Error(`expected an ok receipt, blocked with ${value.reason}`);
  return ReceiptSchema.parse(value);
}

/** Narrows a preview result to the found branch, loudly. */
function expectFound(result: PreviewFlowResult): {
  found: true;
  response: PreviewSuccess | BlockedReceipt;
} {
  if (!result.found) throw new Error("expected the receipt to load");
  return result;
}

/** Runs the world's receipt flow and returns the schema-valid ok receipt. */
async function freshReceipt(world: World): Promise<Receipt> {
  const result = await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 });
  return expectOk(result);
}

/** Deck contract: explanation is whatFailed + whyItMatters, next action verbatim. */
function expectDeckCopy(blocked: BlockedReceipt, substituted = false): void {
  const deck = COPY_DECK[blocked.reason];
  const substitute = (text: string) => (substituted ? text.replaceAll("{variant}", "nvdax") : text);
  expect(blocked.explanation).toBe(substitute(`${deck.whatFailed} ${deck.whyItMatters}`));
  expect(blocked.safeNextAction).toBe(substitute(deck.safeNextAction));
  expect(blocked.explanation).not.toMatch(/\{[a-z-]+\}/);
}

/** Narrows the world's pool stub for mutation rows. */
function poolOf(world: World): PoolDocument {
  const pool = world.state.cg.pools[AMM_KEY];
  if (pool === undefined || pool instanceof Error) throw new Error("missing pool stub");
  return pool;
}

// ---------------------------------------------------------------------------
// Receipt-flow stub rows — the CG family, session, multiplier, onchain
// ---------------------------------------------------------------------------

describe("receipt flow — stub-condition table", () => {
  it("SPY request answers UNSUPPORTED_ASSET naming the admitted alternatives", async () => {
    const world = makeWorld();
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "SPY", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("UNSUPPORTED_ASSET");
    expect(blocked.detail.alternatives).toEqual(["NVDA", "TSLA"]);
    expect(blocked.detail.symbol).toBe("SPY");
    expectDeckCopy(blocked);
  });

  it("identity sources disagreeing on the mint answers CG_IDENTITY_CONFLICT", async () => {
    const world = makeWorld();
    world.state.cg.rwaTokens[0]!.mint = OTHER_MINT;
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_IDENTITY_CONFLICT");
    expectDeckCopy(blocked);
  });

  it("a CoinGecko outage answers the 200 CG_PROVIDER_UNAVAILABLE domain block", async () => {
    const world = makeWorld();
    world.state.cg.failRwaWith = new ProviderUnavailableError(500, "boom");
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_PROVIDER_UNAVAILABLE");
    expectDeckCopy(blocked);
  });

  it("an unreadable calendar answers SESSION_UNKNOWN", async () => {
    const world = makeWorld();
    world.state.alpaca.failCalendarWith = new ProviderUnavailableError(503, "calendar down");
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("SESSION_UNKNOWN");
    expectDeckCopy(blocked);
  });

  it("an Alpaca snapshot transport failure also folds to the 200 SESSION_UNKNOWN block", async () => {
    const world = makeWorld();
    world.state.alpaca.failSnapshotWith = new ProviderUnavailableError(500, "snapshot down");
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("SESSION_UNKNOWN");
    expectDeckCopy(blocked);
  });

  it("a REGULAR quote older than 15s answers STALE_REFERENCE and stops before any quote", async () => {
    const world = makeWorld();
    world.state.alpaca.quoteAgeMs = 20_000;
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("STALE_REFERENCE");
    // Task 15's shipped shape: the assembled context snapshot (last close
    // offered separately) rides in detail; no premium is ever composed.
    expect(blocked.detail.quoteAgeMs).toBe(20_000);
    expectDeckCopy(blocked);
    expect(world.orderCalls).toEqual([]);
  });

  it("disagreeing multiplier sources answer MULTIPLIER_CONFLICT", async () => {
    const world = makeWorld();
    world.state.xstocks.multiplier = "1.05";
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("MULTIPLIER_CONFLICT");
    expect(blocked.detail.apiValue).toBe("1.05");
    expect(blocked.detail.onchainValue).toBe("1");
    // The rawSymbol threads into the gate: the provenance endpoint names the
    // real symbol (this world pins rawSymbol "nvdax"), never the UNKNOWN fallback.
    expect((blocked.detail.sources as string[])[0]).toContain("public/assets/nvdax/multiplier");
    expectDeckCopy(blocked);
  });

  it("a paused mint answers ONCHAIN_PAUSED with the variant substituted", async () => {
    const world = makeWorld();
    world.state.solana.paused = true;
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("ONCHAIN_PAUSED");
    expect(blocked.explanation).toBe(
      "Transfers of nvdax are paused onchain right now. Even a valid quote cannot execute while the pause is active.",
    );
    expectDeckCopy(blocked, true);
  });

  it("a pool whose registry address mismatches the hop answers CG_ROUTE_POOL_MISMATCH", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    poolOf(world).data.attributes.address = "AnotherPoolAddress1111111111111111111111";
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    expect(blocked.detail.ammKey).toBe(AMM_KEY);
    expectDeckCopy(blocked);
  });

  it("a pool the registry cannot resolve (404) answers CG_ROUTE_POOL_MISMATCH", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    delete world.state.cg.pools[AMM_KEY];
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    expect(blocked.detail.cause).toBe("pool did not resolve (404)");
    expectDeckCopy(blocked);
  });

  it("a pools-endpoint outage folds to the 200 CG_PROVIDER_UNAVAILABLE domain block", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    world.state.cg.pools[AMM_KEY] = new ProviderUnavailableError(500, "pools down");
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_PROVIDER_UNAVAILABLE");
    expectDeckCopy(blocked);
  });

  it("a missing required pool field answers CG_POOL_FIELD_MISSING, never a zero fill", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    poolOf(world).data.attributes.reserve_in_usd = null;
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_POOL_FIELD_MISSING");
    expect(blocked.detail.field).toBe("reserve_in_usd");
    expectDeckCopy(blocked);
  });

  it("a negative pool field answers CG_POOL_FIELD_INVALID", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    poolOf(world).data.attributes.volume_usd.h24 = "-5";
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_POOL_FIELD_INVALID");
    expect(blocked.detail.field).toBe("volume_usd.h24");
    expectDeckCopy(blocked);
  });

  it("a zero reserve answers CG_INSUFFICIENT_LIQUIDITY", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    poolOf(world).data.attributes.reserve_in_usd = "0";
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_INSUFFICIENT_LIQUIDITY");
    expectDeckCopy(blocked);
  });

  it("no fresh variant-side trade answers CG_STALE_TRADE with the variant substituted", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    world.state.cg.trades[AMM_KEY] = [];
    const blocked = expectBlocked(
      await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }),
    );
    expect(blocked.reason).toBe("CG_STALE_TRADE");
    expect(blocked.explanation).toBe(
      "No verified nvdax trade in the last 24 hours on the route's pool. Without recent trading evidence, the quoted price cannot be trusted.",
    );
    expectDeckCopy(blocked, true);
  });
});

// ---------------------------------------------------------------------------
// Receipt flow success rows
// ---------------------------------------------------------------------------

describe("receipt flow — success rows", () => {
  it("the NVDA judge path composes the pinned $101.60 / +1.60% receipt", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }));

    expect(receipt.variant.underlying.symbol).toBe("NVDA");
    expect(receipt.variant.mint).toBe(NVDAX_MINT);
    expect(receipt.amountUsd).toBe(100);
    expect(receipt.premium.totalCashOutlay.value).toBe(101.6);
    expect(receipt.premium.referenceValue.value).toBe(100);
    expect(receipt.premium.allInBuyPremiumPct.value).toBe(1.6);
    // Diagnostics are never added into the total: both stay under
    // diagnostics and the outlay remains input + external network fee.
    expect(receipt.premium.diagnostics.sizeImpactPct).not.toBeNull();
    expect(receipt.premium.diagnostics.sizeImpactPct!.value).toBeGreaterThan(0);
    expect(receipt.premium.diagnostics.platformFee!.value).toBe(0.01);
    expect(receipt.premium.totalCashOutlay.value).toBe(101.6);
    expect(receipt.session.state).toBe("REGULAR");
    expect(receipt.quote.mode).toBe("manual");
    expect(receipt.quote.lastValidBlockHeight).toBeNull();
    expect(receipt.routeHops).toHaveLength(1);
    expect(receipt.preflight).toBeNull();
    expect(receipt.warnings.some((w) => w.kind === "iex_only_reference")).toBe(true);
    expect(receipt.receiptId.startsWith("rcpt_")).toBe(true);
    // The receipt was persisted for the 24h preview window.
    await expect(loadReceipt(world.deps.kv, receipt.receiptId)).resolves.toEqual(receipt);
  });

  it("feeds the real lowercase CoinGecko symbol and the pipeline passes it unchanged to the xstocks client", async () => {
    // Fixture-reality pin (xstocks 503 root cause): CoinGecko's token.symbol
    // is lower-case at runtime, so the fake world feeds "nvdax"; the pipeline
    // passes the raw symbol into the xstocks client unchanged, and the
    // client's boundary normalization (xstocks.test.ts pin) is what sends
    // the case-sensitive /public/assets/NVDAx/... request.
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }));

    expect(receipt.variant.rawSymbol).toBe("nvdax");
    expect(world.xstocksCalls.length).toBeGreaterThan(0);
    expect(world.xstocksCalls.every((symbol) => symbol === "nvdax")).toBe(true);
  });

  it("exactly one comparison /order and the pinned $25 quote run, never a taker order", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 });
    expect(world.orderCalls).toHaveLength(2);
    expect(world.orderCalls.every((url) => !url.includes("taker="))).toBe(true);
    expect(world.orderCalls.some((url) => url.includes("amount=100000000"))).toBe(true);
    expect(world.orderCalls.some((url) => url.includes("amount=25000000"))).toBe(true);
  });

  it("the TSLA success row runs the identical pipeline with its own fixtures", async () => {
    const world = makeWorld({ symbol: "TSLA" });
    serveDefaultOrders(world, TSLAX_MINT);
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "TSLA", amountUsd: 100 }));
    expect(receipt.variant.underlying.symbol).toBe("TSLA");
    expect(receipt.variant.mint).toBe(TSLAX_MINT);
    expect(receipt.variant.rawSymbol).toBe("tslax");
    expect(receipt.premium.totalCashOutlay.value).toBe(101.6);
    expect(receipt.premium.allInBuyPremiumPct.value).toBe(1.6);
    expect(receipt.routeHops[0]!.outputMint).toBe(TSLAX_MINT);
  });
});

// ---------------------------------------------------------------------------
// Preflight on the receipt route: data, never a decision
// ---------------------------------------------------------------------------

describe("receipt flow — preflight from env", () => {
  it("runs preflight from FUNDED_TAKER_PUBLIC_ADDRESS and never requests a taker order", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }));
    expect(receipt.preflight).not.toBeNull();
    expect(receipt.preflight!.displayTaker).toBe(TAKER);
    expect(receipt.preflight!.sufficient).toBe(true);
    expect(world.orderCalls.every((url) => !url.includes("taker="))).toBe(true);
    expect(world.orderCalls).toHaveLength(2);
  });

  it("with the env absent the flow stays educational: no preflight record", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }));
    expect(receipt.preflight).toBeNull();
  });

  it("a shortfall never blocks the educational receipt (SPEC-BE §7)", async () => {
    const world = makeWorld({ fundedTaker: TAKER, usdcBase: "101000000", solLamports: 500_000 });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 }));
    expect(receipt.status).toBe("ok");
    expect(receipt.preflight!.sufficient).toBe(false);
    expect(receipt.preflight!.shortfall).toBeDefined();
    // required USDC = 100 + $1 buffer = 101,000,000 base units, exactly met;
    // SOL is short by the fee + margin requirement.
    expect(receipt.preflight!.shortfall!.usdcBase).toBe("0");
    expect(Number(receipt.preflight!.shortfall!.solLamports)).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Preview flow stub rows
// ---------------------------------------------------------------------------

describe("preview flow — stub-condition table", () => {
  it("an unknown receipt id reports not found", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    const result = await runPreviewFlow(world.deps, {
      receiptId: "rcpt_missing",
      taker: TAKER,
      declaredRegion: null,
    });
    expect(result.found).toBe(false);
  });

  it("an expired receipt answers QUOTE_EXPIRED without any /order call", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    receipt.expiresAt = "2026-12-04T15:30:00Z";
    receipt.quote.expiresAt = receipt.expiresAt;
    await saveReceipt(world.deps.kv, receipt);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    expect(result.found).toBe(true);
    expect(expectBlocked(expectFound(result).response).reason).toBe("QUOTE_EXPIRED");
    expect(world.orderCalls.filter((url) => url.includes("taker="))).toHaveLength(0);
  });

  it("a spent blockhash context answers BLOCKHASH_EXPIRED", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    receipt.quote.lastValidBlockHeight = 100;
    await saveReceipt(world.deps.kv, receipt);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("BLOCKHASH_EXPIRED");
    expect(blocked.detail.observedBlockHeight).toBe(315_000_123);
  });

  it("a changed verified mint answers CG_IDENTITY_CONFLICT at the identity re-read", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    world.state.cg.rwaTokens[0]!.mint = OTHER_MINT;
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("CG_IDENTITY_CONFLICT");
  });

  it("decoded output differing from the receipt mint answers SPOOFED_MINT", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(OTHER_MINT, "500000"));
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("SPOOFED_MINT");
    expect(blocked.detail.receiptMint).toBe(NVDAX_MINT);
  });

  it("a mutated taker routePlan answers ROUTER_MISMATCH before the route gate runs", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receipt = await freshReceipt(world);
    // Retarget the taker order at a second pool: a different router set.
    const takerOrder = world.state.orders.find((o) => o.match === "taker=");
    if (takerOrder === undefined || takerOrder.body instanceof Error)
      throw new Error("missing taker order stub");
    const body = { ...(takerOrder.body as Record<string, unknown>) };
    const routePlan = structuredClone(body.routePlan) as Array<{ swapInfo: { ammKey: string } }>;
    routePlan[0]!.swapInfo.ammKey = "MutatedAmmKeyMutatedAmmKeyMutatedAmmKeyMutated12";
    body.routePlan = routePlan;
    world.state.orders = [{ match: "taker=", body }];
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("ROUTER_MISMATCH");
    expect(blocked.detail.receiptRouterSetHash).not.toBe(blocked.detail.orderRouterSetHash);
  });

  it("an empty-transaction taker order answers FUNDED_TAKER_INSUFFICIENT with jupiterErrorCode", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    world.state.orders = [
      {
        match: "taker=",
        body: { transaction: "", errorCode: 2, error: "insufficient SOL for gas" },
      },
    ];
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(blocked.detail.jupiterErrorCode).toBe(2);
  });

  it("an insufficient preflight blocks the preview with shortfall detail", async () => {
    const world = makeWorld({ fundedTaker: TAKER, usdcBase: "101", solLamports: 0 });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(blocked.detail.actualUsdc).toBe("101");
    expect(blocked.detail.requiredUsdc).toBe("101000000");
  });

  it("a simulation failure without a hook line answers SIMULATION_FAILED with a diagnosticId", async () => {
    const world = makeWorld({
      fundedTaker: TAKER,
      simulation: {
        ok: false,
        logs: ["Program log: bah"],
        err: { InstructionError: [1, { Custom: 7 }] },
      },
    });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("SIMULATION_FAILED");
    expect(String(blocked.detail.diagnosticId)).toMatch(/^sim_/);
    expect(blocked.detail.simulationLogs).toEqual(["Program log: bah"]);
  });

  it("an enforced hook rejecting the simulation answers TRANSFER_HOOK_FAILED", async () => {
    const hook = "Hook11111111111111111111111111111111111111";
    const world = makeWorld({
      fundedTaker: TAKER,
      hookProgramId: hook,
      simulation: {
        ok: false,
        logs: [`Program ${hook} failed: custom program error: 0x1`],
        err: null,
      },
    });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("TRANSFER_HOOK_FAILED");
    expect(blocked.detail.transferHookProgramId).toBe(hook);
    expect(String(blocked.detail.diagnosticId)).toMatch(/^sim_/);
  });

  it("a correct mint with a mismatching decoded amount also answers SPOOFED_MINT", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "123456"));
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("SPOOFED_MINT");
    expect(blocked.detail.expectedOutAmountBase).toBe("500000");
  });

  it("gating policy with an allowed declared region previews normally", async () => {
    const world = makeWorld({
      fundedTaker: TAKER,
      env: { REGION_POLICY: "gating" },
      prohibitedRegions: ["XX"],
    });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: "US",
    });
    if (!result.found) throw new Error("expected the receipt to load");
    if ("reason" in result.response)
      throw new Error(`expected success, blocked: ${result.response.reason}`);
    expect(result.response.simulation.ok).toBe(true);
  });

  it("a mint paused since the receipt answers ONCHAIN_PAUSED with the variant substituted", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    world.state.solana.paused = true;
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("ONCHAIN_PAUSED");
    expect(blocked.explanation).toBe(
      "Transfers of nvdax are paused onchain right now. Even a valid quote cannot execute while the pause is active.",
    );
    expectDeckCopy(blocked, true);
    expect(world.orderCalls.filter((url) => url.includes("taker="))).toHaveLength(0);
  });

  it("a multiplier that disagrees since the receipt answers MULTIPLIER_CONFLICT", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    world.state.xstocks.multiplier = "1.05";
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("MULTIPLIER_CONFLICT");
    expect(blocked.detail.apiValue).toBe("1.05");
    // The preview call site threads receipt.variant.rawSymbol the same way
    // (rawSymbol "nvdax" here), never the UNKNOWN fallback.
    expect((blocked.detail.sources as string[])[0]).toContain("public/assets/nvdax/multiplier");
    expectDeckCopy(blocked);
    expect(world.orderCalls.filter((url) => url.includes("taker="))).toHaveLength(0);
  });

  it("a $500 request against a $101-funded taker keeps the receipt educational and blocks the preview", async () => {
    const world = makeWorld({ fundedTaker: TAKER, usdcBase: "101000000" });
    serveDefaultOrders(world, NVDAX_MINT);
    // The $500 request fetches its own comparison quote.
    world.state.orders = [
      { match: "amount=500000000", body: orderBody(NVDAX_MINT) },
      ...world.state.orders,
    ];
    // The receipt flow stays educational: ok with the insufficient record.
    const receipt = expectOk(await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 500 }));
    expect(receipt.preflight!.sufficient).toBe(false);
    // required = 500 + $1 buffer = 501,000,000; actual 101,000,000.
    expect(receipt.preflight!.shortfall!.usdcBase).toBe("400000000");
    // The preview blocks on the same shortfall with the detail attached.
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(blocked.detail.actualUsdc).toBe("101000000");
    expect(blocked.detail.requiredUsdc).toBe("501000000");
  });

  it("gating policy with an unknown declared region answers REGION_DISABLED", async () => {
    const world = makeWorld({ fundedTaker: TAKER, env: { REGION_POLICY: "gating" } });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("REGION_DISABLED");
    expectDeckCopy(blocked);
  });

  it("gating policy with a prohibited declared region answers REGION_DISABLED", async () => {
    const world = makeWorld({
      fundedTaker: TAKER,
      env: { REGION_POLICY: "gating" },
      prohibitedRegions: ["XX"],
    });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: "XX",
    });
    expect(expectBlocked(expectFound(result).response).reason).toBe("REGION_DISABLED");
  });

  it("the educational comparison stays available while preview is region-disabled", async () => {
    const world = makeWorld({
      fundedTaker: TAKER,
      env: { REGION_POLICY: "gating" },
      prohibitedRegions: ["XX"],
    });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    const preview = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: "XX",
    });
    const blocked = expectBlocked(expectFound(preview).response);
    expect(blocked.reason).toBe("REGION_DISABLED");
    // The receipt flow answers ok under the same gating world.
    const again = await runReceiptFlow(world.deps, { asset: "NVDA", amountUsd: 100 });
    expect(expectOk(again).status).toBe("ok");
  });

  it("a region-disabled preview never requests the taker /order", async () => {
    const world = makeWorld({ fundedTaker: TAKER, env: { REGION_POLICY: "gating" } });
    serveDefaultOrders(world, NVDAX_MINT);
    const receipt = await freshReceipt(world);
    world.orderCalls.length = 0;
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    expect(expectBlocked(expectFound(result).response).reason).toBe("REGION_DISABLED");
    expect(world.orderCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Preview success and the fresh-order doctrine
// ---------------------------------------------------------------------------

describe("preview flow — success", () => {
  async function previewSuccess(world: World, receiptId: string): Promise<PreviewSuccess> {
    const result = await runPreviewFlow(world.deps, {
      receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    if (!result.found) throw new Error("expected the receipt to load");
    if ("reason" in result.response) {
      throw new Error(`expected success, blocked: ${result.response.reason}`);
    }
    return PreviewSuccessSchema.parse(result.response);
  }

  it("returns the §6.2 payload plus the additive route/slippage/fee fields", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receipt = await freshReceipt(world);
    world.orderCalls.length = 0;

    const success = await previewSuccess(world, receipt.receiptId);
    expect(success.simulation.ok).toBe(true);
    expect(success.simulation.diagnosticId).toMatch(/^sim_/);
    expect(success.decodedInstructions.length).toBeGreaterThan(0);
    const output = success.decodedInstructions.find((ix) => ix.mints.includes(NVDAX_MINT));
    expect(output).toBeDefined();
    expect(output!.rawAmounts).toContain("500000");
    expect(success.lastValidBlockHeight).toBe(315_000_456);
    expect(success.routeHops).toHaveLength(1);
    expect(success.slippageBps).toBe(50);
    expect(success.feeBps).toBe(10);
    expect(success.platformFee).not.toBeNull();
    expect(success.expiresAt > new Date(NOW_MS).toISOString()).toBe(true);
    // Exactly one fresh taker /order ran for this preview.
    expect(world.orderCalls.filter((url) => url.includes("taker="))).toHaveLength(1);
  });

  it("two previews force two fresh /order calls; the old transaction is never reused", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receipt = await freshReceipt(world);
    await previewSuccess(world, receipt.receiptId);
    await previewSuccess(world, receipt.receiptId);
    expect(world.orderCalls.filter((url) => url.includes("taker="))).toHaveLength(2);
  });

  it("verifies the taker order's own routePlan hop-for-hop before decoding", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receipt = await freshReceipt(world);
    poolOf(world).data.attributes.reserve_in_usd = null;
    const result = await runPreviewFlow(world.deps, {
      receiptId: receipt.receiptId,
      taker: TAKER,
      declaredRegion: null,
    });
    const blocked = expectBlocked(expectFound(result).response);
    expect(blocked.reason).toBe("CG_POOL_FIELD_MISSING");
  });
});
