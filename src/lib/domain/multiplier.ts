/**
 * Multiplier dual-source gate (Task 18, SPEC-BE §3.3/§5.8, SS-20).
 *
 * Cross-checks the xStocks multiplier API against the on-chain Token-2022
 * Scaled UI Amount config before any quote math runs: the unit conversion
 * (SPEC-BE §5.2) is only as trustworthy as the multiplier both sources
 * report, so the sources must agree on the in-force value or the flow
 * blocks with `MULTIPLIER_CONFLICT` (SPEC-BE §4.1).
 *
 * Rules (SPEC-BE §5.8):
 *  - Either source unknown (`null`) is not agreement — the gate blocks.
 *    Per the Task 17 ruling, a bare `null` xStocks record means provider
 *    absence/failure only; a parsed record with no pending event is a
 *    normal no-event state, never a block.
 *  - In-force disagreement (`currentMultiplier` vs the on-chain scaled
 *    multiplier) blocks with an operator-resolvable diagnostic carrying
 *    both values, the reason, both activation times, source links, hashes.
 *  - History must be continuous: each row's `previousMultiplier` chains to
 *    the next-newer row's `multiplier`, and the newest row's `multiplier`
 *    must be the current in-force value — a gap means an unobserved change.
 *  - A pending change blocks inside the 15-minute pause window around its
 *    `activationDateTime` and never blocks outside it; pending values are
 *    display context otherwise. The API activation governs the window;
 *    the on-chain effective timestamp is used only when the API reports
 *    none (the observed fixture carries a differing RPC timestamp — that
 *    difference is evidence, never a conflict).
 *  - A pending non-routine or unknown-category change with no activation
 *    cannot have its required pause verified — fail closed. A pending
 *    routine `Dividend` without an activation stays display-only (§5.8
 *    bullet 1: pending future changes "do not block outside the pause
 *    window").
 *  - Cross-source pending-value disagreement (when the caller supplies the
 *    on-chain pending multiplier) is a conflict regardless of the window.
 *
 * Comparison is exact decimal-string equality after canonicalizing trailing
 * fraction zeros — never a float round-trip (units doctrine, SPEC-BE §5.2).
 *
 * Evidence (`MultiplierEvidence`, SPEC-BE §5.1/§5.8): both legs, history
 * continuity, the pause window, the conflict diagnostic, per-source
 * verification records and content hashes. A leg that could not be read is
 * recorded as `"unknown"` in the evidence (never a best-effort number) and
 * its verification record carries `state: "unknown"`. `observedSlot` is
 * `null` when the caller's mint read did not capture the RPC slot (Task 16's
 * `MintExtensionState` carries no slot — recorded variance, see
 * task-18-report.md).
 *
 * Pure and synchronous: every input is already fetched; this module never
 * performs I/O, so the preview-time re-read (§5.8) stays the caller's job.
 */

import { createHash } from "node:crypto";

import type {
  MultiplierEvidence,
  MultiplierReason,
  VerificationRecord,
} from "../contracts/entities";
import type { XstocksMultiplier, XstocksMultiplierHistoryRow } from "../providers/xstocks";

/** Pause half-width around `activationDateTime` (SPEC-BE §3.3/§5.8). */
export const MULTIPLIER_PAUSE_MINUTES = 15;

/** Formula version stamped on every verification record and hash this gate emits. */
export const MULTIPLIER_FORMULA_VERSION = "multiplier-gate@1";

const PAUSE_MS = MULTIPLIER_PAUSE_MINUTES * 60_000;

/** Evidence value for a leg that could not be read (never a fabricated number). */
const UNKNOWN = "unknown";

export interface MultiplierGateInput {
  /** xStocks API record; `null` is provider absence/failure only (Task 17 ruling). */
  xstocks: XstocksMultiplier | null;
  /** xStocks history rows (any order; sorted by activation internally). */
  history: XstocksMultiplierHistoryRow[];
  /** On-chain in-force Scaled UI multiplier; `null` is an unread/unknown mint. */
  onchainScaled: string | null;
  /** Evaluation clock (ms epoch). */
  nowMs: number;
  /** xStocks symbol for provenance identifiers (e.g. "NVDAx"). */
  symbol?: string;
  /** Token mint for provenance identifiers. */
  mint?: string;
  /** On-chain pending multiplier (`scaledUiAmountConfig.newMultiplier`). */
  onchainNewScaled?: string | null;
  /** On-chain pending activation, epoch seconds (0/null = unset sentinel). */
  onchainEffectiveTimestampSec?: number | null;
  /** RPC slot of the on-chain read; `null` when the caller did not capture it. */
  onchainSlot?: number | null;
  /** When the on-chain read was observed; defaults to `nowMs`. */
  onchainObservedAtMs?: number;
  /** When the xStocks record was observed; defaults to `nowMs`. */
  xstocksObservedAtMs?: number;
}

/** Operator-resolvable block diagnostic (SPEC-BE §5.8): both values, reasons, times, links, hashes. */
export interface MultiplierGateDiagnostic {
  apiValue: string | null;
  onchainValue: string | null;
  reason: MultiplierReason | null;
  activationDateTime: string | null;
  onchainActivationDateTime: string | null;
  sources: string[];
  hashes: Record<string, string>;
  explanation: string;
}

export type MultiplierGateResult =
  | { status: "pass"; evidence: MultiplierEvidence }
  | {
      status: "blocked";
      evidence: MultiplierEvidence;
      blockReason: "MULTIPLIER_CONFLICT";
      diagnostic: MultiplierGateDiagnostic;
    };

// ---------------------------------------------------------------------------
// Exact decimal comparison
// ---------------------------------------------------------------------------

/**
 * Canonical decimal form: trimmed, trailing fraction zeros stripped
 * (`"1.0500"` → `"1.05"`, `"1.0"` → `"1"`). Non-decimal input is returned
 * verbatim so a malformed value can only fail the comparison, never pass it.
 */
export function normalizeDecimalString(raw: string): string {
  const s = raw.trim();
  if (!/^[+-]?\d+(?:\.\d*)?$/.test(s)) return s;
  const sign = s.startsWith("-") ? "-" : "";
  const unsigned = s.replace(/^[+-]/, "");
  const [intPart, fracPart = ""] = unsigned.split(".");
  const frac = fracPart.replace(/0+$/, "");
  return `${sign}${intPart}${frac ? `.${frac}` : ""}`;
}

function decimalsAgree(a: string, b: string): boolean {
  return normalizeDecimalString(a) === normalizeDecimalString(b);
}

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

/** Second-precision UTC ISO (the schema's datetime form; pause windows are minute-scale). */
function isoFromMs(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : isoFromMs(ms);
}

function parseIsoToMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

/** SPL `newMultiplierEffectiveTimestamp` is epoch seconds; 0 is the unset sentinel. */
function parseEpochSecondsToMs(sec: number | null | undefined): number | null {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec <= 0) return null;
  return sec * 1000;
}

// ---------------------------------------------------------------------------
// History continuity
// ---------------------------------------------------------------------------

function evaluateHistory(
  rows: XstocksMultiplierHistoryRow[],
  currentMultiplier: string | null,
): { previousMultiplier: string | null; continuous: boolean } {
  const newest = rows.length > 0 ? rows[rows.length - 1] : undefined;
  const previousMultiplier = newest ? newest.previousMultiplier : null;
  for (let i = 1; i < rows.length; i++) {
    if (!decimalsAgree(rows[i].previousMultiplier, rows[i - 1].multiplier)) {
      return { previousMultiplier, continuous: false };
    }
  }
  // The newest recorded change must be the value now in force; otherwise a
  // change happened that history does not cover.
  if (
    newest &&
    currentMultiplier !== null &&
    !decimalsAgree(newest.multiplier, currentMultiplier)
  ) {
    return { previousMultiplier, continuous: false };
  }
  return { previousMultiplier, continuous: true };
}

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

function sha256Of(value: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

const ONCHAIN_ENDPOINT = "getAccountInfo(mint, jsonParsed)";

/**
 * The on-chain leg's observed payload. Hashed twice (the source record's
 * `responseHash` and `hashes.onchain`), so both stay identical by construction.
 */
function onchainObservation(input: MultiplierGateInput) {
  return {
    multiplier: input.onchainScaled,
    newMultiplier: input.onchainNewScaled ?? null,
    newMultiplierEffectiveTimestamp: input.onchainEffectiveTimestampSec ?? null,
  };
}

function buildSources(input: MultiplierGateInput): [VerificationRecord, VerificationRecord] {
  const xstocksAt = isoFromMs(input.xstocksObservedAtMs ?? input.nowMs);
  const onchainAt = isoFromMs(input.onchainObservedAtMs ?? input.nowMs);
  const xstocks: VerificationRecord = {
    provider: "xstocks",
    // SS-20: the case-sensitive query is part of the request contract.
    endpoint: `public/assets/${input.symbol ?? UNKNOWN}/multiplier?network=Solana`,
    state: input.xstocks ? "verified" : "unknown",
    identifiers: {
      ...(input.symbol ? { symbol: input.symbol } : {}),
      ...(input.mint ? { mint: input.mint } : {}),
      network: "Solana",
    },
    responseHash: sha256Of(input.xstocks ?? null),
    formulaVersion: MULTIPLIER_FORMULA_VERSION,
    observedAt: xstocksAt,
    fetchedAt: xstocksAt,
  };
  const slot = input.onchainSlot;
  const onchain: VerificationRecord = {
    provider: "solana_rpc",
    endpoint: ONCHAIN_ENDPOINT,
    state: input.onchainScaled ? "verified" : "unknown",
    identifiers: {
      ...(input.mint ? { mint: input.mint } : {}),
      ...(slot !== null && slot !== undefined ? { slot: String(slot) } : {}),
    },
    responseHash: sha256Of(onchainObservation(input)),
    formulaVersion: MULTIPLIER_FORMULA_VERSION,
    observedAt: onchainAt,
    fetchedAt: onchainAt,
  };
  return [xstocks, onchain];
}

// ---------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------

export function evaluateMultiplier(input: MultiplierGateInput): MultiplierGateResult {
  const xstocks = input.xstocks;
  const onchainScaled = input.onchainScaled;

  const sources = buildSources(input);
  const hashes: Record<string, string> = {
    api: sha256Of(xstocks ?? null),
    onchain: sha256Of(onchainObservation(input)),
  };
  const apiValue = xstocks ? xstocks.currentMultiplier : null;
  const onchainValue = onchainScaled;
  const reason: MultiplierReason | null = xstocks ? xstocks.reason : null;
  const activationDateTime = xstocks ? xstocks.activationDateTime : null;
  const onchainActivationDateTime = isoOrNull(
    parseEpochSecondsToMs(input.onchainEffectiveTimestampSec),
  );

  const historyRows = [...input.history].sort(
    (a, b) => (parseIsoToMs(a.activationDateTime) ?? 0) - (parseIsoToMs(b.activationDateTime) ?? 0),
  );
  const history = evaluateHistory(historyRows, apiValue);

  // The API activation governs the window; the on-chain effective timestamp
  // is the fallback when the API reports none (see module doc comment).
  const windowMs =
    parseIsoToMs(activationDateTime) ?? parseEpochSecondsToMs(input.onchainEffectiveTimestampSec);
  const pauseWindow = {
    startsAt: isoOrNull(windowMs === null ? null : windowMs - PAUSE_MS),
    endsAt: isoOrNull(windowMs === null ? null : windowMs + PAUSE_MS),
  };

  const pendingValue = xstocks ? xstocks.newMultiplier : null;
  const hasPendingEvent = pendingValue !== null || windowMs !== null;
  const insidePause =
    windowMs !== null && input.nowMs >= windowMs - PAUSE_MS && input.nowMs <= windowMs + PAUSE_MS;
  const pauseUnverifiable =
    hasPendingEvent && windowMs === null && (reason === null || reason !== "Dividend");
  const pendingCrossConflict =
    pendingValue !== null &&
    input.onchainNewScaled !== null &&
    input.onchainNewScaled !== undefined &&
    !decimalsAgree(pendingValue, input.onchainNewScaled);

  const evidence: MultiplierEvidence = {
    api: {
      currentMultiplier: apiValue ?? UNKNOWN,
      newMultiplier: pendingValue,
      activationDateTime,
      reason,
      observedAt: sources[0].observedAt,
    },
    onchain: {
      multiplier: onchainValue ?? UNKNOWN,
      newMultiplier: input.onchainNewScaled ?? null,
      newMultiplierEffectiveAt: onchainActivationDateTime,
      observedSlot: input.onchainSlot ?? null,
      observedAt: sources[1].observedAt,
    },
    history: { previousMultiplier: history.previousMultiplier, continuous: history.continuous },
    pauseWindow,
    conflict: { hasConflict: false, diagnostic: "" },
    sources,
    hashes,
  };

  const diagnosticBase = {
    apiValue,
    onchainValue,
    reason,
    activationDateTime,
    onchainActivationDateTime,
    sources: sources.map((s) => s.endpoint),
    hashes,
  };

  const block = (explanation: string): MultiplierGateResult => {
    evidence.conflict = { hasConflict: true, diagnostic: explanation };
    return {
      status: "blocked",
      evidence,
      blockReason: "MULTIPLIER_CONFLICT",
      diagnostic: { ...diagnosticBase, explanation },
    };
  };

  // Unknown on either side is not agreement (SPEC-BE §5.8); a bare `null`
  // xStocks record is provider absence only (Task 17 ruling).
  if (!xstocks) {
    return block(
      "xStocks multiplier record is absent (provider returned null): dual-source agreement cannot be established.",
    );
  }
  if (!onchainScaled) {
    return block(
      "On-chain scaled multiplier is unknown (the mint read returned null): dual-source agreement cannot be established.",
    );
  }
  if (!decimalsAgree(xstocks.currentMultiplier, onchainScaled)) {
    return block(
      `In-force multipliers disagree: xStocks reports ${xstocks.currentMultiplier}, the on-chain Scaled UI config reports ${onchainScaled}.`,
    );
  }
  if (pendingCrossConflict) {
    return block(
      `Pending multiplier change disagrees across sources: xStocks reports ${pendingValue}, the on-chain Scaled UI config reports ${input.onchainNewScaled}.`,
    );
  }
  if (!history.continuous) {
    return block(
      "Multiplier history is discontinuous: a recorded change does not chain to the next value, so an unobserved multiplier change cannot be ruled out.",
    );
  }
  if (pauseUnverifiable) {
    return block(
      `Pending ${reason ?? "unknown-category"} multiplier change has no activation time; the required ${MULTIPLIER_PAUSE_MINUTES}-minute pause cannot be verified.`,
    );
  }
  if (insidePause) {
    return block(
      `Inside the ${MULTIPLIER_PAUSE_MINUTES}-minute pause around the pending change's activation (${pauseWindow.startsAt} to ${pauseWindow.endsAt}).`,
    );
  }

  return { status: "pass", evidence };
}
