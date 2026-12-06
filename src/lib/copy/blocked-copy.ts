import type { BlockedReason } from "../contracts/blocked";

/**
 * Blocked-copy source of truth: exactly one entry per canonical reason
 * (SPEC-BE §4.1), each with the SPEC-UIUX §5.4 three-part contract —
 * what failed / why it matters / one safe next action. The pipeline reads
 * this deck to fill `explanation`/`safeNextAction`; the FE renders it
 * verbatim and may not improvise copy.
 */
export type BlockedCopy = {
  whatFailed: string;
  whyItMatters: string;
  safeNextAction: string;
};

export const COPY_DECK: Record<BlockedReason, BlockedCopy> = {
  CG_ROUTE_POOL_MISMATCH: {
    whatFailed: "A route pool could not be verified against CoinGecko.",
    whyItMatters: "The route may include an unverified or spoofed pool.",
    safeNextAction: "Start over with a fresh quote.",
  },
  CG_POOL_FIELD_MISSING: {
    whatFailed: "A required liquidity-pool field was missing from the market data.",
    whyItMatters: "Without it the route cannot be verified.",
    safeNextAction: "Start over with a fresh quote.",
  },
  CG_POOL_FIELD_INVALID: {
    whatFailed: "A liquidity-pool field had an impossible value.",
    whyItMatters: "The route data cannot be trusted.",
    safeNextAction: "Start over with a fresh quote.",
  },
  CG_INSUFFICIENT_LIQUIDITY: {
    whatFailed: "This route does not have enough liquidity at your amount.",
    whyItMatters: "The price cannot be trusted at this size.",
    safeNextAction: "Try a smaller amount, or refresh later.",
  },
  CG_STALE_TRADE: {
    whatFailed: "No verified {variant} trade in the last 24 hours on the route's pool.",
    whyItMatters: "Without recent trading evidence, the quoted price cannot be trusted.",
    safeNextAction: "Refresh later, or compare at a smaller amount.",
  },
  CG_IDENTITY_CONFLICT: {
    whatFailed: "Two sources disagree about this token's identity.",
    whyItMatters: "Ending up with the wrong token is the main risk this check prevents.",
    safeNextAction: "Review the issuer's official documentation.",
  },
  CG_PROVIDER_UNAVAILABLE: {
    whatFailed: "A market-data provider is not responding.",
    whyItMatters: "Without it, a verified comparison is impossible.",
    safeNextAction: "Try again in a few minutes.",
  },
  ONCHAIN_PAUSED: {
    whatFailed: "Transfers of {variant} are paused onchain right now.",
    whyItMatters: "Even a valid quote cannot execute while the pause is active.",
    safeNextAction: "Check back after the issuer lifts the pause.",
  },
  TRANSFER_HOOK_FAILED: {
    whatFailed: "The token's transfer hook rejected the simulated route.",
    whyItMatters: "The route may fail onchain even though it looks valid.",
    safeNextAction: "Check back later, or review the issuer terms.",
  },
  FUNDED_TAKER_INSUFFICIENT: {
    whatFailed: "The demo taker does not have enough USDC or SOL.",
    whyItMatters: "The preview must reflect real balances, not an assumed wallet.",
    safeNextAction: "Review the required amounts below.",
  },
  SESSION_UNKNOWN: {
    whatFailed: "The market calendar is unavailable.",
    whyItMatters: "Without the calendar, the market state cannot be known.",
    safeNextAction: "Try again when the calendar is back.",
  },
  QUOTE_EXPIRED: {
    whatFailed: "The quote has expired.",
    whyItMatters: "Expired prices no longer reflect the market.",
    safeNextAction: "Refresh for a new quote.",
  },
  BLOCKHASH_EXPIRED: {
    whatFailed: "The transaction's validity window has passed.",
    whyItMatters: "An old transaction can no longer be used.",
    safeNextAction: "Refresh to build a fresh transaction.",
  },
  SPOOFED_MINT: {
    whatFailed: "The selected token does not match the verified issuer asset.",
    whyItMatters: "Imitation tokens are a real risk.",
    safeNextAction: "Check the official mint shown below.",
  },
  STALE_REFERENCE: {
    whatFailed: "The share reference price is too old to use.",
    whyItMatters: "A premium computed from it would be misleading.",
    safeNextAction: "Refresh, or review the last close below.",
  },
  ROUTER_MISMATCH: {
    whatFailed: "The preview route differs from the quoted route.",
    whyItMatters: "The receipt numbers would not match the transaction.",
    safeNextAction: "Start over with a fresh quote.",
  },
  SIMULATION_FAILED: {
    whatFailed: "The simulated transaction did not run cleanly.",
    whyItMatters: "Something in the route is not executable as shown.",
    safeNextAction: "Start over, or review the issuer terms.",
  },
  MULTIPLIER_CONFLICT: {
    whatFailed: "Two sources disagree about the token's share multiplier.",
    whyItMatters: "Your unit math could be wrong by the disagreement.",
    safeNextAction: "Check back after the issuer resolves it.",
  },
  UNSUPPORTED_ASSET: {
    whatFailed: "This asset is not in the verified catalogue.",
    whyItMatters: "Only verified assets get the full checks.",
    safeNextAction: "Choose one of the verified assets shown.",
  },
  REGION_DISABLED: {
    whatFailed: "Preview is disabled for your declared region.",
    whyItMatters: "The issuer restricts this token in your region; comparison stays available.",
    safeNextAction: "Review the issuer's official restriction lists.",
  },
};

/** Fallback entry for any reason rendered without a deck mapping. */
export const COPY_FALLBACK: BlockedCopy = {
  whatFailed: "This check could not be completed.",
  whyItMatters: "Without it, StockSense cannot give you a verified answer.",
  safeNextAction: "Refresh, or review the issuer terms.",
};

/**
 * The five risk-group texts (SPEC-UIUX §5.2), verbatim, in §5.2 order;
 * consumed by the risks composer.
 */
export const RISK_GROUP_TEXTS = Object.freeze([
  "You would own a token, not a {issuer-name} share of {ticker}. It does not give you voting rights or direct ownership of the company.",
  "The token's value depends on the issuer ({issuer-name}) and its custody arrangements. If the issuer has problems, the token can be affected.",
  "Selling onchain needs liquidity. Primary redemption may require issuer onboarding, KYC/AML approval, whitelisted wallets, minimums, and issuer availability.",
  "Dividends, splits, and administrative changes can change your token's units and prices, and trading can pause around them.",
  "The share market may be closed while the token trades. Off-hours spreads and limits change. Regional rules may prohibit you from acquiring or redeeming this token — StockSense cannot approve your access.",
] as const);

export type RiskGroupText = (typeof RISK_GROUP_TEXTS)[number];
