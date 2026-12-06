import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Transaction } from "@solana/web3.js";
import { describe, expect, it, vi, afterEach } from "vitest";

import { DecodedInstructionSchema, type DecodedInstruction } from "../contracts/entities";
import { decodeTransaction } from "./decode";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const UNKNOWN_PROGRAM = "4HLPxVgz8CR7dwcdYPUM15FeCPiP9GVgc7mrSjfZ2kuc";
const NVDAX_2022_MINT = "2BXXsFX9oDzy7iyzWX49CWRqcZKbX4os8nKpcRhP31Vw";

// The with-taker order fixture carries the unsigned v0 transaction (2
// placeholder signature slots) the preview flow would decode.
const V0_TX = (JSON.parse(
  readFileSync(join("fixtures", "providers", "jupiter", "order-with-taker.json"), "utf8"),
) as { transaction: string }).transaction;

const LEGACY_TX = (JSON.parse(
  readFileSync(join("fixtures", "solana", "legacy-tx.json"), "utf8"),
) as { transaction: string }).transaction;

describe("decodeTransaction", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("decodes the v0 fixture into the expected instruction list, raw amounts as strings", () => {
    const decoded = decodeTransaction(V0_TX);
    expect(decoded).toEqual([
      { program: "ComputeBudget", name: "SetComputeUnitLimit", mints: [], rawAmounts: [] },
      { program: "ComputeBudget", name: "SetComputeUnitPrice", mints: [], rawAmounts: [] },
      {
        program: "Token",
        name: "TransferChecked",
        mints: [USDC_MINT],
        rawAmounts: ["100000000"],
      },
      { program: UNKNOWN_PROGRAM, name: `unknown(${UNKNOWN_PROGRAM})`, mints: [], rawAmounts: [] },
      {
        program: "Token-2022",
        name: "TransferChecked",
        mints: [NVDAX_2022_MINT],
        rawAmounts: ["97854123"],
      },
    ]);
  });

  it("emits PreviewDiagnostic-shaped instructions", () => {
    for (const instruction of decodeTransaction(V0_TX)) {
      const parsed = DecodedInstructionSchema.parse(instruction);
      for (const amount of parsed.rawAmounts) {
        expect(typeof amount).toBe("string");
        expect(amount).toMatch(/^\d+$/);
      }
    }
  });

  it("decodes legacy transactions through the Transaction.from fallback", () => {
    const fromSpy = vi.spyOn(Transaction, "from");

    const decoded = decodeTransaction(LEGACY_TX);

    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(decoded).toEqual([
      { program: "ComputeBudget", name: "SetComputeUnitLimit", mints: [], rawAmounts: [] },
      {
        program: "Token",
        name: "TransferChecked",
        mints: [USDC_MINT],
        rawAmounts: ["100000000"],
      },
      { program: "Token", name: "Transfer", mints: [], rawAmounts: ["5000000"] },
    ]);
  });

  it("decodes v0 transactions without the legacy fallback", () => {
    const fromSpy = vi.spyOn(Transaction, "from");

    const decoded: DecodedInstruction[] = decodeTransaction(V0_TX);

    expect(decoded.length).toBe(5);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});
