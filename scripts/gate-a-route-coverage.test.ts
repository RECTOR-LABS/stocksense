import { readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type { RoutePlanStep } from "../src/lib/contracts/entities";
import {
  FROZEN_FIXTURE_NOW_MS,
  OFFLINE_FIXTURE,
  checkTradeFreshness,
  createCgClient,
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

interface TradeFixture {
  attributes: { block_timestamp?: string; is_anomalous?: boolean };
}

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as T;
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

  it("throws CG_ROUTE_POOL_MISMATCH when route shares are internally inconsistent", async () => {
    stubFetch(cgRoutes());
    const route = oneHopRoute();
    route[0].percent = 50;
    await expect(
      verifyRouteHops(route, OFFLINE_FIXTURE.nvdaXMint, createCgClient()),
    ).rejects.toMatchObject({ reason: "CG_ROUTE_POOL_MISMATCH" });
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
    stubFetch(cgRoutes());
    const route = oneHopRoute();
    route[0].swapInfo.outputMint = "FxtureWrongMintFxtureWrongMint1111111";
    const hops = await verifyRouteHops(route, OFFLINE_FIXTURE.nvdaXMint, createCgClient());
    expect(hops[0].ok).toBe(false);
    expect(hops[0].reason).toBe("CG_ROUTE_POOL_MISMATCH");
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
      expect(nvdaEvidence.route.hops[0].ammKey).toBe(OFFLINE_FIXTURE.poolAmmKey);
      expect(nvdaEvidence.trades[OFFLINE_FIXTURE.poolAmmKey].ok).toBe(true);

      const day1Files = await readdir(join(root, "day-1"));
      expect(day1Files.some((f) => f.startsWith("gate-a-") && f.endsWith(".json"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stops at the first failed check with a resolution note and pass: false", async () => {
    const pool = readFixture<PoolFixture>("pool-hop.json");
    delete pool.data.attributes.reserve_in_usd;
    stubFetch(cgRoutes({}, { status: 200, body: pool }));
    const root = await mkdtemp(join(tmpdir(), "gate-a-test-"));
    try {
      const result = await runGateA({ offlineFixtures: true, evidenceRoot: root });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("CG_POOL_FIELD_MISSING");
      const day1Files = await readdir(join(root, "day-1"));
      const day1 = JSON.parse(await readFile(join(root, "day-1", day1Files[0]), "utf8"));
      expect(day1.pass).toBe(false);
      expect(day1.resolution).toContain("CG_POOL_FIELD_MISSING");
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
