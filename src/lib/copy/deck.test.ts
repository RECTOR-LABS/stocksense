import { describe, expect, it } from "vitest";

import * as blockedCopy from "./blocked-copy";
import { COPY_DECK, RISK_GROUP_TEXTS } from "./blocked-copy";
import { formatCopy, UI_STRINGS } from "./deck";
import { BadgeProviderSchema } from "../contracts/entities";

/**
 * deck.ts is a re-export shell over Task 2's blocked-copy module plus the
 * UI_STRINGS inventory (SPEC-UIUX §3/§4/§5/§6/§13). These tests pin: one
 * source of truth, the banned-words floor over every string in the deck,
 * and formatCopy's asset-generic placeholder contract (§5.1).
 */

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(collectStrings);
}

const DECK_STRINGS: string[] = [
  ...Object.values(COPY_DECK).flatMap((entry) => [
    entry.whatFailed,
    entry.whyItMatters,
    entry.safeNextAction,
  ]),
  blockedCopy.COPY_FALLBACK.whatFailed,
  blockedCopy.COPY_FALLBACK.whyItMatters,
  blockedCopy.COPY_FALLBACK.safeNextAction,
  ...RISK_GROUP_TEXTS,
];

const UI_STRINGS_FLAT = collectStrings(UI_STRINGS);

describe("deck re-exports the shared blocked-copy module", () => {
  it("re-exports the very same COPY_DECK object (one source of truth)", () => {
    expect(blockedCopy.COPY_DECK).toBeDefined();
    expect(COPY_DECK).toBe(blockedCopy.COPY_DECK);
  });

  it("re-exports the very same RISK_GROUP_TEXTS object", () => {
    expect(RISK_GROUP_TEXTS).toBe(blockedCopy.RISK_GROUP_TEXTS);
  });
});

describe("banned-words scan (deck + UI strings)", () => {
  // SPEC-UIUX §5.1, as pinned by the task brief's Step 1.
  const BANNED_PATTERN =
    /\b(buy now|safe( buy)?|best|recommended|guaranteed|scored?|cheap)\b/i;
  const CLAIM_PATTERN = /\b(you are|you're)\s+(approved|eligible)\b/i;

  // "buy" is sanctioned only inside these exact phrases:
  // - "all-in buy premium" — the §6 metric name (brief-pinned whitelist).
  // - "reliable buy price" — the §3.2 NVDAon branch copy, which §5.5 pins
  //   verbatim ("exact, §3.2"); the deck carries spec-verbatim copy and may
  //   not reword it (SPEC-UIUX §5.4: "The UI may not improvise copy").
  const SANCTIONED_BUY_PHRASES = ["all-in buy premium", "reliable buy price"];

  // Placeholders the copy may use (§5.1 parameterization plus the §6
  // summary frames' display slots; formatCopy substitutes exactly these).
  const KNOWN_PLACEHOLDERS: Record<string, true> = {
    variant: true,
    ticker: true,
    "issuer-name": true,
    "amount-usd": true,
    "usdc-input": true,
    "network-fee": true,
    "total-outlay": true,
    "premium-pct": true,
    "session-label": true,
    "reference-time": true,
    "quote-time": true,
  };

  const allStrings = [...DECK_STRINGS, ...UI_STRINGS_FLAT];

  it("scans a substantial string inventory", () => {
    expect(DECK_STRINGS.length).toBeGreaterThan(60);
    expect(UI_STRINGS_FLAT.length).toBeGreaterThan(20);
    for (const text of allStrings) {
      expect(typeof text).toBe("string");
    }
  });

  it("contains no banned sales words", () => {
    for (const text of allStrings) {
      expect(BANNED_PATTERN.test(text), `banned word in: ${text}`).toBe(false);
    }
  });

  it("contains no approved/eligible user claims", () => {
    for (const text of allStrings) {
      expect(CLAIM_PATTERN.test(text), `user claim in: ${text}`).toBe(false);
    }
  });

  it('uses "buy" only inside the sanctioned phrases', () => {
    for (const text of allStrings) {
      const stripped = SANCTIONED_BUY_PHRASES.reduce(
        (t, phrase) => t.replaceAll(phrase, ""),
        text,
      );
      expect(/\bbuy\b/i.test(stripped), `"buy" outside sanctioned phrases in: ${text}`).toBe(
        false,
      );
    }
  });

  it("carries only known placeholders (unknown ones would render visibly)", () => {
    for (const text of allStrings) {
      const names = [...text.matchAll(/\{([a-z-]+)\}/g)].map((m) => m[1]);
      for (const name of names) {
        expect(
          KNOWN_PLACEHOLDERS[name] === true,
          `unknown placeholder {${name}} in: ${text}`,
        ).toBe(true);
      }
    }
  });

  it("has no empty strings", () => {
    for (const text of allStrings) {
      expect(text.trim().length, `empty string in inventory`).toBeGreaterThan(0);
    }
  });
});

describe("pinned UI strings (SPEC-UIUX verbatim)", () => {
  it("pins the entry headline and issuer explanation (SPEC-FE §5)", () => {
    expect(UI_STRINGS.entryHeadline).toBe("What would you like to understand?");
    expect(UI_STRINGS.issuerExplanation).toBe(
      "Several issuers can create tokens linked to the same stock. They are different assets with different prices and exit rules.",
    );
  });

  it("pins the fixed button labels (§5.5 exact)", () => {
    expect(UI_STRINGS.reviewIssuerTerms).toBe("Review issuer terms");
    expect(UI_STRINGS.previewUnsignedTransaction).toBe("Preview unsigned transaction");
    expect(UI_STRINGS.doNothing).toBe("Do nothing");
  });

  it("pins the preview closing statement (§5.5 exact)", () => {
    expect(UI_STRINGS.nothingSignedOrSent).toBe("Nothing has been signed or sent.");
  });

  it("pins the funded-taker copy (§5.5 exact)", () => {
    expect(UI_STRINGS.fundedTakerNotice).toBe(
      "This preview uses a public demo address. StockSense never asks for private keys and nothing is signed or sent.",
    );
  });

  it("pins the NVDAon branch copy (§3.2 exact)", () => {
    expect(UI_STRINGS.nvdaonQuoteUnavailable).toBe(
      "Ondo's price is quote-driven. Pool prices are not a reliable buy price. Get a quote in the issuer app; StockSense cannot compare this route yet.",
    );
  });

  it("pins the non-advisory notice (§5.3 verbatim)", () => {
    expect(UI_STRINGS.nonAdvisoryNotice).toBe(
      "StockSense provides an informational comparison and non-broadcast simulation, not investment, legal, or tax advice. A tokenized stock is not a share. Premiums, discounts, and impact estimates are not profit forecasts. You are responsible for reviewing issuer terms and local eligibility.",
    );
  });

  it("pins the app-calculated tag and diagnostic label (§6)", () => {
    expect(UI_STRINGS.appCalculatedTag).toBe("app-calculated");
    expect(UI_STRINGS.diagnosticLabel).toBe(
      "diagnostic — already included in the total above; not added again",
    );
  });

  it("pins the lastClose label phrasing (§5.1)", () => {
    expect(UI_STRINGS.lastCloseLabel).toBe("previous close (IEX only)");
  });

  it("pins the closed-session banner text (SPEC-FE §5 session-closed contract)", () => {
    expect(UI_STRINGS.sessionBanners.closed).toBe(
      "Share market closed; token may still trade",
    );
  });

  it("pins the control labels quoted in SPEC-UIUX §4/§13", () => {
    expect(UI_STRINGS.understandAsset).toBe("Understand {ticker}");
    expect(UI_STRINGS.compareQuote).toBe("Compare quote");
    expect(UI_STRINGS.seeRisks).toBe("See risks");
    expect(UI_STRINGS.continueToReceipt).toBe("Continue to receipt");
    expect(UI_STRINGS.startOver).toBe("Start over");
    expect(UI_STRINGS.refresh).toBe("Refresh");
    expect(UI_STRINGS.rerunAnalysis).toBe("Re-run analysis");
    expect(UI_STRINGS.openIssuerApp).toBe("Open issuer app");
  });

  it("carries a display name for exactly the BadgeProvider union", () => {
    expect([...Object.keys(UI_STRINGS.providerNames)].sort()).toEqual(
      [...BadgeProviderSchema.options].sort(),
    );
    expect(UI_STRINGS.providerNames.xstocks).toBe("xStocks");
    expect(UI_STRINGS.providerNames.geckoterminal).toBe("GeckoTerminal");
    expect(UI_STRINGS.providerNames.solana).toBe("Solana");
  });

  it("carries the provenance source link label and queue skeleton copy", () => {
    expect(UI_STRINGS.sourceLink).toBe("Source");
    expect(UI_STRINGS.queueSkeleton).toBe("checking route pools…");
  });

  it("carries the session and warning banner texts", () => {
    expect(UI_STRINGS.sessionBanners.preMarket).toContain("Pre-market session");
    expect(UI_STRINGS.sessionBanners.afterHours).toContain("After-hours session");
    expect(UI_STRINGS.staleBanner).toContain("Signal stale");
    expect(UI_STRINGS.haltVsPauseWarning).toContain("not an onchain pause");
  });

  it("pins the single-issuer statement (no issuer-name conflation) and the learn-more label", () => {
    expect(UI_STRINGS.singleIssuer).toBe(
      "StockSense could not verify a second issuer for {ticker}. Only one issuer is verified, so there is nothing to compare it against yet.",
    );
    expect(UI_STRINGS.learnMore).toBe("Learn more");
  });

  it("renders the single-issuer statement for a real ticker", () => {
    expect(formatCopy(UI_STRINGS.singleIssuer, { ticker: "TSLA" })).toBe(
      "StockSense could not verify a second issuer for TSLA. Only one issuer is verified, so there is nothing to compare it against yet.",
    );
  });
});

describe("formatCopy", () => {
  const CTX = { variant: "NVDAx", ticker: "NVDA", issuerName: "NVIDIA" };

  it("substitutes {variant}, {ticker}, and {issuer-name} (§5.1 pattern)", () => {
    expect(formatCopy("a {issuer-name} share of {ticker}", CTX)).toBe(
      "a NVIDIA share of NVDA",
    );
    expect(formatCopy("Transfers of {variant} are paused onchain right now.", CTX)).toBe(
      "Transfers of NVDAx are paused onchain right now.",
    );
  });

  it("renders the §5.4 CG_STALE_TRADE example verbatim for NVDAx", () => {
    expect(formatCopy(COPY_DECK.CG_STALE_TRADE.whatFailed, { variant: "NVDAx" })).toBe(
      "No verified NVDAx trade in the last 24 hours on the route's pool.",
    );
  });

  it("leaves unknown placeholders visible, never swallowed", () => {
    expect(formatCopy("Hello {weight} world", CTX)).toBe("Hello {weight} world");
  });

  it("leaves known placeholders visible when the context field is missing", () => {
    expect(formatCopy("{ticker} quote", {})).toBe("{ticker} quote");
  });

  it("replaces every occurrence of a repeated token", () => {
    expect(formatCopy("a {ticker} and another {ticker}", { ticker: "TSLA" })).toBe(
      "a TSLA and another TSLA",
    );
  });

  it("formats every part of a CopyEntry and never mutates the deck entry", () => {
    const before = JSON.stringify(COPY_DECK.CG_STALE_TRADE);
    const formatted = formatCopy(COPY_DECK.CG_STALE_TRADE, CTX);
    expect(formatted).toEqual({
      whatFailed: "No verified NVDAx trade in the last 24 hours on the route's pool.",
      whyItMatters: "Without recent trading evidence, the quoted price cannot be trusted.",
      safeNextAction: "Refresh later, or compare at a smaller amount.",
    });
    expect(JSON.stringify(COPY_DECK.CG_STALE_TRADE)).toBe(before);
  });

  it("formats risk-group texts asset-generically", () => {
    expect(formatCopy(RISK_GROUP_TEXTS[0], CTX)).toBe(
      "You would own a token, not a NVIDIA share of NVDA. It does not give you voting rights or direct ownership of the company.",
    );
  });
});
