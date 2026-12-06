import { RISK_GROUP_TEXTS } from "../copy/blocked-copy";
import type { Session } from "./session";
import type { VerificationRecord } from "./entities";
import type { Receipt } from "./receipt";

/**
 * Sanitized NVDA fixtures (SPEC-BE §9.1 shape): a ReceiptSchema-valid receipt
 * plus the identifiers and records it is built from. Values are recorded
 * placeholders, never live data.
 */

export const SESSION_OK_NVDA: Session = {
  state: "REGULAR",
  session_open: "2026-12-02T14:30:00Z",
  session_close: "2026-12-02T21:00:00Z",
  regular_open: "2026-12-02T14:30:00Z",
  regular_close: "2026-12-02T21:00:00Z",
  next_open: "2026-12-03T14:30:00Z",
};

export const NVDAX_MINT = "NVDAxSyntheticMint1111111111111111111111111";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wGgUqNg9m8vBx";
export const POOL_AMM_KEY = "9HzJyX1bqnGX9fR8yKPqFBZFhkSpYR8ayLWYv3D9Xyro";

/**
 * The composer's server-side substitution (§5.1:87) applied to the deck's
 * risk text at `index`: the fixture mirrors the pipeline's emitted shape —
 * no literal placeholders ever reach receipt JSON (T2 ruling).
 */
function riskText(index: number): string {
  return RISK_GROUP_TEXTS[index]
    .replaceAll("{issuer-name}", "xStocks")
    .replaceAll("{ticker}", "NVDA")
    .replaceAll("{variant}", "NVDAx");
}

/**
 * Runtime-shaped pools verification record (re-derived 2026-12-06 per the
 * Task-21 carry: literals follow route-gate.ts — provider "coingecko",
 * sha256-prefixed response hash, hop identifiers {ammKey, inputMint,
 * outputMint, dex}).
 */
export const POOLS_VERIFICATION: VerificationRecord = {
  provider: "coingecko",
  endpoint:
    "onchain/networks/solana/pools/9HzJyX1bqnGX9fR8yKPqFBZFhkSpYR8ayLWYv3D9Xyro?include=base_token,quote_token,dex&include_composition=true",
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

export const FIXTURE_OK_NVDA: Receipt = {
  status: "ok",
  receiptId: "rcpt_01JDY0000000000000000000000",
  contentHash: "sha256:1f2e3d4c5b6a79880706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a0",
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
        responseHash: "sha256:0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9",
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
        responseHash: "sha256:aa11bb22cc33dd44ee55ff6677889900aa11bb22cc33dd44ee55ff6677889900",
        formulaVersion: "multiplier-gate@1",
        observedAt: "2026-12-02T15:30:08Z",
        fetchedAt: "2026-12-02T15:30:08Z",
      },
      {
        provider: "solana_rpc",
        endpoint: "getAccountInfo(mint, jsonParsed)",
        state: "verified",
        identifiers: { mint: NVDAX_MINT, slot: "315000123" },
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
  },
  preflight: null,
  risks: [
    {
      group: "not_a_share",
      text: riskText(0),
    },
    {
      group: "issuer_custody",
      text: riskText(1),
    },
    {
      group: "exit_reality",
      text: riskText(2),
    },
    {
      group: "corporate_actions",
      text: riskText(3),
    },
    {
      group: "market_session_region",
      text: riskText(4),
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
