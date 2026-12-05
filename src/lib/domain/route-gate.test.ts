import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  HopTradeEvidenceSchema,
  PoolRequiredFieldsSchema,
  RouteHopSchema,
  RoutePlanStepSchema,
  VerificationRecordSchema,
  type RoutePlanStep,
} from "../contracts/entities";
import type { CoingeckoClient, PoolDocument, PoolTrade } from "../providers/coingecko";
import { ProviderUnavailableError } from "../providers/http";
import { verifyRoute } from "./route-gate";

// The committed fixtures are frozen as of this instant (same frozen clock the
// Gate A offline runs evaluate against).
const NOW_MS = Date.parse("2026-12-05T12:00:00Z");

const POOL_FIXTURE = JSON.parse(
  readFileSync(join("fixtures", "providers", "coingecko", "pool-hop.json"), "utf8"),
) as PoolDocument;

const TRADES_FIXTURE = (
  JSON.parse(
    readFileSync(join("fixtures", "providers", "coingecko", "pool-trades-fresh.json"), "utf8"),
  ) as { data: PoolTrade[] }
).data;

const ROUTE_PLAN: RoutePlanStep[] = (
  JSON.parse(
    readFileSync(join("fixtures", "providers", "jupiter", "routeplan-two-hop.json"), "utf8"),
  ) as { routePlan: unknown[] }
).routePlan.map((step) => RoutePlanStepSchema.parse(step));

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const NVDAX_MINT = "FxtureNVDaXMintFxtureNVDaXMint11111";
const AMM1 = "FxtureTwoHopAmm111111111111111111111111111111";
const AMM2 = "FxtureTwoHopAmm222222222222222222222222222222";

type TokenSide = { mint: string; symbol: string };

function setIncludedToken(doc: PoolDocument, relationship: "base_token" | "quote_token", side: TokenSide): void {
  const relationshipId = doc.data.relationships[relationship].data.id;
  const included = doc.included.find((entry) => entry.id === relationshipId);
  if (!included) throw new Error(`fixture template lost its ${relationship} included entry`);
  included.id = `solana/${side.mint}`;
  included.attributes = {
    address: side.mint,
    symbol: side.symbol,
    name: side.symbol,
    decimals: "6",
  };
  doc.data.relationships[relationship].data.id = included.id;
}

function poolDoc(
  ammKey: string,
  sides: { base?: TokenSide; quote?: TokenSide } = {},
  mutate?: (attrs: PoolDocument["data"]["attributes"]) => void,
): PoolDocument {
  const doc = structuredClone(POOL_FIXTURE);
  doc.data.id = `solana/${ammKey}`;
  doc.data.attributes.address = ammKey;
  if (sides.base) setIncludedToken(doc, "base_token", sides.base);
  if (sides.quote) setIncludedToken(doc, "quote_token", sides.quote);
  doc.data.attributes.name = `${sides.base?.symbol ?? "NVDAx"} / ${sides.quote?.symbol ?? "USDC"}`;
  mutate?.(doc.data.attributes);
  return doc;
}

/** Stub client serving mutated pool fixtures; unused methods are never called. */
function fakeCg(config: {
  pools: Record<string, PoolDocument | Error>;
  trades?: Record<string, PoolTrade[] | Error>;
}): { cg: CoingeckoClient; poolTrades: (poolAddress: string) => Promise<PoolTrade[]> } {
  const poolByAddress = vi.fn(async (ammKey: string) => {
    const entry = config.pools[ammKey];
    if (entry instanceof Error) throw entry;
    if (!entry) {
      throw new Error(`unexpected coingecko response shape for pools/${ammKey} (unresolvable)`);
    }
    return entry;
  });
  const poolTrades = vi.fn(async (poolAddress: string) => {
    const entry = config.trades?.[poolAddress];
    if (entry instanceof Error) throw entry;
    if (!entry) {
      throw new Error(`unexpected coingecko response shape for trades/${poolAddress} (unresolvable)`);
    }
    return entry;
  });
  // Test stub: only the two client methods the route gate consumes exist.
  const cg = { poolByAddress, poolTrades } as unknown as CoingeckoClient;
  return { cg, poolTrades };
}

/** Hop 1 USDC→wSOL (intermediate, forward orientation), hop 2 wSOL→NVDAx (variant side, reverse orientation). */
function freshSetup(): { cg: CoingeckoClient; poolTrades: (poolAddress: string) => Promise<PoolTrade[]> } {
  return fakeCg({
    pools: {
      [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
    },
    trades: { [AMM2]: structuredClone(TRADES_FIXTURE) },
  });
}

async function blockedReason(input: {
  routePlan?: RoutePlanStep[];
  pools: Record<string, PoolDocument | Error>;
  trades?: Record<string, PoolTrade[] | Error>;
  xstocksMint?: string;
}): Promise<{ reason: string; explanation: string; detail: Record<string, unknown> }> {
  const { cg } = fakeCg({ pools: input.pools, trades: input.trades });
  const result = await verifyRoute({
    routePlan: input.routePlan ?? ROUTE_PLAN,
    xstocksMint: input.xstocksMint ?? NVDAX_MINT,
    cg,
    nowMs: NOW_MS,
  });
  if (!("blocked" in result)) throw new Error(`expected a blocked receipt, got ${result.hops.length} hops`);
  return result.blocked;
}

describe("verifyRoute — SPEC-BE §4 steps 1–5", () => {
  it("fresh two-hop route passes with resolved pool identity, required fields, and variant-side trade evidence", async () => {
    const { cg, poolTrades } = freshSetup();
    const result = await verifyRoute({ routePlan: ROUTE_PLAN, xstocksMint: NVDAX_MINT, cg, nowMs: NOW_MS });
    expect("blocked" in result).toBe(false);
    if ("blocked" in result) throw new Error("unreachable");
    expect(result.hops).toHaveLength(2);
    for (const hop of result.hops) RouteHopSchema.parse(hop);

    const [intermediate, variant] = result.hops;
    expect(intermediate.ammKey).toBe(AMM1);
    expect(intermediate.pool).toEqual({
      ammKey: AMM1,
      baseTokenMint: USDC_MINT,
      quoteTokenMint: WSOL_MINT,
      baseTokenSymbol: "USDC",
      quoteTokenSymbol: "wSOL",
      dex: "raydium-clmm",
      poolCreatedAt: "2025-06-01T00:00:00Z",
    });
    expect(intermediate.tradeEvidence).toBeNull();
    expect(intermediate.inAmount).toBe(ROUTE_PLAN[0].swapInfo.inAmount);
    expect(intermediate.label).toBe(ROUTE_PLAN[0].swapInfo.label);

    expect(variant.ammKey).toBe(AMM2);
    PoolRequiredFieldsSchema.parse(variant.requiredFields);
    expect(variant.requiredFields.reserveInUsd).toBe(142350.42);
    HopTradeEvidenceSchema.parse(variant.tradeEvidence);
    expect(variant.tradeEvidence).toEqual({
      variantSide: true,
      blockTimestamp: "2026-12-05T11:42:00Z",
      anomalousExcluded: 1,
    });

    const verification = VerificationRecordSchema.parse(variant.verification);
    expect(verification.provider).toBe("coingecko");
    expect(verification.state).toBe("verified");
    expect(verification.formulaVersion).toBe("route-gate@1");
    expect(verification.responseHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(verification.endpoint).toBe(
      `onchain/networks/solana/pools/${AMM2}?include=base_token,quote_token,dex&include_composition=true`,
    );
    expect(verification.identifiers).toEqual({ ammKey: AMM2, inputMint: WSOL_MINT, outputMint: NVDAX_MINT, dex: "raydium-clmm" });
    expect(verification.observedAt).toBe("2026-12-05T12:00:00.000Z");

    // Only the variant-side pool is traded-checked, keyed by its amm key.
    expect(poolTrades).toHaveBeenCalledTimes(1);
    expect(poolTrades).toHaveBeenCalledWith(AMM2);
  });

  it("blocks CG_ROUTE_POOL_MISMATCH when the pool endpoint answers 404 (unindexed pool, not an outage)", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: new ProviderUnavailableError(404, JSON.stringify({ error: "pool not found" })),
      },
    });
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    expect(blocked.detail.hopIndex).toBe(1);
    expect(blocked.detail.ammKey).toBe(AMM2);
    expect(blocked.detail.status).toBe(404);
  });

  it("blocks CG_STALE_TRADE when the trades endpoint answers 404 (no recorded trades, not an outage)", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: new ProviderUnavailableError(404, JSON.stringify({ error: "no trades" })) },
    });
    expect(blocked.reason).toBe("CG_STALE_TRADE");
    expect(blocked.detail.ammKey).toBe(AMM2);
    expect(blocked.detail.qualifyingCount).toBe(0);
    expect(blocked.detail.anomalousExcluded).toBe(0);
  });

  it("propagates transport failures from the pool endpoint", async () => {
    const { cg } = fakeCg({ pools: { [AMM1]: new ProviderUnavailableError(503, "upstream down") } });
    await expect(
      verifyRoute({ routePlan: ROUTE_PLAN, xstocksMint: NVDAX_MINT, cg, nowMs: NOW_MS }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("propagates transport failures from the trades endpoint", async () => {
    const { cg } = fakeCg({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: new ProviderUnavailableError(429, "rate limited") },
    });
    await expect(
      verifyRoute({ routePlan: ROUTE_PLAN, xstocksMint: NVDAX_MINT, cg, nowMs: NOW_MS }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("blocks CG_ROUTE_POOL_MISMATCH when a hop's pool does not resolve", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        // AMM2 unresolvable: the stub throws the client's shape error.
      },
    });
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    expect(blocked.detail.hopIndex).toBe(1);
    expect(blocked.detail.ammKey).toBe(AMM2);
  });

  it("blocks CG_ROUTE_POOL_MISMATCH when the pool document's address differs from the requested amm key", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc("ADifferentPoolAddress11111111111111111111", {
          base: { mint: NVDAX_MINT, symbol: "NVDAx" },
          quote: { mint: WSOL_MINT, symbol: "wSOL" },
        }),
      },
    });
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    expect(blocked.detail.ammKey).toBe(AMM2);
  });

  it("blocks CG_ROUTE_POOL_MISMATCH when the pool's orientation contradicts the hop", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        // Unmutated NVDAx/USDC pool cannot serve the wSOL→NVDAx leg.
        [AMM2]: poolDoc(AMM2),
      },
    });
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    expect(blocked.detail.poolOrientation).toBe(`${NVDAX_MINT}/${USDC_MINT}`);
    expect(blocked.detail.hopOrientation).toBe(`${WSOL_MINT}/${NVDAX_MINT}`);
  });

  it("blocks CG_ROUTE_POOL_MISMATCH when pool token or dex identity is unresolvable", async () => {
    const doc = poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } });
    doc.included = doc.included.filter((entry) => entry.type !== "dex");
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: doc,
      },
    });
    expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
  });

  it("blocks CG_POOL_FIELD_MISSING for a null required numeric field", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          attrs.reserve_in_usd = null;
        }),
      },
    });
    expect(blocked.reason).toBe("CG_POOL_FIELD_MISSING");
    expect(blocked.detail.field).toBe("reserve_in_usd");
  });

  it("blocks CG_POOL_FIELD_MISSING when pool_created_at is absent", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          attrs.pool_created_at = null;
        }),
      },
    });
    expect(blocked.reason).toBe("CG_POOL_FIELD_MISSING");
    expect(blocked.detail.field).toBe("pool_created_at");
  });

  it("blocks CG_POOL_FIELD_INVALID for a negative required field", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          attrs.reserve_in_usd = "-142350.42";
        }),
      },
    });
    expect(blocked.reason).toBe("CG_POOL_FIELD_INVALID");
    expect(blocked.detail.field).toBe("reserve_in_usd");
  });

  it("blocks CG_POOL_FIELD_INVALID for a malformed required field", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          attrs.base_token_balance = "abc";
        }),
      },
    });
    expect(blocked.reason).toBe("CG_POOL_FIELD_INVALID");
    expect(blocked.detail.field).toBe("base_token_balance");
  });

  it("blocks CG_POOL_FIELD_INVALID when pool_created_at is not an ISO datetime", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          // Parses as a date but is not the ISO datetime the receipt carries.
          attrs.pool_created_at = "2025-06-01 00:00:00";
        }),
      },
    });
    expect(blocked.reason).toBe("CG_POOL_FIELD_INVALID");
    expect(blocked.detail.field).toBe("pool_created_at");
  });

  it("blocks CG_INSUFFICIENT_LIQUIDITY for a provider-supplied zero reserve", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          attrs.reserve_in_usd = "0";
        }),
      },
    });
    expect(blocked.reason).toBe("CG_INSUFFICIENT_LIQUIDITY");
  });

  it("blocks CG_INSUFFICIENT_LIQUIDITY for provider-supplied zero 24h volume", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }, (attrs) => {
          attrs.volume_usd.h24 = "0";
        }),
      },
    });
    expect(blocked.reason).toBe("CG_INSUFFICIENT_LIQUIDITY");
  });

  it("blocks CG_STALE_TRADE when no variant-side trade is within 24h", async () => {
    const stale = structuredClone(TRADES_FIXTURE).map((trade) => ({
      ...trade,
      attributes: { ...trade.attributes, block_timestamp: "2026-12-03T10:00:00Z" },
    }));
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: stale },
    });
    expect(blocked.reason).toBe("CG_STALE_TRADE");
    expect(blocked.detail.ammKey).toBe(AMM2);
  });

  it("blocks CG_STALE_TRADE when the trades response is empty", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: [] },
    });
    expect(blocked.reason).toBe("CG_STALE_TRADE");
  });

  it("blocks CG_STALE_TRADE when only anomalous trades fall in the window", async () => {
    const anomalyOnly = TRADES_FIXTURE.filter((trade) => trade.id === "trade-anomalous");
    expect(anomalyOnly).toHaveLength(1);
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: anomalyOnly },
    });
    expect(blocked.reason).toBe("CG_STALE_TRADE");
    expect(blocked.detail.anomalousExcluded).toBe(1);
  });

  it("blocks CG_STALE_TRADE when only future-dated trades fall in the window", async () => {
    const futureOnly = TRADES_FIXTURE.filter((trade) => trade.id === "trade-future");
    expect(futureOnly).toHaveLength(1);
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: futureOnly },
    });
    expect(blocked.reason).toBe("CG_STALE_TRADE");
    expect(blocked.detail.futureExcluded).toBe(1);
  });

  it("blocks CG_STALE_TRADE when the trades response is unusable (freshness cannot be verified)", async () => {
    const blocked = await blockedReason({
      pools: {
        [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
        [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      },
      trades: { [AMM2]: new Error("unexpected coingecko response shape for trades (malformed)") },
    });
    expect(blocked.reason).toBe("CG_STALE_TRADE");
    expect(JSON.stringify(blocked.detail)).toContain("malformed");
  });

  describe("route topology (§4 step 1)", () => {
    const servingPools = {
      [AMM1]: poolDoc(AMM1, { base: { mint: USDC_MINT, symbol: "USDC" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
      [AMM2]: poolDoc(AMM2, { base: { mint: NVDAX_MINT, symbol: "NVDAx" }, quote: { mint: WSOL_MINT, symbol: "wSOL" } }),
    };

    it("blocks an empty routePlan", async () => {
      const blocked = await blockedReason({ routePlan: [], pools: {} });
      expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    });

    it("blocks a leg whose amounts are not non-negative numbers", async () => {
      const plan = structuredClone(ROUTE_PLAN);
      plan[1].swapInfo.inAmount = "-5";
      expect((await blockedReason({ routePlan: plan, pools: servingPools })).reason).toBe("CG_ROUTE_POOL_MISMATCH");

      const malformed = structuredClone(ROUTE_PLAN);
      malformed[1].swapInfo.outAmount = "abc";
      expect((await blockedReason({ routePlan: malformed, pools: servingPools })).reason).toBe("CG_ROUTE_POOL_MISMATCH");
    });

    it("blocks a leg that does not chain from the previous leg's output", async () => {
      const plan = structuredClone(ROUTE_PLAN);
      plan[1].swapInfo.inputMint = "FxtureUnchainedMint1111111111111111111111";
      const blocked = await blockedReason({ routePlan: plan, pools: servingPools });
      expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
    });

    it("blocks a leg whose percent disagrees with its path share", async () => {
      const plan = structuredClone(ROUTE_PLAN);
      plan[1].percent = 50;
      expect((await blockedReason({ routePlan: plan, pools: servingPools })).reason).toBe("CG_ROUTE_POOL_MISMATCH");
    });

    it("blocks path shares that do not sum to 100", async () => {
      const plan = structuredClone(ROUTE_PLAN).map((step) => ({ ...step, percent: 60 }));
      expect((await blockedReason({ routePlan: plan, pools: servingPools })).reason).toBe("CG_ROUTE_POOL_MISMATCH");
    });

    it("blocks split paths that end at different output mints", async () => {
      const otherMint = "FxtureOtherOutputMint111111111111111111111";
      const plan: RoutePlanStep[] = [
        { ...structuredClone(ROUTE_PLAN[0]), percent: 50 },
        {
          swapInfo: {
            ammKey: AMM2,
            label: "Raydium CLMM",
            inputMint: USDC_MINT,
            outputMint: otherMint,
            inAmount: "50000000",
            outAmount: "1000",
          },
          percent: 50,
          bps: 5000,
          usdValue: 50,
        },
      ];
      expect((await blockedReason({ routePlan: plan, pools: servingPools })).reason).toBe("CG_ROUTE_POOL_MISMATCH");
    });

    it("blocks a route that does not end at the verified variant mint", async () => {
      const plan = structuredClone(ROUTE_PLAN).slice(0, 1);
      const blocked = await blockedReason({ routePlan: plan, pools: servingPools });
      expect(blocked.reason).toBe("CG_ROUTE_POOL_MISMATCH");
      expect(JSON.stringify(blocked.detail)).toContain(WSOL_MINT);
    });
  });
});
