import { z } from "zod";

import { BasisSchema, NumericFieldSchema } from "./numeric";
import { SessionSchema } from "./session";

/** Provider union for provenance records (SPEC-BE §5.6). */
export const ProviderNameSchema = z.enum([
  "coingecko",
  "geckoterminal",
  "alpaca",
  "xstocks",
  "jupiter",
  "solana_rpc",
  "ondo_docs",
]);

export type ProviderName = z.infer<typeof ProviderNameSchema>;

/**
 * Badge union (SPEC-UIUX §7): `solana_rpc:` provenance maps to `solana`
 * and `ondo_docs:` to `ondo` at render time.
 */
export const BadgeProviderSchema = z.enum([
  "coingecko",
  "geckoterminal",
  "alpaca",
  "xstocks",
  "jupiter",
  "ondo",
  "solana",
]);

export type BadgeProvider = z.infer<typeof BadgeProviderSchema>;

export const VerificationStateSchema = z.enum(["verified", "degraded", "unknown", "blocked"]);

export type VerificationState = z.infer<typeof VerificationStateSchema>;

/**
 * Provenance record (SPEC-BE §5.6): provider/endpoint family, hashes,
 * formula version, identifiers, bases, router-set hash, timestamps, state.
 * There is no numeric confidence score.
 */
export const VerificationRecordSchema = z.object({
  provider: ProviderNameSchema,
  endpoint: z.string().min(1),
  state: VerificationStateSchema,
  identifiers: z.record(z.string(), z.string()),
  requestId: z.string().optional(),
  requestHash: z.string().optional(),
  responseHash: z.string().min(1),
  formulaVersion: z.string().min(1),
  priceBasis: BasisSchema.optional(),
  routerSetHash: z.string().optional(),
  observedAt: z.iso.datetime(),
  fetchedAt: z.iso.datetime(),
});

export type VerificationRecord = z.infer<typeof VerificationRecordSchema>;

/** Raw Jupiter route-plan step (SPEC-BE §3.4 route payload, §4 step 1). */
export const RoutePlanStepSchema = z.object({
  swapInfo: z.object({
    ammKey: z.string().min(1),
    label: z.string().min(1),
    inputMint: z.string().min(1),
    outputMint: z.string().min(1),
    inAmount: z.string().min(1),
    outAmount: z.string().min(1),
  }),
  percent: z.number().nonnegative(),
  bps: z.number().int().nonnegative(),
  usdValue: z.number().nonnegative(),
});

export type RoutePlanStep = z.infer<typeof RoutePlanStepSchema>;

/** Resolved pool identity via `pools/{ammKey}` (SPEC-BE §4 step 2). */
export const PoolIdentitySchema = z.object({
  ammKey: z.string().min(1),
  baseTokenMint: z.string().min(1),
  quoteTokenMint: z.string().min(1),
  baseTokenSymbol: z.string().min(1),
  quoteTokenSymbol: z.string().min(1),
  dex: z.string().min(1),
  poolCreatedAt: z.iso.datetime(),
});

export type PoolIdentity = z.infer<typeof PoolIdentitySchema>;

/**
 * Required pool fields (SPEC-BE §4 step 4): present and non-negative —
 * never coerced to zero; negative or malformed values fail the gate.
 */
export const PoolRequiredFieldsSchema = z.object({
  reserveInUsd: z.number().nonnegative(),
  volumeUsdH24: z.number().nonnegative(),
  baseTokenPriceUsd: z.number().nonnegative(),
  quoteTokenPriceUsd: z.number().nonnegative(),
  baseTokenBalance: z.number().nonnegative(),
  quoteTokenBalance: z.number().nonnegative(),
  baseTokenLiquidityUsd: z.number().nonnegative(),
  quoteTokenLiquidityUsd: z.number().nonnegative(),
  poolCreatedAt: z.iso.datetime(),
});

export type PoolRequiredFields = z.infer<typeof PoolRequiredFieldsSchema>;

/**
 * Trade evidence on a variant-side hop (SPEC-BE §4 step 5): the newest
 * non-anomalous trade's block timestamp plus the count of excluded
 * anomalous/future-dated trades.
 */
export const HopTradeEvidenceSchema = z.object({
  variantSide: z.boolean(),
  blockTimestamp: z.iso.datetime(),
  anomalousExcluded: z.number().int().nonnegative(),
});

export type HopTradeEvidence = z.infer<typeof HopTradeEvidenceSchema>;

/** Enriched, verified route hop (SPEC-BE §5.1, receipt `routeHops`). */
export const RouteHopSchema = z.object({
  ammKey: z.string().min(1),
  inputMint: z.string().min(1),
  outputMint: z.string().min(1),
  inAmount: z.string().min(1),
  outAmount: z.string().min(1),
  label: z.string().min(1),
  percent: z.number().nonnegative(),
  bps: z.number().int().nonnegative(),
  usdValue: z.number().nonnegative(),
  pool: PoolIdentitySchema,
  requiredFields: PoolRequiredFieldsSchema,
  tradeEvidence: HopTradeEvidenceSchema.nullable(),
  verification: VerificationRecordSchema,
});

export type RouteHop = z.infer<typeof RouteHopSchema>;

/** Alpaca latest reference quote (`bp`/`ap`/`bs`/`as`/`t`). */
export const LatestQuoteSchema = z.object({
  bp: z.number().nonnegative(),
  ap: z.number().nonnegative(),
  bs: z.number().nonnegative(),
  as: z.number().nonnegative(),
  t: z.iso.datetime(),
});

export type LatestQuote = z.infer<typeof LatestQuoteSchema>;

/** Underlying reference snapshot (SPEC-BE §5.1; IEX-only feed). */
export const ReferenceSnapshotSchema = z.object({
  latestQuote: LatestQuoteSchema,
  mid: z.number().nonnegative(),
  lastClose: z.number().nonnegative(),
  lastCloseSource: z.enum(["dailyBar.c", "prevDailyBar.c"]),
  lastCloseSemantics: z.string().min(1),
  lastCloseBarDate: z.iso.date(),
  feed: z.literal("iex"),
  session: SessionSchema,
  fetchedAt: z.iso.datetime(),
  observedAt: z.iso.datetime(),
});

export type ReferenceSnapshot = z.infer<typeof ReferenceSnapshotSchema>;

/** Tokenized-market snapshot (SPEC-BE §5.1): price, last trade, pool, flags. */
export const TokenMarketSnapshotSchema = z.object({
  priceUsd: z.number().nonnegative(),
  lastTrade: z.object({
    priceUsd: z.number().nonnegative(),
    blockTimestamp: z.iso.datetime(),
  }),
  pool: PoolIdentitySchema,
  depthUsd: z.number().nonnegative(),
  reserveUsd: z.number().nonnegative(),
  volumeUsdH24: z.number().nonnegative(),
  isAnomalous: z.boolean(),
  isStale: z.boolean(),
  coingeckoReason: z.string().min(1),
  observedAt: z.iso.datetime(),
  fetchedAt: z.iso.datetime(),
});

export type TokenMarketSnapshot = z.infer<typeof TokenMarketSnapshotSchema>;

/** xStocks multiplier change reason (SS-20 enum only). */
export const MultiplierReasonSchema = z.enum([
  "FeeAccrual",
  "Dividend",
  "Split",
  "ReverseSplit",
  "Administrative",
]);

export type MultiplierReason = z.infer<typeof MultiplierReasonSchema>;

/**
 * Multiplier evidence (SPEC-BE §5.1/§5.8): dual-source values, activation,
 * history continuity, 15-minute pause window, conflict diagnostic, sources,
 * hashes. Onchain `pausableConfig`-adjacent Scaled UI value included.
 */
export const MultiplierEvidenceSchema = z.object({
  api: z.object({
    currentMultiplier: z.string().min(1),
    newMultiplier: z.string().nullable(),
    activationDateTime: z.iso.datetime().nullable(),
    reason: MultiplierReasonSchema.nullable(),
    observedAt: z.iso.datetime(),
  }),
  onchain: z.object({
    multiplier: z.string().min(1),
    newMultiplier: z.string().nullable(),
    newMultiplierEffectiveAt: z.iso.datetime().nullable(),
    /** RPC slot of the mint read; null when the caller did not capture it (Task 16's MintExtensionState carries no slot). */
    observedSlot: z.number().int().nonnegative().nullable(),
    observedAt: z.iso.datetime(),
  }),
  history: z.object({
    previousMultiplier: z.string().nullable(),
    continuous: z.boolean(),
  }),
  pauseWindow: z.object({
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
  }),
  conflict: z.object({
    hasConflict: z.boolean(),
    diagnostic: z.string(),
  }),
  sources: z.array(VerificationRecordSchema).min(1),
  hashes: z.record(z.string(), z.string()),
});

export type MultiplierEvidence = z.infer<typeof MultiplierEvidenceSchema>;

/**
 * Onchain pause evidence (SPEC-BE §5.1/§5.8): `pausableConfig.paused` and
 * enforced hook state are authoritative; issuer halt trio is display context.
 */
export const OnchainPauseEvidenceSchema = z.object({
  paused: z.boolean(),
  transferHookProgramId: z.string().nullable(),
  transferHookState: z.enum(["enforced", "not_enforced", "unknown"]),
  mintAuthority: z.string().nullable(),
  freezeAuthority: z.string().nullable(),
  pausedObservedSlot: z.number().int().nonnegative(),
  pausedObservedAt: z.iso.datetime(),
  hookObservedAt: z.iso.datetime(),
  issuer: z.object({
    isMarketTradingHalted: z.boolean().nullable(),
    isAtomicTradingHalted: z.boolean().nullable(),
    allowedOperations: z.array(z.string()),
  }),
});

export type OnchainPauseEvidence = z.infer<typeof OnchainPauseEvidenceSchema>;

/**
 * Funded-taker preflight record (SPEC-BE §5.7): public-address redaction via
 * salted hash, raw display address for the UI, required/actual balances,
 * slot, freshness window, assumptions, shortfall when insufficient.
 */
export const PreflightRecordSchema = z.object({
  sufficient: z.boolean(),
  shortfall: z
    .object({
      usdcBase: z.string().min(1),
      solLamports: z.string().min(1),
    })
    .optional(),
  taker: z.string().min(1),
  displayTaker: z.string().min(1),
  requiredUsdcBase: z.string().min(1),
  actualUsdcBase: z.string().min(1),
  requiredSolLamports: z.string().min(1),
  actualSolLamports: z.string().min(1),
  ataExists: z.boolean(),
  slot: z.number().int().nonnegative(),
  checkedAt: z.iso.datetime(),
  freshUntil: z.iso.datetime(),
  assumptions: z.array(z.string()),
});

export type PreflightRecord = z.infer<typeof PreflightRecordSchema>;

/** Decoded instruction summary (SPEC-BE §5.1 PreviewDiagnostic input). */
export const DecodedInstructionSchema = z.object({
  program: z.string().min(1),
  name: z.string().min(1),
  mints: z.array(z.string()),
  rawAmounts: z.array(z.string()),
});

export type DecodedInstruction = z.infer<typeof DecodedInstructionSchema>;

/** Issuer-terms-shaped documentation references (SPEC-BE §5.1 IssuerTerms). */
export const IssuerTermsDocsSchema = z.object({
  redemptionRouteUrl: z.url(),
  kycWhitelistUrl: z.url(),
  dividendTreatmentUrl: z.url(),
  corporateActionsUrl: z.url(),
  marketHoursUrl: z.url(),
  transferRestrictionsUrl: z.url(),
  eligibilityDocsUrl: z.url(),
  termsVersion: z.string().min(1),
  termsObservedAt: z.iso.datetime(),
});

export type IssuerTermsDocs = z.infer<typeof IssuerTermsDocsSchema>;

/**
 * Executable quote (SPEC-BE §5.1 + §3.4 + §3.5): side, mints, raw amounts,
 * displayed output, router set + hash, price envelope, route plan, slippage,
 * fees, redacted funded taker, creation/expiry, asserted `mode="manual"`, and
 * the blockhash-validity context `lastValidBlockHeight`. `lastValidBlockHeight`
 * is nullable for quote-only quotes (ruling 2026-12-06): the recorded live
 * no-taker `/order` capture never carries it, never-invent forbids fabricating
 * it, and BLOCKHASH_EXPIRED stays reserved for transaction-bearing contexts —
 * taker/preview quotes require it positive. Never carries a transaction or key
 * material (SPEC-BE §2.2).
 */
export const ExecutableQuoteSchema = z.object({
  side: z.enum(["buy", "sell"]),
  inputMint: z.string().min(1),
  outputMint: z.string().min(1),
  inAmountBase: z.string().min(1),
  outAmountBase: z.string().min(1),
  outAmountDisplay: z.string().min(1),
  price: NumericFieldSchema,
  routers: z.array(z.string().min(1)).min(1),
  routerSetHash: z.string().min(1),
  routePlan: z.array(RoutePlanStepSchema).min(1),
  slippageBps: z.number().int().nonnegative(),
  feeBps: z.number().int().nullable(),
  platformFee: z.unknown().nullable(),
  takerHash: z.string().nullable(),
  requestId: z.string().min(1),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  mode: z.literal("manual"),
  lastValidBlockHeight: z.number().int().positive().nullable(),
});

export type ExecutableQuote = z.infer<typeof ExecutableQuoteSchema>;
