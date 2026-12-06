/**
 * Deterministic receipt composer (Task 25; SPEC-BE §5.3/§5.6/§6.1, ADR-008).
 *
 * Pure assembly over the upstream gate results: nothing here calls a
 * provider, and the only fields derived from the composition wall clock are
 * the ones `contentHash` strips — so identical inputs compose to identical
 * content hashes under any clock, with a fresh `receiptId` every time. Every
 * number the composer itself emits is a `NumericField` whose `sourceRef`
 * scheme names the badge provider (scheme-is-the-badge rule): RWA endpoints
 * `coingecko:…`, onchain pool/trade endpoints `geckoterminal:/onchain/…`,
 * RPC evidence `solana_rpc:…`, Alpaca `alpaca:/v2/stocks/{symbol}/snapshot`,
 * formulas `formula:all-in-v1`, Jupiter `jupiter:swap/v2/order`. Provider
 * records (quote, reference, evidence, preflight, verification records) are
 * embedded verbatim — the composer never rewrites or re-derives them.
 *
 * Block reasons never reach this module: MULTIPLIER_CONFLICT, ONCHAIN_PAUSED
 * and friends short-circuit the pipeline (Task 26) to a `BlockedReceipt`
 * upstream, so `composeReceipt` only composes `status: "ok"` receipts.
 */

import { createHash, randomUUID } from "node:crypto";

import { RISK_GROUP_TEXTS } from "../copy/blocked-copy";
import { EVIDENCE } from "../config/evidence.generated";
import type {
  ExecutableQuote,
  MultiplierEvidence,
  OnchainPauseEvidence,
  PreflightRecord,
  ReferenceSnapshot,
  RouteHop,
  VerificationRecord,
} from "../contracts/entities";
import type { NumericField } from "../contracts/numeric";
import { ReceiptSchema } from "../contracts/receipt";
import type { Premium, Receipt, RiskGroup, RiskItem, Variant, Warning } from "../contracts/receipt";
import type { SessionState } from "../contracts/session";
import type { MintExtensionState } from "../providers/solana";
import { computeAllIn, diagnosticSizeImpact } from "./arithmetic";
import { canonicalJson } from "./canonical-json";
import type { IdentityResult } from "./identity";

// ---------------------------------------------------------------------------
// Formula versions and source refs (scheme-is-the-badge rule)
// ---------------------------------------------------------------------------

const ALL_IN_FORMULA_VERSION = "all-in-v1";
const DIAGNOSTIC_FORMULA_VERSION = "diagnostic-v1";
const FORMULA_SOURCE_REF = "formula:all-in-v1";
const QUOTE_SOURCE_REF = "jupiter:swap/v2/order";

/** USDC base-unit decimals; the comparison flow's cash leg is always USDC. */
const USDC_DECIMALS = 6;

// ---------------------------------------------------------------------------
// Content hash
// ---------------------------------------------------------------------------

/**
 * Paths the content hash strips. Everything here is composer-wall-clock or
 * per-composition identity; provider-data timestamps (observedAt, fetchedAt,
 * quote createdAt/expiresAt, block timestamps, preflight checkedAt) stay
 * hashed, so the hash pins the data — not the moment of composition (Plan
 * decisions row). The premium formula fields carry the receipt-level
 * composition clock in their envelopes and are stripped per-path.
 */
const HASH_EXCLUDED_PATHS: Record<string, true> = {
  contentHash: true, // the digest itself — never self-referential
  receiptId: true, // per-composition identity
  asOf: true, // receipt-level composition wall clock
  expiresAt: true, // countdown anchor consumed with the receipt (§4.4 stale banner)
  "premium.totalCashOutlay.asOf": true,
  "premium.allInBuyPremiumPct.asOf": true,
  "premium.lastCloseComparisonPct.asOf": true,
};

function stripExcluded(value: unknown, path: string): unknown {
  if (Array.isArray(value)) return value.map((item) => stripExcluded(item, path));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      const child = path === "" ? key : `${path}.${key}`;
      if (v === undefined || Object.hasOwn(HASH_EXCLUDED_PATHS, child)) continue;
      out[key] = stripExcluded(v, child);
    }
    return out;
  }
  return value;
}

/**
 * sha256 over the canonical JSON of the receipt minus `contentHash`,
 * `receiptId`, `expiresAt`, `asOf`, and every composer-wall-clock-derived
 * envelope timestamp. Deterministic across clocks for identical inputs.
 */
export function contentHash(receipt: Receipt): string {
  const digest = createHash("sha256")
    .update(canonicalJson(stripExcluded(receipt, "")))
    .digest("hex");
  return `sha256:${digest}`;
}

// ---------------------------------------------------------------------------
// Composition inputs: the record of all upstream results
// ---------------------------------------------------------------------------

export interface CompositionInputs {
  /** Task 14 identity result (verified underlying + xStocks variant; Ondo is identity/terms evidence only). */
  identity: IdentityResult;
  /** Task 16 mint read: supplies the decimals identity leaves null. */
  mintRead: MintExtensionState;
  /** Task 15 reference snapshot (IEX feed; carries the session context). */
  reference: ReferenceSnapshot;
  /** Task 23 comparison quote (mode "manual"; never carries a transaction or key material). */
  quote: ExecutableQuote;
  /** The pinned $25 size-impact comparison quote; null ⇒ the diagnostic is honestly null. */
  sizeImpactQuote: ExecutableQuote | null;
  /** Task 21 verified route hops (one pools verification record per hop). */
  routeHops: RouteHop[];
  /** Task 19 gate pass: the evidence plus the upstream halt warning string, when emitted. */
  onchain: { warning: string | null; evidence: OnchainPauseEvidence };
  /** Task 18 gate-pass evidence (dual-source agreement; conflicts block upstream). */
  multiplier: MultiplierEvidence;
  /** Task 24 preflight record when the funded-taker flow ran; null otherwise. */
  preflight: PreflightRecord | null;
  /** Requested cash amount of the flow (USD). */
  amountUsd: number;
  /** Signature + prioritization fee valued in USD by the caller's verified SOL price (Task 26). */
  externalNetworkFeeUsd: number;
  /** Verification records accumulated upstream (one per gate evaluation). */
  checks: VerificationRecord[];
  /** Composition wall clock (ms); feeds only the fields `contentHash` strips. */
  now: number;
}

// ---------------------------------------------------------------------------
// Small exact helpers (floats cross only at the decimal-string boundary)
// ---------------------------------------------------------------------------

/** Second-precision UTC ISO — the receipt's datetime form (no milliseconds). */
function secondPrecisionIso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Raw base units → decimal token string by exact digit shift (never a float multiply). */
function shiftDecimalBaseUnits(base: string, decimals: number): string {
  const padded = base.padStart(decimals + 1, "0");
  return `${padded.slice(0, padded.length - decimals)}.${padded.slice(padded.length - decimals)}`;
}

/** The quote's cash leg in USD (USDC, 6 decimals) — the ADR-008 `inputUSDC`. */
function quoteInputUsdc(inAmountBase: string): number {
  if (!/^\d+$/.test(inAmountBase)) {
    throw new RangeError(
      `composeReceipt: quote inAmountBase is not a base-unit integer: ${JSON.stringify(inAmountBase)}`,
    );
  }
  return Number(shiftDecimalBaseUnits(inAmountBase, USDC_DECIMALS));
}

/**
 * Platform fee in USD, honestly null unless the fee is denominated in the
 * quote's input token (ExactIn fees come off the input leg; USDC has 6
 * decimals). A fee in any other mint has no verified price here and is
 * never best-effort converted (units doctrine, §5.2) — `null`, never a guess.
 */
function platformFeeUsdOf(quote: ExecutableQuote): number | null {
  const fee = quote.platformFee;
  if (fee === null || typeof fee !== "object") return null;
  const { feeAmount, feeMint } = fee as { feeAmount?: unknown; feeMint?: unknown };
  if (feeMint !== quote.inputMint) return null;
  const raw = typeof feeAmount === "number" ? String(feeAmount) : typeof feeAmount === "string" ? feeAmount.trim() : "";
  if (!/^\d+$/.test(raw)) return null;
  return Number(shiftDecimalBaseUnits(raw, USDC_DECIMALS));
}

// ---------------------------------------------------------------------------
// Warnings (SPEC-UIUX §8: session / IEX-only / halt / hook / pending action)
// ---------------------------------------------------------------------------

/**
 * Server-side receipt warning strings. The IEX-only text is the §9.1
 * fixture's recorded wording; deck.ts (Task 33) re-exports these with the
 * rest of the UI strings. The stale-reference warning is never composed —
 * a stale reference is the STALE_REFERENCE block, upstream (Task 15).
 */
const WARNING_IEX_ONLY_REFERENCE =
  "Reference prices come from the IEX feed and may differ from the consolidated market.";

const WARNING_HOOK_ENFORCED =
  "This token enforces a transfer hook program; every transfer must satisfy the issuer's hook rules.";

const WARNING_SESSION: Record<Exclude<SessionState, "REGULAR">, string> = {
  PRE_MARKET:
    "The share market is in pre-market; token trading may continue while share reference prices are not live.",
  AFTER_HOURS:
    "The share market is in after-hours trading; token trading may continue while share reference prices are not live.",
  CLOSED:
    "The share market is closed; token trading may continue while share reference prices are not live.",
};

function composeWarnings(inputs: CompositionInputs): Warning[] {
  const warnings: Warning[] = [];
  const { state } = inputs.reference.session;
  if (state !== "REGULAR") {
    warnings.push({ kind: "session", message: WARNING_SESSION[state] });
  }
  // The IEX-only warning is permanent while the reference feed is IEX
  // (§8: "Permanent while on Basic feed"); the feed is pinned to "iex".
  warnings.push({ kind: "iex_only_reference", message: WARNING_IEX_ONLY_REFERENCE });
  if (inputs.onchain.warning !== null) {
    warnings.push({ kind: "issuer_halt", message: inputs.onchain.warning });
  }
  if (inputs.onchain.evidence.transferHookState === "enforced") {
    warnings.push({ kind: "enforced_hook_or_delegate", message: WARNING_HOOK_ENFORCED });
  }
  // A pending routine action (§8: "Shows routine reason, values, activation
  // time; blocks only inside the pause/conflict") — the multiplier gate
  // already blocked inside the pause window, and a flagged conflict is a
  // MULTIPLIER_CONFLICT block upstream, so neither state ever reaches here.
  const { currentMultiplier, newMultiplier, reason, activationDateTime } = inputs.multiplier.api;
  if (
    !inputs.multiplier.conflict.hasConflict &&
    newMultiplier !== null &&
    reason !== null &&
    activationDateTime !== null
  ) {
    warnings.push({
      kind: "pending_corporate_action",
      message: `Routine ${reason} pending: the share multiplier changes from ${currentMultiplier} to ${newMultiplier} at ${activationDateTime} (UTC).`,
    });
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// Risks (exactly the five §5.2 groups, copy substituted server-side)
// ---------------------------------------------------------------------------

/** §5.2 group order; index-aligned with `RISK_GROUP_TEXTS`. */
const RISK_GROUP_ORDER: readonly RiskGroup[] = [
  "not_a_share",
  "issuer_custody",
  "exit_reality",
  "corporate_actions",
  "market_session_region",
];

/**
 * Server-side placeholder substitution (SPEC-UIUX §5.1 per-asset plain
 * language, T2 ruling): copy reaches API clients fully substituted from the
 * receipt's own identity fields — {issuer-name} is the issuer name, {ticker}
 * the underlying symbol, {variant} the raw token symbol. An unknown
 * placeholder fails closed; a literal "{...}" must never appear in receipt
 * JSON.
 */
function substituteCopy(text: string, values: Record<string, string>): string {
  return text.replace(/\{([a-z-]+)\}/g, (whole, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new RangeError(`composeReceipt: copy placeholder ${whole} has no receipt value`);
    }
    return value;
  });
}

function composeRisks(variant: Variant): RiskItem[] {
  const values = {
    "issuer-name": variant.issuer.name,
    ticker: variant.underlying.symbol,
    variant: variant.rawSymbol,
  };
  return RISK_GROUP_ORDER.map((group, index) => {
    const text = RISK_GROUP_TEXTS[index];
    if (text === undefined) {
      throw new RangeError(`composeReceipt: no risk text for group ${group} at index ${index}`);
    }
    return { group, text: substituteCopy(text, values) };
  });
}

// ---------------------------------------------------------------------------
// coingecko.checks
// ---------------------------------------------------------------------------

function recordKey(record: VerificationRecord): string {
  return `${record.provider}|${record.endpoint}|${record.responseHash}|${record.observedAt}`;
}

/**
 * `coingecko.checks` seeding (Task 21 carry): the upstream accumulation plus
 * every route hop's verification record, deduplicated by record identity so
 * the pools-record-per-hop shape pinned to the frozen §9.1 fixture holds
 * regardless of how much the caller already accumulated.
 */
function seedChecks(upstream: VerificationRecord[], hops: RouteHop[]): VerificationRecord[] {
  const checks = [...upstream];
  const seen = new Set(upstream.map(recordKey));
  for (const hop of hops) {
    const key = recordKey(hop.verification);
    if (!seen.has(key)) {
      checks.push(hop.verification);
      seen.add(key);
    }
  }
  return checks;
}

/** Honest route-verification conclusion: trade evidence is claimed only where it exists. */
function coingeckoConclusion(hops: RouteHop[]): string {
  return hops.every((hop) => hop.tradeEvidence !== null)
    ? "Route verified: pool identity, required fields, and 24h variant-side trade evidence all pass."
    : `Route verified: pool identity and required fields pass on ${hops.length} hop(s); 24h variant-side trade evidence confirmed on the variant-side pool(s).`;
}

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------

/**
 * Composes the success receipt from the upstream results. Throws on any
 * upstream state the gates should have caught (missing decimals, missing
 * mint, sell side) — a loud programming error, never a best-effort receipt.
 */
export function composeReceipt(inputs: CompositionInputs): Receipt {
  const { identity, quote, reference, multiplier } = inputs;

  if (quote.side !== "buy") {
    throw new RangeError(`composeReceipt: only the buy flow composes a receipt, got ${quote.side}`);
  }
  const symbol = identity.underlying.symbol;
  const manifest = EVIDENCE.manifests[symbol.toLowerCase()];
  if (!manifest) {
    throw new RangeError(`composeReceipt: no evidence manifest for symbol ${symbol}`);
  }
  const { decimals } = inputs.mintRead;
  if (decimals === null) {
    throw new RangeError(
      `composeReceipt: the mint read left decimals unknown for ${symbol}; units cannot be composed`,
    );
  }
  const mint = identity.xstocks.mint;
  if (mint === null) {
    throw new RangeError(`composeReceipt: the verified identity carries no mint for ${symbol}`);
  }
  const termsUrl = manifest.issuerDocs.xstocksTermsUrl;
  if (!termsUrl) {
    throw new RangeError(`composeReceipt: no issuer terms URL in the evidence manifest for ${symbol}`);
  }
  if (!Number.isFinite(inputs.externalNetworkFeeUsd) || inputs.externalNetworkFeeUsd < 0) {
    throw new RangeError(
      `composeReceipt: externalNetworkFeeUsd must be a finite non-negative number, got ${inputs.externalNetworkFeeUsd}`,
    );
  }

  const asOf = secondPrecisionIso(inputs.now);

  const variant: Variant = {
    underlying: { symbol: identity.underlying.symbol, rwaId: identity.underlying.rwaId },
    issuer: { id: identity.xstocks.issuerId, name: identity.xstocks.issuerName },
    mint,
    rawSymbol: identity.xstocks.rawSymbol,
    decimals,
    // The in-force dual-source-agreed multiplier is the display scaling.
    sharesMultiplier: multiplier.api.currentMultiplier,
    issuerDocsUrl: termsUrl,
  };

  // ADR-008 all-in arithmetic on the quote's cash leg (inputUSDC) and the
  // fresh reference ask; size impact and platform fee stay diagnostics.
  const allIn = computeAllIn({
    outputDisplayToken: quote.outAmountDisplay,
    referenceAsk: reference.latestQuote.ap,
    inputUsdc: quoteInputUsdc(quote.inAmountBase),
    externalNetworkFeeUsd: inputs.externalNetworkFeeUsd,
    lastClose: {
      value: reference.lastClose,
      source: reference.lastCloseSource,
      semantics: reference.lastCloseSemantics,
    },
  });

  const sizeImpactPct: NumericField | null =
    inputs.sizeImpactQuote === null
      ? null
      : {
          value: diagnosticSizeImpact(
            { pricePerDisplayToken: quote.price.value },
            { pricePerDisplayToken: inputs.sizeImpactQuote.price.value },
          ),
          unit: "percent",
          priceBasis: "usd",
          amountBasis: "usd",
          sourceRef: QUOTE_SOURCE_REF,
          asOf: quote.createdAt,
          formulaVersion: DIAGNOSTIC_FORMULA_VERSION,
        };

  const platformFeeUsd = platformFeeUsdOf(quote);
  const platformFee: NumericField | null =
    platformFeeUsd === null
      ? null
      : {
          value: platformFeeUsd,
          unit: "usd",
          priceBasis: "usd",
          amountBasis: "usd",
          sourceRef: `${QUOTE_SOURCE_REF}:platformFee`,
          asOf: quote.createdAt,
          formulaVersion: DIAGNOSTIC_FORMULA_VERSION,
        };

  const premium: Premium = {
    referenceValue: {
      value: allIn.referenceValue,
      unit: "usd",
      priceBasis: "share",
      amountBasis: "usd",
      sourceRef: `alpaca:/v2/stocks/${symbol}/snapshot`,
      asOf: reference.observedAt,
      formulaVersion: ALL_IN_FORMULA_VERSION,
    },
    totalCashOutlay: {
      value: allIn.totalCashOutlay,
      unit: "usd",
      priceBasis: "usd",
      amountBasis: "usd",
      sourceRef: FORMULA_SOURCE_REF,
      asOf,
      formulaVersion: ALL_IN_FORMULA_VERSION,
    },
    allInBuyPremiumPct: {
      value: allIn.allInBuyPremiumPct,
      unit: "percent",
      priceBasis: "usd",
      amountBasis: "usd",
      sourceRef: FORMULA_SOURCE_REF,
      asOf,
      formulaVersion: ALL_IN_FORMULA_VERSION,
    },
    diagnostics: { sizeImpactPct, platformFee },
    lastCloseComparisonPct:
      allIn.lastCloseComparisonPct === null
        ? null
        : {
            value: allIn.lastCloseComparisonPct,
            unit: "percent",
            priceBasis: "usd",
            amountBasis: "usd",
            sourceRef: FORMULA_SOURCE_REF,
            asOf,
            formulaVersion: ALL_IN_FORMULA_VERSION,
          },
  };

  const receipt: Receipt = {
    status: "ok",
    receiptId: `rcpt_${randomUUID()}`,
    contentHash: "",
    variant,
    amountUsd: inputs.amountUsd,
    session: reference.session,
    quote,
    reference,
    premium,
    routeHops: inputs.routeHops,
    coingecko: {
      conclusion: coingeckoConclusion(inputs.routeHops),
      checks: seedChecks(inputs.checks, inputs.routeHops),
    },
    onchain: inputs.onchain.evidence,
    multiplier,
    preflight: inputs.preflight,
    risks: composeRisks(variant),
    warnings: composeWarnings(inputs),
    asOf,
    // The receipt's countdown anchor is the quote's own expiry (provider
    // expiry wins over a derived window; SPEC-FE §4.4 consumes this field).
    expiresAt: quote.expiresAt,
  };
  receipt.contentHash = contentHash(receipt);
  // Fail closed on drift: a composer bug surfaces as a loud schema error,
  // never as an invalid receipt handed to an API client.
  return ReceiptSchema.parse(receipt);
}
