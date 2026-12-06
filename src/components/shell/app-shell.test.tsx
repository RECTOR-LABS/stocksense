import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { AppShell } from "@/components/shell/app-shell";
import { FooterNotice } from "@/components/chrome/footer-notice";
import { StageSection } from "@/components/shell/stage-section";
import { GRID_CONFIG } from "@/lib/state/grid-config";
import {
  SHELL_STORAGE_KEY,
  STAGE_ROUTES,
  closeShellPersistWriteGuardForTest,
  useShellStore,
  type Stage,
} from "@/lib/state/shell-store";

/**
 * Motion spy: the shell must invoke no layout animation under
 * prefers-reduced-motion or forced-colors, and must pass the pinned
 * grid-template strings to motion otherwise.
 */
const motionState = vi.hoisted(() => ({
  reduced: false as boolean | null,
  spied: [] as string[],
  lastProps: null as Record<string, unknown> | null,
}));

vi.mock("motion/react", async () => {
  // Static `import React` cannot work here: vi.mock hoists this factory
  // above module import bindings, so the binding would be uninitialized.
  const React = await import("react");
  const spies = new Map<string, React.FC<Record<string, unknown>>>();
  return {
    motion: new Proxy(
      {},
      {
        get: (_target, tag: string) => {
          let spy = spies.get(tag);
          if (!spy) {
            spy = function MotionSpy(props) {
              motionState.spied.push(tag);
              motionState.lastProps = props;
              const rest = { ...(props as Record<string, unknown>) };
              delete rest.animate;
              delete rest.transition;
              return React.createElement(tag, rest);
            };
            spies.set(tag, spy);
          }
          return spy;
        },
      },
    ),
    useReducedMotion: () => motionState.reduced,
  };
});

const navState = vi.hoisted(() => ({
  push: vi.fn(),
  pathname: "/" as string | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
  usePathname: () => navState.pathname,
}));

// cmdk measures its list with ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** The verbatim non-advisory notice, SPEC-UIUX §5.3. */
const NOTICE =
  "StockSense provides an informational comparison and non-broadcast simulation, not investment, legal, or tax advice. A tokenized stock is not a share. Premiums, discounts, and impact estimates are not profit forecasts. You are responsible for reviewing issuer terms and local eligibility.";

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
      }) as unknown as MediaQueryList,
  );
}

/** Area names in the order they appear in a pinned `areas` string. */
function areaNames(areas: string): string[] {
  const rows = areas.split('"').filter((row) => row.trim());
  return [...new Set(rows.flatMap((row) => row.trim().split(/\s+/)))];
}

function stageEntries(): [Stage, "mobile" | "desktop"][] {
  const entries: [Stage, "mobile" | "desktop"][] = [];
  for (const stage of Object.keys(GRID_CONFIG) as Stage[]) {
    for (const viewport of ["mobile", "desktop"] as const) {
      entries.push([stage, viewport]);
    }
  }
  return entries;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  window.HTMLElement.prototype.scrollIntoView = () => {};
  closeShellPersistWriteGuardForTest();
  sessionStorage.clear();
  navState.push.mockClear();
  navState.pathname = "/";
  motionState.spied.length = 0;
  motionState.lastProps = null;
  motionState.reduced = false;
  useShellStore.setState({ stage: "receipt" });
  stubMatchMedia({ "(min-width: 48rem)": true });
});

it("a mid-flow reload keeps the persisted session but never overrides the route stage", async () => {
  sessionStorage.setItem(
    SHELL_STORAGE_KEY,
    JSON.stringify({
      state: { stage: "receipt", selectedAsset: "TSLA", amountUsd: 250 },
      version: 0,
    }),
  );

  // Route rehydration (Task 33+): every page sets its stage on mount,
  // in a child effect — which fires before AppShell's rehydrate effect.
  // The persisted record must survive that write.
  function PageStub() {
    useEffect(() => {
      useShellStore.getState().setStage("receipt");
    }, []);
    return <StageSection area="header">header</StageSection>;
  }

  render(
    <AppShell>
      <PageStub />
    </AppShell>,
  );

  await waitFor(() =>
    expect(useShellStore.getState().selectedAsset).toBe("TSLA"),
  );
  expect(useShellStore.getState().amountUsd).toBe(250);
  // SPEC-FE §1.4: routes are the URL truth — the persisted stage never
  // overrides the route the user reloaded (pathname "/" → selecting_asset).
  expect(useShellStore.getState().stage).toBe("selecting_asset");
});

it.each(stageEntries())(
  "%s × %s renders every stage section on the pinned composition",
  (stage, viewport) => {
    const template = GRID_CONFIG[stage][viewport];
    useShellStore.setState({ stage });
    stubMatchMedia({ "(min-width: 48rem)": viewport === "desktop" });
    // The composition table is pinned in the snapped branch; the motion
    // values are asserted separately below.
    motionState.reduced = true;
    // The shell reconciles stage from the route; loading has no route,
    // so its reconciliation is a no-op.
    navState.pathname = stage === "loading" ? null : STAGE_ROUTES[stage];

    const names = areaNames(template.areas);
    const { container } = render(
      <AppShell>
        {names.map((name) => (
          <StageSection key={name} area={name as never}>
            {name}
          </StageSection>
        ))}
      </AppShell>,
    );

    const composition = container.querySelector<HTMLElement>(
      '[data-slot="composition"]',
    );
    expect(composition).not.toBeNull();
    expect(composition?.getAttribute("aria-live")).toBe("polite");
    // jsdom serializes the longhands into the `grid-template` shorthand in
    // the attribute; the CSSOM longhands preserve the pinned literals.
    expect(composition?.style.gridTemplateAreas).toBe(template.areas);
    expect(composition?.style.gridTemplateColumns).toBe(template.columns);
    expect(composition?.style.gridTemplateRows).toBe(template.rows);
    for (const name of names) {
      expect(screen.getByText(name)).toHaveClass(`[grid-area:${name}]`);
    }
  },
);

it("invokes no layout animation when prefers-reduced-motion is set", () => {
  motionState.reduced = true;
  stubMatchMedia({
    "(min-width: 48rem)": true,
    "(prefers-reduced-motion: reduce)": true,
  });

  render(
    <AppShell>
      <StageSection area="header">header</StageSection>
    </AppShell>,
  );

  expect(motionState.spied).toEqual([]);
});

it("invokes no layout animation under forced-colors", () => {
  stubMatchMedia({
    "(min-width: 48rem)": true,
    "(forced-colors: active)": true,
  });

  render(
    <AppShell>
      <StageSection area="header">header</StageSection>
    </AppShell>,
  );

  expect(motionState.spied).toEqual([]);
});

it("morphs the composition through motion with the pinned grid values", () => {
  const template = GRID_CONFIG.receipt.desktop;
  navState.pathname = STAGE_ROUTES.receipt;
  render(
    <AppShell>
      <StageSection area="header">header</StageSection>
    </AppShell>,
  );

  expect(motionState.spied).toEqual(["main"]);
  expect(motionState.lastProps?.animate).toEqual({
    gridTemplateAreas: template.areas,
    gridTemplateColumns: template.columns,
    gridTemplateRows: template.rows,
  });
});

it("renders the composition as the one main landmark", () => {
  // SPEC-FE §2: pages render StageSections as direct grid children, so
  // the shell owns the app's single <main> (Task 36 fix round: the
  // scaffold page's landmark was removed with its page).
  navState.pathname = STAGE_ROUTES.selecting_asset;
  motionState.reduced = true;
  render(
    <AppShell>
      <StageSection area="header">
        <h1>What would you like to understand?</h1>
      </StageSection>
    </AppShell>,
  );

  const main = screen.getByRole("main");
  expect(main.getAttribute("data-slot")).toBe("composition");
  expect(
    main.querySelector('[data-area="header"]'),
  ).not.toBeNull();
});

it("the shell has no axe violations", async () => {
  const { container } = render(
    <AppShell>
      <StageSection area="header">
        <h1>What would you like to understand?</h1>
      </StageSection>
    </AppShell>,
  );

  expect(await axe(container)).toHaveNoViolations();
});

it("FooterNotice contains the exact non-advisory notice", () => {
  render(<FooterNotice />);
  expect(screen.getByText(NOTICE)).toBeInTheDocument();
});

it("⌘K opens the command menu; jumping to an asset selects it and returns to the entry", async () => {
  const user = userEvent.setup();
  render(
    <AppShell>
      <StageSection area="header">header</StageSection>
    </AppShell>,
  );

  fireEvent.keyDown(window, { key: "k", metaKey: true });
  expect(await screen.findByRole("dialog")).toBeInTheDocument();

  await user.click(screen.getByText("NVDA"));
  await waitFor(() =>
    expect(useShellStore.getState().selectedAsset).toBe("NVDA"),
  );
  expect(navState.push).toHaveBeenCalledWith("/");
});

it("jumping to a stage navigates to its route", async () => {
  const user = userEvent.setup();
  render(
    <AppShell>
      <StageSection area="header">header</StageSection>
    </AppShell>,
  );

  fireEvent.keyDown(window, { key: "k", metaKey: true });
  expect(await screen.findByRole("dialog")).toBeInTheDocument();

  await user.click(screen.getByText("Receipt"));
  expect(navState.push).toHaveBeenCalledWith(STAGE_ROUTES.receipt);
});
