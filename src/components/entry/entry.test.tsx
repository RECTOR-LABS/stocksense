import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { EntryScreen } from "@/components/entry/entry-screen";
import type { SupportedAsset } from "@/lib/config/evidence.generated";
import { UI_STRINGS } from "@/lib/copy/deck";
import { STAGE_ROUTES, useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

// Admission-shaped fixtures: only the fields the entry screen renders
// (symbol) plus the admission identity fields — no numbers, no mints of
// interest to this screen.
const NVDA: SupportedAsset = {
  symbol: "NVDA",
  rwaId: "nvidia",
  xstocksMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
  admittedAt: "2026-12-05T01:32:24Z",
};
const TSLA: SupportedAsset = {
  symbol: "TSLA",
  rwaId: "tesla",
  xstocksMint: "TSLA-XSTOCKS-MINT-FIXTURE",
  admittedAt: "2026-12-05T01:32:24Z",
};

beforeEach(() => {
  navState.push.mockClear();
  useShellStore.setState({
    stage: "selecting_asset",
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
});

/** The switcher group's asset cards in DOM order — catalogue order must survive. */
function assetCards(container: HTMLElement): Element[] {
  return [...container.querySelectorAll('[data-slot="asset-card"]')];
}

it("renders exactly the admitted assets as catalogue cards, in catalogue order", () => {
  const { container } = render(<EntryScreen assets={[NVDA, TSLA]} />);
  const cards = assetCards(container);
  expect(cards).toHaveLength(2);
  // NVDA first, TSLA second — order comes from the server-loaded list.
  expect(cards[0]).toHaveTextContent("NVDA");
  expect(cards[1]).toHaveTextContent("TSLA");
  expect(
    cards[0]!.compareDocumentPosition(cards[1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Understand NVDA/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Understand TSLA$/ })).toBeTruthy();
});

it("renders a single admitted asset as one card with no empty state", () => {
  const { container } = render(<EntryScreen assets={[NVDA]} />);
  const group = screen.getByRole("group", { name: UI_STRINGS.entryHeadline });
  // The switcher carries exactly one card and nothing else — catalogue
  // breadth is configuration (SPEC-BE §2.3), never an improvised
  // empty-state filler.
  expect(group.querySelectorAll('[data-slot="asset-card"]')).toHaveLength(1);
  expect(screen.getByRole("button", { name: /^Understand NVDA/ })).toBeTruthy();
  expect(assetCards(container)).toHaveLength(1);
});

it("preselects NVDA with the selection ring and the primary CTA", () => {
  const { container } = render(<EntryScreen assets={[NVDA, TSLA]} />);
  const [nvda, tsla] = assetCards(container);
  // The preselected card carries the emerald selection ring; every card
  // offers the soft-ring hover affordance (SPEC-UIUX §13 selecting_asset
  // row), unselected cards in the subtle border tone.
  expect(nvda).toHaveAttribute("data-selected", "true");
  expect(nvda!.className).toContain("ring-brand-strong");
  expect(nvda!.className).toContain("hover:ring-4");
  expect(tsla!.className).toContain("ring-border-subtle");
  expect(tsla!.className).toContain("hover:ring-4");
  expect(tsla).not.toHaveAttribute("data-selected");
  // The primary CTA lives on the preselected card with its kbd chip.
  const cta = screen.getByRole("button", { name: /^Understand NVDA/ });
  expect(cta).toHaveAttribute("data-variant", "primary");
  expect(cta.querySelector("kbd")).not.toBeNull();
});

it("renders the deck headline in the display face and the issuer explanation verbatim", () => {
  render(<EntryScreen assets={[NVDA, TSLA]} />);
  const headline = screen.getByRole("heading", {
    level: 1,
    name: UI_STRINGS.entryHeadline,
  });
  expect(headline.className).toContain("font-display");
  expect(screen.getByText(UI_STRINGS.issuerExplanation)).toBeTruthy();
});

it("selecting TSLA from its card calls selectAsset and advances the flow", async () => {
  const user = userEvent.setup();
  render(<EntryScreen assets={[NVDA, TSLA]} />);
  await user.click(screen.getByRole("button", { name: /^Understand TSLA$/ }));
  expect(useShellStore.getState().selectedAsset).toBe("TSLA");
  expect(navState.push).toHaveBeenCalledWith(STAGE_ROUTES.analyzing);
});

it("is axe-clean", async () => {
  const { container } = render(<EntryScreen assets={[NVDA, TSLA]} />);
  expect(await axe(container)).toHaveNoViolations();
});
