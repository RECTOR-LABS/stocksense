/**
 * Gate B — funded mainnet smoke test (SPEC-BE §8), a frozen evidence script
 * in the shape of Task 4's Gate A. Offline runs serve the committed sanitized
 * fixtures under `fixtures/providers/jupiter/` and `fixtures/solana/` through
 * a stub `fetch`/RPC and never touch a live service; live runs (Task 8,
 * RECTOR-gated) need `SMOKE_TEST_TAKER_PUBLIC_ADDRESS`, `SOLANA_RPC_URL`, and
 * `SOLANA_CLUSTER=mainnet-beta` from the checkout's `.env` (a symlink into
 * secret storage whose values are never printed or logged).
 *
 * The run: canonical identity resolution (also feeds the order and the
 * output-ATA query), funded-taker preflight (USDC ≥ input + $1 design
 * buffer; SOL ≥ signature + prioritization estimate + output-ATA rent if
 * missing + margin), one Jupiter `/order` with `taker` under the ADR-007
 * router policy, a `mode="manual"` assertion, the Task 4 route-coverage
 * checks against the taker route, an unsigned `simulateTransaction` proving
 * the NVDAx transfer hook executes, the Dflow/OKX behavior assertion, and
 * the runtime-constructed no-signing grep. No code path here signs,
 * broadcasts, or touches the Jupiter transaction-execution endpoint
 * (no-signing invariant, SPEC-BE §2.2).
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  VersionedTransaction,
} from "@solana/web3.js";
import type { MessageV0 } from "@solana/web3.js";

import { z } from "zod";

import type { BackoffOptions } from "./gates/lib";
import { GateHttpError, boundedBackoffFetch, checkpointNow, writeEvidence } from "./gates/lib";
import {
  FROZEN_FIXTURE_NOW_MS,
  GateCheckFailure,
  USDC_MINT,
  checkTradeFreshness,
  createCgClient,
  offlineCgFetch,
  DEFAULT_CATALOGUE,
  resolveIdentity,
  verifyRouteHops,
} from "./gate-a-route-coverage";
import type { FreshnessResult, HopResult, IdentityResult } from "./gate-a-route-coverage";
import { RoutePlanStepSchema } from "../src/lib/contracts/entities";
import type { RoutePlanStep } from "../src/lib/contracts/entities";

const JUDGE_ASSET = "NVDA";
const JUPITER_ORDER_BASE = "https://api.jup.ag/swap/v2";
/** $100 USDC × 10^6 — same input size as Task 4's comparison quote. */
const QUOTE_INPUT_BASE_UNITS = "100000000";
const SLIPPAGE_BPS = "50";
/** $1 design buffer in USDC base units (SPEC-BE §5.7, Task 24's formula). */
const REQUIRED_USDC_BUFFER_BASE = "1000000";
const REQUIRED_USDC_BASE = BigInt(QUOTE_INPUT_BASE_UNITS) + BigInt(REQUIRED_USDC_BUFFER_BASE);
/**
 * Task 24's SOL formula: signature + prioritization estimate + ATA rent if
 * missing + margin. The rent constant is Task 24's plan value (the shared
 * source for gate and runtime preflight, so the two agree by construction).
 */
const SIGNATURE_BASE_FEE_LAMPORTS = BigInt(5000);
const PRIORITY_FEE_ESTIMATE_LAMPORTS = BigInt(100000);
const ATA_RENT_LAMPORTS = BigInt(2072800);
const SOL_HEADROOM_LAMPORTS = BigInt(10000);
/** Task 24's 30s preflight freshness window. */
const PREFLIGHT_FRESHNESS_MS = 30_000;
const FIXTURE_DIR = join("fixtures", "providers", "jupiter");
const SOLANA_FIXTURE_DIR = join("fixtures", "solana");
const LIVE_EVIDENCE_ROOT = join("evidence");

export const SUMMARY_PASS =
  "gate B: PASS preflight / order (mode=manual) / transferHook simulation / dflow-okx / route coverage";

/**
 * Deterministic sanitized taker address for offline runs — fixture data, not
 * a wallet. The live run uses `SMOKE_TEST_TAKER_PUBLIC_ADDRESS` instead (the
 * address is public data and may appear in committed evidence, ADR-006).
 */
export const OFFLINE_TAKER_PUBLIC_ADDRESS = "HWgropqe86PEQPLJF9pw5S71Atb91SCSFbmcEnv3KfYA";

class GateRunAborted extends Error {
  readonly resolution: string;

  constructor(resolution: string) {
    super(resolution);
    this.name = "GateRunAborted";
    this.resolution = resolution;
  }
}

function abort(resolution: string): never {
  throw new GateRunAborted(resolution);
}

function isInsideTree(treeRoot: string, candidate: string): boolean {
  const rootAbs = resolve(treeRoot);
  const candidateAbs = resolve(candidate);
  return candidateAbs === rootAbs || candidateAbs.startsWith(rootAbs + sep);
}

// ---------------------------------------------------------------------------
// Order checks
// ---------------------------------------------------------------------------

/**
 * Asserts the funded-taker order is a manual-mode previewable response;
 * anything else (auto/ultra routing) aborts the gate.
 */
export function assertModeManual(order: { mode?: unknown }): asserts order is { mode: "manual" } {
  if (order.mode !== "manual") {
    throw new Error(`jupiter order mode ${String(order.mode ?? "(absent)")}, expected "manual"`);
  }
}

/**
 * Dflow/OKX behavior assertion: `receiver` and `payer` must be absent from
 * the order request — per provider documentation, setting either disables
 * Dflow/OKX routing, which this flow leaves enabled.
 */
export function assertNoReceiverOrPayer(params: URLSearchParams | Record<string, unknown>): void {
  const present = ["receiver", "payer"].filter((key) =>
    params instanceof URLSearchParams ? params.has(key) : key in params,
  );
  if (present.length > 0) {
    throw new Error(
      `order request must not set ${present.join(" or ")} — setting either disables Dflow/OKX routing (documented provider behavior)`,
    );
  }
}

/** Jupiter rejection of the funded order; the numeric code is preserved. */
export interface OrderFailure {
  errorCode?: number;
  error?: string;
  requestId?: string;
}

/**
 * `transaction: ""` (or a missing transaction) is a failure whose `errorCode`
 * is surfaced verbatim (SPEC-BE §5.7: Jupiter errorCode 1/2) — never a
 * preview. Returns null when the order carries an executable transaction.
 */
export function classifyOrderFailure(order: {
  transaction?: unknown;
  errorCode?: unknown;
  error?: unknown;
  requestId?: unknown;
}): OrderFailure | null {
  const transaction = typeof order.transaction === "string" ? order.transaction : "";
  if (transaction.length > 0) return null;
  return {
    errorCode: typeof order.errorCode === "number" ? order.errorCode : undefined,
    error: typeof order.error === "string" ? order.error : undefined,
    requestId: typeof order.requestId === "string" ? order.requestId : undefined,
  };
}

// ---------------------------------------------------------------------------
// Unsigned transaction decode + simulation
// ---------------------------------------------------------------------------

export interface DecodedInstruction {
  /** Position in the message's instruction list. */
  index: number;
  /** Friendly program name from the static map, or "unknown". */
  program: string;
  programId: string;
  accounts: string[];
  dataLength: number;
  /** Extracted token amount in raw base units — never scaled. */
  rawAmount?: string;
  /** transferChecked only: the mint account and source decimals. */
  mint?: string;
  decimals?: number;
}

export interface DecodedTransaction {
  version: 0;
  payer: string;
  instructions: DecodedInstruction[];
  addressTableLookups: number;
}

export interface SimulateRpcValue {
  err: unknown;
  logs: string[];
  unitsConsumed?: number;
}

export interface GateSolanaSimulateRpc {
  simulateTransaction(
    base64Tx: string,
    opts: { sigVerify: boolean; replaceRecentBlockhash: boolean },
  ): Promise<SimulateRpcValue>;
}

export type SimulationOutcome =
  | { ok: true; decoded: DecodedTransaction; logs: string[]; unitsConsumed?: number }
  | {
      ok: false;
      decoded: DecodedTransaction;
      logs: string[];
      failure: { reason: "TRANSFER_HOOK_FAILED" | "SIMULATION_FAILED"; err: unknown };
    };

const PROGRAM_NAMES: Array<[string, string]> = [
  [SystemProgram.programId.toBase58(), "system"],
  [ComputeBudgetProgram.programId.toBase58(), "compute_budget"],
  [TOKEN_PROGRAM_ID.toBase58(), "spl_token"],
  [TOKEN_2022_PROGRAM_ID.toBase58(), "token_2022"],
  [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), "associated_token"],
];

function programName(programId: string): string {
  return PROGRAM_NAMES.find(([id]) => id === programId)?.[1] ?? "unknown";
}

/**
 * Extracts raw u64 amounts from SPL Token / Token-2022 transfer layouts.
 * `transferChecked` (selector 12): u64 amount then u8 decimals. `transfer`
 * (selector 3): u64 amount. Amounts stay in raw base units — no scaling.
 */
function decodeTokenAmount(
  program: string,
  data: Uint8Array,
): { rawAmount?: string; decimals?: number } | undefined {
  if (program !== "spl_token" && program !== "token_2022") return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const selector = data[0];
  if (selector === 12 && data.length >= 10) {
    return { rawAmount: view.getBigUint64(1, true).toString(), decimals: data[9] };
  }
  if (selector === 3 && data.length >= 9) {
    return { rawAmount: view.getBigUint64(1, true).toString() };
  }
  return undefined;
}

function isTransferHookFailure(logs: string[]): boolean {
  const token2022Frame = `Program ${TOKEN_2022_PROGRAM_ID.toBase58()} invoke`;
  const start = logs.findIndex((line) => line.startsWith(token2022Frame));
  if (start === -1) return false;
  const invokedAt = new Map<string, number>();
  for (let i = start + 1; i < logs.length; i += 1) {
    const invoke = /^Program (\S+) invoke/.exec(logs[i]);
    if (invoke !== null) {
      invokedAt.set(invoke[1], i);
      continue;
    }
    const failed = /^Program (\S+) failed/.exec(logs[i]);
    if (
      failed !== null &&
      failed[1] !== TOKEN_2022_PROGRAM_ID.toBase58() &&
      invokedAt.has(failed[1]) &&
      (invokedAt.get(failed[1]) as number) < i
    ) {
      // A CPI callee under the Token-2022 frame failed: the mint's transfer
      // hook declined the transfer.
      return true;
    }
  }
  return false;
}

/**
 * Decodes the unsigned v0 transaction into named instructions with raw
 * amounts, then simulates it without signatures. A program error whose logs
 * show a CPI callee failing under the Token-2022 frame maps to a
 * `TRANSFER_HOOK_FAILED`-shaped result; any other failure is
 * `SIMULATION_FAILED`. Nothing here signs or broadcasts.
 */
export async function decodeAndSimulate(
  base64Tx: string,
  rpc: GateSolanaSimulateRpc,
): Promise<SimulationOutcome> {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(base64Tx, "base64"));
  } catch {
    throw new Error("order transaction is not a decodable versioned transaction");
  }
  if (tx.version !== 0) {
    throw new Error(`order transaction is ${String(tx.version)}, expected v0`);
  }
  const message = tx.message as MessageV0;
  const keys = message.staticAccountKeys;
  const keyAt = (index: number): string => keys[index]?.toBase58() ?? "<alt-unresolved>";
  const instructions: DecodedInstruction[] = message.compiledInstructions.map((ix, index) => {
    const programId = keyAt(ix.programIdIndex);
    const accounts = ix.accountKeyIndexes.map(keyAt);
    const decoded: DecodedInstruction = {
      index,
      program: programName(programId),
      programId,
      accounts,
      dataLength: ix.data.length,
    };
    const amounts = decodeTokenAmount(decoded.program, ix.data);
    if (amounts !== undefined) {
      decoded.rawAmount = amounts.rawAmount;
      decoded.decimals = amounts.decimals;
      if (amounts.decimals !== undefined) decoded.mint = accounts[1];
    }
    return decoded;
  });
  const decodedTx: DecodedTransaction = {
    version: 0,
    payer: keyAt(0),
    instructions,
    addressTableLookups: message.addressTableLookups.length,
  };

  const SIM_OPTS = { sigVerify: false, replaceRecentBlockhash: true };
  let value: SimulateRpcValue;
  try {
    value = await rpc.simulateTransaction(base64Tx, SIM_OPTS);
  } catch (err) {
    return {
      ok: false,
      decoded: decodedTx,
      logs: [],
      failure: { reason: "SIMULATION_FAILED", err },
    };
  }
  const logs = Array.isArray(value.logs) ? value.logs : [];
  if (value.err === null || value.err === undefined) {
    return { ok: true, decoded: decodedTx, logs, unitsConsumed: value.unitsConsumed };
  }
  return {
    ok: false,
    decoded: decodedTx,
    logs,
    failure: {
      reason: isTransferHookFailure(logs) ? "TRANSFER_HOOK_FAILED" : "SIMULATION_FAILED",
      err: value.err,
    },
  };
}

// ---------------------------------------------------------------------------
// Solana RPC (read-only) — live implementation and offline fixture stub
// ---------------------------------------------------------------------------

export interface TokenAccountEntry {
  account?: { data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } } };
}

export interface GateSolanaRpc extends GateSolanaSimulateRpc {
  getBalance(owner: string): Promise<{ slot: number; lamports: number }>;
  /** Parsed token accounts for `mint`; empty when the owner holds none. */
  getTokenAccountsByOwner(owner: string, mint: string): Promise<TokenAccountEntry[]>;
}

export class GateSolanaRpcError extends Error {
  readonly method: string;
  readonly code?: number;

  constructor(method: string, message: string, code?: number) {
    super(`${method} rpc error: ${message}`);
    this.name = "GateSolanaRpcError";
    this.method = method;
    this.code = code;
  }
}

export interface GateSolanaRpcOptions {
  /** Backoff tuning (test seam); defaults to the gate lib's bounded backoff. */
  backoff?: BackoffOptions;
}

/** Read-only JSON-RPC client; every call is a query, never a transaction send. */
export function createGateSolanaRpc(
  rpcUrl: string,
  opts: GateSolanaRpcOptions = {},
): GateSolanaRpc {
  const post = async <T>(method: string, params: unknown[]): Promise<T> => {
    let res: Response;
    try {
      res = await boundedBackoffFetch(
        rpcUrl,
        {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        },
        opts.backoff,
      );
    } catch (err) {
      // HTTP failures on the Solana path are labelled here so the runner can
      // attribute them; CoinGecko labels its own (see runGateB's catch).
      if (err instanceof GateHttpError) {
        throw new GateSolanaRpcError(
          method,
          `HTTP ${err.status}${err.status === 429 || err.status >= 500 ? " after bounded backoff" : ""} — ${errorBodySummary(err.body)}`,
          err.status,
        );
      }
      throw err;
    }
    const body = (await res.json()) as { result?: T; error?: { message?: string; code?: number } };
    if (body.error) {
      throw new GateSolanaRpcError(
        method,
        body.error.message ?? "unknown rpc error",
        body.error.code,
      );
    }
    return body.result as T;
  };
  return {
    getBalance: async (owner) => {
      const reply = await post<{ context: { slot: number }; value: number }>("getBalance", [owner]);
      return { slot: reply.context.slot, lamports: reply.value };
    },
    getTokenAccountsByOwner: async (owner, mint) => {
      const reply = await post<{ value?: TokenAccountEntry[] }>("getTokenAccountsByOwner", [
        owner,
        { mint },
        { encoding: "jsonParsed" },
      ]);
      return reply.value ?? [];
    },
    simulateTransaction: async (base64Tx, simOpts) => {
      const reply = await post<{
        value: { err: unknown; logs?: string[]; unitsConsumed?: number };
      }>("simulateTransaction", [base64Tx, { ...simOpts, encoding: "base64" }]);
      return {
        err: reply.value.err,
        logs: reply.value.logs ?? [],
        unitsConsumed: reply.value.unitsConsumed,
      };
    },
  };
}

interface PreflightFixture {
  getBalance: { context: { slot: number }; value: number };
  usdcTokenAccounts: { value: TokenAccountEntry[] };
  /** Output (variant-mint) token accounts; the offline fixture taker has none. */
  outputTokenAccounts: { value: TokenAccountEntry[] };
}

interface SimulateFixture {
  result: { value: { err: unknown; logs?: string[]; unitsConsumed?: number } };
}

function loadFixture<T>(dir: string, name: string): T {
  return JSON.parse(readFileSync(join(dir, name), "utf8")) as T;
}

/**
 * Offline RPC serving the committed sanitized Solana fixtures: balances for
 * the fixture taker, USDC token accounts, and — by construction — no
 * output-mint (NVDAx) token account, so the preflight's ATA-rent term is
 * exercised on the passing run.
 */
export function offlineGateRpc(): GateSolanaRpc {
  const fixture = loadFixture<PreflightFixture>(SOLANA_FIXTURE_DIR, "preflight-balances.json");
  const simulate = loadFixture<SimulateFixture>(SOLANA_FIXTURE_DIR, "simulate-ok.json").result
    .value;
  return {
    async getBalance() {
      return { slot: fixture.getBalance.context.slot, lamports: fixture.getBalance.value };
    },
    async getTokenAccountsByOwner(_owner, mint) {
      return mint === USDC_MINT
        ? fixture.usdcTokenAccounts.value
        : fixture.outputTokenAccounts.value;
    },
    async simulateTransaction() {
      return {
        err: simulate.err,
        logs: simulate.logs ?? [],
        unitsConsumed: simulate.unitsConsumed,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// No-signing guard
// ---------------------------------------------------------------------------

export type NoSigningRunner = (
  cmd: string,
  args: string[],
  opts: { cwd?: string },
) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface NoSigningResult {
  command: string;
  clean: boolean;
  matches: string[];
}

const GUARD_PATHS = ["scripts/", "src/"];

/**
 * Builds the guard needles from fragments at runtime so this source tree
 * never carries the joined forms and can never match its own guard.
 */
export function buildNoSigningNeedles(): [string, string] {
  return [["/", "exe", "cute"].join(""), ["send", "Trans", "action"].join("")];
}

function defaultGrepRunner(
  cmd: string,
  args: string[],
  opts: { cwd?: string },
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = spawnSync(cmd, args, { cwd: opts.cwd, encoding: "utf8" });
  return Promise.resolve({
    code: proc.status ?? 2,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
  });
}

/**
 * Runs `grep -RE -- "<needle1>|<needle2>" scripts/ src/`. grep exit 1 means
 * no match — clean. Exit 0 is a violation; the matched file paths (not
 * contents) are reported. Any other exit is a grep error and throws.
 */
export async function runNoSigningGuard(
  opts: { cwd?: string; runner?: NoSigningRunner } = {},
): Promise<NoSigningResult> {
  const [needle1, needle2] = buildNoSigningNeedles();
  const args = ["-RE", "--", `${needle1}|${needle2}`, ...GUARD_PATHS];
  const command = `grep ${args.join(" ")}`;
  const run = opts.runner ?? defaultGrepRunner;
  const { code, stdout, stderr } = await run("grep", args, { cwd: opts.cwd });
  if (code === 1) return { command, clean: true, matches: [] };
  if (code === 0) {
    const matches = [
      ...new Set(
        stdout
          .split("\n")
          .map((line) => line.split(":")[0])
          .filter((path) => path.length > 0),
      ),
    ];
    return { command, clean: false, matches };
  }
  throw new Error(`no-signing guard grep failed (exit ${code}): ${stderr.slice(0, 200)}`);
}

// ---------------------------------------------------------------------------
// Preflight (Task 24's formula)
// ---------------------------------------------------------------------------

export interface GateBPreflight {
  sufficient: boolean;
  takerPublicAddress: string;
  /** The variant mint whose output ATA the transaction creates. */
  outputMint: string;
  actualUsdcBase: string;
  requiredUsdcBase: string;
  actualSolLamports: string;
  requiredSolLamports: string;
  usdcAtaExists: boolean;
  outputAtaExists: boolean;
  /** Task 24's rent constant, folded in iff the output ATA is missing. */
  ataRentLamports: string;
  slot: number;
  checkedAtUtc: string;
  /** checkedAt + 30s — a stale preflight is re-run, never reused (Task 24). */
  freshUntilUtc: string;
}

function sumUsdcBase(accounts: TokenAccountEntry[]): bigint {
  let total = BigInt(0);
  for (const entry of accounts) {
    const amount = entry.account?.data?.parsed?.info?.tokenAmount?.amount;
    if (typeof amount === "string" && /^\d+$/.test(amount)) total += BigInt(amount);
  }
  return total;
}

/**
 * Task 24's formula: USDC ≥ inputUSDC + $1 design buffer; SOL ≥ signature
 * (5000 lamports) + prioritization estimate + ATA rent if missing + margin
 * (Task 24's plan constants, the shared source for gate and runtime). The
 * account a funded taker can actually lack is the output NVDAx ATA the
 * transaction creates — a ≥101-USDC taker necessarily holds the USDC ATA —
 * so its absence folds the rent into the requirement.
 */
async function runPreflightCheck(
  taker: string,
  outputMint: string,
  rpc: GateSolanaRpc,
): Promise<GateBPreflight> {
  const [{ slot, lamports }, usdcAccounts, outputAccounts] = await Promise.all([
    rpc.getBalance(taker),
    rpc.getTokenAccountsByOwner(taker, USDC_MINT),
    rpc.getTokenAccountsByOwner(taker, outputMint),
  ]);
  const usdcAtaExists = usdcAccounts.length > 0;
  const outputAtaExists = outputAccounts.length > 0;
  const ataRent = outputAtaExists ? BigInt(0) : ATA_RENT_LAMPORTS;
  const requiredSol =
    SIGNATURE_BASE_FEE_LAMPORTS + PRIORITY_FEE_ESTIMATE_LAMPORTS + ataRent + SOL_HEADROOM_LAMPORTS;
  const actualUsdc = sumUsdcBase(usdcAccounts);
  const actualSol = BigInt(lamports);
  const now = new Date();
  return {
    sufficient: actualUsdc >= REQUIRED_USDC_BASE && actualSol >= requiredSol,
    takerPublicAddress: taker,
    outputMint,
    actualUsdcBase: actualUsdc.toString(),
    requiredUsdcBase: REQUIRED_USDC_BASE.toString(),
    actualSolLamports: actualSol.toString(),
    requiredSolLamports: requiredSol.toString(),
    usdcAtaExists,
    outputAtaExists,
    ataRentLamports: ataRent.toString(),
    slot,
    checkedAtUtc: now.toISOString(),
    freshUntilUtc: new Date(now.getTime() + PREFLIGHT_FRESHNESS_MS).toISOString(),
  };
}

function preflightShortfallResolution(preflight: GateBPreflight): string {
  const parts: string[] = [];
  if (BigInt(preflight.actualUsdcBase) < BigInt(preflight.requiredUsdcBase)) {
    parts.push(
      `usdc short — actual ${preflight.actualUsdcBase} < required ${preflight.requiredUsdcBase} (inputUSDC + $1 design buffer, base units)`,
    );
  }
  if (BigInt(preflight.actualSolLamports) < BigInt(preflight.requiredSolLamports)) {
    parts.push(
      `sol short — actual ${preflight.actualSolLamports} < required ${preflight.requiredSolLamports} (signature ${SIGNATURE_BASE_FEE_LAMPORTS} + prioritization estimate ${PRIORITY_FEE_ESTIMATE_LAMPORTS} + ata rent ${preflight.ataRentLamports} + margin ${SOL_HEADROOM_LAMPORTS})`,
    );
  }
  return `FUNDED_TAKER_INSUFFICIENT: ${parts.join("; ")} — no unfunded fallback proceeds`;
}

// ---------------------------------------------------------------------------
// Taker order (live) and offline fixture fetch
// ---------------------------------------------------------------------------

interface JupiterOrderResponse {
  mode?: unknown;
  router?: unknown;
  routingSource?: unknown;
  inAmount?: unknown;
  outAmount?: unknown;
  taker?: unknown;
  requestId?: unknown;
  lastValidBlockHeight?: unknown;
  transaction?: unknown;
  errorCode?: unknown;
  error?: unknown;
  routePlan?: unknown;
}

export interface TakerOrderSummary {
  mode?: string;
  router?: string;
  routingSource?: string;
  inAmount?: string;
  outAmount?: string;
  taker?: string;
  requestId?: string;
  lastValidBlockHeight?: string;
  /** Non-empty exactly when the order is executable (never "" or absent). */
  transaction: string;
  routePlan: RoutePlanStep[];
}

function errorBodySummary(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: unknown;
      errorCode?: unknown;
      requestId?: unknown;
    };
    const parts = [
      typeof parsed.error === "string" ? parsed.error : undefined,
      parsed.errorCode !== undefined ? `errorCode=${String(parsed.errorCode)}` : undefined,
      parsed.requestId !== undefined ? `requestId=${String(parsed.requestId)}` : undefined,
    ].filter((part) => part !== undefined);
    if (parts.length > 0) return parts.join("; ");
  } catch {
    // non-JSON body — fall through to the raw slice
  }
  const trimmed = body.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : "(empty body)";
}

function stubResponse(status: number, bodyText: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => bodyText,
    json: async () => JSON.parse(bodyText) as unknown,
  } as unknown as Response;
}

/**
 * Parses a Jupiter error body into the structured failure shape (the numeric
 * `errorCode` preserved verbatim per SPEC-BE §5.7).
 */
function parseJupiterErrorBody(body: string): OrderFailure {
  try {
    const parsed = JSON.parse(body) as {
      error?: unknown;
      errorCode?: unknown;
      requestId?: unknown;
    };
    return {
      error: typeof parsed.error === "string" ? parsed.error : undefined,
      errorCode: typeof parsed.errorCode === "number" ? parsed.errorCode : undefined,
      requestId: typeof parsed.requestId === "string" ? parsed.requestId : undefined,
    };
  } catch {
    return { error: body.trim().slice(0, 200) || undefined };
  }
}

const RESPONSE_OVERRIDE_KEYS = ["receiver", "payer"] as const;

export interface TakerOrderOutcome {
  ok: boolean;
  summary?: TakerOrderSummary;
  failure?: OrderFailure;
  params: URLSearchParams;
  /** Raw-response keys matching the Dflow/OKX override set, if any. */
  responseCarries: string[];
}

export interface JupiterRequestOptions {
  backoff?: BackoffOptions;
}

/**
 * Live Jupiter `/order` with the funded taker (ADR-007 policy, Task 4's
 * comparison request plus `taker`): USDC → variant mint, $100, slippageBps=50,
 * excludeRouters=jupiterz, keyless (B.4 ruling). `receiver`/`payer` are never
 * set, and the raw response is scanned for them (a provider-echoed override
 * would change Dflow/OKX behavior). A non-retryable 4xx rejection is a
 * structured failure carrying the body's `errorCode` (1|2 surface as taker
 * insufficiency at the runner); 429/5xx after bounded backoff stays a
 * transport abort. The route plan is re-validated against the §3.4 schema;
 * the response's `transaction` stays a base64 string that is only ever
 * decoded and simulated.
 */
export async function fetchTakerOrder(
  taker: string,
  xstocksMint: string,
  opts: JupiterRequestOptions = {},
): Promise<TakerOrderOutcome> {
  const url = new URL(`${JUPITER_ORDER_BASE}/order`);
  const params = url.searchParams;
  params.set("inputMint", USDC_MINT);
  params.set("outputMint", xstocksMint);
  params.set("amount", QUOTE_INPUT_BASE_UNITS);
  params.set("slippageBps", SLIPPAGE_BPS);
  params.set("excludeRouters", "jupiterz");
  params.set("taker", taker);
  let order: JupiterOrderResponse;
  try {
    const res = await boundedBackoffFetch(
      url,
      { headers: { accept: "application/json" } },
      opts.backoff,
    );
    order = (await res.json()) as JupiterOrderResponse;
  } catch (err) {
    if (err instanceof GateHttpError) {
      if (err.status >= 400 && err.status < 500) {
        return {
          ok: false,
          failure: parseJupiterErrorBody(err.body),
          params,
          responseCarries: [],
        };
      }
      throw new GateRunAborted(
        `jupiter /order transport failure: HTTP ${err.status}${err.status === 429 || err.status >= 500 ? " after bounded backoff" : ""} — ${errorBodySummary(err.body)}`,
      );
    }
    throw new GateRunAborted(
      `jupiter /order network failure: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const responseCarries = Object.keys(order).filter((key) =>
    (RESPONSE_OVERRIDE_KEYS as readonly string[]).includes(key),
  );
  const transaction = typeof order.transaction === "string" ? order.transaction : "";
  const failure = classifyOrderFailure(order);
  const str = (value: unknown): string | undefined =>
    typeof value === "string" && value.length > 0 ? value : undefined;
  if (failure !== null) {
    // classifyOrderFailure is non-null exactly when the transaction is empty
    // or absent, so the executable summary below always carries one.
    return { ok: false, failure, params, responseCarries };
  }
  const summary: TakerOrderSummary = {
    mode: str(order.mode),
    router: str(order.router),
    routingSource: str(order.routingSource) ?? str(order.router) ?? "unknown",
    inAmount: str(order.inAmount),
    outAmount: str(order.outAmount),
    taker: str(order.taker),
    requestId: str(order.requestId),
    lastValidBlockHeight: str(order.lastValidBlockHeight),
    transaction,
    // Provider payload; the route plan is re-validated against the §3.4 schema.
    routePlan: z.array(RoutePlanStepSchema).parse(order.routePlan ?? []),
  };
  return {
    ok: true,
    summary,
    params,
    responseCarries,
  };
}

/**
 * Offline fetch serving the committed sanitized Jupiter fixtures and falling
 * through to Task 4's CoinGecko fixture routes.
 */
export function offlineGateBFetch(): typeof fetch {
  const cg = offlineCgFetch();
  return async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(url).pathname === "/swap/v2/order") {
      const body = readFileSync(join(FIXTURE_DIR, "order-with-taker.json"), "utf8");
      return stubResponse(200, body);
    }
    return cg(input);
  };
}

// ---------------------------------------------------------------------------
// Runner: evidence, stop-at-first-failure, CLI
// ---------------------------------------------------------------------------

export interface GateBDflowOkxCheck {
  ok: boolean;
  note: string;
}

export interface GateBNoSigning {
  command: string;
  clean: boolean;
  matches: string[];
}

export interface GateBEvidence {
  gate: "B";
  description: string;
  mode: "live" | "offline-fixtures";
  ranAt: { nowUtc: string; nowEt: string };
  evaluationClock: string;
  pass: boolean;
  takerPublicAddress?: string;
  preflight?: GateBPreflight;
  identity?: IdentityResult;
  order?: Omit<TakerOrderSummary, "transaction">;
  orderFailure?: OrderFailure;
  route?: { hops: HopResult[]; trades: Record<string, FreshnessResult> };
  simulation?: {
    ok: boolean;
    reason?: "TRANSFER_HOOK_FAILED" | "SIMULATION_FAILED";
    logs: string[];
    unitsConsumed?: number;
    payer: string;
    addressTableLookups: number;
    instructions: DecodedInstruction[];
  };
  dflowOkx?: GateBDflowOkxCheck;
  noSigningGuard?: GateBNoSigning;
  resolution?: string;
}

export interface RunGateBOptions {
  offlineFixtures?: boolean;
  /**
   * Evidence tree root override. Live runs default to `evidence/`; offline
   * runs default to a fresh temp directory and refuse a root inside the live
   * evidence tree (fixture evidence must never overwrite live evidence).
   */
  evidenceRoot?: string;
  /** Backoff tuning (test seam); defaults to the gate lib's bounded backoff. */
  backoff?: BackoffOptions;
  /**
   * Analyst key override. When the option is present it wins over the
   * environment; live runs fail fast before any network call when absent
   * (offline runs need no key, mirroring gate A).
   */
  apiKey?: string;
  /** Live env override; when present it wins even when values are undefined. */
  env?: { taker?: string; rpcUrl?: string; cluster?: string };
  /** RPC override (test seam); defaults to fixture stub offline, live JSON-RPC. */
  rpc?: GateSolanaRpc;
  /** No-signing grep runner override (test seam). */
  noSigningRunner?: NoSigningRunner;
  /** Freshness evaluation clock override; defaults to frozen fixture time offline. */
  nowMs?: number;
}

export interface GateBResult {
  pass: boolean;
  resolution?: string;
  evidencePath?: string;
  summary: string;
}

function validateTakerAddress(value: string): string {
  try {
    const key = new PublicKey(value);
    if (key.toBytes().length !== 32) throw new Error("wrong length");
    return value;
  } catch {
    // The invalid value is never echoed into the resolution or evidence.
    throw new GateRunAborted(
      "live Gate B received an invalid smoke-test taker public address (the value is never echoed) — fix SMOKE_TEST_TAKER_PUBLIC_ADDRESS in the secret env",
    );
  }
}

function checkDflowOkx(params: URLSearchParams, responseCarries: string[]): GateBDflowOkxCheck {
  try {
    assertNoReceiverOrPayer(params);
  } catch (err) {
    return { ok: false, note: err instanceof Error ? err.message : String(err) };
  }
  if (responseCarries.length > 0) {
    return {
      ok: false,
      note: `jupiter response carries ${responseCarries.join(", ")} on a funded-taker order`,
    };
  }
  return {
    ok: true,
    note: "receiver and payer are unset on the request and absent from the raw response; per provider documentation, setting either disables Dflow/OKX routing, which this flow leaves enabled",
  };
}

/**
 * Runs Gate B per SPEC-BE §8: canonical identity resolution, the funded-taker
 * preflight, one Jupiter `/order` with the taker under the ADR-007 router
 * policy, the mode="manual" assertion, the Task 4 route-coverage checks
 * against the taker route, the unsigned transfer-hook simulation, the
 * Dflow/OKX behavior assertion, and the runtime-constructed no-signing grep.
 * Stops at the first failed check with a resolution note; writes the day-1
 * evidence file either way. Never signs, broadcasts, or touches a
 * transaction-send path.
 */
export async function runGateB(opts: RunGateBOptions = {}): Promise<GateBResult> {
  const offline = opts.offlineFixtures === true;
  const nowMs = opts.nowMs ?? (offline ? FROZEN_FIXTURE_NOW_MS : Date.now());
  const root =
    opts.evidenceRoot !== undefined
      ? opts.evidenceRoot
      : offline
        ? mkdtempSync(join(tmpdir(), "gate-b-offline-"))
        : LIVE_EVIDENCE_ROOT;
  if (offline && isInsideTree(LIVE_EVIDENCE_ROOT, root)) {
    throw new GateRunAborted(
      `offline runs must not write into the live evidence tree (${resolve(root)} is inside ${resolve(LIVE_EVIDENCE_ROOT)}) — pass an evidenceRoot outside it`,
    );
  }
  const env =
    "env" in opts
      ? (opts.env ?? {})
      : {
          taker: process.env.SMOKE_TEST_TAKER_PUBLIC_ADDRESS,
          rpcUrl: process.env.SOLANA_RPC_URL,
          cluster: process.env.SOLANA_CLUSTER,
        };
  // `apiKey` present in the options wins even when undefined, so tests can
  // force the missing-key path regardless of the ambient environment.
  const apiKey = "apiKey" in opts ? opts.apiKey : process.env.COINGECKO_API_KEY;
  const keyConfigured = apiKey !== undefined && apiKey.length > 0;
  const evidence: GateBEvidence = {
    gate: "B",
    description:
      "Funded mainnet smoke test — SPEC-BE §8 Gate B (preflight, taker order, transfer-hook simulation, dflow-okx behavior, route coverage, no-signing guard)",
    mode: offline ? "offline-fixtures" : "live",
    ranAt: checkpointNow(),
    evaluationClock: offline
      ? `frozen fixture time ${new Date(FROZEN_FIXTURE_NOW_MS).toISOString()}`
      : "wall clock",
    pass: false,
  };

  let resolution: string | undefined;
  try {
    // Fail fast before any network call; invalid values are never echoed.
    let taker: string;
    let rpc: GateSolanaRpc;
    if (offline) {
      taker = OFFLINE_TAKER_PUBLIC_ADDRESS;
      rpc = opts.rpc ?? offlineGateRpc();
    } else {
      if (!env.taker) {
        abort(
          "live Gate B requires SMOKE_TEST_TAKER_PUBLIC_ADDRESS (loaded from the checkout's .env by the CLI entry) — set the funded public address before running without --offline-fixtures",
        );
      }
      if (!env.rpcUrl) {
        abort(
          "live Gate B requires SOLANA_RPC_URL — set the read-only RPC endpoint in the secret env",
        );
      }
      if ((env.cluster ?? "mainnet-beta") !== "mainnet-beta") {
        abort(
          `live Gate B requires SOLANA_CLUSTER=mainnet-beta (a non-mainnet value was configured); devnet is out of scope entirely`,
        );
      }
      if (!keyConfigured) {
        abort(
          "live Gate B requires COINGECKO_API_KEY (loaded from the checkout's .env by the CLI entry) — the route-coverage re-check runs under the Analyst key like gate A",
        );
      }
      taker = validateTakerAddress(env.taker);
      rpc = opts.rpc ?? createGateSolanaRpc(env.rpcUrl, { backoff: opts.backoff });
    }
    evidence.takerPublicAddress = taker;

    // Route-coverage check (1) — canonical identity. Runs before preflight
    // because both the order request and the preflight's output-ATA query
    // need the variant mint; checks (2)/(3) run against the taker route below.
    // T20 remedy (a) of record: the identity observation covers the full live
    // catalogue so the day-1 record is inclusive (Gate A same-pass ruling);
    // the abort stays judge-asset-scoped — an honest non-judge identity
    // failure is recorded, never fabricated, and never kills the NVDA path.
    const cg = createCgClient({ apiKey: offline ? undefined : apiKey, backoff: opts.backoff });
    const identity = await resolveIdentity([...DEFAULT_CATALOGUE], cg);
    evidence.identity = identity;
    const asset = identity.assets.find((entry) => entry.symbol === JUDGE_ASSET);
    if (asset?.mint === undefined) {
      abort(
        `route coverage check (1) identity failed for ${JUDGE_ASSET} — ${asset?.notes.join("; ") ?? identity.resolution ?? "unresolved identity"}`,
      );
    }
    const variantMint = asset.mint;

    // Check 1 — preflight balances (Task 24's formula, output-ATA aware).
    const preflight = await runPreflightCheck(taker, variantMint, rpc);
    evidence.preflight = preflight;
    if (!preflight.sufficient) abort(preflightShortfallResolution(preflight));

    // Check 2 — Jupiter /order with the funded taker.
    const orderOutcome = await fetchTakerOrder(taker, variantMint, { backoff: opts.backoff });
    if (!orderOutcome.ok || orderOutcome.summary === undefined) {
      const failure = orderOutcome.failure ?? {};
      evidence.orderFailure = failure;
      const code = failure.errorCode;
      // SPEC-BE §9.1 ties Jupiter error codes 1|2 to taker insufficiency;
      // any other rejection is its own failure, never a preview.
      if (code === 1 || code === 2) {
        abort(
          `FUNDED_TAKER_INSUFFICIENT: jupiter rejected the funded order (errorCode=${code}${failure.error !== undefined ? `, ${failure.error}` : ""}) — an order without an executable transaction is a failure, never a preview`,
        );
      }
      abort(
        `jupiter rejected the funded order (errorCode=${code ?? "absent"}${failure.error !== undefined ? `, ${failure.error}` : ""}) — an order without an executable transaction is a failure, never a preview`,
      );
    }
    const order = orderOutcome.summary;
    const { transaction: base64Tx, ...orderEvidence } = order;
    evidence.order = orderEvidence;
    assertModeManual(order);

    // Check 3 — route coverage (2)/(3) against the taker route.
    const hops = await verifyRouteHops(order.routePlan, variantMint, cg);
    const routeEvidence = { hops, trades: {} as Record<string, FreshnessResult> };
    evidence.route = routeEvidence;
    const failedHop = hops.find((hop) => !hop.ok);
    if (failedHop !== undefined) {
      abort(
        `route coverage check (2) failed — hop ${failedHop.ammKey}: ${failedHop.reason} (${failedHop.detail ?? "unverifiable"})`,
      );
    }
    for (const hop of hops.filter((entry) => entry.variantSide)) {
      const freshness = checkTradeFreshness(await cg.trades(hop.ammKey), nowMs);
      routeEvidence.trades[hop.ammKey] = freshness;
      if (!freshness.ok) {
        abort(
          `route coverage check (3) trade freshness failed — pool ${hop.ammKey}: CG_STALE_TRADE (no non-anomalous trade within 24h)`,
        );
      }
    }

    // Check 4 — unsigned simulation proving the transfer hook executes.
    const simulation = await decodeAndSimulate(base64Tx, rpc);
    evidence.simulation = {
      ok: simulation.ok,
      reason: simulation.ok ? undefined : simulation.failure.reason,
      logs: simulation.logs,
      unitsConsumed: simulation.ok ? simulation.unitsConsumed : undefined,
      payer: simulation.decoded.payer,
      addressTableLookups: simulation.decoded.addressTableLookups,
      instructions: simulation.decoded.instructions,
    };
    if (!simulation.ok) {
      abort(
        `simulation failed (${simulation.failure.reason}) — unsigned simulation only, no signature, no broadcast; gate B stops`,
      );
    }

    // Check 5 — Dflow/OKX behavior against the documented expectation.
    const dflowOkx = checkDflowOkx(orderOutcome.params, orderOutcome.responseCarries);
    evidence.dflowOkx = dflowOkx;
    if (!dflowOkx.ok) {
      abort(`dflow/okx behavior check failed — ${dflowOkx.note}`);
    }

    // Check 6 — runtime-constructed no-signing grep over scripts/ and src/.
    const guard = await runNoSigningGuard({ runner: opts.noSigningRunner });
    evidence.noSigningGuard = {
      command: guard.command,
      clean: guard.clean,
      matches: guard.matches,
    };
    if (!guard.clean) {
      abort(
        `no-signing guard found ${guard.matches.length} matched file(s): ${guard.matches.join(", ")} — the tree must carry no signing path`,
      );
    }

    evidence.pass = true;
  } catch (err) {
    if (err instanceof GateRunAborted) resolution = err.resolution;
    else if (err instanceof GateCheckFailure) resolution = `${err.reason}: ${err.message}`;
    else if (err instanceof GateHttpError) {
      // GateHttpError surviving to here originates from the CoinGecko client
      // (the Solana RPC path wraps its own into GateSolanaRpcError, and
      // Jupiter labels its transport failures).
      resolution = `CG_PROVIDER_UNAVAILABLE: coingecko transport failure: HTTP ${err.status}${
        err.status === 429 || err.status >= 500 ? " after bounded backoff" : ""
      } — ${errorBodySummary(err.body)}`;
    } else if (err instanceof GateSolanaRpcError) {
      resolution = `solana rpc failure — ${err.message}`;
    } else {
      resolution = err instanceof Error ? err.message : String(err);
    }
  }
  if (resolution !== undefined) evidence.resolution = resolution;
  const evidencePath = await writeEvidence("gate-b", evidence, { dir: join(root, "day-1") });
  const summary = evidence.pass ? SUMMARY_PASS : `gate B FAIL — ${resolution ?? "unknown"}`;
  return { pass: evidence.pass, resolution, evidencePath, summary };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface GateBCliOptions {
  offlineFixtures: boolean;
  evidenceRoot?: string;
}

export function parseArgs(argv: string[]): GateBCliOptions {
  let offlineFixtures = false;
  let evidenceRoot: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--offline-fixtures") {
      offlineFixtures = true;
    } else if (arg === "--evidence-root") {
      evidenceRoot = argv[i + 1];
      if (evidenceRoot === undefined) throw new Error("--evidence-root requires a value");
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { offlineFixtures, evidenceRoot };
}

export async function main(argv: string[]): Promise<number> {
  const cli = parseArgs(argv);
  if (cli.offlineFixtures) globalThis.fetch = offlineGateBFetch();
  try {
    // The checkout's `.env` is a symlink into secret storage; loading is
    // optional (a missing file is fine) and values are never printed.
    process.loadEnvFile();
  } catch {
    // env-file-if-exists semantics; live mode fails fast inside runGateB.
  }
  let result: GateBResult;
  try {
    result = await runGateB({
      offlineFixtures: cli.offlineFixtures,
      evidenceRoot: cli.evidenceRoot,
    });
  } catch (err) {
    if (err instanceof GateRunAborted) {
      console.log(`gate B FAIL — ${err.resolution}`);
      return 1;
    }
    throw err;
  }
  console.log(result.summary);
  if (result.evidencePath !== undefined) console.log(`evidence: ${result.evidencePath}`);
  return result.pass ? 0 : 1;
}

// CLI entry point; skipped when the module is imported (tests, tooling).
if (process.argv[1] !== undefined && process.argv[1].endsWith("gate-b-funded-smoke.ts")) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
