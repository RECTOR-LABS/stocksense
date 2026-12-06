import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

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
      storage: createJSONStorage(() => sessionStorage),
      // Rehydration runs after mount (AppShell), never at module
      // creation: a synchronous rehydrate would make the first client
      // render carry the persisted stage and mismatch the server HTML
      // on any mid-flow reload.
      skipHydration: true,
    },
  ),
);
