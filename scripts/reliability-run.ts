/**
 * Task 27 — live reliability + end-to-end evidence run
 * (`pnpm tsx scripts/reliability-run.ts` against a locally-run dev server).
 *
 * Drives the live pipeline over HTTP (`fetch` against
 * `http://localhost:3000`, real env) — never unit imports — and produces the
 * PRD DoD #11 evidence plus the Day-7 end-to-end proof, early:
 *
 * 1. ten consecutive live NVDA **comparison** runs (no taker param),
 *    serialized 15 s apart (the Jupiter queue enforces its own spacing);
 *    ≥ 9 `status:"ok"` receipts pass when providers are healthy — the
 *    100%-correct failure behavior is pinned separately by Task 26's stub
 *    matrix. Each run is its own (asset, amountUsd) flow (SPEC-FE §9).
 * 2. one full funded-taker run: `GET /api/receipt?…&taker=` (preflight
 *    recorded per §5.7) then `POST /api/preview` — a success must carry
 *    `simulation.ok === true`; a `FUNDED_TAKER_INSUFFICIENT` block from the
 *    Gate B smoke taker is the honest canonical outcome under the no-funds
 *    ruling (recorded, deferred to Gate D — never a fabricated pass). No
 *    signing, no broadcast, no order-execution call (SPEC-BE §2.2): the
 *    preview is unsigned and simulated read-only.
 * 3. the NVDAon quote-unavailable branch check: an unadmitted asset must
 *    answer a 200 `BlockedReceipt` with `UNSUPPORTED_ASSET` naming
 *    alternatives.
 *
 * Fail-fast: RECTOR-supplied live variables (`COINGECKO_API_KEY`,
 * `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY`, `SOLANA_RPC_URL`) and the
 * taker (`FUNDED_TAKER_PUBLIC_ADDRESS` or its `SMOKE_TEST_TAKER_PUBLIC_ADDRESS`
 * fallback, wired by the launch shell) must be present — a missing one exits
 * with code 2 naming the variable, never printing a value.
 *
 * Evidence: `evidence/day-1/reliability-run-<date>.json` and
 * `evidence/day-1/e2e-run-<date>.json` (UTC date, via the shared writer).
 * Per-run records carry receiptId, contentHash, and timings — never provider
 * keys; the taker address reaches evidence only when it is the known public
 * smoke constant (permanent-zero incinerator).
 *
 * Exit codes: 0 pass (reliability ≥ 9/10 AND e2e), 1 verdict failure
 * (reliability target missed is stop-and-fix per PRD DoD #11), 2 missing
 * environment / server never ready.
 */
import { connect } from "node:net";

import { BlockedReceiptSchema } from "../src/lib/contracts/blocked";
import { PreviewSuccessSchema } from "../src/lib/contracts/preview";
import { ReceiptSchema, type Receipt } from "../src/lib/contracts/receipt";
import { checkpointNow, writeEvidence } from "./gates/lib";

/** Gate B smoke address (public, permanent-zero): the only taker recorded verbatim. */
export const KNOWN_SMOKE_TAKER = "1nc1nerator11111111111111111111111111111111";

export const RUN_COUNT = 10;
/** PRD DoD #11: ≥ 9 of 10 consecutive ok receipts when providers are healthy. */
export const PASS_OK_MINIMUM = 9;
export const INTER_RUN_SLEEP_MS = 15_000;
const DEFAULT_BASE_URL = "http://localhost:3000";
const SERVER_READY_TIMEOUT_MS = 120_000;
const SERVER_READY_POLL_MS = 1_000;
const REQUEST_TIMEOUT_MS = 90_000;
const COMPARISON_QUERY = "asset=NVDA&amountUsd=100&side=buy";
const NVDAON_QUERY = "asset=NVDAon&amountUsd=100&side=buy";

const REQUIRED_LIVE_ENV = Object.freeze([
  "COINGECKO_API_KEY",
  "ALPACA_API_KEY_ID",
  "ALPACA_API_SECRET_KEY",
  "SOLANA_RPC_URL",
]);

// ---------------------------------------------------------------------------
// Run records and the DoD #11 summarizer
// ---------------------------------------------------------------------------

export type RunOutcome = "ok" | "blocked" | "error";

/** Per-run record: ids and timings only — never provider keys or env values. */
export interface RunRecord {
  readonly index: number;
  readonly startedAtUtc: string;
  readonly durationMs: number;
  readonly httpStatus: number;
  readonly outcome: RunOutcome;
  readonly receiptId?: string;
  readonly contentHash?: string;
  readonly blockedReason?: string;
  readonly error?: string;
}

export interface Summary {
  readonly ok: number;
  readonly blocked: number;
  readonly errors: number;
  readonly verdict: "pass" | "fail";
}

export function summarize(results: readonly RunRecord[]): Summary {
  const ok = results.filter((run) => run.outcome === "ok").length;
  const blocked = results.filter((run) => run.outcome === "blocked").length;
  const errors = results.filter((run) => run.outcome === "error").length;
  return { ok, blocked, errors, verdict: ok >= PASS_OK_MINIMUM ? "pass" : "fail" };
}

// ---------------------------------------------------------------------------
// Response classification (fail-closed: only contract-valid shapes count)
// ---------------------------------------------------------------------------

type ReceiptClassification =
  | { outcome: "ok"; receiptId: string; contentHash: string; receipt: Receipt }
  | { outcome: "blocked"; blockedReason: string }
  | { outcome: "error"; error: string };

function classifyReceipt(httpStatus: number, body: unknown): ReceiptClassification {
  if (httpStatus !== 200) {
    return { outcome: "error", error: `http_${httpStatus}` };
  }
  const blocked = BlockedReceiptSchema.safeParse(body);
  if (blocked.success) {
    return { outcome: "blocked", blockedReason: blocked.data.reason };
  }
  const receipt = ReceiptSchema.safeParse(body);
  if (receipt.success) {
    return {
      outcome: "ok",
      receiptId: receipt.data.receiptId,
      contentHash: receipt.data.contentHash,
      receipt: receipt.data,
    };
  }
  return { outcome: "error", error: "unparsable_body" };
}

/** Run-record classification (ids and reasons only, no receipt body). */
export type RunClassification =
  | { outcome: "ok"; receiptId: string; contentHash: string }
  | { outcome: "blocked"; blockedReason: string }
  | { outcome: "error"; error: string };

/** Run-record form of the classification (ids and reasons, no receipt body). */
export function classifyReceiptBody(
  httpStatus: number,
  body: unknown,
): RunClassification {
  const classified = classifyReceipt(httpStatus, body);
  if (classified.outcome === "ok") {
    return {
      outcome: "ok",
      receiptId: classified.receiptId,
      contentHash: classified.contentHash,
    };
  }
  if (classified.outcome === "blocked") {
    return { outcome: "blocked", blockedReason: classified.blockedReason };
  }
  return { outcome: "error", error: classified.error };
}

export type TakerDisclosure = "public-smoke-constant" | "redacted";

/** The raw taker address reaches evidence only for the known public constant. */
export function takerDisclosure(address: string): { recorded: boolean; label: TakerDisclosure } {
  const recorded = address === KNOWN_SMOKE_TAKER;
  return { recorded, label: recorded ? "public-smoke-constant" : "redacted" };
}

// ---------------------------------------------------------------------------
// Funded-taker e2e classification
// ---------------------------------------------------------------------------

export type PreviewPhase = "simulated-ok" | "blocked-funds" | "failed" | "not-attempted";

export interface PreviewEvidence {
  readonly outcome: PreviewPhase;
  readonly httpStatus: number;
  readonly simulation?: { ok: boolean; logCount: number; diagnosticId: string };
  readonly blockedReason?: string;
  readonly error?: string;
  /** True only when the smoke taker's honest FUNDED_TAKER_INSUFFICIENT was expected. */
  readonly expectedUnderNoFundsRuling: boolean;
  /** True when the full simulated proof stays with Gate D's final demo taker. */
  readonly deferredToGateD: boolean;
}

/**
 * The e2e preview ruling: a success must have `simulation.ok === true`; the
 * smoke taker's `FUNDED_TAKER_INSUFFICIENT` block is the honest no-funds
 * outcome (recorded, deferred to Gate D); anything else is a failure.
 */
export function previewOutcome(
  httpStatus: number,
  body: unknown,
  takerFromSmokeFallback: boolean,
): PreviewEvidence {
  if (httpStatus !== 200) {
    const namedError =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : `http_${httpStatus}`;
    return {
      outcome: "failed",
      httpStatus,
      error: namedError,
      expectedUnderNoFundsRuling: false,
      deferredToGateD: false,
    };
  }
  const blocked = BlockedReceiptSchema.safeParse(body);
  if (blocked.success) {
    const funds = blocked.data.reason === "FUNDED_TAKER_INSUFFICIENT";
    return {
      outcome: funds ? "blocked-funds" : "failed",
      httpStatus,
      blockedReason: blocked.data.reason,
      expectedUnderNoFundsRuling: funds && takerFromSmokeFallback,
      deferredToGateD: funds && takerFromSmokeFallback,
    };
  }
  const success = PreviewSuccessSchema.safeParse(body);
  if (success.success) {
    if (!success.data.simulation.ok) {
      return {
        outcome: "failed",
        httpStatus,
        error: "simulation_not_ok",
        expectedUnderNoFundsRuling: false,
        deferredToGateD: false,
      };
    }
    return {
      outcome: "simulated-ok",
      httpStatus,
      simulation: {
        ok: true,
        logCount: success.data.simulation.logs.length,
        diagnosticId: success.data.simulation.diagnosticId,
      },
      expectedUnderNoFundsRuling: false,
      deferredToGateD: false,
    };
  }
  return {
    outcome: "failed",
    httpStatus,
    error: "unparsable_preview_response",
    expectedUnderNoFundsRuling: false,
    deferredToGateD: false,
  };
}

export interface NvdaonBranch {
  readonly httpStatus: number;
  readonly outcome: "unsupported-branch-ok" | "failed";
  readonly blockedReason?: string;
  readonly alternatives: readonly string[];
}

export function nvdaonOutcome(httpStatus: number, body: unknown): NvdaonBranch {
  const blocked = BlockedReceiptSchema.safeParse(body);
  const rawAlternatives =
    blocked.success && Array.isArray(blocked.data.detail.alternatives)
      ? blocked.data.detail.alternatives
      : [];
  const alternatives = rawAlternatives.filter((value): value is string => typeof value === "string");
  if (httpStatus === 200 && blocked.success && blocked.data.reason === "UNSUPPORTED_ASSET") {
    return {
      httpStatus,
      outcome: alternatives.length > 0 ? "unsupported-branch-ok" : "failed",
      blockedReason: "UNSUPPORTED_ASSET",
      alternatives,
    };
  }
  return { httpStatus, outcome: "failed", alternatives };
}

// ---------------------------------------------------------------------------
// Environment fail-fast (names only, never values)
// ---------------------------------------------------------------------------

export function missingLiveEnv(env: Record<string, string | undefined>): string[] {
  return REQUIRED_LIVE_ENV.filter(
    (name) => typeof env[name] !== "string" || (env[name] as string).length === 0,
  );
}

export interface TakerRef {
  readonly source: string;
  readonly address: string;
}

/**
 * `FUNDED_TAKER_PUBLIC_ADDRESS` when present, else the Gate B smoke address
 * (SPEC-BE §1 allows the accounts to coincide; the final demo-taker ask
 * stays Gate D/Task 59).
 */
export function takerFromEnv(env: Record<string, string | undefined>): TakerRef | null {
  const funded = env.FUNDED_TAKER_PUBLIC_ADDRESS;
  const smoke = env.SMOKE_TEST_TAKER_PUBLIC_ADDRESS;
  if (typeof funded === "string" && funded.length > 0) {
    // The brief's launch line names the smoke value FUNDED — report the
    // honest source when the two coincide (SPEC-BE §1 allows it).
    if (typeof smoke === "string" && funded === smoke) {
      return { source: "SMOKE_TEST_TAKER_PUBLIC_ADDRESS", address: funded };
    }
    return { source: "FUNDED_TAKER_PUBLIC_ADDRESS", address: funded };
  }
  if (typeof smoke === "string" && smoke.length > 0) {
    return { source: "SMOKE_TEST_TAKER_PUBLIC_ADDRESS", address: smoke };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Orchestration core (injected fetch/sleep/evidence dir; thin `main` wires live)
// ---------------------------------------------------------------------------

interface TimedJson {
  readonly httpStatus: number;
  readonly body: unknown;
  readonly durationMs: number;
  readonly fetchFailed: boolean;
}

async function timedJson(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit,
): Promise<TimedJson> {
  const startedMs = Date.now();
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), ...init });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { httpStatus: res.status, body, durationMs: Date.now() - startedMs, fetchFailed: false };
  } catch {
    return { httpStatus: 0, body: null, durationMs: Date.now() - startedMs, fetchFailed: true };
  }
}

function runRecord(index: number, startedAtUtc: string, fetched: TimedJson): RunRecord {
  const base = {
    index,
    startedAtUtc,
    durationMs: fetched.durationMs,
    httpStatus: fetched.httpStatus,
  };
  if (fetched.fetchFailed) {
    return { ...base, outcome: "error", error: "fetch_failed" };
  }
  return { ...base, ...classifyReceiptBody(fetched.httpStatus, fetched.body) };
}

export interface PreflightEvidence {
  readonly sufficient: boolean;
  readonly shortfall: { usdcBase: string; solLamports: string } | null;
  readonly requiredUsdcBase: string;
  readonly actualUsdcBase: string;
  readonly requiredSolLamports: string;
  readonly actualSolLamports: string;
  readonly ataExists: boolean;
  readonly slot: number;
  readonly checkedAt: string;
  readonly freshUntil: string;
  readonly assumptions: readonly string[];
}

/** §5.7 evidence fields; the raw taker address is deliberately not copied. */
function preflightEvidence(receipt: Receipt): PreflightEvidence | null {
  const record = receipt.preflight;
  if (record === null) {
    return null;
  }
  return {
    sufficient: record.sufficient,
    shortfall: record.shortfall ?? null,
    requiredUsdcBase: record.requiredUsdcBase,
    actualUsdcBase: record.actualUsdcBase,
    requiredSolLamports: record.requiredSolLamports,
    actualSolLamports: record.actualSolLamports,
    ataExists: record.ataExists,
    slot: record.slot,
    checkedAt: record.checkedAt,
    freshUntil: record.freshUntil,
    assumptions: record.assumptions,
  };
}

export interface E2EResult {
  readonly takerSource: string;
  readonly takerDisclosure: TakerDisclosure;
  readonly takerPublicAddress: string | null;
  readonly receipt: {
    readonly startedAtUtc: string;
    readonly durationMs: number;
    readonly httpStatus: number;
    readonly outcome: RunOutcome;
    readonly receiptId?: string;
    readonly contentHash?: string;
    readonly blockedReason?: string;
    readonly preflight: PreflightEvidence | null;
  };
  readonly preview: PreviewEvidence;
  readonly nvdaonBranch: NvdaonBranch;
  readonly verdict: "pass" | "fail";
}

async function runE2E(
  fetchImpl: typeof fetch,
  baseUrl: string,
  taker: TakerRef,
): Promise<E2EResult> {
  const disclosure = takerDisclosure(taker.address);
  const receiptQuery = `asset=NVDA&amountUsd=100&side=buy&taker=${encodeURIComponent(taker.address)}`;
  const startedAtUtc = new Date().toISOString();
  const fetched = await timedJson(fetchImpl, `${baseUrl}/api/receipt?${receiptQuery}`);
  const classified = fetched.fetchFailed
    ? ({ outcome: "error" } as const)
    : classifyReceipt(fetched.httpStatus, fetched.body);
  const receipt = {
    startedAtUtc,
    durationMs: fetched.durationMs,
    httpStatus: fetched.httpStatus,
    outcome: classified.outcome,
    ...(classified.outcome === "ok"
      ? {
          receiptId: classified.receiptId,
          contentHash: classified.contentHash,
          preflight: preflightEvidence(classified.receipt),
        }
      : {
          ...(classified.outcome === "blocked"
            ? { blockedReason: classified.blockedReason }
            : {}),
          preflight: null,
        }),
  };

  const preview: PreviewEvidence =
    classified.outcome === "ok"
      ? await (async () => {
          const previewFetch = await timedJson(fetchImpl, `${baseUrl}/api/preview`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ receiptId: classified.receiptId }),
          });
          // The smoke-fallback ruling is keyed on the ADDRESS (the known
          // permanent-zero constant), never on the env var name: the brief's
          // launch line names the smoke value FUNDED_TAKER_PUBLIC_ADDRESS.
          return previewOutcome(
            previewFetch.httpStatus,
            previewFetch.body,
            takerDisclosure(taker.address).recorded,
          );
        })()
      : {
          outcome: "not-attempted",
          httpStatus: 0,
          expectedUnderNoFundsRuling: false,
          deferredToGateD: false,
        };

  const nvdaonFetch = await timedJson(fetchImpl, `${baseUrl}/api/receipt?${NVDAON_QUERY}`);
  const nvdaonBranch = nvdaonOutcome(nvdaonFetch.httpStatus, nvdaonFetch.body);

  const e2ePass =
    receipt.outcome === "ok" &&
    (preview.outcome === "simulated-ok" ||
      (preview.outcome === "blocked-funds" && preview.expectedUnderNoFundsRuling)) &&
    nvdaonBranch.outcome === "unsupported-branch-ok";

  return {
    takerSource: taker.source,
    takerDisclosure: disclosure.label,
    takerPublicAddress: disclosure.recorded ? taker.address : null,
    receipt,
    preview,
    nvdaonBranch,
    verdict: e2ePass ? "pass" : "fail",
  };
}

export interface ReliabilityResult {
  readonly results: readonly RunRecord[];
  readonly summary: Summary;
  readonly e2e: E2EResult;
  readonly reliabilityPath: string;
  readonly e2ePath: string;
}

export interface ReliabilityOptions {
  readonly fetchImpl: typeof fetch;
  readonly taker: TakerRef;
  readonly baseUrl?: string;
  readonly spacingMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly evidenceDir?: string;
}

export async function runReliability(opts: ReliabilityOptions): Promise<ReliabilityResult> {
  const baseUrl = opts.baseUrl ?? DEFAULT_BASE_URL;
  const spacingMs = opts.spacingMs ?? INTER_RUN_SLEEP_MS;
  const sleep =
    opts.sleep ??
    ((ms: number) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, ms);
      return promise;
    });

  const results: RunRecord[] = [];
  for (let index = 1; index <= RUN_COUNT; index += 1) {
    const startedAtUtc = new Date().toISOString();
    const fetched = await timedJson(opts.fetchImpl, `${baseUrl}/api/receipt?${COMPARISON_QUERY}`);
    results.push(runRecord(index, startedAtUtc, fetched));
    if (index < RUN_COUNT) {
      await sleep(spacingMs);
    }
  }
  const summary = summarize(results);
  const e2e = await runE2E(opts.fetchImpl, baseUrl, opts.taker);

  const ranAt = checkpointNow();
  const reliabilityPath = await writeEvidence(
    "reliability-run",
    {
      run: "reliability",
      ranAt,
      target: { asset: "NVDA", amountUsd: 100, side: "buy", taker: "none (comparison runs)" },
      spacingMs,
      runs: results,
      summary,
    },
    { dir: opts.evidenceDir },
  );
  const e2ePath = await writeEvidence("e2e-run", { run: "e2e-funded-taker", ranAt, ...e2e }, {
    dir: opts.evidenceDir,
  });

  return { results, summary, e2e, reliabilityPath, e2ePath };
}

// ---------------------------------------------------------------------------
// CLI entry — live mode only; the real dev server holds the secret env
// ---------------------------------------------------------------------------

export function waitForServer(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const attempt = (): void => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      // The retry timer holds the process open: after a refused connect
      // no other handle is pending, and an unref'd timer would let the
      // loop drain — exiting 0 (PASS) before any run or evidence exists.
      setTimeout(attempt, SERVER_READY_POLL_MS);
    });
  };
  attempt();
  return promise;
}

function readyPort(baseUrl: string): number | null {
  try {
    const url = new URL(baseUrl);
    const port = url.port.length > 0 ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    return Number.isFinite(port) ? port : null;
  } catch {
    return null;
  }
}

export async function main(): Promise<number> {
  try {
    // The checkout's `.env` is a symlink into secret storage; loading is
    // optional (a missing file is fine) and values are never printed.
    process.loadEnvFile();
  } catch {
    // env-file-if-exists semantics; a missing live variable exits below.
  }
  const env = process.env as Record<string, string | undefined>;
  const missing = missingLiveEnv(env);
  const taker = takerFromEnv(env);
  if (missing.length > 0 || taker === null) {
    const names = [
      ...missing,
      ...(taker === null ? ["FUNDED_TAKER_PUBLIC_ADDRESS (or SMOKE_TEST_TAKER_PUBLIC_ADDRESS)"] : []),
    ];
    console.error(`live reliability run BLOCKED — missing environment variables: ${names.join(", ")}`);
    return 2;
  }

  const port = readyPort(DEFAULT_BASE_URL);
  if (port === null || !(await waitForServer(port, SERVER_READY_TIMEOUT_MS))) {
    console.error(`live reliability run BLOCKED — no dev server listening on ${DEFAULT_BASE_URL}`);
    return 2;
  }

  const result = await runReliability({ fetchImpl: fetch, taker });
  console.log(
    `reliability: ${result.summary.ok}/${result.results.length} ok, ` +
      `${result.summary.blocked} blocked, ${result.summary.errors} errors — verdict ${result.summary.verdict}`,
  );
  for (const record of result.results) {
    if (record.outcome !== "ok") {
      const cause = record.blockedReason ?? record.error ?? "unknown";
      console.log(`  run ${record.index}: ${record.outcome} (${cause})`);
    }
  }
  console.log(
    `e2e: receipt ${result.e2e.receipt.outcome}` +
      `${result.e2e.receipt.blockedReason === undefined ? "" : ` (${result.e2e.receipt.blockedReason})`}` +
      `, preview ${result.e2e.preview.outcome}` +
      `${result.e2e.preview.blockedReason === undefined ? "" : ` (${result.e2e.preview.blockedReason})`}` +
      `${result.e2e.preview.error === undefined ? "" : ` [${result.e2e.preview.error}]`}` +
      `, nvdaon ${result.e2e.nvdaonBranch.outcome} — verdict ${result.e2e.verdict}`,
  );
  console.log(`evidence: ${result.reliabilityPath}`);
  console.log(`evidence: ${result.e2ePath}`);
  return result.summary.verdict === "pass" && result.e2e.verdict === "pass" ? 0 : 1;
}

// CLI entry point; skipped when the module is imported (tests, tooling).
if (process.argv[1] !== undefined && process.argv[1].endsWith("reliability-run.ts")) {
  main()
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
