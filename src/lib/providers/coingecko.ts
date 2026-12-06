import { z } from "zod";

import { boundedBackoffFetch, ProviderUnavailableError } from "./http";

/**
 * CoinGecko Pro client (SPEC-BE §3.1): bounded-backoff transport, a
 * caller-owned cache with per-endpoint-family TTLs, and a budget counter of
 * upstream calls. Every response is zod-parsed into a narrow domain type —
 * malformed payloads fail closed instead of coercing missing values to zero.
 * The Analyst key is sent as the `x-cg-pro-api-key` header and never logged.
 */

const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const MINUTE_MS = 60_000;
const DAY_MS = 24 * MINUTE_MS * 60;

/** Cache TTLs per endpoint family (SPEC-BE §3.1). */
const TTL = {
  /** /rwas/list, /rwas/issuers/list, /rwas/issuers/{id}. */
  catalogue: DAY_MS,
  /** /rwas/{id}, /rwas/markets, onchain tokens multi. */
  identity: 30_000,
  /** Pool documents. */
  pools: 30_000,
  /** /rwas/{id}/tickers. */
  tickers: 15_000,
  /** Pool trades. */
  trades: 10_000,
  /** Onchain token info. */
  tokenInfo: 5 * MINUTE_MS,
  /** /simple/price SOL/USD — the network-fee estimate input. */
  solPrice: 30_000,
} as const;

// ---------------------------------------------------------------------------
// Response schemas (verified against docs.coingecko.com 2026-12-04)
// ---------------------------------------------------------------------------

const RwaListItemSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  asset_type: z.string(),
});

const RwaIssuerSchema = z.object({ id: z.string(), name: z.string() });

const RwaTokenSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  platforms: z.record(z.string(), z.string()),
  issuer_details: z.object({ id: z.string(), name: z.string() }),
});

const RwaDetailSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  asset_type: z.string(),
  tokens: z.array(RwaTokenSchema).default([]),
});

const TokenizedMarketDataSchema = z.object({
  current_price: z.number().nullable(),
  market_cap: z.number().nullable(),
  total_volume: z.number().nullable(),
  high_24h: z.number().nullable(),
  low_24h: z.number().nullable(),
  price_change_24h: z.number().nullable(),
  price_change_percentage_24h: z.number().nullable(),
  last_updated: z.string(),
});

const RwaMarketSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  asset_type: z.string(),
  image: z.string(),
  tokenized_market_data: TokenizedMarketDataSchema,
});

const RwaTickerSchema = z.object({
  base: z.string(),
  target: z.string(),
  market: z.object({
    name: z.string(),
    identifier: z.string(),
    has_trading_incentive: z.boolean(),
  }),
  last: z.number(),
  volume: z.number(),
  converted_volume: z.object({ usd: z.number() }),
  bid_ask_spread_percentage: z.number(),
  last_traded_at: z.string(),
  is_anomaly: z.boolean(),
  is_stale: z.boolean(),
  coin_id: z.string(),
});

const RwaIssuerDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  market_cap: z.number().nullable(),
  market_cap_change_24h: z.number().nullable(),
  volume_24h: z.number().nullable(),
  tokens: z
    .array(
      z.object({
        id: z.string(),
        symbol: z.string(),
        name: z.string(),
        platforms: z.record(z.string(), z.string()),
      }),
    )
    .default([]),
  updated_at: z.string(),
});

const OnchainTokenSchema = z.object({
  id: z.string(),
  type: z.literal("token"),
  attributes: z.object({
    address: z.string(),
    name: z.string(),
    symbol: z.string(),
    decimals: z.number(),
    coingecko_coin_id: z.string().nullable(),
    price_usd: z.string().nullable(),
    fdv_usd: z.string().nullable(),
    total_reserve_in_usd: z.string().nullable(),
    volume_usd: z.object({ h24: z.string().nullable() }),
    market_cap_usd: z.string().nullable(),
  }),
});

const PoolRelationshipSchema = z.object({
  base_token: z.object({ data: z.object({ id: z.string(), type: z.string() }) }),
  quote_token: z.object({ data: z.object({ id: z.string(), type: z.string() }) }),
  dex: z.object({ data: z.object({ id: z.string(), type: z.string() }) }),
});

const PoolDocumentSchema = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("pool"),
    attributes: z.object({
      address: z.string(),
      name: z.string(),
      base_token_id: z.string(),
      quote_token_id: z.string(),
      reserve_in_usd: z.string().nullable(),
      volume_usd: z.object({ h24: z.string().nullable(), h6: z.string().nullable() }),
      base_token_price_usd: z.string().nullable(),
      quote_token_price_usd: z.string().nullable(),
      base_token_balance: z.string().nullable(),
      quote_token_balance: z.string().nullable(),
      base_token_liquidity_usd: z.string().nullable(),
      quote_token_liquidity_usd: z.string().nullable(),
      // Ninth required route-gate field (SPEC-BE §4 step 4): the runtime gate
      // rules on null itself (CG_POOL_FIELD_MISSING), never coerces it.
      pool_created_at: z.string().nullable(),
    }),
    relationships: PoolRelationshipSchema,
  }),
  included: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      attributes: z.record(z.string(), z.unknown()),
    }),
  ),
});

const PoolTradeSchema = z.object({
  id: z.string(),
  type: z.literal("trade"),
  attributes: z.object({
    block_timestamp: z.string(),
    kind: z.string(),
    volume_in_usd: z.string().nullable(),
    is_anomalous: z.boolean(),
  }),
});

const TokenInfoDocumentSchema = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("token"),
    attributes: z.object({
      address: z.string(),
      name: z.string(),
      symbol: z.string(),
      decimals: z.number(),
      image_url: z.string().nullable(),
      coingecko_coin_id: z.string().nullable(),
      websites: z.array(z.string()),
      description: z.string(),
      gt_verified: z.boolean(),
      categories: z.array(z.string()),
      mint_authority: z.string(),
      freeze_authority: z.string(),
      is_nsfw: z.boolean(),
    }),
  }),
});

const SolPriceSchema = z.object({
  solana: z.object({ usd: z.number() }),
});

// ---------------------------------------------------------------------------
// Narrow domain types
// ---------------------------------------------------------------------------

export type RwaListItem = z.infer<typeof RwaListItemSchema>;
export type RwaIssuer = z.infer<typeof RwaIssuerSchema>;
export type RwaToken = z.infer<typeof RwaTokenSchema>;
export type RwaDetail = z.infer<typeof RwaDetailSchema>;
export type RwaMarket = z.infer<typeof RwaMarketSchema>;
export type RwaTicker = z.infer<typeof RwaTickerSchema>;
export type RwaIssuerDetail = z.infer<typeof RwaIssuerDetailSchema>;
export type OnchainToken = z.infer<typeof OnchainTokenSchema>;
export type PoolDocument = z.infer<typeof PoolDocumentSchema>;
export type PoolTrade = z.infer<typeof PoolTradeSchema>;
export type TokenInfoDocument = z.infer<typeof TokenInfoDocumentSchema>;

/** Cache entry written by the client; owned by the caller so flows can share it. */
export interface CoingeckoCacheEntry {
  at: number;
  ttlMs: number;
  body: unknown;
}

export interface CoingeckoClientOptions {
  /** Analyst key; `null` fails every method closed without fetching. */
  apiKey: string | null;
  /** Fetch implementation; defaults to the ambient `fetch`. */
  fetchImpl?: typeof fetch;
  /** Wall clock; defaults to `Date.now`. */
  now?: () => number;
  /** Caller-owned cache; entries are keyed by request path. */
  cache?: Map<string, CoingeckoCacheEntry>;
}

export interface CoingeckoClient {
  rwasList(): Promise<RwaListItem[]>;
  issuersList(): Promise<RwaIssuer[]>;
  /** RWA detail with tokenized variants (`tokens=true`). */
  rwaById(id: string): Promise<RwaDetail>;
  /** Issuer detail — with `issuersList()` the ≤ 2-call §3.1 issuer cross-check. */
  issuerById(id: string): Promise<RwaIssuerDetail>;
  rwaMarkets(ids: string[]): Promise<RwaMarket[]>;
  rwaTickers(id: string): Promise<RwaTicker[]>;
  /** Verified SOL/USD for the network-fee estimate. */
  solPrice(): Promise<number>;
  tokensMulti(addresses: string[]): Promise<OnchainToken[]>;
  /** Pool document via `pools/{ammKey}?include=base_token,quote_token,dex&include_composition=true`. */
  poolByAddress(ammKey: string): Promise<PoolDocument>;
  poolTrades(poolAddress: string): Promise<PoolTrade[]>;
  tokenInfo(address: string): Promise<TokenInfoDocument>;
  /** Upstream fetch count so far; cache hits and closed-key refusals never count. */
  budget(): { calls: number };
}

export function createCoingeckoClient(opts: CoingeckoClientOptions): CoingeckoClient {
  const now = opts.now ?? Date.now;
  const cache = opts.cache ?? new Map<string, CoingeckoCacheEntry>();
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.apiKey !== null) headers["x-cg-pro-api-key"] = opts.apiKey;
  let calls = 0;
  const inflight = new Map<string, Promise<unknown>>();

  // Counts every upstream attempt — retries included — since each one spends
  // provider rate-limit budget (SPEC-BE §3.1).
  const countedFetch: typeof fetch = async (input, init) => {
    calls += 1;
    return (opts.fetchImpl ?? fetch)(input, init);
  };

  const refuseWithoutKey = (): ProviderUnavailableError =>
    new ProviderUnavailableError(0, "missing", "coingecko api key is not configured");

  const fetchJson = async (path: string): Promise<unknown> => {
    const res = await boundedBackoffFetch(
      `${CG_PRO_BASE}${path}`,
      { headers },
      { fetchImpl: countedFetch },
    );
    return (await res.json()) as unknown;
  };

  const getJson = async (path: string, ttlMs: number): Promise<unknown> => {
    if (opts.apiKey === null) throw refuseWithoutKey();
    const hit = cache.get(path);
    if (hit && now() - hit.at < hit.ttlMs) return hit.body;
    // Coalesce in-flight misses so concurrent same-key calls share one fetch —
    // the §3.1 catalogue dedup must hold under Promise.all fan-out.
    const pending = inflight.get(path);
    if (pending) return pending;
    const flight = fetchJson(path)
      .then((body) => {
        cache.set(path, { at: now(), ttlMs, body });
        return body;
      })
      .finally(() => {
        inflight.delete(path);
      });
    inflight.set(path, flight);
    return flight;
  };

  const parseBody = async <T>(schema: z.ZodType<T>, path: string, ttlMs: number): Promise<T> => {
    const body = await getJson(path, ttlMs);
    const result = schema.safeParse(body);
    if (!result.success) {
      const issue = result.error.issues[0];
      const where = issue ? `${issue.path.join(".")}: ${issue.message}` : "unknown issue";
      throw new Error(`unexpected coingecko response shape for ${path} (${where})`);
    }
    return result.data;
  };

  return {
    rwasList: () => parseBody(z.array(RwaListItemSchema), "/rwas/list", TTL.catalogue),
    issuersList: () => parseBody(z.array(RwaIssuerSchema), "/rwas/issuers/list", TTL.catalogue),
    rwaById: (id) =>
      parseBody(
        RwaDetailSchema,
        `/rwas/${encodeURIComponent(id)}?tokens=true&tokenized_market_data=true`,
        TTL.identity,
      ),
    issuerById: (id) =>
      parseBody(RwaIssuerDetailSchema, `/rwas/issuers/${encodeURIComponent(id)}`, TTL.catalogue),
    rwaMarkets: (ids) =>
      parseBody(
        z.array(RwaMarketSchema),
        `/rwas/markets?ids=${ids.map((id) => encodeURIComponent(id)).join(",")}`,
        TTL.identity,
      ),
    rwaTickers: async (id) => {
      const parsed = await parseBody(
        z.object({ name: z.string(), tickers: z.array(RwaTickerSchema) }),
        `/rwas/${encodeURIComponent(id)}/tickers`,
        TTL.tickers,
      );
      return parsed.tickers;
    },
    solPrice: async () => {
      const parsed = await parseBody(
        SolPriceSchema,
        "/simple/price?ids=solana&vs_currencies=usd",
        TTL.solPrice,
      );
      return parsed.solana.usd;
    },
    tokensMulti: async (addresses) => {
      const parsed = await parseBody(
        z.object({ data: z.array(OnchainTokenSchema) }),
        `/onchain/networks/solana/tokens/multi/${addresses.map((address) => encodeURIComponent(address)).join(",")}`,
        TTL.identity,
      );
      return parsed.data;
    },
    poolByAddress: (ammKey) =>
      parseBody(
        PoolDocumentSchema,
        `/onchain/networks/solana/pools/${encodeURIComponent(ammKey)}?include=base_token,quote_token,dex&include_composition=true`,
        TTL.pools,
      ),
    poolTrades: async (poolAddress) => {
      const parsed = await parseBody(
        z.object({ data: z.array(PoolTradeSchema) }),
        `/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/trades`,
        TTL.trades,
      );
      return parsed.data;
    },
    tokenInfo: (address) =>
      parseBody(
        TokenInfoDocumentSchema,
        `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/info`,
        TTL.tokenInfo,
      ),
    budget: () => ({ calls }),
  };
}
