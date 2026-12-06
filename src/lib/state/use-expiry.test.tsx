import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";

import { PreviewScreen } from "@/components/preview/preflight-phases";
import { ReceiptScreen } from "@/components/receipt/receipt-hero";
import type { PreflightRecord } from "@/lib/contracts/entities";
import { FIXTURE_OK_NVDA } from "@/lib/contracts/fixtures";
import type { PreviewSuccess } from "@/lib/contracts/preview";
import type { Receipt } from "@/lib/contracts/receipt";
import { UI_STRINGS } from "@/lib/copy/deck";
import { isExpired, useExpiry, type ExpiryPolicy } from "@/lib/state/use-expiry";
import { resetReceiptFlowForTest } from "@/lib/state/use-receipt";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

const toastState = vi.hoisted(() => ({ promise: vi.fn() }));

vi.mock("sonner", () => ({ toast: { promise: toastState.promise } }));

const DESKTOP_QUERY = "(min-width: 48rem)";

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

type FetchSpy = Mock<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>;

function stubFetch(respond: () => Response | Promise<Response>): FetchSpy {
  const spy = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () => respond(),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

/** A receipt whose quote expires `seconds` from the (fake) now. */
function receiptExpiringIn(seconds: number, base: Receipt = FIXTURE_OK_NVDA): Receipt {
  return { ...base, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() };
}

/** Distinct refreshed numbers: the swap from $101.60 must be observable. */
const REFRESHED_RECEIPT: Receipt = {
  ...FIXTURE_OK_NVDA,
  premium: {
    ...FIXTURE_OK_NVDA.premium,
    totalCashOutlay: { ...FIXTURE_OK_NVDA.premium.totalCashOutlay, value: 101.61 },
  },
};

const PREFLIGHT_FUNDED: PreflightRecord = {
  sufficient: true,
  taker: "addr:a3f1b2c3d4e5f6a7",
  displayTaker: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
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

function jsonPreview(): Response {
  const success: PreviewSuccess = {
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
    // Computed at response time — always later than the receipt's expiry.
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    routeHops: FIXTURE_OK_NVDA.routeHops,
    slippageBps: 50,
    feeBps: 10,
    platformFee: null,
  };
  return new Response(JSON.stringify(success), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function mountPreview(expiresIn: number) {
  useShellStore.setState({ stage: "preview" });
  useShellStore
    .getState()
    .setReceipt({ ...receiptExpiringIn(expiresIn), preflight: PREFLIGHT_FUNDED });
  return render(<PreviewScreen />);
}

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

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("counts down in one-second ticks and reports null without an expiry", () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook<
    ExpiryPolicy,
    { expiresAt: string | null }
  >(({ expiresAt }) => useExpiry({ expiresAt }), {
    initialProps: { expiresAt: new Date(Date.now() + 10_000).toISOString() },
  });
  expect(result.current.remainingMs).toBe(10_000);
  expect(result.current.stale).toBe(false);

  act(() => {
    vi.advanceTimersByTime(2_000);
  });
  expect(result.current.remainingMs).toBe(8_000);

  rerender({ expiresAt: null });
  expect(result.current.remainingMs).toBeNull();
  expect(result.current.stale).toBe(false);
});

it("fires the threshold refetch at most once per mount — a fresh expiry never re-arms it", () => {
  vi.useFakeTimers();
  const onExpire = vi.fn();
  const { result, rerender } = renderHook(
    ({ expiresAt }) => useExpiry({ expiresAt, onExpire }),
    { initialProps: { expiresAt: new Date(Date.now() + 10_000).toISOString() } },
  );

  // 5s left is the window's edge, not inside it.
  act(() => {
    vi.advanceTimersByTime(5_000);
  });
  expect(result.current.stale).toBe(false);
  expect(onExpire).not.toHaveBeenCalled();

  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(result.current.stale).toBe(true);
  expect(onExpire).toHaveBeenCalledTimes(1);

  // The fresh (swapped) receipt re-arms nothing: past ITS threshold and
  // expiry the hook sits in the expired state — the one unattended run
  // per mount is spent.
  rerender({ expiresAt: new Date(Date.now() + 9_000).toISOString() });
  expect(result.current.stale).toBe(false);
  act(() => {
    vi.advanceTimersByTime(10_000);
  });
  expect(isExpired(result.current)).toBe(true);
  expect(onExpire).toHaveBeenCalledTimes(1);
});

it("never fires on mount inside the window — the stale state renders and user action recovers", () => {
  vi.useFakeTimers();
  const onExpire = vi.fn();
  const expiresAt = new Date(Date.now() + 3_000).toISOString();
  const { result } = renderHook(() => useExpiry({ expiresAt, onExpire }));
  expect(result.current.stale).toBe(true);
  expect(onExpire).not.toHaveBeenCalled();

  act(() => {
    vi.advanceTimersByTime(4_000);
  });
  expect(isExpired(result.current)).toBe(true);
  expect(onExpire).not.toHaveBeenCalled();
});

it("clears the poll timer on unmount — the interval does not survive the route", () => {
  vi.useFakeTimers();
  const setSpy = vi.spyOn(globalThis, "setInterval");
  const clearSpy = vi.spyOn(globalThis, "clearInterval");
  const onExpire = vi.fn();
  const expiresAt = new Date(Date.now() + 10_000).toISOString();
  const { unmount } = renderHook(() => useExpiry({ expiresAt, onExpire }));
  const handle = setSpy.mock.results[0]?.value;
  unmount();
  expect(clearSpy).toHaveBeenCalledWith(handle);

  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(onExpire).not.toHaveBeenCalled();
});

it("test stale banner at expiresAt−5s; one refetch with the notice visible; never a silent swap", async () => {
  vi.useFakeTimers();
  const spy = stubFetch(() =>
    new Response(JSON.stringify(receiptExpiringIn(10, REFRESHED_RECEIPT)), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  useShellStore.getState().setReceipt(receiptExpiringIn(10));
  const { container } = render(<ReceiptScreen />);

  // Mount is quiet: no screen re-runs the pipeline.
  expect(spy).not.toHaveBeenCalled();

  act(() => {
    vi.advanceTimersByTime(6_000);
  });

  const hero = container.querySelector('[data-slot="receipt-hero"]') as HTMLElement;
  // The notice is visible and the old numbers stay while the one refetch runs.
  expect(screen.getByText(UI_STRINGS.staleBanner)).toBeTruthy();
  expect(hero).toHaveTextContent("$101.60");
  expect(hero).toHaveAttribute("data-stale");
  expect(spy).toHaveBeenCalledTimes(1);

  // The forward CTA is disabled; Re-run analysis replaces it as the primary.
  const forward = within(hero).getByRole("button", {
    name: UI_STRINGS.previewUnsignedTransaction,
  });
  expect(forward).toBeDisabled();
  expect(forward.getAttribute("data-variant")).toBe("outline");
  const rerun = within(hero).getByRole("button", { name: UI_STRINGS.rerunAnalysis });
  expect(rerun.getAttribute("data-variant")).toBe("primary");

  // No further fetches without user action.
  act(() => {
    vi.advanceTimersByTime(3_000);
  });
  expect(spy).toHaveBeenCalledTimes(1);

  // The fresh receipt swaps in under the banner — then the banner clears.
  await act(async () => {});
  expect(screen.getByText("$101.61")).toBeTruthy();
  expect(screen.queryByText(UI_STRINGS.staleBanner)).toBeNull();
  expect(
    within(hero).getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeEnabled();
});

it("a lingering reader gets one unattended refetch per mount — the second expiry lands on Refresh", async () => {
  vi.useFakeTimers();
  const spy = stubFetch(() =>
    new Response(JSON.stringify(receiptExpiringIn(10, REFRESHED_RECEIPT)), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  useShellStore.getState().setReceipt(receiptExpiringIn(10));
  const { container } = render(<ReceiptScreen />);

  act(() => {
    vi.advanceTimersByTime(6_000);
  });
  expect(spy).toHaveBeenCalledTimes(1);
  await act(async () => {});

  // Past the swapped receipt's own threshold AND expiry: no second
  // unattended run — the expired state with Refresh as the single action.
  act(() => {
    vi.advanceTimersByTime(11_000);
  });
  await act(async () => {});
  expect(spy).toHaveBeenCalledTimes(1);
  const hero = container.querySelector('[data-slot="receipt-hero"]') as HTMLElement;
  expect(within(hero).getByText(UI_STRINGS.expiredBanner)).toBeTruthy();
  expect(within(hero).queryByRole("button", { name: UI_STRINGS.rerunAnalysis })).toBeNull();
  expect(
    within(hero).getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeDisabled();

  // The user's Refresh is the only way forward — and even its fresh
  // receipt never arms another unattended run.
  fireEvent.click(within(hero).getByRole("button", { name: UI_STRINGS.refresh }));
  expect(spy).toHaveBeenCalledTimes(2);
  await act(async () => {});
  act(() => {
    vi.advanceTimersByTime(16_000);
  });
  await act(async () => {});
  expect(spy).toHaveBeenCalledTimes(2);
  expect(within(hero).getByText(UI_STRINGS.expiredBanner)).toBeTruthy();
});

it("renders the expired state with Refresh as the single action after a failed refetch", async () => {
  vi.useFakeTimers();
  const spy = stubFetch(() => Promise.reject(new Error("network down")));
  useShellStore.getState().setReceipt(receiptExpiringIn(10));
  const { container } = render(<ReceiptScreen />);

  act(() => {
    vi.advanceTimersByTime(6_000);
  });
  expect(spy).toHaveBeenCalledTimes(1);
  await act(async () => {});

  act(() => {
    vi.advanceTimersByTime(5_000);
  });
  await act(async () => {});

  const hero = container.querySelector('[data-slot="receipt-hero"]') as HTMLElement;
  expect(within(hero).getByText(UI_STRINGS.expiredBanner)).toBeTruthy();
  expect(within(hero).queryByRole("button", { name: UI_STRINGS.rerunAnalysis })).toBeNull();
  expect(
    within(hero).getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeDisabled();

  // Refresh is the single flow action, and each click is exactly one fetch.
  const refreshAction = within(hero).getByRole("button", { name: UI_STRINGS.refresh });
  fireEvent.click(refreshAction);
  expect(spy).toHaveBeenCalledTimes(2);
  await act(async () => {});
  fireEvent.click(refreshAction);
  expect(spy).toHaveBeenCalledTimes(3);
});

it("the receipt's poll timer unmounts on route change (interval cleared)", () => {
  vi.useFakeTimers();
  const clearSpy = vi.spyOn(globalThis, "clearInterval");
  const spy = stubFetch(() => new Promise<Response>(() => {}));
  useShellStore.getState().setReceipt(receiptExpiringIn(10));
  const { unmount } = render(<ReceiptScreen />);
  unmount();
  expect(clearSpy).toHaveBeenCalled();

  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(spy).not.toHaveBeenCalled();
});

it("preview expiry requires the confirm dialog before a second POST — the old transaction is never reused", async () => {
  vi.useFakeTimers();
  const spy = stubFetch(jsonPreview);
  const { container } = mountPreview(10);

  const confirmBox = screen.getByRole("checkbox", {
    name: UI_STRINGS.previewScreen.confirmLabel,
  });
  fireEvent.click(confirmBox);
  fireEvent.click(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  );
  expect(spy).toHaveBeenCalledTimes(1);
  await act(async () => {});
  expect(screen.getByText("System Transfer")).toBeTruthy();

  // Inside the window the notice shows and the decoded numbers dim.
  act(() => {
    vi.advanceTimersByTime(6_000);
  });
  expect(screen.getByText(UI_STRINGS.staleBanner)).toBeTruthy();
  const tx = container.querySelector('[data-slot="preview-tx-surface"]');
  expect(tx?.className).toContain("opacity-60");

  // Expiry passes while mounted: the old transaction drops, confirmation voids.
  act(() => {
    vi.advanceTimersByTime(5_000);
  });
  await act(async () => {});
  expect(screen.queryByText("System Transfer")).toBeNull();
  expect(
    screen.getByRole("progressbar", { name: UI_STRINGS.previewScreen.progressLabel }),
  ).toHaveAttribute("aria-valuenow", "33");
  const confirmAfterExpiry = screen.getByRole("checkbox", {
    name: UI_STRINGS.previewScreen.confirmLabel,
  });
  expect(confirmAfterExpiry).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  ).toBeDisabled();
  // No automatic second POST ever fired.
  expect(spy).toHaveBeenCalledTimes(1);

  // Ticking the confirm dialog again is what unlocks the second POST.
  fireEvent.click(confirmAfterExpiry);
  fireEvent.click(
    screen.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
  );
  expect(spy).toHaveBeenCalledTimes(2);
  await act(async () => {});
  expect(screen.getByText("System Transfer")).toBeTruthy();
});

it("the preview shows the stale notice in the window and never POSTs on its own", () => {
  vi.useFakeTimers();
  const spy = stubFetch(() => new Promise<Response>(() => {}));
  const { container } = mountPreview(10);

  expect(screen.queryByText(UI_STRINGS.staleBanner)).toBeNull();
  act(() => {
    vi.advanceTimersByTime(6_000);
  });
  expect(screen.getByText(UI_STRINGS.staleBanner)).toBeTruthy();
  expect(spy).not.toHaveBeenCalled();
  expect(container.querySelector('[data-slot="preflight-panel"]')).toBeTruthy();
});
