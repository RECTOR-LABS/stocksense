import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import { FROZEN_FIXTURE_NOW_MS, USDC_MINT, offlineCgFetch } from "./gate-a-route-coverage";
import {
  OFFLINE_TAKER_PUBLIC_ADDRESS,
  assertModeManual,
  assertNoReceiverOrPayer,
  buildNoSigningNeedles,
  classifyOrderFailure,
  createGateSolanaRpc,
  decodeAndSimulate,
  fetchTakerOrder,
  offlineGateBFetch,
  runGateB,
  runNoSigningGuard,
} from "./gate-b-funded-smoke";
import { GateSolanaRpcError } from "./gate-b-funded-smoke";

const FIXTURE_DIR = join("fixtures", "providers", "jupiter");
const SOLANA_FIXTURE_DIR = join("fixtures", "solana");
const NVDA_X_FIXTURE_MINT = "FxtureNVDaXMintFxtureNVDaXMint11111";

function readFixture<T>(dir: string, name: string): T {
  return JSON.parse(readFileSync(join(dir, name), "utf8")) as T;
}

interface SimulateValueFixture {
  err: unknown;
  logs: string[];
  unitsConsumed?: number;
}

/** Stub RPC answering simulateTransaction only; records the exact options. */
function stubRpc(value: SimulateValueFixture) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  return {
    calls,
    async simulateTransaction(base64Tx: string, opts: Record<string, unknown>) {
      calls.push([base64Tx, opts]);
      return value;
    },
  };
}

interface TokenAccountFixture {
  pubkey?: string;
  account?: {
    data?: {
      parsed?: {
        info?: { tokenAmount?: { amount?: string; decimals?: number; uiAmount?: number | null } };
      };
    };
  };
}

interface StubReply {
  status: number;
  body: unknown;
}

function httpReply(reply: StubReply): Response {
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    text: async () => JSON.stringify(reply.body),
    json: async () => reply.body,
  } as unknown as Response;
}

/** Stub fetch serving the committed gate B fixtures plus gate A's CG routes. */
function stubGateBFetch(
  orderFixture: string = "order-with-taker.json",
  mutateOrder?: (order: Record<string, unknown>) => void,
): Mock {
  const cg = offlineCgFetch();
  const fn = vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    if (path === "/swap/v2/order") {
      const order = readFixture<Record<string, unknown>>(FIXTURE_DIR, orderFixture);
      mutateOrder?.(order);
      return httpReply({ status: 200, body: order });
    }
    return cg(input);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Stub fetch routed by URL test, capturing every call (request-shape tests). */
function stubCapturingFetch(route: (url: URL) => StubReply | undefined): Mock {
  const fn = vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const reply = route(new URL(url));
    if (reply === undefined) return httpReply({ status: 404, body: { error: "unrouted" } });
    return httpReply(reply);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Widens the stub's declared input back to the wire shape (URL, init). */
function firstFetchCall(fn: Mock): [string, RequestInit] {
  return fn.mock.calls[0] as unknown as [string, RequestInit];
}

/** True when any captured fetch call went to Jupiter. */
function anyJupiterCall(fn: Mock): boolean {
  return fn.mock.calls.some((call) => String(call[0]).includes("jup.ag"));
}

/**
 * Offline RPC over the committed sanitized Solana fixtures, with per-test
 * overrides for shortfalls and missing token accounts.
 */
function offlineRpc(
  overrides: {
    solBalance?: number;
    usdcAccounts?: TokenAccountFixture[];
    outputAccounts?: TokenAccountFixture[];
  } = {},
) {
  const fixture = readFixture<{
    getBalance: { context: { slot: number }; value: number };
    usdcTokenAccounts: { value: TokenAccountFixture[] };
    outputTokenAccounts: { value: TokenAccountFixture[] };
  }>(SOLANA_FIXTURE_DIR, "preflight-balances.json");
  const usdc = overrides.usdcAccounts ?? fixture.usdcTokenAccounts.value;
  const output = overrides.outputAccounts ?? fixture.outputTokenAccounts.value;
  const simulate = readFixture<{ result: { value: SimulateValueFixture } }>(
    SOLANA_FIXTURE_DIR,
    "simulate-ok.json",
  ).result.value;
  return {
    async getBalance() {
      return {
        slot: fixture.getBalance.context.slot,
        lamports: overrides.solBalance ?? fixture.getBalance.value,
      };
    },
    async getTokenAccountsByOwner(_owner: string, mint: string) {
      return mint === USDC_MINT ? usdc : output;
    },
    async simulateTransaction() {
      return simulate;
    },
  };
}

const FAST = { backoff: { baseMs: 1 } };
const FROZEN_CLOCK = { nowMs: FROZEN_FIXTURE_NOW_MS };

/** Gate A's sanitized hook program stands in for the mint's onchain hook. */
const HOOK_PROGRAM = "FxtureHookProgramFxtureHookProgram11111";
const TOKEN_2022 = TOKEN_2022_PROGRAM_ID.toBase58();

function hookFailureValue(): SimulateValueFixture {
  return {
    err: { InstructionError: [4, { Custom: 6000 }] },
    logs: [
      "Program ComputeBudget111111111111111111111111111111 invoke [1]",
      "Program ComputeBudget111111111111111111111111111111 success",
      `Program ${TOKEN_2022} invoke [1]`,
      "Program log: Instruction: TransferChecked",
      `Program ${HOOK_PROGRAM} invoke [2]`,
      "Program log: hook declined the transfer",
      `Program ${HOOK_PROGRAM} failed: custom program error: 0x1770`,
      `Program ${TOKEN_2022} failed: custom program error: 0x1770`,
    ],
    unitsConsumed: 90000,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("assertModeManual", () => {
  it("accepts mode manual", () => {
    expect(() => assertModeManual({ mode: "manual" })).not.toThrow();
  });

  it("throws on mode ultra", () => {
    expect(() => assertModeManual({ mode: "ultra" })).toThrow(/manual/);
    expect(() => assertModeManual({ mode: "ultra" })).toThrow(/ultra/);
  });

  it("throws when the response omits a mode", () => {
    expect(() => assertModeManual({})).toThrow(/manual/);
  });
});

describe("assertNoReceiverOrPayer", () => {
  it("accepts params without either key", () => {
    const params = new URLSearchParams({ inputMint: "a", taker: "b" });
    expect(() => assertNoReceiverOrPayer(params)).not.toThrow();
    expect(() => assertNoReceiverOrPayer({ inputMint: "a" })).not.toThrow();
  });

  it("throws when receiver is present", () => {
    expect(() => assertNoReceiverOrPayer(new URLSearchParams({ receiver: "x" }))).toThrow(
      /receiver/,
    );
    expect(() => assertNoReceiverOrPayer({ receiver: "x" })).toThrow(/receiver/);
  });

  it("throws when payer is present", () => {
    expect(() => assertNoReceiverOrPayer(new URLSearchParams({ payer: "y" }))).toThrow(/payer/);
    expect(() => assertNoReceiverOrPayer({ payer: "y" })).toThrow(/payer/);
  });
});

describe("decodeAndSimulate decode step", () => {
  it("parses the fixture v0 transaction into named instructions with raw amounts", async () => {
    const rpc = stubRpc(
      readFixture<{ result: { value: SimulateValueFixture } }>(
        SOLANA_FIXTURE_DIR,
        "simulate-ok.json",
      ).result.value,
    );
    const order = readFixture<{ taker: string; transaction: string }>(
      FIXTURE_DIR,
      "order-with-taker.json",
    );
    const outcome = await decodeAndSimulate(order.transaction, rpc);
    if (!outcome.ok) throw new Error(`expected ok, got ${JSON.stringify(outcome.failure)}`);
    const { decoded } = outcome;
    expect(decoded.version).toBe(0);
    expect(decoded.payer).toBe(order.taker);
    expect(decoded.addressTableLookups).toBe(0);
    const names = decoded.instructions.map((ix) => ix.program);
    expect(names).toEqual([
      "compute_budget",
      "compute_budget",
      "spl_token",
      "unknown",
      "token_2022",
    ]);
    const amounts = decoded.instructions
      .filter((ix) => ix.rawAmount !== undefined)
      .map((ix) => ix.rawAmount);
    // Raw base units only — no scaling, no UI-amount interpretation.
    expect(amounts).toEqual(["100000000", "97854123"]);
    const splTransfer = decoded.instructions.find((ix) => ix.program === "spl_token");
    expect(splTransfer?.mint).toBeDefined();
    expect(splTransfer?.decimals).toBe(6);
  });
});

describe("decodeAndSimulate simulation", () => {
  it("returns ok with logs and passes the exact simulation options", async () => {
    const value = readFixture<{ result: { value: SimulateValueFixture } }>(
      SOLANA_FIXTURE_DIR,
      "simulate-ok.json",
    ).result.value;
    const rpc = stubRpc(value);
    const order = readFixture<{ transaction: string }>(FIXTURE_DIR, "order-with-taker.json");
    const outcome = await decodeAndSimulate(order.transaction, rpc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("unreachable");
    expect(outcome.logs).toEqual(value.logs);
    expect(outcome.unitsConsumed).toBe(value.unitsConsumed);
    const [base64Tx, opts] = rpc.calls[0];
    expect(base64Tx).toBe(order.transaction);
    expect(opts).toEqual({ sigVerify: false, replaceRecentBlockhash: true });
  });

  it("maps a fixture program error containing the transfer hook to TRANSFER_HOOK_FAILED", async () => {
    const rpc = stubRpc(hookFailureValue());
    const order = readFixture<{ transaction: string }>(FIXTURE_DIR, "order-with-taker.json");
    const outcome = await decodeAndSimulate(order.transaction, rpc);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error("unreachable");
    expect(outcome.failure.reason).toBe("TRANSFER_HOOK_FAILED");
    expect(outcome.failure.err).toEqual({ InstructionError: [4, { Custom: 6000 }] });
    expect(outcome.logs).toContain(`Program ${HOOK_PROGRAM} invoke [2]`);
  });

  it("maps a failure without a hook frame to SIMULATION_FAILED", async () => {
    const rpc = stubRpc({
      err: { InstructionError: [1, { Custom: 1 }] },
      logs: [
        "Program ComputeBudget111111111111111111111111111111 invoke [1]",
        "Program ComputeBudget111111111111111111111111111111 failed: custom program error: 0x1",
      ],
    });
    const order = readFixture<{ transaction: string }>(FIXTURE_DIR, "order-with-taker.json");
    const outcome = await decodeAndSimulate(order.transaction, rpc);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error("unreachable");
    expect(outcome.failure.reason).toBe("SIMULATION_FAILED");
  });
});

describe("classifyOrderFailure", () => {
  it("treats an empty transaction with errorCode 1 as a failure preserving the code", () => {
    const order = readFixture<{ errorCode?: number; error?: string; transaction: string }>(
      FIXTURE_DIR,
      "order-error-codes.json",
    );
    const failure = classifyOrderFailure(order);
    expect(failure).not.toBeNull();
    expect(failure?.errorCode).toBe(1);
    expect(failure?.error).toBe(order.error);
  });

  it("preserves errorCode 2 from a mutated fixture copy", () => {
    const order = readFixture<{ errorCode?: number; transaction: string }>(
      FIXTURE_DIR,
      "order-error-codes.json",
    );
    const failure = classifyOrderFailure({ ...order, errorCode: 2 });
    expect(failure?.errorCode).toBe(2);
  });

  it("returns null for the executable taker order", () => {
    const order = readFixture<{ errorCode?: number; transaction: string }>(
      FIXTURE_DIR,
      "order-with-taker.json",
    );
    expect(classifyOrderFailure(order)).toBeNull();
  });
});

describe("fetchTakerOrder live request shape", () => {
  it("sends the seven-param ADR-007 query with the taker and no override keys", async () => {
    const fn = stubCapturingFetch((url) =>
      url.pathname === "/swap/v2/order"
        ? {
            status: 200,
            body: readFixture<Record<string, unknown>>(FIXTURE_DIR, "order-with-taker.json"),
          }
        : undefined,
    );
    const outcome = await fetchTakerOrder(OFFLINE_TAKER_PUBLIC_ADDRESS, NVDA_X_FIXTURE_MINT, FAST);
    expect(outcome.ok).toBe(true);
    const [urlArg, init] = firstFetchCall(fn);
    const url = String(urlArg);
    expect(url.startsWith("https://api.jup.ag/swap/v2/order?")).toBe(true);
    const requested = new URL(url);
    expect(requested.pathname).toBe("/swap/v2/order");
    const params = requested.searchParams;
    expect(params.get("inputMint")).toBe(USDC_MINT);
    expect(params.get("outputMint")).toBe(NVDA_X_FIXTURE_MINT);
    expect(params.get("amount")).toBe("100000000");
    expect(params.get("slippageBps")).toBe("50");
    expect(params.get("excludeRouters")).toBe("jupiterz");
    expect(params.get("taker")).toBe(OFFLINE_TAKER_PUBLIC_ADDRESS);
    expect([...params.keys()].sort()).toEqual(
      ["amount", "excludeRouters", "inputMint", "outputMint", "slippageBps", "taker"].sort(),
    );
    expect(["receiver", "payer"].filter((key) => params.has(key))).toEqual([]);
    expect(init.headers).toEqual({ accept: "application/json" });
    expect(outcome.responseCarries).toEqual([]);
  });

  it("returns a structured failure preserving the errorCode on a 400 rejection", async () => {
    stubCapturingFetch(() => ({
      status: 400,
      body: { error: "order rejected", errorCode: 2, requestId: "req-400" },
    }));
    const outcome = await fetchTakerOrder(OFFLINE_TAKER_PUBLIC_ADDRESS, NVDA_X_FIXTURE_MINT, FAST);
    expect(outcome.ok).toBe(false);
    expect(outcome.failure?.errorCode).toBe(2);
    expect(outcome.failure?.error).toBe("order rejected");
    expect(outcome.failure?.requestId).toBe("req-400");
  });

  it("reports receiver echoes from the raw response", async () => {
    stubCapturingFetch((url) =>
      url.pathname === "/swap/v2/order"
        ? {
            status: 200,
            body: {
              ...readFixture<Record<string, unknown>>(FIXTURE_DIR, "order-with-taker.json"),
              receiver: "FxtureReceiverFxtureReceiverFxtureReceiver111",
            },
          }
        : undefined,
    );
    const outcome = await fetchTakerOrder(OFFLINE_TAKER_PUBLIC_ADDRESS, NVDA_X_FIXTURE_MINT, FAST);
    expect(outcome.ok).toBe(true);
    expect(outcome.responseCarries).toEqual(["receiver"]);
  });
});

describe("createGateSolanaRpc envelopes", () => {
  it("sends the getBalance JSON-RPC envelope", async () => {
    const fn = stubCapturingFetch(() => ({
      status: 200,
      body: { jsonrpc: "2.0", id: 1, result: { context: { slot: 42 }, value: 1234 } },
    }));
    const rpc = createGateSolanaRpc("https://rpc.invalid", FAST);
    const balance = await rpc.getBalance(OFFLINE_TAKER_PUBLIC_ADDRESS);
    expect(balance).toEqual({ slot: 42, lamports: 1234 });
    const [url, init] = firstFetchCall(fn);
    expect(url).toBe("https://rpc.invalid");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "getBalance",
      params: [OFFLINE_TAKER_PUBLIC_ADDRESS],
    });
  });

  it("sends the mint-filtered getTokenAccountsByOwner envelope", async () => {
    const fn = stubCapturingFetch(() => ({
      status: 200,
      body: { jsonrpc: "2.0", id: 1, result: { value: [] } },
    }));
    const rpc = createGateSolanaRpc("https://rpc.invalid", FAST);
    const accounts = await rpc.getTokenAccountsByOwner(
      OFFLINE_TAKER_PUBLIC_ADDRESS,
      NVDA_X_FIXTURE_MINT,
    );
    expect(accounts).toEqual([]);
    const [, init] = firstFetchCall(fn);
    expect(JSON.parse(String(init.body))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "getTokenAccountsByOwner",
      params: [
        OFFLINE_TAKER_PUBLIC_ADDRESS,
        { mint: NVDA_X_FIXTURE_MINT },
        { encoding: "jsonParsed" },
      ],
    });
  });

  it("sends the unsigned simulateTransaction envelope with the exact options", async () => {
    const fn = stubCapturingFetch(() => ({
      status: 200,
      body: { jsonrpc: "2.0", id: 1, result: { value: { err: null, logs: ["ok"] } } },
    }));
    const rpc = createGateSolanaRpc("https://rpc.invalid", FAST);
    const tx = readFixture<{ transaction: string }>(
      FIXTURE_DIR,
      "order-with-taker.json",
    ).transaction;
    const value = await rpc.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    expect(value).toEqual({ err: null, logs: ["ok"], unitsConsumed: undefined });
    const [, init] = firstFetchCall(fn);
    expect(JSON.parse(String(init.body))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "simulateTransaction",
      params: [tx, { sigVerify: false, replaceRecentBlockhash: true, encoding: "base64" }],
    });
  });

  it("wraps HTTP failures as GateSolanaRpcError carrying status and body summary", async () => {
    stubCapturingFetch(() => ({ status: 503, body: { error: "node is behind" } }));
    const rpc = createGateSolanaRpc("https://rpc.invalid", FAST);
    const err = await rpc.getBalance(OFFLINE_TAKER_PUBLIC_ADDRESS).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GateSolanaRpcError);
    const rpcError = err as GateSolanaRpcError;
    expect(rpcError.method).toBe("getBalance");
    expect(rpcError.code).toBe(503);
    expect(rpcError.message).toContain("getBalance rpc error: HTTP 503 after bounded backoff");
    expect(rpcError.message).toContain("node is behind");
  });
});

describe("buildNoSigningNeedles / runNoSigningGuard", () => {
  // The needles are built from fragments at runtime so this file (and every
  // file under scripts/ and src/) never carries the joined forms.
  it("builds both needles from fragments at runtime", () => {
    const needles = buildNoSigningNeedles();
    expect(needles).toHaveLength(2);
    expect(needles[0]).not.toBe(needles[1]);
    expect(needles[0].startsWith("/")).toBe(true);
    expect(needles[0].length).toBe(8);
    expect(needles[1].length).toBe(15);
    expect(needles[1].endsWith("action")).toBe(true);
    expect(needles[1].startsWith(["send"].join(""))).toBe(true);
  });

  it("spawns grep with the alternation pattern over scripts/ and src/", async () => {
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const result = await runNoSigningGuard({
      runner: async (cmd, args) => {
        calls.push({ cmd, args });
        return { code: 1, stdout: "", stderr: "" };
      },
    });
    expect(result.clean).toBe(true);
    expect(calls).toHaveLength(1);
    const { cmd, args } = calls[0];
    expect(cmd).toBe("grep");
    const [flags, endOfOptions, pattern, ...paths] = args;
    expect(flags).toBe("-RE");
    expect(endOfOptions).toBe("--");
    const needles = buildNoSigningNeedles();
    expect(pattern).toBe(`${needles[0]}|${needles[1]}`);
    expect(paths).toEqual(["scripts/", "src/"]);
  });

  it("reports a violation with matched file paths on exit 0", async () => {
    const result = await runNoSigningGuard({
      runner: async () => ({
        code: 0,
        stdout: "src/x.ts:1:1:needle\nsrc/x.ts:9:9:needle\n",
        stderr: "",
      }),
    });
    expect(result.clean).toBe(false);
    expect(result.matches).toEqual(["src/x.ts"]);
  });

  it("is clean against the real tree (the committed CI guard)", async () => {
    const result = await runNoSigningGuard({ cwd: process.cwd() });
    expect(result.clean).toBe(true);
    expect(result.matches).toEqual([]);
  });
});

describe("runGateB (offline fixtures)", () => {
  it("passes end to end and records every check in the evidence file", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-offline-"));
    try {
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(true);
      expect(result.resolution).toBeUndefined();
      expect(result.summary).toBe(
        "gate B: PASS preflight / order (mode=manual) / transferHook simulation / dflow-okx / route coverage",
      );
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      expect(evidence.gate).toBe("B");
      expect(evidence.mode).toBe("offline-fixtures");
      expect(evidence.takerPublicAddress).toBe(OFFLINE_TAKER_PUBLIC_ADDRESS);
      const preflight = evidence.preflight as Record<string, unknown>;
      expect(preflight.sufficient).toBe(true);
      expect(preflight.outputMint).toBe(NVDA_X_FIXTURE_MINT);
      expect(preflight.actualUsdcBase).toBe("250000000");
      expect(preflight.requiredUsdcBase).toBe("101000000");
      expect(preflight.actualSolLamports).toBe("1500000000");
      // The fixture taker holds no output ATA: rent folds into the requirement
      // on this passing run (5000 + 100000 + 2072800 + 10000).
      expect(preflight.usdcAtaExists).toBe(true);
      expect(preflight.outputAtaExists).toBe(false);
      expect(preflight.ataRentLamports).toBe("2072800");
      expect(preflight.requiredSolLamports).toBe("2187800");
      expect(typeof preflight.slot).toBe("number");
      expect(preflight.freshUntilUtc).toBeDefined();
      const order = evidence.order as Record<string, unknown>;
      expect(order.mode).toBe("manual");
      expect(order.router).toBe("metis");
      expect(order.requestId).toBe("fixture-request-id-order-with-taker");
      const route = evidence.route as {
        hops: Array<{ ok: boolean }>;
        trades: Record<string, unknown>;
      };
      expect(route.hops).toHaveLength(1);
      expect(route.hops[0].ok).toBe(true);
      expect(Object.keys(route.trades)).toHaveLength(1);
      const simulation = evidence.simulation as Record<string, unknown>;
      expect(simulation.ok).toBe(true);
      expect(Array.isArray(simulation.logs)).toBe(true);
      expect(Array.isArray(simulation.instructions)).toBe(true);
      expect((evidence.dflowOkx as Record<string, unknown>).ok).toBe(true);
      const guard = evidence.noSigningGuard as Record<string, unknown>;
      expect(guard.clean).toBe(true);
      expect(fetchFn).toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requires no ATA rent when the output token account exists", async () => {
    stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-ata-"));
    try {
      const rpc = offlineRpc({
        outputAccounts: [
          {
            pubkey: "FxtureNvdaXAtaFxtureNvdaXAtaFxtureNvda111",
            account: {
              data: {
                parsed: { info: { tokenAmount: { amount: "0", decimals: 6, uiAmount: 0 } } },
              },
            },
          },
        ],
      });
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc,
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(true);
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      const preflight = evidence.preflight as Record<string, unknown>;
      expect(preflight.outputAtaExists).toBe(true);
      expect(preflight.ataRentLamports).toBe("0");
      // 5000 signature + 100000 prioritization estimate + 10000 margin.
      expect(preflight.requiredSolLamports).toBe("115000");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts on an unexecutable order, preserving the code, never producing a preview", async () => {
    const fetchFn = stubGateBFetch("order-error-codes.json");
    const root = await mkdtemp(join(tmpdir(), "gate-b-error-"));
    try {
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc: offlineRpc(),
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("FUNDED_TAKER_INSUFFICIENT");
      expect(result.resolution).toContain("errorCode=1");
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      expect((evidence.orderFailure as Record<string, unknown>).errorCode).toBe(1);
      expect(evidence.order).toBeUndefined();
      expect(evidence.simulation).toBeUndefined();
      expect(fetchFn).toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("gives a non-insufficiency errorCode its own resolution", async () => {
    stubGateBFetch("order-error-codes.json", (order) => {
      order.errorCode = 7;
    });
    const root = await mkdtemp(join(tmpdir(), "gate-b-code7-"));
    try {
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc: offlineRpc(),
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("errorCode=7");
      expect(result.resolution).not.toContain("FUNDED_TAKER_INSUFFICIENT");
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      expect((evidence.orderFailure as Record<string, unknown>).errorCode).toBe(7);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("records a structured orderFailure for a 4xx Jupiter rejection", async () => {
    const fn = stubGateBFetch();
    fn.mockImplementation(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).pathname === "/swap/v2/order") {
        return httpReply({
          status: 400,
          body: { error: "taker order rejected", errorCode: 2, requestId: "req-400" },
        });
      }
      return offlineCgFetch()(input);
    });
    const root = await mkdtemp(join(tmpdir(), "gate-b-400-"));
    try {
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc: offlineRpc(),
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("FUNDED_TAKER_INSUFFICIENT");
      expect(result.resolution).toContain("errorCode=2");
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      const failure = evidence.orderFailure as Record<string, unknown>;
      expect(failure.errorCode).toBe(2);
      expect(failure.requestId).toBe("req-400");
      expect(evidence.simulation).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts on a USDC balance one base unit short, before any Jupiter call", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-usdc-"));
    try {
      const rpc = offlineRpc({
        usdcAccounts: [
          {
            pubkey: "FxtureUsdcAtaFxtureUsdcAtaFxtureUsdcAta111",
            account: {
              data: {
                parsed: {
                  info: { tokenAmount: { amount: "100999999", decimals: 6, uiAmount: 100.999999 } },
                },
              },
            },
          },
        ],
      });
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc,
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("FUNDED_TAKER_INSUFFICIENT");
      // Identity resolution reads CoinGecko, but no Jupiter order is built.
      expect(anyJupiterCall(fetchFn)).toBe(false);
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      const preflight = evidence.preflight as Record<string, unknown>;
      expect(preflight.sufficient).toBe(false);
      expect(preflight.actualUsdcBase).toBe("100999999");
      expect(preflight.requiredUsdcBase).toBe("101000000");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts when the SOL balance cannot cover fees, rent, and margin", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-sol-"));
    try {
      const rpc = offlineRpc({ solBalance: 100000 });
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc,
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("FUNDED_TAKER_INSUFFICIENT");
      expect(anyJupiterCall(fetchFn)).toBe(false);
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      const preflight = evidence.preflight as Record<string, unknown>;
      expect(preflight.sufficient).toBe(false);
      expect(preflight.actualSolLamports).toBe("100000");
      expect(preflight.requiredSolLamports).toBe("2187800");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts when the USDC token account is missing entirely", async () => {
    stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-usdc-ata-"));
    try {
      const rpc = offlineRpc({ usdcAccounts: [] });
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc,
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      const preflight = evidence.preflight as Record<string, unknown>;
      expect(preflight.usdcAtaExists).toBe(false);
      expect(preflight.outputAtaExists).toBe(false);
      expect(preflight.actualUsdcBase).toBe("0");
      expect(preflight.ataRentLamports).toBe("2072800");
      expect(preflight.requiredSolLamports).toBe("2187800");
      expect(result.resolution).toContain("FUNDED_TAKER_INSUFFICIENT");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails the dflow-okx check when the raw response carries an override key", async () => {
    stubGateBFetch("order-with-taker.json", (order) => {
      order.payer = "FxturePayerFxturePayerFxturePayerFxture111";
    });
    const root = await mkdtemp(join(tmpdir(), "gate-b-dflow-"));
    try {
      const result = await runGateB({
        offlineFixtures: true,
        evidenceRoot: root,
        rpc: offlineRpc(),
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("dflow/okx behavior check failed");
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      const dflowOkx = evidence.dflowOkx as Record<string, unknown>;
      expect(dflowOkx.ok).toBe(false);
      expect(dflowOkx.note).toContain("payer");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails fast on live runs missing the smoke-test address, before any network call", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-env-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: { rpcUrl: "https://rpc.invalid", cluster: "mainnet-beta" },
        apiKey: undefined,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("SMOKE_TEST_TAKER_PUBLIC_ADDRESS");
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a non-mainnet cluster (devnet is out of scope)", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-cluster-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: {
          taker: OFFLINE_TAKER_PUBLIC_ADDRESS,
          rpcUrl: "https://rpc.invalid",
          cluster: "devnet",
        },
        apiKey: undefined,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("mainnet-beta");
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("defaults an unset SOLANA_CLUSTER to mainnet-beta", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-cluster-default-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: { taker: OFFLINE_TAKER_PUBLIC_ADDRESS, rpcUrl: "https://rpc.invalid" },
        apiKey: undefined,
        ...FAST,
      });
      // The unset cluster passed the gate; the run stops at the missing key.
      expect(result.resolution).toContain("COINGECKO_API_KEY");
      expect(result.resolution).not.toContain("SOLANA_CLUSTER");
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects an invalid taker address without echoing it", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-pubkey-"));
    try {
      const bad = "not-a-valid-pubkey-value-0000";
      const result = await runGateB({
        evidenceRoot: root,
        env: { taker: bad, rpcUrl: "https://rpc.invalid", cluster: "mainnet-beta" },
        apiKey: "test-key",
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution?.includes(bad)).toBe(false);
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requires the RPC endpoint on live runs", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-rpc-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: { taker: OFFLINE_TAKER_PUBLIC_ADDRESS, cluster: "mainnet-beta" },
        apiKey: "test-key",
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("SOLANA_RPC_URL");
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requires COINGECKO_API_KEY on live runs before any network call", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-key-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: {
          taker: OFFLINE_TAKER_PUBLIC_ADDRESS,
          rpcUrl: "https://rpc.invalid",
          cluster: "mainnet-beta",
        },
        apiKey: undefined,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("COINGECKO_API_KEY");
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("sends the Analyst key header on every CoinGecko request of a live run", async () => {
    const fetchFn = stubGateBFetch();
    const root = await mkdtemp(join(tmpdir(), "gate-b-live-key-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: {
          taker: OFFLINE_TAKER_PUBLIC_ADDRESS,
          rpcUrl: "https://rpc.invalid",
          cluster: "mainnet-beta",
        },
        apiKey: "test-key",
        rpc: offlineRpc(),
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(true);
      const evidence = JSON.parse(await readFile(result.evidencePath as string, "utf8")) as Record<
        string,
        unknown
      >;
      expect(evidence.mode).toBe("live");
      const cgCalls = fetchFn.mock.calls.filter((call) =>
        String(call[0]).includes("pro-api.coingecko.com"),
      );
      expect(cgCalls.length).toBeGreaterThan(0);
      for (const call of cgCalls) {
        const [, init] = call as unknown as [string, RequestInit];
        expect(init.headers).toMatchObject({ "x-cg-pro-api-key": "test-key" });
      }
      const jupiterCalls = fetchFn.mock.calls.filter((call) => String(call[0]).includes("jup.ag"));
      expect(jupiterCalls).toHaveLength(1);
      const [, jupiterInit] = jupiterCalls[0] as unknown as [string, RequestInit];
      expect(jupiterInit.headers).toEqual({ accept: "application/json" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("classifies CoinGecko 5xx transport failures as CG_PROVIDER_UNAVAILABLE", async () => {
    const fn = stubGateBFetch();
    fn.mockImplementation(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).pathname.endsWith("/rwas/list")) {
        return httpReply({ status: 503, body: { error: "service unavailable" } });
      }
      return offlineCgFetch()(input);
    });
    const root = await mkdtemp(join(tmpdir(), "gate-b-cg-503-"));
    try {
      const result = await runGateB({
        evidenceRoot: root,
        env: {
          taker: OFFLINE_TAKER_PUBLIC_ADDRESS,
          rpcUrl: "https://rpc.invalid",
          cluster: "mainnet-beta",
        },
        apiKey: "test-key",
        rpc: offlineRpc(),
        ...FAST,
        ...FROZEN_CLOCK,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("CG_PROVIDER_UNAVAILABLE");
      expect(result.resolution).toContain("coingecko transport failure");
      expect(result.resolution).toContain("503");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to write offline evidence inside the live evidence tree", async () => {
    await expect(
      runGateB({ offlineFixtures: true, evidenceRoot: join("evidence", "offline") }),
    ).rejects.toThrow(/must not write into the live evidence tree/);
  });
});

describe("offline fetch and taker fixtures", () => {
  it("serves the committed taker order and falls through to the CoinGecko routes", async () => {
    const fetchImpl = offlineGateBFetch();
    const orderReply = await fetchImpl("https://api.jup.ag/swap/v2/order?inputMint=a");
    expect(orderReply.status).toBe(200);
    const order = (await orderReply.json()) as { mode: string; taker: string };
    expect(order.mode).toBe("manual");
    expect(order.taker).toBe(OFFLINE_TAKER_PUBLIC_ADDRESS);
    const cgReply = await fetchImpl(
      "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/FxtureAmmKeyFxtureAmmKeyFxtureAmmKey11111?include=base_token",
    );
    expect(cgReply.status).toBe(200);
  });
});
