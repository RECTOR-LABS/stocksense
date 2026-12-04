import { expect, it, describe } from "vitest";

import { BlockedReceiptSchema, BLOCKED_REASONS, type StageBlocked } from "./blocked";
import { NumericFieldSchema } from "./numeric";
import { SessionSchema, type Session } from "./session";
import { ExecutableQuoteSchema, PreflightRecordSchema, type VerificationRecord } from "./entities";
import { ReceiptSchema, type Receipt } from "./receipt";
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

const SESSION_OK_NVDA: Session = {
  state: "REGULAR",
  session_open: "2026-12-02T14:30:00Z",
  session_close: "2026-12-02T21:00:00Z",
  regular_open: "2026-12-02T14:30:00Z",
  regular_close: "2026-12-02T21:00:00Z",
  next_open: "2026-12-03T14:30:00Z",
};

const NVDAX_MINT = "NVDAxSyntheticMint1111111111111111111111111";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wGgUqNg9m8vBx";
const POOL_AMM_KEY = "9HzJyX1bqnGX9fR8yKPqFBZFhkSpYR8ayLWYv3D9Xyro";

const POOLS_VERIFICATION: VerificationRecord = {
  provider: "geckoterminal",
  endpoint:
    "onchain/networks/solana/pools/9HzJyX1bqnGX9fR8yKPqFBZFhkSpYR8ayLWYv3D9Xyro?include=base_token,quote_token,dex&include_composition=true",
  state: "verified",
  identifiers: { ammKey: POOL_AMM_KEY, mint: NVDAX_MINT },
  responseHash: "resp:5f1a2b3c4d5e6f70819a2b3c4d5e6f70",
  formulaVersion: "route-gate@1",
  observedAt: "2026-12-02T15:30:09Z",
  fetchedAt: "2026-12-02T15:30:09Z",
};

const FIXTURE_OK_NVDA: Receipt = {
  status: "ok",
  receiptId: "rcpt_01JDY0000000000000000000000",
  contentHash: "sha256:1f2e3d4c5b6a79880706f5e4d3c2b1a0",
  variant: {
    underlying: { symbol: "NVDA", rwaId: "rwa-nvda" },
    issuer: { id: "xstocks", name: "xStocks" },
    mint: NVDAX_MINT,
    rawSymbol: "NVDAx",
    decimals: 6,
    sharesMultiplier: "1.001701196801074",
    issuerDocsUrl: "https://docs.xstocks.com/nvdax",
  },
  amountUsd: 100,
  session: SESSION_OK_NVDA,
  quote: {
    side: "buy",
    inputMint: USDC_MINT,
    outputMint: NVDAX_MINT,
    inAmountBase: "101200000",
    outAmountBase: "547198",
    outAmountDisplay: "0.548129",
    price: {
      value: 182.43,
      unit: "usd",
      priceBasis: "display",
      amountBasis: "display",
      sourceRef: "geckoterminal:onchain/networks/solana/pools/" + POOL_AMM_KEY,
      asOf: "2026-12-02T15:30:09Z",
      formulaVersion: "quote-price@1",
    },
    routers: ["meteora-dlmm", "raydium-clmm"],
    routerSetHash: "rs:4f1c9e2b8d7035a1c2e4f6a8b0d2c4e6",
    routePlan: [
      {
        swapInfo: {
          ammKey: POOL_AMM_KEY,
          label: "Meteora DLMM",
          inputMint: USDC_MINT,
          outputMint: NVDAX_MINT,
          inAmount: "101200000",
          outAmount: "547198",
        },
        percent: 100,
        bps: 10000,
        usdValue: 101.2,
      },
    ],
    slippageBps: 50,
    feeBps: 10,
    platformFee: null,
    takerHash: null,
    requestId: "req_01JDY0000000000000000000000",
    createdAt: "2026-12-02T15:30:00Z",
    expiresAt: "2026-12-02T15:30:20Z",
    mode: "manual",
    lastValidBlockHeight: 315000000,
  },
  reference: {
    latestQuote: {
      bp: 182.41,
      ap: 182.43,
      bs: 120,
      as: 260,
      t: "2026-12-02T15:29:52Z",
    },
    mid: 182.42,
    lastClose: 181.9,
    lastCloseSource: "dailyBar.c",
    lastCloseSemantics: "IEX daily bar close for the completed trading date",
    lastCloseBarDate: "2026-12-01",
    feed: "iex",
    session: SESSION_OK_NVDA,
    fetchedAt: "2026-12-02T15:30:05Z",
    observedAt: "2026-12-02T15:29:52Z",
  },
  premium: {
    referenceValue: {
      value: 100.0,
      unit: "usd",
      priceBasis: "share",
      amountBasis: "usd",
      sourceRef: "alpaca:us/iex/quotes/NVDA/latest",
      asOf: "2026-12-02T15:29:52Z",
      formulaVersion: "all-in-premium@1",
    },
    totalCashOutlay: {
      value: 101.6,
      unit: "usd",
      priceBasis: "usd",
      amountBasis: "usd",
      sourceRef: "receipt:quote+network-fee",
      asOf: "2026-12-02T15:30:12Z",
      formulaVersion: "all-in-premium@1",
    },
    allInBuyPremiumPct: {
      value: 1.6,
      unit: "percent",
      priceBasis: "usd",
      amountBasis: "usd",
      sourceRef: "receipt:totalCashOutlay/referenceValue",
      asOf: "2026-12-02T15:30:12Z",
      formulaVersion: "all-in-premium@1",
    },
    diagnostics: {
      sizeImpactPct: {
        value: 0.04,
        unit: "percent",
        priceBasis: "usd",
        amountBasis: "usd",
        sourceRef: "jupiter:/order?amount=100",
        asOf: "2026-12-02T15:30:00Z",
        formulaVersion: "size-impact@1",
      },
      platformFee: {
        value: 0.01,
        unit: "usd",
        priceBasis: "usd",
        amountBasis: "usd",
        sourceRef: "jupiter:/order:platformFee",
        asOf: "2026-12-02T15:30:00Z",
        formulaVersion: "platform-fee@1",
      },
    },
    lastCloseComparisonPct: {
      value: 1.71,
      unit: "percent",
      priceBasis: "usd",
      amountBasis: "usd",
      sourceRef: "receipt:totalCashOutlay/lastClose",
      asOf: "2026-12-02T15:30:12Z",
      formulaVersion: "all-in-premium@1",
    },
  },
  routeHops: [
    {
      ammKey: POOL_AMM_KEY,
      inputMint: USDC_MINT,
      outputMint: NVDAX_MINT,
      inAmount: "101200000",
      outAmount: "547198",
      label: "Meteora DLMM",
      percent: 100,
      bps: 10000,
      usdValue: 101.2,
      pool: {
        ammKey: POOL_AMM_KEY,
        baseTokenMint: NVDAX_MINT,
        quoteTokenMint: USDC_MINT,
        baseTokenSymbol: "NVDAx",
        quoteTokenSymbol: "USDC",
        dex: "meteora-dlmm",
        poolCreatedAt: "2025-06-11T00:00:00Z",
      },
      requiredFields: {
        reserveInUsd: 250000,
        volumeUsdH24: 87500,
        baseTokenPriceUsd: 182.31,
        quoteTokenPriceUsd: 1.0,
        baseTokenBalance: 1369.5,
        quoteTokenBalance: 249612.0,
        baseTokenLiquidityUsd: 249652.0,
        quoteTokenLiquidityUsd: 249612.0,
        poolCreatedAt: "2025-06-11T00:00:00Z",
      },
      tradeEvidence: {
        variantSide: true,
        blockTimestamp: "2026-12-02T15:12:44Z",
        anomalousExcluded: 2,
      },
      verification: POOLS_VERIFICATION,
    },
  ],
  coingecko: {
    conclusion:
      "Route verified: pool identity, required fields, and 24h variant-side trade evidence all pass.",
    checks: [
      POOLS_VERIFICATION,
      {
        provider: "coingecko",
        endpoint: "onchain/networks/solana/tokens/" + NVDAX_MINT,
        state: "verified",
        identifiers: { mint: NVDAX_MINT, rwaId: "rwa-nvda" },
        responseHash: "resp:0a1b2c3d4e5f60718293a4b5c6d7e8f9",
        formulaVersion: "identity@1",
        observedAt: "2026-12-02T15:30:07Z",
        fetchedAt: "2026-12-02T15:30:07Z",
      },
    ],
  },
  onchain: {
    paused: false,
    transferHookProgramId: null,
    transferHookState: "not_enforced",
    mintAuthority: null,
    freezeAuthority: null,
    pausedObservedSlot: 315000123,
    pausedObservedAt: "2026-12-02T15:30:10Z",
    hookObservedAt: "2026-12-02T15:30:10Z",
    issuer: {
      isMarketTradingHalted: false,
      isAtomicTradingHalted: false,
      allowedOperations: ["Issuance", "Redemption", "Bridge"],
    },
  },
  multiplier: {
    api: {
      currentMultiplier: "1.001701196801074",
      newMultiplier: "1.0028200945446666",
      activationDateTime: "2026-12-05T00:30:00Z",
      reason: "Dividend",
      observedAt: "2026-12-02T15:30:08Z",
    },
    onchain: {
      multiplier: "1.001701196801074",
      newMultiplier: "1.0028200945446666",
      newMultiplierEffectiveAt: "2026-12-05T00:30:00Z",
      observedSlot: 315000123,
      observedAt: "2026-12-02T15:30:10Z",
    },
    history: {
      previousMultiplier: "1.001601193912877",
      continuous: true,
    },
    pauseWindow: {
      startsAt: "2026-12-05T00:15:00Z",
      endsAt: "2026-12-05T00:45:00Z",
    },
    conflict: { hasConflict: false, diagnostic: "" },
    sources: [
      {
        provider: "xstocks",
        endpoint: "public/system/status/NVDAx",
        state: "verified",
        identifiers: { symbol: "NVDAx" },
        responseHash: "resp:aa11bb22cc33dd44ee55ff6677889900",
        formulaVersion: "multiplier-gate@1",
        observedAt: "2026-12-02T15:30:08Z",
        fetchedAt: "2026-12-02T15:30:08Z",
      },
      {
        provider: "solana_rpc",
        endpoint: "getAccountInfo(mint, jsonParsed)",
        state: "verified",
        identifiers: { mint: NVDAX_MINT, slot: "315000123" },
        responseHash: "resp:ff00ee11dd22cc33bb44aa5566778899",
        formulaVersion: "multiplier-gate@1",
        observedAt: "2026-12-02T15:30:10Z",
        fetchedAt: "2026-12-02T15:30:10Z",
      },
    ],
    hashes: {
      api: "hash:1122334455667788",
      onchain: "hash:8877665544332211",
    },
  },
  preflight: null,
  risks: [
    {
      group: "not_a_share",
      text: RISK_GROUP_TEXTS[0],
    },
    {
      group: "exit_reality",
      text: RISK_GROUP_TEXTS[2],
    },
  ],
  warnings: [
    {
      kind: "iex_only_reference",
      message:
        "Reference prices come from the IEX feed and may differ from the consolidated market.",
    },
  ],
  asOf: "2026-12-02T15:30:12Z",
  expiresAt: "2026-12-02T15:30:20Z",
};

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
  it("requires lastValidBlockHeight", () => {
    const quoteWithoutBlockHeight: Record<string, unknown> = {
      ...FIXTURE_OK_NVDA.quote,
    };
    delete quoteWithoutBlockHeight.lastValidBlockHeight;
    expect(ExecutableQuoteSchema.safeParse(quoteWithoutBlockHeight).success).toBe(false);
    expect(ExecutableQuoteSchema.safeParse(FIXTURE_OK_NVDA.quote).success).toBe(true);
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
