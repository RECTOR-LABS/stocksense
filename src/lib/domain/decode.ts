/**
 * Unsigned-transaction decoder (Task 23; SPEC-BE §5.1 PreviewDiagnostic
 * input, §2.2). Decodes the base64 unsigned transaction the taker `/order`
 * returns — `VersionedTransaction` for v0/v1 messages, `Transaction.from`
 * for legacy ones — and summarizes every instruction: program name from a
 * pinned program-id map (Token-2022, Token, ComputeBudget, Associated
 * Token), instruction name, mints, and raw base-unit amounts as strings.
 * Unexpected program ids surface as `unknown(<base58>)` — never dropped
 * silently. Read-only: nothing here signs, broadcasts, or holds key
 * material (no-signing invariant).
 */

import {
  ComputeBudgetProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";

import type { DecodedInstruction } from "../contracts/entities";

/** Pinned program-id map (SPEC-BE §5.1): the named preview diagnostic programs. */
const PROGRAM_NAMES: Record<string, string> = {
  [TOKEN_PROGRAM_ID.toBase58()]: "Token",
  [TOKEN_2022_PROGRAM_ID.toBase58()]: "Token-2022",
  [ComputeBudgetProgram.programId.toBase58()]: "ComputeBudget",
  [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()]: "Associated Token",
};

const COMPUTE_BUDGET_NAMES = [
  "RequestUnits",
  "RequestHeapFrame",
  "SetComputeUnitLimit",
  "SetComputeUnitPrice",
  "SetLoadedAccountsDataSizeLimit",
] as const;

// SPL Token instruction tags (@solana/spl-token 0.4.x discriminators).
const TOKEN_TRANSFER = 3;
const TOKEN_MINT_TO = 7;
const TOKEN_BURN = 8;
const TOKEN_TRANSFER_CHECKED = 12;
const TOKEN_MINT_TO_CHECKED = 13;
const TOKEN_BURN_CHECKED = 14;

interface RawInstruction {
  programId: string;
  /** Account addresses in instruction order (base58). */
  accounts: string[];
  data: Buffer;
}

export function decodeTransaction(base64Tx: string): DecodedInstruction[] {
  const bytes = Buffer.from(base64Tx, "base64");
  let versioned: VersionedTransaction | null = null;
  try {
    const parsed = VersionedTransaction.deserialize(bytes);
    if (parsed.message.version !== "legacy") versioned = parsed;
  } catch {
    // falls through to the legacy path
  }

  if (versioned !== null) {
    const keys = versioned.message
      .getAccountKeys()
      .staticAccountKeys.map((key) => key.toBase58());
    return versioned.message.compiledInstructions.map((ix) =>
      summarizeInstruction({
        programId: keys[ix.programIdIndex] ?? `index ${ix.programIdIndex}`,
        accounts: ix.accountKeyIndexes.map((index) => keys[index] ?? ""),
        data: Buffer.from(ix.data),
      }),
    );
  }
  // Legacy fallback (Transaction.from): programId is resolved directly.
  return Transaction.from(bytes).instructions.map((ix) =>
    summarizeInstruction({
      programId: ix.programId.toBase58(),
      accounts: ix.keys.map((key) => key.pubkey.toBase58()),
      data: Buffer.from(ix.data),
    }),
  );
}

function summarizeInstruction(ix: RawInstruction): DecodedInstruction {
  const program = PROGRAM_NAMES[ix.programId] ?? ix.programId;
  switch (program) {
    case "ComputeBudget": {
      const tag = ix.data[0];
      const name = COMPUTE_BUDGET_NAMES[tag] ?? `unknown(instruction ${String(tag)})`;
      return { program, name, mints: [], rawAmounts: [] };
    }
    case "Token":
    case "Token-2022":
      return tokenInstruction(program, ix.data, ix.accounts);
    case "Associated Token":
      return {
        program,
        name: "Create",
        mints: ix.accounts[3] !== undefined && ix.accounts[3] !== "" ? [ix.accounts[3]] : [],
        rawAmounts: [],
      };
    default:
      return { program, name: `unknown(${ix.programId})`, mints: [], rawAmounts: [] };
  }
}

/** Decodes the SPL Token transfer family; anything else is named, never dropped. */
function tokenInstruction(program: string, data: Buffer, accounts: string[]): DecodedInstruction {
  const tag = data[0];
  const amount = data.length >= 9 ? data.readBigUInt64LE(1).toString() : null;
  const decimalsByte = data.length >= 10;
  switch (tag) {
    case TOKEN_TRANSFER:
      if (amount === null) break;
      return { program, name: "Transfer", mints: [], rawAmounts: [amount] };
    case TOKEN_TRANSFER_CHECKED:
      if (!decimalsByte) break;
      return { program, name: "TransferChecked", mints: mintAt(accounts, 1), rawAmounts: [amount ?? ""] };
    case TOKEN_MINT_TO:
      if (amount === null) break;
      return { program, name: "MintTo", mints: mintAt(accounts, 0), rawAmounts: [amount] };
    case TOKEN_MINT_TO_CHECKED:
      if (!decimalsByte) break;
      return { program, name: "MintToChecked", mints: mintAt(accounts, 0), rawAmounts: [amount ?? ""] };
    case TOKEN_BURN:
      if (amount === null) break;
      return { program, name: "Burn", mints: mintAt(accounts, 1), rawAmounts: [amount] };
    case TOKEN_BURN_CHECKED:
      if (!decimalsByte) break;
      return { program, name: "BurnChecked", mints: mintAt(accounts, 1), rawAmounts: [amount ?? ""] };
  }
  return { program, name: `unknown(instruction ${String(tag)})`, mints: [], rawAmounts: [] };
}

function mintAt(accounts: string[], index: number): string[] {
  const mint = accounts[index];
  return mint !== undefined && mint !== "" ? [mint] : [];
}
