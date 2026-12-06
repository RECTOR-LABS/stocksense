import { describe, expect, it } from "vitest";

import { OnchainPauseEvidenceSchema } from "../contracts/entities";
import type { SessionState } from "../contracts/session";
import type { MintExtensionState } from "../providers/solana";
import type { XstocksIssuerStatus } from "../providers/xstocks";
import { evaluateOnchainGate, type OnchainGateInput } from "./onchain";

// ---------------------------------------------------------------------------
// Fixtures: the observed NVDAx state (SPEC-BE §5.8, recorded 2026-12-02/05).
// ---------------------------------------------------------------------------

const NVDAX_TOKEN_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const PAUSED_SLOT = 476380770;
const OBSERVED_AT = "2026-12-02T15:30:10Z";
const HOOK_PROGRAM_ID = "HookZdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb11";

function extensions(overrides: Partial<MintExtensionState> = {}): MintExtensionState {
  return {
    paused: false,
    transferHookProgramId: null,
    scaledMultiplier: "1.001701196801074",
    newScaledMultiplier: "1.0028200945446666",
    newMultiplierEffectiveTimestamp: 1796175000,
    mintAuthority: null,
    freezeAuthority: null,
    decimals: 8,
    tokenProgram: NVDAX_TOKEN_PROGRAM,
    ...overrides,
  };
}

function issuerStatus(overrides: Partial<XstocksIssuerStatus> = {}): XstocksIssuerStatus {
  return {
    isMarketTradingHalted: false,
    isAtomicTradingHalted: false,
    allowedOperations: ["Issuance", "Redemption", "Bridge"],
    ...overrides,
  };
}

function input(overrides: Partial<OnchainGateInput> = {}): OnchainGateInput {
  const base: OnchainGateInput = {
    extensions: extensions(),
    issuerStatus: issuerStatus(),
    sessionState: "AFTER_HOURS" as SessionState,
    pausedObservedSlot: PAUSED_SLOT,
    pausedObservedAt: OBSERVED_AT,
    hookObservedAt: OBSERVED_AT,
  };
  return { ...base, ...overrides };
}

describe("evaluateOnchainGate", () => {
  it("test issuer halt with onchain unpaused warns and permits", () => {
    // Observed 2026-12-02: halt=true, paused=false, hook=null, AFTER_HOURS.
    const result = evaluateOnchainGate(
      input({ issuerStatus: issuerStatus({ isMarketTradingHalted: true }) }),
    );
    expect(result.blocked).toBeNull();
    expect(result.warning).not.toBeNull();
    expect(result.evidence.paused).toBe(false);
    expect(result.evidence.issuer.isMarketTradingHalted).toBe(true);
    expect(OnchainPauseEvidenceSchema.safeParse(result.evidence).success).toBe(true);
  });

  it("test onchain paused blocks regardless of issuer flags", () => {
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ paused: true }),
        issuerStatus: issuerStatus({ isMarketTradingHalted: false }),
      }),
    );
    expect(result.blocked?.reason).toBe("ONCHAIN_PAUSED");
    expect(result.warning).toBeNull();
    expect(result.evidence.paused).toBe(true);

    const alsoHalted = evaluateOnchainGate(
      input({
        extensions: extensions({ paused: true }),
        issuerStatus: issuerStatus({ isMarketTradingHalted: true }),
      }),
    );
    expect(alsoHalted.blocked?.reason).toBe("ONCHAIN_PAUSED");
    expect(alsoHalted.warning).toBeNull();
  });

  it("test halt during REGULAR neither warns nor blocks", () => {
    const result = evaluateOnchainGate(
      input({
        issuerStatus: issuerStatus({ isMarketTradingHalted: true }),
        sessionState: "REGULAR",
      }),
    );
    expect(result.blocked).toBeNull();
    expect(result.warning).toBeNull();
    expect(result.evidence.issuer.isMarketTradingHalted).toBe(true);
  });

  it("enforced-hook rejection blocks with TRANSFER_HOOK_FAILED", () => {
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ transferHookProgramId: HOOK_PROGRAM_ID }),
        simulation: {
          ok: false,
          logs: [
            `Program ${HOOK_PROGRAM_ID} invoke [1]`,
            "Program log: transfer rejected by hook",
            `Program ${HOOK_PROGRAM_ID} failed: custom program error 0x1`,
          ],
          err: { InstructionError: [0, { Custom: 1 }] },
        },
      }),
    );
    expect(result.blocked?.reason).toBe("TRANSFER_HOOK_FAILED");
    expect(result.blocked?.explanation).toMatch(/transfer hook/i);
    expect(result.blocked?.detail).toMatchObject({ transferHookProgramId: HOOK_PROGRAM_ID });
    // The headline carrier for the fix round: the attributed log evidence
    // must survive into the block detail, not just the program id.
    expect(result.blocked?.detail.simulationLogs).toEqual([
      `Program ${HOOK_PROGRAM_ID} invoke [1]`,
      "Program log: transfer rejected by hook",
      `Program ${HOOK_PROGRAM_ID} failed: custom program error 0x1`,
    ]);
    expect(result.warning).toBeNull();
    expect(result.evidence.transferHookState).toBe("enforced");
  });

  it("no simulation never produces a hook block", () => {
    const result = evaluateOnchainGate(
      input({ extensions: extensions({ transferHookProgramId: HOOK_PROGRAM_ID }) }),
    );
    expect(result.blocked).toBeNull();
    expect(result.warning).toBeNull();
    expect(result.evidence.transferHookState).toBe("enforced");
  });

  it("successful simulation does not block", () => {
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ transferHookProgramId: HOOK_PROGRAM_ID }),
        simulation: { ok: true, logs: ["Program log: settle"], err: null },
      }),
    );
    expect(result.blocked).toBeNull();
  });

  it("simulation failure with the hook absent from the logs does not block", () => {
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ transferHookProgramId: HOOK_PROGRAM_ID }),
        simulation: {
          ok: false,
          logs: [
            "Program 11111111111111111111111111111111 invoke [1]",
            "Program 11111111111111111111111111111111 failed: insufficient lamports for rent",
          ],
          err: { InstructionError: [1, { Custom: 1 }] },
        },
      }),
    );
    expect(result.blocked).toBeNull();
  });

  it("simulation failure after a successful hook invocation does not block", () => {
    // The hook ran and succeeded; a later instruction failed — the failure is
    // not attributable to the hook.
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ transferHookProgramId: HOOK_PROGRAM_ID }),
        simulation: {
          ok: false,
          logs: [
            `Program ${HOOK_PROGRAM_ID} invoke [1]`,
            `Program ${HOOK_PROGRAM_ID} success`,
            "Program 11111111111111111111111111111111 invoke [2]",
            "Program 11111111111111111111111111111111 failed: account closed",
          ],
          err: { InstructionError: [2, { Custom: 1 }] },
        },
      }),
    );
    expect(result.blocked).toBeNull();
  });

  it("a chatty program log merely mentioning the hook failure does not block", () => {
    // Program-emitted `Program log:` text can carry any string — including
    // other program ids and the word "failed". Only the validator's own
    // `Program <id> failed` line is authoritative hook evidence.
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ transferHookProgramId: HOOK_PROGRAM_ID }),
        simulation: {
          ok: false,
          logs: [
            `Program ${HOOK_PROGRAM_ID} invoke [1]`,
            `Program ${HOOK_PROGRAM_ID} success`,
            `Program log: relay observed ${HOOK_PROGRAM_ID} failed status=0; retrying`,
            "Program 11111111111111111111111111111111 invoke [2]",
            "Program 11111111111111111111111111111111 failed: account closed",
          ],
          err: { InstructionError: [2, { Custom: 1 }] },
        },
      }),
    );
    expect(result.blocked).toBeNull();
    expect(result.warning).toBeNull();
  });

  it("pause authority outranks a hook rejection", () => {
    const result = evaluateOnchainGate(
      input({
        extensions: extensions({ paused: true, transferHookProgramId: HOOK_PROGRAM_ID }),
        simulation: {
          ok: false,
          logs: [`Program ${HOOK_PROGRAM_ID} failed: custom program error 0x1`],
          err: { InstructionError: [0, { Custom: 1 }] },
        },
      }),
    );
    expect(result.blocked?.reason).toBe("ONCHAIN_PAUSED");
    expect(result.warning).toBeNull();
  });

  it("unreadable pause state fails closed as ONCHAIN_PAUSED", () => {
    const result = evaluateOnchainGate(
      input({ extensions: extensions({ paused: null, transferHookProgramId: null }) }),
    );
    expect(result.blocked?.reason).toBe("ONCHAIN_PAUSED");
    expect(result.blocked?.explanation).toMatch(/fail/i);
    expect(result.blocked?.detail.pausedObserved).toBeNull();
    expect(result.evidence.paused).toBe(true);
    // A degraded read leaves the hook state unknown, not not_enforced.
    expect(result.evidence.transferHookState).toBe("unknown");
  });

  it("evidence captures the observed slot/timestamp passthrough fields", () => {
    const result = evaluateOnchainGate(input());
    expect(result.evidence.pausedObservedSlot).toBe(PAUSED_SLOT);
    expect(result.evidence.pausedObservedAt).toBe(OBSERVED_AT);
    expect(result.evidence.hookObservedAt).toBe(OBSERVED_AT);
    expect(result.evidence.transferHookProgramId).toBeNull();
    expect(result.evidence.transferHookState).toBe("not_enforced");
    expect(result.evidence.mintAuthority).toBeNull();
    expect(result.evidence.freezeAuthority).toBeNull();
    expect(result.evidence.issuer).toEqual({
      isMarketTradingHalted: false,
      isAtomicTradingHalted: false,
      allowedOperations: ["Issuance", "Redemption", "Bridge"],
    });
    expect(OnchainPauseEvidenceSchema.safeParse(result.evidence).success).toBe(true);
  });
});
