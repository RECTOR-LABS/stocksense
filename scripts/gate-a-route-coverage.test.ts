import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { z } from "zod";

import type { RoutePlanStep } from "../src/lib/contracts/entities";
import { RoutePlanStepSchema } from "../src/lib/contracts/entities";
import {
  FROZEN_FIXTURE_NOW_MS,
  JUPITER_MIN_SPACING_MS,
  OFFLINE_FIXTURE,
  assertRouteTopology,
  checkTradeFreshness,
  createCgClient,
  fetchJupiterRoutePlan,
  offlineCgFetch,
  resolveIdentity,
  runGateA,
  verifyRouteHops,
} from "./gate-a-route-coverage";

const FIXTURE_DIR = join("fixtures", "providers", "coingecko");

// Fixture files are committed sanitized shapes owned by this task; parsing into
// these named views keeps mutation sites precise without `any`.
interface RwaDetailFixture {
  tokens: Array<{
    id: string;
    symbol?: string;
    platforms?: Record<string, string>;
    issuer_details?: { id?: string; name?: string };
  }>;
}

interface PoolFixture {
  data: { attributes: Record<string, unknown> };
}

interface PoolDocFixture {
  data: {
    id: string;
    type: string;
    attributes: Record<string, unknown>;
    relationships: Record<string, { data: { id: string; type: string } }>;
  };
  included: Array<{ id: string; type: string; attributes: Record<string, unknown> }>;
}

interface TradeFixture {
  attributes: { block_timestamp?: string; is_anomalous?: boolean };
}

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as T;
}

interface BuiltPool {
  ammKey: string;
  baseMint: string;
  baseSymbol: string;
  quoteMint: string;
  quoteSymbol: string;
}

/** Builds a pools/{ammKey} document in the committed fixture's shape. */
function makePoolDoc(pool: BuiltPool): PoolDocFixture {
  return {
    data: {
      id: `solana/${pool.ammKey}`,
      type: "pool",
      attributes: {
        address: pool.ammKey,
        name: `${pool.baseSymbol} / ${pool.quoteSymbol}`,
        base_token_id: `solana/${pool.baseMint}`,
        quote_token_id: `solana/${pool.quoteMint}`,
        reserve_in_usd: "50000.00",
        volume_usd: { h24: "1200.00", h6: "311.00" },
        base_token_price_usd: "102.15",
        quote_token_price_usd: "1.0002",
        base_token_balance: "489.52",
        quote_token_balance: "50000.00",
        base_token_liquidity_usd: "25000.00",
        quote_token_liquidity_usd: "25000.00",
        pool_created_at: "2025-06-01T00:00:00Z",
      },
      relationships: {
        base_token: { data: { id: `solana/${pool.baseMint}`, type: "token" } },
        quote_token: { data: { id: `solana/${pool.quoteMint}`, type: "token" } },
        dex: { data: { id: "raydium-clmm", type: "dex" } },
      },
    },
    included: [
      {
        id: `solana/${pool.baseMint}`,
        type: "token",
        attributes: { address: pool.baseMint, symbol: pool.baseSymbol, name: pool.baseSymbol, decimals: "6" },
      },
      {
        id: `solana/${pool.quoteMint}`,
        type: "token",
        attributes: { address: pool.quoteMint, symbol: pool.quoteSymbol, name: pool.quoteSymbol, decimals: "6" },
      },
      { id: "raydium-clmm", type: "dex", attributes: { name: "Raydium CLMM" } },
    ],
  };
}

interface StubReply {
  status: number;
  body: unknown;
}

// Bounded stub Response: boundedBackoffFetch reads ok/status/text and the
// CoinGecko client reads json — a full Response is unavailable in the stub.
function httpReply(reply: StubReply): Response {
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    text: async () => JSON.stringify(reply.body),
    json: async () => reply.body,
  } as unknown as Response;
}

/** Installs a stub global fetch routed by URL regex; returns the mock for call assertions. */
function stubFetch(routes: Array<[RegExp, StubReply]>) {
  const fn = vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    for (const [pattern, reply] of routes) {
      if (pattern.test(url)) return httpReply(reply);
    }
    return httpReply({ status: 404, body: { error: "unrouted" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/**
 * `boundedBackoffFetch` invokes `fetch(url, init)`; the stub only declares the
 * input it routes on, so the recorded call is widened back to the wire shape.
 */
function firstFetchCall(fn: Mock<(input: string | URL | Request) => Promise<Response>>): [string, RequestInit] {
  return fn.mock.calls[0] as unknown as [string, RequestInit];
}

function cgRoutes(
  rwaOverrides: Record<string, StubReply> = {},
  poolReply?: StubReply,
): Array<[RegExp, StubReply]> {
  return [
    [/\/rwas\/list$/, { status: 200, body: readFixture<unknown[]>("rwas-list.json") }],
    [/\/rwas\/issuers\/list$/, { status: 200, body: readFixture<unknown[]>("rwas-issuers-list.json") }],
    [
      /\/rwas\/nvda(\?|$)/,
      rwaOverrides.nvda ?? { status: 200, body: readFixture<RwaDetailFixture>("rwa-nvda.json") },
    ],
    [
      /\/rwas\/tsla(\?|$)/,
      rwaOverrides.tsla ?? { status: 200, body: readFixture<RwaDetailFixture>("rwa-tsla.json") },
    ],
    [
      /\/pools\/[^/]+\/trades$/,
      { status: 200, body: readFixture<{ data: unknown[] }>("pool-trades-fresh.json") },
    ],
    [/\/pools\/[^/]+$/, poolReply ?? { status: 200, body: readFixture("pool-hop.json") }],
  ];
}

function oneHopRoute(): RoutePlanStep[] {
  return [
    {
      swapInfo: {
        ammKey: OFFLINE_FIXTURE.poolAmmKey,
        label: "Raydium CLMM",
        inputMint: OFFLINE_FIXTURE.usdcMint,
        outputMint: OFFLINE_FIXTURE.nvdaXMint,
        inAmount: "100000000",
        outAmount: "97854123",
      },
      percent: 100,
      bps: 10000,
      usdValue: 100.42,
    },
  ];
}

const SERIAL_MID_MINT = "FxtureMidwayMintFxtureMidwayMint111111";
const SERIAL_HOP1_AMM_KEY = "FxtureSerialHop1PoolFxtureSerialHop1Pool111";
const SERIAL_HOP1_POOL: BuiltPool = {
  ammKey: SERIAL_HOP1_AMM_KEY,
  baseMint: SERIAL_MID_MINT,
  baseSymbol: "MID",
  quoteMint: OFFLINE_FIXTURE.usdcMint,
  quoteSymbol: "USDC",
};

function leg(
  ammKey: string,
  inputMint: string,
  outputMint: string,
  percent: number,
): RoutePlanStep {
  return {
    swapInfo: {
      ammKey,
      label: "Raydium CLMM",
      inputMint,
      outputMint,
      inAmount: "100000000",
      outAmount: "97854123",
    },
    percent,
    bps: 10000,
    usdValue: 100.42,
  };
}

/** USDC → intermediate → NVDAx, serial: each leg carries the path share (100). */
function serialRoute(percentSecondLeg = 100): RoutePlanStep[] {
  return [
    leg(SERIAL_HOP1_AMM_KEY, OFFLINE_FIXTURE.usdcMint, SERIAL_MID_MINT, 100),
    leg(OFFLINE_FIXTURE.poolAmmKey, SERIAL_MID_MINT, OFFLINE_FIXTURE.nvdaXMint, percentSecondLeg),
  ];
}

function poolFixtureWith(attributes: Record<string, unknown>): PoolFixture {
  const pool = readFixture<PoolFixture>("pool-hop.json");
  Object.assign(pool.data.attributes, attributes);
  return pool;
}

function tradesWith(attributes: Partial<TradeFixture["attributes"]>): TradeFixture[] {
  const trades = readFixture<{ data: TradeFixture[] }>("pool-trades-fresh.json").data;
  return trades.map((trade) => ({ ...trade, attributes: { ...trade.attributes, ...attributes } }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveIdentity", () => {
  it("resolves the NVDA judge identity: RWA id, xStocks-variant Solana mint, Ondo variant", async () => {
    stubFetch(cgRoutes());
    const result = await resolveIdentity(["NVDA"], createCgClient());
    expect(result.ok).toBe(true);
    const [nvda] = result.assets;
    expect(nvda.rwaId).toBe("nvda");
    expect(nvda.mint).toBe(OFFLINE_FIXTURE.nvdaXMint);
    expect(nvda.ondoVariantId).toBe("nvda-ondo");
    expect(nvda.ondoSymbol).toBe("nvdaon");
    expect(result.issuers.xstocksId).toBe("xstocks-ecosystem");
    expect(result.issuers.ondoId).toBe("ondo-markets");
    expect(nvda.notes).toHaveLength(0);
  });

  it("resolves TSLA through the same endpoints; a missing second issuer for a non-judge asset does not fail", async () => {
    stubFetch(cgRoutes());
    const result = await resolveIdentity(["NVDA", "TSLA"], createCgClient());
    expect(result.ok).toBe(true);
    const tsla = result.assets.find((asset) => asset.symbol === "TSLA");
    expect(tsla?.rwaId).toBe("tsla");
    expect(tsla?.mint).toBe("FxtureTSLaXMintFxtureTSLaXMint1111111");
    expect(tsla?.ondoVariantId).toBeUndefined();
    expect(tsla?.notes.some((note) => note.toLowerCase().includes("ondo"))).toBe(true);
  });

  it("throws CG_IDENTITY_CONFLICT when two conflicting mints claim the variant", async () => {
    const conflicting = readFixture<RwaDetailFixture>("rwa-nvda.json");
    conflicting.tokens.push({
      id: "nvda-xstocks-imposter",
      symbol: "nvdax",
      platforms: { solana: "FxtureImposterMintFxtureImposterMint111111" },
      issuer_details: { id: "xstocks-ecosystem", name: "xStocks" },
    });
    stubFetch(cgRoutes({ nvda: { status: 200, body: conflicting } }));
    await expect(resolveIdentity(["NVDA"], createCgClient())).rejects.toMatchObject({
      reason: "CG_IDENTITY_CONFLICT",
    });
  });

  it("fails closed without throwing when an asset is absent from the catalogue list", async () => {
    stubFetch(cgRoutes());
    const result = await resolveIdentity(["FOO"], createCgClient());
    expect(result.ok).toBe(false);
    expect(result.assets[0]?.rwaId).toBeUndefined();
    expect(result.assets[0]?.notes.length).toBeGreaterThan(0);
  });
});

describe("verifyRouteHops", () => {
  it("passes a one-hop NVDAx route and flags it variant-side", async () => {
    stubFetch(cgRoutes());
    const hops = await verifyRouteHops(oneHopRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops).toHaveLength(1);
    expect(hops[0].ok).toBe(true);
    expect(hops[0].variantSide).toBe(true);
    expect(hops[0].dex).toBe("Raydium CLMM");
    expect(hops[0].reserveInUsd).toBeCloseTo(142350.42, 2);
    expect(hops[0].poolCreatedAt).toBe("2025-06-01T00:00:00Z");
  });

  it("passes a two-leg serial route whose legs each carry 100", async () => {
    // Jupiter's flat routePlan gives every leg of a serial path the path's
    // share (100), so the sum-across-legs reading would reject real routes.
    const hop2Pool = makePoolDoc({
      ammKey: OFFLINE_FIXTURE.poolAmmKey,
      baseMint: OFFLINE_FIXTURE.nvdaXMint,
      baseSymbol: "NVDAx",
      quoteMint: SERIAL_MID_MINT,
      quoteSymbol: "MID",
    });
    stubFetch([
      ...cgRoutes().slice(0, -1),
      [
        /\/pools\/FxtureSerialHop1Pool[^/]*$/,
        { status: 200, body: makePoolDoc(SERIAL_HOP1_POOL) },
      ],
      [/\/pools\/[^/]+$/, { status: 200, body: hop2Pool }],
    ]);
    const hops = await verifyRouteHops(serialRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops).toHaveLength(2);
    expect(hops[0].ok).toBe(true);
    expect(hops[0].variantSide).toBe(false);
    expect(hops[1].ok).toBe(true);
    expect(hops[1].variantSide).toBe(true);
  });

  it("throws CG_ROUTE_POOL_MISMATCH when the path shares do not sum to 100", async () => {
    stubFetch(cgRoutes());
    const route = oneHopRoute();
    route[0].percent = 50;
    await expect(
      verifyRouteHops(route, OFFLINE_FIXTURE.nvdaXMint, createCgClient()),
    ).rejects.toMatchObject({ reason: "CG_ROUTE_POOL_MISMATCH" });
    expect(() => assertRouteTopology(route)).toThrow(/path shares sum to 50/);
  });

  it("records CG_ROUTE_POOL_MISMATCH when a hop ammKey is absent from pool data", async () => {
    stubFetch(cgRoutes({}, { status: 404, body: { error: "not found" } }));
    const hops = await verifyRouteHops(oneHopRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops[0].ok).toBe(false);
    expect(hops[0].reason).toBe("CG_ROUTE_POOL_MISMATCH");
  });

  it("records CG_POOL_FIELD_MISSING when reserve_in_usd is absent", async () => {
    const pool = readFixture<PoolFixture>("pool-hop.json");
    delete pool.data.attributes.reserve_in_usd;
    stubFetch(cgRoutes({}, { status: 200, body: pool }));
    const hops = await verifyRouteHops(oneHopRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops[0].ok).toBe(false);
    expect(hops[0].reason).toBe("CG_POOL_FIELD_MISSING");
  });

  it("records CG_POOL_FIELD_INVALID on a negative value", async () => {
    stubFetch(cgRoutes({}, { status: 200, body: poolFixtureWith({ base_token_balance: "-12.5" }) }));
    const hops = await verifyRouteHops(oneHopRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops[0].ok).toBe(false);
    expect(hops[0].reason).toBe("CG_POOL_FIELD_INVALID");
  });

  it("records CG_INSUFFICIENT_LIQUIDITY on a numeric zero reserve", async () => {
    stubFetch(cgRoutes({}, { status: 200, body: poolFixtureWith({ reserve_in_usd: "0" }) }));
    const hops = await verifyRouteHops(oneHopRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops[0].ok).toBe(false);
    expect(hops[0].reason).toBe("CG_INSUFFICIENT_LIQUIDITY");
  });

  it("records CG_ROUTE_POOL_MISMATCH when the pool orientation contradicts the hop mints", async () => {
    const pool = readFixture<PoolDocFixture>("pool-hop.json");
    pool.included[1].attributes.address = "FxtureOtherMintFxtureOtherMint111111111";
    stubFetch(cgRoutes({}, { status: 200, body: pool }));
    const hops = await verifyRouteHops(oneHopRoute(), OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops[0].ok).toBe(false);
    expect(hops[0].reason).toBe("CG_ROUTE_POOL_MISMATCH");
  });

  it("throws CG_ROUTE_POOL_MISMATCH when the route does not end at the variant mint", async () => {
    stubFetch(cgRoutes());
    const route = [
      leg(SERIAL_HOP1_AMM_KEY, OFFLINE_FIXTURE.usdcMint, SERIAL_MID_MINT, 100),
      leg(OFFLINE_FIXTURE.poolAmmKey, SERIAL_MID_MINT, "FxtureWrongMintFxtureWrongMint1111111", 100),
    ];
    await expect(
      verifyRouteHops(route, OFFLINE_FIXTURE.nvdaXMint, createCgClient()),
    ).rejects.toThrow(/verified variant mint/);
  });
});

describe("assertRouteTopology", () => {
  it("accepts a 50/50 split into two one-leg paths", () => {
    const route = [
      leg("FxtureSplitHopAPoolFxtureSplitHopAPool1111", OFFLINE_FIXTURE.usdcMint, OFFLINE_FIXTURE.nvdaXMint, 50),
      leg("FxtureSplitHopBPoolFxtureSplitHopBPool1111", OFFLINE_FIXTURE.usdcMint, OFFLINE_FIXTURE.nvdaXMint, 50),
    ];
    expect(() => assertRouteTopology(route)).not.toThrow();
  });

  it("rejects a route that does not start at USDC", () => {
    const route = serialRoute();
    route[0].swapInfo.inputMint = "FxtureNotUsdcMintFxtureNotUsdcMint1111111";
    expect(() => assertRouteTopology(route)).toThrow(/not USDC/);
  });

  it("rejects a serial leg whose percent disagrees with its path share", () => {
    expect(() => assertRouteTopology(serialRoute(60))).toThrow(/disagrees with the path share/);
  });

  it("rejects paths that end at different mints", () => {
    const route = [
      leg("FxtureSplitHopAPoolFxtureSplitHopAPool1111", OFFLINE_FIXTURE.usdcMint, OFFLINE_FIXTURE.nvdaXMint, 50),
      leg(
        "FxtureSplitHopBPoolFxtureSplitHopBPool1111",
        OFFLINE_FIXTURE.usdcMint,
        "FxtureWrongMintFxtureWrongMint1111111",
        50,
      ),
    ];
    expect(() => assertRouteTopology(route)).toThrow(/ends at/);
  });
});

describe("checkTradeFreshness", () => {
  const NOW = FROZEN_FIXTURE_NOW_MS;

  it("passes with at least one non-anomalous trade within 24h", () => {
    const trades = readFixture<{ data: TradeFixture[] }>("pool-trades-fresh.json").data;
    const result = checkTradeFreshness(trades, NOW);
    expect(result.ok).toBe(true);
    expect(result.qualifyingCount).toBe(1);
    expect(result.newestQualifyingTimestamp).toBe("2026-12-05T11:42:00Z");
    expect(result.anomalousExcluded).toBe(1);
    expect(result.futureExcluded).toBe(1);
  });

  it("returns CG_STALE_TRADE when only anomalous trades exist", () => {
    const result = checkTradeFreshness(tradesWith({ is_anomalous: true }), NOW);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("CG_STALE_TRADE");
  });

  it("returns CG_STALE_TRADE when only future-dated trades exist", () => {
    const trades = tradesWith({ is_anomalous: false, block_timestamp: "2027-01-01T00:00:00Z" });
    const result = checkTradeFreshness(trades, NOW);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("CG_STALE_TRADE");
    expect(result.futureExcluded).toBe(trades.length);
  });

  it("returns CG_STALE_TRADE when the newest non-anomalous trade is older than 24h", () => {
    const trades = tradesWith({ is_anomalous: false, block_timestamp: "2026-12-03T00:00:00Z" });
    const result = checkTradeFreshness(trades, NOW);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("CG_STALE_TRADE");
  });
});

describe("createCgClient", () => {
  it("targets the pro-api base with the analyst key header", async () => {
    const fn = stubFetch(cgRoutes());
    const cg = createCgClient({ apiKey: "analyst-test-key" });
    expect(await cg.rwasList()).toHaveLength(3);
    const [url, init] = firstFetchCall(fn);
    expect(new URL(url).origin).toBe("https://pro-api.coingecko.com");
    expect(new Headers(init.headers).get("x-cg-pro-api-key")).toBe("analyst-test-key");
  });

  it("omits the key header when no key is configured", async () => {
    const fn = stubFetch(cgRoutes());
    await createCgClient().rwasList();
    const [, init] = firstFetchCall(fn);
    expect(new Headers(init.headers).get("x-cg-pro-api-key")).toBeNull();
  });

  it("maps 404s to null for rwa/pool and to [] for trades", async () => {
    stubFetch([
      [/\/rwas\/tsla(\?|$)/, { status: 404, body: { error: "not found" } }],
      [/\/rwas\/nvda(\?|$)/, { status: 200, body: readFixture<RwaDetailFixture>("rwa-nvda.json") }],
      [/\/pools\/unknown-key$/, { status: 404, body: { error: "not found" } }],
      [/\/pools\/unknown-pool\/trades$/, { status: 404, body: { error: "not found" } }],
    ]);
    const cg = createCgClient();
    expect(await cg.rwa("tsla")).toBeNull();
    expect(await cg.rwa("nvda")).not.toBeNull();
    expect(await cg.pool("unknown-key")).toBeNull();
    expect(await cg.trades("unknown-pool")).toEqual([]);
  });
});

describe("runGateA (offline fixtures)", () => {
  it("passes end to end and writes day-1 and per-symbol evidence into the evidence root", async () => {
    stubFetch(cgRoutes());
    const root = await mkdtemp(join(tmpdir(), "gate-a-test-"));
    try {
      const result = await runGateA({ offlineFixtures: true, evidenceRoot: root });
      expect(result.pass).toBe(true);
      expect(result.resolution).toBeUndefined();

      const nvdaEvidence = JSON.parse(
        await readFile(join(root, "catalogue", "nvda", "gate-a.json"), "utf8"),
      );
      expect(nvdaEvidence.pass).toBe(true);
      expect(nvdaEvidence.mode).toBe("offline-fixtures");
      expect(nvdaEvidence.jupiter.routingSource).toBe("offline-fixture");
      expect(nvdaEvidence.route.hops[0].ammKey).toBe(OFFLINE_FIXTURE.poolAmmKey);
      expect(nvdaEvidence.trades[OFFLINE_FIXTURE.poolAmmKey].ok).toBe(true);
      // Single-attempt runs still record their one attempt (no hidden rolls).
      expect(nvdaEvidence.attempts).toHaveLength(1);
      expect(nvdaEvidence.attempts[0]).toMatchObject({ attempt: 1, ok: true });

      const day1Files = await readdir(join(root, "day-1"));
      expect(day1Files.some((f) => f.startsWith("gate-a-") && f.endsWith(".json"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("records every re-roll attempt on a failing check with a resolution note", async () => {
    const pool = readFixture<PoolFixture>("pool-hop.json");
    delete pool.data.attributes.reserve_in_usd;
    stubFetch(cgRoutes({}, { status: 200, body: pool }));
    const root = await mkdtemp(join(tmpdir(), "gate-a-test-"));
    try {
      const result = await runGateA({ offlineFixtures: true, evidenceRoot: root });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("CG_POOL_FIELD_MISSING");
      expect(result.resolution).toContain("5/5 quote attempts");
      const day1Files = await readdir(join(root, "day-1"));
      const day1 = JSON.parse(await readFile(join(root, "day-1", day1Files[0]), "utf8"));
      expect(day1.pass).toBe(false);
      expect(day1.resolution).toContain("CG_POOL_FIELD_MISSING");
      expect(day1.maxQuoteAttemptsPerSymbol).toBe(5);
      expect(day1.symbols.NVDA.attempts).toHaveLength(5);
      expect(day1.symbols.NVDA.attempts.every((a: { ok: boolean }) => !a.ok)).toBe(true);
      // The failed symbol writes no per-symbol catalogue evidence.
      expect(existsSync(join(root, "catalogue", "nvda", "gate-a.json"))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

// Imports offlineCgFetch to pin its shape for the CLI run; detailed behavior is
// covered by the runGateA offline tests through the same fetch stubbing path.
describe("offlineCgFetch", () => {
  it("serves committed CoinGecko fixtures and 404s unknown paths", async () => {
    const fetchImpl = offlineCgFetch();
    const ok = await fetchImpl("https://pro-api.coingecko.com/api/v3/rwas/list");
    expect(ok.ok).toBe(true);
    const body = JSON.parse(await ok.text()) as unknown[];
    expect(body).toHaveLength(3);
    const missing = await fetchImpl("https://pro-api.coingecko.com/api/v3/rwas/does-not-exist");
    expect(missing.ok).toBe(false);
    expect(missing.status).toBe(404);
  });
});

describe("runGateA (live guard rails)", () => {
  it("defaults offline runs to a temp evidence root and stamps fixture mode", async () => {
    stubFetch(cgRoutes());
    const result = await runGateA({ offlineFixtures: true });
    expect(result.pass).toBe(true);
    expect(result.evidencePath).toBeDefined();
    expect(result.evidencePath?.startsWith(tmpdir())).toBe(true);
    try {
      const day1 = JSON.parse(await readFile(result.evidencePath as string, "utf8"));
      expect(day1.mode).toBe("offline-fixtures");
      expect(day1.symbols.NVDA.mode).toBe("offline-fixtures");
    } finally {
      // evidencePath is <root>/day-1/gate-a-<date>.json
      const root = join(result.evidencePath as string, "..", "..");
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to write offline evidence inside the live evidence tree", async () => {
    await expect(
      runGateA({ offlineFixtures: true, evidenceRoot: join("evidence", "offline") }),
    ).rejects.toThrow(/must not write into the live evidence tree/);
    // The refused target stays unwritten; the live evidence tree itself may
    // legitimately exist once Task 7 commits real gate evidence.
    expect(existsSync(join("evidence", "offline"))).toBe(false);
  });

  it("fails fast on a missing COINGECKO_API_KEY before any network call", async () => {
    const fn = stubFetch([]);
    const root = await mkdtemp(join(tmpdir(), "gate-a-env-"));
    try {
      const result = await runGateA({ apiKey: undefined, evidenceRoot: root });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("COINGECKO_API_KEY");
      expect(fn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("classifies CoinGecko 5xx transport failures with body detail", async () => {
    stubFetch([
      [
        /\/rwas\/(issuers\/)?list$/,
        { status: 503, body: { status: { error_code: 503, error_message: "service unavailable" } } },
      ],
    ]);
    const root = await mkdtemp(join(tmpdir(), "gate-a-cg-"));
    try {
      const result = await runGateA({ apiKey: "test-key", evidenceRoot: root, backoff: { baseMs: 1 } });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("CG_PROVIDER_UNAVAILABLE");
      expect(result.resolution).toContain("coingecko");
      expect(result.resolution).toContain("503");
      expect(result.resolution).toContain("service unavailable");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("labels CoinGecko network failures as CG_PROVIDER_UNAVAILABLE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    const root = await mkdtemp(join(tmpdir(), "gate-a-cg-net-"));
    try {
      const result = await runGateA({ apiKey: "test-key", evidenceRoot: root, backoff: { baseMs: 1 } });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("CG_PROVIDER_UNAVAILABLE");
      expect(result.resolution).toContain("coingecko network failure");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("runGateA (live bounded re-roll)", () => {
  const DEAD_POOL = "FxtureDeadPoolFxtureDeadPoolFxtureDeadPo";
  const ORDER_PATH = "/swap/v2/order";

  /**
   * Live stub whose Jupiter /order answers per requested output mint: the
   * first `refusedAttemptsByMint` orders per mint win with a non-Metis router
   * (refused before pool verification), the next `deadAttemptsByMint` route
   * over `deadPoolKey` (404 at pools/{ammKey}), the rest over the indexed
   * fixture pool. pools/{ammKey} documents are generated per remembered
   * route mint so both symbols verify against their own variant pool.
   */
  function stubLiveFetch(opts: {
    deadPoolKey: string;
    deadAttemptsByMint?: Record<string, number>;
    refusedAttemptsByMint?: Record<string, number>;
    /** Mint → 1-based call number from which /order answers HTTP 500 permanently. */
    transportFailAtByMint?: Record<string, number>;
    /** Mint → trades for that mint's pool answer with a stale (> 24h) history. */
    staleTradesByMint?: Record<string, boolean>;
  }): Mock<(input: string | URL | Request) => Promise<Response>> {
    const orderCallsByMint = new Map<string, number>();
    const poolMintByAmm = new Map<string, string>();
    const fn = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const u = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      if (u.pathname.endsWith(ORDER_PATH)) {
        const mint = u.searchParams.get("outputMint") ?? "";
        const callNo = orderCallsByMint.get(mint) ?? 0;
        orderCallsByMint.set(mint, callNo + 1);
        const refusedNo = opts.refusedAttemptsByMint?.[mint] ?? 0;
        const transportFailAt = opts.transportFailAtByMint?.[mint];
        if (transportFailAt !== undefined && callNo >= transportFailAt - 1) {
          return httpReply({ status: 500, body: { error: "upstream transport failure" } });
        }
        const refused = callNo < refusedNo;
        const dead = !refused && callNo < refusedNo + (opts.deadAttemptsByMint?.[mint] ?? 0);
        const ammKey = refused || dead ? opts.deadPoolKey : OFFLINE_FIXTURE.poolAmmKey;
        poolMintByAmm.set(ammKey, mint);
        return httpReply({
          status: 200,
          body: {
            mode: "manual",
            router: refused ? "dflow" : "metis",
            routingSource: refused ? "dflow" : "metis",
            inAmount: "100000000",
            outAmount: "97854123",
            routePlan: [
              {
                swapInfo: {
                  ammKey,
                  label: "Raydium CLMM",
                  inputMint: OFFLINE_FIXTURE.usdcMint,
                  outputMint: mint,
                  inAmount: "100000000",
                  outAmount: "97854123",
                },
                percent: 100,
                bps: 10000,
                usdValue: 100.42,
              },
            ],
          },
        });
      }
      if (/\/pools\/[^/]+\/trades$/.test(u.pathname)) {
        const ammKey = /\/pools\/([^/]+)\/trades$/.exec(u.pathname)?.[1] ?? "";
        if (opts.staleTradesByMint?.[poolMintByAmm.get(ammKey) ?? ""]) {
          return httpReply({
            status: 200,
            body: {
              data: tradesWith({ is_anomalous: false, block_timestamp: "2026-12-03T00:00:00Z" }),
            },
          });
        }
        return httpReply({
          status: 200,
          body: readFixture<{ data: unknown[] }>("pool-trades-fresh.json"),
        });
      }
      const poolMatch = /\/pools\/([^/]+)$/.exec(u.pathname);
      if (poolMatch !== null) {
        if (poolMatch[1] === opts.deadPoolKey) {
          return httpReply({ status: 404, body: { error: "pool not indexed" } });
        }
        const baseMint = poolMintByAmm.get(poolMatch[1]) ?? OFFLINE_FIXTURE.nvdaXMint;
        return httpReply({
          status: 200,
          body: makePoolDoc({
            ammKey: poolMatch[1],
            baseMint,
            baseSymbol: baseMint === OFFLINE_FIXTURE.nvdaXMint ? "NVDAx" : "TSLAx",
            quoteMint: OFFLINE_FIXTURE.usdcMint,
            quoteSymbol: "USDC",
          }),
        });
      }
      for (const [pattern, reply] of cgRoutes()) {
        if (pattern.test(u.href)) return httpReply(reply);
      }
      return httpReply({ status: 404, body: { error: "unrouted" } });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  function orderCallCount(fn: Mock<(input: string | URL | Request) => Promise<Response>>): number {
    return fn.mock.calls.filter(
      (call) => new URL(String(call[0])).pathname.endsWith(ORDER_PATH),
    ).length;
  }

  // Trades freshness evaluates against the frozen fixture clock: the stubbed
  // trades are the committed fixture, not wall-clock data.
  const LIVE = {
    apiKey: "test-key",
    backoff: { baseMs: 1 },
    minSpacingMs: 0,
    nowMs: FROZEN_FIXTURE_NOW_MS,
  };

  it("commits the first all-indexed route and records every attempt", async () => {
    const fn = stubLiveFetch({
      deadPoolKey: DEAD_POOL,
      deadAttemptsByMint: { [OFFLINE_FIXTURE.nvdaXMint]: 1 },
    });
    const root = await mkdtemp(join(tmpdir(), "gate-a-reroll-"));
    try {
      const result = await runGateA({ ...LIVE, symbols: ["NVDA"], evidenceRoot: root });
      expect(result.pass).toBe(true);
      expect(result.resolution).toBeUndefined();
      expect(orderCallCount(fn)).toBe(2);
      const nvda = result.evidence.symbols.NVDA;
      expect(nvda.attempts).toHaveLength(2);
      expect(nvda.attempts[0]).toMatchObject({ attempt: 1, ok: false, reason: "CG_ROUTE_POOL_MISMATCH" });
      expect(nvda.attempts[0]?.detail).toContain("did not resolve via pools/{ammKey}");
      expect(nvda.attempts[1]).toMatchObject({ attempt: 2, ok: true });
      expect(nvda.pass).toBe(true);
      expect(nvda.route.hops[0]?.ammKey).toBe(OFFLINE_FIXTURE.poolAmmKey);
      expect(nvda.trades[OFFLINE_FIXTURE.poolAmmKey]?.ok).toBe(true);
      const catalogue = JSON.parse(
        await readFile(join(root, "catalogue", "nvda", "gate-a.json"), "utf8"),
      );
      expect(catalogue.attempts).toHaveLength(2);
      const day1 = JSON.parse(await readFile(result.evidencePath as string, "utf8"));
      expect(day1.maxQuoteAttemptsPerSymbol).toBe(5);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("exhausts the ceiling for one symbol while the other still runs in the same pass", async () => {
    const fn = stubLiveFetch({
      deadPoolKey: DEAD_POOL,
      deadAttemptsByMint: { [OFFLINE_FIXTURE.nvdaXMint]: 99 },
    });
    const root = await mkdtemp(join(tmpdir(), "gate-a-exhaust-"));
    try {
      const result = await runGateA({ ...LIVE, evidenceRoot: root });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("NVDA");
      expect(result.resolution).toContain("5/5 quote attempts");
      expect(result.resolution).toContain("CG_ROUTE_POOL_MISMATCH");
      const nvda = result.evidence.symbols.NVDA;
      expect(nvda.pass).toBe(false);
      expect(nvda.attempts).toHaveLength(5);
      expect(nvda.attempts.every((attempt) => attempt.ok === false)).toBe(true);
      expect(nvda.trades).toEqual({});
      // TSLA ran its own checks in the same pass and passed on attempt 1.
      const tsla = result.evidence.symbols.TSLA;
      expect(tsla.pass).toBe(true);
      expect(tsla.attempts).toHaveLength(1);
      expect(tsla.attempts[0]?.ok).toBe(true);
      // Failed symbol: no catalogue evidence; passing symbol: evidence written.
      expect(existsSync(join(root, "catalogue", "nvda", "gate-a.json"))).toBe(false);
      expect(existsSync(join(root, "catalogue", "tsla", "gate-a.json"))).toBe(true);
      // Serialized quotes: 5 NVDA attempts + 1 TSLA attempt.
      expect(orderCallCount(fn)).toBe(6);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("records a non-Metis router winner as a refused attempt and re-quotes", async () => {
    stubLiveFetch({
      deadPoolKey: DEAD_POOL,
      refusedAttemptsByMint: { [OFFLINE_FIXTURE.nvdaXMint]: 1 },
    });
    const root = await mkdtemp(join(tmpdir(), "gate-a-refused-"));
    try {
      const result = await runGateA({ ...LIVE, symbols: ["NVDA"], evidenceRoot: root });
      expect(result.pass).toBe(true);
      const nvda = result.evidence.symbols.NVDA;
      expect(nvda.attempts).toHaveLength(2);
      expect(nvda.attempts[0]).toMatchObject({ attempt: 1, ok: false, reason: "CG_ROUTE_POOL_MISMATCH" });
      expect(nvda.attempts[0]?.detail).toContain("routed via dflow");
      // Refused before pool verification: no hops, no route plan recorded.
      expect(nvda.attempts[0]?.route.hops).toEqual([]);
      expect(nvda.attempts[0]?.jupiter.routePlan).toEqual([]);
      expect(nvda.attempts[1]?.ok).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("preserves completed attempts in day-1 evidence when a transport failure aborts the re-roll", async () => {
    stubLiveFetch({
      deadPoolKey: DEAD_POOL,
      refusedAttemptsByMint: { [OFFLINE_FIXTURE.nvdaXMint]: 1 },
      transportFailAtByMint: { [OFFLINE_FIXTURE.nvdaXMint]: 2 },
    });
    const root = await mkdtemp(join(tmpdir(), "gate-a-transport-"));
    try {
      const result = await runGateA({ ...LIVE, symbols: ["NVDA"], evidenceRoot: root });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("jupiter /order transport failure");
      expect(result.resolution).toContain("HTTP 500 after bounded backoff");
      // The refused attempt before the transport failure survives in memory
      // and on disk (RECTOR ruling: every attempt recorded, none hidden).
      const nvda = result.evidence.symbols.NVDA;
      expect(nvda.pass).toBe(false);
      expect(nvda.attempts).toHaveLength(1);
      expect(nvda.attempts[0]).toMatchObject({
        attempt: 1,
        ok: false,
        reason: "CG_ROUTE_POOL_MISMATCH",
      });
      // Route evidence falls back to the last recorded attempt (no hops —
      // the refusal happened before pool verification).
      expect(nvda.route.hops).toEqual([]);
      const day1 = JSON.parse(await readFile(result.evidencePath as string, "utf8"));
      expect(day1.symbols.NVDA.attempts).toHaveLength(1);
      expect(day1.symbols.NVDA.pass).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("continues past a stale-trade symbol and still runs the other in the same pass", async () => {
    stubLiveFetch({
      deadPoolKey: DEAD_POOL,
      staleTradesByMint: { [OFFLINE_FIXTURE.nvdaXMint]: true },
    });
    const root = await mkdtemp(join(tmpdir(), "gate-a-stale-"));
    try {
      const result = await runGateA({ ...LIVE, evidenceRoot: root });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("check (3) trade freshness failed for NVDA");
      expect(result.resolution).toContain("CG_STALE_TRADE");
      const nvda = result.evidence.symbols.NVDA;
      expect(nvda.pass).toBe(false);
      expect(nvda.attempts).toHaveLength(1);
      expect(nvda.attempts[0]?.ok).toBe(true);
      expect(nvda.trades[OFFLINE_FIXTURE.poolAmmKey]?.ok).toBe(false);
      // TSLA still ran and passed in the same pass.
      const tsla = result.evidence.symbols.TSLA;
      expect(tsla.pass).toBe(true);
      expect(existsSync(join(root, "catalogue", "nvda", "gate-a.json"))).toBe(false);
      expect(existsSync(join(root, "catalogue", "tsla", "gate-a.json"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("fetchJupiterRoutePlan", () => {
  // Spacing disabled: tests below call the live path repeatedly against one
  // module-level clock, and the spacing floor itself has its own test.
  const FAST = { backoff: { baseMs: 1 }, minSpacingMs: 0 };
  const ORDER_URL = /\/swap\/v2\/order/;

  function metisOrder(): Record<string, unknown> {
    return {
      mode: "manual",
      router: "metis",
      routingSource: "metis",
      inAmount: "100000000",
      outAmount: "97854123",
      routePlan: [oneHopRoute()[0]],
    };
  }

  it("sends the keyless ADR-007 query and records the Metis router", async () => {
    const fn = stubFetch([[ORDER_URL, { status: 200, body: metisOrder() }]]);
    const summary = await fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST);
    const [url] = firstFetchCall(fn);
    expect(new URL(url).href.startsWith("https://api.jup.ag/swap/v2/order")).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get("inputMint")).toBe(OFFLINE_FIXTURE.usdcMint);
    expect(params.get("outputMint")).toBe(OFFLINE_FIXTURE.nvdaXMint);
    expect(params.get("amount")).toBe("100000000");
    expect(params.get("slippageBps")).toBe("50");
    expect(params.get("excludeRouters")).toBe("jupiterz");
    expect(["taker", "receiver", "payer"].filter((key) => params.has(key))).toEqual([]);
    expect(summary.router).toBe("metis");
    expect(summary.routingSource).toBe("metis");
    expect(summary.routePlan).toHaveLength(1);
  });

  it("resolves CG_ROUTE_POOL_MISMATCH naming a non-Metis router winner", async () => {
    const order = metisOrder();
    order.router = "dflow";
    order.routingSource = "dflow";
    stubFetch([[ORDER_URL, { status: 200, body: order }]]);
    await expect(fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST)).rejects.toMatchObject({
      reason: "CG_ROUTE_POOL_MISMATCH",
    });
    await expect(fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST)).rejects.toThrow(
      /routed via dflow/,
    );
  });

  it("records routingSource unknown when the payload omits the router", async () => {
    const order = metisOrder();
    delete order.router;
    delete order.routingSource;
    stubFetch([[ORDER_URL, { status: 200, body: order }]]);
    const summary = await fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST);
    expect(summary.router).toBeUndefined();
    expect(summary.routingSource).toBe("unknown");
  });

  it("aborts naming Jupiter with status and body error on transport failures", async () => {
    stubFetch([
      [ORDER_URL, { status: 400, body: { requestId: "req-1", error: "No route found" } }],
    ]);
    await expect(fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST)).rejects.toThrow(
      /jupiter \/order transport failure: HTTP 400 [\s\S]*No route found[\s\S]*req-1/,
    );
  });

  it("aborts naming Jupiter after bounded backoff on a 429", async () => {
    stubFetch([[ORDER_URL, { status: 429, body: { error: "rate limited" } }]]);
    await expect(fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST)).rejects.toThrow(
      /jupiter \/order transport failure: HTTP 429 after bounded backoff/,
    );
  });

  it("labels jupiter network failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    await expect(fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST)).rejects.toThrow(
      /jupiter \/order network failure: fetch failed/,
    );
  });

  it("aborts when the order mode is not manual", async () => {
    const order = metisOrder();
    order.mode = "auto";
    stubFetch([[ORDER_URL, { status: 200, body: order }]]);
    await expect(fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, FAST)).rejects.toThrow(
      /jupiter \/order returned mode auto/,
    );
  });

  it("spaces serialized requests apart by the spacing floor", async () => {
    expect(JUPITER_MIN_SPACING_MS).toBe(2100);
    const startedAt: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request): Promise<Response> => {
        startedAt.push(Date.now());
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (ORDER_URL.test(url)) return httpReply({ status: 200, body: metisOrder() });
        return httpReply({ status: 404, body: { error: "unrouted" } });
      }),
    );
    const spacing = 60;
    await fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, { ...FAST, minSpacingMs: spacing });
    await fetchJupiterRoutePlan(OFFLINE_FIXTURE.nvdaXMint, { ...FAST, minSpacingMs: spacing });
    expect(startedAt).toHaveLength(2);
    // −1: the stub stamps a tick after the module clock sets the spacing
    // anchor, so the measured gap can sit 1ms under the floor at ms resolution.
    expect(startedAt[1] - startedAt[0]).toBeGreaterThanOrEqual(spacing - 1);
  });
});

/**
 * The Task 7 carry: sanitized live Jupiter /order captures, recorded after
 * the Gate A live run. They settle the usdValue shape (Task 4 cannot-verify
 * 2), the leg-order assumption behind path grouping (Task 4 r1 re-review),
 * and the router/routingSource values the offline fixtures could only model.
 * The file keeps its two captures separate (`gateRun`, `repeatProbe`) — a
 * single real response is internally coherent, so merging requests would
 * fabricate a payload that never existed.
 */
describe("recorded live Jupiter /order fixture", () => {
  const LIVE_ORDER_PATH = join("fixtures", "providers", "jupiter", "order-live-routeplan.json");

  interface LiveOrderCapture {
    recordedAt: string;
    request: { inputMint: string; amount: string; slippageBps: number; excludeRouters: string };
    response: {
      mode?: string;
      router?: string;
      routingSource?: string | null;
      inAmount?: string;
      outAmount?: string;
      swapUsdValue?: number;
      routePlan: RoutePlanStep[];
    };
  }

  interface LiveOrderFixture {
    recordedFrom: string;
    gateRun: LiveOrderCapture;
    repeatProbe: LiveOrderCapture;
  }

  it("records the gate run as a manual Metis order whose routePlan parses and passes topology", () => {
    const gate = (JSON.parse(readFileSync(LIVE_ORDER_PATH, "utf8")) as LiveOrderFixture).gateRun;
    expect(gate.response.mode).toBe("manual");
    expect(gate.response.router?.toLowerCase()).toBe("metis");
    expect(gate.response.routingSource).toBe("metis");
    expect(gate.request.excludeRouters).toBe("jupiterz");
    expect(gate.request.slippageBps).toBe(50);
    // The §3.4 schema is the usdValue/leg-shape settlement: it parses the
    // provider payload exactly as the runtime route gate will consume it.
    const steps = z.array(RoutePlanStepSchema).parse(gate.response.routePlan);
    expect(steps.length).toBeGreaterThanOrEqual(1);
    // The real leg order validates the contiguous-leg path grouping the
    // topology check assumes (Task 4 r1 re-review).
    assertRouteTopology(steps);
  });

  it("keeps the repeat probe a separate, internally coherent capture", () => {
    const probe = (JSON.parse(readFileSync(LIVE_ORDER_PATH, "utf8")) as LiveOrderFixture).repeatProbe;
    // routingSource is optional in live responses (absent here); the gate's
    // fallback to router covers it.
    expect(probe.response.routingSource ?? null).toBeNull();
    const steps = z.array(RoutePlanStepSchema).parse(probe.response.routePlan);
    assertRouteTopology(steps);
    // Single-response coherence: swapUsdValue equals the legs' usdValue —
    // the invariant that forbids merging fields across the two requests.
    const legValue = steps.reduce((sum, leg) => sum + leg.usdValue, 0);
    expect(probe.response.swapUsdValue).toBeCloseTo(legValue, 10);
  });
});
