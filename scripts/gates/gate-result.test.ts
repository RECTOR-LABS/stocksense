/**
 * Fixture tests for the shared gate-result helper (Task 9). Everything runs
 * offline against temp evidence trees: the live CLI (`pnpm gate:result`)
 * assembles from the committed evidence, while these tests pin the schema,
 * the fail-closed evidence rules, the five SPEC-BE §2.3 admission checks,
 * the sanitized §9.3 capture shapes, and the generated evidence module.
 */
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  assembleGateResult,
  captureMultiplierEvidence,
  captureOnchainEvidence,
  CONFIRMED_XSTOCKS_BASE_URL,
  GateEvidenceMissing,
  GateResultSchema,
  MultiplierEvidenceSchema,
  OnchainEvidenceSchema,
  regenerateEvidenceModule,
  writeGateResult,
} from "./gate-result";

const NVDA_MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const TSLA_MINT = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const ONDO_VARIANT_ID = "nvidia-ondo-tokenized-stock";
const SPL_TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

let dirs: string[] = [];

async function makeTree(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "stocksense-gate-result-"));
  dirs.push(root);
  await mkdir(join(root, "day-1"), { recursive: true });
  await mkdir(join(root, "catalogue", "nvda"), { recursive: true });
  return root;
}

afterEach(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  dirs = [];
});

async function writeJson(path: string, data: unknown): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

// ---------------------------------------------------------------------------
// Evidence fixtures (shapes committed by Tasks 4/6/7/8's gate scripts)
// ---------------------------------------------------------------------------

function hop(ok: boolean, ammKey = "POOLVARIANT"): Record<string, unknown> {
  return ok
    ? { ok: true, ammKey, variantSide: true, label: "GoonFi V2" }
    : { ok: false, ammKey, variantSide: true, reason: "CG_POOL_FIELD_MISSING", detail: "x" };
}

function gateADay1(opts: {
  identityOk?: boolean;
  attemptsOk?: boolean;
  tradesOk?: boolean;
  includeSymbol?: boolean;
}): Record<string, unknown> {
  const attemptsOk = opts.attemptsOk ?? true;
  const tradesOk = opts.tradesOk ?? true;
  const identityOk = opts.identityOk ?? true;
  return {
    gate: "A",
    description: "Analyst-key route coverage — SPEC-BE §8 Gate A",
    mode: "live",
    ranAt: { nowUtc: "2026-12-05T03:05:14.679Z", nowEt: "2026-12-04T22:05:14-05:00" },
    evaluationClock: "wall clock",
    pass: identityOk && attemptsOk && tradesOk,
    maxQuoteAttemptsPerSymbol: 5,
    identity: {
      ok: identityOk,
      issuers: { xstocksId: "xstocks-ecosystem", ondoId: "ondo-tokenized-assets" },
      assets: [
        {
          symbol: "NVDA",
          notes: [],
          rwaId: "nvidia",
          mint: NVDA_MINT,
          ondoVariantId: ONDO_VARIANT_ID,
          ondoSymbol: "nvdaon",
        },
      ],
    },
    symbols: opts.includeSymbol === false
      ? {}
      : {
          NVDA: {
            symbol: "NVDA",
            mode: "live",
            pass: attemptsOk && tradesOk,
            rwaId: "nvidia",
            mint: NVDA_MINT,
            jupiter: { routePlan: [] },
            route: { hops: [hop(attemptsOk)] },
            attempts: [
              {
                attempt: 1,
                jupiter: { routePlan: [] },
                route: { hops: [hop(attemptsOk)] },
                ok: attemptsOk,
                ...(attemptsOk ? {} : { reason: "CG_ROUTE_POOL_MISMATCH", detail: "unindexed" }),
              },
            ],
            trades: attemptsOk ? { POOLVARIANT: { ok: tradesOk, reason: tradesOk ? undefined : "CG_STALE_TRADE" } } : {},
          },
        },
  };
}

function gateBDay1(opts: { identityOk?: boolean; mint?: string; includeIdentity?: boolean } = {}): Record<string, unknown> {
  return {
    gate: "B",
    description: "Funded mainnet smoke test — SPEC-BE §8 Gate B",
    mode: "live",
    ranAt: { nowUtc: "2026-12-05T10:21:18.366Z", nowEt: "2026-12-05T05:21:18-05:00" },
    evaluationClock: "wall clock",
    pass: false,
    takerPublicAddress: "1nc1nerator11111111111111111111111111111111",
    identity:
      opts.includeIdentity === false
        ? undefined
        : {
            ok: opts.identityOk ?? true,
            issuers: { xstocksId: "xstocks-ecosystem", ondoId: "ondo-tokenized-assets" },
            assets: [
              {
                symbol: "NVDA",
                notes: [],
                rwaId: "nvidia",
                mint: opts.mint ?? NVDA_MINT,
                ondoVariantId: ONDO_VARIANT_ID,
                ondoSymbol: "nvdaon",
              },
            ],
          },
    preflight: { sufficient: false },
    resolution: "FUNDED_TAKER_INSUFFICIENT: sol short — no unfunded fallback proceeds",
  };
}

function gateCDay1(checkpoint: "1630" | "pre_market", pass: boolean, resolution?: string): Record<string, unknown> {
  return {
    gate: "C",
    description: "Alpaca snapshot semantics — SPEC-BE §8 Gate C",
    mode: "live",
    ranAt: { nowUtc: "2026-12-07T16:30:00.000Z", nowEt: "2026-12-07T11:30:00-05:00" },
    evaluationClock: "wall clock",
    checkpoint,
    judgeSymbol: "NVDA",
    feed: "iex",
    pass,
    ...(resolution !== undefined ? { resolution } : {}),
    // Top-level fields the Task 6 re-review ruled consumers must IGNORE (they
    // mirror the most recent run and flip with checkpoint order).
    lastCloseSource: "dailyBar.c",
    lastCloseSemantics: "extended_hours_inclusive",
  };
}

function onchainEvidence(opts: { paused?: boolean | null; scaledMultiplier?: string | null; tokenProgram?: string; withScaledUi?: boolean } = {}): Record<string, unknown> {
  const withScaledUi = opts.withScaledUi ?? true;
  return {
    symbol: "NVDA",
    mint: NVDA_MINT,
    capturedAt: "2026-12-05T11:30:00.000Z",
    cluster: "mainnet-beta",
    observedSlot: 477800000,
    tokenProgram: opts.tokenProgram ?? SPL_TOKEN_2022,
    decimals: 8,
    mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
    freezeAuthority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs",
    derived: {
      paused: opts.paused ?? false,
      transferHookProgramId: null,
      scaledMultiplier: opts.scaledMultiplier ?? (withScaledUi ? "1.001701196801074" : null),
      newScaledMultiplier: withScaledUi ? "1.0028200945446666" : null,
      newMultiplierEffectiveTimestamp: withScaledUi ? 1796175000 : null,
    },
    extensions: [
      ...(withScaledUi
        ? [
            {
              extension: "scaledUiAmountConfig",
              state: {
                authority: "S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS",
                multiplier: "1.001701196801074",
                newMultiplier: "1.0028200945446666",
                newMultiplierEffectiveTimestamp: 1796175000,
              },
            },
          ]
        : []),
      { extension: "pausableConfig", state: { authority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs", paused: opts.paused ?? false } },
    ],
    notes: [],
  };
}

function multiplierEvidence(opts: { currentMultiplier?: number; lowercaseRejected?: boolean } = {}): Record<string, unknown> {
  const current = opts.currentMultiplier ?? 1.0028200945446666;
  return {
    symbol: "NVDA",
    xstocksSymbol: "NVDAx",
    capturedAt: "2026-12-05T11:30:00.000Z",
    baseUrl: CONFIRMED_XSTOCKS_BASE_URL,
    baseUrlConfirmation: "docs.xstocks.fi/apis/openapi production server entry",
    multiplier: {
      httpStatus: 200,
      raw: { currentMultiplier: current, newMultiplier: 0, activationDateTime: 0, reason: null },
      parsed: { currentMultiplier: current, newMultiplier: null, activationDateTime: null, reason: null },
    },
    multiplierHistory: {
      httpStatus: 200,
      page: { currentPage: 0, hasNextPage: false },
      nodes: [
        {
          reason: "Dividend",
          multiplier: current,
          previousMultiplier: 1.001701196801074,
          activationDateTime: "2026-12-02T01:30:00.000Z",
        },
      ],
    },
    status: {
      httpStatus: 200,
      raw: {
        symbol: "NVDAx",
        isMarketTradingHalted: false,
        isAtomicTradingHalted: false,
        allowedOperations: ["Issuance", "Redemption", "Bridge"],
      },
    },
    contractProbes: {
      lowercaseNetwork: { httpStatus: opts.lowercaseRejected === false ? 200 : 400, rejected: opts.lowercaseRejected ?? true },
      statusWithNetworkParam: {
        httpStatus: 200,
        note: "server ignores unknown query params; the client never sends network on status (Task 17 request-spy test)",
      },
    },
    notes: [],
  };
}

/** Standard full tree: gate A + B + C day-1 files plus NVDA §9.3 evidence. */
async function seedFullTree(root: string, overrides: {
  gateA?: Record<string, unknown> | null;
  gateB?: Record<string, unknown> | null;
  gateC1630?: Record<string, unknown> | null;
  gateCPre?: Record<string, unknown> | null;
  onchain?: Record<string, unknown> | null;
  multiplier?: Record<string, unknown> | null;
} = {}): Promise<string> {
  if (overrides.gateA !== null) {
    await writeJson(join(root, "day-1", "gate-a-2026-12-05.json"), overrides.gateA ?? gateADay1({}));
  }
  if (overrides.gateB !== null) {
    await writeJson(join(root, "day-1", "gate-b-2026-12-05.json"), overrides.gateB ?? gateBDay1({}));
  }
  if (overrides.gateC1630 !== null) {
    await writeJson(join(root, "day-1", "gate-c-1630-2026-12-07.json"), overrides.gateC1630 ?? gateCDay1("1630", true));
  }
  if (overrides.gateCPre !== null) {
    await writeJson(join(root, "day-1", "gate-c-pre_market-2026-12-07.json"), overrides.gateCPre ?? gateCDay1("pre_market", true));
  }
  if (overrides.onchain !== null) {
    await writeJson(join(root, "catalogue", "nvda", "onchain.json"), overrides.onchain ?? onchainEvidence({}));
  }
  if (overrides.multiplier !== null) {
    await writeJson(join(root, "catalogue", "nvda", "multiplier.json"), overrides.multiplier ?? multiplierEvidence({}));
  }
  return root;
}

// ---------------------------------------------------------------------------
// writeGateResult — the only writer of any gate-result.json
// ---------------------------------------------------------------------------

describe("writeGateResult", () => {
  it("writes the fixed un-dated gate-result.json filename, pretty JSON with a trailing newline", async () => {
    const root = await makeTree();
    const written = await writeGateResult("nvda", {
      symbol: "NVDA",
      rwaId: "nvidia",
      xstocksMint: NVDA_MINT,
      ondoVariantId: ONDO_VARIANT_ID,
      pass: true,
      checks: { identity: true, routeCoverage: true, tradeFreshness: true, onchainExtensions: true, multiplierContract: true },
      verifiedAt: "2026-12-07T16:40:00.000Z",
      notes: ["admitted"],
    }, { dir: join(root, "catalogue", "nvda") });
    expect(written.pass).toBe(true);
    const path = join(root, "catalogue", "nvda", "gate-result.json");
    const content = await readFile(path, "utf8");
    expect(content.endsWith("\n")).toBe(true);
    expect(JSON.parse(content).checks.identity).toBe(true);
    // Fixed name: no date suffix (SPEC-BE §8 catalogue convention).
    await expect(stat(join(root, "catalogue", "nvda", "gate-result-2026-12-07.json"))).rejects.toThrow();
  });

  it("rejects a result whose pass flag disagrees with its checks (fail closed)", async () => {
    const root = await makeTree();
    await expect(writeGateResult("nvda", {
      symbol: "NVDA",
      rwaId: "nvidia",
      xstocksMint: NVDA_MINT,
      pass: true,
      checks: { identity: true, routeCoverage: true, tradeFreshness: false, onchainExtensions: true, multiplierContract: true },
      verifiedAt: "2026-12-07T16:40:00.000Z",
      notes: [],
    }, { dir: join(root, "catalogue", "nvda") })).rejects.toThrow();
    await expect(stat(join(root, "catalogue", "nvda", "gate-result.json"))).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// assembleGateResult — fail-closed --from-gates assembly
// ---------------------------------------------------------------------------

describe("assembleGateResult", () => {
  it("admits NVDA when every gate and §9.3 evidence agrees (all five checks true)", async () => {
    const root = await makeTree();
    await seedFullTree(root);
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks).toEqual({ identity: true, routeCoverage: true, tradeFreshness: true, onchainExtensions: true, multiplierContract: true });
    expect(result.pass).toBe(true);
    expect(result.rwaId).toBe("nvidia");
    expect(result.xstocksMint).toBe(NVDA_MINT);
    expect(result.ondoVariantId).toBe(ONDO_VARIANT_ID);
    expect(result.verifiedAt).toBeTruthy();
    expect(result.notes.join("\n")).toContain("gate C 1630 PASS");
    expect(result.notes.join("\n")).toContain("gate C pre_market PASS");
  });

  it("exits missing on absent gate A evidence with the run-gate-A-first message", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateA: null });
    await expect(assembleGateResult("nvda", { evidenceRoot: root })).rejects.toThrow(/gate A identity evidence missing — run gate A first/);
    await expect(assembleGateResult("nvda", { evidenceRoot: root })).rejects.toBeInstanceOf(GateEvidenceMissing);
  });

  it("exits missing when the symbol has no gate A record", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateA: gateADay1({ includeSymbol: false }) });
    await expect(assembleGateResult("nvda", { evidenceRoot: root })).rejects.toThrow(/gate A identity evidence missing/);
  });

  it("fails routeCoverage and tradeFreshness on an exhausted gate A (all attempts refused)", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateA: gateADay1({ attemptsOk: false }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.identity).toBe(true);
    expect(result.checks.routeCoverage).toBe(false);
    expect(result.checks.tradeFreshness).toBe(false);
    expect(result.checks.onchainExtensions).toBe(true);
    expect(result.checks.multiplierContract).toBe(true);
    expect(result.pass).toBe(false);
    expect(result.notes.join("\n")).toMatch(/not evaluated — no verified route/);
    expect(result.notes.join("\n")).toMatch(/not admitted/);
    expect(result.notes.join("\n")).toMatch(/UNSUPPORTED_ASSET/);
  });

  it("fails tradeFreshness when a variant-side pool has no fresh trade", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateA: gateADay1({ tradesOk: false }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.routeCoverage).toBe(true);
    expect(result.checks.tradeFreshness).toBe(false);
    expect(result.pass).toBe(false);
  });

  it("fails identity when gate B carries a conflicting mint (spoof signal)", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateB: gateBDay1({ mint: TSLA_MINT }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.identity).toBe(false);
    expect(result.pass).toBe(false);
    expect(result.notes.join("\n")).toMatch(/conflict/);
  });

  it("fails identity when gate B identity resolved with ok:false", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateB: gateBDay1({ identityOk: false }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.identity).toBe(false);
  });

  it("keeps identity from gate A alone when gate B evidence is absent, with a recorded note", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateB: null, gateC1630: null, gateCPre: null });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.identity).toBe(true);
    expect(result.notes.join("\n")).toMatch(/gate B evidence absent/);
  });

  it("keeps identity resolvable on the re-entry path: catalogue gate-a.json (pass) + day-1 identity block", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateB: null, gateC1630: null, gateCPre: null });
    // runGateA writes the catalogue file ONLY on pass, carrying ONLY the
    // per-symbol record — the identity block lives in the day-1 file.
    const day1 = gateADay1({});
    const symbolRecord = (day1.symbols as Record<string, Record<string, unknown>>).NVDA;
    await writeJson(join(root, "catalogue", "nvda", "gate-a.json"), symbolRecord);
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.identity).toBe(true);
    expect(result.checks.routeCoverage).toBe(true);
    expect(result.checks.tradeFreshness).toBe(true);
    expect(result.notes.join("\n")).toMatch(/gate A catalogue evidence/);
    expect(result.notes.join("\n")).toMatch(/2026-12-04T22:05:14-05:00/); // day-1 ranAt surfaced
  });

  it("fails identity closed when the catalogue gate-a.json exists but no day-1 record does", async () => {
    const root = await makeTree();
    const symbolRecord = (gateADay1({}).symbols as Record<string, Record<string, unknown>>).NVDA;
    await writeJson(join(root, "catalogue", "nvda", "gate-a.json"), symbolRecord);
    await seedFullTree(root, { gateA: null, gateB: null, gateC1630: null, gateCPre: null });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.identity).toBe(false);
    expect(result.notes.join("\n")).toMatch(/lacks the identity block/);
  });

  it("requires the §9.3 onchain and multiplier evidence files, naming the capture command", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: null });
    await expect(assembleGateResult("nvda", { evidenceRoot: root })).rejects.toThrow(/--capture-onchain/);
    const root2 = await makeTree();
    await seedFullTree(root2, { multiplier: null });
    await expect(assembleGateResult("nvda", { evidenceRoot: root2 })).rejects.toThrow(/--capture-multiplier/);
  });

  it("keeps onchainExtensions true while the mint is paused (runtime gate's reason, not admission)", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: onchainEvidence({ paused: true }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.onchainExtensions).toBe(true);
    expect(result.notes.join("\n")).toMatch(/paused=true/);
  });

  it("fails onchainExtensions when the scaledUiAmountConfig extension is absent", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: onchainEvidence({ withScaledUi: false }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.onchainExtensions).toBe(false);
  });

  it("fails onchainExtensions when the mint is not a token-2022 account", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: onchainEvidence({ tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.onchainExtensions).toBe(false);
  });

  it("records a dual-source note when the xStocks multiplier differs from the onchain scaled value", async () => {
    const root = await makeTree();
    await seedFullTree(root, { multiplier: multiplierEvidence({ currentMultiplier: 1.001701196801074 }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.multiplierContract).toBe(true);
    expect(result.notes.join("\n")).toMatch(/dual-source/);
  });

  it("fails multiplierContract when the lowercase-network probe was accepted live", async () => {
    const root = await makeTree();
    await seedFullTree(root, { multiplier: multiplierEvidence({ lowercaseRejected: false }) });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.checks.multiplierContract).toBe(false);
  });

  it("treats pending gate C evidence as a note, never as semantics failure or pass", async () => {
    const root = await makeTree();
    await seedFullTree(root, {
      gateC1630: gateCDay1("1630", false, "outside checkpoint window — 2026-12-05 is not a trading day"),
      gateCPre: gateCDay1("pre_market", false, "outside checkpoint window — 2026-12-05 is not a trading day"),
    });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.notes.join("\n")).toMatch(/gate C 1630 pending/);
    expect(result.notes.join("\n")).toMatch(/gate C pre_market pending/);
    expect(result.checks).toEqual({ identity: true, routeCoverage: true, tradeFreshness: true, onchainExtensions: true, multiplierContract: true });
    expect(result.pass).toBe(true);
  });

  it("ignores the top-level lastCloseSource/lastCloseSemantics fields per the Task 6 ruling", async () => {
    const root = await makeTree();
    await seedFullTree(root);
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    const notes = result.notes.join("\n");
    expect(notes).not.toContain("extended_hours_inclusive");
    expect(notes).not.toContain("lastCloseSemantics");
  });

  it("notes an incomplete gate C file instead of claiming semantics from it", async () => {
    const root = await makeTree();
    await seedFullTree(root, { gateC1630: { gate: "C", pass: true } as Record<string, unknown> });
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(result.notes.join("\n")).toMatch(/incomplete gate C evidence/);
  });

  it("is validated output: the assembled result satisfies GateResultSchema", async () => {
    const root = await makeTree();
    await seedFullTree(root);
    const result = await assembleGateResult("nvda", { evidenceRoot: root });
    expect(GateResultSchema.safeParse(result).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// §9.3 captures — sanitized live reads with injected transports
// ---------------------------------------------------------------------------

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function rpcResponse(value: unknown): Response {
  return jsonResponse(200, { jsonrpc: "2.0", id: 1, result: value });
}

function parsedMintValue(opts: { extraExtensions?: Array<{ extension: string; state: Record<string, unknown> }> } = {}): Record<string, unknown> {
  const info: Record<string, unknown> = {
    decimals: 8,
    supply: "52892565438707",
    isInitialized: true,
    mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
    freezeAuthority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs",
    extensions: [
      {
        extension: "scaledUiAmountConfig",
        state: {
          authority: "S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS",
          multiplier: "1.001701196801074",
          newMultiplier: "1.0028200945446666",
          newMultiplierEffectiveTimestamp: 1796175000,
        },
      },
      { extension: "pausableConfig", state: { authority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs", paused: false } },
    ],
  };
  if (opts.extraExtensions) info.extensions = [...(info.extensions as unknown[]), ...opts.extraExtensions];
  return {
    context: { slot: 477800000 },
    value: {
      executable: false,
      owner: SPL_TOKEN_2022,
      lamports: 725748758,
      space: 679,
      data: { program: "spl-token-2022", parsed: { type: "mint", info } },
    },
  };
}

describe("captureOnchainEvidence", () => {
  it("reads the mint account and block height, writes sanitized onchain.json with derived extension state", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: null, gateC1630: null, gateCPre: null, gateB: null });
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      calls.push(String(body.method));
      if (body.method === "getAccountInfo") return rpcResponse(parsedMintValue());
      if (body.method === "getBlockHeight") return rpcResponse(477800123);
      throw new Error(`unexpected RPC method ${String(body.method)}`);
    };
    const evidence = await captureOnchainEvidence("nvda", {
      evidenceRoot: root,
      rpcUrl: "https://rpc.example.invalid",
      fetchImpl,
    });
    expect(calls).toEqual(["getAccountInfo", "getBlockHeight"]);
    expect(evidence.observedSlot).toBe(477800123);
    expect(evidence.decimals).toBe(8);
    expect(evidence.tokenProgram).toBe(SPL_TOKEN_2022);
    expect(evidence.derived.paused).toBe(false);
    expect(evidence.derived.transferHookProgramId).toBe(null);
    expect(evidence.derived.scaledMultiplier).toBe("1.001701196801074");
    const stored = JSON.parse(await readFile(join(root, "catalogue", "nvda", "onchain.json"), "utf8"));
    expect(OnchainEvidenceSchema.safeParse(stored).success).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("rpc.example.invalid");
  });

  it("fails closed on a response carrying forbidden key material names", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: null, gateC1630: null, gateCPre: null, gateB: null });
    const value = parsedMintValue({
      extraExtensions: [{ extension: "transferFeeConfig", state: { seed: "not-actually-secret-but-forbidden-shape" } }],
    });
    await expect((async () => {
      const fetchImpl: typeof fetch = async () => rpcResponse(value);
      return captureOnchainEvidence("nvda", { evidenceRoot: root, rpcUrl: "https://rpc.example.invalid", fetchImpl });
    })()).rejects.toThrow(/forbidden key/);
    await expect(stat(join(root, "catalogue", "nvda", "onchain.json"))).rejects.toThrow();
  });

  it("requires SOLANA_RPC_URL by name and never echoes a value", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: null, gateC1630: null, gateCPre: null, gateB: null });
    await expect(captureOnchainEvidence("nvda", { evidenceRoot: root, rpcUrl: "" })).rejects.toThrow(/SOLANA_RPC_URL/);
  });

  it("refuses a malformed SOLANA_RPC_URL without echoing its value", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: null, gateC1630: null, gateCPre: null, gateB: null });
    const malformed = "ht tp://user:credential@host";
    try {
      await captureOnchainEvidence("nvda", { evidenceRoot: root, rpcUrl: malformed });
      throw new Error("capture should have failed on the malformed URL");
    } catch (err) {
      expect(err).toBeInstanceOf(GateEvidenceMissing);
      const message = err instanceof Error ? err.message : String(err);
      expect(message).toMatch(/SOLANA_RPC_URL is not a valid URL/);
      expect(message).not.toContain("credential");
      expect(message).not.toContain(malformed);
    }
  });

  it("throws when the account is not a parsed mint", async () => {
    const root = await makeTree();
    await seedFullTree(root, { onchain: null, gateC1630: null, gateCPre: null, gateB: null });
    await expect((async () => {
      const fetchImpl: typeof fetch = async () => rpcResponse({ context: { slot: 1 }, value: null });
      return captureOnchainEvidence("nvda", { evidenceRoot: root, rpcUrl: "https://rpc.example.invalid", fetchImpl });
    })()).rejects.toThrow(/mint account/);
  });
});

describe("captureMultiplierEvidence", () => {
  const multiplierBody = { currentMultiplier: 1.0028200945446666, newMultiplier: 0, activationDateTime: 0, reason: null };
  const historyBody = {
    page: { currentPage: 0, hasNextPage: false },
    nodes: [{ id: "x", reason: "Dividend", multiplier: 1.0028200945446666, previousMultiplier: 1.001701196801074, activationDateTime: "2026-12-02T01:30:00.000Z" }],
  };
  const statusBody = { symbol: "NVDAx", isMarketTradingHalted: false, isAtomicTradingHalted: false, allowedOperations: ["Issuance", "Redemption", "Bridge"] };

  function xstocksFetch(opts: { lowercaseStatus?: number; reason?: string } = {}): typeof fetch {
    return async (input) => {
      const url = String(input);
      if (url.endsWith("/multiplier?network=Solana")) {
        return jsonResponse(200, { ...multiplierBody, reason: opts.reason ?? null });
      }
      if (url.endsWith("/multiplier?network=solana")) {
        return jsonResponse(opts.lowercaseStatus ?? 400, { error: "Validation error" });
      }
      if (url.includes("/multiplier/history?network=Solana")) {
        return jsonResponse(200, historyBody);
      }
      if (url.endsWith("/system/status/NVDAx")) {
        return jsonResponse(200, statusBody);
      }
      if (url.endsWith("/system/status/NVDAx?network=Solana")) {
        return jsonResponse(200, statusBody);
      }
      throw new Error(`unexpected url ${url}`);
    };
  }

  it("captures multiplier, history, and status; normalizes API zeros to null; records contract probes", async () => {
    const root = await makeTree();
    await seedFullTree(root, { multiplier: null, gateC1630: null, gateCPre: null, gateB: null });
    const evidence = await captureMultiplierEvidence("nvda", { evidenceRoot: root, fetchImpl: xstocksFetch() });
    expect(evidence.xstocksSymbol).toBe("NVDAx");
    expect(evidence.baseUrl).toBe(CONFIRMED_XSTOCKS_BASE_URL);
    expect(evidence.multiplier.parsed.currentMultiplier).toBe(1.0028200945446666);
    expect(evidence.multiplier.parsed.newMultiplier).toBe(null);
    expect(evidence.multiplier.parsed.activationDateTime).toBe(null);
    expect(evidence.multiplier.parsed.reason).toBe(null);
    expect(evidence.multiplierHistory.nodes[0]?.reason).toBe("Dividend");
    expect(evidence.status.raw.isMarketTradingHalted).toBe(false);
    expect(evidence.contractProbes.lowercaseNetwork.rejected).toBe(true);
    const stored = JSON.parse(await readFile(join(root, "catalogue", "nvda", "multiplier.json"), "utf8"));
    expect(MultiplierEvidenceSchema.safeParse(stored).success).toBe(true);
  });

  it("rejects an invented multiplier reason from history (no Other enum)", async () => {
    const root = await makeTree();
    await seedFullTree(root, { multiplier: null, gateC1630: null, gateCPre: null, gateB: null });
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/multiplier?network=Solana")) return jsonResponse(200, multiplierBody);
      if (url.endsWith("/multiplier?network=solana")) return jsonResponse(400, {});
      if (url.includes("/multiplier/history?network=Solana")) {
        return jsonResponse(200, { ...historyBody, nodes: [{ ...historyBody.nodes[0], reason: "Other" }] });
      }
      if (url.endsWith("/system/status/NVDAx") || url.endsWith("/system/status/NVDAx?network=Solana")) {
        return jsonResponse(200, statusBody);
      }
      throw new Error(`unexpected url ${url}`);
    };
    await expect(captureMultiplierEvidence("nvda", { evidenceRoot: root, fetchImpl })).rejects.toThrow();
  });

  it("throws when a primary endpoint answers non-200", async () => {
    const root = await makeTree();
    await seedFullTree(root, { multiplier: null, gateC1630: null, gateCPre: null, gateB: null });
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/multiplier?network=Solana")) return jsonResponse(500, {});
      throw new Error(`unexpected url ${url}`);
    };
    await expect(captureMultiplierEvidence("nvda", { evidenceRoot: root, fetchImpl })).rejects.toThrow(/multiplier endpoint/);
  });
});

// ---------------------------------------------------------------------------
// regenerateEvidenceModule — the generated admission module
// ---------------------------------------------------------------------------

const NVDA_MANIFEST = {
  symbol: "NVDA",
  rwaId: "nvidia",
  xstocksMint: NVDA_MINT,
  issuerMintFromDocs: { mint: NVDA_MINT, url: "https://xstocks.fi/products", observedAt: "2026-12-05T01:32:24Z" },
  ondoVariantId: ONDO_VARIANT_ID,
  ondoSymbol: "nvdaon",
  issuerIds: { xstocksId: "xstocks-ecosystem", ondoId: "ondo-tokenized-assets" },
  issuerDocs: { xstocksTermsUrl: "https://xstocks.fi/documents/xstocks-terms-of-service.pdf", ondoDocsUrl: "https://docs.ondo.finance/ondo-stocks/overview" },
  verifiedAt: "2026-12-05T01:28:09Z",
  sources: ["https://pro-api.coingecko.com/api/v3/rwas/list"],
  notes: [],
};

const TSLA_MANIFEST = { ...NVDA_MANIFEST, symbol: "TSLA", rwaId: "tesla", xstocksMint: TSLA_MINT, ondoVariantId: "tesla-ondo-tokenized-stock", ondoSymbol: "tslaon" };

function gateResultFixture(symbol: string, pass: boolean): Record<string, unknown> {
  return {
    symbol,
    rwaId: symbol === "NVDA" ? "nvidia" : "tesla",
    xstocksMint: symbol === "NVDA" ? NVDA_MINT : TSLA_MINT,
    ondoVariantId: symbol === "NVDA" ? ONDO_VARIANT_ID : "tesla-ondo-tokenized-stock",
    pass,
    checks: { identity: pass, routeCoverage: pass, tradeFreshness: pass, onchainExtensions: true, multiplierContract: true },
    verifiedAt: "2026-12-07T16:40:00.000Z",
    notes: [],
  };
}

describe("regenerateEvidenceModule", () => {
  it("admits only pass:true assets with manifests, keyed manifests for every evidenced asset, sorted", async () => {
    const root = await makeTree();
    await writeJson(join(root, "catalogue", "nvda", "gate-result.json"), gateResultFixture("NVDA", true));
    await writeJson(join(root, "catalogue", "nvda", "manifest.json"), NVDA_MANIFEST);
    await writeJson(join(root, "catalogue", "tsla", "gate-result.json"), gateResultFixture("TSLA", false));
    await writeJson(join(root, "catalogue", "tsla", "manifest.json"), TSLA_MANIFEST);
    const outPath = await regenerateEvidenceModule({ evidenceRoot: root, srcRoot: join(root, "src") });
    const content = await readFile(outPath, "utf8");
    expect(content).toMatch(/GENERATED/);
    expect(content).toMatch(/export interface SupportedAsset/);
    expect(content).toMatch(/export interface Manifest/);
    const moduleJson = content.slice(content.indexOf("export const EVIDENCE"));
    expect(moduleJson).toContain('"supportedAssets"');
    const evidence = JSON.parse(content.slice(content.indexOf("{", content.indexOf("export const EVIDENCE")), content.lastIndexOf("}") + 1));
    expect(evidence.supportedAssets.map((a: { symbol: string }) => a.symbol)).toEqual(["NVDA"]);
    expect(evidence.supportedAssets[0].admittedAt).toBe("2026-12-07T16:40:00.000Z");
    expect(Object.keys(evidence.manifests)).toEqual(["nvda", "tsla"]);
    expect(evidence.manifests.tsla.rwaId).toBe("tesla");
    // Deterministic: a second run is byte-identical.
    const first = await readFile(outPath, "utf8");
    await regenerateEvidenceModule({ evidenceRoot: root, srcRoot: join(root, "src") });
    expect(await readFile(outPath, "utf8")).toBe(first);
  });

  it("fails closed on a pass:true gate-result whose manifest is missing", async () => {
    const root = await makeTree();
    await writeJson(join(root, "catalogue", "nvda", "gate-result.json"), gateResultFixture("NVDA", true));
    await expect(regenerateEvidenceModule({ evidenceRoot: root, srcRoot: join(root, "src") })).rejects.toThrow(/manifest/);
  });

  it("fails closed naming a corrupt gate-result.json", async () => {
    const root = await makeTree();
    await writeJson(join(root, "catalogue", "nvda", "gate-result.json"), { symbol: "NVDA" });
    await writeJson(join(root, "catalogue", "nvda", "manifest.json"), NVDA_MANIFEST);
    await expect(regenerateEvidenceModule({ evidenceRoot: root, srcRoot: join(root, "src") })).rejects.toThrow(/gate-result\.json/);
  });

  it("emits an empty module when no catalogue evidence exists", async () => {
    const root = await makeTree();
    const outPath = await regenerateEvidenceModule({ evidenceRoot: root, srcRoot: join(root, "src") });
    const content = await readFile(outPath, "utf8");
    expect(content).toContain('"supportedAssets": []');
    expect(content).toContain('"manifests": {}');
  });
});
