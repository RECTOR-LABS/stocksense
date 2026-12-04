import { z } from "zod";

/**
 * Canonical blocked-reason enum (SPEC-BE §4.1) — the only authoritative list.
 * Tuple order is normative and mirrors the SPEC-BE §4.1 table row order;
 * no value may be added, removed, or renamed anywhere in the system.
 */
export const BLOCKED_REASONS = Object.freeze([
  "CG_ROUTE_POOL_MISMATCH",
  "CG_POOL_FIELD_MISSING",
  "CG_POOL_FIELD_INVALID",
  "CG_INSUFFICIENT_LIQUIDITY",
  "CG_STALE_TRADE",
  "CG_IDENTITY_CONFLICT",
  "CG_PROVIDER_UNAVAILABLE",
  "ONCHAIN_PAUSED",
  "TRANSFER_HOOK_FAILED",
  "FUNDED_TAKER_INSUFFICIENT",
  "SESSION_UNKNOWN",
  "QUOTE_EXPIRED",
  "BLOCKHASH_EXPIRED",
  "SPOOFED_MINT",
  "STALE_REFERENCE",
  "ROUTER_MISMATCH",
  "SIMULATION_FAILED",
  "MULTIPLIER_CONFLICT",
  "UNSUPPORTED_ASSET",
  "REGION_DISABLED",
] as const);

export type BlockedReason = (typeof BLOCKED_REASONS)[number];

export const BlockedReasonSchema = z.enum(BLOCKED_REASONS);

/** Domain failure returned as HTTP 200 with a `BlockedReceipt` (SPEC-BE §6). */
export const BlockedReceiptSchema = z.object({
  status: z.literal("blocked"),
  reason: BlockedReasonSchema,
  explanation: z.string().min(1),
  safeNextAction: z.string().min(1),
  detail: z.record(z.string(), z.unknown()).default({}),
  asOf: z.iso.datetime(),
});

export type BlockedReceipt = z.infer<typeof BlockedReceiptSchema>;

/**
 * Internal pre-HTTP shape every domain stage returns on failure.
 * Transport status never appears here; the API layer maps it to
 * HTTP 200 + `BlockedReceipt` (SPEC-BE §6).
 */
export type StageBlocked = {
  reason: BlockedReason;
  explanation: string;
  detail: Record<string, unknown>;
};
