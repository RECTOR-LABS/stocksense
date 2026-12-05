/**
 * Runtime every-hop route gate (Task 21, SPEC-BE §4 steps 1–5).
 *
 * Verifies the quote's `routePlan` against CoinGecko onchain pool evidence
 * before anything downstream may render: every hop — never merely
 * `top_pools` — resolves through
 * `pools/{ammKey}?include=base_token,quote_token,dex&include_composition=true`,
 * the pool's address, token mints, base/quote orientation, and dex must match
 * the route topology exactly, the nine required pool fields must be present
 * and non-negative (missing values are never coerced to zero), and every
 * xStocks-variant-side pool must carry at least one non-anomalous trade within
 * 24 hours by `block_timestamp` (future-dated trades are excluded).
 *
 * This is the runtime twin of the frozen Gate A evidence script
 * (`scripts/gate-a-route-coverage.ts`, Task 7): same §4 rules, same fixture
 * suite. Transport failures (`ProviderUnavailableError`) propagate — SPEC-BE
 * §6 keeps transport distinct from domain failures, and Task 26 maps them to
 * `CG_PROVIDER_UNAVAILABLE` — while every domain failure returns the exact
 * canonical block reason as a `StageBlocked` for the API layer's HTTP 200
 * `BlockedReceipt`.
 *
 * Each returned `RouteHop.verification` is the hop's `pools/{ammKey}`
 * provenance record (SPEC-BE §5.6); Task 25/26 seed `receipt.coingecko.checks`
 * from it. The variant-side trade evidence itself is materialized on the hop
 * as `tradeEvidence`, matching the §9.1 receipt fixture.
 */

import { createHash } from "node:crypto";

import { z } from "zod";

import type { BlockedReason, StageBlocked } from "../contracts/blocked";
import type {
  HopTradeEvidence,
  PoolRequiredFields,
  RouteHop,
  RoutePlanStep,
  VerificationRecord,
} from "../contracts/entities";
import type { CoingeckoClient, PoolDocument, PoolTrade } from "../providers/coingecko";
import { ProviderUnavailableError } from "../providers/http";

/** §4 step 5: the 24-hour trade-freshness window is a design assumption. */
const FRESHNESS_WINDOW_MS = 24 * 60 * 60 * 1000;

const FORMULA_VERSION = "route-gate@1";

const POOL_ENDPOINT = (ammKey: string) =>
  `onchain/networks/solana/pools/${ammKey}?include=base_token,quote_token,dex&include_composition=true`;

export type RouteGateResult = { hops: RouteHop[] } | { blocked: StageBlocked };

export type RouteGateInput = {
  routePlan: RoutePlanStep[];
  xstocksMint: string;
  cg: CoingeckoClient;
  nowMs: number;
};

// ---------------------------------------------------------------------------
// Field reads (§4 step 4): present and non-negative, never zero-coerced
// ---------------------------------------------------------------------------

type FieldRead =
  | { state: "ok"; value: number }
  | { state: "missing" }
  | { state: "invalid"; raw: string };

function readNumeric(raw: string | null): FieldRead {
  if (raw === null || raw === "") return { state: "missing" };
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return { state: "invalid", raw };
  return { state: "ok", value };
}

type NumericScan = { values: Record<string, number> } | { blocked: StageBlocked };

/**
 * Scans the eight string-numeric required fields (§4 step 4). Returns the
 * parsed values, or the exact block for the first missing (never coerced)
 * or negative/malformed field.
 */
function scanRequiredNumerics(attrs: PoolDocument["data"]["attributes"], hopIndex: number, ammKey: string): NumericScan {
  const raws: ReadonlyArray<readonly [field: string, raw: string | null]> = [
    ["reserve_in_usd", attrs.reserve_in_usd],
    ["volume_usd.h24", attrs.volume_usd.h24],
    ["base_token_price_usd", attrs.base_token_price_usd],
    ["quote_token_price_usd", attrs.quote_token_price_usd],
    ["base_token_balance", attrs.base_token_balance],
    ["quote_token_balance", attrs.quote_token_balance],
    ["base_token_liquidity_usd", attrs.base_token_liquidity_usd],
    ["quote_token_liquidity_usd", attrs.quote_token_liquidity_usd],
  ];
  const values: Record<string, number> = {};
  for (const [field, raw] of raws) {
    const read = readNumeric(raw);
    if (read.state === "missing") {
      return {
        blocked: {
          reason: "CG_POOL_FIELD_MISSING",
          explanation: "A required pool field is missing from the pool evidence; values are never filled in.",
          detail: { hopIndex, ammKey, field },
        },
      };
    }
    if (read.state === "invalid") {
      return {
        blocked: {
          reason: "CG_POOL_FIELD_INVALID",
          explanation: "A required pool field is negative or malformed.",
          detail: { hopIndex, ammKey, field, raw: read.raw },
        },
      };
    }
    values[field] = read.value;
  }
  return { values };
}

function sha256Of(value: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

/**
 * A 404 from the provider is "not found", not an outage: the frozen Gate A
 * client maps a 404 pool document to unresolvable (CG_ROUTE_POOL_MISMATCH)
 * and 404 trades to an empty list (CG_STALE_TRADE). `boundedBackoffFetch`
 * never retries non-429/5xx, so unindexed pools surface as
 * `ProviderUnavailableError` with status 404; only 429/5xx/transport stays
 * outage-shaped for Task 26's `CG_PROVIDER_UNAVAILABLE` mapping.
 */
function isNotFound(err: unknown): err is ProviderUnavailableError {
  return err instanceof ProviderUnavailableError && err.status === 404;
}

// ---------------------------------------------------------------------------
// Included-entry identity (§4 step 3): exact mints, symbols, dex
// ---------------------------------------------------------------------------

type TokenIdentity = { mint: string; symbol: string };

function stringAttr(attrs: Record<string, unknown>, key: string): string | null {
  const value = attrs[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function includedToken(pool: PoolDocument, relationship: "base_token" | "quote_token"): TokenIdentity | null {
  const relatedId = pool.data.relationships[relationship].data.id;
  const entry = pool.included.find((candidate) => candidate.id === relatedId);
  if (!entry) return null;
  const address = stringAttr(entry.attributes, "address");
  const symbol = stringAttr(entry.attributes, "symbol");
  return address !== null && symbol !== null ? { mint: address, symbol } : null;
}

/** Dex identity: the relationship id, proven resolvable to its included dex entry. */
function includedDex(pool: PoolDocument): string | null {
  const dexId = pool.data.relationships.dex.data.id;
  const entry = pool.included.find((candidate) => candidate.id === dexId);
  if (!entry) return null;
  return stringAttr(entry.attributes, "name") !== null ? dexId : null;
}

// ---------------------------------------------------------------------------
// Route topology (§4 step 1: non-negative and internally consistent)
// ---------------------------------------------------------------------------

function blockedResult(
  reason: BlockedReason,
  explanation: string,
  detail: Record<string, unknown>,
): { blocked: StageBlocked } {
  return { blocked: { reason, explanation, detail } };
}

const TOPOLOGY_EXPLANATION = "The quoted route is not internally consistent, so it cannot be verified.";

/**
 * Jupiter's flat `routePlan` groups into paths: a leg whose `inputMint`
 * equals the route's input mint starts a new path (a split route), otherwise
 * it continues the previous leg (a serial route). Each leg's `percent` is its
 * path's share of the whole swap, so serial legs all carry the path's share.
 */
function topologyViolation(routePlan: RoutePlanStep[], xstocksMint: string): { detail: Record<string, unknown> } | null {
  if (routePlan.length === 0) {
    return { detail: { cause: "routePlan is empty" } };
  }
  for (const [index, step] of routePlan.entries()) {
    for (const field of ["inAmount", "outAmount"] as const) {
      const amount = Number(step.swapInfo[field]);
      if (!Number.isFinite(amount) || amount < 0) {
        return {
          detail: { hopIndex: index, field, value: step.swapInfo[field] },
        };
      }
    }
  }

  const routeInput = routePlan[0].swapInfo.inputMint;
  const paths: RoutePlanStep[][] = [];
  for (const step of routePlan) {
    if (step.swapInfo.inputMint === routeInput) {
      paths.push([step]);
    } else if (paths.length > 0) {
      paths[paths.length - 1].push(step);
    }
  }
  for (const [pathIndex, path] of paths.entries()) {
    for (const [legIndex, leg] of path.entries()) {
      if (legIndex > 0 && leg.swapInfo.inputMint !== path[legIndex - 1].swapInfo.outputMint) {
        return {
          detail: {
            cause: "leg does not chain from the previous leg's output",
            pathIndex,
            legIndex,
            legInput: leg.swapInfo.inputMint,
            previousOutput: path[legIndex - 1].swapInfo.outputMint,
          },
        };
      }
    }
  }
  for (const [pathIndex, path] of paths.entries()) {
    for (const [legIndex, leg] of path.entries()) {
      if (Math.abs(leg.percent - path[0].percent) > 1e-6) {
        return {
          detail: {
            cause: "leg percent disagrees with its path share",
            pathIndex,
            legIndex,
            legPercent: leg.percent,
            pathShare: path[0].percent,
          },
        };
      }
    }
  }
  const shareSum = paths.reduce((sum, path) => sum + path[0].percent, 0);
  if (Math.abs(shareSum - 100) > 1e-6) {
    return {
      detail: { cause: "path shares do not sum to 100", shareSum, pathCount: paths.length },
    };
  }
  const routeOutput = paths[0][paths[0].length - 1].swapInfo.outputMint;
  for (const [pathIndex, path] of paths.entries()) {
    const end = path[path.length - 1].swapInfo.outputMint;
    if (end !== routeOutput) {
      return {
        detail: { cause: "split paths end at different output mints", pathIndex, pathOutput: end, routeOutput },
      };
    }
  }
  if (routeOutput !== xstocksMint) {
    return {
      detail: {
        cause: "route does not end at the verified variant mint",
        routeOutput,
        xstocksMint,
      },
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Variant-side trade freshness (§4 step 5)
// ---------------------------------------------------------------------------

type TradeFreshness =
  | { ok: true; blockTimestamp: string; anomalousExcluded: number }
  | {
      ok: false;
      qualifyingCount: number;
      anomalousExcluded: number;
      futureExcluded: number;
      invalidExcluded: number;
    };

/**
 * ≥1 non-anomalous trade with an ISO `block_timestamp` inside the 24-hour
 * window ending at `nowMs`. Anomalous and future-dated trades are excluded;
 * timestamps that are not ISO datetimes count as invalid (the receipt carries
 * ISO datetimes, so a non-ISO timestamp cannot qualify as evidence).
 */
function evaluateTradeFreshness(trades: PoolTrade[], nowMs: number): TradeFreshness {
  let qualifyingCount = 0;
  let anomalousExcluded = 0;
  let futureExcluded = 0;
  let invalidExcluded = 0;
  let newestMs = Number.NEGATIVE_INFINITY;
  let newestBlockTimestamp: string | null = null;

  for (const trade of trades) {
    if (trade.attributes.is_anomalous === true) {
      anomalousExcluded += 1;
      continue;
    }
    const timestamp = trade.attributes.block_timestamp;
    if (!z.iso.datetime().safeParse(timestamp).success) {
      invalidExcluded += 1;
      continue;
    }
    const ts = Date.parse(timestamp);
    if (ts > nowMs) {
      futureExcluded += 1;
      continue;
    }
    if (ts <= nowMs - FRESHNESS_WINDOW_MS) continue;
    qualifyingCount += 1;
    if (ts > newestMs) {
      newestMs = ts;
      newestBlockTimestamp = timestamp;
    }
  }

  if (qualifyingCount >= 1 && newestBlockTimestamp !== null) {
    return { ok: true, blockTimestamp: newestBlockTimestamp, anomalousExcluded };
  }
  return { ok: false, qualifyingCount, anomalousExcluded, futureExcluded, invalidExcluded };
}

// ---------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------

export async function verifyRoute(input: RouteGateInput): Promise<RouteGateResult> {
  const { routePlan, xstocksMint, cg, nowMs } = input;
  const observedAt = new Date(nowMs).toISOString();

  const topology = topologyViolation(routePlan, xstocksMint);
  if (topology !== null) {
    return blockedResult("CG_ROUTE_POOL_MISMATCH", TOPOLOGY_EXPLANATION, topology.detail);
  }

  const hops: RouteHop[] = [];
  for (const [hopIndex, step] of routePlan.entries()) {
    const { ammKey, inputMint, outputMint, inAmount, outAmount, label } = step.swapInfo;
    const { percent, bps, usdValue } = step;

    let pool: PoolDocument;
    try {
      pool = await cg.poolByAddress(ammKey);
    } catch (err) {
      if (isNotFound(err)) {
        return blockedResult(
          "CG_ROUTE_POOL_MISMATCH",
          "A route hop could not be verified through the onchain pool registry.",
          { hopIndex, ammKey, status: err.status, cause: "pool did not resolve (404)" },
        );
      }
      if (err instanceof ProviderUnavailableError) throw err;
      return blockedResult("CG_ROUTE_POOL_MISMATCH", "A route hop could not be verified through the onchain pool registry.", {
        hopIndex,
        ammKey,
        cause: err instanceof Error ? err.message : String(err),
      });
    }

    if (pool.data.attributes.address !== ammKey) {
      return blockedResult(
        "CG_ROUTE_POOL_MISMATCH",
        "A route hop's pool address does not match the pool the registry returned.",
        { hopIndex, ammKey, returnedAddress: pool.data.attributes.address },
      );
    }

    const base = includedToken(pool, "base_token");
    const quote = includedToken(pool, "quote_token");
    const dex = includedDex(pool);
    if (base === null || quote === null || dex === null) {
      return blockedResult(
        "CG_ROUTE_POOL_MISMATCH",
        "A route hop's pool could not be resolved to its token and dex identity.",
        { hopIndex, ammKey },
      );
    }

    const oriented =
      (base.mint === inputMint && quote.mint === outputMint) ||
      (base.mint === outputMint && quote.mint === inputMint);
    if (!oriented) {
      return blockedResult(
        "CG_ROUTE_POOL_MISMATCH",
        "A route hop's pool token pair does not match the mints the route swaps.",
        {
          hopIndex,
          ammKey,
          poolOrientation: `${base.mint}/${quote.mint}`,
          hopOrientation: `${inputMint}/${outputMint}`,
        },
      );
    }

    const scan = scanRequiredNumerics(pool.data.attributes, hopIndex, ammKey);
    if ("blocked" in scan) return { blocked: scan.blocked };
    const { values } = scan;

    const createdAtRaw = pool.data.attributes.pool_created_at;
    if (createdAtRaw === null || createdAtRaw === "") {
      return blockedResult(
        "CG_POOL_FIELD_MISSING",
        "A required pool field is missing from the pool evidence; values are never filled in.",
        { hopIndex, ammKey, field: "pool_created_at" },
      );
    }
    if (!z.iso.datetime().safeParse(createdAtRaw).success) {
      return blockedResult("CG_POOL_FIELD_INVALID", "A required pool field is negative or malformed.", {
        hopIndex,
        ammKey,
        field: "pool_created_at",
        raw: createdAtRaw,
      });
    }

    const reserveInUsd = values.reserve_in_usd;
    const volumeUsdH24 = values["volume_usd.h24"];
    if (reserveInUsd === 0 || volumeUsdH24 === 0) {
      return blockedResult(
        "CG_INSUFFICIENT_LIQUIDITY",
        "The pool reports a provider-supplied zero reserve or zero 24-hour volume.",
        { hopIndex, ammKey, reserveInUsd, volumeUsdH24 },
      );
    }

    const requiredFields: PoolRequiredFields = {
      reserveInUsd,
      volumeUsdH24,
      baseTokenPriceUsd: values.base_token_price_usd,
      quoteTokenPriceUsd: values.quote_token_price_usd,
      baseTokenBalance: values.base_token_balance,
      quoteTokenBalance: values.quote_token_balance,
      baseTokenLiquidityUsd: values.base_token_liquidity_usd,
      quoteTokenLiquidityUsd: values.quote_token_liquidity_usd,
      poolCreatedAt: createdAtRaw,
    };

    const variantSide = inputMint === xstocksMint || outputMint === xstocksMint;
    let tradeEvidence: HopTradeEvidence | null = null;
    if (variantSide) {
      let trades: PoolTrade[];
      try {
        trades = await cg.poolTrades(ammKey);
      } catch (err) {
        if (isNotFound(err)) {
          // A pool with no recorded trades has no fresh trade evidence —
          // the same freshness outcome the frozen script reaches via its
          // 404 → empty-list mapping (§4 step 5).
          trades = [];
        } else if (err instanceof ProviderUnavailableError) {
          throw err;
        } else {
          return blockedResult(
            "CG_STALE_TRADE",
            "Recent trades for the variant-side pool could not be verified, so no fresh trade evidence exists.",
            {
              hopIndex,
              ammKey,
              cause: err instanceof Error ? err.message : String(err),
            },
          );
        }
      }
      const freshness = evaluateTradeFreshness(trades, nowMs);
      if (!freshness.ok) {
        return blockedResult(
          "CG_STALE_TRADE",
          "No qualifying non-anomalous trade settled on the variant-side pool within the last 24 hours.",
          { hopIndex, ammKey, ...freshness },
        );
      }
      tradeEvidence = {
        variantSide: true,
        blockTimestamp: freshness.blockTimestamp,
        anomalousExcluded: freshness.anomalousExcluded,
      };
    }

    const verification: VerificationRecord = {
      provider: "coingecko",
      endpoint: POOL_ENDPOINT(ammKey),
      state: "verified",
      identifiers: { ammKey, inputMint, outputMint, dex },
      responseHash: sha256Of(pool),
      formulaVersion: FORMULA_VERSION,
      observedAt,
      fetchedAt: observedAt,
    };

    hops.push({
      ammKey,
      inputMint,
      outputMint,
      inAmount,
      outAmount,
      label,
      percent,
      bps,
      usdValue,
      pool: {
        ammKey,
        baseTokenMint: base.mint,
        quoteTokenMint: quote.mint,
        baseTokenSymbol: base.symbol,
        quoteTokenSymbol: quote.symbol,
        dex,
        poolCreatedAt: createdAtRaw,
      },
      requiredFields,
      tradeEvidence,
      verification,
    });
  }

  return { hops };
}
