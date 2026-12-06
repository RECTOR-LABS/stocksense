"use client";

import { useSyncExternalStore, type ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";

/** The app's one viewport seam (SPEC-FE §1.2): desktop is ≥48rem. */
const DESKTOP_QUERY = "(min-width: 48rem)";

function subscribeDesktop(onStoreChange: () => void) {
  const mediaQuery = window.matchMedia(DESKTOP_QUERY);
  mediaQuery.addEventListener("change", onStoreChange);
  return () => mediaQuery.removeEventListener("change", onStoreChange);
}

/**
 * Viewport seam for the modal→drawer pair: true on desktop. The server
 * snapshot matches the app-shell seam (desktop) so hydration never flips.
 */
export function useIsDesktopViewport(): boolean {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true,
  );
}

export interface DetailSurfaceProps {
  /** The trigger control, rendered identically on both branches. */
  trigger: ReactNode;
  /** The surface's accessible name — deck copy. */
  title: string;
  /** The body, authored once and rendered by whichever branch mounts. */
  children: ReactNode;
}

/**
 * The repo's one detail-view primitive (SPEC-FE §1.2 `/compare`; §1.4
 * renders `/terms` through the same overlay pair): a Dialog on desktop
 * and a vaul drawer on mobile — the grab handle is built into the repo's
 * `DrawerContent`. One trigger, one title, one body: the detail view is
 * authored once and the viewport seam decides which surface mounts.
 */
export function DetailSurface({ trigger, title, children }: DetailSurfaceProps) {
  const isDesktop = useIsDesktopViewport();
  return isDesktop ? (
    <div data-detail-surface="dialog" className="contents">
      <Dialog>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        <DialogContent aria-describedby={undefined} className="rounded-2xl">
          <DialogTitle>{title}</DialogTitle>
          {children}
        </DialogContent>
      </Dialog>
    </div>
  ) : (
    <div data-detail-surface="drawer" className="contents">
      <Drawer>
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
        <DrawerContent>
          <div className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4 pb-8">
            <DrawerTitle className="text-base font-semibold text-content-emphasis">
              {title}
            </DrawerTitle>
            {children}
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
