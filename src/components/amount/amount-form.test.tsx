import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { AmountForm } from "@/components/amount/amount-form";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import { FIXTURE_OK_NVDA, SESSION_OK_NVDA } from "@/lib/contracts/fixtures";
import type { Receipt } from "@/lib/contracts/receipt";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { UI_STRINGS } from "@/lib/copy/deck";
import { markReceiptFlowForTest, resetReceiptFlowForTest } from "@/lib/state/use-receipt";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

/** PRE_MARKET-shaped receipt: the recorded fixture with its session overridden. */
const PRE_MARKET_RECEIPT: Receipt = {
  ...FIXTURE_OK_NVDA,
  session: { ...SESSION_OK_NVDA, state: "PRE_MARKET" },
  reference: {
    ...FIXTURE_OK_NVDA.reference,
    session: { ...SESSION_OK_NVDA, state: "PRE_MARKET" },
  },
};

/**
 * STALE_REFERENCE as the REGULAR pipeline path emits it (Task 15's pinned
 * payload): the full reference snapshot rides in `detail.reference`, with
 * quote age and last good update beside it.
 */
const STALE_REFERENCE: BlockedReceipt = {
  status: "blocked",
  reason: "STALE_REFERENCE",
  explanation:
    "The IEX reference quote is missing, one-sided, or older than 15 seconds; no current premium is computed and the last close is offered separately.",
  safeNextAction: COPY_DECK.STALE_REFERENCE.safeNextAction,
  detail: {
    reference: FIXTURE_OK_NVDA.reference,
    quoteAgeMs: 42000,
    lastGoodUpdate: "2026-12-02T15:29:52Z",
  },
  asOf: "2026-12-02T15:31:00Z",
};

function stubFetch(status: number, body: unknown) {
  const spy = vi.fn<
    (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  >(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

beforeEach(() => {
  navState.push.mockClear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  resetReceiptFlowForTest();
  useShellStore.setState({
    stage: "analyzing",
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
});

function renderOkNvda() {
  stubFetch(200, FIXTURE_OK_NVDA);
  markReceiptFlowForTest("NVDA", 100);
  useShellStore.getState().setReceipt(FIXTURE_OK_NVDA);
  return render(<AmountForm />);
}

it("test no second total on receipt surfaces: one additive total, non-additive diagnostics", () => {
  const { container } = renderOkNvda();

  // One additive pair on the whole surface: the outlay the summary names.
  // Whole-surface occurrence count — the "no second total" scanner.
  expect(container.textContent.split("$101.60").length - 1).toBe(1);

  const diagnostics = container.querySelector('[data-slot="diagnostics"]');
  expect(diagnostics).not.toBeNull();
  expect(diagnostics).toHaveTextContent(UI_STRINGS.diagnosticLabel);
  expect(diagnostics).toHaveTextContent("+0.04%");
  expect(diagnostics).toHaveTextContent("$0.01");
  // Nothing inside the diagnostics section sums diagnostics onto the total.
  expect(diagnostics!.textContent).not.toContain("101.6");
});

it("leads with the summary sentence and follows it with the premium badge", () => {
  const { container } = renderOkNvda();

  const summary = screen.getByText(/For \$100 of NVDA reference exposure/);
  expect(summary).toHaveTextContent("$101.20");
  expect(summary).toHaveTextContent("$0.40");
  expect(
    screen.getByText(
      "Reference: IEX ask, Regular session, 15:29:52 UTC; token quote: 15:30:00 UTC.",
    ),
  ).toBeTruthy();

  const diagnostics = container.querySelector('[data-slot="diagnostics"]')!;
  expect(
    summary.compareDocumentPosition(diagnostics) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  // The all-in premium badge carries the sign as text, never color alone
  // (the sentence names it too, asserted above via the summary text).
  const badge = screen.getByText("+1.60%");
  expect(badge.getAttribute("data-slot")).toBe("premium-delta-badge");
  expect(
    screen.getByText(UI_STRINGS.amount.allInPremiumLabel),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: UI_STRINGS.seeRisks }),
  ).toBeTruthy();
});

it("rejects 0, -5, abc, and 100.001 with a described validation message", async () => {
  const user = userEvent.setup();
  renderOkNvda();
  const input = screen.getByLabelText(UI_STRINGS.amount.amountLabel);

  for (const bad of ["0", "-5", "abc", "100.001"]) {
    await user.clear(input);
    await user.type(input, bad);
    await user.keyboard("{Enter}");

    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const message = document.getElementById(describedBy!);
    expect(message).toHaveTextContent(UI_STRINGS.amount.amountInvalid);
    expect(input).toHaveAttribute("aria-invalid", "true");
  }

  // A valid amount clears the error and commits to the flow.
  await user.clear(input);
  await user.type(input, "150");
  await user.keyboard("{Enter}");
  expect(input).not.toHaveAttribute("aria-invalid");
  expect(useShellStore.getState().amountUsd).toBe(150);
});

it("re-runs the flow exactly once per committed amount change, never while typing", async () => {
  const user = userEvent.setup();
  const spy = stubFetch(200, FIXTURE_OK_NVDA);
  useShellStore.getState().setReceipt(FIXTURE_OK_NVDA);
  render(<AmountForm />);

  // The mount's single flow fetch (SPEC-FE §9: one fetch per flow).
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));

  const input = screen.getByLabelText(UI_STRINGS.amount.amountLabel);
  await user.clear(input);
  await user.type(input, "150");
  expect(spy).toHaveBeenCalledTimes(1);

  await user.keyboard("{Enter}");
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
  expect(useShellStore.getState().amountUsd).toBe(150);

  // The form returns once the re-run resolves; re-committing the same
  // amount is a no-op.
  const restored = await screen.findByLabelText(UI_STRINGS.amount.amountLabel);
  await user.clear(restored);
  await user.type(restored, "150");
  await user.keyboard("{Enter}");
  expect(spy).toHaveBeenCalledTimes(2);
});

it("renders the pre-market session banner and the IEX-only reference label inline", () => {
  markReceiptFlowForTest("NVDA", 100);
  useShellStore.getState().setReceipt(PRE_MARKET_RECEIPT);
  const { container } = render(<AmountForm />);

  expect(screen.getByText(UI_STRINGS.sessionBanners.preMarket)).toBeTruthy();
  const pill = container.querySelector('[data-slot="session-pill"]');
  expect(pill).not.toBeNull();
  expect(pill).toHaveAttribute("data-state", "PRE_MARKET");
  expect(screen.getByText(UI_STRINGS.lastCloseLabel)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.attributionText.alpaca)).toBeTruthy();
});

it("renders the stale-reference state: session pill, last close with IEX label and bar date, and the stale banner replacing the premium", () => {
  markReceiptFlowForTest("NVDA", 100);
  useShellStore.getState().setReceipt(STALE_REFERENCE);
  const { container } = render(<AmountForm />);

  const pill = container.querySelector('[data-slot="session-pill"]');
  expect(pill).not.toBeNull();
  expect(pill).toHaveAttribute("data-state", "REGULAR");

  expect(screen.getByText(UI_STRINGS.staleBanner)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.lastCloseLabel)).toBeTruthy();
  expect(screen.getByText("$181.90")).toBeTruthy();
  expect(
    screen.getByText(
      `${UI_STRINGS.amount.lastCloseBarDateLabel} ${FIXTURE_OK_NVDA.reference.lastCloseBarDate}`,
    ),
  ).toBeTruthy();
  expect(screen.getByText(FIXTURE_OK_NVDA.reference.lastCloseSemantics)).toBeTruthy();
  expect(screen.getByText(COPY_DECK.STALE_REFERENCE.whatFailed)).toBeTruthy();

  // SPEC-FE §5 stale-reference row: exact quote age and last successful
  // update render beside the last close (deck labels, verbatim values).
  expect(screen.getByText(UI_STRINGS.blockedView.detailLabels.quoteAgeMs)).toBeTruthy();
  expect(screen.getByText("42000")).toBeTruthy();
  expect(
    screen.getByText(UI_STRINGS.blockedView.detailLabels.lastGoodUpdate),
  ).toBeTruthy();
  expect(screen.getByText(STALE_REFERENCE.detail.lastGoodUpdate as string)).toBeTruthy();

  // The premium is replaced: no outlay sentence, no diagnostics, no forward CTA.
  expect(screen.queryByText(/For \$100 of NVDA/)).toBeNull();
  expect(container.querySelector('[data-slot="diagnostics"]')).toBeNull();
  expect(screen.queryByRole("button", { name: UI_STRINGS.seeRisks })).toBeNull();

  // The pinned safe action stays: Refresh.
  expect(screen.getByRole("button", { name: UI_STRINGS.refresh })).toBeTruthy();
});

it("renders queue-aware skeleton copy with attribution while the flow is checking route pools", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  const { container } = render(<AmountForm />);

  expect(screen.getByText(UI_STRINGS.queueSkeleton)).toBeTruthy();
  expect(
    container.querySelectorAll('[data-slot="data-source-badge"]').length,
  ).toBeGreaterThan(0);
  expect(
    container.querySelectorAll('[data-slot="skeleton"]').length,
  ).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: UI_STRINGS.seeRisks })).toBeNull();
});

it("renders the transport-error state with honest copy and the one-call Refresh retry", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("network down"))));
  const { container } = render(<AmountForm />);

  await waitFor(() =>
    expect(screen.getByRole("button", { name: UI_STRINGS.refresh })).toBeTruthy(),
  );
  // The named transport-error state: generic honest copy, never a domain block.
  const transport = container.querySelector('[data-slot="transport-error"]');
  expect(transport).not.toBeNull();
  expect(transport).toHaveAttribute("data-state", "transport-error");
  expect(screen.getByText(UI_STRINGS.transportError.heading)).toBeTruthy();
  // No queue copy: nothing is being checked right now.
  expect(screen.queryByText(UI_STRINGS.queueSkeleton)).toBeNull();
  // The amount form stays available for a fresh run with a different amount.
  expect(screen.getByLabelText(UI_STRINGS.amount.amountLabel)).toBeTruthy();
});

it("renders the idle no-receipt state with Refresh on a remounted analyzing page", () => {
  // A failed flow leaves the module-scoped flow key set (§9 session
  // boundary): the remount stays idle — no refetch, no transport copy —
  // and Refresh stays the one sanctioned retry.
  markReceiptFlowForTest("NVDA", 100);
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  const { container } = render(<AmountForm />);

  expect(screen.queryByText(UI_STRINGS.transportError.heading)).toBeNull();
  expect(screen.queryByText(UI_STRINGS.queueSkeleton)).toBeNull();
  expect(screen.getByRole("button", { name: UI_STRINGS.refresh })).toBeTruthy();
  expect(
    container.querySelectorAll('[data-slot="skeleton"]').length,
  ).toBeGreaterThan(0);
});

it("is axe-clean on the loaded amount screen", async () => {
  const { container } = renderOkNvda();
  const results = await axe(container);
  expect(results).toHaveNoViolations();
});

it("is axe-clean on the stale-reference state", async () => {
  markReceiptFlowForTest("NVDA", 100);
  useShellStore.getState().setReceipt(STALE_REFERENCE);
  const { container } = render(<AmountForm />);
  const results = await axe(container);
  expect(results).toHaveNoViolations();
});
