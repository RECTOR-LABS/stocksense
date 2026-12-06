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
): Promise<void> {
  setStatus("loading");
  try {
    const response = await fetch(receiptRequestUrl(asset, amountUsd), { signal });
    if (!response.ok) {
      throw new Error(`receipt request failed: HTTP ${response.status}`);
    }
    const receipt = (await response.json()) as Receipt | BlockedReceipt;
    if (signal.aborted) {
      settleRefreshResult(false);
      return;
    }
    setReceipt(receipt);
    setStatus("ready");
    settleRefreshResult(true);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      settleRefreshResult(false);
      return;
    }
    setStatus("error");
    settleRefreshResult(false);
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

/**
 * Settle flag for the in-flight refresh (Task 40): the receipt screen
 * reports Refresh through `toast.promise`, which needs the fetch's
 * outcome. `true` = the fetch landed, `false` = it failed or was
 * superseded. Never rejects, so void-style `onClick={refresh}` callers
 * stay free of unhandled rejections.
 */
let settleRefresh: ((settled: boolean) => void) | null = null;

function settleRefreshResult(settled: boolean): void {
  const settle = settleRefresh;
  settleRefresh = null;
  settle?.(settled);
}

/** Test seam: clears the session-scoped single-fetch flow record. */
export function resetReceiptFlowForTest(): void {
  fetchedFlowKey = null;
  inFlight = null;
  settleRefresh = null;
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
    (asset: string, amount: number) => {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      void requestReceipt(asset, amount, setReceipt, setStatus, controller.signal);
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
    const { promise: settled, resolve } = Promise.withResolvers<boolean>();
    settleRefresh = resolve;
    runFlow(selectedAsset, amountUsd);
    return settled;
  }, [runFlow, selectedAsset, amountUsd]);

  return { status, refresh };
}
