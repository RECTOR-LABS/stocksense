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
    if (signal.aborted) return;
    setReceipt(receipt);
    setStatus("ready");
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    setStatus("error");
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
 * behind Refresh / "Re-run analysis" and never reuses the flow key.
 */
export function useReceipt(): {
  status: ReceiptFlowStatus;
  refresh: () => void;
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

  const refresh = useCallback(() => {
    fetchedFlowKey = `${selectedAsset}:${amountUsd}`;
    runFlow(selectedAsset, amountUsd);
  }, [runFlow, selectedAsset, amountUsd]);

  return { status, refresh };
}
