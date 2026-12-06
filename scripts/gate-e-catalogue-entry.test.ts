/**
 * Fixture tests for Task 20's TSLA catalogue-entry gate (`pnpm gate:e`).
 * Everything runs offline against temp evidence trees; the gate A-derived
 * fixture evidence is produced through Task 4's real check functions
 * (`verifyRouteHops`, `checkTradeFreshness`) over the committed offline
 * fixtures, and the live mode is pinned by injecting the §9.3 capture
 * transports (Solana RPC + xStocks) exactly as `captureOnchainEvidence` /
 * `captureMultiplierEvidence` consume them. The gate itself never evaluates
 * admission on its own: it orchestrates the Task 9 shared helper, which
 * remains the only writer of gate-result files.
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkTradeFreshness,
  createCgClient,
  FROZEN_FIXTURE_NOW_MS,
  offlineCgFetch,
  offlineRoutePlan,
  OFFLINE_FIXTURE,
  verifyRouteHops,
  type FreshnessResult,
  type HopResult,
  type TradeEntry,
} from "./gate-a-route-coverage";
import {
  CONFIRMED_XSTOCKS_BASE_URL,
  GateEvidenceMissing,
  GateResultSchema,
  MultiplierEvidenceSchema,
  OnchainEvidenceSchema,
} from "./gates/gate-result";
import { main, runGateE } from "./gate-e-catalogue-entry";

const TSLA_MINT = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const TSLA_RWA_ID = "tesla";
const TSLA_ONDO_VARIANT = "tesla-ondo-tokenized-stock";
const SPL_TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const TSLA_SCALED_MULTIPLIER = "1.000847164901123";
const FIXED_NOW = new Date("2026-12-06T15:00:00.000Z");

let dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  dirs = [];
  vi.restoreAllMocks();
});

async function makeTree(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "stocksense-gate-e-"));
  dirs.push(root);
  await mkdir(join(root, "day-1"), { recursive: true });
  await mkdir(join(root, "catalogue", "tsla"), { recursive: true });
  return root;
}

async function writeJson(path: string, data: unknown): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

// ---------------------------------------------------------------------------
// Fixture evidence derived through Task 4's real check functions (offline)
// ---------------------------------------------------------------------------

/**
 * Route hops produced by the real `verifyRouteHops` against the committed
 * offline pool fixture (Task 4). The fixture pool is mint-flavored NVDAx —
 * the assembler cross-checks only the hop ok/variantSide flags, while the
 * symbol-level mints below carry TSLAx.
 */
async function fixtureVerifiedHops(): Promise<HopResult[]> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = offlineCgFetch();
  try {
    const cg = createCgClient();
    return await verifyRouteHops(offlineRoutePlan(OFFLINE_FIXTURE.nvdaXMint), OFFLINE_FIXTURE.nvdaXMint, cg);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function tradeRow(opts: { ageMs: number; anomalous?: boolean }): TradeEntry {
  return {
    id: `fixture-trade-${opts.ageMs}-${opts.anomalous === true ? "anomalous" : "clean"}`,
    type: "trade",
    attributes: {
      block_timestamp: new Date(FROZEN_FIXTURE_NOW_MS - opts.ageMs).toISOString(),
      kind: "buy",
      volume_in_usd: "312.45",
      is_anomalous: opts.anomalous ?? false,
    },
  };
}

const HOUR_MS = 60 * 60 * 1000;

function fixtureTrades(kind: "fresh" | "stale"): Record<string, FreshnessResult> {
  const rows: TradeEntry[] =
    kind === "fresh"
      ? [tradeRow({ ageMs: 1 * HOUR_MS }), tradeRow({ ageMs: 2 * HOUR_MS, anomalous: true }), tradeRow({ ageMs: 25 * HOUR_MS })]
      : [tradeRow({ ageMs: 25 * HOUR_MS }), tradeRow({ ageMs: 30 * HOUR_MS }), tradeRow({ ageMs: 3 * HOUR_MS, anomalous: true })];
  const result = checkTradeFreshness(rows, FROZEN_FIXTURE_NOW_MS);
  return { "RIPTIDE-POOL": result };
}

/** Day-1 gate A record whose per-symbol route/trade facts come from Task 4's checks. */
function tslaGateADay1(hops: HopResult[], trades: Record<string, FreshnessResult>): Record<string, unknown> {
  return {
    gate: "A",
    description: "Analyst-key route coverage — SPEC-BE §8 Gate A",
    mode: "live",
    ranAt: { nowUtc: "2026-12-05T03:05:14.679Z", nowEt: "2026-12-04T22:05:14-05:00" },
    evaluationClock: "wall clock",
    pass: true,
    maxQuoteAttemptsPerSymbol: 5,
    identity: {
      ok: true,
      issuers: { xstocksId: "xstocks-ecosystem", ondoId: "ondo-tokenized-assets" },
      assets: [
        {
          symbol: "TSLA",
          notes: [],
          rwaId: TSLA_RWA_ID,
          mint: TSLA_MINT,
          ondoVariantId: TSLA_ONDO_VARIANT,
          ondoSymbol: "tslaon",
        },
      ],
    },
    symbols: {
      TSLA: {
        symbol: "TSLA",
        mode: "live",
        pass: true,
        rwaId: TSLA_RWA_ID,
        mint: TSLA_MINT,
        jupiter: { routePlan: [] },
        route: { hops },
        attempts: [{ attempt: 1, jupiter: { routePlan: [] }, route: { hops }, ok: true }],
        trades,
      },
    },
  };
}

function tslaOnchainEvidence(): Record<string, unknown> {
  return {
    symbol: "TSLA",
    mint: TSLA_MINT,
    capturedAt: "2026-12-06T14:00:00.000Z",
    cluster: "mainnet-beta",
    observedSlot: 455900123,
    tokenProgram: SPL_TOKEN_2022,
    decimals: 8,
    mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
    freezeAuthority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs",
    derived: {
      paused: false,
      transferHookProgramId: null,
      scaledMultiplier: TSLA_SCALED_MULTIPLIER,
      newScaledMultiplier: null,
      newMultiplierEffectiveTimestamp: null,
    },
    extensions: [
      {
        extension: "scaledUiAmountConfig",
        state: {
          authority: "S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS",
          multiplier: TSLA_SCALED_MULTIPLIER,
          newMultiplier: null,
          newMultiplierEffectiveTimestamp: null,
        },
      },
      { extension: "pausableConfig", state: { authority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs", paused: false } },
    ],
    notes: [],
  };
}

function tslaMultiplierEvidence(): Record<string, unknown> {
  return {
    symbol: "TSLA",
    xstocksSymbol: "TSLAx",
    capturedAt: "2026-12-06T14:00:00.000Z",
    baseUrl: CONFIRMED_XSTOCKS_BASE_URL,
    baseUrlConfirmation: "docs.xstocks.fi/apis/openapi production server entry (confirmed live during Task 9, 2026-12-05)",
    multiplier: {
      httpStatus: 200,
      raw: { currentMultiplier: 1.000847164901123, newMultiplier: 0, activationDateTime: 0, reason: null },
      parsed: { currentMultiplier: 1.000847164901123, newMultiplier: null, activationDateTime: null, reason: null },
    },
    multiplierHistory: {
      httpStatus: 200,
      page: { currentPage: 0, hasNextPage: false },
      nodes: [
        {
          id: "tsla-fixture-node",
          reason: "Dividend",
          multiplier: 1.000847164901123,
          previousMultiplier: 1.000847164901123,
          activationDateTime: "2026-12-02T01:30:00.000Z",
        },
      ],
    },
    status: {
      httpStatus: 200,
      raw: {
        symbol: "TSLAx",
        isMarketTradingHalted: false,
        isAtomicTradingHalted: false,
        allowedOperations: ["Issuance", "Redemption", "Bridge"],
      },
    },
    contractProbes: {
      lowercaseNetwork: { httpStatus: 400, rejected: true },
      statusWithNetworkParam: {
        httpStatus: 200,
        note: "server ignores unknown query params; the client never sends network on status (SS-20, pinned by Task 17 request-spy tests)",
      },
    },
    notes: [],
  };
}

function tslaManifest(): Record<string, unknown> {
  return {
    symbol: "TSLA",
    rwaId: TSLA_RWA_ID,
    xstocksMint: TSLA_MINT,
    issuerMintFromDocs: {
      mint: TSLA_MINT,
      url: "https://xstocks.fi/products",
      observedAt: "2026-12-05T01:32:24Z",
    },
    ondoVariantId: TSLA_ONDO_VARIANT,
    ondoSymbol: "tslaon",
    issuerIds: { xstocksId: "xstocks-ecosystem", ondoId: "ondo-tokenized-assets" },
    issuerDocs: {
      xstocksTermsUrl: "https://xstocks.fi/documents/xstocks-terms-of-service.pdf",
      ondoDocsUrl: "https://docs.ondo.finance/ondo-stocks/overview",
    },
    verifiedAt: "2026-12-05T01:28:09Z",
    sources: ["https://pro-api.coingecko.com/api/v3/rwas/tesla?tokens=true&tokenized_market_data=true"],
    notes: [],
  };
}

async function seedTslaTree(
  root: string,
  opts: { trades?: "fresh" | "stale"; withGateA?: boolean; withOnchain?: boolean; withMultiplier?: boolean; withManifest?: boolean } = {},
): Promise<void> {
  if (opts.withGateA !== false) {
    const hops = await fixtureVerifiedHops();
    await writeJson(join(root, "day-1", "gate-a-2026-12-05.json"), tslaGateADay1(hops, fixtureTrades(opts.trades ?? "fresh")));
  }
  if (opts.withOnchain !== false) {
    await writeJson(join(root, "catalogue", "tsla", "onchain.json"), tslaOnchainEvidence());
  }
  if (opts.withMultiplier !== false) {
    await writeJson(join(root, "catalogue", "tsla", "multiplier.json"), tslaMultiplierEvidence());
  }
  if (opts.withManifest !== false) {
    await writeJson(join(root, "catalogue", "tsla", "manifest.json"), tslaManifest());
  }
}

// ---------------------------------------------------------------------------
// The five SPEC-BE §2.3 admission checks through the Task 9 shared helper
// ---------------------------------------------------------------------------

describe("runGateE", () => {
  it("admits TSLA when all five check groups pass: writes gate-result, regenerates the evidence module", async () => {
    const root = await makeTree();
    await seedTslaTree(root, { trades: "fresh" });
    const run = await runGateE("TSLA", {
      captures: false,
      evidenceRoot: root,
      srcRoot: join(root, "src"),
      now: FIXED_NOW,
    });
    expect(run.result.symbol).toBe("TSLA");
    expect(run.result.rwaId).toBe(TSLA_RWA_ID);
    expect(run.result.xstocksMint).toBe(TSLA_MINT);
    expect(run.result.ondoVariantId).toBe(TSLA_ONDO_VARIANT);
    expect(run.result.verifiedAt).toBe(FIXED_NOW.toISOString());
    expect(run.result.checks).toEqual({
      identity: true,
      routeCoverage: true,
      tradeFreshness: true,
      onchainExtensions: true,
      multiplierContract: true,
    });
    expect(run.result.pass).toBe(true);
    expect(run.result.notes.join("\n")).toContain("TSLA admitted to the catalogue under SPEC-BE §2.3");
    // Offline mode performs no §9.3 captures — the files must already exist.
    expect(run.onchainPath).toBeNull();
    expect(run.multiplierPath).toBeNull();
    // The shared helper remains the only writer; the file validates on read.
    const stored = JSON.parse(await readFile(join(root, "catalogue", "tsla", "gate-result.json"), "utf8"));
    expect(GateResultSchema.safeParse(stored).success).toBe(true);
    // Admission derives from the gate-result file through the regenerated module.
    const moduleSource = await readFile(join(root, "src", "lib", "config", "evidence.generated.ts"), "utf8");
    expect(moduleSource).toContain('"supportedAssets"');
    expect(moduleSource).toContain('"TSLA"');
    expect(run.evidenceModulePath).toBe(join(root, "src", "lib", "config", "evidence.generated.ts"));
  });

  it("captures §9.3 evidence through the shared helper in live mode, then assembles from all five groups", async () => {
    const root = await makeTree();
    await seedTslaTree(root, { withOnchain: false, withMultiplier: false });
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://rpc.example.invalid")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
        if (body.method === "getAccountInfo") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                context: { slot: 455900123 },
                value: {
                  owner: SPL_TOKEN_2022,
                  lamports: 725748758,
                  data: {
                    program: "spl-token-2022",
                    parsed: {
                      type: "mint",
                      info: {
                        decimals: 8,
                        supply: "52892565438707",
                        mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
                        freezeAuthority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs",
                        extensions: [
                          {
                            extension: "scaledUiAmountConfig",
                            state: { multiplier: TSLA_SCALED_MULTIPLIER, newMultiplier: null, newMultiplierEffectiveTimestamp: null },
                          },
                          { extension: "pausableConfig", state: { paused: false } },
                        ],
                      },
                    },
                  },
                },
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (body.method === "getBlockHeight") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 455900201 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`unexpected RPC method ${String(body.method)}`);
      }
      const multiplierBody = { currentMultiplier: 1.000847164901123, newMultiplier: 0, activationDateTime: 0, reason: null };
      const historyBody = {
        page: { currentPage: 0, hasNextPage: false },
        nodes: [
          {
            id: "tsla-live-node",
            reason: "Dividend",
            multiplier: 1.000847164901123,
            previousMultiplier: 1.000847164901123,
            activationDateTime: "2026-12-02T01:30:00.000Z",
          },
        ],
      };
      const statusBody = {
        symbol: "TSLAx",
        isMarketTradingHalted: false,
        isAtomicTradingHalted: false,
        allowedOperations: ["Issuance", "Redemption", "Bridge"],
      };
      if (url.endsWith("/public/assets/TSLAx/multiplier?network=Solana")) return new Response(JSON.stringify(multiplierBody), { status: 200 });
      if (url.endsWith("/public/assets/TSLAx/multiplier?network=solana")) return new Response(JSON.stringify({ error: "Validation error" }), { status: 400 });
      if (url.includes("/public/assets/TSLAx/multiplier/history?network=Solana")) return new Response(JSON.stringify(historyBody), { status: 200 });
      if (url.endsWith("/public/system/status/TSLAx") || url.endsWith("/public/system/status/TSLAx?network=Solana")) {
        return new Response(JSON.stringify(statusBody), { status: 200 });
      }
      throw new Error(`unexpected url ${url}`);
    };
    const run = await runGateE("TSLA", {
      evidenceRoot: root,
      srcRoot: join(root, "src"),
      rpcUrl: "https://rpc.example.invalid",
      fetchImpl,
      now: FIXED_NOW,
    });
    expect(run.onchainPath).toBe(join(root, "catalogue", "tsla", "onchain.json"));
    expect(run.multiplierPath).toBe(join(root, "catalogue", "tsla", "multiplier.json"));
    if (run.onchainPath === null || run.multiplierPath === null) {
      throw new Error("live mode must record both §9.3 capture paths");
    }
    const onchain = JSON.parse(await readFile(run.onchainPath, "utf8"));
    expect(OnchainEvidenceSchema.safeParse(onchain).success).toBe(true);
    expect(onchain.observedSlot).toBe(455900201);
    const multiplier = JSON.parse(await readFile(run.multiplierPath, "utf8"));
    expect(MultiplierEvidenceSchema.safeParse(multiplier).success).toBe(true);
    expect(multiplier.xstocksSymbol).toBe("TSLAx");
    // The RPC endpoint is consumed by the capture but never recorded.
    expect(JSON.stringify(onchain)).not.toContain("rpc.example.invalid");
    expect(run.result.checks.onchainExtensions).toBe(true);
    expect(run.result.checks.multiplierContract).toBe(true);
    expect(run.result.pass).toBe(true);
  });

  it("fails TSLA with the failing group named when the only variant-side trade evidence is stale", async () => {
    const root = await makeTree();
    await seedTslaTree(root, { trades: "stale" });
    const run = await runGateE("TSLA", {
      captures: false,
      evidenceRoot: root,
      srcRoot: join(root, "src"),
      now: FIXED_NOW,
    });
    expect(run.result.checks.identity).toBe(true);
    expect(run.result.checks.routeCoverage).toBe(true);
    expect(run.result.checks.tradeFreshness).toBe(false);
    expect(run.result.checks.onchainExtensions).toBe(true);
    expect(run.result.checks.multiplierContract).toBe(true);
    expect(run.result.pass).toBe(false);
    const notes = run.result.notes.join("\n");
    expect(notes).toContain("failing checks: tradeFreshness");
    expect(notes).toContain("gate A trade freshness FAILED");
    expect(notes).toContain("CG_STALE_TRADE");
    expect(notes).toContain("TSLA not admitted");
    const stored = JSON.parse(await readFile(join(root, "catalogue", "tsla", "gate-result.json"), "utf8"));
    expect(stored.pass).toBe(false);
    // A pass:false record must not enter the generated supportedAssets list.
    const moduleSource = await readFile(join(root, "src", "lib", "config", "evidence.generated.ts"), "utf8");
    expect(moduleSource).toContain('"supportedAssets": []');
  });

  it("refuses offline runs that would write into the live evidence tree", async () => {
    await expect(runGateE("TSLA", { captures: false })).rejects.toThrow(/offline runs must not write into the live evidence tree/);
    await expect(
      runGateE("TSLA", { captures: false, evidenceRoot: resolve(join("evidence", "catalogue")) }),
    ).rejects.toThrow(/offline runs must not write into the live evidence tree/);
  });
});

describe("gate:e CLI", () => {
  it("exits 1 naming the missing gate A evidence when no gate A record exists", async () => {
    const root = await makeTree();
    await seedTslaTree(root, { withGateA: false });
    await expect(
      runGateE("TSLA", { captures: false, evidenceRoot: root, srcRoot: join(root, "src") }),
    ).rejects.toBeInstanceOf(GateEvidenceMissing);
    await expect(
      runGateE("TSLA", { captures: false, evidenceRoot: root, srcRoot: join(root, "src") }),
    ).rejects.toThrow(/gate A identity evidence missing — run gate A first/);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = await main(["--symbol", "TSLA", "--offline", "--evidence-root", root, "--src-root", join(root, "src")]);
    expect(code).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/gate A identity evidence missing — run gate A first/));
  });

  it("exits 0 on admission and 1 on a failing evaluation, printing the check line and notes", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const passing = await makeTree();
    await seedTslaTree(passing, { trades: "fresh" });
    const passCode = await main([
      "--symbol",
      "TSLA",
      "--offline",
      "--evidence-root",
      passing,
      "--src-root",
      join(passing, "src"),
    ]);
    expect(passCode).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("TSLA admission PASS"));

    const failing = await makeTree();
    await seedTslaTree(failing, { trades: "stale" });
    const failCode = await main([
      "--symbol",
      "TSLA",
      "--offline",
      "--evidence-root",
      failing,
      "--src-root",
      join(failing, "src"),
    ]);
    expect(failCode).toBe(1);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("TSLA admission FAIL"));
  });

  it("rejects usage without --symbol", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = await main(["--offline"]);
    expect(code).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/usage: pnpm gate:e/));
  });
});

// The script must be wired as pnpm gate:e in package.json.
describe("live-tree wiring", () => {
  it("the script is wired as pnpm gate:e", async () => {
    const pkg = JSON.parse(await readFile(join(resolve(), "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["gate:e"]).toBe("tsx scripts/gate-e-catalogue-entry.ts");
  });
});
