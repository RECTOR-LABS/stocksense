import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { ReceiptScreen } from "@/components/receipt/receipt-hero";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import { FIXTURE_OK_NVDA } from "@/lib/contracts/fixtures";
import type { Receipt } from "@/lib/contracts/receipt";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { UI_STRINGS } from "@/lib/copy/deck";
import { resetReceiptFlowForTest } from "@/lib/state/use-receipt";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

const toastState = vi.hoisted(() => ({ promise: vi.fn() }));

vi.mock("sonner", () => ({ toast: { promise: toastState.promise } }));

/** Honest domain-failure fixture: a 200 BlockedReceipt, never a fabricated pass. */
const BLOCKED: BlockedReceipt = {
  status: "blocked",
  reason: "UNSUPPORTED_ASSET",
  explanation: COPY_DECK.UNSUPPORTED_ASSET.whyItMatters,
  safeNextAction: COPY_DECK.UNSUPPORTED_ASSET.safeNextAction,
  detail: {},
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

/** The app-shell viewport seam (compare-test stub shape): the two widths axe runs under. */
function stubMatchMedia(matches: Record<string, boolean> = {}) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: matches[query] ?? false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

const DESKTOP_QUERY = "(min-width: 48rem)";

/**
 * Non-expired twin for tests whose subject is not expiry: the Task 44
 * policy renders stale states for expired receipts, so those pins must
 * observe the receipt's normal (fresh) rendering contract.
 */
const FRESH_OK_NVDA: Receipt = {
  ...FIXTURE_OK_NVDA,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
};

beforeEach(() => {
  navState.push.mockClear();
  toastState.promise.mockClear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  stubMatchMedia({ [DESKTOP_QUERY]: true });
  resetReceiptFlowForTest();
  useShellStore.setState({
    stage: "receipt",
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
});

function renderOkNvda(receipt: Receipt = FIXTURE_OK_NVDA) {
  const spy = vi.fn<
    (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  >(async () => {
    throw new Error("no screen may re-run the pipeline");
  });
  vi.stubGlobal("fetch", spy);
  useShellStore.getState().setReceipt(receipt);
  return render(<ReceiptScreen />);
}

it("renders the stored receipt without refetching — no screen re-runs the pipeline", () => {
  const spy = stubFetch(200, FIXTURE_OK_NVDA);
  useShellStore.getState().setReceipt(FIXTURE_OK_NVDA);
  render(<ReceiptScreen />);

  expect(spy).not.toHaveBeenCalled();
  expect(screen.getByText("$101.60")).toBeTruthy();
});

it("renders the formatted total-cash-outlay headline and the signed premium delta badge", () => {
  const { container } = renderOkNvda();

  const headline = container.querySelector('[data-slot="receipt-headline"]');
  expect(headline).not.toBeNull();
  expect(headline).toHaveTextContent("$101.60");

  // The + sign is text, never color-only. (The provenance table documents
  // the same derivation with full bases — the query is scoped to the badge.)
  const badge = container.querySelector('[data-slot="premium-delta-badge"]');
  expect(badge).toHaveTextContent("+1.60%");
  const hero = container.querySelector('[data-slot="receipt-hero"]');
  expect(hero).toHaveTextContent(UI_STRINGS.amount.allInPremiumLabel);

  // The tokenized-market exposure line names the amount and the variant.
  expect(screen.getByText("For $100 of NVDAx exposure.")).toBeTruthy();
});

it("carries the receipt's warnings inline as status banners", () => {
  const { container } = renderOkNvda(FRESH_OK_NVDA);

  const banners = container.querySelectorAll('[data-slot="inline-banner"]');
  expect(banners.length).toBe(FIXTURE_OK_NVDA.warnings.length);
  expect(screen.getByText(FIXTURE_OK_NVDA.warnings[0]!.message)).toBeTruthy();
});

it("renders provenance rows with a source chip per provider line and every number a NumericField", () => {
  const { container } = renderOkNvda();

  const table = container.querySelector('[data-slot="provenance-table"]');
  expect(table).not.toBeNull();

  const numericFields = [...table!.querySelectorAll('[data-slot="numeric-field"]')];
  // reference value, market price, all-in premium, size impact, platform fee,
  // last-close comparison — the receipt's decision numbers, each its own row.
  expect(numericFields.length).toBe(6);
  expect(table).toHaveTextContent("$182.43");
  expect(table).toHaveTextContent("+0.04%");
  expect(table).toHaveTextContent("$0.01");
  expect(table).toHaveTextContent("+1.71%");

  // Provider-derived lines carry their attribution chip (source chip per line).
  const chips = [...table!.querySelectorAll('[data-slot="data-source-badge"]')];
  expect(chips.length).toBe(4);
  // App-computed ratios carry the app-calculated tag instead — never a provider chip.
  const appTags = [...table!.querySelectorAll('[data-slot="numeric-field-tag"]')];
  expect(appTags.length).toBe(2);
});

it("scan: every rendered number carries its provenance — a sourceRef link or pointer, or the app-calculated tag", () => {
  const { container } = renderOkNvda();

  for (const field of container.querySelectorAll('[data-slot="numeric-field"]')) {
    const link = field.querySelector("a[href]");
    const pointer = field.querySelector('[data-slot="numeric-field-source"]');
    const appTag = field.querySelector('[data-slot="numeric-field-tag"]');
    expect(link ?? pointer ?? appTag).not.toBeNull();
  }

  // The headline number carries its own evidence pointer.
  const headline = container.querySelector('[data-slot="receipt-headline"]');
  expect(
    headline!.querySelector('a[href], [data-slot="numeric-field-source"]'),
  ).not.toBeNull();
});

it("test no second total on receipt surfaces: the outlay total renders exactly once across hero and table", () => {
  const { container } = renderOkNvda();

  // Whole-surface occurrence count — the Task-38 scanner, now on the receipt.
  expect(container.textContent.split("$101.60").length - 1).toBe(1);
});

it("shows the integrity section collapsed with asOf and expiresAt visible outside it", async () => {
  const user = userEvent.setup();
  renderOkNvda();

  // Timestamps are outside the disclosure: visible while it stays collapsed.
  expect(screen.getByText(UI_STRINGS.receipt.computedAtLabel)).toBeTruthy();
  expect(screen.getByText(FIXTURE_OK_NVDA.asOf)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.receipt.quoteExpiresLabel)).toBeTruthy();
  expect(screen.getByText(FIXTURE_OK_NVDA.expiresAt)).toBeTruthy();

  const trigger = screen.getByRole("button", { name: UI_STRINGS.receipt.integrityTrigger });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  // Collapsed: the hashes are not in the document.
  expect(screen.queryByText(FIXTURE_OK_NVDA.contentHash)).toBeNull();
  expect(screen.queryByText(FIXTURE_OK_NVDA.quote.routerSetHash)).toBeNull();

  await user.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText(FIXTURE_OK_NVDA.contentHash)).toBeTruthy();
  expect(screen.getByText(FIXTURE_OK_NVDA.quote.routerSetHash)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.receipt.contentHashLabel)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.receipt.routerSetHashLabel)).toBeTruthy();
});

it("renders the three action buttons with equal prominence and exact labels", async () => {
  const { container } = renderOkNvda(FRESH_OK_NVDA);
  const user = userEvent.setup();

  const preview = screen.getByRole("button", {
    name: UI_STRINGS.previewUnsignedTransaction,
  });
  const terms = screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms });
  const doNothing = screen.getByRole("button", { name: UI_STRINGS.doNothing });

  // Equal weight: the same size classes on all three.
  expect(preview.getAttribute("data-size")).toBe("default");
  expect(terms.getAttribute("data-size")).toBe("default");
  expect(doNothing.getAttribute("data-size")).toBe("default");

  // Exactly one primary button on the surface.
  const primaries = [...container.querySelectorAll('[data-variant="primary"]')];
  expect(primaries).toHaveLength(1);
  expect(primaries[0]).toContainElement(preview);

  // The terms button opens the issuer terms surface in place — the
  // evidence-manifest link-outs live inside it, never a bare doc jump.
  await user.click(terms);
  expect(screen.getByRole("dialog", { name: UI_STRINGS.terms.heading })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", "https://xstocks.fi/documents/xstocks-terms-of-service.pdf");
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.ondoEligibility }),
  ).toHaveAttribute("href", "https://docs.ondo.finance/ondo-stocks/overview");
});

it("navigates: Preview unsigned transaction to /preview, Do nothing back to /", async () => {
  const user = userEvent.setup();
  renderOkNvda(FRESH_OK_NVDA);

  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  );
  expect(navState.push).toHaveBeenCalledWith("/preview");

  await user.click(screen.getByRole("button", { name: UI_STRINGS.doNothing }));
  expect(navState.push).toHaveBeenCalledWith("/");
});

it("renders a blocked receipt as the full-stage BlockedReceiptView with no hero and no actions", () => {
  useShellStore.getState().setReceipt(BLOCKED);
  const { container } = render(<ReceiptScreen />);

  expect(
    container.querySelector('[data-slot="blocked-receipt-view"]'),
  ).toBeTruthy();
  expect(container.querySelector('[data-slot="receipt-headline"]')).toBeNull();
  expect(container.querySelector('[data-slot="provenance-table"]')).toBeNull();
  expect(
    screen.queryByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeNull();
});

it("marks the receipt container as a polite live region", () => {
  const { container } = renderOkNvda();

  const live = container.querySelector('[data-slot="receipt-live"][aria-live="polite"]');
  expect(live).not.toBeNull();
  expect(live).toHaveTextContent("$101.60");
});

it("renders the queue-aware skeleton while a refresh is running, with Refresh disabled", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  useShellStore.getState().setReceipt(FRESH_OK_NVDA);
  render(<ReceiptScreen />);

  await user.click(screen.getByRole("button", { name: UI_STRINGS.refresh }));
  expect(await screen.findByText(UI_STRINGS.queueSkeleton)).toBeTruthy();
  expect(screen.getByRole("button", { name: UI_STRINGS.refresh })).toBeDisabled();
});

it("Refresh re-runs the receipt fetch exactly once and reports through toast.promise", async () => {
  const user = userEvent.setup();
  const spy = stubFetch(200, FRESH_OK_NVDA);
  useShellStore.getState().setReceipt(FRESH_OK_NVDA);
  render(<ReceiptScreen />);

  await user.click(screen.getByRole("button", { name: UI_STRINGS.refresh }));
  expect(spy).toHaveBeenCalledTimes(1);
  expect(toastState.promise).toHaveBeenCalledTimes(1);

  const toastPromise = toastState.promise.mock.calls[0]?.[0] as Promise<void>;
  await toastPromise;
  // The refreshed receipt landed in the store — one call, honest result.
  expect(useShellStore.getState().receipt).toEqual(FRESH_OK_NVDA);
});

it("toast.promise reports failure and the previous receipt stays shown when the re-run fails", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("network down"))));
  useShellStore.getState().setReceipt(FRESH_OK_NVDA);
  render(<ReceiptScreen />);

  await user.click(screen.getByRole("button", { name: UI_STRINGS.refresh }));
  expect(toastState.promise).toHaveBeenCalledTimes(1);

  const toastPromise = toastState.promise.mock.calls[0]?.[0] as Promise<void>;
  await expect(toastPromise).rejects.toThrow();
  // The honest previous receipt is still on the surface.
  expect(screen.getByText("$101.60")).toBeTruthy();
});

it("renders the transport-error state when a refresh fails with no receipt stored", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("network down"))));
  const { container } = render(<ReceiptScreen />);

  await user.click(screen.getByRole("button", { name: UI_STRINGS.refresh }));
  await waitFor(() =>
    expect(
      container.querySelector('[data-slot="transport-error"]'),
    ).not.toBeNull(),
  );
  expect(container.querySelector('[data-slot="transport-error"]')).toHaveAttribute(
    "data-state",
    "transport-error",
  );
  expect(screen.getByText(UI_STRINGS.transportError.heading)).toBeTruthy();
});

it("is axe-clean at the desktop width seam (1280)", async () => {
  stubMatchMedia({ [DESKTOP_QUERY]: true });
  const { container } = renderOkNvda();
  expect(await axe(container)).toHaveNoViolations();
});

it("is axe-clean at the mobile width seam (360)", async () => {
  stubMatchMedia({ [DESKTOP_QUERY]: false });
  const { container } = renderOkNvda();
  expect(await axe(container)).toHaveNoViolations();
});

it("is axe-clean on the blocked-receipt state", async () => {
  useShellStore.getState().setReceipt(BLOCKED);
  const { container } = render(<ReceiptScreen />);
  expect(await axe(container)).toHaveNoViolations();
  expect(container.querySelector('[data-slot="receipt-headline"]')).toBeNull();
  expect(
    container.querySelector('[data-slot="blocked-receipt-view"]'),
  ).toBeTruthy();
});
