import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CSSProperties } from "react";

import { PreviewView } from "@/components/preview/preview-view";
import { ReceiptScreen } from "@/components/receipt/receipt-hero";
import { FIXTURE_OK_NVDA, USDC_MINT } from "@/lib/contracts/fixtures";
import type { Receipt } from "@/lib/contracts/receipt";
import type { DecodedInstruction } from "@/lib/contracts/entities";
import type { PreviewResponse, PreviewSuccess } from "@/lib/contracts/preview";
import { UI_STRINGS } from "@/lib/copy/deck";
import { resetReceiptFlowForTest } from "@/lib/state/use-receipt";
import { useShellStore } from "@/lib/state/shell-store";

/**
 * Task 47, the signature moment (SPEC-UIUX §15): the receipt assembling
 * itself. Every motion call in the choreography is observed through a spy
 * in place of `motion/react`, so the assertions pin the animation contract
 * (what animates, in what order, what settles when) without animation
 * frames — the DOM always carries the final values (motion is never
 * essential), and the choreography's clock is driven with fake timers.
 */

/** One choreographed element render, as observed at the motion boundary. */
interface MotionCall {
  tag: string;
  initial: Record<string, number> | undefined;
  animate: Record<string, number> | undefined;
  transition: { duration?: number; delay?: number } | undefined;
  className: unknown;
  dataSlot: unknown;
  style: CSSProperties | undefined;
}

/** Recorded motion calls: one entry per choreographed element render. */
const motionState = vi.hoisted(() => ({ log: [] as unknown[] }));

vi.mock("motion/react", async () => {
  const React = await import("react");
  // vi.mock factories are hoisted above top-level imports, so `react`
  // must be imported dynamically here — a static import would sit below
  // the hoisted factory and read as the jest module boundary's undefined.
  type SpyProps = Record<string, unknown> & { children?: React.ReactNode };
  const spies = new Map<string, React.ComponentType<SpyProps>>();
  // One stable component per tag: identity churn would remount the tree.
  function spyFor(tag: string): React.ComponentType<SpyProps> {
    const existing = spies.get(tag);
    if (existing) return existing;
    const Spy = React.forwardRef(function MotionSpy(props: SpyProps, ref) {
      // The spy sits at the motion boundary: the recorded props are the
      // plain style/transition objects the components hand to motion.
      const initial = props.initial as Record<string, number> | undefined;
      const animate = props.animate as Record<string, number> | undefined;
      const transition = props.transition as MotionCall["transition"];
      const style = props.style as CSSProperties | undefined;
      (motionState.log as MotionCall[]).push({
        tag,
        initial,
        animate,
        transition,
        className: props.className,
        dataSlot: props["data-slot"],
        style,
      });
      // Render the plain element the real motion component would mount:
      // motion's own props are stripped, everything else passes through.
      const rest = { ...props };
      for (const key of ["children", "initial", "animate", "transition", "variants", "exit"] as const) {
        delete rest[key];
      }
      return React.createElement(tag, { ...rest, ref }, props.children);
    });
    spies.set(tag, Spy);
    return Spy;
  }
  return {
    motion: new Proxy(
      {},
      { get: (_target, tag: string) => spyFor(tag) },
    ),
    useReducedMotion: () =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
});

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

const toastState = vi.hoisted(() => ({ promise: vi.fn() }));

vi.mock("sonner", () => ({ toast: { promise: toastState.promise } }));

const DESKTOP_QUERY = "(min-width: 48rem)";
const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

/** The app-shell viewport seam (compare-test stub shape). */
function stubMatchMedia(matches: Record<string, boolean>) {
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

/**
 * Non-expired twin (receipt-test pattern): the choreography plays for a
 * fresh receipt, so the pins observe the fresh-rendering contract.
 */
const FRESH_OK_NVDA: Receipt = {
  ...FIXTURE_OK_NVDA,
  expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
};

/** The fixture's composition split: $101.20 USDC input + $0.40 network fee. */
const USDC_INPUT_PCT = "99.6%";
const NETWORK_FEE_PCT = "0.4%";

/** The choreography's pinned clock (SPEC-UIUX §15: 1.5–2s total). */
const COUNT_MS = 1300;
const MOMENT_MS = 1650;

const PRE_SETTLE = { opacity: 0.45, scale: 0.94 };
const SETTLED = { opacity: 1, scale: 1 };

function mountReceiptScreen(receipt: Receipt = FRESH_OK_NVDA) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("no screen may re-run the pipeline");
    }),
  );
  useShellStore.getState().setReceipt(receipt);
  return render(<ReceiptScreen />);
}

/** Every motion render that carries the named choreography slot. */
function entriesBySlot(slot: string): MotionCall[] {
  return (motionState.log as MotionCall[]).filter(
    (entry) => entry.dataSlot === slot,
  );
}

/** Every motion render that actually declares an animation. */
function motionEntries(): MotionCall[] {
  return (motionState.log as MotionCall[]).filter(
    (entry) => entry.initial !== undefined || entry.animate !== undefined,
  );
}

/** The transition delay of a choreographed entry, asserted numeric first. */
function delayOf(entry: MotionCall): number {
  const delay = entry.transition?.delay;
  expect(delay).toEqual(expect.any(Number));
  return delay!;
}

beforeEach(() => {
  motionState.log.length = 0;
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
  vi.useRealTimers();
});

it("the headline renders the final value from the first paint — the count is presentational", () => {
  vi.useFakeTimers();
  const { container } = mountReceiptScreen();

  // The real, accessible number is in the DOM immediately, before any
  // animation frame: the numeric content never depends on the count.
  expect(screen.getByText("$101.60")).toBeTruthy();

  // The count layer is decoration on top of it: aria-hidden, starting at 0.
  const countLayer = container.querySelector('[data-slot="choreography-count"]');
  expect(countLayer).not.toBeNull();
  expect(countLayer).toHaveAttribute("aria-hidden", "true");
  expect(countLayer).toHaveTextContent("$0.00");

  act(() => {
    vi.advanceTimersByTime(MOMENT_MS);
  });

  // At rest the count layer has handed over: exactly one occurrence.
  expect(container.querySelector('[data-slot="choreography-count"]')).toBeNull();
  expect(container.textContent!.split("$101.60").length - 1).toBe(1);
});

it("the delta badge settles only after the count completes (motion spy sequence)", () => {
  vi.useFakeTimers();
  mountReceiptScreen();

  const badgeEntries = () => entriesBySlot("premium-delta-badge");

  const before = badgeEntries();
  expect(before.length).toBeGreaterThan(0);
  for (const entry of before) {
    expect(entry.animate).not.toEqual(SETTLED);
    expect(entry.initial).toEqual(PRE_SETTLE);
  }

  act(() => {
    vi.advanceTimersByTime(COUNT_MS - 1);
  });
  for (const entry of badgeEntries()) {
    expect(entry.animate).not.toEqual(SETTLED);
  }

  act(() => {
    vi.advanceTimersByTime(1);
  });

  const after = badgeEntries();
  expect(after.length).toBeGreaterThan(before.length);
  expect(after[after.length - 1]!.animate).toEqual(SETTLED);
  // The settle reads as a settle: it arrives from the dimmed resting pose.
  expect(after[after.length - 1]!.initial).toEqual(PRE_SETTLE);
});

it("CategoryBar segments grow to their proportions and source chips pop with scale-in", () => {
  vi.useFakeTimers();
  mountReceiptScreen();

  // The all-in split renders on the receipt with its provider chips.
  expect(screen.getByText(UI_STRINGS.amount.usdcInputLabel)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.amount.networkFeeLabel)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.providerNames.jupiter)).toBeTruthy();
  expect(screen.getByText(UI_STRINGS.providerNames.solana)).toBeTruthy();

  const segments = entriesBySlot("category-segment");
  // The count-up ticks re-render the hero, so each segment logs several
  // times; the assertion reads the distinct marks.
  expect(segments.length).toBeGreaterThanOrEqual(2);
  for (const entry of segments) {
    expect(entry.tag).toBe("div");
    expect(entry.initial).toEqual({ scaleX: 0 });
    expect(entry.animate).toEqual({ scaleX: 1 });
  }
  // Growth targets the real proportions; the grow transform is anchored
  // at the segment's left edge (transform/opacity only — SPEC-FE §1.5).
  const widths = [...new Set(segments.map((entry) => entry.style?.width))];
  expect(widths).toHaveLength(2);
  expect(widths).toContain(USDC_INPUT_PCT);
  expect(widths).toContain(NETWORK_FEE_PCT);

  const chips = entriesBySlot("category-chip");
  expect(chips.length).toBeGreaterThanOrEqual(2);
  for (const entry of chips) {
    expect(entry.tag).toBe("span");
    expect(entry.initial).toEqual({ opacity: 0, scale: 0 });
    expect(entry.animate).toEqual({ opacity: 1, scale: 1 });
  }
  // Chips pop after the segments finish growing (distinct stagger slots).
  const segmentDelays = [...new Set(segments.map(delayOf))];
  expect(segmentDelays).toHaveLength(2);
  const chipDelays = [...new Set(chips.map(delayOf))];
  expect(chipDelays).toHaveLength(2);
  for (const chipDelay of chipDelays) {
    for (const segmentDelay of segmentDelays) {
      expect(chipDelay).toBeGreaterThan(segmentDelay);
    }
  }
});

it("provenance rows cascade in top-to-bottom order", () => {
  vi.useFakeTimers();
  mountReceiptScreen();

  const rows = entriesBySlot("provenance-row");
  // reference value, market price, all-in premium, size impact,
  // platform fee, last-close comparison — the receipt's six rows.
  expect(rows).toHaveLength(6);
  for (const entry of rows) {
    expect(entry.tag).toBe("div");
    expect(entry.initial).toEqual({ opacity: 0, y: 8 });
    expect(entry.animate).toEqual({ opacity: 1, y: 0 });
  }
  // Document order is the cascade order: delays increase top-to-bottom.
  const delays = rows.map(delayOf);
  const sorted = [...delays].sort((a, b) => a - b);
  expect(delays).toEqual(sorted);
  expect(new Set(delays).size).toBe(delays.length);
});

it("a click mid-choreography completes the receipt instantly (skip path)", () => {
  vi.useFakeTimers();
  const { container } = mountReceiptScreen();

  act(() => {
    vi.advanceTimersByTime(300);
  });

  // Mid-count: the presentational layer shows an intermediate value.
  const layer = container.querySelector('[data-slot="choreography-count"]');
  expect(layer).not.toBeNull();
  expect(layer!.textContent).not.toBe("$101.60");
  expect(entriesBySlot("premium-delta-badge").length).toBeGreaterThan(0);
  const logBefore = motionState.log.length;

  fireEvent.click(container.querySelector('[data-slot="receipt-hero"]')!);

  // Final state, instantly: the count layer is gone and the animated
  // wrappers have handed over to plain final markup.
  expect(container.querySelector('[data-slot="choreography-count"]')).toBeNull();
  const badge = container.querySelector<HTMLElement>(
    '[data-slot="premium-delta-badge"]',
  )!;
  expect(badge.style.opacity).toBe("");
  expect(container.querySelectorAll('[data-slot="category-segment"]').length).toBe(
    2,
  );
  // The choreography has stopped: no further motion calls, no further
  // count ticks, however long the clock runs.
  act(() => {
    vi.advanceTimersByTime(MOMENT_MS);
  });
  expect(motionState.log.length).toBe(logBefore);
  expect(container.querySelector('[data-slot="choreography-count"]')).toBeNull();
  expect(container.textContent!.split("$101.60").length - 1).toBe(1);
});

it("prefers-reduced-motion renders the final state immediately with zero animation calls", () => {
  vi.useFakeTimers();
  stubMatchMedia({ [DESKTOP_QUERY]: true, [REDUCE_QUERY]: true });
  const { container } = mountReceiptScreen();

  expect(screen.getByText("$101.60")).toBeTruthy();
  expect(container.querySelector('[data-slot="choreography-count"]')).toBeNull();
  const badge = container.querySelector<HTMLElement>(
    '[data-slot="premium-delta-badge"]',
  )!;
  expect(badge.style.opacity).toBe("");
  expect(motionEntries()).toHaveLength(0);

  // Nothing was scheduled: the state at rest never changes.
  act(() => {
    vi.advanceTimersByTime(MOMENT_MS);
  });
  expect(container.querySelector('[data-slot="choreography-count"]')).toBeNull();
  expect(motionEntries()).toHaveLength(0);
});

describe("preview closing statement", () => {
  const INSTRUCTIONS: DecodedInstruction[] = [
    {
      program: "11111111111111111111111111111111",
      name: "System Transfer",
      mints: [USDC_MINT],
      rawAmounts: ["101200000"],
    },
  ];

  const PREVIEW_OK: PreviewSuccess = {
    unsignedTx: "AWDqtes7QEJDAAAA",
    decodedInstructions: INSTRUCTIONS,
    simulation: {
      ok: true,
      logs: ["Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: success"],
      diagnosticId: "sim_01JDY0000000000000000000000",
    },
    lastValidBlockHeight: 312456789,
    expiresAt: "2026-12-02T15:31:12Z",
    routeHops: FIXTURE_OK_NVDA.routeHops,
    slippageBps: 50,
    feeBps: 10,
    platformFee: null,
  };

  it("fades in as the last element of the view", () => {
    const { container } = render(
      <PreviewView preview={PREVIEW_OK as PreviewResponse} />,
    );

    const statements = entriesBySlot("preview-statement");
    expect(statements).toHaveLength(1);
    const statement = statements[0]!;
    expect(statement.tag).toBe("p");
    expect(statement.initial).toEqual({ opacity: 0 });
    expect(statement.animate).toEqual({ opacity: 1 });
    expect(delayOf(statement)).toBeGreaterThan(0);

    // Still the pinned last element (Task 41): the fade never reorders it.
    expect(
      container.firstElementChild?.lastElementChild?.getAttribute("data-slot"),
    ).toBe("preview-statement");
    expect(screen.getByText(UI_STRINGS.nothingSignedOrSent)).toBeTruthy();
  });

  it("does not animate under prefers-reduced-motion", () => {
    stubMatchMedia({ [REDUCE_QUERY]: true });
    render(<PreviewView preview={PREVIEW_OK as PreviewResponse} />);

    expect(screen.getByText(UI_STRINGS.nothingSignedOrSent)).toBeTruthy();
    expect(motionEntries()).toHaveLength(0);
  });
});
