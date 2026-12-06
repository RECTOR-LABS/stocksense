/**
 * The Task 45 accessibility sweep (SPEC-FE §1.5, §13): every screen mounted
 * with fixture receipts — NVDA ok, TSLA ok, each block family once — and
 * held to the structural floor. jsdom performs no layout, so every
 * assertion here is structural: axe zero-violations, keyboard reachability,
 * semantic headings, live regions, focus-visible rings, text-rendered
 * signs, and skeleton/loaded slot parity. Layout facts (horizontal scroll,
 * bounding boxes) live in tests/e2e/viewport.spec.ts, which runs the same
 * states in a real browser.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { AmountForm } from "@/components/amount/amount-form";
import { CompareScreen } from "@/components/compare/compare-screen";
import type { SecondIssuerIdentity } from "@/components/compare/second-issuer-card";
import { EntryScreen } from "@/components/entry/entry-screen";
import { PreviewScreen } from "@/components/preview/preflight-phases";
import { ReceiptScreen } from "@/components/receipt/receipt-hero";
import { RisksScreen } from "@/components/risks/risk-groups";
import { TermsRouteFallback } from "@/components/terms/terms-dialog";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import { BLOCKED_REASONS } from "@/lib/contracts/blocked";
import type { PreflightRecord } from "@/lib/contracts/entities";
import { FIXTURE_OK_NVDA, NVDAX_MINT } from "@/lib/contracts/fixtures";
import type { PreviewSuccess } from "@/lib/contracts/preview";
import type { Receipt } from "@/lib/contracts/receipt";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import type { Stage } from "@/lib/state/shell-store";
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

const OK_TSLA: Receipt = {
  ...FRESH_OK_NVDA,
  receiptId: "rcpt_01JDY00000000000000000000TSL",
  variant: {
    ...FRESH_OK_NVDA.variant,
    underlying: { symbol: "TSLA", rwaId: "tesla" },
    mint: TSLA_MINT,
    rawSymbol: "TSLAx",
    issuerDocsUrl: "https://docs.xstocks.com/tslax",
  },
  quote: {
    ...FRESH_OK_NVDA.quote,
    outputMint: TSLA_MINT,
  },
};

const NEGATIVE_PREMIUM_NVDA: Receipt = {
  ...FRESH_OK_NVDA,
  premium: {
    ...FRESH_OK_NVDA.premium,
    allInBuyPremiumPct: {
      ...FRESH_OK_NVDA.premium.allInBuyPremiumPct,
      value: -1.6,
    },
  },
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

const UNFUNDED_PREFLIGHT: PreflightRecord = {
  ...FUNDED_PREFLIGHT,
  sufficient: false,
  actualUsdcBase: "4321",
  shortfall: { usdcBase: "101195679", solLamports: "0" },
};

const PREFUNDED_OK_NVDA: Receipt = { ...FRESH_OK_NVDA, preflight: FUNDED_PREFLIGHT };
const UNFUNDED_OK_NVDA: Receipt = { ...FRESH_OK_NVDA, preflight: UNFUNDED_PREFLIGHT };

/** Fixture identity context for the deck's substitution slots (§5.1:87). */
const SWEEP_CTX = { ticker: "NVDA", variant: "NVDAx", issuerName: "xStocks" };

/**
 * One blocked receipt per canonical reason, deck-filled and
 * placeholder-substituted exactly the way the server pipeline fills them —
 * no literal "{...}" ever renders.
 */
function blockedReceipts(): BlockedReceipt[] {
  const asOf = new Date(Date.now() - 60_000).toISOString();
  return BLOCKED_REASONS.map((reason) => {
    const deck = COPY_DECK[reason];
    return {
      status: "blocked" as const,
      reason,
      explanation: formatCopy(`${deck.whatFailed} ${deck.whyItMatters}`, SWEEP_CTX),
      safeNextAction: formatCopy(deck.safeNextAction, SWEEP_CTX),
      detail: {},
      asOf,
    };
  });
}

/** STALE_REFERENCE carries the reference snapshot the amount screen reads. */
function staleReferenceBlocked(): BlockedReceipt {
  const base = blockedReceipts().find((receipt) => receipt.reason === "STALE_REFERENCE")!;
  return {
    ...base,
    detail: {
      reference: {
        ...FRESH_OK_NVDA.reference,
        lastCloseSource: undefined,
        lastCloseSemantics: undefined,
      },
      quoteAgeSeconds: 42,
    },
  };
}

const PREVIEW_SUCCESS: PreviewSuccess = {
  unsignedTx: "AWDqtes7QEJDAAAA",
  decodedInstructions: [
    {
      program: "11111111111111111111111111111111",
      name: "System Transfer",
      mints: [FIXTURE_OK_NVDA.quote.inputMint],
      rawAmounts: ["101200000"],
    },
    {
      program: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      name: "TransferChecked",
      mints: [NVDAX_MINT],
      rawAmounts: ["547198"],
    },
  ],
  simulation: {
    ok: true,
    logs: ["Program log: simulated ok"],
    diagnosticId: "sim_01JDY0000000000000000000000",
  },
  lastValidBlockHeight: 315000456,
  expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  routeHops: FRESH_OK_NVDA.routeHops,
  slippageBps: 50,
  feeBps: 10,
  platformFee: null,
};

// Admission-shaped catalogue entries (the entry/compare screens' props).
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
// Mount helpers
// ---------------------------------------------------------------------------

/** The app-shell viewport seam: the DetailSurface branches axe runs under. */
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

/** No screen may re-run the pipeline — the sweep only renders stored states. */
function stubFetchThrows(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("no screen may re-run the pipeline");
    }),
  );
}

function seedReceipt(
  receipt: Receipt | BlockedReceipt,
  stage: Stage = "receipt",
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

function resetStore(stage: Stage = "selecting_asset", asset = "NVDA"): void {
  useShellStore.setState({
    stage,
    selectedAsset: asset,
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
  markReceiptFlowForTest(asset, 100);
}

// ---------------------------------------------------------------------------
// Structural scan helpers
// ---------------------------------------------------------------------------

const INTERACTIVE_SELECTOR =
  'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]):not([data-radix-focus-guard])';

function describeElement(el: Element): string {
  const name =
    el.getAttribute("aria-label") ??
    el.textContent?.trim().slice(0, 40) ??
    el.getAttribute("id") ??
    "";
  return `<${el.tagName.toLowerCase()}${name ? ` "${name}"` : ""}> class="${el.className}"`;
}

/** The §1.5 floor: every interactive element declares a focus-visible ring. */
function expectFocusVisibleRings(scope: ParentNode): void {
  const elements = [...scope.querySelectorAll(INTERACTIVE_SELECTOR)];
  expect(elements.length).toBeGreaterThan(0);
  const missing = elements.filter((el) => !/focus-visible:/.test(el.className));
  expect(missing.map(describeElement)).toEqual([]);
}

/** One h1 per screen; heading levels never skip past the previous level. */
function expectSemanticHeadings(scope: ParentNode): void {
  const h1s = scope.querySelectorAll("h1");
  expect(h1s).toHaveLength(1);
  const levels = [...scope.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) =>
    Number(h.tagName[1]),
  );
  for (let i = 1; i < levels.length; i += 1) {
    expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
  }
}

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
 * headline block, premium row, exposure line, actions row. Same number
 * and order as the skeleton's mirror rows: the loading state sketches
 * exactly the rows it will hand over (jsdom has no layout; box equality
 * is pinned in tests/e2e/viewport.spec.ts).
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
  const elementRows = rows as Element[];
  const inOrder = elementRows.every(
    (row, i) =>
      i === 0 ||
      Boolean(
        elementRows[i - 1]!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
  );
  expect(inOrder).toBe(true);
  return elementRows;
}

beforeEach(() => {
  navState.push.mockClear();
  toastState.promise.mockClear();
  vi.unstubAllGlobals();
  stubMatchMedia({ [DESKTOP_QUERY]: true });
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  // Safety net: a screen that fires a pipeline request fails loudly here —
  // the sweep renders stored states only (the preview run re-stubs below).
  stubFetchThrows();
  resetReceiptFlowForTest();
  resetStore();
});

// ---------------------------------------------------------------------------
// The sweep — one screen at a time, structure only (jsdom has no layout)
// ---------------------------------------------------------------------------

it("entry screen: axe-clean, semantic headings, keyboard reachability", async () => {
  const { container } = render(<EntryScreen assets={[NVDA_ASSET, TSLA_ASSET]} />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();

  // The keyboard path starts here: the preselected card's CTA is the first
  // tab stop after the document body.
  const user = userEvent.setup();
  await user.tab();
  expect(document.activeElement).toBeTruthy();
  expect(
    (document.activeElement as HTMLElement).textContent?.startsWith("Understand NVDA"),
  ).toBe(true);
});

it("compare screen, NVDA ok: axe-clean, semantic headings, focus rings", async () => {
  seedReceipt(FRESH_OK_NVDA, "analyzing");
  const { container } = render(
    <CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} secondIssuers={{ NVDA: ONDO_IDENTITY }} />,
  );
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("compare screen, TSLA ok: single-issuer branch stays axe-clean", async () => {
  seedReceipt(OK_TSLA, "analyzing", "TSLA");
  const { container } = render(<CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} />);
  expectSemanticHeadings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("compare screen, open detail surface: dialog branch axe-clean, rings on portal content", async () => {
  seedReceipt(FRESH_OK_NVDA, "analyzing");
  const { container } = render(
    <CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} secondIssuers={{ NVDA: ONDO_IDENTITY }} />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: UI_STRINGS.compare.routeDetail }));
  const dialog = await screen.findByRole("dialog", {
    name: UI_STRINGS.compare.routeDetail,
  });
  expect(dialog).toBeTruthy();
  // The overlay renders in a portal — scan the whole document for rings.
  expectFocusVisibleRings(document.body);
  expect(await axe(document.body)).toHaveNoViolations();
  expect(container).toBeTruthy();
});

it("compare screen, open detail surface: drawer branch axe-clean (mobile viewport seam)", async () => {
  stubMatchMedia({ [DESKTOP_QUERY]: false });
  seedReceipt(FRESH_OK_NVDA, "analyzing");
  render(<CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} secondIssuers={{ NVDA: ONDO_IDENTITY }} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: UI_STRINGS.compare.routeDetail }));
  const drawerContent = await waitFor(() => {
    const el = document.querySelector('[data-slot="drawer-content"]');
    expect(el).not.toBeNull();
    return el!;
  });
  // The same authored body, named by the surface's title.
  expect(
    drawerContent.querySelector('[data-slot="drawer-title"]')?.textContent,
  ).toBe(UI_STRINGS.compare.routeDetail);
  expectFocusVisibleRings(document.body);
  expect(await axe(document.body)).toHaveNoViolations();
});

it("compare screen, blocked receipt: axe-clean with the safe-next-action button", async () => {
  seedReceipt(blockedReceipts()[0]!, "analyzing");
  const { container } = render(<CompareScreen assets={[NVDA_ASSET, TSLA_ASSET]} />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("amount screen, NVDA ok: axe-clean, semantic headings, focus rings", async () => {
  seedReceipt(FRESH_OK_NVDA, "analyzing");
  const { container } = render(<AmountForm />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("amount screen, stale-reference block: axe-clean with the inline banner", async () => {
  seedReceipt(staleReferenceBlocked(), "analyzing");
  const { container } = render(<AmountForm />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
  expect(container.querySelector('[role="status"]')).not.toBeNull();
});

it("receipt screen, NVDA ok: axe-clean, headings, live region, keyboard CTA trio", async () => {
  seedReceipt(FRESH_OK_NVDA);
  const { container } = render(<ReceiptScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();

  // Receipt/preview updates announce politely (§13 receipt-update row).
  const live = container.querySelector('[data-slot="receipt-live"]');
  expect(live?.getAttribute("aria-live")).toBe("polite");

  // The keyboard path reaches the CTA trio in order; "Do nothing" is
  // reachable by Tab alone.
  const user = userEvent.setup();
  const names: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    await user.tab();
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.matches(INTERACTIVE_SELECTOR)) {
      names.push(el.getAttribute("aria-label") ?? el.textContent ?? "");
    }
  }
  const trio = [
    UI_STRINGS.previewUnsignedTransaction,
    UI_STRINGS.reviewIssuerTerms,
    UI_STRINGS.doNothing,
  ];
  const positions = trio.map((label) =>
    names.findIndex((name) => name.trim() === label),
  );
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect(positions[0]!).toBeLessThan(positions[1]!);
  expect(positions[1]!).toBeLessThan(positions[2]!);
});

it("receipt screen, TSLA ok: axe-clean", async () => {
  seedReceipt(OK_TSLA, "receipt", "TSLA");
  const { container } = render(<ReceiptScreen />);
  expect(await axe(container)).toHaveNoViolations();
});

it("receipt screen: the premium sign renders as text, positive and negative", () => {
  seedReceipt(FRESH_OK_NVDA);
  const { container, unmount } = render(<ReceiptScreen />);
  const badge = container.querySelector('[data-slot="premium-delta-badge"]');
  expect(badge?.textContent).toContain("+");
  unmount();

  seedReceipt(NEGATIVE_PREMIUM_NVDA);
  const negative = render(<ReceiptScreen />);
  const negativeBadge = negative.container.querySelector(
    '[data-slot="premium-delta-badge"]',
  );
  // The sign is part of the text (never color- or icon-only). en-US ICU
  // renders the minus as U+002D; accept the Unicode minus too.
  expect(negativeBadge?.textContent).toMatch(/[-−]/);
});

it("receipt screen: skeleton slots match the loaded rows in number and order", () => {
  // Skeleton state: the stage reached before the receipt rehydrates.
  resetStore("receipt");
  const skeleton = render(<ReceiptScreen />);
  const mirrorRows = skeletonRows(skeleton.container);
  expect(mirrorRows.length).toBeGreaterThan(0);
  const rowsInOrder = mirrorRows.every(
    (row, i) =>
      i === 0 ||
      Boolean(
        mirrorRows[i - 1]!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
  );
  expect(rowsInOrder).toBe(true);
  skeleton.unmount();

  // Loaded state: the stored receipt's hero rows — same count, same order.
  seedReceipt(FRESH_OK_NVDA);
  const loaded = render(<ReceiptScreen />);
  expect(loadedHeroRows(loaded.container)).toHaveLength(mirrorRows.length);
});

it("receipt screen, stale state: banner announces, forward CTA disabled, axe-clean", async () => {
  seedReceipt(STALE_OK_NVDA);
  const { container } = render(<ReceiptScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  const banner = container.querySelector('[data-slot="stale-banner"]');
  expect(banner?.getAttribute("role")).toBe("status");
  const previewCta = screen.getByRole("button", {
    name: UI_STRINGS.previewUnsignedTransaction,
  });
  expect(previewCta).toHaveAttribute("disabled");
  expect(await axe(container)).toHaveNoViolations();
});

it("receipt screen, expired state: Refresh is the single flow action, axe-clean", async () => {
  seedReceipt(EXPIRED_OK_NVDA);
  const { container } = render(<ReceiptScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  // Refresh appears twice (header control + the hero's single flow action);
  // the forward CTA is disabled under the expired banner.
  const refreshButtons = screen.getAllByRole("button", { name: UI_STRINGS.refresh });
  expect(refreshButtons.length).toBe(2);
  const banner = container.querySelector('[data-slot="stale-banner"]');
  expect(banner?.textContent).toContain(UI_STRINGS.expiredBanner);
  const previewCta = screen.getByRole("button", {
    name: UI_STRINGS.previewUnsignedTransaction,
  });
  expect(previewCta).toHaveAttribute("disabled");
  expect(await axe(container)).toHaveNoViolations();
});

it.each(BLOCKED_REASONS)(
  "receipt screen, blocked family %s: axe-clean with semantic headings and rings",
  async (reason) => {
    const receipt = blockedReceipts().find((entry) => entry.reason === reason)!;
    seedReceipt(receipt);
    const { container } = render(<ReceiptScreen />);
    expectSemanticHeadings(container);
    expectFocusVisibleRings(container);
    expect(
      container.querySelector(`[data-reason="${reason}"]`),
    ).not.toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  },
);

it("preview screen, funded preflight: axe-clean, live region, focus rings on the confirm control", async () => {
  seedReceipt(PREFUNDED_OK_NVDA, "preview");
  const { container } = render(<PreviewScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  const live = container.querySelector('[data-slot="preview-live"]');
  expect(live?.getAttribute("aria-live")).toBe("polite");
  expect(await axe(container)).toHaveNoViolations();
});

it("preview screen, unfunded preflight: shortfall warning announces, axe-clean", async () => {
  seedReceipt(UNFUNDED_OK_NVDA, "preview");
  const { container } = render(<PreviewScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(container.querySelectorAll('[role="status"]').length).toBeGreaterThan(0);
  expect(await axe(container)).toHaveNoViolations();
});

it("preview screen, stored blocked receipt: axe-clean", async () => {
  seedReceipt(blockedReceipts()[6]!, "preview");
  const { container } = render(<PreviewScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("preview screen, simulation phase: the fixed statement renders, axe-clean", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(PREVIEW_SUCCESS), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
  seedReceipt(PREFUNDED_OK_NVDA, "preview");
  const { container } = render(<PreviewScreen />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("checkbox"));
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  );
  await screen.findByText(UI_STRINGS.nothingSignedOrSent);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("risks screen, NVDA ok: axe-clean, semantic headings, focus rings", async () => {
  seedReceipt(FRESH_OK_NVDA, "analyzing");
  const { container } = render(<RisksScreen />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("risks screen, blocked receipt: axe-clean", async () => {
  seedReceipt(blockedReceipts()[3]!, "analyzing");
  const { container } = render(<RisksScreen />);
  expectSemanticHeadings(container);
  expect(await axe(container)).toHaveNoViolations();
});

it("terms route fallback: axe-clean, semantic headings, doc-link rings", async () => {
  resetStore("receipt");
  const { container } = render(<TermsRouteFallback />);
  expectSemanticHeadings(container);
  expectFocusVisibleRings(container);
  expect(await axe(container)).toHaveNoViolations();
});
