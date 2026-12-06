import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import {
  TermsDialog,
  TermsRouteFallback,
} from "@/components/terms/terms-dialog";
import type { GeneratedEvidence } from "@/lib/config/evidence.generated";
import { UI_STRINGS } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

// Per-slot honesty fixture: NVDX carries the xStocks terms but no Ondo
// docs URL yet; nvda/tsla keep their full generated manifests.
vi.mock("@/lib/config/evidence.generated", async (importOriginal) => {
  const original = await importOriginal<{ EVIDENCE: GeneratedEvidence }>();
  const nvda = original.EVIDENCE.manifests.nvda;
  if (!nvda) throw new Error("fixture: the generated evidence lacks nvda");
  return {
    EVIDENCE: {
      supportedAssets: original.EVIDENCE.supportedAssets,
      manifests: {
        ...original.EVIDENCE.manifests,
        nvdx: { ...nvda, issuerDocs: { xstocksTermsUrl: nvda.issuerDocs.xstocksTermsUrl } },
      },
    },
  };
});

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

const XSTOCKS_TERMS_URL = "https://xstocks.fi/documents/xstocks-terms-of-service.pdf";
const ONDO_DOCS_URL = "https://docs.ondo.finance/ondo-stocks/overview";

beforeEach(() => {
  navState.push.mockClear();
  vi.unstubAllGlobals();
  stubMatchMedia({ [DESKTOP_QUERY]: true });
  useShellStore.setState({ selectedAsset: "NVDA", stage: "receipt" });
});

/** Opens the terms surface from its fixed "Review issuer terms" trigger. */
async function openTerms(symbol = "NVDA") {
  const user = userEvent.setup();
  render(<TermsDialog symbol={symbol} />);
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  );
}

it("renders the Dialog branch on desktop with both issuer-doc link-outs and Back to flow", async () => {
  const { container } = render(<TermsDialog symbol="NVDA" />);
  // The viewport seam mounts the Dialog branch, never the drawer.
  expect(container.querySelector('[data-detail-surface="dialog"]')).not.toBeNull();
  expect(container.querySelector('[data-detail-surface="drawer"]')).toBeNull();

  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  );

  expect(
    screen.getByRole("dialog", { name: UI_STRINGS.terms.heading }),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", XSTOCKS_TERMS_URL);
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.ondoEligibility }),
  ).toHaveAttribute("href", ONDO_DOCS_URL);
  expect(
    screen.getByRole("button", { name: UI_STRINGS.backToFlow }),
  ).toBeTruthy();
});

it("renders the vaul drawer branch on mobile with the grab handle and the same body", async () => {
  stubMatchMedia({ [DESKTOP_QUERY]: false });
  const { container } = render(<TermsDialog symbol="NVDA" />);
  expect(container.querySelector('[data-detail-surface="drawer"]')).not.toBeNull();
  expect(container.querySelector('[data-detail-surface="dialog"]')).toBeNull();

  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  );

  const drawerContent = document.querySelector('[data-slot="drawer-content"]');
  expect(drawerContent).not.toBeNull();
  // The vaul grab handle ships inside DrawerContent.
  expect(drawerContent!.querySelector(".h-2.w-\\[100px\\]")).not.toBeNull();
  // T37 consumer carry: the mobile drawer restores the title↔body gap.
  const body = drawerContent!.querySelector(".mx-auto.w-full.max-w-xl");
  expect(body).toHaveClass("flex", "flex-col", "gap-2");

  expect(screen.getByText(UI_STRINGS.terms.heading)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", XSTOCKS_TERMS_URL);
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.ondoEligibility }),
  ).toHaveAttribute("href", ONDO_DOCS_URL);
  expect(
    screen.getByRole("button", { name: UI_STRINGS.backToFlow }),
  ).toBeTruthy();
});

it("omits the observed-at row when termsObservedAt is not provided", async () => {
  await openTerms();
  expect(screen.queryByText(UI_STRINGS.terms.observedAtLabel)).toBeNull();
});

it("renders the observed-at row when termsObservedAt is provided", async () => {
  const user = userEvent.setup();
  render(<TermsDialog symbol="NVDA" termsObservedAt="2026-12-05T01:32:24Z" />);
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  );
  expect(screen.getByText(UI_STRINGS.terms.observedAtLabel)).toBeTruthy();
  expect(screen.getByText("2026-12-05T01:32:24Z")).toBeTruthy();
});

it("renders the observed timestamp exactly once when a doc slot is missing", async () => {
  // NVDX: the xStocks doc links, the Ondo slot notices — the labelled
  // row is the single rendering of the timestamp (fix round 1).
  const user = userEvent.setup();
  render(<TermsDialog symbol="NVDX" termsObservedAt="2026-12-05T01:32:24Z" />);
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  );
  expect(screen.getByText(UI_STRINGS.terms.observedAtLabel)).toBeTruthy();
  expect(screen.getAllByText("2026-12-05T01:32:24Z")).toHaveLength(1);
});

it("renders the unavailable-docs notice for a symbol with no evidence manifest", async () => {
  await openTerms("SPY");

  expect(
    document.querySelector('[data-slot="terms-doc-unavailable"]'),
  ).not.toBeNull();
  expect(
    screen.queryByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toBeNull();
  expect(
    screen.queryByRole("link", { name: UI_STRINGS.terms.ondoEligibility }),
  ).toBeNull();
});

it("renders the notice per missing doc slot while the present doc still links", async () => {
  // The mocked NVDX evidence carries the xStocks terms but no Ondo URL.
  await openTerms("NVDX");

  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", XSTOCKS_TERMS_URL);
  const notices = document.querySelectorAll(
    '[data-slot="terms-doc-unavailable"]',
  );
  expect(notices).toHaveLength(1);
  expect(notices[0]!.textContent).toContain(UI_STRINGS.terms.docUnavailable);
});

it("is axe-clean on the open dialog branch", async () => {
  await openTerms();
  expect(await axe(document.body)).toHaveNoViolations();
});

it("is axe-clean on the open drawer branch (the mobile surface's first axe pass)", async () => {
  stubMatchMedia({ [DESKTOP_QUERY]: false });
  await openTerms();
  expect(await axe(document.body)).toHaveNoViolations();
});

it("route fallback renders the terms surface for the selected asset and Back to flow returns to the stage route", async () => {
  useShellStore.setState({ selectedAsset: "NVDA", stage: "receipt" });
  const user = userEvent.setup();
  render(<TermsRouteFallback />);

  expect(
    screen.getByRole("heading", { name: UI_STRINGS.terms.heading }),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", XSTOCKS_TERMS_URL);

  await user.click(screen.getByRole("button", { name: UI_STRINGS.backToFlow }));
  expect(navState.push).toHaveBeenCalledWith("/receipt");
});

it("route fallback Back to flow goes to the entry when no stage is active", async () => {
  useShellStore.setState({ selectedAsset: "NVDA", stage: "loading" });
  const user = userEvent.setup();
  render(<TermsRouteFallback />);

  await user.click(screen.getByRole("button", { name: UI_STRINGS.backToFlow }));
  expect(navState.push).toHaveBeenCalledWith("/");
});
