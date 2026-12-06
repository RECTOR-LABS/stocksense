/**
 * The Task 48 designed-states audit (SPEC-UIUX §13 eight-state matrix,
 * §14): each matrix state mounted and held to its designed contract —
 * skeletons reserve the loaded rows with queue-aware copy and provider
 * attribution, the switcher carries the ring affordance and a designed
 * zero-admission empty state, the stale banner disables the forward CTA
 * over dimmed values, the NVDAon identity/terms card shares the verified
 * card's entrance with no price fields, the block screen replaces the
 * stage with one safe action and no dismiss control, and warnings render
 * inline above the numbers they qualify — never as modals. jsdom has no
 * layout: every assertion is structural; the pixel-level no-layout-shift
 * check lives in Task 45's Playwright viewport spec.
 */
import { render, screen, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { CompareScreen } from "@/components/compare/compare-screen";
import type { SecondIssuerIdentity } from "@/components/compare/second-issuer-card";
import { EntryScreen } from "@/components/entry/entry-screen";
import { PreviewScreen } from "@/components/preview/preflight-phases";
import { ReceiptScreen } from "@/components/receipt/receipt-hero";
import { RisksScreen } from "@/components/risks/risk-groups";
import { BLOCKED_REASONS, type BlockedReceipt } from "@/lib/contracts/blocked";
import type { PreflightRecord } from "@/lib/contracts/entities";
import { FIXTURE_OK_NVDA, NVDAX_MINT } from "@/lib/contracts/fixtures";
import type { Receipt } from "@/lib/contracts/receipt";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";
import { markReceiptFlowForTest, resetReceiptFlowForTest } from "@/lib/state/use-receipt";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

const toastState = vi.hoisted(() => ({ promise: vi.fn() }));

vi.mock("sonner", () => ({ toast: { promise: toastState.promise } }));

// jsdom has no ResizeObserver; Radix Popper sizes tooltip content with it.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// ---------------------------------------------------------------------------
// Fixtures: the recorded receipt shapes, retimed against the real clock
// ---------------------------------------------------------------------------

const TSLA_MINT = "TSLAxSyntheticMint1111111111111111111111111111111";

const FRESH_OK_NVDA: Receipt = {
  ...FIXTURE_OK_NVDA,
  expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
};

const STALE_OK_NVDA: Receipt = {
  ...FRESH_OK_NVDA,
  expiresAt: new Date(Date.now() + 3_000).toISOString(),
};

const EXPIRED_OK_NVDA: Receipt = {
  ...FRESH_OK_NVDA,
  expiresAt: new Date(Date.now() - 1_000).toISOString(),
};

const FUNDED_PREFLIGHT: PreflightRecord = {
  sufficient: true,
  taker: "addr:a3f1b2c3d4e5f6a7",
  displayTaker: "Demo public address (halved)",
  requiredUsdcBase: "101200000",
  actualUsdcBase: "25000000000",
  requiredSolLamports: "1525585",
  actualSolLamports: "500000000",
  ataExists: true,
  slot: 315000123,
  checkedAt: "2026-12-02T15:30:00.000Z",
  freshUntil: "2026-12-02T15:30:30.000Z",
  assumptions: ["external fee priced at 0.40 USD"],
};

const STALE_PREFUNDED_OK_NVDA: Receipt = {
  ...STALE_OK_NVDA,
  preflight: FUNDED_PREFLIGHT,
};

const UNFUNDED_TAKER_BLOCKED: BlockedReceipt = {
  status: "blocked",
  reason: "FUNDED_TAKER_INSUFFICIENT",
  explanation: formatCopy(
    `${COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed} ${COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whyItMatters}`,
    { ticker: "NVDA", variant: "NVDAx", issuerName: "xStocks" },
  ),
  safeNextAction: formatCopy(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction, {
    ticker: "NVDA",
    variant: "NVDAx",
    issuerName: "xStocks",
  }),
  detail: {
    actualUsdc: "4321",
    requiredUsdc: "101200000",
    actualSolLamports: "500000000",
    requiredSolLamports: "1525585",
  },
  asOf: new Date(Date.now() - 60_000).toISOString(),
};

const HALT_WARNING_OK_NVDA: Receipt = {
  ...FRESH_OK_NVDA,
  warnings: [
    {
      kind: "issuer_halt",
      message: formatCopy(UI_STRINGS.haltVsPauseWarning, { variant: "NVDAx" }),
    },
  ],
};

// Admission-shaped catalogue entries and the verified second-issuer
// identity (the entry/compare screens' props).
const NVDA_ASSET = {
  symbol: "NVDA",
  rwaId: "nvidia",
  xstocksMint: NVDAX_MINT,
  ondoVariantId: "nvidia-ondo-tokenized-stock",
  admittedAt: "2026-12-05T01:32:24Z",
};
const TSLA_ASSET = {
  symbol: "TSLA",
  rwaId: "tesla",
  xstocksMint: TSLA_MINT,
  admittedAt: "2026-12-05T01:32:24Z",
};
const ONDO_IDENTITY: SecondIssuerIdentity = {
  issuerName: UI_STRINGS.providerNames.ondo,
  symbol: "nvdaon",
  docsUrl: "https://docs.ondo.finance/ondo-stocks/overview",
  issuerId: "ondo-tokenized-assets",
};

// ---------------------------------------------------------------------------
// Mount helpers (the a11y-sweep seams: stored states only, unless the
// matrix state under audit is the in-flight loading state itself)
// ---------------------------------------------------------------------------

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

/** No screen may re-run the pipeline — the audit renders stored states. */
function stubFetchThrows(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("no screen may re-run the pipeline");
    }),
  );
}

/**
 * Holds the flow's single fetch in flight forever: the `loading` matrix
 * state as a screen actually meets it — the composer request unanswered.
 */
function stubFetchPending(): void {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
}

function seedReceipt(
  receipt: Receipt | BlockedReceipt,
  stage: "analyzing" | "receipt" | "preview" = "receipt",
  asset = "NVDA",
): void {
  useShellStore.setState({
    stage,
    selectedAsset: asset,
    amountUsd: 100,
    receiptId: receipt.status === "ok" ? receipt.receiptId : undefined,
    expiresAt: receipt.status === "ok" ? receipt.expiresAt : undefined,
    receipt,
  });
  markReceiptFlowForTest(asset, 100);
}

function resetStore(stage: "analyzing" | "receipt" | "preview" = "analyzing"): void {
  useShellStore.setState({
    stage,
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
  markReceiptFlowForTest("NVDA", 100);
}

// ---------------------------------------------------------------------------
// Structural scan helpers
// ---------------------------------------------------------------------------

/** The receipt skeleton's top-level mirror rows, in document order. */
function skeletonRows(scope: ParentNode): Element[] {
  const card = scope.querySelector(
    '[data-slot="receipt-live"] [data-slot="receipt-skeleton"]',
  );
  expect(card).not.toBeNull();
  return [...card!.children];
}

/**
 * The loaded hero's content rows, in document order — warning banner,
 * headline block, premium row, exposure line, actions row.
 */
function loadedHeroRows(scope: ParentNode): Element[] {
  const hero = scope.querySelector('[data-slot="receipt-live"] [data-slot="receipt-hero"]');
  expect(hero).not.toBeNull();
  const rows = [
    hero!.querySelector('[data-slot="inline-banner"]'),
    hero!.querySelector('[data-slot="receipt-headline"]')?.parentElement,
    hero!.querySelector('[data-slot="premium-delta-badge"]')?.parentElement,
    hero!.querySelector("p"),
    hero!.querySelector("div.mt-auto"),
  ];
  expect(rows.every((row) => row !== null)).toBe(true);
  return rows as Element[];
}

function rowsInOrder(rows: Element[]): boolean {
  return rows.every(
    (row, i) =>
      i === 0 ||
      Boolean(
        rows[i - 1]!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
  );
}

beforeEach(() => {
  navState.push.mockClear();
  toastState.promise.mockClear();
  vi.unstubAllGlobals();
  stubMatchMedia({ [DESKTOP_QUERY]: true });
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  stubFetchThrows();
  resetReceiptFlowForTest();
  resetStore();
});

// ---------------------------------------------------------------------------
// §13 `loading` / §14 Loading
// ---------------------------------------------------------------------------

it("loading, receipt: the skeleton reserves the loaded rows in number and order, with queue-aware copy and reserved badge slots", () => {
  // The in-flight state: the composer request is unanswered, the stage
  // reached /receipt before the receipt landed in the store.
  resetStore("analyzing");
  useShellStore.setState({ stage: "analyzing" });
  resetReceiptFlowForTest();
  stubFetchPending();
  const pending = render(<ReceiptScreen />);

  const mirrorRows = skeletonRows(pending.container).filter(
    (row) => row.tagName !== "P" || !row.textContent?.includes(UI_STRINGS.queueSkeleton),
  );
  expect(screen.getByText(UI_STRINGS.queueSkeleton)).toBeTruthy();
  // Provider attribution is reserved with the values: the provenance
  // skeleton holds badge-chip slots beside the evidence lines.
  const provenance = pending.container.querySelector('[data-slot="provenance-skeleton"]');
  expect(provenance).not.toBeNull();
  expect(provenance!.querySelectorAll("dd span").length).toBeGreaterThanOrEqual(5);
  pending.unmount();

  // Loaded state: the stored receipt's hero rows — same count, same order
  // (the pixel-level box equality is Task 45's viewport spec).
  stubFetchThrows();
  seedReceipt(FRESH_OK_NVDA);
  const loaded = render(<ReceiptScreen />);
  const heroRows = loadedHeroRows(loaded.container);
  expect(heroRows).toHaveLength(mirrorRows.length);
  expect(rowsInOrder(heroRows)).toBe(true);
  expect(rowsInOrder(mirrorRows)).toBe(true);
});

it("loading, compare: the composer skeleton shows queue-aware copy with provider attribution already visible", () => {
  resetStore("analyzing");
  resetReceiptFlowForTest();
  stubFetchPending();
  const { container } = render(
    <CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} secondIssuers={{ NVDA: ONDO_IDENTITY }} />,
  );

  // §14: during the CoinGecko gate phase the composer skeleton shows the
  // queue-aware copy with provider attribution already visible.
  expect(screen.getByText(UI_STRINGS.queueSkeleton)).toBeTruthy();
  const refArea = container.querySelector('[data-area="ref"]');
  expect(refArea).not.toBeNull();
  const attribution = [...refArea!.querySelectorAll('[data-slot="data-source-badge"]')].map(
    (badge) => badge.textContent,
  );
  expect(attribution).toContain(UI_STRINGS.attributionText.coingecko);
  expect(attribution).toContain(UI_STRINGS.attributionText.jupiter);
  // The composer skeleton reserves the card's final boxes.
  expect(
    refArea!.querySelectorAll('[data-slot="skeleton"]').length,
  ).toBeGreaterThanOrEqual(5);
});

// ---------------------------------------------------------------------------
// §13 `selecting_asset` / §14 Empty
// ---------------------------------------------------------------------------

it("selecting_asset: every card shows the ring hover affordance; the preselected card carries the brand ring and the primary CTA", () => {
  const { container } = render(<EntryScreen assets={[NVDA_ASSET, TSLA_ASSET]} />);
  const cards = [...container.querySelectorAll('[data-slot="asset-card"]')];
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    expect(card.className).toContain("hover:ring-4");
    expect(card.className).toContain("motion-safe:animate-fade-in-blur");
  }
  const selected = container.querySelector('[data-slot="asset-card"][data-selected="true"]');
  expect(selected).not.toBeNull();
  expect(selected!.className).toContain("ring-brand-strong");
  expect(
    within(selected as HTMLElement).getByRole("button", { name: /^Understand NVDA/ }),
  ).toBeTruthy();
});

it("selecting_asset, zero admission: a designed empty state renders deck copy — no cards, no skeletons, axe-clean", async () => {
  const { container } = render(<EntryScreen assets={[]} />);

  // The C.9 designed moment: the catalogue admits nothing, so the
  // switcher says so honestly from the deck — never a bare idle grid,
  // never a skeleton pretending a card is coming, never a fabricated
  // card. Fail-closed: there is no forward action to take.
  const empty = container.querySelector('[data-slot="catalogue-empty"]');
  expect(empty).not.toBeNull();
  expect(
    within(empty as HTMLElement).getByText(UI_STRINGS.catalogueEmpty.title),
  ).toBeTruthy();
  expect(
    within(empty as HTMLElement).getByText(UI_STRINGS.catalogueEmpty.description),
  ).toBeTruthy();
  expect(container.querySelectorAll('[data-slot="asset-card"]')).toHaveLength(0);
  expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
  expect(container.querySelectorAll("button, a[href]")).toHaveLength(0);
  expect(await axe(container)).toHaveNoViolations();
});

// ---------------------------------------------------------------------------
// §13 `stale` / §4.4 ruled policy
// ---------------------------------------------------------------------------

it("stale, receipt: the banner announces, the forward CTA disables, Re-run analysis replaces it, and the values dim", async () => {
  seedReceipt(STALE_OK_NVDA);
  const { container } = render(<ReceiptScreen />);

  const banner = container.querySelector('[data-slot="stale-banner"]');
  expect(banner).not.toBeNull();
  expect(banner).toHaveAttribute("role", "status");
  expect(banner).toHaveTextContent(UI_STRINGS.staleBanner);

  const hero = container.querySelector('[data-slot="receipt-hero"]');
  expect(hero).toHaveAttribute("data-stale", "true");
  // The numbers dim with the staleness timestamp — never silently swapped.
  const headlineBlock = hero!.querySelector('[data-slot="receipt-headline"]')!.parentElement!;
  expect(headlineBlock.className).toContain("opacity-60");

  // Forward CTA disabled; "Re-run analysis" takes the primary slot;
  // "Do nothing" stays reachable at equal weight.
  expect(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeDisabled();
  const rerun = screen.getByRole("button", { name: UI_STRINGS.rerunAnalysis });
  expect(rerun).not.toBeDisabled();
  const doNothing = screen.getByRole("button", { name: UI_STRINGS.doNothing });
  expect(doNothing).not.toBeDisabled();
  expect(await axe(container)).toHaveNoViolations();
});

it("stale, expired: the expiry banner replaces the notice and Refresh is the single flow action", () => {
  seedReceipt(EXPIRED_OK_NVDA);
  const { container } = render(<ReceiptScreen />);

  expect(container.querySelector('[data-slot="stale-banner"]')).toHaveTextContent(
    UI_STRINGS.expiredBanner,
  );
  expect(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeDisabled();
  expect(screen.queryByRole("button", { name: UI_STRINGS.rerunAnalysis })).toBeNull();
  // The hero's Refresh is the one flow action (the header's Refresh is
  // the always-present evidence reload).
  const refreshButtons = screen.getAllByRole("button", { name: UI_STRINGS.refresh });
  expect(refreshButtons.length).toBeGreaterThanOrEqual(2);
  expect(refreshButtons.every((button) => !button.hasAttribute("disabled"))).toBe(true);
});

it("stale, preview: the stored phases keep rendering under the stale banner", () => {
  seedReceipt(STALE_PREFUNDED_OK_NVDA, "preview");
  const { container } = render(<PreviewScreen />);

  const banner = container.querySelector('[data-slot="stale-banner"]');
  expect(banner).not.toBeNull();
  expect(banner).toHaveAttribute("role", "status");
  expect(banner).toHaveTextContent(UI_STRINGS.staleBanner);
  // The preview surface never re-runs the pipeline for the stale episode:
  // the stored preflight stays on screen.
  expect(container.querySelector('[data-slot="preview-live"]')).toHaveTextContent(
    UI_STRINGS.previewScreen.preflightHeading,
  );
});

// ---------------------------------------------------------------------------
// §13/§14 `unavailable` — the NVDAon designed success moment
// ---------------------------------------------------------------------------

it("unavailable: the identity/terms card shares the verified card's entrance, carries no price fields, and forwards only to the issuer app", async () => {
  seedReceipt(FRESH_OK_NVDA, "analyzing");
  const { container } = render(
    <CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} secondIssuers={{ NVDA: ONDO_IDENTITY }} />,
  );

  const verified = container.querySelector('[data-slot="issuer-card"][data-variant="verified"]');
  const unavailable = container.querySelector(
    '[data-slot="issuer-card"][data-variant="unavailable"]',
  );
  expect(verified).not.toBeNull();
  expect(unavailable).not.toBeNull();

  // Same entrance as the verified card — a designed success moment, not a
  // disabled grey card.
  expect(unavailable!.className).toBe(verified!.className);

  // §13: no premium, no impact, no price — identity and terms only.
  expect(unavailable!.textContent).not.toContain("$");
  expect(unavailable!.querySelector('[data-slot="provider-figure"]')).toBeNull();
  expect(unavailable!.querySelector('[data-slot="premium-delta-badge"]')).toBeNull();
  expect(
    within(unavailable as HTMLElement).getByText(UI_STRINGS.nvdaonQuoteUnavailable),
  ).toBeTruthy();
  expect(
    within(unavailable as HTMLElement).getByText(UI_STRINGS.compare.quoteUnavailable),
  ).toBeTruthy();

  // The issuer-app link is the only forward action; the other controls
  // are disclosures (terms surface, issuer detail).
  const links = [...unavailable!.querySelectorAll("a[href]")];
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAttribute("href", ONDO_IDENTITY.docsUrl);
  expect(links[0]).toHaveTextContent(UI_STRINGS.openIssuerApp);
  expect(
    within(unavailable as HTMLElement).queryByRole("button", {
      name: UI_STRINGS.compareQuote,
    }),
  ).toBeNull();
  expect(
    within(unavailable as HTMLElement).queryByRole("button", {
      name: UI_STRINGS.previewUnsignedTransaction,
    }),
  ).toBeNull();
  expect(await axe(container)).toHaveNoViolations();
});

// ---------------------------------------------------------------------------
// §13/§14 `blocked` — the full-stage block screen
// ---------------------------------------------------------------------------

it("blocked: the block screen replaces the stage with one safe action and no dismiss control", async () => {
  seedReceipt(UNFUNDED_TAKER_BLOCKED);
  const { container } = render(<ReceiptScreen />);

  // The stage is the block screen: no hero, no skeleton behind it.
  const stage = container.querySelector('[data-slot="receipt-live"]');
  expect(stage).not.toBeNull();
  const blocked = stage!.querySelector('[data-slot="blocked-receipt-view"]');
  expect(blocked).not.toBeNull();
  expect(stage!.querySelector('[data-slot="receipt-hero"]')).toBeNull();
  expect(stage!.querySelector('[data-slot="receipt-skeleton"]')).toBeNull();

  // Three-part copy-deck entry, verbatim detail fields, deck labels.
  expect(blocked).toHaveTextContent(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed);
  expect(blocked).toHaveTextContent(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whyItMatters);
  expect(
    within(blocked as HTMLElement).getByText(UI_STRINGS.blockedView.detailLabels.actualUsdc!),
  ).toBeTruthy();
  expect(blocked!.textContent).toContain("101200000");

  // Exactly one control: the safe next action. No dismiss, no close.
  const controls = within(blocked as HTMLElement).getAllByRole("button");
  expect(controls).toHaveLength(1);
  expect(controls[0]).toHaveTextContent(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction);
  expect(await axe(container)).toHaveNoViolations();
});

it("blocked, every canonical reason renders the full block screen with exactly one safe action", () => {
  const asOf = new Date(Date.now() - 60_000).toISOString();
  for (const reason of BLOCKED_REASONS) {
    resetReceiptFlowForTest();
    const deck = COPY_DECK[reason];
    seedReceipt({
      status: "blocked",
      reason,
      explanation: formatCopy(`${deck.whatFailed} ${deck.whyItMatters}`, {
        ticker: "NVDA",
        variant: "NVDAx",
        issuerName: "xStocks",
      }),
      safeNextAction: formatCopy(deck.safeNextAction, {
        ticker: "NVDA",
        variant: "NVDAx",
        issuerName: "xStocks",
      }),
      detail: {},
      asOf,
    });
    const { container, unmount } = render(<ReceiptScreen />);
    const stage = container.querySelector('[data-slot="receipt-live"]')!;
    expect(stage.querySelector('[data-slot="blocked-receipt-view"]')).not.toBeNull();
    expect(within(stage as HTMLElement).getAllByRole("button")).toHaveLength(1);
    unmount();
  }
});

// ---------------------------------------------------------------------------
// §8 warnings policy — inline above the numbers, never a modal
// ---------------------------------------------------------------------------

it("warnings render inline above the numbers they qualify — never as modals", async () => {
  seedReceipt(FRESH_OK_NVDA);
  const { container } = render(<ReceiptScreen />);

  const banner = container.querySelector('[data-slot="inline-banner"]');
  expect(banner).not.toBeNull();
  expect(banner).toHaveAttribute("role", "status");
  // Inline above the affected number: the banner precedes the headline in
  // document order.
  const headline = container.querySelector('[data-slot="receipt-headline"]')!;
  expect(
    headline.compareDocumentPosition(banner!) & Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  // A warning is never a modal: no dialog renders with the receipt.
  expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(0);
  expect(await axe(container)).toHaveNoViolations();
});

it("the issuer-halt warning renders inline above the risk groups, never as a modal", () => {
  seedReceipt(HALT_WARNING_OK_NVDA, "analyzing");
  const { container } = render(<RisksScreen />);

  const banner = container.querySelector('[data-slot="inline-banner"]');
  expect(banner).not.toBeNull();
  expect(banner).toHaveAttribute("role", "status");
  expect(banner).toHaveTextContent(
    formatCopy(UI_STRINGS.haltVsPauseWarning, { variant: "NVDAx" }),
  );
  const groups = container.querySelector('[data-slot="risk-groups"]');
  expect(groups).not.toBeNull();
  // The banner sits above the groups it qualifies (siblings inside the
  // risks content), never behind a modal.
  expect(
    groups!.compareDocumentPosition(banner!) & Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(0);
});
