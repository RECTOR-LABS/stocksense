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
 * broadcasts, or touches the Jupiter transaction-execution endpoint
 * (no-signing invariant, SPEC-BE §2.2).
 */
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

import { z } from "zod";

import type { BlockedReason } from "../src/lib/contracts/blocked";
import { RoutePlanStepSchema } from "../src/lib/contracts/entities";
import type { RoutePlanStep } from "../src/lib/contracts/entities";
import { GateHttpError, boundedBackoffFetch, checkpointNow, writeEvidence } from "./gates/lib";
import type { BackoffOptions } from "./gates/lib";

const JUDGE_ASSET = "NVDA";
export const DEFAULT_CATALOGUE = ["NVDA", "TSLA"];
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
  /** Backoff tuning (test seam); defaults to the gate lib's bounded backoff. */
  backoff?: BackoffOptions;
}

export function createCgClient(opts: CreateCgClientOptions = {}): CgClient {
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.apiKey !== undefined && opts.apiKey.length > 0) {
    headers["x-cg-pro-api-key"] = opts.apiKey;
  }
  const getJson = async <T>(path: string): Promise<T> => {
    let res: Response;
    try {
      res = await boundedBackoffFetch(`${CG_PRO_BASE}${path}`, { headers }, opts.backoff);
    } catch (err) {
      if (err instanceof GateHttpError) throw err;
      // Raw network failures from the CoinGecko path are labeled here so the
      // runner can attribute them; Jupiter labels its own transport failures.
      throw new GateCheckFailure(
        "CG_PROVIDER_UNAVAILABLE",
        `coingecko network failure: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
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
 * Route-level topology (SPEC-BE §4 step 1: "non-negative and internally
 * consistent") over Jupiter's flat `routePlan`. Each leg's `percent` is that
 * leg's share of the total swap (V2 `/order` reference), so the legs of a
 * serial path each carry the path's share — a two-leg serial route carries
 * 100 on both legs, which the naive sum-across-legs reading would reject.
 *
 * The flat list is grouped into paths: a leg starts a new path when its
 * `inputMint` equals the route's input mint, otherwise it continues the
 * previous leg. Constraints: the route starts at USDC (Gate A buys the
 * variant with USDC), legs within a path chain serially, every path carries
 * one consistent percent, the path shares sum to 100, and every path ends at
 * one shared output mint (verified against the variant mint by
 * {@link verifyRouteHops}).
 */
export function assertRouteTopology(routePlan: RoutePlanStep[]): void {
  if (routePlan.length === 0) {
    throw new GateCheckFailure("CG_ROUTE_POOL_MISMATCH", "routePlan is empty");
  }
  const routeInput = routePlan[0].swapInfo.inputMint;
  if (routeInput !== USDC_MINT) {
    throw new GateCheckFailure(
      "CG_ROUTE_POOL_MISMATCH",
      `route input mint ${routeInput} is not USDC (${USDC_MINT})`,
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
  });

  const paths: RoutePlanStep[][] = [];
  for (const step of routePlan) {
    if (step.swapInfo.inputMint === routeInput) {
      paths.push([step]);
    } else if (paths.length > 0) {
      paths[paths.length - 1].push(step);
    }
  }
  for (const [pathIndex, path] of paths.entries()) {
    for (let legIndex = 1; legIndex < path.length; legIndex += 1) {
      const previous = path[legIndex - 1];
      if (path[legIndex].swapInfo.inputMint !== previous.swapInfo.outputMint) {
        throw new GateCheckFailure(
          "CG_ROUTE_POOL_MISMATCH",
          `path ${pathIndex} leg ${legIndex} inputMint ${path[legIndex].swapInfo.inputMint} does not continue the previous leg's output ${previous.swapInfo.outputMint}`,
        );
      }
    }
  }

  const shares = paths.map((path) => path[0].percent);
  for (const [pathIndex, path] of paths.entries()) {
    for (const [legIndex, leg] of path.entries()) {
      if (Math.abs(leg.percent - shares[pathIndex]) > 1e-6) {
        throw new GateCheckFailure(
          "CG_ROUTE_POOL_MISMATCH",
          `path ${pathIndex} leg ${legIndex} percent ${leg.percent} disagrees with the path share ${shares[pathIndex]}`,
        );
      }
    }
  }
  const shareSum = shares.reduce((sum, share) => sum + share, 0);
  if (Math.abs(shareSum - 100) > 1e-6) {
    throw new GateCheckFailure(
      "CG_ROUTE_POOL_MISMATCH",
      `path shares sum to ${shareSum}, not 100 (${paths
        .map((path) => `${path[0].swapInfo.inputMint}→${path[path.length - 1].swapInfo.outputMint}:${path[0].percent}`)
        .join(", ")})`,
    );
  }

  const routeOutput = paths[0][paths[0].length - 1].swapInfo.outputMint;
  for (const [pathIndex, path] of paths.entries()) {
    const end = path[path.length - 1].swapInfo.outputMint;
    if (end !== routeOutput) {
      throw new GateCheckFailure(
        "CG_ROUTE_POOL_MISMATCH",
        `path ${pathIndex} ends at ${end}, but the route output is ${routeOutput}`,
      );
    }
  }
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
  if (attrs.address !== ammKey) {
    return {
      ...base,
      reason: "CG_ROUTE_POOL_MISMATCH",
      detail: `pool document does not carry address ${ammKey} exactly (got ${typeof attrs.address === "string" ? attrs.address : String(attrs.address)})`,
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
  // Every path ends at one shared output mint (asserted by the topology
  // check); the route must terminate at the verified variant mint.
  const routeOutput = routePlan[routePlan.length - 1].swapInfo.outputMint;
  if (routeOutput !== variantMint) {
    throw new GateCheckFailure(
      "CG_ROUTE_POOL_MISMATCH",
      `route ends at ${routeOutput}, not the verified variant mint ${variantMint}`,
    );
  }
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
  mode?: unknown;
  router?: unknown;
  routingSource?: unknown;
  inAmount?: unknown;
  outAmount?: unknown;
  routePlan?: unknown;
}

export interface JupiterOrderSummary {
  mode?: string;
  /** Router that won the route (Jupiter `router` response field). */
  router?: string;
  /** Jupiter's routing source, else the router, else "unknown". */
  routingSource?: string;
  inAmount?: string;
  outAmount?: string;
  routePlan: RoutePlanStep[];
}

export interface JupiterRequestOptions {
  /** Backoff tuning (test seam); defaults to ≥2.1s spacing-aware backoff. */
  backoff?: BackoffOptions;
  /**
   * Minimum spacing between Jupiter request starts in ms (test seam); the
   * keyless default is {@link JUPITER_MIN_SPACING_MS} (SPEC-BE §5.7 queue
   * doctrine), 0 disables spacing in tests.
   */
  minSpacingMs?: number;
}

/**
 * Keyless Jupiter budget (SPEC-BE §5.7): serialized `/order` requests spaced
 * ≥2.1s apart (30 rpm cap with margin). The module-level clock holds the
 * spacing across every request this process makes, including Gate A's
 * per-symbol comparison orders.
 */
export const JUPITER_MIN_SPACING_MS = 2100;
let lastJupiterRequestAtMs = 0;

async function spaceJupiterRequests(minSpacingMs: number): Promise<void> {
  const waitMs = lastJupiterRequestAtMs + minSpacingMs - Date.now();
  if (waitMs > 0) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, waitMs);
    await promise;
  }
  lastJupiterRequestAtMs = Date.now();
}

/** Extracts Jupiter's `error`/`errorCode`/`requestId` from an error body. */
function jupiterErrorSummary(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown; errorCode?: unknown; requestId?: unknown };
    const parts = [
      typeof parsed.error === "string" ? parsed.error : undefined,
      parsed.errorCode !== undefined ? `errorCode=${String(parsed.errorCode)}` : undefined,
      parsed.requestId !== undefined ? `requestId=${String(parsed.requestId)}` : undefined,
    ].filter((part) => part !== undefined);
    if (parts.length > 0) return parts.join("; ");
  } catch {
    // non-JSON body — fall through to the raw slice
  }
  const trimmed = body.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : "(empty body)";
}

/** Extracts CoinGecko's error message from a JSON error body. */
function errorBodySummary(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: unknown;
      status?: { error_message?: unknown; error_code?: unknown };
    };
    const parts = [
      typeof parsed.error === "string" ? parsed.error : undefined,
      typeof parsed.status?.error_message === "string" ? parsed.status.error_message : undefined,
    ].filter((part) => part !== undefined);
    if (parts.length > 0) return parts.join("; ");
  } catch {
    // non-JSON body — fall through to the raw slice
  }
  const trimmed = body.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : "(empty body)";
}

/**
 * Live Jupiter `/order` without a taker (SPEC-BE §3.4/§8 Gate A): USDC →
 * variant mint, $100, `slippageBps=50`, `excludeRouters=jupiterz`. Keyless
 * (B.4 ruling); no `receiver`/`payer`. Transport failures and a
 * `mode !== "manual"` response abort the run naming Jupiter with the status
 * and the body's `error`/`errorCode`; a non-Metis router winner resolves
 * `CG_ROUTE_POOL_MISMATCH` naming the router (a non-AMM route cannot be
 * pool-verified).
 */
export async function fetchJupiterRoutePlan(
  xstocksMint: string,
  opts: JupiterRequestOptions = {},
): Promise<JupiterOrderSummary> {
  const url = new URL(`${JUPITER_ORDER_BASE}/order`);
  url.searchParams.set("inputMint", USDC_MINT);
  url.searchParams.set("outputMint", xstocksMint);
  url.searchParams.set("amount", QUOTE_INPUT_BASE_UNITS);
  url.searchParams.set("slippageBps", "50");
  url.searchParams.set("excludeRouters", "jupiterz");
  const minSpacingMs = opts.minSpacingMs ?? JUPITER_MIN_SPACING_MS;
  // Retry sleeps also space Jupiter requests: the default base matches the
  // spacing floor so even the first retry honors the queue doctrine.
  const backoff = opts.backoff ?? { attempts: 3, baseMs: JUPITER_MIN_SPACING_MS };
  let order: JupiterOrderResponse;
  try {
    await spaceJupiterRequests(minSpacingMs);
    const res = await boundedBackoffFetch(
      url,
      { headers: { accept: "application/json" } },
      backoff,
    );
    order = (await res.json()) as JupiterOrderResponse;
  } catch (err) {
    if (err instanceof GateHttpError) {
      throw new GateRunAborted(
        `jupiter /order transport failure: HTTP ${err.status}${err.status === 429 || err.status >= 500 ? " after bounded backoff" : ""} — ${jupiterErrorSummary(err.body)}`,
      );
    }
    throw new GateRunAborted(
      `jupiter /order network failure: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (order.mode !== "manual") {
    throw new GateRunAborted(
      `jupiter /order returned mode ${String(order.mode)}, expected "manual"`,
    );
  }
  const router = typeof order.router === "string" && order.router.length > 0 ? order.router : undefined;
  if (router !== undefined && router.toLowerCase() !== "metis") {
    throw new GateCheckFailure(
      "CG_ROUTE_POOL_MISMATCH",
      `jupiter routed via ${router}; a non-Metis router winner is not an AMM route and cannot be pool-verified`,
    );
  }
  return {
    mode: typeof order.mode === "string" ? order.mode : undefined,
    router,
    routingSource:
      typeof order.routingSource === "string" && order.routingSource.length > 0
        ? order.routingSource
        : (router ?? "unknown"),
    inAmount: typeof order.inAmount === "string" ? order.inAmount : undefined,
    outAmount: typeof order.outAmount === "string" ? order.outAmount : undefined,
    // Provider payload; the route plan is re-validated against the §3.4 schema.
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
// Runner: evidence, bounded re-roll, CLI
// ---------------------------------------------------------------------------

/**
 * Bounded re-roll ceiling per symbol (RECTOR ruling 2026-12-05): a quote
 * whose route fails check (2) may be re-quoted until this many attempts;
 * every attempt is recorded and the first all-indexed route commits.
 */
export const MAX_QUOTE_ATTEMPTS_PER_SYMBOL = 5;

export interface JupiterOrderEvidence {
  mode?: string;
  router?: string;
  routingSource?: string;
  inAmount?: string;
  outAmount?: string;
  routePlan: RoutePlanStep[];
}

export interface GateASymbolEvidence {
  symbol: string;
  /** Run mode recorded on the file so fixture evidence can never pass as live. */
  mode: "live" | "offline-fixtures";
  /** True — the file is only written once the symbol passed checks (1)–(3). */
  pass: boolean;
  rwaId?: string;
  mint?: string;
  jupiter?: JupiterOrderEvidence;
  route: { hops: HopResult[] };
  /** Every bounded-re-roll quote attempt for this symbol, in order. */
  attempts: GateAQuoteAttempt[];
  trades: Record<string, FreshnessResult>;
}

/**
 * One bounded-re-roll quote attempt (RECTOR ruling 2026-12-05): the recorded
 * order response with its route verification. `routePlan` is empty when the
 * quote was refused before pool verification (e.g. a non-Metis router
 * winner); `detail` names the refusal.
 */
export interface GateAQuoteAttempt {
  /** 1-based index of this quote attempt for the symbol. */
  attempt: number;
  jupiter: JupiterOrderEvidence;
  route: { hops: HopResult[] };
  /** True when every hop of this attempt's route verified via pools/{ammKey}. */
  ok: boolean;
  /** First failing canonical reason when `ok` is false. */
  reason?: string;
  detail?: string;
}

export interface GateAEvidence {
  gate: "A";
  description: string;
  mode: "live" | "offline-fixtures";
  ranAt: { nowUtc: string; nowEt: string };
  evaluationClock: string;
  pass: boolean;
  /** Re-roll ceiling recorded on the file (RECTOR ruling 2026-12-05). */
  maxQuoteAttemptsPerSymbol: number;
  identity?: IdentityResult;
  symbols: Record<string, GateASymbolEvidence>;
  resolution?: string;
}

export interface RunGateAOptions {
  /** Catalogue symbols; defaults to the judge asset offline, [NVDA, TSLA] live. */
  symbols?: string[];
  offlineFixtures?: boolean;
  /**
   * Evidence tree root override. Live runs default to `evidence/`; offline
   * runs default to a fresh temp directory and refuse an explicit root inside
   * the live evidence tree (fixture evidence must never overwrite live
   * evidence).
   */
  evidenceRoot?: string;
  /** Freshness evaluation clock override; defaults to frozen fixture time offline, wall clock live. */
  nowMs?: number;
  /**
   * Analyst key override. When the option is present it wins over the
   * environment; live runs abort before any network call when absent.
   */
  apiKey?: string;
  /** Backoff tuning (test seam); defaults to the gate lib's bounded backoff. */
  backoff?: BackoffOptions;
  /** Jupiter spacing override (test seam); live runs default to the 2.1s floor. */
  minSpacingMs?: number;
}

export interface GateAResult {
  pass: boolean;
  resolution?: string;
  evidencePath?: string;
  /** Full evidence document, for the CLI summary and callers. */
  evidence: GateAEvidence;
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

const LIVE_EVIDENCE_ROOT = join("evidence");

/** True when `candidate` resolves inside the `treeRoot` tree. */
function isInsideTree(treeRoot: string, candidate: string): boolean {
  const rootAbs = resolve(treeRoot);
  const candidateAbs = resolve(candidate);
  return candidateAbs === rootAbs || candidateAbs.startsWith(rootAbs + sep);
}

/**
 * Runs Gate A checks (1)–(3) per SPEC-BE §8: canonical identity for the whole
 * catalogue, then per asset the verified route hops and variant-side trade
 * freshness. A quote whose route fails check (2) is re-quoted up to
 * `MAX_QUOTE_ATTEMPTS_PER_SYMBOL` times per symbol (bounded re-roll, RECTOR
 * ruling 2026-12-05); every attempt is recorded and the first all-indexed
 * route commits. A symbol that still fails after the ceiling — or whose
 * variant-side trades are stale — is recorded with a resolution note while
 * the remaining symbols still run in the same pass; the gate passes only
 * when every symbol's checks (1)–(3) are clean. Transport failures (429
 * after backoff, non-manual mode, provider outages) abort the whole run.
 * Writes the day-1 evidence file (NVDA/judge record) and per-symbol catalogue
 * evidence. Never signs or broadcasts anything.
 *
 * Throws `GateRunAborted` (no evidence written) when an offline run points at
 * the live evidence tree.
 */
export async function runGateA(opts: RunGateAOptions = {}): Promise<GateAResult> {
  const offline = opts.offlineFixtures === true;
  const catalogue = opts.symbols ?? (offline ? [JUDGE_ASSET] : [...DEFAULT_CATALOGUE]);
  const nowMs = opts.nowMs ?? (offline ? FROZEN_FIXTURE_NOW_MS : Date.now());
  const root =
    opts.evidenceRoot !== undefined
      ? opts.evidenceRoot
      : offline
        ? mkdtempSync(join(tmpdir(), "gate-a-offline-"))
        : LIVE_EVIDENCE_ROOT;
  if (offline && isInsideTree(LIVE_EVIDENCE_ROOT, root)) {
    throw new GateRunAborted(
      `offline runs must not write into the live evidence tree (${resolve(root)} is inside ${resolve(LIVE_EVIDENCE_ROOT)}) — pass an evidenceRoot outside it`,
    );
  }
  // `apiKey` present in the options wins even when undefined, so tests can
  // force the missing-key path regardless of the ambient environment.
  const apiKey = "apiKey" in opts ? opts.apiKey : process.env.COINGECKO_API_KEY;
  const keyConfigured = apiKey !== undefined && apiKey.length > 0;
  const cg = createCgClient({ apiKey: offline ? undefined : apiKey, backoff: opts.backoff });
  const evidence: GateAEvidence = {
    gate: "A",
    description: "Analyst-key route coverage — SPEC-BE §8 Gate A (SPEC-BE §4 checks (1)–(3))",
    mode: offline ? "offline-fixtures" : "live",
    ranAt: checkpointNow(),
    evaluationClock: offline
      ? `frozen fixture time ${new Date(FROZEN_FIXTURE_NOW_MS).toISOString()}`
      : "wall clock",
    pass: false,
    maxQuoteAttemptsPerSymbol: MAX_QUOTE_ATTEMPTS_PER_SYMBOL,
    symbols: {},
  };

  let resolution: string | undefined;
  const symbolFailures: string[] = [];
  try {
    if (!offline && !keyConfigured) {
      // Fail fast before any network call: a keyless live run must not go out
      // and come back as a 401 provider outage.
      abort(
        "live Gate A requires COINGECKO_API_KEY (loaded from the checkout's .env by the CLI entry) — set the variable before running without --offline-fixtures",
      );
    }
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
      // Bounded re-roll (RECTOR ruling 2026-12-05): re-quote until an
      // all-indexed route or the per-symbol ceiling; every attempt recorded.
      // A CG_ROUTE_POOL_MISMATCH thrown while reading the quote (non-Metis
      // router winner, topology violation) is a refused quote, not a
      // transport failure — it consumes an attempt and is recorded.
      const attempts: GateAQuoteAttempt[] = [];
      // Pre-assigned before the re-roll loop so a transport failure mid-loop
      // (Jupiter 429 after bounded backoff, non-manual GateCheckFailure,
      // CoinGecko outage) still preserves every completed attempt in the
      // day-1 evidence — RECTOR ruling: every attempt recorded, none hidden.
      const symbolEvidence: GateASymbolEvidence = {
        symbol,
        mode: offline ? "offline-fixtures" : "live",
        pass: false,
        rwaId: asset.rwaId,
        mint,
        jupiter: { routePlan: [] },
        route: { hops: [] },
        attempts,
        trades: {},
      };
      evidence.symbols[symbol] = symbolEvidence;
      let accepted: { jupiter: JupiterOrderEvidence; hops: HopResult[] } | undefined;
      for (let attemptNo = 1; attemptNo <= MAX_QUOTE_ATTEMPTS_PER_SYMBOL; attemptNo += 1) {
        let orderSummary: JupiterOrderEvidence;
        let hops: HopResult[];
        try {
          orderSummary = offline
            ? ({
                mode: "offline-fixture",
                routingSource: "offline-fixture",
                routePlan: offlineRoutePlan(mint),
              } satisfies JupiterOrderEvidence)
            : await fetchJupiterRoutePlan(mint, {
                backoff: opts.backoff,
                minSpacingMs: opts.minSpacingMs,
              });
          hops = await verifyRouteHops(orderSummary.routePlan, mint, cg);
        } catch (err) {
          if (err instanceof GateCheckFailure && err.reason === "CG_ROUTE_POOL_MISMATCH") {
            attempts.push({
              attempt: attemptNo,
              jupiter: { routePlan: [] },
              route: { hops: [] },
              ok: false,
              reason: err.reason,
              detail: err.message,
            });
            continue;
          }
          throw err;
        }
        const failedHop = hops.find((hop) => !hop.ok);
        attempts.push({
          attempt: attemptNo,
          jupiter: orderSummary,
          route: { hops },
          ok: failedHop === undefined,
          ...(failedHop !== undefined
            ? { reason: failedHop.reason, detail: failedHop.detail }
            : {}),
        });
        if (failedHop === undefined) {
          accepted = { jupiter: orderSummary, hops };
          break;
        }
      }
      const lastAttempt = attempts[attempts.length - 1];
      symbolEvidence.jupiter = accepted?.jupiter ?? lastAttempt?.jupiter ?? { routePlan: [] };
      symbolEvidence.route = { hops: accepted?.hops ?? lastAttempt?.route.hops ?? [] };
      if (accepted === undefined) {
        const firstFailure = attempts.find((entry) => !entry.ok);
        symbolFailures.push(
          `check (2) route coverage failed for ${symbol} — ${attempts.length}/${MAX_QUOTE_ATTEMPTS_PER_SYMBOL} quote attempts contained an unverifiable route (attempt ${firstFailure?.attempt}: ${firstFailure?.reason ?? "unknown"} — ${firstFailure?.detail ?? "unverifiable"}); trades not evaluated (no verified route)`,
        );
        continue;
      }
      for (const hop of accepted.hops.filter((entry) => entry.variantSide)) {
        const freshness = checkTradeFreshness(await cg.trades(hop.ammKey), nowMs);
        symbolEvidence.trades[hop.ammKey] = freshness;
        if (!freshness.ok) {
          symbolFailures.push(
            `check (3) trade freshness failed for ${symbol} — pool ${hop.ammKey}: CG_STALE_TRADE (no non-anomalous trade within 24h)`,
          );
        }
      }
      if (Object.values(symbolEvidence.trades).every((entry) => entry.ok)) {
        symbolEvidence.pass = true;
        await writeCatalogueEvidence(symbol, symbolEvidence, root);
      }
    }
    evidence.pass = symbolFailures.length === 0;
  } catch (err) {
    if (err instanceof GateRunAborted) resolution = err.resolution;
    else if (err instanceof GateCheckFailure) resolution = `${err.reason}: ${err.message}`;
    else if (err instanceof GateHttpError) {
      // GateHttpError surviving to here originates from the CoinGecko client
      // (Jupiter labels and wraps its own transport failures).
      resolution = `CG_PROVIDER_UNAVAILABLE: coingecko transport failure: HTTP ${err.status}${
        err.status === 429 || err.status >= 500 ? " after bounded backoff" : ""
      } — ${errorBodySummary(err.body)}`;
    } else {
      resolution = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
  }
  if (resolution === undefined && symbolFailures.length > 0) {
    resolution = symbolFailures.join("; ");
  }
  if (resolution !== undefined) evidence.resolution = resolution;
  const evidencePath = await writeEvidence("gate-a", evidence, { dir: join(root, "day-1") });
  return { pass: evidence.pass, resolution, evidencePath, evidence };
}

export interface GateACliOptions {
  symbols?: string[];
  offlineFixtures: boolean;
  evidenceRoot?: string;
}

export function parseArgs(argv: string[]): GateACliOptions {
  let symbol: string | undefined;
  let offlineFixtures = false;
  let evidenceRoot: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--symbol") {
      symbol = argv[i + 1];
      if (symbol === undefined) throw new Error("--symbol requires a value");
      i += 1;
    } else if (arg === "--evidence-root") {
      evidenceRoot = argv[i + 1];
      if (evidenceRoot === undefined) throw new Error("--evidence-root requires a value");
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
    evidenceRoot,
  };
}

/**
 * The plan's Gate A summary (Task 7 Step 2), composed from the evidence the
 * run actually produced: `gate A: PASS identity (2 assets) / hops (all
 * verified) / trades (fresh)` — each part reflects its own check group, and
 * a failing part names its state instead of claiming PASS.
 */
export function gateASummary(evidence: GateAEvidence): string {
  const identityOk = evidence.identity?.ok === true;
  const identityPart = `identity (${identityOk ? `${evidence.identity?.assets.length ?? 0} assets` : "unresolved"})`;

  const hops = Object.values(evidence.symbols).flatMap((symbol) => symbol.route.hops);
  const trades = Object.values(evidence.symbols).flatMap((symbol) =>
    Object.values(symbol.trades),
  );
  const unverified = hops.filter((hop) => !hop.ok).length;
  const hopsPart = `hops (${
    hops.length === 0
      ? "not reached"
      : unverified === 0
        ? "all verified"
        : `${unverified} of ${hops.length} unverified`
  })`;
  const notFresh = trades.filter((entry) => !entry.ok).length;
  const tradesPart = `trades (${
    trades.length === 0
      ? "not reached"
      : notFresh === 0
        ? "fresh"
        : `${notFresh} of ${trades.length} stale`
  })`;
  return `gate A: ${evidence.pass ? "PASS" : "FAIL"} ${identityPart} / ${hopsPart} / ${tradesPart}`;
}

export async function main(argv: string[]): Promise<number> {
  const cli = parseArgs(argv);
  if (cli.offlineFixtures) globalThis.fetch = offlineCgFetch();
  try {
    // The checkout's `.env` is a symlink into secret storage; loading is
    // optional (a missing file is fine), values are never printed or logged.
    process.loadEnvFile();
  } catch {
    // env-file-if-exists semantics; live mode fails fast below if the key is
    // missing.
  }
  let result: GateAResult;
  try {
    result = await runGateA({
      symbols: cli.symbols,
      offlineFixtures: cli.offlineFixtures,
      evidenceRoot: cli.evidenceRoot,
    });
  } catch (err) {
    if (err instanceof GateRunAborted) {
      console.log(`gate A FAIL — ${err.resolution}`);
      return 1;
    }
    throw err;
  }
  console.log(gateASummary(result.evidence));
  console.log(`evidence: ${result.evidencePath ?? "(not written)"}`);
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
