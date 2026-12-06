"use client";

import { motion, useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";

import { CommandMenu } from "@/components/chrome/command-menu";
import { FooterNotice } from "@/components/chrome/footer-notice";
import { GRID_CONFIG, type Viewport } from "@/lib/state/grid-config";
import { stageForRoute, useShellStore } from "@/lib/state/shell-store";

/** SPEC-FE §1.3 single easing: ease-out-expo, 150–400ms band. */
const MORPH_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];
const MORPH_DURATION_S = 0.3;

const DESKTOP_QUERY = "(min-width: 48rem)";
const FORCED_COLORS_QUERY = "(forced-colors: active)";

function subscribeToMediaQuery(query: string) {
  return (onStoreChange: () => void) => {
    const mediaQuery = window.matchMedia(query);
    mediaQuery.addEventListener("change", onStoreChange);
    return () => mediaQuery.removeEventListener("change", onStoreChange);
  };
}

const subscribeDesktop = subscribeToMediaQuery(DESKTOP_QUERY);
const subscribeForcedColors = subscribeToMediaQuery(FORCED_COLORS_QUERY);

function useViewport(): Viewport {
  return useSyncExternalStore(
    subscribeDesktop,
    () => (window.matchMedia(DESKTOP_QUERY).matches ? "desktop" : "mobile"),
    () => "desktop",
  );
}

function useForcedColors(): boolean {
  return useSyncExternalStore(
    subscribeForcedColors,
    () => window.matchMedia(FORCED_COLORS_QUERY).matches,
    () => false,
  );
}

/**
 * The one persistent composition (SPEC-FE §1.4, modeled on cal.com's
 * Booker): a single CSS grid whose template morphs between
 * `GRID_CONFIG[stage]` entries. Nothing unmounts between stages; the
 * morph is the one sanctioned layout animation and snaps under
 * prefers-reduced-motion or forced-colors. The grid is the app's one
 * `<main>` landmark: every stage's content lands inside it, while the
 * footer notice and command menu stay outside. Pages render their
 * content as direct grid children (StageSection), so the landmark lives
 * here rather than per page.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const stage = useShellStore((state) => state.stage);
  const setStage = useShellStore((state) => state.setStage);
  const pathname = usePathname();
  const viewport = useViewport();
  const forcedColors = useForcedColors();
  const reducedMotion = useReducedMotion();

  // Rehydrate after the first render (persist uses skipHydration): the
  // server HTML and the first client render both show the default
  // stage, and a persisted mid-flow stage fades in post-hydration
  // instead of failing hydration.
  useEffect(() => {
    void useShellStore.persist.rehydrate();
  }, []);

  // SPEC-FE §1.4: routes are the URL truth — the store rehydrates
  // stage from the route on load and on navigation. Declared after the
  // rehydrate effect so a persisted stage never overwrites the route
  // on a mid-flow reload; per-page mount sets are idempotent
  // duplicates of this.
  useEffect(() => {
    const routeStage = stageForRoute(pathname);
    if (routeStage && useShellStore.getState().stage !== routeStage) {
      setStage(routeStage);
    }
  }, [pathname, setStage]);

  const animate = reducedMotion !== true && !forcedColors;
  const template = GRID_CONFIG[stage][viewport];
  const morph = {
    gridTemplateAreas: template.areas,
    gridTemplateColumns: template.columns,
    gridTemplateRows: template.rows,
  } as const;

  return (
    <div className="max-w-wrapper px-4 py-6 sm:px-6 md:px-8 md:py-10">
      {animate ? (
        <motion.main
          className="grid gap-4 md:gap-6"
          style={{ display: "grid" }}
          initial={false}
          animate={morph}
          transition={{ duration: MORPH_DURATION_S, ease: MORPH_EASE }}
          aria-live="polite"
          data-slot="composition"
        >
          {children}
        </motion.main>
      ) : (
        <main
          className="grid gap-4 md:gap-6"
          style={{ display: "grid", ...morph }}
          aria-live="polite"
          data-slot="composition"
        >
          {children}
        </main>
      )}
      <FooterNotice />
      <CommandMenu />
    </div>
  );
}
