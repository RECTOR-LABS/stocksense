/**
 * Evidence-gated catalogue configuration (Task 10, SPEC-BE §2.3).
 *
 * `loadSupportedAssets` maps the `ASSET_CATALOGUE` env variable to admitted
 * assets. Admission is evidence-bound: a symbol is admitted iff its
 * gate-result record parses with `pass: true`, read preferably from the
 * bundled generated module (`EVIDENCE.supportedAssets`, written by the Task 9
 * generator so the serverless bundle needs no fs access) and otherwise from
 * the local evidence tree (`evidence/catalogue/<symbol>/gate-result.json`,
 * the local-dev fallback). Anything else — missing, unparsable, `pass:false`,
 * or a record for a different symbol — excludes the symbol as
 * never-configured: downstream the judge path answers `UNSUPPORTED_ASSET`
 * (SPEC-BE §2.3, fail closed). This module only reads; the only writer of a
 * gate-result is `scripts/gates/gate-result.ts`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { EnvConfigError, loadEnv, type Env } from "./env";
import { EVIDENCE, type GeneratedEvidence, type SupportedAsset } from "./evidence.generated";

/** Ticker symbol shape (upper-case alphanumerics, 1–10 chars). */
const SYMBOL_PATTERN = /^[A-Z][A-Z0-9]{0,9}$/;

/**
 * The admission-relevant projection of a `gate-result.json`. `pass` is the
 * literal `true` so a `pass:false` record never parses as admissible.
 */
const GateResultAdmissionSchema = z.object({
  symbol: z.string(),
  rwaId: z.string(),
  xstocksMint: z.string(),
  ondoVariantId: z.string().optional(),
  pass: z.literal(true),
  verifiedAt: z.string(),
});

/**
 * Splits the `ASSET_CATALOGUE` CSV into symbols: trimmed, deduplicated in
 * order. A malformed entry throws naming `ASSET_CATALOGUE` and the entry
 * position — the value itself is never echoed (a swapped-in secret must not
 * reach an error message).
 */
function parseAssetCatalogue(csv: string): string[] {
  const entries = csv.split(",").map((entry) => entry.trim());
  const symbols: string[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry === "") {
      continue;
    }
    if (!SYMBOL_PATTERN.test(entry)) {
      throw new EnvConfigError(
        `ASSET_CATALOGUE entry ${index + 1} is not a valid ticker symbol (value withheld)`,
      );
    }
    if (!symbols.includes(entry)) {
      symbols.push(entry);
    }
  }
  return symbols;
}

/**
 * Reads `evidence/catalogue/<symbol>/gate-result.json` and returns the
 * admission entry, or null when the file is missing, unreadable, unparsable,
 * schema-invalid, `pass:false`, or records a different symbol.
 */
function readGateResultAdmission(path: string, symbol: string): SupportedAsset | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = GateResultAdmissionSchema.safeParse(parsed);
  if (!result.success || result.data.symbol !== symbol) {
    return null;
  }
  return {
    symbol: result.data.symbol,
    rwaId: result.data.rwaId,
    xstocksMint: result.data.xstocksMint,
    ondoVariantId: result.data.ondoVariantId,
    admittedAt: result.data.verifiedAt,
  };
}

export interface LoadSupportedAssetsOptions {
  /** Defaults to `loadEnv()`. */
  env?: Env;
  /** Defaults to the bundled `EVIDENCE` module. */
  evidence?: GeneratedEvidence;
  /** Root containing `evidence/catalogue/`; defaults to `process.cwd()`. */
  evidenceRoot?: string;
}

/**
 * The admitted catalogue assets (SPEC-BE §2.3): every `ASSET_CATALOGUE`
 * symbol whose gate-result evidence says `pass: true`, bundled evidence
 * preferred over the fs fallback. A catalogue symbol without passing
 * evidence is never-configured and silently excluded — it is configuration,
 * not an error; the pipeline answers `UNSUPPORTED_ASSET` for it.
 */
export function loadSupportedAssets(options: LoadSupportedAssetsOptions = {}): SupportedAsset[] {
  const env = options.env ?? loadEnv();
  const evidence = options.evidence ?? EVIDENCE;
  const evidenceRoot = options.evidenceRoot ?? process.cwd();

  const assets: SupportedAsset[] = [];
  for (const symbol of parseAssetCatalogue(env.ASSET_CATALOGUE)) {
    const generated = evidence.supportedAssets.find((asset) => asset.symbol === symbol);
    if (generated) {
      assets.push(generated);
      continue;
    }
    const fromDisk = readGateResultAdmission(
      join(evidenceRoot, "evidence", "catalogue", symbol.toLowerCase(), "gate-result.json"),
      symbol,
    );
    if (fromDisk) {
      assets.push(fromDisk);
    }
  }
  return assets;
}
