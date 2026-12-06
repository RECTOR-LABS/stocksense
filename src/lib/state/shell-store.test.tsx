import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FIXTURE_OK_NVDA } from "@/lib/contracts/fixtures";
import {
  SHELL_STORAGE_KEY,
  stageForRoute,
  useShellStore,
} from "@/lib/state/shell-store";
import {
  receiptRequestUrl,
  resetReceiptFlowForTest,
  useReceipt,
} from "@/lib/state/use-receipt";

const BLOCKED_FIXTURE = {
  status: "blocked",
  reason: "UNSUPPORTED_ASSET",
  explanation: "SPY has no verified catalogue entry.",
  safeNextAction: "Choose a verified asset.",
  detail: {},
  asOf: "2026-12-06T00:00:00.000Z",
} as const;

function stubFetch(status: number, body: unknown) {
  const spy = vi.fn<
    (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  >(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

beforeEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  resetReceiptFlowForTest();
  useShellStore.setState({
    stage: "selecting_asset",
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
});

describe("useShellStore", () => {
  it("starts the judge path untouched", () => {
    const state = useShellStore.getState();
    expect(state.stage).toBe("selecting_asset");
    expect(state.selectedAsset).toBe("NVDA");
    expect(state.amountUsd).toBe(100);
    expect(state.receiptId).toBeUndefined();
    expect(state.expiresAt).toBeUndefined();
    expect(state.receipt).toBeUndefined();
  });

  it("selectAsset switches the symbol and never keeps the previous asset's receipt", () => {
    act(() =>
      useShellStore.setState({
        receiptId: FIXTURE_OK_NVDA.receiptId,
        expiresAt: FIXTURE_OK_NVDA.expiresAt,
        receipt: FIXTURE_OK_NVDA,
      }),
    );

    act(() => useShellStore.getState().selectAsset("TSLA"));

    const state = useShellStore.getState();
    expect(state.selectedAsset).toBe("TSLA");
    expect(state.receiptId).toBeUndefined();
    expect(state.expiresAt).toBeUndefined();
    expect(state.receipt).toBeUndefined();
  });

  it("setAmountUsd stores the committed amount", () => {
    act(() => useShellStore.getState().setAmountUsd(250));
    expect(useShellStore.getState().amountUsd).toBe(250);
  });

  it("setReceipt carries receiptId/expiresAt from an ok receipt", () => {
    act(() => useShellStore.getState().setReceipt(FIXTURE_OK_NVDA));
    const state = useShellStore.getState();
    expect(state.receipt).toEqual(FIXTURE_OK_NVDA);
    expect(state.receiptId).toBe(FIXTURE_OK_NVDA.receiptId);
    expect(state.expiresAt).toBe(FIXTURE_OK_NVDA.expiresAt);
  });

  it("setReceipt clears receiptId/expiresAt for a blocked receipt — a block has neither", () => {
    act(() => useShellStore.getState().setReceipt(FIXTURE_OK_NVDA));

    act(() => useShellStore.getState().setReceipt(BLOCKED_FIXTURE));

    const state = useShellStore.getState();
    expect(state.receipt).toEqual(BLOCKED_FIXTURE);
    expect(state.receiptId).toBeUndefined();
    expect(state.expiresAt).toBeUndefined();
  });

  it("rehydrates stage from sessionStorage", async () => {
    sessionStorage.setItem(
      SHELL_STORAGE_KEY,
      JSON.stringify({
        state: { stage: "preview", selectedAsset: "NVDA", amountUsd: 100 },
        version: 0,
      }),
    );

    await useShellStore.persist.rehydrate();

    expect(useShellStore.getState().stage).toBe("preview");
  });

  it("holds defaults at creation until persist.rehydrate() is called (skipHydration)", async () => {
    sessionStorage.setItem(
      SHELL_STORAGE_KEY,
      JSON.stringify({
        state: { stage: "preview", selectedAsset: "TSLA", amountUsd: 250 },
        version: 0,
      }),
    );

    // A fresh module store — the server render and every client page
    // load start here. Rehydration happens after mount, so the first
    // client render matches the server HTML.
    vi.resetModules();
    const { useShellStore: fresh } = await import("@/lib/state/shell-store");
    expect(fresh.getState().stage).toBe("selecting_asset");
    expect(fresh.getState().selectedAsset).toBe("NVDA");
    expect(fresh.getState().amountUsd).toBe(100);

    await fresh.persist.rehydrate();
    expect(fresh.getState().stage).toBe("preview");
    expect(fresh.getState().selectedAsset).toBe("TSLA");
    expect(fresh.getState().amountUsd).toBe(250);
  });

  it("persists stage writes through to sessionStorage", () => {
    act(() => useShellStore.getState().setStage("analyzing"));

    const persisted = JSON.parse(
      sessionStorage.getItem(SHELL_STORAGE_KEY) ?? "{}",
    ) as { state?: { stage?: string } };
    expect(persisted.state?.stage).toBe("analyzing");
  });
});

describe("stageForRoute", () => {
  it("maps the route inventory to stages (SPEC-FE §1.4)", () => {
    expect(stageForRoute("/")).toBe("selecting_asset");
    expect(stageForRoute("/compare")).toBe("analyzing");
    expect(stageForRoute("/amount")).toBe("analyzing");
    expect(stageForRoute("/risks")).toBe("analyzing");
    expect(stageForRoute("/receipt")).toBe("receipt");
    expect(stageForRoute("/preview")).toBe("preview");
  });

  it("leaves unknown paths and the router-less case unchanged", () => {
    expect(stageForRoute("/terms")).toBeNull();
    expect(stageForRoute("/nowhere")).toBeNull();
    expect(stageForRoute(null)).toBeNull();
  });
});

describe("receiptRequestUrl", () => {
  it("builds the canonical one-fetch query", () => {
    expect(receiptRequestUrl("NVDA", 100)).toBe(
      "/api/receipt?asset=NVDA&amountUsd=100&side=buy",
    );
  });
});

describe("useReceipt", () => {
  it("fetches exactly once per (asset, committed amount) flow", async () => {
    const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
    act(() =>
      useShellStore.setState({
        stage: "analyzing",
        selectedAsset: "NVDA",
        amountUsd: 100,
      }),
    );

    const { result, rerender } = renderHook(() => useReceipt());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      "/api/receipt?asset=NVDA&amountUsd=100&side=buy",
    );
    expect(useShellStore.getState().receipt).toEqual(FIXTURE_OK_NVDA);

    // Re-render with no committed change — no keystroke ever moves the
    // store, so no fetch may fire either.
    rerender();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // A committed amount change starts the next flow: exactly one more fetch.
    act(() => useShellStore.getState().setAmountUsd(250));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(
      "/api/receipt?asset=NVDA&amountUsd=250&side=buy",
    );
  });

  it("screens read the stored receipt without refetching; Refresh fetches exactly once", async () => {
    const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
    act(() => useShellStore.setState({ stage: "analyzing" }));

    const { result } = renderHook(() => useReceipt());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Route move within the same flow (e.g. /compare → /receipt).
    act(() => useShellStore.getState().setStage("receipt"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // void-wrapped: refresh resolves a settle promise; act stays synchronous.
    act(() => {
      void result.current.refresh();
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    // The refreshed flow stays fetched: returning to analyzing refetches nothing.
    act(() => useShellStore.getState().setStage("analyzing"));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("stores a 200 BlockedReceipt as the flow result and clears receipt continuity", async () => {
    const fetchSpy = stubFetch(200, BLOCKED_FIXTURE);
    act(() => useShellStore.setState({ stage: "analyzing" }));

    const { result } = renderHook(() => useReceipt());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().receipt).toEqual(BLOCKED_FIXTURE);
    expect(useShellStore.getState().receiptId).toBeUndefined();
  });

  it("renders the transport-error state on a 5xx and never stores a partial receipt", async () => {
    const fetchSpy = stubFetch(500, { error: "boom" });
    act(() => useShellStore.setState({ stage: "analyzing" }));

    const { result } = renderHook(() => useReceipt());
    await waitFor(() => expect(result.current.status).toBe("error"));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().receipt).toBeUndefined();
  });

  it("never refetches when remounting inside the same flow (/compare → /amount)", async () => {
    const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
    act(() =>
      useShellStore.setState({
        stage: "analyzing",
        selectedAsset: "NVDA",
        amountUsd: 400,
      }),
    );

    const first = renderHook(() => useReceipt());
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    first.unmount();

    // The three analyzing routes each mount a fresh hook instance; the
    // flow is (asset, amount), not (asset, amount, mount).
    renderHook(() => useReceipt());
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().receipt).toEqual(FIXTURE_OK_NVDA);
  });

  it("lands the receipt under StrictMode double-invoked effects with exactly one fetch", async () => {
    const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
    act(() =>
      useShellStore.setState({
        stage: "analyzing",
        selectedAsset: "NVDA",
        amountUsd: 500,
      }),
    );

    const { result } = renderHook(() => useReceipt(), {
      wrapper: StrictMode,
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().receipt).toEqual(FIXTURE_OK_NVDA);
  });

  // Task 40: the receipt screen reports Refresh through toast.promise, so
  // refresh() resolves a settle flag — true when the fetch landed, false
  // when it failed (it never rejects: void-style onClick callers stay safe).
  it("refresh() resolves true when the fetch lands and false when it fails", async () => {
    const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
    act(() => useShellStore.setState({ stage: "analyzing" }));

    const { result } = renderHook(() => useReceipt());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let settled: boolean | undefined;
    act(() => {
      void result.current.refresh().then((value) => {
        settled = value;
      });
    });
    await waitFor(() => expect(settled).toBe(true));
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    let failed: boolean | undefined;
    act(() => {
      void result.current.refresh().then((value) => {
        failed = value;
      });
    });
    await waitFor(() => expect(failed).toBe(false));
    expect(useShellStore.getState().receipt).toEqual(FIXTURE_OK_NVDA);
  });

  // Edge case: refresh B starts while refresh A is in flight. A is
  // superseded (its controller aborted) and must settle its OWN promise
  // false — never the newer refresh's — while B resolves true.
  it("a superseded refresh settles false without failing the newer refresh", async () => {
    let call = 0;
    // Assigned inside the fetch stub before the test reads it; the
    // assertion defeats CFA narrowing across the async boundary.
    let releaseA!: (response: Response) => void;
    const ok = () =>
      new Response(JSON.stringify(FIXTURE_OK_NVDA), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        call += 1;
        // Call 2 = refresh A: held until the test releases it.
        if (call === 2) {
          const { promise, resolve } = Promise.withResolvers<Response>();
          releaseA = resolve;
          return promise;
        }
        return Promise.resolve(ok());
      }),
    );
    act(() => useShellStore.setState({ stage: "analyzing" }));

    const { result } = renderHook(() => useReceipt());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let superseded: boolean | undefined;
    let landed: boolean | undefined;
    act(() => {
      void result.current.refresh().then((value) => {
        superseded = value;
      });
    });
    act(() => {
      void result.current.refresh().then((value) => {
        landed = value;
      });
    });

    // B lands while A is still held.
    await waitFor(() => expect(landed).toBe(true));
    expect(useShellStore.getState().receipt).toEqual(FIXTURE_OK_NVDA);

    // A's response arrives after its abort: it settles false, its own promise.
    releaseA(ok());
    await waitFor(() => expect(superseded).toBe(false));
  });
});
