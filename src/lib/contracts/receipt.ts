import { z } from "zod";

import { NumericFieldSchema } from "./numeric";
import { SessionSchema } from "./session";
import {
  ExecutableQuoteSchema,
  MultiplierEvidenceSchema,
  OnchainPauseEvidenceSchema,
  PreflightRecordSchema,
  ReferenceSnapshotSchema,
  RouteHopSchema,
  VerificationRecordSchema,
} from "./entities";

/** The five novice-relevant risk groups (SPEC-UIUX §5.2). */
export const RiskGroupSchema = z.enum([
  "not_a_share",
  "issuer_custody",
  "exit_reality",
  "corporate_actions",
  "market_session_region",
]);

export type RiskGroup = z.infer<typeof RiskGroupSchema>;

export const RiskItemSchema = z.object({
  group: RiskGroupSchema,
  text: z.string().min(1),
});

export type RiskItem = z.infer<typeof RiskItemSchema>;

/** Warning kinds (SPEC-UIUX §8 warnings policy). */
export const WarningKindSchema = z.enum([
  "session",
  "iex_only_reference",
  "stale_reference",
  "issuer_halt",
  "enforced_hook_or_delegate",
  "pending_corporate_action",
]);

export type WarningKind = z.infer<typeof WarningKindSchema>;

export const WarningSchema = z.object({
  kind: WarningKindSchema,
  message: z.string().min(1),
});

export type Warning = z.infer<typeof WarningSchema>;

/** Verified token variant identity (SPEC-BE §6.1 `variant`). */
export const VariantSchema = z.object({
  underlying: z.object({
    symbol: z.string().min(1),
    rwaId: z.string().min(1),
  }),
  issuer: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
  }),
  mint: z.string().min(1),
  rawSymbol: z.string().min(1),
  decimals: z.number().int().nonnegative(),
  sharesMultiplier: z.string().min(1),
  issuerDocsUrl: z.url(),
});

export type Variant = z.infer<typeof VariantSchema>;

/**
 * All-in premium with non-additive diagnostics (SPEC-BE §5.3/§6.1):
 * size impact and platform fee are already embedded in the route price and
 * are never summed into the total again.
 */
export const PremiumSchema = z.object({
  referenceValue: NumericFieldSchema,
  totalCashOutlay: NumericFieldSchema,
  allInBuyPremiumPct: NumericFieldSchema,
  diagnostics: z.object({
    sizeImpactPct: NumericFieldSchema.nullable(),
    platformFee: NumericFieldSchema.nullable(),
  }),
  lastCloseComparisonPct: NumericFieldSchema.nullable(),
});

export type Premium = z.infer<typeof PremiumSchema>;

export const CoinGeckoConclusionSchema = z.object({
  conclusion: z.string().min(1),
  checks: z.array(VerificationRecordSchema),
});

export type CoinGeckoConclusion = z.infer<typeof CoinGeckoConclusionSchema>;

/** Success receipt (SPEC-BE §6.1). Domain failures use `BlockedReceipt`. */
export const ReceiptSchema = z.object({
  status: z.literal("ok"),
  receiptId: z.string().min(1),
  contentHash: z.string().min(1),
  variant: VariantSchema,
  amountUsd: z.number().positive(),
  session: SessionSchema,
  quote: ExecutableQuoteSchema,
  reference: ReferenceSnapshotSchema,
  premium: PremiumSchema,
  routeHops: z.array(RouteHopSchema).min(1),
  coingecko: CoinGeckoConclusionSchema,
  onchain: OnchainPauseEvidenceSchema,
  multiplier: MultiplierEvidenceSchema,
  preflight: PreflightRecordSchema.nullable(),
  risks: z.array(RiskItemSchema).max(5),
  warnings: z.array(WarningSchema),
  asOf: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

export type Receipt = z.infer<typeof ReceiptSchema>;
