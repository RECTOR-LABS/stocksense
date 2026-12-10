import type { BadgeProvider } from "../contracts/entities";
import { COPY_DECK, RISK_GROUP_TEXTS, type BlockedCopy } from "./blocked-copy";

/**
 * The copy deck (SPEC-UIUX §5): every UI string the FE renders. Blocked
 * receipt copy (COPY_DECK, RISK_GROUP_TEXTS) lives in Task 2's
 * blocked-copy.ts — the single source the server pipeline reads to fill
 * `explanation`/`safeNextAction`; this module re-exports it unchanged and
 * adds UI_STRINGS for every non-block string (SPEC-UIUX §3/§4/§5.5/§6/§13).
 * No component may improvise copy (§5.4).
 */

export type CopyEntry = BlockedCopy;

export { COPY_DECK, RISK_GROUP_TEXTS };

/**
 * Asset-generic substitution context (§5.1:87: issuer-name=NVIDIA, ticker=NVDA,
 * variant=NVDAx). The §6 summary frames add display slots — pre-formatted
 * strings (amount, input, fee, outlay, premium pct, session label, UTC
 * times) — substituted by the same mechanism; a missing slot renders
 * visibly, never swallowed.
 */
export type FormatContext = {
  variant?: string;
  ticker?: string;
  issuerName?: string;
  amountUsd?: string;
  usdcInput?: string;
  networkFee?: string;
  totalOutlay?: string;
  premiumPct?: string;
  sessionLabel?: string;
  referenceTime?: string;
  quoteTime?: string;
};

const CTX_VALUE_BY_PLACEHOLDER: Record<string, keyof FormatContext> = {
  variant: "variant",
  ticker: "ticker",
  "issuer-name": "issuerName",
  "amount-usd": "amountUsd",
  "usdc-input": "usdcInput",
  "network-fee": "networkFee",
  "total-outlay": "totalOutlay",
  "premium-pct": "premiumPct",
  "session-label": "sessionLabel",
  "reference-time": "referenceTime",
  "quote-time": "quoteTime",
};

/**
 * Substitute the §5.1:87 identity placeholders and the §6 summary slots in
 * a copy string, or in all three parts of a CopyEntry. Unknown
 * placeholders — and known placeholders whose context field is missing —
 * render visibly, never swallowed.
 */
export function formatCopy(text: string, ctx: FormatContext): string;
export function formatCopy(entry: CopyEntry, ctx: FormatContext): CopyEntry;
export function formatCopy(
  textOrEntry: string | CopyEntry,
  ctx: FormatContext,
): string | CopyEntry {
  if (typeof textOrEntry === "string") return substitute(textOrEntry, ctx);
  return {
    whatFailed: substitute(textOrEntry.whatFailed, ctx),
    whyItMatters: substitute(textOrEntry.whyItMatters, ctx),
    safeNextAction: substitute(textOrEntry.safeNextAction, ctx),
  };
}

function substitute(text: string, ctx: FormatContext): string {
  return text.replaceAll(/\{([a-z-]+)\}/g, (token: string, name: string) => {
    const key = CTX_VALUE_BY_PLACEHOLDER[name];
    const value = key === undefined ? undefined : ctx[key];
    return value === undefined ? token : value;
  });
}

export const UI_STRINGS = {
  /** Entry screen (SPEC-FE §5, SPEC-UIUX §3.1). */
  entryHeadline: "What would you like to understand?",
  issuerExplanation:
    "Several issuers can create tokens linked to the same stock. They are different assets with different prices and exit rules.",
  understandAsset: "Understand {ticker}",

  /** Zero-admission empty state (SPEC-UIUX §14 Empty): the catalogue is
   * configuration (SPEC-BE §2.3), and when nothing is admitted the
   * switcher renders this honest, fail-closed moment — never a skeleton
   * pretending a card is coming, never a fabricated card. */
  catalogueEmpty: {
    title: "No assets are ready to compare yet",
    description:
      "StockSense lists only assets whose evidence checks pass. None are admitted right now, so cards will appear here when one is.",
  },

  /** Fixed control labels (SPEC-UIUX §4/§13). */
  compareQuote: "Compare quote",
  seeRisks: "See risks",
  continueToReceipt: "Continue to receipt",
  reviewIssuerTerms: "Review issuer terms",
  previewUnsignedTransaction: "Preview unsigned transaction",
  doNothing: "Do nothing",
  startOver: "Start over",
  refresh: "Refresh",
  rerunAnalysis: "Re-run analysis",
  openIssuerApp: "Open issuer app",
  learnMore: "Learn more",
  backToFlow: "Back to flow",

  /** Fixed statements and notices (SPEC-UIUX §5.5/§5.3). */
  nothingSignedOrSent: "Nothing has been signed or sent.",
  fundedTakerNotice:
    "This preview uses a public demo address. StockSense never asks for private keys and nothing is signed or sent.",
  nvdaonQuoteUnavailable:
    "Ondo's price is quote-driven. Pool prices are not a reliable buy price. Get a quote in the issuer app; StockSense cannot compare this route yet.",
  singleIssuer:
    "StockSense could not verify a second issuer for {ticker}. Only one issuer is verified, so there is nothing to compare it against yet.",
  nonAdvisoryNotice:
    "StockSense provides an informational comparison and non-broadcast simulation, not investment, legal, or tax advice. A tokenized stock is not a share. Premiums, discounts, and impact estimates are not profit forecasts. You are responsible for reviewing issuer terms and local eligibility.",

  /** Numeric presentation (SPEC-UIUX §6). */
  appCalculatedTag: "app-calculated",
  diagnosticLabel: "diagnostic — already included in the total above; not added again",
  lastCloseLabel: "previous close (IEX only)",
  queueSkeleton: "checking route pools…",
  sourceLink: "Source",

  /** Session and warning banners (SPEC-FE §5 state rows; SPEC-UIUX §8/§13). */
  staleBanner: "Signal stale — these numbers may be out of date.",
  expiredBanner: "This comparison expired. Refresh to re-run it.",
  // /preview has no Refresh control (the T44 review minor): its expired
  // state recovers through the confirmation dialog — the copy names the
  // control the screen actually offers.
  expiredBannerPreview:
    "This comparison expired. Tick the confirmation box again to run a fresh preview.",
  haltVsPauseWarning:
    "The issuer's primary market has halted trading. This is not an onchain pause: transfers of {variant} still work, so the comparison and preview stay available.",
  sessionBanners: {
    preMarket:
      "Pre-market session. Reference prices are IEX-only and may be less reliable; the token can still trade.",
    afterHours:
      "After-hours session. Reference prices are IEX-only and may be less reliable; the token can still trade.",
    closed: "Share market closed; token may still trade",
  },

  /** Provider display names (SPEC-UIUX §7 attribution; keyed by BadgeProvider). */
  providerNames: {
    coingecko: "CoinGecko",
    geckoterminal: "GeckoTerminal",
    alpaca: "Alpaca",
    xstocks: "xStocks",
    jupiter: "Jupiter",
    ondo: "Ondo",
    solana: "Solana",
  },

  /** Attribution text per provider (SPEC-UIUX §7; phrases per the CoinGecko attribution guide). */
  attributionText: {
    coingecko: "Data provided by CoinGecko",
    geckoterminal: "On-chain data provided by GeckoTerminal",
    alpaca: "Reference data: Alpaca, IEX only",
    xstocks: "Issuer data: xStocks",
    jupiter: "Routing: Jupiter",
    ondo: "Issuer docs: Ondo",
    solana: "Onchain data: Solana RPC",
  },

  /** Session pill state labels (SPEC-FE §6.3): icon + text, never color-only. */
  sessionPill: {
    PRE_MARKET: "Pre-market",
    REGULAR: "Regular session",
    AFTER_HOURS: "After hours",
    CLOSED: "Market closed",
    rangeSeparator: "to",
    timeZoneSuffix: "ET",
  },

  /** NumericField evidence link and tooltip labels (SPEC-FE §6.1). */
  numericField: {
    evidenceFor: "evidence for",
    asOfLabel: "As of",
    priceBasisLabel: "Price basis",
    amountBasisLabel: "Amount basis",
    basisSeparator: "·",
    formulaLabel: "Formula",
  },

  /** BlockedReceiptView (SPEC-UIUX §5.4): block moment and verbatim detail field labels. */
  blockedView: {
    observedAt: "Observed at",
    detailLabels: {
      ammKey: "failing pool (amm key)",
      blockTimestamp: "newest trade (UTC)",
      actualUsdc: "actual USDC (base units)",
      requiredUsdc: "required USDC (base units)",
      actualSolLamports: "actual SOL (lamports)",
      requiredSolLamports: "required SOL (lamports)",
      apiValue: "xStocks multiplier",
      onchainValue: "onchain multiplier",
      quoteAgeMs: "quote age (ms)",
      lastGoodUpdate: "last good update",
      sources: "provenance endpoints",
      referenceReason: "why the reference is unavailable",
    },
  },

  /** Transport-error state (SPEC-FE §5): generic honest copy + Retry — never a domain block. */
  transportError: {
    heading: "The request did not go through",
    body: "StockSense could not reach its service just now. Nothing was compared, and nothing was signed or sent.",
  },

  /** Issuer terms surface (SPEC-FE §2 route 7; SPEC-UIUX §3 terms row). */
  terms: {
    heading: "Issuer terms",
    xstocksRestrictions: "xStocks availability restrictions",
    ondoEligibility: "Ondo eligibility docs",
    docUnavailable: "This document is not in the verified evidence yet.",
    observedAtLabel: "Terms observed (UTC)",
  },

  /** Compare screen (SPEC-FE §2 route 2 field names; SPEC-UIUX §3.2/§14). */
  compare: {
    // Two distinct detail surfaces share this screen (route evidence on the
    // verified card, second-issuer identity on the unavailable card) —
    // identical trigger names would be ambiguous to assistive tech
    // (Task 45 sweep fix: WCAG labels-describe-purpose).
    routeDetail: "Route details",
    issuerDetail: "Issuer details",
    settlementToken: "Settlement token",
    displayedUnits: "Displayed units",
    marketContext: "Tokenized market",
    liquidity: "Liquidity",
    lastTrade: "Last trade",
    multiplierTreatment: "Multiplier treatment",
    redemptionRoute: "Redemption route",
    restrictions: "Transfer and delegate restrictions",
    copyMint: "Copy mint address",
    verifiedAlternatives: "Verified alternatives",
    quoteUnavailable: "Quote unavailable",
  },

  /** Amount screen (SPEC-FE §2 route 3; SPEC-UIUX §3.1 step 3/§6). */
  amount: {
    amountLabel: "Amount",
    amountDescription:
      "The comparison and all-in premium are computed for this USD amount.",
    amountInvalid:
      "Enter a USD amount between $0.01 and $100,000, with at most two decimal places.",
    updateComparison: "Update comparison",
    summaryExposure:
      "For {amount-usd} of {ticker} reference exposure, the quoted route requires {usdc-input} USDC input.",
    summaryOutlay:
      "Externally paid network cost is {network-fee}, so total cash outlay is {total-outlay} and all-in buy premium is {premium-pct}.",
    summaryReference:
      "Reference: IEX ask, {session-label}, {reference-time} UTC; token quote: {quote-time} UTC.",
    iexBidAskLabel: "IEX bid/ask",
    allInPremiumLabel: "all-in buy premium",
    usdcInputLabel: "USDC input",
    networkFeeLabel: "Network fee",
    sizeImpactLabel: "Size impact",
    platformFeeLabel: "Platform fee",
    notReported: "not reported",
    lastCloseBarDateLabel: "IEX daily bar",
  },

  /** Risks screen (SPEC-FE §2 route 4; SPEC-UIUX §3.1 step 4/§5.2/§8). */
  risks: {
    /** The screen's section heading (the route's spec name). */
    heading: "Risks and exit reality",
    /** The five §5.2 group titles, in the composer's §5.2 order. */
    groups: {
      not_a_share: "Not a share",
      issuer_custody: "Issuer and custody",
      exit_reality: "Exit reality",
      corporate_actions: "Corporate actions",
      market_session_region: "Market, session, and region",
    },
    /** Badge label for a finding the onchain evidence verifies (§8: factual, never scoring). */
    verifiedOnchain: "verified onchain",
    /** Disclosure evidence labels; values come from the receipt's own fields. */
    findings: {
      token: "Token",
      tokenMint: "Token mint",
      issuer: "Issuer",
      transferHook: "Transfer hook",
      mintAuthority: "Mint authority",
      freezeAuthority: "Freeze authority",
      redemptionOperations: "Redemption operations",
      onchainPause: "Onchain pause",
      currentMultiplier: "Current multiplier",
      pendingChange: "Pending change",
      activation: "Activation (UTC)",
      sessionHours: "Regular session (UTC)",
      nextOpen: "Next open (UTC)",
    },
  },

  /** Receipt screen (SPEC-FE §2 route 5; SPEC-UIUX §3.1 step 5/§6). */
  receipt: {
    totalCashOutlayLabel: "Total cash outlay",
    exposureLine: "For {amount-usd} of {variant} exposure.",
    provenanceHeading: "Provenance",
    provenance: {
      referenceValue: "Reference value (IEX ask)",
      marketPrice: "{variant} market price",
      sizeImpact: "Size impact",
      platformFee: "Platform fee",
      lastCloseComparison: "vs previous close (IEX)",
    },
    integrityHeading: "Integrity",
    integrityTrigger: "Integrity hashes",
    contentHashLabel: "Content hash",
    routerSetHashLabel: "Router set hash",
    computedAtLabel: "Computed (UTC)",
    quoteExpiresLabel: "Quote expires (UTC)",
    refreshLoading: "Re-running the comparison…",
    refreshDone: "Receipt updated.",
    refreshFailed: "The re-run failed. The previous receipt stays shown.",
  },

  /** Preview screen (SPEC-FE §2 route 6): three-phase flow, confirmation, blocks. */
  previewScreen: {
    phasePreflight: "Preflight",
    phaseDecode: "Decode",
    phaseSimulation: "Simulation",
    progressLabel: "Preview phases",
    preflightHeading: "Preflight balances",
    transactionHeading: "Unsigned transaction",
    publicAddressLabel: "Public demo address",
    actualUsdcLabel: "actual USDC (base units)",
    requiredUsdcLabel: "required USDC (base units)",
    actualSolLabel: "actual SOL (lamports)",
    requiredSolLabel: "required SOL (lamports)",
    ataLabel: "token account (ATA)",
    ataPresent: "present",
    ataAbsent: "not present",
    blockHeightLabel: "block height at preflight",
    checkedAtLabel: "checked at (UTC)",
    confirmLabel: "I confirm this public address.",
    building: "Building the unsigned preview…",
    requestFailed:
      "The preview could not be built. The receipt stays shown; nothing was signed or sent.",
    preflightNotRecorded: "No funded-taker preflight was recorded for this receipt.",
  },

  /** PreviewView (SPEC-FE §6.5): decoded transaction summary labels. */
  preview: {
    decodedInstructions: "Decoded instructions",
    colProgram: "Program",
    colInstruction: "Instruction",
    colMints: "Mints",
    colRawAmounts: "Raw amounts",
    routeHops: "Route hops",
    hopAmmKey: "pool (amm key)",
    hopAmountIn: "amount in (raw)",
    hopAmountOut: "amount out (raw)",
    hopShare: "share",
    feeBps: "Routing fee (bps)",
    feeUnavailable: "not reported",
    slippageBps: "Slippage tolerance (bps)",
    validUntilBlock: "Valid until block height",
    expiresAt: "Expires at",
    simulation: "Simulation",
    simulationPassed: "passed",
    simulationFailed: "did not pass",
    simulationLogs: "Logs",
    diagnosticId: "Diagnostic ID",
  },
} as const satisfies Record<string, unknown> & {
  providerNames: Record<BadgeProvider, string>;
  attributionText: Record<BadgeProvider, string>;
};
