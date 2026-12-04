/**
 * Gate A — Analyst-key route coverage (SPEC-BE §8), a frozen evidence-script
 * copy of the SPEC-BE §4 checks (1)–(3). The runtime route gate (Task 21)
 * implements the same rules; the shared fixture suite in
 * `gate-a-route-coverage.test.ts` is the equivalence guard.
 *
 * Live mode reads `COINGECKO_API_KEY` from the environment (never logged) and
 * requests one keyless Jupiter `/order` per catalogue symbol. Offline mode
 * (`--offline-fixtures`) serves the sanitized fixtures under
 * `fixtures/providers/coingecko/` through a stub `fetch` and evaluates
 * freshness against the frozen fixture clock. No code path here signs,
 * broadcasts, or touches `/execute` (no-signing invariant, SPEC-BE §2.2).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import type { BlockedReason } from "../src/lib/contracts/blocked";
import { RoutePlanStepSchema } from "../src/lib/contracts/entities";
import type { RoutePlanStep } from "../src/lib/contracts/entities";
import { GateHttpError, boundedBackoffFetch, checkpointNow, writeEvidence } from "./gates/lib";

const JUDGE_ASSET = "NVDA";
const DEFAULT_CATALOGUE = ["NVDA", "TSLA"];
const FRESHNESS_WINDOW_MS = 24 * 60 * 60 * 1000;
const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const JUPITER_ORDER_BASE = "https://api.jup.ag/swap/v2";
/** $100 USDC × 10^6 — Jupiter amounts are base units (SPEC-BE §3.4). */
const QUOTE_INPUT_BASE_UNITS = "100000000";
const FIXTURE_DIR = join("fixtures", "providers", "coingecko");

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * Sanitized identifiers the committed offline fixtures are built around; the
 * fixture JSONs and the canned offline route plan must agree on these values.
 */
export const OFFLINE_FIXTURE = {
  usdcMint: USDC_MINT,
  nvdaXMint: "FxtureNVDaXMintFxtureNVDaXMint11111",
  poolAmmKey: "FxtureAmmKeyFxtureAmmKeyFxtureAmmKey11111",
} as const;

/**
 * The committed trades fixture is frozen as of this instant; offline runs
 * evaluate freshness against it so the fixture never silently goes stale.
 */
export const FROZEN_FIXTURE_NOW_MS = Date.parse("2026-12-05T12:00:00Z");

/** Failure carrying the canonical blocked reason (SPEC-BE §4.1) for a check. */
export class GateCheckFailure extends Error {
  readonly reason: BlockedReason;

  constructor(reason: BlockedReason, message: string) {
    super(message);
    this.name = "GateCheckFailure";
    this.reason = reason;
  }
}

class GateRunAborted extends Error {
  readonly resolution: string;

  constructor(resolution: string) {
    super(resolution);
    this.name = "GateRunAborted";
    this.resolution = resolution;
  }
}

function abort(resolution: string): never {
  throw new GateRunAborted(resolution);
}

// ---------------------------------------------------------------------------
// CoinGecko provider client
// ---------------------------------------------------------------------------

export interface RwaListItem {
  id: string;
  symbol?: string;
  name?: string;
  asset_type?: string;
}

export interface RwaIssuer {
  id: string;
  name?: string;
}

export interface RwaToken {
  id: string;
  symbol?: string;
  name?: string;
  platforms?: Record<string, string>;
  issuer_details?: { id?: string; name?: string };
}

export interface RwaDetail {
  id?: string;
  symbol?: string;
  name?: string;
  tokens?: RwaToken[];
}

export interface PoolRelationship {
  data?: { id?: string; type?: string };
}

export interface PoolIncludedEntry {
  id?: string;
  type?: string;
  attributes?: Record<string, unknown>;
}

export interface PoolResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: Record<string, unknown>;
    relationships?: Record<string, PoolRelationship>;
  };
  included?: PoolIncludedEntry[];
}

export interface TradeEntry {
  id?: string;
  type?: string;
  attributes?: {
    block_timestamp?: string;
    kind?: string;
    volume_in_usd?: string;
    is_anomalous?: boolean;
  };
}

export interface CgClient {
  rwasList(): Promise<RwaListItem[]>;
  issuersList(): Promise<RwaIssuer[]>;
  /** RWA detail with tokenized variants; null when the provider answers 404. */
  rwa(id: string): Promise<RwaDetail | null>;
  /** Pool document via `pools/{ammKey}`; null when the provider answers 404. */
  pool(ammKey: string): Promise<PoolResponse | null>;
  /** Recent trades; empty when the provider answers 404 (no recorded trades). */
  trades(poolAddress: string): Promise<TradeEntry[]>;
}

export interface CreateCgClientOptions {
  /** Analyst key; sent as the `x-cg-pro-api-key` header, never logged. */
  apiKey?: string;
}

export function createCgClient(opts: CreateCgClientOptions = {}): CgClient {
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.apiKey !== undefined && opts.apiKey.length > 0) {
    headers["x-cg-pro-api-key"] = opts.apiKey;
  }
  const getJson = async <T>(path: string): Promise<T> => {
    const res = await boundedBackoffFetch(`${CG_PRO_BASE}${path}`, { headers });
    return (await res.json()) as T;
  };
  const getJsonOrNull = async <T>(path: string): Promise<T | null> => {
    try {
      return await getJson<T>(path);
    } catch (err) {
      if (err instanceof GateHttpError && err.status === 404) return null;
      throw err;
    }
  };
  return {
    rwasList: () => getJson<RwaListItem[]>("/rwas/list"),
    issuersList: () => getJson<RwaIssuer[]>("/rwas/issuers/list"),
    rwa: (id) =>
      getJsonOrNull<RwaDetail>(`/rwas/${encodeURIComponent(id)}?tokens=true&tokenized_market_data=true`),
    pool: (ammKey) =>
      getJsonOrNull<PoolResponse>(
        `/onchain/networks/solana/pools/${encodeURIComponent(ammKey)}?include=base_token,quote_token,dex&include_composition=true`,
      ),
    trades: async (poolAddress) =>
      (
        await getJsonOrNull<{ data?: TradeEntry[] }>(
          `/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/trades`,
        )
      )?.data ?? [],
  };
}

// ---------------------------------------------------------------------------
// Check (1): canonical identity resolution
// ---------------------------------------------------------------------------

export interface IdentityAsset {
  symbol: string;
  /** RWA asset id from `/rwas/list`. */
  rwaId?: string;
  /** Verified xStocks-variant Solana mint. */
  mint?: string;
  /** Ondo-issuer variant identity (identity/terms evidence only; no Ondo API). */
  ondoVariantId?: string;
  ondoSymbol?: string;
  notes: string[];
}

export interface IdentityResult {
  ok: boolean;
  issuers: { xstocksId?: string; ondoId?: string };
  assets: IdentityAsset[];
  /** Set when `ok` is false: which assets failed and why. */
  resolution?: string;
}

/**
 * Resolves every catalogue asset's RWA id, verified xStocks-variant Solana
 * mint, and Ondo-issuer variant identity through `/rwas/list`,
 * `/rwas/issuers/list`, and `/rwas/{id}?tokens=true` (SPEC-BE §8 Gate A
 * check (1)). Throws `CG_IDENTITY_CONFLICT` on contradictory issuer/mint
 * mappings; unresolved assets fail the check without throwing (recorded in
 * `resolution`). A missing Ondo variant fails only for the judge asset.
 */
export async function resolveIdentity(catalogue: string[], cg: CgClient): Promise<IdentityResult> {
  const [list, issuers] = await Promise.all([cg.rwasList(), cg.issuersList()]);
  const xstocksIssuer = issuers.find(
    (issuer) =>
      (issuer.name ?? "").toLowerCase().includes("xstocks") ||
      issuer.id.toLowerCase().includes("xstocks"),
  );
  const ondoIssuer = issuers.find(
    (issuer) =>
      (issuer.name ?? "").toLowerCase().includes("ondo") || issuer.id.toLowerCase().includes("ondo"),
  );

  const assets: IdentityAsset[] = [];
  for (const raw of catalogue) {
    const symbol = raw.toUpperCase();
    const asset: IdentityAsset = { symbol, notes: [] };
    const item = list.find((entry) => (entry.symbol ?? "").toLowerCase() === symbol.toLowerCase());
    if (item === undefined) {
      asset.notes.push(`${symbol} absent from /rwas/list`);
      assets.push(asset);
      continue;
    }
    asset.rwaId = item.id;

    const detail = await cg.rwa(item.id);
    const tokens = detail?.tokens ?? [];
    if (detail === null || tokens.length === 0) {
      asset.notes.push(`/rwas/${item.id} returned no tokenized variants`);
      assets.push(asset);
      continue;
    }

    const solanaVariants = tokens.flatMap((token) =>
      typeof token.platforms?.solana === "string" && token.platforms.solana.length > 0
        ? [{ token, mint: token.platforms.solana }]
        : [],
    );
    const variantSymbol = `${symbol.toLowerCase()}x`;
    const claimed = solanaVariants.filter(
      (variant) => (variant.token.symbol ?? "").toLowerCase() === variantSymbol,
    );
    const wrongIssuer =
      xstocksIssuer === undefined
        ? []
        : claimed.filter((variant) => variant.token.issuer_details?.id !== xstocksIssuer.id);
    if (wrongIssuer.length > 0) {
      const issuersSeen = wrongIssuer
        .map((variant) => variant.token.issuer_details?.id ?? "(no issuer)")
        .join(", ");
      throw new GateCheckFailure(
        "CG_IDENTITY_CONFLICT",
        `${symbol}: Solana ${variantSymbol} token(s) issued by ${issuersSeen} conflict with the xStocks issuer mapping`,
      );
    }
    const xstocksClaimed =
      xstocksIssuer === undefined
        ? []
        : claimed.filter((variant) => variant.token.issuer_details?.id === xstocksIssuer.id);
    const mints = [...new Set(xstocksClaimed.map((variant) => variant.mint))];
    if (mints.length > 1) {
      throw new GateCheckFailure(
        "CG_IDENTITY_CONFLICT",
        `${symbol}: two conflicting ${variantSymbol} Solana mints (${mints.join(", ")})`,
      );
    }
    if (mints.length === 1) {
      asset.mint = mints[0];
    } else {
      asset.notes.push(
        xstocksIssuer === undefined
          ? "xStocks issuer not discoverable in /rwas/issuers/list"
          : `no ${variantSymbol} Solana token for the xStocks issuer`,
      );
    }

    const ondoVariant = ondoIssuer === undefined ? undefined : tokens.find((token) => token.issuer_details?.id === ondoIssuer.id);
    if (ondoVariant !== undefined) {
      asset.ondoVariantId = ondoVariant.id;
      asset.ondoSymbol = ondoVariant.symbol;
    } else if (symbol === JUDGE_ASSET) {
      asset.notes.push(`${symbol.toLowerCase()}on (Ondo) variant identity missing — required for the judge asset`);
    } else {
      asset.notes.push(`no Ondo-issuer variant for ${symbol} (identity note; not gate-relevant)`);
    }
    assets.push(asset);
  }

  const ok =
    assets.every((asset) => asset.rwaId !== undefined && asset.mint !== undefined) &&
    (catalogue.includes(JUDGE_ASSET)
      ? assets.some(
          (asset) => asset.symbol === JUDGE_ASSET && asset.mint !== undefined && asset.ondoVariantId !== undefined,
        )
      : true);
  const failing = assets.filter(
    (asset) =>
      asset.rwaId === undefined ||
      asset.mint === undefined ||
      (asset.symbol === JUDGE_ASSET && asset.ondoVariantId === undefined),
  );
  return {
    ok,
    issuers: { xstocksId: xstocksIssuer?.id, ondoId: ondoIssuer?.id },
    assets,
    resolution:
      ok === true
        ? undefined
        : `unresolved identities: ${failing.map((asset) => `${asset.symbol} [${asset.notes.join("; ")}]`).join(" | ")}`,
  };
}

// ---------------------------------------------------------------------------
// Check (2): every-hop pool verification
// ---------------------------------------------------------------------------

export interface HopResult {
  ammKey: string;
  inputMint: string;
  outputMint: string;
  variantSide: boolean;
  ok: boolean;
  reason?: BlockedReason;
  detail?: string;
  dex?: string;
  baseTokenMint?: string;
  quoteTokenMint?: string;
  reserveInUsd?: number;
  volumeUsdH24?: number;
  poolCreatedAt?: string;
}

/**
 * Required pool fields (SPEC-BE §4 step 4) as JSON paths into the pool
 * document; `pool_created_at` is an ISO datetime, the rest string numerics.
 */
const REQUIRED_POOL_FIELDS = [
  "reserve_in_usd",
  "volume_usd.h24",
  "base_token_price_usd",
  "quote_token_price_usd",
  "base_token_balance",
  "quote_token_balance",
  "base_token_liquidity_usd",
  "quote_token_liquidity_usd",
] as const;

type FieldValue = { state: "ok"; value: number } | { state: "missing" } | { state: "invalid"; raw: string };

function readNumericField(attrs: Record<string, unknown>, path: string): FieldValue {
  let current: unknown = attrs;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object" || !(part in current)) {
      return { state: "missing" };
    }
    // `in` narrowed `current` to an object; the index signature cast reclaims it.
    current = (current as Record<string, unknown>)[part];
  }
  if (current === undefined || current === null || current === "") return { state: "missing" };
  const n =
    typeof current === "number" ? current : typeof current === "string" ? Number(current) : Number.NaN;
  if (!Number.isFinite(n) || n < 0) return { state: "invalid", raw: String(current) };
  return { state: "ok", value: n };
}

function includedTokenAddress(pool: PoolResponse, relationship: string): string | undefined {
  const relatedId = pool.data?.relationships?.[relationship]?.data?.id;
  if (relatedId === undefined) return undefined;
  const included = pool.included?.find((entry) => entry.id === relatedId);
  const address = included?.attributes?.address;
  return typeof address === "string" && address.length > 0 ? address : undefined;
}

function includedDexName(pool: PoolResponse): string | undefined {
  const dexId = pool.data?.relationships?.dex?.data?.id;
  if (dexId === undefined) return undefined;
  const included = pool.included?.find((entry) => entry.id === dexId);
  const name = included?.attributes?.name;
  return typeof name === "string" && name.length > 0 ? name : undefined;
}

/**
 * Route-level topology (SPEC-BE §4 step 1): non-empty, route shares sum to
 * 100, amounts non-negative finite numbers, and hops either chain serially
 * or restart from the same source (split routes).
 */
export function assertRouteTopology(routePlan: RoutePlanStep[]): void {
  if (routePlan.length === 0) {
    throw new GateCheckFailure("CG_ROUTE_POOL_MISMATCH", "routePlan is empty");
  }
  const totalPercent = routePlan.reduce((sum, step) => sum + step.percent, 0);
  if (Math.abs(totalPercent - 100) > 1e-6) {
    throw new GateCheckFailure(
      "CG_ROUTE_POOL_MISMATCH",
      `routePlan percent values sum to ${totalPercent}, not 100`,
    );
  }
  routePlan.forEach((step, index) => {
    for (const field of ["inAmount", "outAmount"] as const) {
      const amount = Number(step.swapInfo[field]);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new GateCheckFailure(
          "CG_ROUTE_POOL_MISMATCH",
          `hop ${index} ${field} "${step.swapInfo[field]}" is not a non-negative number`,
        );
      }
    }
    if (index === 0) return;
    const previous = routePlan[index - 1];
    const chains =
      step.swapInfo.inputMint === previous.swapInfo.outputMint ||
      step.swapInfo.inputMint === previous.swapInfo.inputMint;
    if (!chains) {
      throw new GateCheckFailure(
        "CG_ROUTE_POOL_MISMATCH",
        `hop ${index} inputMint ${step.swapInfo.inputMint} neither chains from nor splits the previous hop`,
      );
    }
  });
}

async function verifyHop(step: RoutePlanStep, variantMint: string, cg: CgClient): Promise<HopResult> {
  const { ammKey, inputMint, outputMint } = step.swapInfo;
  const base: HopResult = {
    ammKey,
    inputMint,
    outputMint,
    variantSide: inputMint === variantMint || outputMint === variantMint,
    ok: false,
  };
  const pool = await cg.pool(ammKey);
  const attrs = pool === null ? undefined : pool.data?.attributes;
  if (pool === null || attrs === undefined) {
    return {
      ...base,
      reason: "CG_ROUTE_POOL_MISMATCH",
      detail: `pool ${ammKey} did not resolve via pools/{ammKey}`,
    };
  }
  if (typeof attrs.address === "string" && attrs.address !== ammKey) {
    return {
      ...base,
      reason: "CG_ROUTE_POOL_MISMATCH",
      detail: `pool address ${attrs.address} does not match requested ammKey ${ammKey}`,
    };
  }
  const baseTokenMint = includedTokenAddress(pool, "base_token");
  const quoteTokenMint = includedTokenAddress(pool, "quote_token");
  if (baseTokenMint === undefined || quoteTokenMint === undefined) {
    return {
      ...base,
      reason: "CG_ROUTE_POOL_MISMATCH",
      detail: `pool ${ammKey} did not include resolvable base/quote token addresses`,
    };
  }
  const dex = includedDexName(pool);
  if (dex === undefined) {
    return {
      ...base,
      reason: "CG_ROUTE_POOL_MISMATCH",
      detail: `pool ${ammKey} did not include its dex`,
    };
  }
  const oriented =
    (baseTokenMint === inputMint && quoteTokenMint === outputMint) ||
    (baseTokenMint === outputMint && quoteTokenMint === inputMint);
  if (!oriented) {
    return {
      ...base,
      reason: "CG_ROUTE_POOL_MISMATCH",
      detail: `pool orientation ${baseTokenMint}/${quoteTokenMint} contradicts hop ${inputMint}/${outputMint}`,
    };
  }

  const fieldValues = new Map<string, FieldValue>(
    REQUIRED_POOL_FIELDS.map((field) => [field, readNumericField(attrs, field)]),
  );
  const missingField = [...fieldValues.entries()].find(([, v]) => v.state === "missing");
  if (missingField !== undefined) {
    return {
      ...base,
      dex,
      baseTokenMint,
      quoteTokenMint,
      reason: "CG_POOL_FIELD_MISSING",
      detail: `required pool field ${missingField[0]} absent (never coerced to zero)`,
    };
  }
  const invalidField = [...fieldValues.entries()].find(([, v]) => v.state === "invalid");
  if (invalidField !== undefined) {
    const raw = invalidField[1].state === "invalid" ? invalidField[1].raw : "";
    return {
      ...base,
      dex,
      baseTokenMint,
      quoteTokenMint,
      reason: "CG_POOL_FIELD_INVALID",
      detail: `required pool field ${invalidField[0]} malformed/negative: ${raw}`,
    };
  }
  const createdAt = attrs.pool_created_at;
  if (createdAt === undefined || createdAt === null || createdAt === "") {
    return {
      ...base,
      dex,
      baseTokenMint,
      quoteTokenMint,
      reason: "CG_POOL_FIELD_MISSING",
      detail: "required pool field pool_created_at absent",
    };
  }
  if (!Number.isFinite(Date.parse(String(createdAt)))) {
    return {
      ...base,
      dex,
      baseTokenMint,
      quoteTokenMint,
      reason: "CG_POOL_FIELD_INVALID",
      detail: `pool_created_at malformed: ${String(createdAt)}`,
    };
  }
  const reserveInUsd = fieldValues.get("reserve_in_usd");
  const volumeUsdH24 = fieldValues.get("volume_usd.h24");
  const reserve =
    reserveInUsd !== undefined && reserveInUsd.state === "ok" ? reserveInUsd.value : undefined;
  const volume =
    volumeUsdH24 !== undefined && volumeUsdH24.state === "ok" ? volumeUsdH24.value : undefined;
  if (reserve === 0 || volume === 0) {
    return {
      ...base,
      dex,
      baseTokenMint,
      quoteTokenMint,
      reason: "CG_INSUFFICIENT_LIQUIDITY",
      detail: `provider-supplied zero reserve/volume (reserve_in_usd=${reserve}, volume_usd.h24=${volume})`,
    };
  }
  return {
    ...base,
    ok: true,
    dex,
    baseTokenMint,
    quoteTokenMint,
    reserveInUsd: reserve,
    volumeUsdH24: volume,
    poolCreatedAt: String(createdAt),
  };
}

/**
 * Verifies every hop of the route plan through `pools/{ammKey}` (SPEC-BE §4
 * steps 1–4). Route-level topology violations throw `CG_ROUTE_POOL_MISMATCH`;
 * per-hop failures are recorded on the hop. Hops touching `variantMint` are
 * flagged `variantSide` for check (3).
 */
export async function verifyRouteHops(
  routePlan: RoutePlanStep[],
  variantMint: string,
  cg: CgClient,
): Promise<HopResult[]> {
  assertRouteTopology(routePlan);
  const hops: HopResult[] = [];
  for (const step of routePlan) {
    hops.push(await verifyHop(step, variantMint, cg));
  }
  return hops;
}

// ---------------------------------------------------------------------------
// Check (3): variant-side trade freshness
// ---------------------------------------------------------------------------

export interface FreshnessResult {
  ok: boolean;
  reason?: BlockedReason;
  qualifyingCount: number;
  newestQualifyingTimestamp?: string;
  anomalousExcluded: number;
  futureExcluded: number;
  invalidExcluded: number;
}

/**
 * ≥1 non-anomalous trade with `block_timestamp` within 24h of `nowMs`
 * (SPEC-BE §4 step 5); anomalous and future-dated trades are excluded.
 */
export function checkTradeFreshness(trades: TradeEntry[], nowMs: number): FreshnessResult {
  let qualifyingCount = 0;
  let anomalousExcluded = 0;
  let futureExcluded = 0;
  let invalidExcluded = 0;
  let newestMs = Number.NEGATIVE_INFINITY;
  let newestQualifyingTimestamp: string | undefined;

  for (const trade of trades) {
    if (trade.attributes?.is_anomalous === true) {
      anomalousExcluded += 1;
      continue;
    }
    const ts = Date.parse(trade.attributes?.block_timestamp ?? "");
    if (!Number.isFinite(ts)) {
      invalidExcluded += 1;
      continue;
    }
    if (ts > nowMs) {
      futureExcluded += 1;
      continue;
    }
    if (ts <= nowMs - FRESHNESS_WINDOW_MS) continue;
    qualifyingCount += 1;
    if (ts > newestMs) {
      newestMs = ts;
      newestQualifyingTimestamp = trade.attributes?.block_timestamp;
    }
  }

  return qualifyingCount >= 1
    ? {
        ok: true,
        qualifyingCount,
        newestQualifyingTimestamp,
        anomalousExcluded,
        futureExcluded,
        invalidExcluded,
      }
    : {
        ok: false,
        reason: "CG_STALE_TRADE",
        qualifyingCount,
        anomalousExcluded,
        futureExcluded,
        invalidExcluded,
      };
}

// ---------------------------------------------------------------------------
// Jupiter comparison order (live mode) and offline fixtures
// ---------------------------------------------------------------------------

interface JupiterOrderResponse {
  mode?: string;
  inAmount?: string;
  outAmount?: string;
  routePlan?: RoutePlanStep[];
}

export interface JupiterOrderSummary {
  mode?: string;
  inAmount?: string;
  outAmount?: string;
  routePlan: RoutePlanStep[];
}

/**
 * Live Jupiter `/order` without a taker (SPEC-BE §3.4/§8 Gate A): USDC →
 * variant mint, $100, `slippageBps=50`, `excludeRouters=jupiterz`. Keyless
 * (B.4 ruling); no `receiver`/`payer`; asserts `mode="manual"`.
 */
export async function fetchJupiterRoutePlan(xstocksMint: string): Promise<JupiterOrderSummary> {
  const url = new URL(`${JUPITER_ORDER_BASE}/order`);
  url.searchParams.set("inputMint", USDC_MINT);
  url.searchParams.set("outputMint", xstocksMint);
  url.searchParams.set("amount", QUOTE_INPUT_BASE_UNITS);
  url.searchParams.set("slippageBps", "50");
  url.searchParams.set("excludeRouters", "jupiterz");
  const res = await boundedBackoffFetch(url, { headers: { accept: "application/json" } });
  // Provider payload; the route plan is re-validated against the §3.4 schema.
  const order = (await res.json()) as JupiterOrderResponse;
  if (order.mode !== "manual") {
    throw new Error(`jupiter /order returned mode ${String(order.mode)}, expected "manual"`);
  }
  return {
    mode: order.mode,
    inAmount: order.inAmount,
    outAmount: order.outAmount,
    routePlan: z.array(RoutePlanStepSchema).parse(order.routePlan ?? []),
  };
}

function stubResponse(status: number, bodyText: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => bodyText,
    json: async () => JSON.parse(bodyText) as unknown,
  } as unknown as Response;
}

/**
 * Stub fetch serving the committed sanitized CoinGecko fixtures by URL path;
 * unknown paths answer 404 (which `boundedBackoffFetch` never retries).
 */
export function offlineCgFetch(): typeof fetch {
  const serve = async (file: string): Promise<Response> => {
    let body: string;
    try {
      body = await readFile(join(FIXTURE_DIR, file), "utf8");
    } catch {
      return stubResponse(404, JSON.stringify({ error: `fixture missing: ${file}` }));
    }
    return stubResponse(200, body);
  };
  return async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    if (path.endsWith("/rwas/list")) return serve("rwas-list.json");
    if (path.endsWith("/rwas/issuers/list")) return serve("rwas-issuers-list.json");
    const rwaMatch = /\/rwas\/([^/]+)$/.exec(path);
    if (rwaMatch !== null) return serve(`rwa-${rwaMatch[1]}.json`);
    if (path.endsWith("/trades")) return serve("pool-trades-fresh.json");
    if (path.includes("/onchain/networks/solana/pools/")) return serve("pool-hop.json");
    return stubResponse(404, JSON.stringify({ error: `no fixture route for ${path}` }));
  };
}

/** One-hop USDC → variant-mint route over the committed pool fixture. */
export function offlineRoutePlan(xstocksMint: string): RoutePlanStep[] {
  return [
    {
      swapInfo: {
        ammKey: OFFLINE_FIXTURE.poolAmmKey,
        label: "Raydium CLMM",
        inputMint: OFFLINE_FIXTURE.usdcMint,
        outputMint: xstocksMint,
        inAmount: QUOTE_INPUT_BASE_UNITS,
        outAmount: "97854123",
      },
      percent: 100,
      bps: 10000,
      usdValue: 100.42,
    },
  ];
}

// ---------------------------------------------------------------------------
// Runner: evidence, stop-at-first-failure, CLI
// ---------------------------------------------------------------------------

export interface JupiterOrderEvidence {
  mode?: string;
  inAmount?: string;
  outAmount?: string;
  routePlan: RoutePlanStep[];
}

export interface GateASymbolEvidence {
  symbol: string;
  /** True — the file is only written once the symbol passed checks (1)–(3). */
  pass: boolean;
  rwaId?: string;
  mint?: string;
  jupiter?: JupiterOrderEvidence;
  route: { hops: HopResult[] };
  trades: Record<string, FreshnessResult>;
}

export interface GateAEvidence {
  gate: "A";
  description: string;
  mode: "live" | "offline-fixtures";
  ranAt: { nowUtc: string; nowEt: string };
  evaluationClock: string;
  pass: boolean;
  identity?: IdentityResult;
  symbols: Record<string, GateASymbolEvidence>;
  resolution?: string;
}

export interface RunGateAOptions {
  /** Catalogue symbols; defaults to the judge asset offline, [NVDA, TSLA] live. */
  symbols?: string[];
  offlineFixtures?: boolean;
  /** Evidence tree root override (tests write into a temp dir); default `evidence/`. */
  evidenceRoot?: string;
  /** Freshness evaluation clock override; defaults to frozen fixture time offline, wall clock live. */
  nowMs?: number;
}

export interface GateAResult {
  pass: boolean;
  resolution?: string;
  evidencePath?: string;
}

/**
 * Catalogue evidence filename is fixed (no date suffix) per SPEC-BE §8;
 * `writeEvidence` always dates its output, so this writes directly with the
 * same pretty-JSON convention. Gate A evidence holds only public chain data
 * (mints, pools, amounts) — `redact` from the gate lib targets signing
 * material Gate A never handles, so it is intentionally not applied here.
 */
async function writeCatalogueEvidence(
  symbol: string,
  data: GateASymbolEvidence,
  root: string,
): Promise<string> {
  const dir = join(root, "catalogue", symbol.toLowerCase());
  const path = join(dir, "gate-a.json");
  await mkdir(dir, { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return path;
}

/**
 * Runs Gate A checks (1)–(3) per SPEC-BE §8: canonical identity for the whole
 * catalogue, then per asset the verified route hops and variant-side trade
 * freshness. Stops at the first failed check with a `resolution` note, writes
 * the day-1 evidence file (NVDA/judge record) and per-symbol catalogue
 * evidence, and reports pass/fail. Never signs or broadcasts anything.
 */
export async function runGateA(opts: RunGateAOptions = {}): Promise<GateAResult> {
  const offline = opts.offlineFixtures === true;
  const catalogue = opts.symbols ?? (offline ? [JUDGE_ASSET] : [...DEFAULT_CATALOGUE]);
  const nowMs = opts.nowMs ?? (offline ? FROZEN_FIXTURE_NOW_MS : Date.now());
  const root = opts.evidenceRoot ?? join("evidence");
  const cg = createCgClient({ apiKey: offline ? undefined : process.env.COINGECKO_API_KEY });
  const evidence: GateAEvidence = {
    gate: "A",
    description: "Analyst-key route coverage — SPEC-BE §8 Gate A (SPEC-BE §4 checks (1)–(3))",
    mode: offline ? "offline-fixtures" : "live",
    ranAt: checkpointNow(),
    evaluationClock: offline
      ? `frozen fixture time ${new Date(FROZEN_FIXTURE_NOW_MS).toISOString()}`
      : "wall clock",
    pass: false,
    symbols: {},
  };

  let resolution: string | undefined;
  try {
    const identity = await resolveIdentity(catalogue, cg);
    evidence.identity = identity;
    if (!identity.ok) {
      abort(`check (1) identity failed — ${identity.resolution ?? "unresolved identity"}`);
    }
    for (const symbol of catalogue) {
      const asset = identity.assets.find((entry) => entry.symbol === symbol);
      if (asset?.rwaId === undefined || asset?.mint === undefined) {
        abort(`check (1) identity failed for ${symbol} — ${asset?.notes.join("; ") ?? "missing"}`);
      }
      const mint = asset.mint;
      const orderSummary = offline
        ? ({ mode: "offline-fixture", routePlan: offlineRoutePlan(mint) } satisfies JupiterOrderEvidence)
        : await fetchJupiterRoutePlan(mint);
      const hops = await verifyRouteHops(orderSummary.routePlan, mint, cg);
      const symbolEvidence: GateASymbolEvidence = {
        symbol,
        pass: false,
        rwaId: asset.rwaId,
        mint,
        jupiter: orderSummary,
        route: { hops },
        trades: {},
      };
      evidence.symbols[symbol] = symbolEvidence;
      const failedHop = hops.find((hop) => !hop.ok);
      if (failedHop !== undefined) {
        abort(
          `check (2) route coverage failed for ${symbol} — hop ${failedHop.ammKey}: ${failedHop.reason} (${failedHop.detail ?? "unverifiable"})`,
        );
      }
      for (const hop of hops.filter((entry) => entry.variantSide)) {
        const freshness = checkTradeFreshness(await cg.trades(hop.ammKey), nowMs);
        symbolEvidence.trades[hop.ammKey] = freshness;
        if (!freshness.ok) {
          abort(
            `check (3) trade freshness failed for ${symbol} — pool ${hop.ammKey}: CG_STALE_TRADE (no non-anomalous trade within 24h)`,
          );
        }
      }
      symbolEvidence.pass = true;
      await writeCatalogueEvidence(symbol, symbolEvidence, root);
    }
    evidence.pass = true;
  } catch (err) {
    if (err instanceof GateRunAborted) resolution = err.resolution;
    else if (err instanceof GateCheckFailure) resolution = `${err.reason}: ${err.message}`;
    else if (err instanceof GateHttpError) {
      resolution = `CG_PROVIDER_UNAVAILABLE: HTTP ${err.status} after bounded backoff`;
    } else {
      resolution = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
  }
  if (resolution !== undefined) evidence.resolution = resolution;
  const evidencePath = await writeEvidence("gate-a", evidence, { dir: join(root, "day-1") });
  return { pass: evidence.pass, resolution, evidencePath };
}

export interface GateACliOptions {
  symbols?: string[];
  offlineFixtures: boolean;
}

export function parseArgs(argv: string[]): GateACliOptions {
  let symbol: string | undefined;
  let offlineFixtures = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--symbol") {
      symbol = argv[i + 1];
      if (symbol === undefined) throw new Error("--symbol requires a value");
      i += 1;
    } else if (arg === "--offline-fixtures") {
      offlineFixtures = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return {
    symbols: symbol === undefined ? undefined : [symbol.toUpperCase()],
    offlineFixtures,
  };
}

export async function main(argv: string[]): Promise<number> {
  const cli = parseArgs(argv);
  if (cli.offlineFixtures) globalThis.fetch = offlineCgFetch();
  const result = await runGateA({ symbols: cli.symbols, offlineFixtures: cli.offlineFixtures });
  console.log(`gate A ${result.pass ? "PASS" : "FAIL"} — evidence: ${result.evidencePath ?? "(not written)"}`);
  if (result.resolution !== undefined) console.log(`resolution: ${result.resolution}`);
  return result.pass ? 0 : 1;
}

// CLI entry point; skipped when the module is imported (tests, tooling).
if (process.argv[1] !== undefined && process.argv[1].endsWith("gate-a-route-coverage.ts")) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
