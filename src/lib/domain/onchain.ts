/**
 * Onchain pause and hook gate (Task 19, SPEC-BE §5.8/§7).
 *
 * Pause authority: the mint's on-chain `pausableConfig.paused` is
 * authoritative over every issuer market flag — `paused=true` blocks with
 * `ONCHAIN_PAUSED` regardless of issuer state (§4.1), and an unreadable
 * pause state fails closed the same way (§5.8: unknown is never invented).
 *
 * Hook authority: a rejection attributable to an *enforced* transfer hook —
 * the caller's simulation came back `ok: false` with the hook program id in
 * the error — blocks with `TRANSFER_HOOK_FAILED`. Without a simulation there
 * is no hook evidence, so there is never a hook block.
 *
 * Issuer display context: the halt trio (`isMarketTradingHalted`,
 * `isAtomicTradingHalted`, `allowedOperations`) never blocks. A primary
 * market halt with on-chain unpaused yields a *warning* outside REGULAR
 * hours only (§7: "warning outside regular hours"); during REGULAR it is
 * neither warning nor block.
 */

import type { OnchainPauseEvidence } from "../contracts/entities";
import type { SessionState } from "../contracts/session";
import type { MintExtensionState } from "../providers/solana";
import type { XstocksIssuerStatus } from "../providers/xstocks";

/** Block reasons this gate emits; both are canonical §4.1 enum values. */
export type OnchainBlockReason = "ONCHAIN_PAUSED" | "TRANSFER_HOOK_FAILED";

export interface OnchainGateBlock {
  reason: OnchainBlockReason;
  explanation: string;
  detail: Record<string, unknown>;
}

export interface OnchainGateInput {
  /** Task 16 mint-extension state; `paused: null` means unreadable (fail closed). */
  extensions: MintExtensionState;
  /** Task 17 issuer status trio; display context only. */
  issuerStatus: XstocksIssuerStatus;
  sessionState: SessionState;
  /** Observation context of the mint read, passed through to the evidence. */
  pausedObservedSlot: number;
  pausedObservedAt: string;
  hookObservedAt: string;
  /**
   * Task 16's `SimulationResult`, passed through. The raw `err` is the
   * web3.js TransactionError (`{ InstructionError: [i, { Custom: n }] }`)
   * and never carries program ids; the hook program appears only in `logs`.
   */
  simulation?: { ok: boolean; logs: string[]; err: unknown };
}

export interface OnchainGateResult {
  blocked: OnchainGateBlock | null;
  warning: string | null;
  evidence: OnchainPauseEvidence;
}

export function evaluateOnchainGate(input: OnchainGateInput): OnchainGateResult {
  const { extensions, issuerStatus } = input;

  const pauseReadable = extensions.paused !== null;
  // §5.8: an unreadable pause state is never silently treated as unpaused —
  // the gate fails closed. The evidence's boolean then records the decision
  // basis ("treated as paused"), and the block detail carries the honest null.
  const paused: boolean = extensions.paused ?? true;
  const transferHookState: OnchainPauseEvidence["transferHookState"] = !pauseReadable
    ? // A degraded read cannot distinguish a missing hook from an unparsed one.
      "unknown"
    : extensions.transferHookProgramId !== null
      ? "enforced"
      : "not_enforced";

  const evidence: OnchainPauseEvidence = {
    paused,
    transferHookProgramId: extensions.transferHookProgramId,
    transferHookState,
    mintAuthority: extensions.mintAuthority,
    freezeAuthority: extensions.freezeAuthority,
    pausedObservedSlot: input.pausedObservedSlot,
    pausedObservedAt: input.pausedObservedAt,
    hookObservedAt: input.hookObservedAt,
    issuer: {
      isMarketTradingHalted: issuerStatus.isMarketTradingHalted,
      isAtomicTradingHalted: issuerStatus.isAtomicTradingHalted,
      allowedOperations: [...issuerStatus.allowedOperations],
    },
  };

  if (paused) {
    return {
      blocked: {
        reason: "ONCHAIN_PAUSED",
        explanation: pauseReadable
          ? "The mint is paused on-chain (pausableConfig.paused=true); token transfers are paused regardless of issuer market flags."
          : "The on-chain pause state could not be read; the gate fails closed and treats the mint as paused.",
        detail: {
          ...(pauseReadable ? {} : { pausedObserved: null }),
          transferHookState,
          pausedObservedSlot: input.pausedObservedSlot,
        },
      },
      warning: null,
      evidence,
    };
  }

  const hookProgramId = extensions.transferHookProgramId;
  // Hook attribution: the raw `err` is a web3.js TransactionError
  // (`{ InstructionError: [i, { Custom: n }] }`) and never carries program
  // ids — the hook program appears only in `logs`. A failed simulation is
  // attributable to the enforced hook only via the validator's own failure
  // line, which always starts with `Program <id> failed`. Program-emitted
  // `Program log:` text can carry any string — other program ids, "failed"
  // — so a line that merely mentions the hook id mid-text is not evidence,
  // and a failed run with the hook absent or merely succeeded is not a hook
  // rejection.
  if (
    input.simulation &&
    !input.simulation.ok &&
    hookProgramId !== null &&
    input.simulation.logs.some((line) => line.startsWith(`Program ${hookProgramId} failed`))
  ) {
    return {
      blocked: {
        reason: "TRANSFER_HOOK_FAILED",
        explanation:
          "The mint's enforced transfer hook rejected the simulated unsigned transaction; the transfer cannot proceed.",
        detail: {
          transferHookProgramId: hookProgramId,
          simulationLogs: input.simulation.logs,
        },
      },
      warning: null,
      evidence,
    };
  }

  const warning =
    issuerStatus.isMarketTradingHalted && input.sessionState !== "REGULAR"
      ? "Issuer market trading is halted (isMarketTradingHalted=true); outside regular hours this is a notice only — on-chain transfers are unpaused and the secondary-market flow remains available."
      : null;

  return { blocked: null, warning, evidence };
}
