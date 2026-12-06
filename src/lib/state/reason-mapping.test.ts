import { describe, expect, it } from "vitest";

import { BLOCKED_REASONS, type BlockedReason } from "@/lib/contracts/blocked";
import { BadgeProviderSchema } from "@/lib/contracts/entities";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { UI_STRINGS } from "@/lib/copy/deck";
import {
  FE_STATES,
  REASON_STATE,
  validateReasonMapping,
  type FeStateName,
} from "@/lib/state/reason-state";

/**
 * The normative reason→state mapping test (Task 43; SPEC-FE §5 as data,
 * SPEC-BE §4.1): the canonical 20-value block-reason enum maps 1:1 onto
 * its block-row FE states, every reason carries a copy-deck entry, and
 * FE_STATES enumerates exactly the §5 rows. The validator runs live as a
 * CI guard and under mutation probes: deleting a deck entry or a state
 * entry (or renaming/colliding one) must fail. Drift anywhere in the
 * system fails here first.
 */

/** The SPEC-FE §5 block rows, pinned verbatim, in SPEC-BE §4.1 order. */
const PINNED_REASON_STATE: Record<BlockedReason, FeStateName> = {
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
};

/** The §5 rows that carry no block reason (success/warning/loading). */
const PINNED_STATES_WITHOUT_REASONS = [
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

function validateLive(): string[] {
  return validateReasonMapping({
    reasons: BLOCKED_REASONS,
    states: FE_STATES,
    reasonState: REASON_STATE,
    deck: COPY_DECK,
  });
}

describe("REASON_STATE (SPEC-FE §5 table as data)", () => {
  it("maps every canonical reason to exactly its pinned §5 state name", () => {
    expect(Object.keys(REASON_STATE)).toEqual([...BLOCKED_REASONS]);
    expect(REASON_STATE).toEqual(PINNED_REASON_STATE);
  });

  it("maps every block-row state name back to exactly one reason", () => {
    const owner = new Map<FeStateName, BlockedReason>();
    for (const [reason, state] of Object.entries(REASON_STATE)) {
      expect(owner.has(state)).toBe(false);
      owner.set(state, reason as BlockedReason);
    }
    expect(owner.size).toBe(BLOCKED_REASONS.length);
  });
});

describe("FE_STATES (all named §5 states)", () => {
  it("intersects the reason-carrying set exactly; the complement is the §5 rows without reasons", () => {
    const values: readonly string[] = Object.values(REASON_STATE);
    const carried = FE_STATES.filter((state) => values.includes(state));
    expect([...carried].sort()).toEqual([...values].sort());

    expect(FE_STATES.filter((state) => !values.includes(state))).toEqual([
      ...PINNED_STATES_WITHOUT_REASONS,
    ]);
    expect(new Set(FE_STATES).size).toBe(FE_STATES.length);
  });
});

describe("COPY_DECK coverage", () => {
  it("gives every canonical reason a three-part deck entry", () => {
    for (const reason of BLOCKED_REASONS) {
      const entry = COPY_DECK[reason];
      expect(entry.whatFailed.length).toBeGreaterThan(0);
      expect(entry.whyItMatters.length).toBeGreaterThan(0);
      expect(entry.safeNextAction.length).toBeGreaterThan(0);
    }
  });
});

describe("normative validator (CI guard)", () => {
  it("validates the live mapping clean", () => {
    expect(validateLive()).toEqual([]);
  });

  it("fails when a deck entry is deleted (mutation probe)", () => {
    const deck: Record<string, unknown> = { ...COPY_DECK };
    delete deck.ROUTER_MISMATCH;
    const errors = validateReasonMapping({
      reasons: BLOCKED_REASONS,
      states: FE_STATES,
      reasonState: REASON_STATE,
      deck,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("ROUTER_MISMATCH");
  });

  it("fails when a state entry is deleted (mutation probe)", () => {
    const reasonState: Record<string, string> = { ...REASON_STATE };
    delete reasonState.QUOTE_EXPIRED;
    const errors = validateReasonMapping({
      reasons: BLOCKED_REASONS,
      states: FE_STATES,
      reasonState,
      deck: COPY_DECK,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("QUOTE_EXPIRED");
  });

  it("fails when a state is renamed outside FE_STATES (mutation probe)", () => {
    const reasonState: Record<string, string> = { ...REASON_STATE };
    reasonState.SPOOFED_MINT = "mint-mismatch";
    const errors = validateReasonMapping({
      reasons: BLOCKED_REASONS,
      states: FE_STATES,
      reasonState,
      deck: COPY_DECK,
    });
    expect(errors.join("\n")).toContain("mint-mismatch");
  });

  it("fails when two reasons share one state (mutation probe)", () => {
    const reasonState: Record<string, string> = { ...REASON_STATE };
    reasonState.BLOCKHASH_EXPIRED = REASON_STATE.QUOTE_EXPIRED;
    const errors = validateReasonMapping({
      reasons: BLOCKED_REASONS,
      states: FE_STATES,
      reasonState,
      deck: COPY_DECK,
    });
    expect(errors.join("\n")).toContain("quote-expired");
    expect(errors.join("\n")).toContain("BLOCKHASH_EXPIRED");
  });

  it("fails when the deck carries an entry outside the enum (mutation probe)", () => {
    const deck: Record<string, unknown> = {
      ...COPY_DECK,
      NOT_A_REASON: { whatFailed: "x", whyItMatters: "y", safeNextAction: "z" },
    };
    const errors = validateReasonMapping({
      reasons: BLOCKED_REASONS,
      states: FE_STATES,
      reasonState: REASON_STATE,
      deck,
    });
    expect(errors.join("\n")).toContain("NOT_A_REASON");
  });

  it("fails when the reason enum itself drifts (mutation probe)", () => {
    const errors = validateReasonMapping({
      reasons: [...BLOCKED_REASONS, "NEW_REASON"],
      states: FE_STATES,
      reasonState: REASON_STATE,
      deck: COPY_DECK,
    });
    expect(errors.join("\n")).toContain("NEW_REASON");
  });
});

describe("deck coverage of former component literals (T30 CV-2 carry)", () => {
  it("carries the chart source link label", () => {
    expect(UI_STRINGS.sourceLink.length).toBeGreaterThan(0);
  });

  it("covers every badge provider in the provider display-name map", () => {
    for (const provider of BadgeProviderSchema.options) {
      expect(UI_STRINGS.providerNames[provider].length).toBeGreaterThan(0);
    }
  });
});
