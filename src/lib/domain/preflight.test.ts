/**
 * Funded-taker preflight (SPEC-BE §5.7): actual vs required balances with the
 * $1 design buffer, SOL coverage of signature + prioritization + rent (incl.
 * ATA creation) + margin, a 30s freshness window, and honest shortfall data.
 * The blocked result is data — the consumer decides blocking (Task 26).
 */
import { describe, expect, it } from "vitest";

import { COPY_DECK } from "../copy/blocked-copy";
import { PreflightRecordSchema } from "../contracts/entities";
import type { SolanaClient, UsdcAtaBalance } from "../providers/solana";
import { redactAddress } from "../store/receipt-store";
import { assertPreflightFresh, runPreflight, type PreflightResult } from "./preflight";

const TAKER = "HWgropqe86PEQPLJF9pw5S71Atb91SCSFbmcEnv3KfYA";
const NOW_MS = Date.parse("2026-12-06T12:00:00.000Z");
/** Task 23's estimate: 5000 signature + 100000 default prioritization lamports. */
const EXTERNAL_FEE_LAMPORTS = 105_000;
const SOL_USD = 400;
/** $100 input in base units. */
const INPUT_USDC_BASE = "100000000";
/** $1 design buffer in base units. */
const USDC_BUFFER_BASE = "1000000";
/** Required USDC = input + buffer = 101000000 base units (). */
const REQUIRED_USDC_BASE = "101000000";
/** Fee + margin with the ATA present: 105000 + 0 + 10000. */
const REQUIRED_SOL_WITH_ATA = "115000";
/** Fee + margin + measured ATA-creation rent: 105000 + 2039280 + 10000. */
const REQUIRED_SOL_WITH_RENT = "2154280";
/** Fee + margin + the pinned 2072800 rent assumption when a missing ATA reports unknown rent: 105000 + 2072800 + 10000. */
const REQUIRED_SOL_UNKNOWN_RENT = "2187800";

type SolanaStub = {
  client: SolanaClient;
  calls: Array<{ method: string; owner?: string }>;
};

/**
 * A stub client whose mint-extension and simulation methods throw: the
 * preflight must never touch them (reads balances and block height only).
 */
function makeSolana(
  opts: { usdc?: Partial<UsdcAtaBalance>; solLamports?: number; slot?: number } = {},
): SolanaStub {
  const calls: Array<{ method: string; owner?: string }> = [];
  const usdc: UsdcAtaBalance = {
    exists: true,
    uiAmount: 250,
    baseUnits: "250000000",
    rentLamportsNeeded: null,
    ...opts.usdc,
  };
  const client: SolanaClient = {
    getMintExtensions: async () => {
      throw new Error("preflight must not read mint extensions");
    },
    getUsdcAtaBalance: async (owner) => {
      calls.push({ method: "getUsdcAtaBalance", owner });
      return usdc;
    },
    getSolLamports: async (owner) => {
      calls.push({ method: "getSolLamports", owner });
      return opts.solLamports ?? 500_000_000;
    },
    getBlockHeight: async () => {
      calls.push({ method: "getBlockHeight" });
      return opts.slot ?? 300_123_456;
    },
    simulateUnsignedTx: async () => {
      throw new Error("preflight must not simulate transactions");
    },
  };
  return { client, calls };
}

function expectPass(result: PreflightResult): Extract<PreflightResult, { pass: true }> {
  if (!result.pass) {
    throw new Error(`expected pass, got blocked: ${JSON.stringify(result.blocked)}`);
  }
  return result;
}

function expectBlocked(result: PreflightResult): Extract<PreflightResult, { pass: false }> {
  if (result.pass) throw new Error("expected blocked, got pass");
  return result;
}

function preflight(solana: SolanaClient) {
  return runPreflight({
    taker: TAKER,
    amountUsd: 100,
    solana,
    externalFeeLamports: EXTERNAL_FEE_LAMPORTS,
    solUsd: SOL_USD,
    nowMs: NOW_MS,
  });
}

describe("runPreflight", () => {
  it("passes funded balances with a 30s freshness window", async () => {
    const { client } = makeSolana();
    const { record } = expectPass(await preflight(client));

    expect(record.checkedAt).toBe(new Date(NOW_MS).toISOString());
    expect(Date.parse(record.freshUntil) - Date.parse(record.checkedAt)).toBe(30_000);
    expect(record.requiredUsdcBase).toBe(REQUIRED_USDC_BASE);
    expect(record.actualUsdcBase).toBe("250000000");
    expect(record.requiredSolLamports).toBe(REQUIRED_SOL_WITH_ATA);
    expect(record.actualSolLamports).toBe("500000000");
    expect(record.ataExists).toBe(true);
    expect(record.slot).toBe(300_123_456);
    expect(record.sufficient).toBe(true);
    expect(record.shortfall).toBeUndefined();
    expect(record.assumptions.length).toBeGreaterThan(0);
    // The record the composer will embed validates against the contract.
    expect(() => PreflightRecordSchema.parse(record)).not.toThrow();
  });

  it("passes when balances exactly meet the requirements", async () => {
    const { client } = makeSolana({
      usdc: { exists: true, uiAmount: 101, baseUnits: REQUIRED_USDC_BASE },
      solLamports: Number(REQUIRED_SOL_WITH_ATA),
    });
    expectPass(await preflight(client));
  });

  it("blocks one base unit of USDC short with actual vs required and no Jupiter code", async () => {
    const oneShort = BigInt(INPUT_USDC_BASE) + BigInt(USDC_BUFFER_BASE) - BigInt(1);
    const { client } = makeSolana({
      usdc: { exists: true, uiAmount: 100.999999, baseUnits: oneShort.toString() },
    });
    const { record, blocked } = expectBlocked(await preflight(client));

    expect(blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(blocked.detail.actualUsdc).toBe(oneShort.toString());
    expect(blocked.detail.requiredUsdc).toBe(REQUIRED_USDC_BASE);
    expect(blocked.detail.actualSolLamports).toBe("500000000");
    expect(blocked.detail.requiredSolLamports).toBe(REQUIRED_SOL_WITH_ATA);
    expect("jupiterErrorCode" in blocked.detail).toBe(false);
    expect(blocked.explanation.length).toBeGreaterThan(0);
    expect(blocked.safeNextAction).toBe(COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction);
    expect(record.sufficient).toBe(false);
    expect(record.shortfall).toEqual({ usdcBase: "1", solLamports: "0" });
    expect(() => PreflightRecordSchema.parse(record)).not.toThrow();
  });

  it("blocks when SOL does not cover fee, rent, and margin", async () => {
    const { client } = makeSolana({ solLamports: 100_000 });
    const { record, blocked } = expectBlocked(await preflight(client));

    expect(blocked.reason).toBe("FUNDED_TAKER_INSUFFICIENT");
    expect(blocked.detail.actualSolLamports).toBe("100000");
    expect(blocked.detail.requiredSolLamports).toBe(REQUIRED_SOL_WITH_ATA);
    expect("jupiterErrorCode" in blocked.detail).toBe(false);
    expect(record.shortfall).toEqual({ usdcBase: "0", solLamports: "15000" });
  });

  it("folds ATA-creation rent into required SOL when the ATA is missing", async () => {
    const { client } = makeSolana({
      usdc: { exists: false, uiAmount: 0, baseUnits: "0", rentLamportsNeeded: 2_039_280 },
      solLamports: 3_000_000,
    });
    const { record, blocked } = expectBlocked(await preflight(client));

    expect(record.ataExists).toBe(false);
    expect(blocked.detail.requiredSolLamports).toBe(REQUIRED_SOL_WITH_RENT);
    // USDC is the short dimension here; the SOL requirement itself was met.
    expect(blocked.detail.actualSolLamports).toBe("3000000");
    expect(record.shortfall).toEqual({ usdcBase: REQUIRED_USDC_BASE, solLamports: "0" });
    // The rent figure is a labelled design assumption on the record.
    expect(record.assumptions.some((a) => a.includes("2039280"))).toBe(true);
  });

  it("uses the pinned 2072800 rent assumption when a missing ATA reports unknown rent", async () => {
    // Out-of-contract client report (rent unknown): the brief's 2072800
    // labelled assumption must pin the requirement, and the record must say so.
    const { client } = makeSolana({
      usdc: { exists: false, uiAmount: 0, baseUnits: "0", rentLamportsNeeded: null },
      solLamports: 3_000_000,
    });
    const { record, blocked } = expectBlocked(await preflight(client));

    expect(record.ataExists).toBe(false);
    expect(blocked.detail.requiredSolLamports).toBe(REQUIRED_SOL_UNKNOWN_RENT);
    // SOL stayed sufficient, so the shortfall is USDC-only — the requirement
    // itself was met using the assumption constant.
    expect(blocked.detail.actualSolLamports).toBe("3000000");
    expect(record.shortfall).toEqual({ usdcBase: REQUIRED_USDC_BASE, solLamports: "0" });
    // The assumption string records the pinned constant.
    expect(record.assumptions.some((a) => a.includes("2072800"))).toBe(true);
  });

  it("blocks with both shortfalls when neither balance covers its requirement", async () => {
    const { client } = makeSolana({
      usdc: { exists: false, uiAmount: 0, baseUnits: "0", rentLamportsNeeded: 2_039_280 },
      solLamports: 2_000_000,
    });
    const { record, blocked } = expectBlocked(await preflight(client));

    expect(blocked.detail.requiredSolLamports).toBe(REQUIRED_SOL_WITH_RENT);
    expect(record.shortfall).toEqual({
      usdcBase: REQUIRED_USDC_BASE,
      solLamports: "154280",
    });
  });

  it("redacts the taker on the record while the client reads the raw address", async () => {
    const { client, calls } = makeSolana();
    const { record } = expectPass(await preflight(client));

    expect(record.taker).toBe(redactAddress(TAKER));
    expect(record.taker).not.toBe(TAKER);
    // The raw public address is display data for the /preview screen (SPEC-BE §10).
    expect(record.displayTaker).toBe(TAKER);
    // The RPC reads used the real address, never the hash.
    expect(calls.filter((c) => c.owner !== undefined).every((c) => c.owner === TAKER)).toBe(true);
  });
});

describe("assertPreflightFresh", () => {
  it("accepts a record at exactly its 30s boundary and rejects one second later", async () => {
    const { client } = makeSolana();
    const { record } = expectPass(await preflight(client));
    const freshUntil = Date.parse(record.freshUntil);

    expect(assertPreflightFresh(record, freshUntil)).toBe(true);
    expect(assertPreflightFresh(record, freshUntil - 1)).toBe(true);
    expect(assertPreflightFresh(record, freshUntil + 1)).toBe(false);
  });

  it("fails closed on a malformed freshness timestamp", async () => {
    const { client } = makeSolana();
    const { record } = expectPass(await preflight(client));
    const corrupt = { ...record, freshUntil: "not-a-timestamp" } as typeof record;
    expect(assertPreflightFresh(corrupt, NOW_MS)).toBe(false);
  });
});
