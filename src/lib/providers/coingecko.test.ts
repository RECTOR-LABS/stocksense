import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createCoingeckoClient } from "./coingecko";
import { ProviderUnavailableError } from "./http";

const FIXTURE_DIR = join("fixtures", "providers", "coingecko");
const API_KEY = "cg-analyst-key-fixture";
const NVDA_XSTOCKS_MINT = "FxtureNVDaXMintFxtureNVDaXMint11111";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const POOL_AMM_KEY = "FxtureAmmKeyFxtureAmmKeyFxtureAmmKey11111";

interface Route {
  file?: string;
  body?: unknown;
  status?: number;
}

const ISSUER_DETAIL = {
  id: "xstocks-ecosystem",
  name: "xStocks",
  market_cap: 752085126.66,
  market_cap_change_24h: -79476493.5,
  volume_24h: 240421573.39,
  image: {
    thumb: "https://fixture.test/thumb.png",
    small: "https://fixture.test/small.png",
    large: "https://fixture.test/large.png",
  },
  tokens: [
    {
      id: "alphabet-xstock",
      symbol: "googlx",
      name: "Alphabet xStock",
      platforms: { solana: "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN" },
    },
  ],
  updated_at: "2026-09-10T03:00:00Z",
};

/** Routes every CoinGecko URL used by the client to its committed fixture. */
const ALL_ROUTES: Record<string, Route> = {
  "/rwas/list": { file: "rwas-list.json" },
  "/rwas/issuers/list": { file: "rwas-issuers-list.json" },
  "/rwas/nvda/tickers": { file: "rwa-tickers.json" },
  "/rwas/nvda": { file: "rwa-nvda.json" },
  "/rwas/markets": { file: "rwas-markets.json" },
  "/rwas/issuers/xstocks-ecosystem": { body: ISSUER_DETAIL },
  "/tokens/multi/": { file: "tokens-multi.json" },
  "/info": { file: "token-info.json" },
  "/trades": { file: "pool-trades-fresh.json" },
  "/pools/": { file: "pool-hop.json" },
  "/simple/price": { file: "sol-price.json" },
};

/** Named contract for the fixture-serving fetch stub: a vitest mock of `fetch`. */
interface FetchStub {
  (input: string | URL | Request): Promise<Response>;
  mock: { calls: Array<[input: string, init?: RequestInit]> };
}

function fixtureFetch(routes: Record<string, Route>): FetchStub {
  return vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    for (const [needle, route] of Object.entries(routes)) {
      if (!path.includes(needle)) continue;
      if (route.status !== undefined) {
        return new Response(JSON.stringify(route.body ?? { error: "provider error" }), {
          status: route.status,
        });
      }
      const body =
        route.body !== undefined
          ? JSON.stringify(route.body)
          : await readFile(join(FIXTURE_DIR, route.file ?? ""), "utf8");
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: `no fixture route for ${path}` }), { status: 404 });
  }) as unknown as FetchStub;
}

function makeClient(
  fetchStub: FetchStub,
  opts: {
    apiKey?: string | null;
    now?: () => number;
    cache?: Map<string, { at: number; ttlMs: number; body: unknown }>;
  } = {},
) {
  return createCoingeckoClient({
    apiKey: opts.apiKey === undefined ? API_KEY : opts.apiKey,
    fetchImpl: fetchStub as unknown as typeof fetch,
    ...(opts.now !== undefined && { now: opts.now }),
    ...(opts.cache !== undefined && { cache: opts.cache }),
  });
}

function calledUrls(fetchStub: FetchStub): string[] {
  return fetchStub.mock.calls.map((call) => {
    const input = call[0] as string;
    return input;
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createCoingeckoClient fixture parsing", () => {
  it("rwasList parses the rwas list fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const items = await client.rwasList();

    expect(items.map((item) => item.id)).toEqual(["nvda", "tsla", "pax-gold"]);
    expect(items[0]?.asset_type).toBe("tokenized_stock");
    const init = fetchStub.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe(API_KEY);
    expect(calledUrls(fetchStub)[0]).toContain("/rwas/list");
  });

  it("issuersList parses the issuers list fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const issuers = await client.issuersList();

    expect(issuers.map((issuer) => issuer.id)).toContain("xstocks-ecosystem");
    expect(issuers.find((issuer) => issuer.id === "ondo-markets")?.name).toBe(
      "Ondo Global Markets",
    );
  });

  it("rwaById parses the rwa detail fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const detail = await client.rwaById("nvda");

    expect(detail.id).toBe("nvda");
    expect(Object.keys(detail.tokens[0]?.platforms ?? {})).toContain("solana");
    expect(detail.tokens.map((token) => token.issuer_details.id)).toContain("xstocks-ecosystem");
    expect(detail.tokens.find((token) => token.id === "nvda-ondo")?.issuer_details.id).toBe(
      "ondo-markets",
    );
    expect(calledUrls(fetchStub)[0]).toContain("/rwas/nvda?tokens=true&tokenized_market_data=true");
  });

  it("issuerById parses the issuer detail and the issuer cross-check stays within 2 upstream calls", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub, { now: () => 0 });

    const detail = await client.issuerById("xstocks-ecosystem");

    expect(detail.name).toBe("xStocks");
    expect(typeof detail.market_cap).toBe("number");
    expect(detail.tokens[0]?.platforms.solana).toBe("XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN");
    expect(detail.updated_at).toBe("2026-09-10T03:00:00Z");
    expect(calledUrls(fetchStub)[0]).toContain("/rwas/issuers/xstocks-ecosystem");

    await client.issuersList();
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await client.issuerById("xstocks-ecosystem");
    await client.issuersList();
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(client.budget().calls).toBe(2);
  });

  it("rwaMarkets parses the rwa markets fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const markets = await client.rwaMarkets(["nvda", "tsla"]);

    expect(markets.map((market) => market.id)).toEqual(["nvda", "tsla"]);
    expect(markets[0]?.tokenized_market_data.current_price).toBe(101.2);
    expect(markets[0]?.tokenized_market_data.last_updated).toBe("2026-12-05T11:45:00Z");
    expect(calledUrls(fetchStub)[0]).toContain("/rwas/markets?ids=nvda,tsla");
  });

  it("rwaTickers parses the tickers fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const tickers = await client.rwaTickers("nvda");

    expect(tickers).toHaveLength(2);
    expect(tickers[0]?.market.identifier).toBe("raydium-clmm");
    expect(tickers[0]?.last).toBe(102.15);
    expect(tickers[0]?.is_stale).toBe(false);
    expect(calledUrls(fetchStub)[0]).toContain("/rwas/nvda/tickers");
  });

  it("tokensMulti parses the onchain tokens fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const tokens = await client.tokensMulti([NVDA_XSTOCKS_MINT, USDC_MINT]);

    expect(tokens).toHaveLength(2);
    expect(tokens[0]?.attributes.address).toBe(NVDA_XSTOCKS_MINT);
    expect(tokens[0]?.attributes.price_usd).toBe("102.15");
    expect(calledUrls(fetchStub)[0]).toContain(
      `/onchain/networks/solana/tokens/multi/${NVDA_XSTOCKS_MINT},${USDC_MINT}`,
    );
  });

  it("poolByAddress parses the pool fixture with string numerics", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const pool = await client.poolByAddress(POOL_AMM_KEY);

    expect(pool.data.attributes.address).toBe(POOL_AMM_KEY);
    expect(pool.data.attributes.reserve_in_usd).toBe("142350.42");
    expect(typeof pool.data.attributes.reserve_in_usd).toBe("string");
    expect(pool.data.relationships.base_token.data.id).toContain("FxtureNVDaXMint");
    expect(pool.included).toHaveLength(3);
    expect(calledUrls(fetchStub)[0]).toContain(
      "/onchain/networks/solana/pools/FxtureAmmKeyFxtureAmmKeyFxtureAmmKey11111?include=base_token,quote_token,dex&include_composition=true",
    );
  });

  it("poolTrades parses the trades fixture with is_anomalous", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const trades = await client.poolTrades(POOL_AMM_KEY);

    expect(trades[0]?.attributes.is_anomalous).toBe(false);
    expect(trades[1]?.attributes.is_anomalous).toBe(true);
    expect(typeof trades[0]?.attributes.volume_in_usd).toBe("string");
    expect(typeof trades[0]?.attributes.block_timestamp).toBe("string");
    expect(calledUrls(fetchStub)[0]).toContain(
      `/onchain/networks/solana/pools/${POOL_AMM_KEY}/trades`,
    );
  });

  it("tokenInfo parses the token info fixture", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const info = await client.tokenInfo(NVDA_XSTOCKS_MINT);

    expect(info.data.attributes.address).toBe(NVDA_XSTOCKS_MINT);
    expect(info.data.attributes.decimals).toBe(6);
    expect(info.data.attributes.gt_verified).toBe(true);
    expect(info.data.attributes.description.length).toBeGreaterThan(0);
    expect(calledUrls(fetchStub)[0]).toContain(
      `/onchain/networks/solana/tokens/${NVDA_XSTOCKS_MINT}/info`,
    );
  });

  it("solPrice parses the simple price fixture into a number", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const price = await client.solPrice();

    expect(price).toBe(142.85);
    expect(calledUrls(fetchStub)[0]).toContain("/simple/price?ids=solana&vs_currencies=usd");
  });
});

describe("createCoingeckoClient cache and budget", () => {
  it("serves two calls within the TTL from the cache: exactly one upstream fetch", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub, { now: () => 0 });

    await client.rwasList();
    const again = await client.rwasList();

    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(again.map((item) => item.id)).toEqual(["nvda", "tsla", "pax-gold"]);
    expect(client.budget().calls).toBe(1);
  });

  it("coalesces concurrent same-key calls into one upstream fetch", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub, { now: () => 0 });

    const [first, second] = await Promise.all([client.rwasList(), client.rwasList()]);

    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(client.budget().calls).toBe(1);
  });

  it("honors TTL boundaries per endpoint family", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    let t = 0;
    const client = makeClient(fetchStub, { now: () => t });
    const callAll = () =>
      Promise.all([
        client.rwasList(),
        client.rwaTickers("nvda"),
        client.poolTrades(POOL_AMM_KEY),
        client.solPrice(),
        client.tokenInfo(NVDA_XSTOCKS_MINT),
        client.poolByAddress(POOL_AMM_KEY),
      ]);

    await callAll();
    expect(fetchStub).toHaveBeenCalledTimes(6);

    t = 9_999;
    await callAll();
    expect(fetchStub).toHaveBeenCalledTimes(6);

    t = 10_000; // trades TTL elapsed
    await client.poolTrades(POOL_AMM_KEY);
    expect(fetchStub).toHaveBeenCalledTimes(7);

    t = 15_000; // tickers TTL elapsed
    await client.rwaTickers("nvda");
    expect(fetchStub).toHaveBeenCalledTimes(8);

    t = 29_999; // one millisecond before the 30s families
    await client.solPrice();
    await client.poolByAddress(POOL_AMM_KEY);
    expect(fetchStub).toHaveBeenCalledTimes(8);

    t = 30_000; // solPrice and pools TTL elapsed
    await client.solPrice();
    await client.poolByAddress(POOL_AMM_KEY);
    expect(fetchStub).toHaveBeenCalledTimes(10);

    t = 300_000; // token info TTL elapsed
    await client.tokenInfo(NVDA_XSTOCKS_MINT);
    expect(fetchStub).toHaveBeenCalledTimes(11);

    t = 86_400_000; // catalogue TTL elapsed
    await client.rwasList();
    expect(fetchStub).toHaveBeenCalledTimes(12);
  });

  it("budget counts upstream fetches only, not cache hits", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const cache = new Map<string, { at: number; ttlMs: number; body: unknown }>();
    const client = makeClient(fetchStub, { cache });

    await client.rwasList();
    await client.solPrice();
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(client.budget().calls).toBe(2);

    await client.rwasList();
    await client.solPrice();
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(client.budget().calls).toBe(2);
    expect(cache.size).toBe(2);
  });
});

describe("createCoingeckoClient transport failures", () => {
  it("throws ProviderUnavailableError after exactly 3 attempts on persistent 429", async () => {
    vi.useFakeTimers();
    const fetchStub = fixtureFetch({
      "/rwas/list": { status: 429, body: { error: "rate limited" } },
    });
    const client = makeClient(fetchStub);

    const pending = client.rwasList();
    const rejection = expect(pending).rejects.toBeInstanceOf(ProviderUnavailableError);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(fetchStub).toHaveBeenCalledTimes(3);
    await rejection;

    const err = (await pending.then(
      () => null,
      (e) => e,
    )) as ProviderUnavailableError;
    expect(err.status).toBe(429);
    expect(err.body).toContain("rate limited");
    expect(err.message).toContain("429");
    expect(client.budget().calls).toBe(3);
  });

  it.each([401, 403])(
    "throws immediately on %i with exactly one fetch and never surfaces the key",
    async (status) => {
      const fetchStub = fixtureFetch({ "/rwas/list": { status, body: { error: "denied" } } });
      const client = makeClient(fetchStub);

      const err = (await client.rwasList().then(
        () => null,
        (e) => e,
      )) as ProviderUnavailableError;

      expect(err).toBeInstanceOf(ProviderUnavailableError);
      expect(err.status).toBe(status);
      expect(err.message).toContain(String(status));
      expect(err.message).not.toContain(API_KEY);
      expect(err.body).toContain("denied");
      expect(fetchStub).toHaveBeenCalledTimes(1);
      expect(client.budget().calls).toBe(1);
    },
  );

  it("throws without fetching for every method when apiKey is null", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub, { apiKey: null });
    const calls = [
      () => client.rwasList(),
      () => client.issuersList(),
      () => client.rwaById("nvda"),
      () => client.issuerById("xstocks-ecosystem"),
      () => client.rwaMarkets(["nvda"]),
      () => client.solPrice(),
      () => client.rwaTickers("nvda"),
      () => client.tokensMulti([NVDA_XSTOCKS_MINT]),
      () => client.poolByAddress(POOL_AMM_KEY),
      () => client.poolTrades(POOL_AMM_KEY),
      () => client.tokenInfo(NVDA_XSTOCKS_MINT),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toBeInstanceOf(ProviderUnavailableError);
    }

    expect(fetchStub).not.toHaveBeenCalled();
    expect(client.budget().calls).toBe(0);
  });
});
