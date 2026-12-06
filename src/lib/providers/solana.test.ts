import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  ComputeBudgetProgram,
  PublicKey,
  SolanaJSONRPCError,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderUnavailableError } from "./http";
import { USDC_MINT, createSolanaClient } from "./solana";

const NVDAX_MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const CLASSIC_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const FIXTURE_TAKER = "HWgropqe86PEQPLJF9pw5S71Atb91SCSFbmcEnv3KfYA";
const FIXTURE_USDC_ATA = "4PNH2cZywynmqqFwuAc499Gpra9smu5A5WpEFvbrubUg";
const RPC_URL = "https://rpc.fixture.test";

interface MintExtensionEntry {
  extension: string;
  state: Record<string, unknown>;
}

interface NvdaxMintFixture {
  account: {
    owner: string;
    lamports: number;
    space: number;
    data: {
      parsed: {
        info: {
          decimals: number;
          mintAuthority: string;
          freezeAuthority: string;
          extensions: MintExtensionEntry[];
        };
      };
    };
  };
}

interface PreflightFixture {
  usdcTokenAccounts: {
    value: Array<{
      account: {
        data: {
          parsed: {
            info: {
              owner: string;
              tokenAmount: { amount: string; decimals: number; uiAmount: number };
            };
          };
        };
      };
    }>;
  };
}

interface SimulateOkFixture {
  result: { value: { err: unknown; logs: string[] } };
}

const NVDAX_MINT_FIXTURE = JSON.parse(
  readFileSync(join("fixtures", "solana", "nvdax-mint.json"), "utf8"),
) as NvdaxMintFixture;
const PREFLIGHT_FIXTURE = JSON.parse(
  readFileSync(join("fixtures", "solana", "preflight-balances.json"), "utf8"),
) as PreflightFixture;
const SIMULATE_OK = JSON.parse(
  readFileSync(join("fixtures", "solana", "simulate-ok.json"), "utf8"),
) as SimulateOkFixture;

/** A stub RPC handler either returns a result value or a raw error envelope. */
type RpcHandler = (params: unknown[]) => unknown;

/**
 * Fixture-serving fetch stub: parses the JSON-RPC request from the POST body,
 * records every call, and wraps handler output as the wire envelope web3.js
 * validates (`jsonrpc`, a string `id`, and either `result` or `error`). A
 * handler returns the method's exact `result` value — `{ context, value }`
 * where the real method carries context — or `{ error: {...} }` for an
 * application-error envelope.
 */
function serveRpc(handlers: Record<string, RpcHandler>) {
  const calls: Array<{ method: string; params: unknown[] }> = [];
  const fetchImpl = vi.fn(async (_input: unknown, init?: { body?: unknown }): Promise<Response> => {
    const payload = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
    calls.push({ method: payload.method, params: payload.params });
    const reply = handlers[payload.method]?.(payload.params);
    const isErrorEnvelope = reply !== null && typeof reply === "object" && "error" in reply;
    const envelope = isErrorEnvelope ? { error: reply.error } : { result: reply };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: "fixture-1", ...envelope }), {
      status: 200,
    });
  });
  return { calls, fetchImpl };
}

/**
 * Pads a reduced fixture account into the struct-complete jsonParsed
 * getAccountInfo wire shape: web3.js's superstruct requires
 * executable/owner/lamports/rentEpoch on the account and program/space
 * inside the parsed data, which the committed fixtures omit (their space
 * sits at the account level). Fixture values override the padding.
 */
function accountValue(account: {
  owner?: string;
  lamports?: number;
  space?: number;
  data: { program?: string; parsed: unknown };
}): unknown {
  const space = account.space ?? 165;
  return {
    executable: true,
    owner: CLASSIC_TOKEN_PROGRAM,
    lamports: 2039280,
    rentEpoch: 18446744073709552000,
    space,
    ...account,
    data: { program: "spl-token", space, ...account.data },
  };
}

function clientFor(handlers: Record<string, RpcHandler>) {
  const { calls, fetchImpl } = serveRpc(handlers);
  const client = createSolanaClient({ rpcUrl: RPC_URL, fetchImpl });
  return { calls, client };
}

function unsignedFixtureTx(): string {
  const message = new TransactionMessage({
    payerKey: new PublicKey(FIXTURE_TAKER),
    recentBlockhash: "E9g7dXM6kVpnYmu7TCH2pmS3JC1CFvccccr8YcuczV7d",
    instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50000 })],
  }).compileToV0Message();
  return Buffer.from(new VersionedTransaction(message).serialize()).toString("base64");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getMintExtensions", () => {
  it("parses the recorded NVDAx fixture: the extension discriminants and the known §5.8 answer", async () => {
    // The parser keys on the exact jsonParsed extension names recorded in the
    // Task 7 fixture; drift here fails loudly instead of silently reading nulls.
    const names = NVDAX_MINT_FIXTURE.account.data.parsed.info.extensions.map((e) => e.extension);
    expect(names).toContain("pausableConfig");
    expect(names).toContain("transferHook");
    expect(names).toContain("scaledUiAmountConfig");

    const { client } = clientFor({
      getAccountInfo: () => ({
        context: { slot: 300123456 },
        value: accountValue(NVDAX_MINT_FIXTURE.account),
      }),
    });

    expect(await client.getMintExtensions(NVDAX_MINT)).toEqual({
      paused: false,
      transferHookProgramId: null,
      scaledMultiplier: "1.001701196801074",
      newScaledMultiplier: "1.0028200945446666",
      newMultiplierEffectiveTimestamp: 1796175000,
      mintAuthority: "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj",
      freezeAuthority: "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs",
      decimals: 8,
      tokenProgram: TOKEN_2022_PROGRAM,
    });
  });

  it("parses a synthetic pausableConfig with paused=true", async () => {
    const paused: NvdaxMintFixture = JSON.parse(JSON.stringify(NVDAX_MINT_FIXTURE));
    const entry = paused.account.data.parsed.info.extensions.find(
      (e) => e.extension === "pausableConfig",
    );
    if (!entry) throw new Error("fixture lost its pausableConfig extension");
    entry.state = { ...entry.state, paused: true };
    const { client } = clientFor({
      getAccountInfo: () => ({
        context: { slot: 300123456 },
        value: accountValue(paused.account),
      }),
    });

    expect((await client.getMintExtensions(NVDAX_MINT)).paused).toBe(true);
  });

  it("returns the all-unknown state for a missing account — never invented values", async () => {
    const { client } = clientFor({
      getAccountInfo: () => ({ context: { slot: 300123456 }, value: null }),
    });

    expect(await client.getMintExtensions(NVDAX_MINT)).toEqual({
      paused: null,
      transferHookProgramId: null,
      scaledMultiplier: null,
      newScaledMultiplier: null,
      newMultiplierEffectiveTimestamp: null,
      mintAuthority: null,
      freezeAuthority: null,
      decimals: null,
      tokenProgram: null,
    });
  });
});

describe("getUsdcAtaBalance", () => {
  it("reads the funded USDC ATA from the preflight fixture at the derived ATA address", async () => {
    const { calls, client } = clientFor({
      getAccountInfo: () => ({
        context: { slot: 300123456 },
        value: accountValue(PREFLIGHT_FIXTURE.usdcTokenAccounts.value[0].account),
      }),
    });

    const balance = await client.getUsdcAtaBalance(FIXTURE_TAKER);
    expect(balance).toEqual({
      exists: true,
      uiAmount: 250,
      baseUnits: "250000000",
      rentLamportsNeeded: null,
    });
    // The balance must come from the canonical ATA, not any aux token account.
    expect(calls[0].params[0]).toBe(FIXTURE_USDC_ATA);
    expect(USDC_MINT).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  });

  it("reports a missing ATA with the live rent-exemption lamports", async () => {
    const { calls, client } = clientFor({
      getAccountInfo: () => ({ context: { slot: 300123456 }, value: null }),
      getMinimumBalanceForRentExemption: () => 2039280,
    });

    const balance = await client.getUsdcAtaBalance(FIXTURE_TAKER);
    expect(balance).toEqual({
      exists: false,
      uiAmount: 0,
      baseUnits: "0",
      rentLamportsNeeded: 2039280,
    });
    expect(balance.rentLamportsNeeded).toBeGreaterThan(0);
    expect(calls.find((c) => c.method === "getMinimumBalanceForRentExemption")?.params[0]).toBe(
      165,
    );
  });
});

describe("getBlockHeight", () => {
  it("returns the block height number", async () => {
    const { client } = clientFor({ getBlockHeight: () => 300123789 });
    expect(await client.getBlockHeight()).toBe(300123789);
  });

  it("rejects a JSON-RPC application error once — it is not a transport failure", async () => {
    const { calls, client } = clientFor({
      getBlockHeight: () => ({ error: { code: -32000, message: "ledger slot not found" } }),
    });

    await expect(client.getBlockHeight()).rejects.toBeInstanceOf(SolanaJSONRPCError);
    expect(calls).toHaveLength(1);
  });
});

describe("getSolLamports", () => {
  it("returns the owner's native SOL balance in lamports from getBalance", async () => {
    const { calls, client } = clientFor({
      getBalance: () => ({ context: { slot: 300123456 }, value: 500000000 }),
    });

    expect(await client.getSolLamports(FIXTURE_TAKER)).toBe(500000000);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("getBalance");
    // The read targets the owner's system account, not the ATA.
    expect(calls[0].params[0]).toBe(FIXTURE_TAKER);
  });

  it("returns zero lamports for an empty account without erroring", async () => {
    const { client } = clientFor({
      getBalance: () => ({ context: { slot: 300123456 }, value: 0 }),
    });

    expect(await client.getSolLamports(FIXTURE_TAKER)).toBe(0);
  });
});

describe("simulateUnsignedTx", () => {
  it("passes the exact contract options and maps a clean simulation", async () => {
    // A real serialized unsigned versioned transaction, so the spy sees the
    // wire bytes a preview would actually carry.
    const base64Tx = unsignedFixtureTx();

    const { calls, client } = clientFor({ simulateTransaction: () => SIMULATE_OK.result });

    const result = await client.simulateUnsignedTx(base64Tx);
    expect(result).toEqual({ ok: true, logs: SIMULATE_OK.result.value.logs, err: null });

    const sim = calls.find((c) => c.method === "simulateTransaction");
    expect(sim).toBeDefined();
    expect(sim?.params[0]).toBe(base64Tx);
    // The exact options object pinned by the plan — sigVerify stays false so
    // simulation needs no signature, replaceRecentBlockhash true so a stale
    // preview blockhash cannot fail the sim, inner instructions on for the
    // transfer-hook evidence.
    expect(sim?.params[1]).toMatchObject({
      sigVerify: false,
      replaceRecentBlockhash: true,
      innerInstructions: true,
    });
  });

  it("maps an on-chain simulation failure to ok:false with the err passthrough", async () => {
    const err = { InstructionError: [0, { Custom: 1 }] };
    const { client } = clientFor({
      simulateTransaction: () => ({
        context: { slot: 300123457 },
        value: { err, logs: ["Program log: failed"] },
      }),
    });

    const result = await client.simulateUnsignedTx(unsignedFixtureTx());
    expect(result.ok).toBe(false);
    expect(result.err).toEqual(err);
    expect(result.logs).toEqual(["Program log: failed"]);
  });
});

describe("transport failures", () => {
  it("retries a network failure 3 bounded attempts, then throws ProviderUnavailableError", async () => {
    const fetchImpl = vi.fn(async (): Promise<Response> => {
      throw new TypeError("fetch failed");
    });
    const client = createSolanaClient({ rpcUrl: RPC_URL, fetchImpl });

    vi.useFakeTimers();
    try {
      const pending = client.getBlockHeight();
      const rejection = expect(pending).rejects.toBeInstanceOf(ProviderUnavailableError);
      await vi.runAllTimersAsync();
      await rejection;
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("survives retryable 503s up to the cap, then throws with the HTTP status", async () => {
    const fetchImpl = vi.fn(
      async (): Promise<Response> => new Response("unavailable", { status: 503 }),
    );
    const client = createSolanaClient({ rpcUrl: RPC_URL, fetchImpl });

    vi.useFakeTimers();
    try {
      const pending = client.getMintExtensions(NVDAX_MINT);
      const rejection = expect(pending).rejects.toMatchObject({
        name: "ProviderUnavailableError",
        status: 503,
      });
      await vi.runAllTimersAsync();
      await rejection;
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
