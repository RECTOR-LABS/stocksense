"use client";

import { useCallback, useEffect, useState } from "react";

import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { Receipt } from "@/lib/contracts/receipt";
import { useShellStore } from "@/lib/state/shell-store";

/** Flow status: `ready` covers both ok receipts and 200 BlockedReceipts. */
export type ReceiptFlowStatus = "idle" | "loading" | "ready" | "error";

export function receiptRequestUrl(asset: string, amountUsd: number): string {
  return `/api/receipt?asset=${encodeURIComponent(asset)}&amountUsd=${amountUsd}&side=buy`;
}

async function requestReceipt(
  asset: string,
  amountUsd: number,
  setReceipt: (receipt: Receipt | BlockedReceipt) => void,
  setStatus: (status: ReceiptFlowStatus) => void,
  signal: AbortSignal,
  onSettled?: (settled: boolean) => void,
): Promise<void> {
  setStatus("loading");
  try {
    const response = await fetch(receiptRequestUrl(asset, amountUsd), { signal });
    if (!response.ok) {
      throw new Error(`receipt request failed: HTTP ${response.status}`);
    }
    const receipt = (await response.json()) as Receipt | BlockedReceipt;
    if (signal.aborted) {
      onSettled?.(false);
      return;
    }
    setReceipt(receipt);
    setStatus("ready");
    onSettled?.(true);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      onSettled?.(false);
      return;
    }
    setStatus("error");
    onSettled?.(false);
  }
}

/**
 * Flow state lives at module scope, not in refs: the flow is
 * (asset, amount), not (asset, amount, mount) — the three analyzing
 * routes each mount a fresh hook instance, and StrictMode re-runs
 * effects on the same instance. A browser session gets one module
 * instance, which is exactly the single-fetch contract's scope.
 * Superseded requests are aborted by the next `runFlow`; finishing
 * after an unmount is harmless (zustand set still lands, a local
 * `setStatus` is a no-op).
 */
let fetchedFlowKey: string | null = null;
let inFlight: AbortController | null = null;

/** Test seam: clears the session-scoped single-fetch flow record. */
export function resetReceiptFlowForTest(): void {
  fetchedFlowKey = null;
  inFlight = null;
}

/**
 * Test seam: marks a flow as already fetched without fetching — the
 * arrival path at `/amount` and `/risks` after `/compare` ran the flow
 * (the mount effect then sees the key and stays idle).
 */
export function markReceiptFlowForTest(asset: string, amountUsd: number): void {
  fetchedFlowKey = `${asset}:${amountUsd}`;
  inFlight = null;
}

/**
 * The single-fetch contract (SPEC-FE §9): exactly one
 * `GET /api/receipt` per (asset, committed amountUsd) flow, triggered
 * when the flow enters `analyzing` and on a committed amount change.
 * The response is stored via `setReceipt`; every screen renders from
 * the store without refetching. `refresh()` performs the one new call
 * behind Refresh / "Re-run analysis" and never reuses the flow key; it
 * resolves `true` when that call landed and `false` when it failed or
 * was superseded (the toast-promise seam, Task 40).
 */
export function useReceipt(): {
  status: ReceiptFlowStatus;
  refresh: () => Promise<boolean>;
} {
  const stage = useShellStore((state) => state.stage);
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const amountUsd = useShellStore((state) => state.amountUsd);
  const setReceipt = useShellStore((state) => state.setReceipt);
  const [status, setStatus] = useState<ReceiptFlowStatus>("idle");

  const runFlow = useCallback(
    (asset: string, amount: number, onSettled?: (settled: boolean) => void) => {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      void requestReceipt(
        asset,
        amount,
        setReceipt,
        setStatus,
        controller.signal,
        onSettled,
      );
    },
    [setReceipt],
  );

  useEffect(() => {
    if (stage !== "analyzing") return;
    const flowKey = `${selectedAsset}:${amountUsd}`;
    if (fetchedFlowKey === flowKey) return;
    fetchedFlowKey = flowKey;
    runFlow(selectedAsset, amountUsd);
  }, [stage, selectedAsset, amountUsd, runFlow]);

  const refresh = useCallback((): Promise<boolean> => {
    fetchedFlowKey = `${selectedAsset}:${amountUsd}`;
    // The settle resolver rides this request's closure: a superseded
    // refresh resolves its own promise false and can never settle a
    // newer one (Task-40 fix round).
    const { promise: settled, resolve } = Promise.withResolvers<boolean>();
    runFlow(selectedAsset, amountUsd, resolve);
    return settled;
  }, [runFlow, selectedAsset, amountUsd]);

  return { status, refresh };
}
