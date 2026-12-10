import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { describe, expect, it, vi } from "vitest";

import { BlockedReceiptView } from "@/components/blocked/blocked-receipt-view";
import { POOL_AMM_KEY } from "@/lib/contracts/fixtures";
import { COPY_DECK, UI_STRINGS } from "@/lib/copy/deck";

import type { BlockedReceipt } from "@/lib/contracts/blocked";

const CTX = { variant: "NVDAx", ticker: "NVDA" };

function blockedReceipt(
  reason: keyof typeof COPY_DECK,
  detail: Record<string, unknown>,
): BlockedReceipt {
  const deck = COPY_DECK[reason];
  return {
    status: "blocked",
    reason,
    explanation: `${deck.whatFailed} ${deck.whyItMatters}`,
    safeNextAction: deck.safeNextAction,
    detail,
    asOf: "2026-12-02T15:30:12Z",
  };
}

const STALE_TRADE = blockedReceipt("CG_STALE_TRADE", {
  hopIndex: 0,
  ammKey: POOL_AMM_KEY,
  blockTimestamp: "2026-12-01T14:02:11Z",
  qualifyingCount: 0,
  anomalousExcluded: 2,
  futureExcluded: 1,
  invalidExcluded: 0,
});

describe("BlockedReceiptView three-part deck copy", () => {
  it("renders the formatted deck copy for a CG_STALE_TRADE receipt and the newest trade timestamp from detail", () => {
    const { container } = render(<BlockedReceiptView receipt={STALE_TRADE} ctx={CTX} />);

    // The canonical §5 state name rides the rendered block (Task 43 map).
    expect(
      container.querySelector('[data-slot="blocked-receipt-view"]'),
    ).toHaveAttribute("data-state", "cg-stale-trade");

    expect(
      screen.getByText("No verified NVDAx trade in the last 24 hours on the route's pool."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Without recent trading evidence, the quoted price cannot be trusted."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: COPY_DECK.CG_STALE_TRADE.safeNextAction,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("2026-12-01T14:02:11Z")).toBeInTheDocument();
  });

  it("renders exactly one button, labeled the deck's safe next action", () => {
    render(<BlockedReceiptView receipt={STALE_TRADE} ctx={CTX} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent(COPY_DECK.CG_STALE_TRADE.safeNextAction);
  });

  it("calls the safe-next-action handler when the button is pressed", () => {
    const onSafeNextAction = vi.fn();
    render(<BlockedReceiptView receipt={STALE_TRADE} ctx={CTX} onSafeNextAction={onSafeNextAction} />);

    screen.getByRole("button").click();
    expect(onSafeNextAction).toHaveBeenCalledOnce();
  });
});

describe("BlockedReceiptView verbatim detail fields", () => {
  it("renders detail.ammKey verbatim", () => {
    render(
      <BlockedReceiptView
        receipt={blockedReceipt("CG_ROUTE_POOL_MISMATCH", { hopIndex: 0, ammKey: POOL_AMM_KEY })}
        ctx={CTX}
      />,
    );

    expect(screen.getByText(POOL_AMM_KEY)).toBeInTheDocument();
  });

  it("renders actual and required balances verbatim for FUNDED_TAKER_INSUFFICIENT", () => {
    render(
      <BlockedReceiptView
        receipt={
          blockedReceipt("FUNDED_TAKER_INSUFFICIENT", {
            actualUsdc: "150000000",
            requiredUsdc: "101000000",
            actualSolLamports: "100000000",
            requiredSolLamports: "10523440",
          })
        }
        ctx={CTX}
      />,
    );

    expect(screen.getByText("150000000")).toBeInTheDocument();
    expect(screen.getByText("101000000")).toBeInTheDocument();
    expect(screen.getByText("100000000")).toBeInTheDocument();
    expect(screen.getByText("10523440")).toBeInTheDocument();
  });

  it("renders both multiplier values for MULTIPLIER_CONFLICT, each with its provider badge adjacent", () => {
    const renderResult = render(
      <BlockedReceiptView
        receipt={
          blockedReceipt("MULTIPLIER_CONFLICT", {
            apiValue: "0.0100000000",
            onchainValue: "4",
          })
        }
        ctx={CTX}
      />,
    );
    expect(screen.getByText("0.0100000000")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();

    // SPEC-UIUX §7: both values are provider-derived numbers — xStocks for
    // the API multiplier, Solana RPC for the onchain scaled-UI multiplier.
    const { container } = renderResult;
    const badges = [...container.querySelectorAll('[data-slot="data-source-badge"]')];
    expect(badges).toHaveLength(2);
    expect(badges[0]).toHaveAttribute("data-provider", "xstocks");
    expect(badges[1]).toHaveAttribute("data-provider", "solana");
  });

  it("scan: every provider-derived detail number on the conflict view carries its badge adjacent", () => {
    const { container } = render(
      <BlockedReceiptView
        receipt={
          blockedReceipt("MULTIPLIER_CONFLICT", {
            apiValue: "1.0028200945446666",
            onchainValue: "1.001701196801074",
            sources: [
              "public/assets/NVDAx/multiplier?network=Solana",
              "getAccountInfo(mint, jsonParsed)",
            ],
          })
        }
        ctx={CTX}
      />,
    );

    // Scan contract (SPEC-UIUX §7): each badged detail value renders inside
    // the same dd as its badge — no provider-derived number without one.
    const badged = container.querySelectorAll("dd[data-has-badge]");
    expect(badged).toHaveLength(2);
    for (const dd of badged) {
      expect(dd.querySelector('[data-slot="data-source-badge"]')).not.toBeNull();
    }

    // Redaction invariant: rendered provenance endpoints carry no query
    // strings, and the real symbol rides the path segment.
    const dl = container.querySelector("dl")!;
    expect(dl.textContent).toContain("public/assets/NVDAx/multiplier");
    expect(dl.textContent).not.toContain("network=Solana");
    expect(dl.textContent).not.toContain("unknown");
  });

  it("renders STALE_REFERENCE's detail.reference as the last close with the IEX-only label, not as a dumped object", () => {
    render(
      <BlockedReceiptView
        receipt={
          blockedReceipt("STALE_REFERENCE", {
            reference: {
              mid: 180.62,
              lastClose: 180.25,
              lastCloseSource: "dailyBar.c",
              feed: "iex",
            },
            quoteAgeMs: null,
            referenceReason: "no daily bar matches the Day-1 verified session for this symbol",
          })
        }
        ctx={CTX}
      />,
    );

    expect(screen.getByText(UI_STRINGS.lastCloseLabel)).toBeInTheDocument();
    expect(screen.getByText("180.25")).toBeInTheDocument();
    expect(screen.getByText(UI_STRINGS.blockedView.detailLabels.referenceReason)).toBeInTheDocument();
    expect(screen.getByText("no daily bar matches the Day-1 verified session for this symbol")).toBeInTheDocument();
    expect(screen.queryByText(/mid/)).not.toBeInTheDocument();
  });

  it("renders no detail list when the receipt carries no detail fields", () => {
    render(<BlockedReceiptView receipt={blockedReceipt("QUOTE_EXPIRED", {})} ctx={CTX} />);

    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: COPY_DECK.QUOTE_EXPIRED.safeNextAction }),
    ).toBeInTheDocument();
  });
});

describe("BlockedReceiptView accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(<BlockedReceiptView receipt={STALE_TRADE} ctx={CTX} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has no axe violations without detail fields", async () => {
    const { container } = render(
      <BlockedReceiptView receipt={blockedReceipt("QUOTE_EXPIRED", {})} ctx={CTX} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
