/**
 * Task 20 — TSLA catalogue-entry gate (`pnpm gate:e --symbol TSLA`).
 *
 * Orchestrates the SPEC-BE §2.3 per-asset admission evaluation for one
 * catalogue symbol through the Task 9 shared helper
 * (`scripts/gates/gate-result.ts`), which remains the only writer of any
 * gate-result file:
 *
 * 1. live mode (default) captures the §9.3 source evidence —
 *    `onchain.json` through the read-only Solana RPC path and
 *    `multiplier.json` through the SS-20 xStocks path — refreshing the
 *    committed files before evaluation;
 * 2. assembles the five admission checks (identity, routeCoverage,
 *    tradeFreshness from the committed gate A evidence produced by Task 4's
 *    check functions; onchainExtensions, multiplierContract from the §9.3
 *    files) via `assembleGateResult`;
 * 3. writes `evidence/catalogue/<symbol>/gate-result.json` via the shared
 *    writer and regenerates `src/lib/config/evidence.generated.ts`, the
 *    module `loadSupportedAssets` (Task 10) admits assets through.
 *
 * The gate A route/trade facts are consumed as committed evidence — this
 * script never re-quotes Jupiter (one comparison quote per flow, SPEC-FE §9)
 * and never re-verifies pools; a re-run of Gate A itself (`pnpm gate:a`)
 * refreshes them under the bounded re-roll ruling. `--offline` skips the
 * live captures and requires an evidence root outside the live tree, so a
 * fixture run can never overwrite live admission records with stale §9.3
 * evidence.
 *
 * Exit codes: 0 admission, 1 not admitted / missing evidence / usage.
 * No signing, no broadcast, no devnet (SPEC-BE §2.2): the captures are
 * read-only public-key reads, and the xStocks calls are keyless.
 */
import { join, resolve, sep } from "node:path";

import {
  assembleGateResult,
  captureMultiplierEvidence,
  captureOnchainEvidence,
  GateEvidenceMissing,
  regenerateEvidenceModule,
  writeGateResult,
  type GateResult,
} from "./gates/gate-result";

const LIVE_EVIDENCE_ROOT = join("evidence");
const LIVE_SRC_ROOT = join("src");

export interface GateERun {
  result: GateResult;
  gateResultPath: string;
  /** §9.3 onchain.json path when the live captures ran, else null. */
  onchainPath: string | null;
  /** §9.3 multiplier.json path when the live captures ran, else null. */
  multiplierPath: string | null;
  evidenceModulePath: string;
}

export interface RunGateEOptions {
  /** Evidence tree root; defaults to the live `evidence/`. */
  evidenceRoot?: string;
  /** Source root for the regenerated evidence module; defaults to `src/`. */
  srcRoot?: string;
  /** Run the live §9.3 captures first (default true); `false` is offline. */
  captures?: boolean;
  /** RPC endpoint passthrough; defaults to SOLANA_RPC_URL. Never printed or recorded. */
  rpcUrl?: string;
  /** xStocks base passthrough (tests); defaults to the confirmed production base. */
  xstocksBaseUrl?: string;
  /** Capture transport passthrough (tests). */
  fetchImpl?: typeof fetch;
  /** Evaluation clock; defaults to now (tests freeze it). */
  now?: Date;
}

/** True when `candidate` resolves inside the live `evidence/` tree. */
function isInsideLiveEvidenceTree(candidate: string): boolean {
  const liveAbs = resolve(LIVE_EVIDENCE_ROOT);
  const candidateAbs = resolve(candidate);
  return candidateAbs === liveAbs || candidateAbs.startsWith(liveAbs + sep);
}

/**
 * Runs the catalogue-entry gate for one symbol: optional live §9.3 captures,
 * five-check assembly through the shared helper, gate-result write, and
 * evidence-module regeneration. Throws `GateEvidenceMissing` when admission
 * cannot even be evaluated (gate A evidence or §9.3 files absent in offline
 * mode) — the CLI turns that into exit 1 with the run-gate-A-first message.
 */
export async function runGateE(symbol: string, opts: RunGateEOptions = {}): Promise<GateERun> {
  const sym = symbol.toUpperCase();
  const root = opts.evidenceRoot ?? LIVE_EVIDENCE_ROOT;
  const srcRoot = opts.srcRoot ?? LIVE_SRC_ROOT;
  const captures = opts.captures !== false;
  const dir = join(root, "catalogue", sym.toLowerCase());

  if (!captures && isInsideLiveEvidenceTree(root)) {
    throw new Error(
      `offline runs must not write into the live evidence tree (${resolve(root)} is inside ${resolve(LIVE_EVIDENCE_ROOT)}) — pass an evidence-root outside it`,
    );
  }

  let onchainPath: string | null = null;
  let multiplierPath: string | null = null;
  if (captures) {
    await captureOnchainEvidence(sym, {
      evidenceRoot: root,
      rpcUrl: opts.rpcUrl,
      fetchImpl: opts.fetchImpl,
      now: opts.now,
    });
    await captureMultiplierEvidence(sym, {
      evidenceRoot: root,
      baseUrl: opts.xstocksBaseUrl,
      fetchImpl: opts.fetchImpl,
      now: opts.now,
    });
    onchainPath = join(dir, "onchain.json");
    multiplierPath = join(dir, "multiplier.json");
  }

  const result = await assembleGateResult(sym, { evidenceRoot: root, now: opts.now });
  const written = await writeGateResult(sym, result, { dir });
  const evidenceModulePath = await regenerateEvidenceModule({ evidenceRoot: root, srcRoot });
  return { result: written, gateResultPath: join(dir, "gate-result.json"), onchainPath, multiplierPath, evidenceModulePath };
}

export interface GateECliOptions {
  symbol: string;
  offline: boolean;
  evidenceRoot?: string;
  srcRoot?: string;
}

export function parseGateEArgs(argv: string[]): GateECliOptions {
  let symbol: string | undefined;
  let offline = false;
  let evidenceRoot: string | undefined;
  let srcRoot: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--symbol") {
      symbol = argv[i + 1];
      if (symbol === undefined) throw new Error("--symbol requires a value");
      i += 1;
    } else if (arg === "--offline") {
      offline = true;
    } else if (arg === "--evidence-root") {
      evidenceRoot = argv[i + 1];
      if (evidenceRoot === undefined) throw new Error("--evidence-root requires a value");
      i += 1;
    } else if (arg === "--src-root") {
      srcRoot = argv[i + 1];
      if (srcRoot === undefined) throw new Error("--src-root requires a value");
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (symbol === undefined) {
    throw new Error("usage: pnpm gate:e --symbol <SYM> [--offline --evidence-root <dir> --src-root <dir>]");
  }
  return { symbol: symbol.toUpperCase(), offline, evidenceRoot, srcRoot };
}

export async function main(argv: string[]): Promise<number> {
  // env-file-if-exists: `.env` is a symlink into secret storage; values are
  // never printed (SOLANA_RPC_URL is consumed by the live captures only).
  try {
    process.loadEnvFile();
  } catch {
    // no .env — live captures fail fast below naming the variable
  }
  let cli: GateECliOptions;
  try {
    cli = parseGateEArgs(argv);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
  try {
    const run = await runGateE(cli.symbol, {
      evidenceRoot: cli.evidenceRoot,
      srcRoot: cli.srcRoot,
      captures: !cli.offline,
    });
    console.log(`gate result: ${run.gateResultPath}`);
    if (run.onchainPath !== null) console.log(`onchain evidence: ${run.onchainPath}`);
    if (run.multiplierPath !== null) console.log(`multiplier evidence: ${run.multiplierPath}`);
    console.log(`evidence module regenerated: ${run.evidenceModulePath}`);
    console.log(
      `${run.result.symbol} admission ${run.result.pass ? "PASS" : "FAIL"} — ${Object.entries(run.result.checks)
        .map(([name, ok]) => `${name}=${ok ? "pass" : "fail"}`)
        .join(", ")}`,
    );
    for (const note of run.result.notes) console.log(`note: ${note}`);
    return run.result.pass ? 0 : 1;
  } catch (err) {
    if (err instanceof GateEvidenceMissing) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
}

// CLI entry point; skipped when the module is imported (tests, tooling).
if (process.argv[1] !== undefined && process.argv[1].endsWith("gate-e-catalogue-entry.ts")) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
