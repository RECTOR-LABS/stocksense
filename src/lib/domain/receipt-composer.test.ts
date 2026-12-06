/**
 * Receipt composer tests (Task 25): determinism of the content hash across
 * injected clocks, the non-additive premium surface, the five risk groups
 * with server-side placeholder substitution, provenance envelope schemes,
 * checks seeding, and warnings from the session/IEX/halt/pending rules.
 */
import { describe, expect, it } from "vitest";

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
import { NVDAX_MINT, POOL_AMM_KEY, SESSION_OK_NVDA, USDC_MINT } from "../contracts/fixtures";
import type { NumericField } from "../contracts/numeric";
import { ReceiptSchema } from "../contracts/receipt";
import { canonicalJson } from "./canonical-json";
import { composeReceipt, contentHash, type CompositionInputs } from "./receipt-composer";

const NOW_MS = Date.parse("2026-12-02T15:30:12Z");
const LATER_CLOCK_MS = NOW_MS + 5_000;
const TERMS_URL = EVIDENCE.manifests.nvda.issuerDocs.xstocksTermsUrl;

// ---------------------------------------------------------------------------
// Recorded-shape upstream fixtures (sanitized; runtime literal conventions)
// ---------------------------------------------------------------------------

const ROUTE_VERIFICATION: VerificationRecord = {
  provider: "coingecko",
  endpoint: `onchain/networks/solana/pools/${POOL_AMM_KEY}?include=base_token,quote_token,dex&include_composition=true`,
  state: "verified",
  identifiers: {
    ammKey: POOL_AMM_KEY,
    inputMint: USDC_MINT,
    outputMint: NVDAX_MINT,
    dex: "meteora-dlmm",
  },
  responseHash: "sha256:5f1a2b3c4d5e6f70819a2b3c4d5e6f70819a2b3c4d5e6f70819a2b3c4d5e6f70",
  formulaVersion: "route-gate@1",
  observedAt: "2026-12-02T15:30:09Z",
  fetchedAt: "2026-12-02T15:30:09Z",
};

const QUOTE: ExecutableQuote = {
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
    sourceRef: "jupiter:swap/v2/order",
    asOf: "2026-12-02T15:30:00Z",
    formulaVersion: "quote-price@1",
  },
  routers: ["meteora-dlmm"],
  routerSetHash: "sha256:4f1c9e2b8d7035a1c2e4f6a8b0d2c4e6f1a2b3c4d5e6f70819a2b3c4d5e6f70ab",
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
  platformFee: { feeAmount: "1000", feeMint: USDC_MINT },
  takerHash: null,
  requestId: "req_01JDY0000000000000000000000",
  createdAt: "2026-12-02T15:30:00Z",
  expiresAt: "2026-12-02T15:30:20Z",
  mode: "manual",
  lastValidBlockHeight: null,
};

/** The pinned $25 size-impact comparison quote, priced slightly above the user quote. */
const MIN_QUOTE: ExecutableQuote = {
  ...QUOTE,
  inAmountBase: "25000000",
  price: { ...QUOTE.price, value: 182.437 },
};

const REFERENCE: ReferenceSnapshot = {
  latestQuote: { bp: 182.41, ap: 182.43, bs: 120, as: 260, t: "2026-12-02T15:29:52Z" },
  mid: 182.42,
  lastClose: 181.9,
  lastCloseSource: "dailyBar.c",
  lastCloseSemantics: "IEX daily bar close for the completed trading date",
  lastCloseBarDate: "2026-12-01",
  feed: "iex",
  session: SESSION_OK_NVDA,
  fetchedAt: "2026-12-02T15:30:05Z",
  observedAt: "2026-12-02T15:29:52Z",
};

const ROUTE_HOP: RouteHop = {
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
  verification: ROUTE_VERIFICATION,
};

const IDENTITY_CHECK: VerificationRecord = {
  provider: "coingecko",
  endpoint: `onchain/networks/solana/tokens/${NVDAX_MINT}`,
  state: "verified",
  identifiers: { mint: NVDAX_MINT, rwaId: "nvidia" },
  responseHash: "sha256:0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9",
  formulaVersion: "identity@1",
  observedAt: "2026-12-02T15:30:07Z",
  fetchedAt: "2026-12-02T15:30:07Z",
};

const ONCHAIN_EVIDENCE: OnchainPauseEvidence = {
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
};

const MULTIPLIER: MultiplierEvidence = {
  api: {
    currentMultiplier: "1.001701196801074",
    newMultiplier: null,
    activationDateTime: null,
    reason: null,
    observedAt: "2026-12-02T15:30:08Z",
  },
  onchain: {
    multiplier: "1.001701196801074",
    newMultiplier: null,
    newMultiplierEffectiveAt: null,
    // Task 18 ratification: the mint read may not capture a slot; the
    // composer serializes the honest null (never 0).
    observedSlot: null,
    observedAt: "2026-12-02T15:30:10Z",
  },
  history: { previousMultiplier: "1.001601193912877", continuous: true },
  pauseWindow: { startsAt: null, endsAt: null },
  conflict: { hasConflict: false, diagnostic: "" },
  sources: [
    {
      provider: "xstocks",
      endpoint: "public/assets/NVDAx/multiplier?network=Solana",
      state: "verified",
      identifiers: { symbol: "NVDAx", mint: NVDAX_MINT, network: "Solana" },
      responseHash: "sha256:aa11bb22cc33dd44ee55ff6677889900aa11bb22cc33dd44ee55ff6677889900",
      formulaVersion: "multiplier-gate@1",
      observedAt: "2026-12-02T15:30:08Z",
      fetchedAt: "2026-12-02T15:30:08Z",
    },
    {
      provider: "solana_rpc",
      endpoint: "getAccountInfo(mint, jsonParsed)",
      state: "verified",
      identifiers: { mint: NVDAX_MINT },
      responseHash: "sha256:ff00ee11dd22cc33bb44aa5566778899ff00ee11dd22cc33bb44aa5566778899",
      formulaVersion: "multiplier-gate@1",
      observedAt: "2026-12-02T15:30:10Z",
      fetchedAt: "2026-12-02T15:30:10Z",
    },
  ],
  hashes: {
    api: "sha256:1122334455667788112233445566778811223344556677881122334455667788",
    onchain: "sha256:8877665544332211887766554433221188776655443322118877665544332211",
  },
};

const PREFLIGHT: PreflightRecord = {
  sufficient: true,
  taker: "hsh:0000000000000000000000000000000000000000000000000000000000000000",
  displayTaker: "HWgr…KfYA",
  requiredUsdcBase: "101000000",
  actualUsdcBase: "250000000",
  requiredSolLamports: "115000",
  actualSolLamports: "500000000",
  ataExists: true,
  slot: 315000124,
  checkedAt: "2026-12-02T15:30:11Z",
  freshUntil: "2026-12-02T15:30:41Z",
  assumptions: ["priority fee estimate 100000 lamports", "SOL priced at 400 USD"],
};

function makeInputs(now: number, overrides: Partial<CompositionInputs> = {}): CompositionInputs {
  return {
    identity: {
      underlying: { symbol: "NVDA", rwaId: "nvidia" },
      xstocks: {
        kind: "xstocks",
        coinId: "nvidia-xstocks",
        issuerId: "xstocks-ecosystem",
        issuerName: "xStocks",
        mint: NVDAX_MINT,
        rawSymbol: "NVDAx",
        decimals: null,
      },
      ondo: null,
    },
    mintRead: {
      paused: false,
      transferHookProgramId: null,
      scaledMultiplier: "1.001701196801074",
      newScaledMultiplier: null,
      newMultiplierEffectiveTimestamp: null,
      mintAuthority: null,
      freezeAuthority: null,
      decimals: 6,
      tokenProgram: "TokenZ7sAdVmF1q5vKonznV5TUBqWK6iBhjGZmNNuHh",
    },
    amountUsd: 100,
    reference: REFERENCE,
    quote: QUOTE,
    sizeImpactQuote: MIN_QUOTE,
    routeHops: [ROUTE_HOP],
    onchain: { warning: null, evidence: ONCHAIN_EVIDENCE },
    multiplier: MULTIPLIER,
    preflight: null,
    externalNetworkFeeUsd: 0.4,
    checks: [IDENTITY_CHECK],
    now,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// NumericField walker
// ---------------------------------------------------------------------------

function collectNumericFields(node: unknown, out: NumericField[] = []): NumericField[] {
  if (Array.isArray(node)) {
    for (const item of node) collectNumericFields(item, out);
    return out;
  }
  if (node !== null && typeof node === "object") {
    const record = node as Record<string, unknown>;
    const keys = ["value", "unit", "priceBasis", "amountBasis", "sourceRef", "asOf", "formulaVersion"];
    if (keys.every((key) => key in record)) out.push(record as unknown as NumericField);
    for (const value of Object.values(record)) collectNumericFields(value, out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// canonicalJson
// ---------------------------------------------------------------------------

describe("canonicalJson", () => {
  it("sorts object keys recursively and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe('{"a":{"c":null,"d":[3,1]},"b":1}');
  });

  it("omits undefined values and escapes strings like JSON.stringify", () => {
    expect(canonicalJson({ a: undefined, b: "x\"y\nz" })).toBe('{"b":"x\\"y\\nz"}');
  });

  it("rejects values JSON would silently corrupt", () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(RangeError);
    expect(() => canonicalJson({ a: BigInt(1) })).toThrow(TypeError);
    expect(() => canonicalJson(undefined)).toThrow(TypeError);
  });
});

// ---------------------------------------------------------------------------
// Task brief test 1
// ---------------------------------------------------------------------------

describe("test receipt determinism identical fixtures identical hash", () => {
  it("composing twice under different injected clocks yields an identical hash and different receiptIds", () => {
    const first = composeReceipt(makeInputs(NOW_MS));
    const second = composeReceipt(makeInputs(LATER_CLOCK_MS));
    expect(first.contentHash).toBe(second.contentHash);
    expect(first.receiptId).not.toBe(second.receiptId);
  });

  it("a changed provider timestamp changes the hash", () => {
    const base = composeReceipt(makeInputs(NOW_MS));
    const shifted: CompositionInputs = makeInputs(NOW_MS, {
      reference: { ...REFERENCE, observedAt: "2026-12-02T15:29:53Z" },
    });
    expect(composeReceipt(shifted).contentHash).not.toBe(base.contentHash);
  });

  it("the hash ignores receiptId, expiresAt, asOf and composition-clock asOf mutation", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    const mutated = {
      ...receipt,
      receiptId: "rcpt_mutated",
      asOf: "2027-01-01T00:00:00Z",
      expiresAt: "2027-01-01T00:05:00Z",
      premium: {
        ...receipt.premium,
        totalCashOutlay: { ...receipt.premium.totalCashOutlay, asOf: "2027-01-01T00:00:00Z" },
      },
    };
    expect(contentHash(mutated as typeof receipt)).toBe(receipt.contentHash);
  });
});

// ---------------------------------------------------------------------------
// Task brief test 2
// ---------------------------------------------------------------------------

describe("test no second total on receipt surfaces", () => {
  it("carries exactly one additive pair and non-additive diagnostic envelopes", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    expect(Object.keys(receipt.premium)).toEqual([
      "referenceValue",
      "totalCashOutlay",
      "allInBuyPremiumPct",
      "diagnostics",
      "lastCloseComparisonPct",
    ]);
    expect(receipt.premium.diagnostics.sizeImpactPct?.formulaVersion).toBe("diagnostic-v1");
    expect(receipt.premium.diagnostics.platformFee?.formulaVersion).toBe("diagnostic-v1");
    const json = JSON.stringify(receipt);
    expect((json.match(/totalCashOutlay/g) ?? []).length).toBe(1);
    expect(json).not.toMatch(/grandTotal|netTotal|allInTotal|totalAfterFees/);
  });
});

// ---------------------------------------------------------------------------
// Risks, payload budget, provenance
// ---------------------------------------------------------------------------

describe("risks and payload budget", () => {
  it("renders exactly the five risk groups in §5.2 order with substituted copy", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    expect(receipt.risks.length).toBe(5);
    expect(receipt.risks.map((risk) => risk.group)).toEqual([
      "not_a_share",
      "issuer_custody",
      "exit_reality",
      "corporate_actions",
      "market_session_region",
    ]);
    const expected = RISK_GROUP_TEXTS.map((text) =>
      text.replaceAll("{issuer-name}", "xStocks").replaceAll("{ticker}", "NVDA").replaceAll("{variant}", "NVDAx"),
    );
    expect(receipt.risks.map((risk) => risk.text)).toEqual(expected);
    const json = JSON.stringify(receipt);
    expect(json).not.toMatch(/\{(issuer-name|ticker|variant)\}/);
  });

  it("keeps the stringified receipt within the 64 KB payload budget", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    expect(Buffer.byteLength(JSON.stringify(receipt), "utf8")).toBeLessThanOrEqual(64 * 1024);
  });

  it("stamps every NumericField with a badge-provider scheme and pool refs with geckoterminal", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    const fields = collectNumericFields(receipt);
    expect(fields.length).toBeGreaterThanOrEqual(7);
    for (const field of fields) {
      expect(field.sourceRef).toMatch(
        /^(coingecko|geckoterminal|alpaca|xstocks|jupiter|solana_rpc|formula|ondo_docs):/,
      );
      if (field.sourceRef.includes("/onchain/")) {
        expect(field.sourceRef.startsWith("geckoterminal:")).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Premium arithmetic and envelopes
// ---------------------------------------------------------------------------

describe("premium composition", () => {
  it("computes the all-in numbers from the quote's USDC input and the external fee", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    // ADR-008 known answer: $101.20 quote input + $0.40 external fee ⇒ $101.60.
    expect(receipt.premium.totalCashOutlay.value).toBe(101.6);
    expect(receipt.premium.referenceValue.value).toBeCloseTo(99.99517347, 8);
    expect(receipt.premium.allInBuyPremiumPct.value).toBeCloseTo(1.6048, 3);
    expect(receipt.premium.lastCloseComparisonPct?.value).toBeCloseTo(1.900949, 6);
    expect(receipt.premium.diagnostics.sizeImpactPct?.value).toBeCloseTo(-0.0038, 4);
    expect(receipt.premium.diagnostics.platformFee?.value).toBe(0.001);
    expect(receipt.premium.referenceValue.sourceRef).toBe("alpaca:/v2/stocks/NVDA/snapshot");
    expect(receipt.premium.totalCashOutlay.sourceRef).toBe("formula:all-in-v1");
  });

  it("renders a null platform-fee diagnostic when the fee is not in the USDC input mint", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS, {
      quote: { ...QUOTE, platformFee: { feeAmount: "500", feeMint: NVDAX_MINT } },
    }));
    expect(receipt.premium.diagnostics.platformFee).toBeNull();
  });

  it("renders a null size-impact diagnostic without the pinned $25 quote", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS, { sizeImpactQuote: null }));
    expect(receipt.premium.diagnostics.sizeImpactPct).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Identity, expiry, checks seeding, preflight
// ---------------------------------------------------------------------------

describe("receipt identity and integrity surfaces", () => {
  it("builds the variant from the identity result, mint read and in-force multiplier", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    expect(receipt.variant).toEqual({
      underlying: { symbol: "NVDA", rwaId: "nvidia" },
      issuer: { id: "xstocks-ecosystem", name: "xStocks" },
      mint: NVDAX_MINT,
      rawSymbol: "NVDAx",
      decimals: 6,
      sharesMultiplier: "1.001701196801074",
      issuerDocsUrl: TERMS_URL,
    });
    expect(receipt.amountUsd).toBe(100);
    expect(receipt.session).toEqual(SESSION_OK_NVDA);
    expect(receipt.asOf).toBe("2026-12-02T15:30:12Z");
    expect(receipt.expiresAt).toBe(QUOTE.expiresAt);
    expect(receipt.quote).toEqual(QUOTE);
    expect(receipt.preflight).toBeNull();
  });

  it("seeds coingecko.checks with the pools-record-per-hop shape without duplicating records", () => {
    const seeded = composeReceipt(makeInputs(NOW_MS));
    expect(seeded.coingecko.checks).toEqual([IDENTITY_CHECK, ROUTE_VERIFICATION]);
    const alreadySeeded = composeReceipt(
      makeInputs(NOW_MS, { checks: [IDENTITY_CHECK, ROUTE_VERIFICATION] }),
    );
    expect(alreadySeeded.coingecko.checks).toEqual([IDENTITY_CHECK, ROUTE_VERIFICATION]);
    expect(alreadySeeded.coingecko.checks[1]).toEqual(ROUTE_HOP.verification);
  });

  it("embeds a preflight record verbatim when the funded-taker flow ran", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS, { preflight: PREFLIGHT }));
    expect(receipt.preflight).toEqual(PREFLIGHT);
  });
});

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

describe("warnings from session, IEX, halt, hook and pending-action rules", () => {
  it("always carries the IEX-only reference warning with the recorded wording", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    expect(receipt.warnings).toContainEqual({
      kind: "iex_only_reference",
      message: "Reference prices come from the IEX feed and may differ from the consolidated market.",
    });
  });

  it("warns on the session state outside REGULAR and stays silent during REGULAR", () => {
    const afterHours = composeReceipt(makeInputs(NOW_MS, {
      reference: {
        ...REFERENCE,
        session: { ...SESSION_OK_NVDA, state: "AFTER_HOURS", regular_close: "2026-12-02T21:00:00Z", session_close: "2026-12-02T21:00:00Z" },
      },
    }));
    expect(afterHours.warnings.some((warning) => warning.kind === "session")).toBe(true);
    const regular = composeReceipt(makeInputs(NOW_MS));
    expect(regular.warnings.some((warning) => warning.kind === "session")).toBe(false);
  });

  it("carries the upstream issuer-halt warning only when the gate emitted one", () => {
    const halted = composeReceipt(makeInputs(NOW_MS, {
      onchain: {
        warning:
          "Issuer market trading is halted (isMarketTradingHalted=true); outside regular hours this is a notice only — on-chain transfers are unpaused and the secondary-market flow remains available.",
        evidence: ONCHAIN_EVIDENCE,
      },
    }));
    expect(halted.warnings.filter((warning) => warning.kind === "issuer_halt")).toHaveLength(1);
    const clear = composeReceipt(makeInputs(NOW_MS));
    expect(clear.warnings.some((warning) => warning.kind === "issuer_halt")).toBe(false);
  });

  it("discloses an enforced transfer hook factually", () => {
    const enforced = composeReceipt(makeInputs(NOW_MS, {
      onchain: {
        warning: null,
        evidence: {
          ...ONCHAIN_EVIDENCE,
          transferHookState: "enforced",
          transferHookProgramId: "HookProgramId1111111111111111111111111111111",
        },
      },
    }));
    const hook = enforced.warnings.find((warning) => warning.kind === "enforced_hook_or_delegate");
    expect(hook?.message).toContain("transfer hook");
  });

  it("reports a pending routine corporate action with reason, values and activation time", () => {
    const pending: MultiplierEvidence = {
      ...MULTIPLIER,
      api: {
        currentMultiplier: "1.001701196801074",
        newMultiplier: "1.0028200945446666",
        activationDateTime: "2026-12-05T00:30:00Z",
        reason: "Dividend",
        observedAt: "2026-12-02T15:30:08Z",
      },
    };
    const receipt = composeReceipt(makeInputs(NOW_MS, { multiplier: pending }));
    const warning = receipt.warnings.find((w) => w.kind === "pending_corporate_action");
    expect(warning?.message).toContain("Dividend");
    expect(warning?.message).toContain("1.001701196801074");
    expect(warning?.message).toContain("1.0028200945446666");
    expect(warning?.message).toContain("2026-12-05T00:30:00Z");
  });

  it("never reports a pending action while a conflict is flagged", () => {
    const conflicted: MultiplierEvidence = {
      ...MULTIPLIER,
      api: {
        currentMultiplier: "1.001701196801074",
        newMultiplier: "1.0028200945446666",
        activationDateTime: "2026-12-05T00:30:00Z",
        reason: "Dividend",
        observedAt: "2026-12-02T15:30:08Z",
      },
      conflict: { hasConflict: true, diagnostic: "sources disagree" },
    };
    const receipt = composeReceipt(makeInputs(NOW_MS, { multiplier: conflicted }));
    expect(receipt.warnings.some((w) => w.kind === "pending_corporate_action")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Schema validity
// ---------------------------------------------------------------------------

describe("schema validity", () => {
  it("produces a ReceiptSchema-valid receipt", () => {
    const receipt = composeReceipt(makeInputs(NOW_MS));
    expect(ReceiptSchema.safeParse(receipt).success).toBe(true);
  });
});
