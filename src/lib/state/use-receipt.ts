"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  const fetchedFlowKey = useRef<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const runFlow = useCallback(
    (asset: string, amount: number) => {
      const controller = new AbortController();
      inFlight.current?.abort();
      inFlight.current = controller;
      void requestReceipt(asset, amount, setReceipt, setStatus, controller.signal);
    },
    [setReceipt],
  );

  useEffect(() => () => inFlight.current?.abort(), []);

  useEffect(() => {
    if (stage !== "analyzing") return;
    const flowKey = `${selectedAsset}:${amountUsd}`;
    if (fetchedFlowKey.current === flowKey) return;
    fetchedFlowKey.current = flowKey;
    runFlow(selectedAsset, amountUsd);
  }, [stage, selectedAsset, amountUsd, runFlow]);

  const refresh = useCallback(() => {
    fetchedFlowKey.current = `${selectedAsset}:${amountUsd}`;
    runFlow(selectedAsset, amountUsd);
  }, [runFlow, selectedAsset, amountUsd]);

  return { status, refresh };
}
