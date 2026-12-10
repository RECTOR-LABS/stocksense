import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { CompareScreen } from "@/components/compare/compare-screen";
import type { SecondIssuerIdentity } from "@/components/compare/second-issuer-card";
import type { SupportedAsset } from "@/lib/config/evidence.generated";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import { FIXTURE_OK_NVDA, NVDAX_MINT } from "@/lib/contracts/fixtures";
import type { Receipt } from "@/lib/contracts/receipt";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { resetReceiptFlowForTest } from "@/lib/state/use-receipt";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

// Admission-shaped fixtures: only the fields the compare screen branches on
// (symbol + ondoVariantId) plus the admission identity fields.
const NVDA: SupportedAsset = {
  symbol: "NVDA",
  rwaId: "nvidia",
  xstocksMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
  ondoVariantId: "nvidia-ondo-tokenized-stock",
  admittedAt: "2026-12-05T01:32:24Z",
};
const TSLA: SupportedAsset = {
  symbol: "TSLA",
  rwaId: "tesla",
  xstocksMint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
  admittedAt: "2026-12-05T01:32:24Z",
};

const ONDO: SecondIssuerIdentity = {
  issuerName: "Ondo",
  symbol: "nvdaon",
  docsUrl: "https://docs.ondo.finance/ondo-stocks/overview",
  issuerId: "ondo-tokenized-assets",
};

/** TSLA-shaped receipt: same recorded shape, its own identity — no Ondo variant. */
const TSLA_MINT = "TSLAxSyntheticMint1111111111111111111111111111111";
const TSLA_RECEIPT: Receipt = {
  ...FIXTURE_OK_NVDA,
  receiptId: "rcpt_01JDY00000000000000000000TSL",
  variant: {
    ...FIXTURE_OK_NVDA.variant,
    underlying: { symbol: "TSLA", rwaId: "tesla" },
    mint: TSLA_MINT,
    rawSymbol: "TSLAx",
    issuerDocsUrl: "https://docs.xstocks.com/tslax",
  },
  quote: {
    ...FIXTURE_OK_NVDA.quote,
    outputMint: TSLA_MINT,
  },
};

const UNSUPPORTED_SPY: BlockedReceipt = {
  status: "blocked",
  reason: "UNSUPPORTED_ASSET",
  explanation: "SPY has no verified catalogue entry.",
  safeNextAction: "Choose one of the verified assets shown.",
  detail: {},
  asOf: "2026-12-06T00:00:00.000Z",
};

const PROVIDER_DOWN: BlockedReceipt = {
  status: "blocked",
  reason: "CG_PROVIDER_UNAVAILABLE",
  explanation: "A market-data provider is not responding.",
  safeNextAction: "Try again in a few minutes.",
  detail: {},
  asOf: "2026-12-06T00:00:00.000Z",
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

/** The DetailSurface viewport seam (app-shell's stub shape). */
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

beforeEach(() => {
  navState.push.mockClear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  stubMatchMedia({ [DESKTOP_QUERY]: true });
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

function renderOkNvda(props: {
  assets?: Parameters<typeof CompareScreen>[0]["assets"];
  secondIssuers?: Parameters<typeof CompareScreen>[0]["secondIssuers"];
} = {}) {
  stubFetch(200, FIXTURE_OK_NVDA);
  useShellStore.getState().setReceipt(FIXTURE_OK_NVDA);
  return render(
    <CompareScreen
      assets={props.assets ?? [NVDA, TSLA]}
      secondIssuers={props.secondIssuers ?? { NVDA: ONDO }}
    />,
  );
}

/** The comparison cards in DOM order — verified card first, second-issuer card beside it. */
function issuerCards(container: HTMLElement): Element[] {
  return [...container.querySelectorAll('[data-slot="issuer-card"]')];
}

it("renders the verified issuer card beside the Ondo identity card for a verified second issuer", () => {
  const { container } = renderOkNvda();

  const cards = issuerCards(container);
  expect(cards).toHaveLength(2);
  expect(cards[0]).toHaveAttribute("data-variant", "verified");
  expect(cards[1]).toHaveAttribute("data-variant", "unavailable");

  // Verified card carries the recorded identity and market context.
  expect(cards[0]).toHaveTextContent("xStocks");
  expect(cards[0]).toHaveTextContent("NVDAx");
  expect(cards[0]).toHaveTextContent(NVDAX_MINT);
  expect(cards[0]).toHaveTextContent(UI_STRINGS.compare.settlementToken);
  expect(cards[0]).toHaveTextContent("USDC");
  expect(
    cards[0].querySelector('[data-slot="numeric-field"]'),
  ).not.toBeNull();
  expect(screen.getByRole("button", { name: UI_STRINGS.compareQuote })).toBeTruthy();

  // Second card: identity/terms plus the exact NVDAon-branch copy.
  expect(cards[1]).toHaveTextContent("Ondo");
  expect(cards[1]).toHaveTextContent("nvdaon");
  expect(screen.getByText(UI_STRINGS.nvdaonQuoteUnavailable)).toBeTruthy();
  const appLink = screen.getByRole("link", { name: UI_STRINGS.openIssuerApp });
  expect(appLink.getAttribute("href")).toBe(ONDO.docsUrl);
});

it("renders zero NumericFields and no preview affordance on the unavailable branch", () => {
  const { container } = renderOkNvda();

  const [, second] = issuerCards(container);
  expect(
    second!.querySelectorAll('[data-slot="numeric-field"]'),
  ).toHaveLength(0);
  expect(
    second!.querySelectorAll('[data-slot="provider-figure"]'),
  ).toHaveLength(0);
  // The unavailable branch's forward action is the issuer-app link only:
  // no preview affordance anywhere on the compare surface.
  expect(
    screen.queryByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeNull();
});

it("renders the single-issuer statement when no verified second issuer exists", () => {
  const { container } = renderOkNvda({ secondIssuers: {} });

  const cards = issuerCards(container);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toHaveAttribute("data-variant", "verified");
  expect(
    screen.getByText(formatCopy(UI_STRINGS.singleIssuer, { ticker: "NVDA" })),
  ).toBeTruthy();
  expect(
    screen.queryByText(UI_STRINGS.nvdaonQuoteUnavailable),
  ).toBeNull();
});

it("renders the single-issuer statement for a TSLA receipt without an Ondo variant", () => {
  stubFetch(200, TSLA_RECEIPT);
  useShellStore.getState().setReceipt(TSLA_RECEIPT);
  useShellStore.setState({ selectedAsset: "TSLA" });
  const { container } = render(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{}} />,
  );

  expect(issuerCards(container)).toHaveLength(1);
  expect(
    screen.getByText(formatCopy(UI_STRINGS.singleIssuer, { ticker: "TSLA" })),
  ).toBeTruthy();
});

it("renders BlockedReceiptView with the verified alternatives for an unsupported asset", async () => {
  stubFetch(200, UNSUPPORTED_SPY);
  useShellStore.getState().setReceipt(UNSUPPORTED_SPY);
  useShellStore.setState({ selectedAsset: "SPY" });
  const fetchSpy = stubFetch(200, UNSUPPORTED_SPY);
  const user = userEvent.setup();
  const { container } = render(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{}} />,
  );

  expect(screen.getByText(COPY_DECK.UNSUPPORTED_ASSET.whatFailed)).toBeTruthy();
  expect(
    screen.getByText(UI_STRINGS.compare.verifiedAlternatives),
  ).toBeTruthy();
  expect(container.querySelectorAll('[data-slot="issuer-card"]')).toHaveLength(0);

  // Choosing a verified alternative re-runs the flow for that asset.
  await user.click(screen.getByRole("button", { name: "TSLA" }));
  expect(useShellStore.getState().selectedAsset).toBe("TSLA");
  expect(fetchSpy).toHaveBeenCalledTimes(2);
  expect(fetchSpy.mock.calls[1]?.[0]).toBe(
    "/api/receipt?asset=TSLA&amountUsd=100&side=buy",
  );
});

it("renders a blocked receipt without alternatives for a non-catalogue block", () => {
  stubFetch(200, PROVIDER_DOWN);
  useShellStore.getState().setReceipt(PROVIDER_DOWN);
  const { container } = render(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{ NVDA: ONDO }} />,
  );

  expect(
    screen.getByText(COPY_DECK.CG_PROVIDER_UNAVAILABLE.whatFailed),
  ).toBeTruthy();
  expect(
    screen.queryByText(UI_STRINGS.compare.verifiedAlternatives),
  ).toBeNull();
  expect(container.querySelectorAll('[data-slot="issuer-card"]')).toHaveLength(0);
});

it("re-runs the receipt flow from the blocked view's safe next action", async () => {
  const fetchSpy = stubFetch(200, PROVIDER_DOWN);
  useShellStore.getState().setReceipt(PROVIDER_DOWN);
  const user = userEvent.setup();
  render(<CompareScreen assets={[NVDA, TSLA]} secondIssuers={{ NVDA: ONDO }} />);

  // The blocked view's one safe next action is wired to `useReceipt`'s
  // refresh: the click issues a fresh /api/receipt call for this flow.
  await user.click(
    screen.getByRole("button", {
      name: COPY_DECK.CG_PROVIDER_UNAVAILABLE.safeNextAction,
    }),
  );
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
  expect(fetchSpy.mock.calls[1]?.[0]).toBe(
    "/api/receipt?asset=NVDA&amountUsd=100&side=buy",
  );
});

it("copies the full mint to the clipboard from the mint copy control", async () => {
  // The user-event stub clipboard records what the control writes.
  const user = userEvent.setup({ writeToClipboard: true });
  renderOkNvda();

  const chip = screen.getByText(NVDAX_MINT);
  expect(chip.tagName).toBe("KBD");
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.compare.copyMint }),
  );
  await expect(navigator.clipboard.readText()).resolves.toBe(NVDAX_MINT);
});

it("gives both cards the same fade-in-blur entrance", () => {
  const { container } = renderOkNvda();

  const cards = issuerCards(container);
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    expect(card.className).toContain("motion-safe:animate-fade-in-blur");
  }
});

it("keeps a provider attribution badge adjacent to every provider-derived number", () => {
  const { container } = renderOkNvda();

  const figures = container.querySelectorAll('[data-slot="provider-figure"]');
  // Price, liquidity, last trade, multiplier treatment — the recorded
  // provider-derived figures on the verified card.
  expect(figures.length).toBeGreaterThanOrEqual(4);
  for (const figure of figures) {
    expect(
      figure.querySelector('[data-slot="data-source-badge"]'),
    ).not.toBeNull();
  }
});

it("renders card skeletons with attribution while the flow is checking route pools", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const { container } = render(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{ NVDA: ONDO }} />,
  );

  expect(screen.getByText(UI_STRINGS.queueSkeleton)).toBeTruthy();
  expect(
    container.querySelectorAll('[data-slot="data-source-badge"]').length,
  ).toBeGreaterThan(0);
  expect(container.querySelectorAll('[data-slot="issuer-card"]')).toHaveLength(0);
});

it("renders the transport-error state with the one-call Refresh retry and recovers in place", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("network down"))),
  );
  const { container, rerender } = render(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{ NVDA: ONDO }} />,
  );

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: UI_STRINGS.refresh }),
    ).toBeTruthy(),
  );
  // The named transport-error state: generic honest copy, never a domain block.
  const transport = container.querySelector('[data-slot="transport-error"]');
  expect(transport).not.toBeNull();
  expect(transport).toHaveAttribute("data-state", "transport-error");
  expect(screen.getByText(UI_STRINGS.transportError.heading)).toBeTruthy();
  // No queue copy: nothing is being checked right now.
  expect(screen.queryByText(UI_STRINGS.queueSkeleton)).toBeNull();
  expect(container.querySelectorAll('[data-slot="issuer-card"]')).toHaveLength(0);

  // Refresh performs the one sanctioned retry; the flow recovers in place.
  const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
  const user = userEvent.setup();
  rerender(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{ NVDA: ONDO }} />,
  );
  await user.click(screen.getByRole("button", { name: UI_STRINGS.refresh }));
  await waitFor(() =>
    expect(
      container.querySelector('[data-slot="issuer-card"]'),
    ).not.toBeNull(),
  );
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it("authors the detail view once as a Dialog on desktop for both cards", () => {
  const { container } = renderOkNvda();

  // Two DetailSurfaces per card — route/issuer detail and issuer terms
  // (Task 42) — across both cards. The Task 45 sweep split the shared
  // "Detail" name into two distinct, purpose-describing labels.
  const surfaces = container.querySelectorAll('[data-detail-surface="dialog"]');
  expect(surfaces).toHaveLength(4);
  expect(container.querySelectorAll('[data-detail-surface="drawer"]')).toHaveLength(0);
  const routeTriggers = [...container.querySelectorAll('[data-detail-surface="dialog"]')]
    .map((surface) => surface.querySelector("button"))
    .filter((button) => button?.textContent === UI_STRINGS.compare.routeDetail);
  expect(routeTriggers).toHaveLength(1);
  const issuerTriggers = [...container.querySelectorAll('[data-detail-surface="dialog"]')]
    .map((surface) => surface.querySelector("button"))
    .filter((button) => button?.textContent === UI_STRINGS.compare.issuerDetail);
  expect(issuerTriggers).toHaveLength(1);
  const termsTriggers = [...container.querySelectorAll('[data-detail-surface="dialog"]')]
    .map((surface) => surface.querySelector("button"))
    .filter((button) => button?.textContent === UI_STRINGS.reviewIssuerTerms);
  expect(termsTriggers).toHaveLength(2);
});

it("authors the detail view once as a vaul drawer on mobile for both cards", () => {
  stubMatchMedia({ [DESKTOP_QUERY]: false });
  const { container } = renderOkNvda();

  const surfaces = container.querySelectorAll('[data-detail-surface="drawer"]');
  expect(surfaces).toHaveLength(4);
  expect(container.querySelectorAll('[data-detail-surface="dialog"]')).toHaveLength(0);
  const routeTriggers = [...container.querySelectorAll('[data-detail-surface="drawer"]')]
    .map((surface) => surface.querySelector("button"))
    .filter((button) => button?.textContent === UI_STRINGS.compare.routeDetail);
  expect(routeTriggers).toHaveLength(1);
  const issuerTriggers = [...container.querySelectorAll('[data-detail-surface="drawer"]')]
    .map((surface) => surface.querySelector("button"))
    .filter((button) => button?.textContent === UI_STRINGS.compare.issuerDetail);
  expect(issuerTriggers).toHaveLength(1);
});

it("renders the quote availability badge on the unavailable branch from the deck", () => {
  const { container } = renderOkNvda();

  const [, second] = issuerCards(container);
  const badge = second!.querySelector('[data-slot="quote-availability-badge"]');
  expect(badge).not.toBeNull();
  expect(badge).toHaveTextContent(UI_STRINGS.compare.quoteUnavailable);
  // The verified card never carries an availability badge — the Compare
  // quote action expresses its availability.
  const [verified] = issuerCards(container);
  expect(
    verified!.querySelector('[data-slot="quote-availability-badge"]'),
  ).toBeNull();
});

it("advances to the amount screen from the neutral Compare quote action", async () => {
  const user = userEvent.setup();
  renderOkNvda();

  await user.click(screen.getByRole("button", { name: UI_STRINGS.compareQuote }));
  expect(navState.push).toHaveBeenCalledWith("/amount");
});

it("is axe-clean on the two-card comparison", async () => {
  const { container } = renderOkNvda();
  expect(await axe(container)).toHaveNoViolations();
});

it("is axe-clean on the single-issuer state", async () => {
  const { container } = renderOkNvda({ secondIssuers: {} });
  expect(await axe(container)).toHaveNoViolations();
});

it("is axe-clean on the blocked state", async () => {
  stubFetch(200, UNSUPPORTED_SPY);
  useShellStore.getState().setReceipt(UNSUPPORTED_SPY);
  useShellStore.setState({ selectedAsset: "SPY" });
  const { container } = render(
    <CompareScreen assets={[NVDA, TSLA]} secondIssuers={{}} />,
  );
  expect(await axe(container)).toHaveNoViolations();
});
