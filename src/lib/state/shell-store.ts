import { create } from "zustand";
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from "zustand/middleware";

import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { Receipt } from "@/lib/contracts/receipt";

/** The shell state machine (SPEC-FE §1.4). */
export type Stage =
  | "loading"
  | "selecting_asset"
  | "analyzing"
  | "receipt"
  | "preview";

/** Route per user-facing stage (SPEC-FE §1.4: routes are the URL truth). */
export const STAGE_ROUTES = {
  selecting_asset: "/",
  analyzing: "/compare",
  receipt: "/receipt",
  preview: "/preview",
} as const satisfies Record<Exclude<Stage, "loading">, `/${string}`>;

/**
 * Stage that owns a route (SPEC-FE §1.4): `/compare`, `/amount` and
 * `/risks` share the `analyzing` composition. Unknown paths and the
 * router-less case yield `null` — leave the stage unchanged.
 */
export function stageForRoute(pathname: string | null): Stage | null {
  if (!pathname) return null;
  if (pathname === "/") return "selecting_asset";
  if (pathname === "/compare" || pathname === "/amount" || pathname === "/risks") {
    return "analyzing";
  }
  if (pathname === "/receipt") return "receipt";
  if (pathname === "/preview") return "preview";
  return null;
}

export interface ShellState {
  stage: Stage;
  selectedAsset: string;
  amountUsd: number;
  receiptId?: string;
  expiresAt?: string;
  receipt?: Receipt | BlockedReceipt;
  setStage: (stage: Stage) => void;
  selectAsset: (symbol: string) => void;
  setAmountUsd: (amountUsd: number) => void;
  setReceipt: (receipt: Receipt | BlockedReceipt) => void;
}

export const SHELL_STORAGE_KEY = "stocksense-shell";

/**
 * Pre-hydration write guard. Children's mount effects (route
 * rehydration, Task 33+) fire before AppShell's rehydrate effect, and
 * persist writes the full state through to storage on every set — a
 * pre-hydration write would clobber the persisted session record with
 * defaults at the storage level, before rehydrate() can read it.
 * Writes are dropped until rehydration completes; the in-memory state
 * still updates, and rehydrate's merge restores the persisted
 * baseline.
 */
const persistWriteGuard = { allowed: false };

const guardedSessionStorage: StateStorage = {
  getItem: (name) => sessionStorage.getItem(name),
  setItem: (name, value) => {
    if (!persistWriteGuard.allowed) return;
    sessionStorage.setItem(name, value);
  },
  removeItem: (name) => sessionStorage.removeItem(name),
};

/** Test seam: re-closes the pre-hydration write guard. */
export function closeShellPersistWriteGuardForTest(): void {
  persistWriteGuard.allowed = false;
}

/**
 * The one small persisted client store (SPEC-FE §3): the shell state
 * machine and its inputs. `selectAsset` resets the whole receipt
 * continuity — a stale receipt for the previous asset is never
 * rendered.
 */
export const useShellStore = create<ShellState>()(
  persist(
    (set) => ({
      stage: "selecting_asset",
      selectedAsset: "NVDA",
      amountUsd: 100,
      receiptId: undefined,
      expiresAt: undefined,
      receipt: undefined,
      setStage: (stage) => set({ stage }),
      selectAsset: (symbol) =>
        set({
          selectedAsset: symbol,
          receiptId: undefined,
          expiresAt: undefined,
          receipt: undefined,
        }),
      setAmountUsd: (amountUsd) => set({ amountUsd }),
      setReceipt: (receipt) =>
        set(
          receipt.status === "ok"
            ? { receipt, receiptId: receipt.receiptId, expiresAt: receipt.expiresAt }
            : { receipt, receiptId: undefined, expiresAt: undefined },
        ),
    }),
    {
      name: SHELL_STORAGE_KEY,
      storage: createJSONStorage(() => guardedSessionStorage),
      // Rehydration runs after mount (AppShell), never at module
      // creation: a synchronous rehydrate would make the first client
      // render carry the persisted stage and mismatch the server HTML
      // on any mid-flow reload.
      skipHydration: true,
      onRehydrateStorage: () => () => {
        persistWriteGuard.allowed = true;
      },
    },
  ),
);
