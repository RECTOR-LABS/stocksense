/**
 * xStocks public API client (Task 17, SPEC-BE §3.3, SS-20 contract): the
 * per-asset share multiplier, its change history, and issuer trading status.
 * The multiplier endpoints carry the exact case-sensitive `?network=Solana`
 * query — the live API rejects any other casing with a 400 (contract probe,
 * Task 9 evidence) — while the status endpoint carries no query at all: the
 * server ignores unknown parameters, so a `network` there would silently
 * work while violating the contract; the request-spy tests pin both.
 * Multiplier values are returned as exact decimal strings (the domain
 * MultiplierEvidence contract stores strings) and the API's zero sentinels
 * for absent pending data normalize to null. A reason-less response resolves
 * as the evidence-shaped record `{ currentMultiplier, newMultiplier: null,
 * activationDateTime: null, reason: null }` — the observed no-event live
 * state (controller ruling of record, 2026-12-05); the bare null return is
 * reserved for provider absence/failure. Unknown reason values reject the
 * zod parse — `Administrative` is the documented "other" category and no
 * `Other` enum is invented. These endpoints are public and keyless; no
 * credentials or signing material exist on this client.
 */

import { z } from "zod";

import { MultiplierReasonSchema, type MultiplierReason } from "../contracts/entities";
import type { BackoffOptions } from "./http";
import { boundedBackoffFetch } from "./http";

/**
 * Production base per docs.xstocks.fi/apis/openapi (v2 production server
 * entry, confirmed live during Task 9, 2026-12-05); the plan's placeholder
 * `api.xstocks.com` does not resolve. Mirrors CONFIRMED_XSTOCKS_BASE_URL in
 * scripts/gates/gate-result.ts — src does not import from scripts.
 */
export const XSTOCKS_BASE_URL = "https://api.xstocks.fi/api/v2";

/** Exact SS-20 casing; the API 400s lowercase `solana` (Task 9 probe). */
const NETWORK_SOLANA = "Solana";

// ---------------------------------------------------------------------------
// Response schemas (docs.xstocks.fi openapi v2, read 2026-12-05)
// ---------------------------------------------------------------------------

const RawMultiplierSchema = z.object({
  currentMultiplier: z.number(),
  newMultiplier: z.number().nullable().optional(),
  activationDateTime: z
    .union([z.number(), z.iso.datetime({ offset: true })])
    .nullable()
    .optional(),
  reason: MultiplierReasonSchema.nullable().optional(),
});

const RawMultiplierHistorySchema = z.object({
  page: z.object({ currentPage: z.number(), hasNextPage: z.boolean() }),
  nodes: z.array(
    z.object({
      id: z.string().optional(),
      reason: MultiplierReasonSchema,
      multiplier: z.number(),
      previousMultiplier: z.number(),
      activationDateTime: z.iso.datetime({ offset: true }),
    }),
  ),
});

const RawIssuerStatusSchema = z.object({
  symbol: z.string(),
  isMarketTradingHalted: z.boolean(),
  isAtomicTradingHalted: z.boolean(),
  allowedOperations: z.array(z.string()),
});

// ---------------------------------------------------------------------------
// Normalized domain shapes — the client's public surface
// ---------------------------------------------------------------------------

export interface XstocksMultiplier {
  /** Exact decimal string of the share multiplier in force. */
  currentMultiplier: string;
  /** Pending multiplier, or null when the API reports its zero sentinel. */
  newMultiplier: string | null;
  /** Pending activation as UTC ISO, or null when no activation is scheduled. */
  activationDateTime: string | null;
  reason: MultiplierReason | null;
}

export interface XstocksMultiplierHistoryRow {
  reason: MultiplierReason;
  multiplier: string;
  previousMultiplier: string;
  activationDateTime: string;
}

export interface XstocksIssuerStatus {
  isMarketTradingHalted: boolean;
  isAtomicTradingHalted: boolean;
  allowedOperations: string[];
}

export interface XstocksClientOptions {
  /** API base; defaults to the confirmed production host. */
  base?: string;
  /** Fetch implementation; defaults to the ambient `fetch`. */
  fetchImpl?: typeof fetch;
  /** Retry behavior; defaults to the shared bounded-backoff defaults. */
  backoff?: BackoffOptions;
}

export interface XstocksClient {
  /** Null is reserved for provider absence/failure; a parsed 200 always yields the record. */
  getMultiplier(symbol: string): Promise<XstocksMultiplier | null>;
  getMultiplierHistory(symbol: string): Promise<XstocksMultiplierHistoryRow[]>;
  getIssuerStatus(symbol: string): Promise<XstocksIssuerStatus>;
}

function decimalString(raw: number): string {
  return String(raw);
}

/**
 * xStocks asset paths are case-sensitive: the ticker in upper case plus a
 * lower-case `x` suffix (`NVDAx`, `TSLAx`). CoinGecko's `token.symbol` for
 * the same asset is lower-case (`nvdax`, pinned in identity.test.ts), so
 * symbols arriving from `identity.xstocks.rawSymbol` must be re-cased here —
 * the provider boundary owns casing and `identity.rawSymbol` stays the
 * untouched CoinGecko fact of record. The rule maps every catalogued
 * tokenized-stock symbol (`nvda` → `NVDAx`, `tsla` → `TSLAx`) and is
 * idempotent on already-correct input (`NVDAx` → `NVDAx`).
 */
function normalizeSymbol(symbol: string): string {
  return `${symbol.replace(/x$/i, "").toUpperCase()}x`;
}

function toUtcIso(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error(`unparsable xstocks timestamp: ${raw}`);
  return new Date(ms).toISOString();
}

/**
 * The multiplier endpoint reports activation as an epoch number with 0 as
 * its absent sentinel while history rows carry ISO date-times. Only the 0
 * sentinel has been observed live; the epoch unit (ms) is unverified and is
 * re-read against a live pending event at preview time (SPEC-BE §3.3).
 */
function activationToIso(raw: number | string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (raw === 0) return null;
    if (!Number.isFinite(raw)) throw new Error(`unparsable xstocks activation timestamp: ${raw}`);
    return new Date(raw).toISOString();
  }
  return toUtcIso(raw);
}

function toMultiplier(raw: z.infer<typeof RawMultiplierSchema>): XstocksMultiplier {
  return {
    currentMultiplier: decimalString(raw.currentMultiplier),
    newMultiplier: raw.newMultiplier ? decimalString(raw.newMultiplier) : null,
    activationDateTime: activationToIso(raw.activationDateTime),
    reason: raw.reason ?? null,
  };
}

export function createXstocksClient(opts: XstocksClientOptions = {}): XstocksClient {
  const base = opts.base ?? XSTOCKS_BASE_URL;

  const fetchJson = async (url: string): Promise<unknown> => {
    const res = await boundedBackoffFetch(
      url,
      { headers: { accept: "application/json" } },
      { ...opts.backoff, fetchImpl: opts.fetchImpl },
    );
    return (await res.json()) as unknown;
  };

  const parseBody = async <T>(schema: z.ZodType<T>, url: string, endpoint: string): Promise<T> => {
    const body = await fetchJson(url);
    const result = schema.safeParse(body);
    if (!result.success) {
      const issue = result.error.issues[0];
      const where = issue ? `${issue.path.join(".")}: ${issue.message}` : "unknown issue";
      throw new Error(`unexpected xstocks ${endpoint} response shape (${where})`);
    }
    return result.data;
  };

  return {
    getMultiplier: async (rawSymbol) => {
      const symbol = normalizeSymbol(rawSymbol);
      const url = `${base}/public/assets/${encodeURIComponent(symbol)}/multiplier?network=${NETWORK_SOLANA}`;
      const raw = await parseBody(RawMultiplierSchema, url, "multiplier");
      return toMultiplier(raw);
    },
    getMultiplierHistory: async (rawSymbol) => {
      const symbol = normalizeSymbol(rawSymbol);
      const url = `${base}/public/assets/${encodeURIComponent(symbol)}/multiplier/history?network=${NETWORK_SOLANA}`;
      const raw = await parseBody(RawMultiplierHistorySchema, url, "multiplier history");
      return raw.nodes.map((node) => ({
        reason: node.reason,
        multiplier: decimalString(node.multiplier),
        previousMultiplier: decimalString(node.previousMultiplier),
        activationDateTime: toUtcIso(node.activationDateTime),
      }));
    },
    getIssuerStatus: async (rawSymbol) => {
      const symbol = normalizeSymbol(rawSymbol);
      const url = `${base}/public/system/status/${encodeURIComponent(symbol)}`;
      const raw = await parseBody(RawIssuerStatusSchema, url, "issuer status");
      if (raw.symbol !== symbol) {
        throw new Error(
          `xstocks issuer status symbol mismatch: requested ${symbol}, response ${raw.symbol}`,
        );
      }
      return {
        isMarketTradingHalted: raw.isMarketTradingHalted,
        isAtomicTradingHalted: raw.isAtomicTradingHalted,
        allowedOperations: raw.allowedOperations,
      };
    },
  };
}
