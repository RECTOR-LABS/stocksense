/**
 * Offline tests for Task 27's live reliability + end-to-end evidence run.
 * The summarizer, response classification, preview-outcome ruling, taker
 * disclosure rule, env fail-fast, and the orchestration core are pinned over
 * contract-valid bodies produced by the REAL pipeline handlers (the route
 * layer's fake world, `makeWorld`) or by canned HTTP contract shapes — no
 * network, no live service. The live mode is only ever `main()`'s thin
 * wiring over these functions; it is exercised by actually running the
 * script against a locally-run dev server, never by tests.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { BlockedReceiptSchema } from "../src/lib/contracts/blocked";
import { FIXTURE_OK_NVDA } from "../src/lib/contracts/fixtures";
import {
  makeWorld,
  NVDAX_MINT,
  serveDefaultOrders,
  TAKER,
  type World,
} from "../src/lib/pipeline/pipeline-fakes";
import { handlePreviewRequest, handleReceiptRequest } from "../src/lib/pipeline/receipt-pipeline";
import {
  classifyReceiptBody,
  KNOWN_SMOKE_TAKER,
  missingLiveEnv,
  nvdaonOutcome,
  previewOutcome,
  runReliability,
  summarize,
  takerDisclosure,
  takerFromEnv,
  type ReliabilityResult,
  type RunRecord,
} from "./reliability-run";

const FIXED_NOW = "2026-12-06T00:00:00.000Z";

let dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  dirs = [];
});

function runRecord(index: number, outcome: RunRecord["outcome"]): RunRecord {
  return {
    index,
    startedAtUtc: FIXED_NOW,
    durationMs: 100,
    httpStatus: outcome === "error" ? 503 : 200,
    outcome,
  };
}

function blockedBody(reason: string, detail: Record<string, unknown> = {}): unknown {
  return BlockedReceiptSchema.parse({
    status: "blocked",
    reason,
    explanation: "blocked",
    safeNextAction: "wait",
    detail,
    asOf: FIXED_NOW,
  });
}

/** Serves the script's HTTP surface from the real pipeline handlers. */
function serve(world: World): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const request = new Request(String(input), init);
    if (url.pathname === "/api/receipt") {
      return handleReceiptRequest(request, world.deps);
    }
    if (url.pathname === "/api/preview") {
      return handlePreviewRequest(request, world.deps);
    }
    throw new Error(`unexpected path: ${url.pathname}`);
  };
}

async function runInTemp(
  fetchImpl: typeof fetch,
  taker: { source: string; address: string },
): Promise<ReliabilityResult> {
  const dir = await mkdtemp(join(tmpdir(), "stocksense-reliability-"));
  dirs.push(dir);
  return runReliability({
    fetchImpl,
    sleep: async () => {},
    taker,
    evidenceDir: dir,
    spacingMs: 0,
  });
}

describe("summarize — PRD DoD #11 threshold", () => {
  it("passes at 9 ok / 10", () => {
    const results = Array.from({ length: 10 }, (_, i) =>
      runRecord(i + 1, i === 9 ? "blocked" : "ok"),
    );
    expect(summarize(results)).toEqual({ ok: 9, blocked: 1, errors: 0, verdict: "pass" });
  });

  it("fails at 8 ok / 10", () => {
    const results = Array.from({ length: 10 }, (_, i) =>
      runRecord(i + 1, i === 9 ? "blocked" : i === 8 ? "error" : "ok"),
    );
    expect(summarize(results)).toEqual({ ok: 8, blocked: 1, errors: 1, verdict: "fail" });
  });

  it("counts ten ok runs as pass and zero ok as fail", () => {
    const all = Array.from({ length: 10 }, (_, i) => runRecord(i + 1, "ok"));
    expect(summarize(all).verdict).toBe("pass");
    const none = Array.from({ length: 10 }, (_, i) => runRecord(i + 1, "blocked"));
    expect(summarize(none)).toEqual({ ok: 0, blocked: 10, errors: 0, verdict: "fail" });
  });
});

describe("classifyReceiptBody", () => {
  it("classifies an ok receipt with its ids", () => {
    const classified = classifyReceiptBody(200, FIXTURE_OK_NVDA);
    if (classified.outcome !== "ok") throw new Error(`expected ok, got ${classified.outcome}`);
    expect(classified.receiptId).toBe(FIXTURE_OK_NVDA.receiptId);
    expect(classified.contentHash).toBe(FIXTURE_OK_NVDA.contentHash);
  });

  it("classifies a blocked receipt with its canonical reason", () => {
    const classified = classifyReceiptBody(200, blockedBody("UNSUPPORTED_ASSET"));
    expect(classified).toEqual({
      outcome: "blocked",
      blockedReason: "UNSUPPORTED_ASSET",
    });
  });

  it("classifies non-200 and unparsable bodies as errors", () => {
    expect(classifyReceiptBody(503, { provider: "coingecko" }).outcome).toBe("error");
    expect(classifyReceiptBody(200, { status: "ok" }).outcome).toBe("error");
  });
});

describe("previewOutcome — the e2e ruling", () => {
  it("accepts a success whose simulation ran ok", () => {
    const outcome = previewOutcome(
      200,
      {
        unsignedTx: "AA==",
        decodedInstructions: [{ program: "p", name: "n", mints: [], rawAmounts: [] }],
        simulation: { ok: true, logs: ["log"], diagnosticId: "sim_x" },
        lastValidBlockHeight: 1,
        expiresAt: FIXED_NOW,
        routeHops: [],
        slippageBps: 50,
        feeBps: null,
        platformFee: null,
      },
      true,
    );
    expect(outcome.outcome).toBe("simulated-ok");
    expect(outcome.simulation).toEqual({ ok: true, logCount: 1, diagnosticId: "sim_x" });
    expect(outcome.deferredToGateD).toBe(false);
  });

  it("rules a smoke-taker FUNDED_TAKER_INSUFFICIENT honest-and-deferred, never a pass", () => {
    const outcome = previewOutcome(200, blockedBody("FUNDED_TAKER_INSUFFICIENT"), true);
    expect(outcome.outcome).toBe("blocked-funds");
    expect(outcome.blockedReason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(outcome.expectedUnderNoFundsRuling).toBe(true);
    expect(outcome.deferredToGateD).toBe(true);
    expect(outcome.simulation).toBeUndefined();
  });

  it("fails any other blocked reason, a success without an ok simulation, and 404s", () => {
    expect(previewOutcome(200, blockedBody("QUOTE_EXPIRED"), true).outcome).toBe("failed");
    expect(
      previewOutcome(
        200,
        {
          unsignedTx: "AA==",
          decodedInstructions: [],
          simulation: { ok: false, logs: [], diagnosticId: "sim_y" },
          lastValidBlockHeight: 1,
          expiresAt: FIXED_NOW,
          routeHops: [],
          slippageBps: 50,
          feeBps: null,
          platformFee: null,
        },
        false,
      ).outcome,
    ).toBe("failed");
    expect(previewOutcome(404, { error: "receipt_not_found" }, true).outcome).toBe("failed");
    expect(previewOutcome(404, { error: "receipt_not_found" }, true).error).toBe(
      "receipt_not_found",
    );
  });
});

describe("nvdaonOutcome — the quote-unavailable branch check", () => {
  it("accepts a 200 UNSUPPORTED_ASSET block naming alternatives", () => {
    const outcome = nvdaonOutcome(
      200,
      blockedBody("UNSUPPORTED_ASSET", { alternatives: ["NVDA", "TSLA"] }),
    );
    expect(outcome.outcome).toBe("unsupported-branch-ok");
    expect(outcome.blockedReason).toBe("UNSUPPORTED_ASSET");
    expect(outcome.alternatives).toEqual(["NVDA", "TSLA"]);
  });

  it("fails anything else", () => {
    expect(nvdaonOutcome(200, blockedBody("CG_PROVIDER_UNAVAILABLE")).outcome).toBe("failed");
    expect(nvdaonOutcome(500, {}).outcome).toBe("failed");
    expect(
      nvdaonOutcome(200, blockedBody("UNSUPPORTED_ASSET", { alternatives: [] })).outcome,
    ).toBe("failed");
  });
});

describe("env fail-fast — names, never values", () => {
  it("names every missing live variable", () => {
    expect(missingLiveEnv({})).toEqual([
      "COINGECKO_API_KEY",
      "ALPACA_API_KEY_ID",
      "ALPACA_API_SECRET_KEY",
      "SOLANA_RPC_URL",
    ]);
    expect(missingLiveEnv({ COINGECKO_API_KEY: "" })).toContain("COINGECKO_API_KEY");
  });

  it("passes when all live variables are present", () => {
    const env = {
      COINGECKO_API_KEY: "x",
      ALPACA_API_KEY_ID: "x",
      ALPACA_API_SECRET_KEY: "x",
      SOLANA_RPC_URL: "x",
    };
    expect(missingLiveEnv(env)).toEqual([]);
  });

  it("resolves the taker: env first, smoke fallback second, null when neither", () => {
    expect(takerFromEnv({})).toBeNull();
    expect(
      takerFromEnv({ FUNDED_TAKER_PUBLIC_ADDRESS: "A", SMOKE_TEST_TAKER_PUBLIC_ADDRESS: "B" }),
    ).toEqual({ source: "FUNDED_TAKER_PUBLIC_ADDRESS", address: "A" });
    expect(takerFromEnv({ SMOKE_TEST_TAKER_PUBLIC_ADDRESS: "B" })).toEqual({
      source: "SMOKE_TEST_TAKER_PUBLIC_ADDRESS",
      address: "B",
    });
    // The launch-shell fallback names the smoke value FUNDED — the source
    // reports the honest smoke origin when the two coincide.
    expect(
      takerFromEnv({ FUNDED_TAKER_PUBLIC_ADDRESS: "B", SMOKE_TEST_TAKER_PUBLIC_ADDRESS: "B" }),
    ).toEqual({ source: "SMOKE_TEST_TAKER_PUBLIC_ADDRESS", address: "B" });
  });

  it("discloses only the known public smoke constant", () => {
    expect(takerDisclosure(KNOWN_SMOKE_TAKER).recorded).toBe(true);
    expect(takerDisclosure(TAKER).recorded).toBe(false);
  });
});

describe("runReliability — orchestration over the real handlers", () => {
  it("runs ten ok comparisons, the funded-taker e2e to a simulated preview, and the NVDAon branch", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT);
    const result = await runInTemp(serve(world), {
      source: "FUNDED_TAKER_PUBLIC_ADDRESS",
      address: TAKER,
    });

    expect(result.results).toHaveLength(10);
    expect(result.summary).toEqual({ ok: 10, blocked: 0, errors: 0, verdict: "pass" });
    for (const record of result.results) {
      expect(record.outcome).toBe("ok");
      expect(record.receiptId).toBeTruthy();
      expect(record.contentHash).toBeTruthy();
      expect(record.startedAtUtc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(typeof record.durationMs).toBe("number");
    }
    expect(result.e2e.receipt.outcome).toBe("ok");
    expect(result.e2e.receipt.preflight?.sufficient).toBe(true);
    expect(result.e2e.preview.outcome).toBe("simulated-ok");
    expect(result.e2e.nvdaonBranch.outcome).toBe("unsupported-branch-ok");
    expect(result.e2e.nvdaonBranch.alternatives).toContain("NVDA");
    expect(result.e2e.verdict).toBe("pass");
    expect(result.e2e.takerDisclosure).toBe("redacted");

    const reliability = JSON.parse(await readFile(result.reliabilityPath, "utf8")) as {
      runs: RunRecord[];
      summary: { verdict: string };
    };
    expect(reliability.runs).toHaveLength(10);
    expect(reliability.summary.verdict).toBe("pass");

    const e2e = JSON.parse(await readFile(result.e2ePath, "utf8")) as Record<string, unknown>;
    expect(e2e.takerDisclosure).toBe("redacted");

    // Never provider key material, and a non-smoke taker never reaches evidence.
    const everything = JSON.stringify(result);
    expect(everything).not.toContain("test-cg-key");
    expect(everything).not.toContain("test-alpaca-secret");
    expect(everything).not.toContain("https://rpc.fixture.invalid");
    expect(everything).not.toContain(TAKER);
  });

  it("records the honest no-funds preview as deferred-to-Gate-D when the taker is the smoke constant", async () => {
    const world = makeWorld({
      fundedTaker: KNOWN_SMOKE_TAKER,
      usdcBase: "0",
      solLamports: 0,
      ataExists: false,
    });
    serveDefaultOrders(world, NVDAX_MINT);
    // The brief's launch line always names the smoke value FUNDED — the
    // ruling must key on the address identity, never the env var name.
    const result = await runInTemp(serve(world), {
      source: "FUNDED_TAKER_PUBLIC_ADDRESS",
      address: KNOWN_SMOKE_TAKER,
    });

    expect(result.summary.verdict).toBe("pass");
    expect(result.e2e.receipt.preflight?.sufficient).toBe(false);
    expect(result.e2e.receipt.preflight?.shortfall?.usdcBase).toBe("101000000");
    expect(result.e2e.preview.outcome).toBe("blocked-funds");
    expect(result.e2e.preview.expectedUnderNoFundsRuling).toBe(true);
    expect(result.e2e.preview.deferredToGateD).toBe(true);
    expect(result.e2e.verdict).toBe("pass");
    expect(result.e2e.takerDisclosure).toBe("public-smoke-constant");
  });

  it("fails honestly when every flow is blocked (closed-market shape) and skips the preview", async () => {
    const stale = blockedBody("STALE_REFERENCE", {
      referenceReason: "the verified reference-price checkpoint for this session is not available",
    });
    const unsupported = blockedBody("UNSUPPORTED_ASSET", { alternatives: ["NVDA", "TSLA"] });
    const canned: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/preview") {
        return Response.json({ error: "receipt_not_found" }, { status: 404 });
      }
      return Response.json(url.searchParams.get("asset") === "NVDAon" ? unsupported : stale);
    };

    const result = await runInTemp(canned, {
      source: "SMOKE_TEST_TAKER_PUBLIC_ADDRESS",
      address: KNOWN_SMOKE_TAKER,
    });

    expect(result.summary).toEqual({ ok: 0, blocked: 10, errors: 0, verdict: "fail" });
    for (const record of result.results) {
      expect(record.outcome).toBe("blocked");
      expect(record.blockedReason).toBe("STALE_REFERENCE");
      expect(record.receiptId).toBeUndefined();
    }
    expect(result.e2e.receipt.outcome).toBe("blocked");
    expect(result.e2e.receipt.receiptId).toBeUndefined();
    expect(result.e2e.preview.outcome).toBe("not-attempted");
    expect(result.e2e.verdict).toBe("fail");
    expect(result.e2e.nvdaonBranch.outcome).toBe("unsupported-branch-ok");
  });
});
