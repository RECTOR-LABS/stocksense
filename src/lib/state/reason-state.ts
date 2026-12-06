import type { BlockedReason } from "../contracts/blocked";

/**
 * FE state names (SPEC-FE §5): every difficult-state row of the design
 * spec's §7 as a named, asset-parameterized FE state — the block rows
 * carrying the canonical SPEC-BE §4.1 reasons 1:1, the success/warning
 * and loading rows enumerated without reasons. The order mirrors the §5
 * table: reason-carrying rows in SPEC-BE §4.1 order first, then the
 * rows without reasons.
 */
export const FE_STATES = [
  // Reason-carrying rows (SPEC-BE §4.1 order).
  "cg-route-mismatch",
  "cg-field-missing",
  "cg-field-invalid",
  "insufficient-liquidity",
  "cg-stale-trade",
  "cg-identity-conflict",
  "cg-provider-unavailable",
  "onchain-paused",
  "hook-failed",
  "taker-unfunded",
  "session-unknown",
  "quote-expired",
  "blockhash-expired",
  "spoofed-mint",
  "stale-reference",
  "router-mismatch",
  "simulation-error",
  "multiplier-conflict",
  "unsupported-asset",
  "region-disabled",
  // Success/warning/loading rows (no reason).
  "nvda-compare-ok",
  "nvdaon-quote-unavailable",
  "session-regular",
  "session-extended",
  "session-closed",
  "issuer-halt-warning",
  "transport-error",
  "loading-receipt",
  "loading-preview",
] as const;

export type FeStateName = (typeof FE_STATES)[number];

/**
 * REASON_STATE: the SPEC-FE §5 table as data — each canonical
 * `BlockedReason` mapped onto exactly one block-row FE state. Normative
 * and closed: no entry may be added, removed, or renamed anywhere in the
 * system; `validateReasonMapping` (run by reason-mapping.test.ts in CI)
 * fails on drift, including copy-deck drift for any reason.
 */
export const REASON_STATE = {
  CG_ROUTE_POOL_MISMATCH: "cg-route-mismatch",
  CG_POOL_FIELD_MISSING: "cg-field-missing",
  CG_POOL_FIELD_INVALID: "cg-field-invalid",
  CG_INSUFFICIENT_LIQUIDITY: "insufficient-liquidity",
  CG_STALE_TRADE: "cg-stale-trade",
  CG_IDENTITY_CONFLICT: "cg-identity-conflict",
  CG_PROVIDER_UNAVAILABLE: "cg-provider-unavailable",
  ONCHAIN_PAUSED: "onchain-paused",
  TRANSFER_HOOK_FAILED: "hook-failed",
  FUNDED_TAKER_INSUFFICIENT: "taker-unfunded",
  SESSION_UNKNOWN: "session-unknown",
  QUOTE_EXPIRED: "quote-expired",
  BLOCKHASH_EXPIRED: "blockhash-expired",
  SPOOFED_MINT: "spoofed-mint",
  STALE_REFERENCE: "stale-reference",
  ROUTER_MISMATCH: "router-mismatch",
  SIMULATION_FAILED: "simulation-error",
  MULTIPLIER_CONFLICT: "multiplier-conflict",
  UNSUPPORTED_ASSET: "unsupported-asset",
  REGION_DISABLED: "region-disabled",
} as const satisfies Record<BlockedReason, FeStateName>;

export interface ReasonMappingInput {
  /** The canonical reason enum (SPEC-BE §4.1). */
  reasons: readonly string[];
  /** The enumerated FE states (SPEC-FE §5). */
  states: readonly string[];
  /** The reason → state map under test. */
  reasonState: Readonly<Record<string, string>>;
  /** The copy deck, keyed by reason. */
  deck: Readonly<Record<string, unknown>>;
}

/**
 * The drift validator behind the normative mapping test: every reason
 * has a state and a deck entry, every mapped state is a known FE state
 * and carries exactly one reason, and neither map knows keys outside the
 * enum. Returns one human-readable drift per violation; empty means the
 * mapping and deck agree with the enum.
 */
export function validateReasonMapping(input: ReasonMappingInput): string[] {
  const errors: string[] = [];
  const { reasons, states, reasonState, deck } = input;
  const stateSet = new Set(states);
  const reasonSet = new Set(reasons);

  for (const reason of reasons) {
    if (!(reason in reasonState)) {
      errors.push(`no REASON_STATE entry for ${reason}`);
    }
    if (!(reason in deck)) {
      errors.push(`no COPY_DECK entry for ${reason}`);
    }
  }
  const owner = new Map<string, string>();
  for (const [reason, state] of Object.entries(reasonState)) {
    if (!reasonSet.has(reason)) {
      errors.push(`REASON_STATE has unknown reason ${reason}`);
    }
    if (!stateSet.has(state)) {
      errors.push(`REASON_STATE value ${state} (for ${reason}) is not a FE state`);
    }
    const carried = owner.get(state);
    if (carried !== undefined) {
      errors.push(`state ${state} carries both ${carried} and ${reason}`);
    } else {
      owner.set(state, reason);
    }
  }
  for (const key of Object.keys(deck)) {
    if (!reasonSet.has(key)) {
      errors.push(`COPY_DECK has unknown reason ${key}`);
    }
  }
  return errors;
}
