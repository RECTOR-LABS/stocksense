/**
 * Funded-taker preflight (SPEC-BE §5.7): verifies the demo taker actually
 * holds the USDC input plus a $1 design buffer, and enough SOL to cover the
 * signature fee, the prioritization estimate, ATA-creation rent when the USDC
 * associated token account is missing, and a small margin. The result is
 * data — `{ pass, record, blocked? }` — never a decision: only
 * `POST /api/preview` blocks on it, while `GET /api/receipt` records it as
 * `{ ...record, sufficient: false, shortfall }` (educational-comparison rule,
 * SPEC-BE §7). Every balance read is a query through the Task-16 client; no
 * code path here signs, broadcasts, or touches devnet (SPEC-BE §2.2).
 *
 * Transport failures (`ProviderUnavailableError` from the client) propagate:
 * a provider outage is transport, not a domain block (SPEC-BE §6), and the
 * API layer maps it. A Jupiter `errorCode` (1/2) from an empty-transaction
 * `/order` is surfaced by the preview composition (Task 26); the preflight
 * itself never calls Jupiter, so its blocked detail never carries one.
 */
import type { BlockedReason } from "../contracts/blocked";
import type { PreflightRecord } from "../contracts/entities";
import type { SolanaClient } from "../providers/solana";
import { redactAddress } from "../store/receipt-store";
import { COPY_DECK } from "../copy/blocked-copy";
import { convertAmountUsdToUsdcBase } from "./arithmetic";

/** $1 design buffer in USDC base units (SPEC-BE §5.7, matching Gate B's formula). */
const USDC_BUFFER_BASE = BigInt(1_000_000);

/** Design margin over the exact fee-and-rent requirement, in lamports. */
const SOL_MARGIN_LAMPORTS = 10_000;

/**
 * Labelled design assumption for a 165-byte classic SPL token account, used
 * only if the client reports a missing ATA without a measured rent figure;
 * the live `rentLamportsNeeded` figure is always preferred.
 */
const ATA_RENT_LAMPORTS_ASSUMPTION = 2_072_800;

/** Freshness window (SPEC-BE §5.7): a stale preflight is re-run, never reused. */
const FRESH_MS = 30_000;

export interface PreflightInput {
  taker: string;
  amountUsd: number;
  solana: SolanaClient;
  /** Task 23's `externalFeeLamports(res)` estimate: signature + prioritization. */
  externalFeeLamports: number;
  /** SOL spot price in USD; used only for the labelled display assumption. */
  solUsd: number;
  /** Wall clock; the caller passes it so the freshness window is deterministic. */
  nowMs: number;
}

/** The blocked detail's balance fields, raw base units and lamports as strings. */
export interface PreflightBlockedDetail {
  actualUsdc: string;
  requiredUsdc: string;
  actualSolLamports: string;
  requiredSolLamports: string;
  /**
   * Reserved for the preview composition: Jupiter's provider `errorCode` from
   * an empty-transaction /order (codes 1/2, SPEC-BE §5.7). `runPreflight`
   * never sets it — the preflight reads balances, not Jupiter.
   */
  jupiterErrorCode?: number;
}

export type PreflightResult =
  | { pass: true; record: PreflightRecord }
  | {
      pass: false;
      record: PreflightRecord;
      blocked: {
        reason: Extract<BlockedReason, "FUNDED_TAKER_INSUFFICIENT">;
        explanation: string;
        safeNextAction: string;
        detail: PreflightBlockedDetail;
      };
    };

/**
 * True while the record's freshness window holds; a stale (or malformed)
 * preflight fails closed so the caller re-runs it — records are never reused
 * across requests (SPEC-BE §5.7, Task 26).
 */
export function assertPreflightFresh(record: PreflightRecord, nowMs: number): boolean {
  return Date.parse(record.freshUntil) >= nowMs;
}

export async function runPreflight(input: PreflightInput): Promise<PreflightResult> {
  const [balance, actualSolLamports, slot] = await Promise.all([
    input.solana.getUsdcAtaBalance(input.taker),
    input.solana.getSolLamports(input.taker),
    input.solana.getBlockHeight(),
  ]);

  // Required USDC = input + $1 buffer, exact integer base units (no floats).
  const requiredUsdcBase = (
    BigInt(convertAmountUsdToUsdcBase(input.amountUsd)) + USDC_BUFFER_BASE
  ).toString();

  // Required SOL = external fee + ATA-creation rent (when missing) + margin.
  // The live rent-exemption figure wins; the constant is the labelled
  // fallback assumption for a missing-ATA read without a measurement.
  const rentLamports = balance.exists
    ? 0
    : (balance.rentLamportsNeeded ?? ATA_RENT_LAMPORTS_ASSUMPTION);
  const requiredSolLamports = input.externalFeeLamports + rentLamports + SOL_MARGIN_LAMPORTS;

  const usdcShort = BigInt(balance.baseUnits) < BigInt(requiredUsdcBase);
  const solShort = actualSolLamports < requiredSolLamports;
  const sufficient = !usdcShort && !solShort;

  const checkedAt = new Date(input.nowMs).toISOString();
  const record: PreflightRecord = {
    sufficient,
    taker: redactAddress(input.taker),
    // The raw public address is display data for the /preview screen; the
    // salted hash above is for logs and diagnostics (SPEC-BE §10).
    displayTaker: input.taker,
    requiredUsdcBase,
    actualUsdcBase: balance.baseUnits,
    requiredSolLamports: String(requiredSolLamports),
    actualSolLamports: String(actualSolLamports),
    ataExists: balance.exists,
    slot,
    checkedAt,
    freshUntil: new Date(input.nowMs + FRESH_MS).toISOString(),
    assumptions: [
      `required USDC = input + $1.00 design buffer (${USDC_BUFFER_BASE.toString()} base units)`,
      `required SOL = ${input.externalFeeLamports} lamports external fee + ${rentLamports} lamports ATA rent (${balance.exists ? "account exists" : "creation required"}) + ${SOL_MARGIN_LAMPORTS} lamports margin`,
      `external fee priced at ${((input.externalFeeLamports / 1e9) * input.solUsd).toFixed(2)} USD at ${input.solUsd} USD per SOL (display only; requirements enforced in lamports)`,
    ],
  };

  if (sufficient) return { pass: true, record };

  const deck = COPY_DECK.FUNDED_TAKER_INSUFFICIENT;
  return {
    pass: false,
    record: {
      ...record,
      sufficient: false,
      shortfall: {
        usdcBase: usdcShort ? (BigInt(requiredUsdcBase) - BigInt(balance.baseUnits)).toString() : "0",
        solLamports: solShort ? String(requiredSolLamports - actualSolLamports) : "0",
      },
    },
    blocked: {
      reason: "FUNDED_TAKER_INSUFFICIENT",
      explanation: `${deck.whatFailed} ${deck.whyItMatters}`,
      safeNextAction: deck.safeNextAction,
      detail: {
        actualUsdc: balance.baseUnits,
        requiredUsdc: requiredUsdcBase,
        actualSolLamports: String(actualSolLamports),
        requiredSolLamports: String(requiredSolLamports),
      },
    },
  };
}
