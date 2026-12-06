import { expect, it, describe } from "vitest";

import { BlockedReceiptSchema, BLOCKED_REASONS, type StageBlocked } from "./blocked";
import { NumericFieldSchema } from "./numeric";
import { SessionSchema } from "./session";
import { ExecutableQuoteSchema, PreflightRecordSchema } from "./entities";
import { ReceiptSchema } from "./receipt";
import { FIXTURE_OK_NVDA, NVDAX_MINT, SESSION_OK_NVDA, USDC_MINT } from "./fixtures";
import { PreviewResponseSchema, type PreviewSuccess } from "./preview";
import { COPY_DECK, RISK_GROUP_TEXTS } from "../copy/blocked-copy";

const CANONICAL_REASON_ORDER = [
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
] as const;

const UNSIGNED_TX_BASE64 = Buffer.from("unsigned-preview-tx").toString("base64");

const PREVIEW_OK: PreviewSuccess = {
  unsignedTx: UNSIGNED_TX_BASE64,
  decodedInstructions: [
    {
      program: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
      name: "swap",
      mints: [USDC_MINT, NVDAX_MINT],
      rawAmounts: ["101200000", "547198"],
    },
  ],
  simulation: {
    ok: true,
    logs: [
      "Program whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc invoke [1]",
      "Program log: swap success",
      "Program whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc success",
    ],
    diagnosticId: "sim_01JDY0000000000000000000000",
  },
  lastValidBlockHeight: 315000456,
  expiresAt: "2026-12-02T15:30:20Z",
  routeHops: FIXTURE_OK_NVDA.routeHops,
  slippageBps: 50,
  feeBps: 10,
  platformFee: null,
};

describe("BLOCKED_REASONS", () => {
  it("holds exactly the 20 canonical reasons in SPEC-BE §4.1 order", () => {
    expect(BLOCKED_REASONS.length).toBe(20);
    expect([...BLOCKED_REASONS]).toEqual([...CANONICAL_REASON_ORDER]);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(BLOCKED_REASONS)).toBe(true);
  });
});

describe("BlockedReceiptSchema", () => {
  const blockedBase = {
    explanation: "The market calendar is unavailable.",
    safeNextAction: "Try again when the calendar is back.",
    asOf: "2026-12-02T15:30:12Z",
  };

  it("accepts a canonical blocked receipt and defaults detail to {}", () => {
    const parsed = BlockedReceiptSchema.parse({
      status: "blocked",
      reason: "SESSION_UNKNOWN",
      ...blockedBase,
    });
    expect(parsed.detail).toEqual({});
  });

  it("rejects an unknown reason", () => {
    expect(
      BlockedReceiptSchema.safeParse({
        status: "blocked",
        reason: "MADE_UP_REASON",
        ...blockedBase,
      }).success,
    ).toBe(false);
  });

  it("rejects a 5xx-style transport status", () => {
    expect(
      BlockedReceiptSchema.safeParse({
        status: "error",
        reason: "CG_STALE_TRADE",
        ...blockedBase,
      }).success,
    ).toBe(false);
  });
});

describe("NumericFieldSchema", () => {
  const numericBase = {
    value: 1.6,
    unit: "percent",
    amountBasis: "usd",
    sourceRef: "receipt:totalCashOutlay/referenceValue",
    asOf: "2026-12-02T15:30:12Z",
    formulaVersion: "all-in-premium@1",
  };

  it("accepts the canonical bases", () => {
    expect(NumericFieldSchema.safeParse({ ...numericBase, priceBasis: "usd" }).success).toBe(true);
  });

  it("rejects a guessed basis", () => {
    expect(NumericFieldSchema.safeParse({ ...numericBase, priceBasis: "guess" }).success).toBe(
      false,
    );
  });
});

describe("SessionSchema", () => {
  it("accepts the four canonical states", () => {
    expect(SessionSchema.safeParse(SESSION_OK_NVDA).success).toBe(true);
  });

  it("rejects a non-canonical state", () => {
    expect(SessionSchema.safeParse({ ...SESSION_OK_NVDA, state: "OPEN" }).success).toBe(false);
  });
});

describe("ReceiptSchema", () => {
  it("parses the OK NVDA fixture with nested entity schemas", () => {
    const parsed = ReceiptSchema.parse(FIXTURE_OK_NVDA);
    expect(parsed.status).toBe("ok");
    expect(parsed.reference.mid).toBeGreaterThan(0);
    expect(parsed.reference.lastCloseSource).toBe("dailyBar.c");
    expect(parsed.routeHops.length).toBeGreaterThan(0);
    expect(parsed.routeHops[0]?.verification.state).toBe("verified");
    expect(parsed.routeHops[0]?.pool.dex).toBe("meteora-dlmm");
    expect(parsed.onchain.paused).toBe(false);
    expect(parsed.multiplier.api.currentMultiplier).toBe("1.001701196801074");
    expect(parsed.multiplier.onchain.observedSlot).toBeGreaterThan(0);
  });

  it("keeps risks to at most five", () => {
    expect(FIXTURE_OK_NVDA.risks.length).toBeLessThanOrEqual(5);
    const sixRisks = Array.from({ length: 6 }, (_, i) => ({
      group: "not_a_share",
      text: `risk ${i}`,
    }));
    expect(ReceiptSchema.safeParse({ ...FIXTURE_OK_NVDA, risks: sixRisks }).success).toBe(false);
  });
});

describe("ExecutableQuoteSchema", () => {
  it("accepts null lastValidBlockHeight for quote-only quotes; rejects absent and invalid", () => {
    expect(ExecutableQuoteSchema.safeParse(FIXTURE_OK_NVDA.quote).success).toBe(true);
    expect(
      ExecutableQuoteSchema.safeParse({ ...FIXTURE_OK_NVDA.quote, lastValidBlockHeight: null })
        .success,
    ).toBe(true);

    const quoteWithoutBlockHeight: Record<string, unknown> = {
      ...FIXTURE_OK_NVDA.quote,
    };
    delete quoteWithoutBlockHeight.lastValidBlockHeight;
    expect(ExecutableQuoteSchema.safeParse(quoteWithoutBlockHeight).success).toBe(false);
    expect(
      ExecutableQuoteSchema.safeParse({ ...FIXTURE_OK_NVDA.quote, lastValidBlockHeight: 0 }).success,
    ).toBe(false);
  });
});

describe("PreviewResponseSchema", () => {
  it("accepts the success shape with the additive fields", () => {
    const parsed = PreviewResponseSchema.parse(PREVIEW_OK);
    if ("status" in parsed) {
      throw new Error("expected the success shape, got a BlockedReceipt");
    }
    expect(parsed.unsignedTx).toBe(UNSIGNED_TX_BASE64);
    expect(parsed.routeHops.length).toBe(1);
    expect(parsed.slippageBps).toBe(50);
  });

  it("rejects a non-base64 unsignedTx", () => {
    expect(
      PreviewResponseSchema.safeParse({ ...PREVIEW_OK, unsignedTx: "!!!not-base64!!!" }).success,
    ).toBe(false);
  });

  it("requires the additive routeHops and slippageBps fields", () => {
    const withoutAdditive: Record<string, unknown> = { ...PREVIEW_OK };
    delete withoutAdditive.routeHops;
    delete withoutAdditive.slippageBps;
    expect(PreviewResponseSchema.safeParse(withoutAdditive).success).toBe(false);
  });

  it("accepts a blocked preview receipt", () => {
    const parsed = PreviewResponseSchema.parse({
      status: "blocked",
      reason: "SIMULATION_FAILED",
      explanation: "The simulated transaction did not run cleanly.",
      safeNextAction: "Start over, or review the issuer terms.",
      detail: { diagnosticId: "sim_01JDY0000000000000000000000" },
      asOf: "2026-12-02T15:30:12Z",
    });
    expect("status" in parsed && parsed.status === "blocked").toBe(true);
  });
});

describe("PreflightRecordSchema", () => {
  const base = {
    taker: "a3f…redacted-hash",
    displayTaker: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
    requiredUsdcBase: "10100000000",
    actualUsdcBase: "25000000000",
    requiredSolLamports: "15000",
    actualSolLamports: "500000000",
    ataExists: true,
    slot: 300000000,
    checkedAt: "2026-12-04T12:00:00.000Z",
    freshUntil: "2026-12-04T12:00:30.000Z",
    assumptions: ["external fee priced at 0.40 USD"],
  };

  it("parses a populated sufficient record", () => {
    const parsed = PreflightRecordSchema.parse({ ...base, sufficient: true });
    expect(parsed.taker).not.toBe(parsed.displayTaker);
    expect(parsed.sufficient).toBe(true);
    expect(parsed.shortfall).toBeUndefined();
  });

  it("parses an insufficient record with a shortfall", () => {
    const parsed = PreflightRecordSchema.parse({
      ...base,
      sufficient: false,
      shortfall: { usdcBase: "100", solLamports: "0" },
    });
    expect(parsed.shortfall).toEqual({ usdcBase: "100", solLamports: "0" });
  });

  it("rejects an empty taker and a negative slot", () => {
    expect(() => PreflightRecordSchema.parse({ ...base, sufficient: true, taker: "" })).toThrow();
    expect(() => PreflightRecordSchema.parse({ ...base, sufficient: true, slot: -1 })).toThrow();
  });
});

describe("StageBlocked", () => {
  it("carries reason, explanation, and detail without HTTP status fields", () => {
    const stage: StageBlocked = {
      reason: "SESSION_UNKNOWN",
      explanation: "The market calendar is unavailable.",
      detail: { provider: "alpaca" },
    };
    expect(stage.reason).toBe("SESSION_UNKNOWN");
    expect(Object.keys(stage).sort()).toEqual(["detail", "explanation", "reason"]);
  });
});

describe("COPY_DECK", () => {
  it("has exactly the 20 canonical keys", () => {
    const keys = Object.keys(COPY_DECK);
    expect(keys.length).toBe(20);
    expect([...keys].sort()).toEqual([...BLOCKED_REASONS].sort());
  });

  it("gives every reason three non-empty parts", () => {
    for (const reason of BLOCKED_REASONS) {
      const entry = COPY_DECK[reason];
      expect(entry.whatFailed.trim().length, reason).toBeGreaterThan(0);
      expect(entry.whyItMatters.trim().length, reason).toBeGreaterThan(0);
      expect(entry.safeNextAction.trim().length, reason).toBeGreaterThan(0);
    }
  });
});

describe("banned-words scan", () => {
  const BANNED_PATTERN = /\b(buy now|safe( buy)?|best|recommended|guaranteed|scored?|cheap)\b/i;
  const CLAIM_PATTERN = /\b(you are|you're)\s+(approved|eligible)\b/i;

  const strings = [
    ...Object.values(COPY_DECK).flatMap((entry) => [
      entry.whatFailed,
      entry.whyItMatters,
      entry.safeNextAction,
    ]),
    ...RISK_GROUP_TEXTS,
  ];

  it("scans every COPY_DECK and RISK_GROUP_TEXTS string", () => {
    expect(strings.length).toBeGreaterThan(60);
    for (const text of strings) {
      expect(typeof text).toBe("string");
    }
  });

  it("contains no banned sales words", () => {
    for (const text of strings) {
      expect(BANNED_PATTERN.test(text), `banned word in: ${text}`).toBe(false);
    }
  });

  it("contains no approved/eligible user claims", () => {
    for (const text of strings) {
      expect(CLAIM_PATTERN.test(text), `user claim in: ${text}`).toBe(false);
    }
  });

  it('uses "buy" only inside the sanctioned "all-in buy premium" label', () => {
    for (const text of strings) {
      const withoutSanctioned = text.replaceAll(/all-in buy premium/gi, "");
      expect(/\bbuy\b/i.test(withoutSanctioned), `"buy" outside label in: ${text}`).toBe(false);
    }
  });
});
