import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import {
  beforeEach,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { PreviewScreen } from "@/components/preview/preflight-phases";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { PreflightRecord } from "@/lib/contracts/entities";
import { FIXTURE_OK_NVDA } from "@/lib/contracts/fixtures";
import type { PreviewResponse, PreviewSuccess } from "@/lib/contracts/preview";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { UI_STRINGS } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

const DEMO_TAKER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

const PREFLIGHT_FUNDED: PreflightRecord = {
  sufficient: true,
  taker: "addr:a3f1b2c3d4e5f6a7",
  displayTaker: DEMO_TAKER,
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

/** Honest data fixture: the shortfall rides on the ok receipt (SPEC-BE §7). */
const PREFLIGHT_UNFUNDED: PreflightRecord = {
  ...PREFLIGHT_FUNDED,
  sufficient: false,
  actualUsdcBase: "4321",
  shortfall: { usdcBase: "101195679", solLamports: "0" },
};

const RECEIPT_FUNDED = { ...FIXTURE_OK_NVDA, preflight: PREFLIGHT_FUNDED };
const RECEIPT_UNFUNDED = { ...FIXTURE_OK_NVDA, preflight: PREFLIGHT_UNFUNDED };

const PREVIEW_OK: PreviewSuccess = {
  unsignedTx: "AWDqtes7QEJDAAAA",
  decodedInstructions: [
    {
      program: "11111111111111111111111111111111",
      name: "System Transfer",
      mints: ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"],
      rawAmounts: ["101200000"],
    },
  ],
  simulation: {
    ok: true,
    logs: ["Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: success"],
    diagnosticId: "sim_01JDY0000000000000000000000",
  },
  lastValidBlockHeight: 315000456,
  expiresAt: "2026-12-02T15:31:12Z",
  routeHops: FIXTURE_OK_NVDA.routeHops,
  slippageBps: 50,
  feeBps: 10,
  platformFee: null,
};

/** Honest domain-failure fixture: a 200 BlockedReceipt, never a fabricated pass. */
const PREVIEW_BLOCKED: BlockedReceipt = {
  status: "blocked",
  reason: "FUNDED_TAKER_INSUFFICIENT",
  explanation: COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whyItMatters,
  safeNextAction: COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction,
  detail: {
    actualUsdc: "4321",
    requiredUsdc: "101200000",
    actualSolLamports: "99",
    requiredSolLamports: "1525585",
  },
  asOf: "2026-12-02T15:30:40Z",
};

type FetchSpy = Mock<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>;

function stubFetch(body: () => unknown): FetchSpy {
  const spy = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () =>
      new Response(JSON.stringify(body()), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

function stubFetchFailing(): FetchSpy {
  const spy = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () => {
      throw new Error("no request may fire in this state");
    },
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
  useShellStore.setState({
    stage: "preview",
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: FIXTURE_OK_NVDA.receiptId,
    expiresAt: FIXTURE_OK_NVDA.expiresAt,
    receipt: undefined,
  });
});

function renderWithReceipt(receipt: typeof RECEIPT_FUNDED | BlockedReceipt | undefined) {
  if (receipt !== undefined) {
    useShellStore.getState().setReceipt(receipt);
  }
  return render(<PreviewScreen />);
}

it("renders three labeled phases in order with a named progress bar", () => {
  stubFetchFailing();
  const { container } = renderWithReceipt(RECEIPT_FUNDED);

  const phases = container.querySelector('[data-slot="preview-phases"]');
  expect(phases).not.toBeNull();
  const labels = [...phases!.querySelectorAll("li")].map((li) => li.textContent);
  expect(labels).toEqual([
    UI_STRINGS.previewScreen.phasePreflight,
    UI_STRINGS.previewScreen.phaseDecode,
    UI_STRINGS.previewScreen.phaseSimulation,
  ]);

  const bar = screen.getByRole("progressbar", {
    name: UI_STRINGS.previewScreen.progressLabel,
  });
  expect(bar).toHaveAttribute("aria-valuenow", "33");
});

it("shows the funded demo address, the no-private-key notice, and keeps the preview button disabled until the confirmation is checked", async () => {
  const spy = stubFetchFailing();
  const user = userEvent.setup();
  renderWithReceipt(RECEIPT_FUNDED);

  expect(screen.getByText(DEMO_TAKER)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.fundedTakerNotice)).toBeTruthy();

  const button = screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction });
  expect(button).toBeDisabled();

  // A click on the disabled button must not reach the network.
  await user.click(button);
  expect(spy).not.toHaveBeenCalled();

  await user.click(screen.getByRole("checkbox", { name: UI_STRINGS.previewScreen.confirmLabel }));
  expect(button).toBeEnabled();
  expect(spy).not.toHaveBeenCalled();
});

it("shows actual vs required balances and the deck's FUNDED_TAKER_INSUFFICIENT copy for an unfunded preflight, with no funds request", () => {
  const spy = stubFetchFailing();
  const { container } = renderWithReceipt(RECEIPT_UNFUNDED);

  expect(screen.getByText(PREFLIGHT_UNFUNDED.actualUsdcBase)).toBeTruthy();
  expect(screen.getByText(PREFLIGHT_UNFUNDED.requiredUsdcBase)).toBeTruthy();
  const banner = container.querySelector('[data-slot="inline-banner"]');
  expect(banner).not.toBeNull();
  expect(banner!.textContent).toContain(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed);
  expect(banner!.textContent).toContain(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whyItMatters);
  expect(screen.getByText(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction)).toBeTruthy();

  // The screen never asks for funds or an address: nothing was sent anywhere.
  expect(spy).not.toHaveBeenCalled();
});

it("sends only the receiptId — never an address — and renders the preview with the closing statement on success", async () => {
  const spy = stubFetch(() => PREVIEW_OK);
  const user = userEvent.setup();
  renderWithReceipt(RECEIPT_FUNDED);

  await user.click(screen.getByRole("checkbox", { name: UI_STRINGS.previewScreen.confirmLabel }));
  await user.click(screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }));

  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]?.[0]).toBe("/api/preview");
  const sent = JSON.parse(String(spy.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
  expect(sent).toEqual({ receiptId: FIXTURE_OK_NVDA.receiptId });
  expect(String(spy.mock.calls[0]?.[1]?.body)).not.toContain(DEMO_TAKER);

  // PreviewView renders with the closing statement pinned, and the flow
  // reached its last phase.
  expect(await screen.findByText("System Transfer")).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.nothingSignedOrSent)).toBeTruthy();
  const bar = screen.getByRole("progressbar", {
    name: UI_STRINGS.previewScreen.progressLabel,
  });
  expect(bar).toHaveAttribute("aria-valuenow", "100");
});

it("renders a blocked preview as a full-stage block: balances shown, Start over primary, Review issuer terms secondary, and never the closing statement", async () => {
  stubFetch(() => PREVIEW_BLOCKED);
  const user = userEvent.setup();
  const { container } = renderWithReceipt(RECEIPT_FUNDED);

  await user.click(screen.getByRole("checkbox", { name: UI_STRINGS.previewScreen.confirmLabel }));
  await user.click(screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }));

  expect(await screen.findByText(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed)).toBeTruthy();
  // The block's own detail carries the actual vs required balances verbatim.
  expect(screen.getByText("4321")).toBeTruthy();
  expect(screen.getByText("101200000")).toBeTruthy();

  // Fixed statement policy: only a successful preview renders the statement.
  expect(screen.queryByText(UI_STRINGS.nothingSignedOrSent)).toBeNull();

  const actions = container.querySelector('[data-slot="preview-blocked-actions"]');
  expect(actions).not.toBeNull();
  const startOver = within(actions as HTMLElement).getByRole("button", {
    name: UI_STRINGS.startOver,
  });
  expect(startOver).toBeTruthy();
  // The terms action opens the issuer terms surface in place; the
  // manifest's link-outs live inside it.
  const terms = within(actions as HTMLElement).getByRole("button", {
    name: UI_STRINGS.reviewIssuerTerms,
  });
  await user.click(terms);
  expect(screen.getByRole("dialog", { name: UI_STRINGS.terms.heading })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", "https://xstocks.fi/documents/xstocks-terms-of-service.pdf");
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.ondoEligibility }),
  ).toHaveAttribute("href", "https://docs.ondo.finance/ondo-stocks/overview");
  await user.click(screen.getByRole("button", { name: UI_STRINGS.backToFlow }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  // The flow returned to the last completed phase — no fake completion.
  const bar = screen.getByRole("progressbar", {
    name: UI_STRINGS.previewScreen.progressLabel,
  });
  expect(bar).toHaveAttribute("aria-valuenow", "33");
});

it("renders a stored blocked receipt as the full stage with Start over and no fabricated issuer link", () => {
  stubFetchFailing();
  const { container } = renderWithReceipt(PREVIEW_BLOCKED);

  expect(screen.getByText(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed)).toBeTruthy();
  const actions = container.querySelector('[data-slot="preview-blocked-actions"]');
  expect(actions).not.toBeNull();
  expect(
    within(actions as HTMLElement).getByRole("button", { name: UI_STRINGS.startOver }),
  ).toBeTruthy();
  expect(
    within(actions as HTMLElement).queryByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  ).toBeNull();
  expect(container.textContent).not.toContain(UI_STRINGS.nothingSignedOrSent);
});

it("shows a transport failure honestly and returns to the preflight phase without a statement", async () => {
  const failing: FetchSpy = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () => new Response(JSON.stringify({ error: "taker_not_configured" }), { status: 503 }),
  );
  vi.stubGlobal("fetch", failing);
  const user = userEvent.setup();
  renderWithReceipt(RECEIPT_FUNDED);

  await user.click(screen.getByRole("checkbox", { name: UI_STRINGS.previewScreen.confirmLabel }));
  await user.click(screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }));

  expect(await screen.findByText(UI_STRINGS.previewScreen.requestFailed)).toBeTruthy();
  expect(screen.queryByText(UI_STRINGS.nothingSignedOrSent)).toBeNull();
  const bar = screen.getByRole("progressbar", {
    name: UI_STRINGS.previewScreen.progressLabel,
  });
  expect(bar).toHaveAttribute("aria-valuenow", "33");
});

it("renders the pending skeleton without any action or request before the receipt arrives", () => {
  const spy = stubFetchFailing();
  const { container } = renderWithReceipt(undefined);

  expect(container.querySelector('[data-slot="preview-skeleton"]')).not.toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(spy).not.toHaveBeenCalled();
});

it("is axe-clean in the preflight phase", async () => {
  stubFetchFailing();
  const { container } = renderWithReceipt(RECEIPT_FUNDED);
  expect(await axe(container)).toHaveNoViolations();
});

it("is axe-clean on the success state", async () => {
  stubFetch(() => PREVIEW_OK);
  const user = userEvent.setup();
  const { container } = renderWithReceipt(RECEIPT_FUNDED);

  await user.click(screen.getByRole("checkbox", { name: UI_STRINGS.previewScreen.confirmLabel }));
  await user.click(screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }));
  await screen.findByText(UI_STRINGS.nothingSignedOrSent);

  expect(await axe(container)).toHaveNoViolations();
});
