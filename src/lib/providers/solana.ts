/**
 * Read-only Solana RPC client (SPEC-BE §5.8 mint-extension state for the
 * multiplier gate, §5.7 funded-taker USDC and native-SOL preflight balances,
 * block height, and unsigned-transaction simulation for the preview). No code path here
 * signs, broadcasts, or sends a transaction (no-signing invariant, SPEC-BE
 * §2.2): every method is a query, and `simulateUnsignedTx` runs with
 * `sigVerify: false` so no signature — and no signing material — is ever
 * requested or checked.
 *
 * Transport rides the shared bounded-backoff fetch (3 attempts total,
 * exponential backoff, retrying 429/5xx/network failures only), so every
 * method throws `ProviderUnavailableError` on transport failure after 3
 * bounded attempts. JSON-RPC application errors surface as
 * `SolanaJSONRPCError` without retry — they are not transport failures.
 */
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";

import { z } from "zod";

import { boundedBackoffFetch, ProviderUnavailableError } from "./http";

/** Mainnet USDC mint — the funded-taker preflight's cash asset (SPEC-BE §5.7). */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** Classic SPL Token account size in bytes; USDC is classic SPL Token, not Token-2022. */
const TOKEN_ACCOUNT_SPACE = 165;

const TRANSPORT_ATTEMPTS = 3;

export interface SolanaClientOptions {
  rpcUrl: string;
  /** Fetch implementation; defaults to the ambient `fetch` (test seam). */
  fetchImpl?: typeof fetch;
}

/** Token-2022 mint state the multiplier gate reads; every field may be unknown (`null`). */
export interface MintExtensionState {
  paused: boolean | null;
  transferHookProgramId: string | null;
  scaledMultiplier: string | null;
  newScaledMultiplier: string | null;
  newMultiplierEffectiveTimestamp: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number | null;
  tokenProgram: string | null;
}

/** The taker's USDC associated token account balance for the funded-taker preflight. */
export interface UsdcAtaBalance {
  exists: boolean;
  uiAmount: number;
  /** Raw base units as returned by the RPC — transactions always speak raw. */
  baseUnits: string;
  /** Rent-exemption lamports when the ATA must be created; null when it exists. */
  rentLamportsNeeded: number | null;
}

export interface SimulationResult {
  ok: boolean;
  logs: string[];
  err: unknown;
}

export interface SolanaClient {
  getMintExtensions(mint: string): Promise<MintExtensionState>;
  getUsdcAtaBalance(owner: string): Promise<UsdcAtaBalance>;
  /** The owner's native SOL balance in lamports (SPEC-BE §5.7 preflight actual). */
  getSolLamports(owner: string): Promise<number>;
  getBlockHeight(): Promise<number>;
  simulateUnsignedTx(base64Tx: string): Promise<SimulationResult>;
}

// ---------------------------------------------------------------------------
// jsonParsed mint parsing
// ---------------------------------------------------------------------------

const EMPTY_STATE: MintExtensionState = {
  paused: null,
  transferHookProgramId: null,
  scaledMultiplier: null,
  newScaledMultiplier: null,
  newMultiplierEffectiveTimestamp: null,
  mintAuthority: null,
  freezeAuthority: null,
  decimals: null,
  tokenProgram: null,
};

/** One jsonParsed extension entry: a discriminant name plus an opaque state. */
const MintExtensionSchema = z.object({
  extension: z.string(),
  state: z.unknown(),
});

const MintInfoSchema = z.object({
  decimals: z.number(),
  mintAuthority: z.string().nullable(),
  freezeAuthority: z.string().nullable(),
  extensions: z.array(MintExtensionSchema),
});

/** jsonParsed getAccountInfo value for a mint; only the read fields are pinned. */
const ParsedMintAccountSchema = z.object({
  // web3.js coerces the wire string into a PublicKey before handing it over.
  owner: z.union([z.string(), z.instanceof(PublicKey)]),
  data: z.object({
    parsed: z.object({
      info: MintInfoSchema,
    }),
  }),
});

const PausableStateSchema = z.object({ paused: z.boolean() });
const TransferHookStateSchema = z.object({ programId: z.string().nullable() });
const ScaledUiAmountStateSchema = z.object({
  multiplier: z.string(),
  newMultiplier: z.string().nullable(),
  newMultiplierEffectiveTimestamp: z.number().nullable(),
});

/**
 * Extracts MintExtensionState from a jsonParsed getAccountInfo value. A
 * missing or unparseable account yields the all-`null` state — every field
 * reads "unknown", never invented — and downstream gates fail closed on it;
 * the same holds per extension whose state does not match its schema. The
 * extension discriminants are the exact jsonParsed names recorded in the
 * Task 7 NVDAx fixture: `pausableConfig`, `transferHook`, `scaledUiAmountConfig`.
 */
function parseMintExtensions(value: unknown): MintExtensionState {
  const account = ParsedMintAccountSchema.safeParse(value);
  if (!account.success) return { ...EMPTY_STATE };
  const info = account.data.data.parsed.info;

  const state: MintExtensionState = { ...EMPTY_STATE };
  state.decimals = info.decimals;
  state.mintAuthority = info.mintAuthority;
  state.freezeAuthority = info.freezeAuthority;
  // The account owner names the token program (Token-2022 for NVDAx).
  const owner = account.data.owner;
  state.tokenProgram = typeof owner === "string" ? owner : owner.toBase58();

  for (const ext of info.extensions) {
    switch (ext.extension) {
      case "pausableConfig": {
        // The multiplier gate's authoritative on-chain pause (SPEC-BE §3.3).
        const s = PausableStateSchema.safeParse(ext.state);
        if (s.success) state.paused = s.data.paused;
        break;
      }
      case "transferHook": {
        const s = TransferHookStateSchema.safeParse(ext.state);
        if (s.success) state.transferHookProgramId = s.data.programId;
        break;
      }
      case "scaledUiAmountConfig": {
        const s = ScaledUiAmountStateSchema.safeParse(ext.state);
        if (s.success) {
          state.scaledMultiplier = s.data.multiplier;
          state.newScaledMultiplier = s.data.newMultiplier;
          state.newMultiplierEffectiveTimestamp = s.data.newMultiplierEffectiveTimestamp;
        }
        break;
      }
      default:
        // metadataPointer, permanentDelegate, tokenMetadata, …: not part of
        // the multiplier contract; read nothing, ignore the rest.
        break;
    }
  }
  return state;
}

const ParsedTokenAccountSchema = z.object({
  data: z.object({
    parsed: z.object({
      info: z.object({
        tokenAmount: z.object({
          uiAmount: z.number().nullable(),
          amount: z.string(),
          decimals: z.number().nullable(),
        }),
      }),
    }),
  }),
});

/** Reads `{ uiAmount, baseUnits }` from an existing parsed USDC token account. */
function readUsdcTokenAmount(account: unknown): { uiAmount: number; baseUnits: string } {
  const parsed = ParsedTokenAccountSchema.safeParse(account);
  if (!parsed.success) {
    throw new Error("usdc ata exists but holds no parsed tokenAmount");
  }
  const tokenAmount = parsed.data.data.parsed.info.tokenAmount;
  if (typeof tokenAmount.uiAmount === "number") {
    return { uiAmount: tokenAmount.uiAmount, baseUnits: tokenAmount.amount };
  }
  // RPC omitted uiAmount (out-of-precision case): derive display from the
  // account's own raw amount and decimals — same source, no invented figure
  // (units doctrine, SPEC-BE §5.2).
  if (tokenAmount.decimals === null) {
    throw new Error("usdc ata tokenAmount lacks both uiAmount and decimals");
  }
  return {
    uiAmount: Number(tokenAmount.amount) / 10 ** tokenAmount.decimals,
    baseUnits: tokenAmount.amount,
  };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export function createSolanaClient(opts: SolanaClientOptions): SolanaClient {
  const connection = new Connection(opts.rpcUrl, {
    commitment: "confirmed",
    httpAgent: false,
    // Retry policy is owned by the shared bounded-backoff transport below;
    // web3.js's own 429 loop (which logs to console and retries 5x) is off.
    disableRetryOnRateLimit: true,
    fetch: async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input : new URL(input.url);
      try {
        return await boundedBackoffFetch(url, init, {
          attempts: TRANSPORT_ATTEMPTS,
          fetchImpl: opts.fetchImpl ?? fetch,
        });
      } catch (err) {
        // Network-level failures leave http.ts's retry loop as the raw fetch
        // error; normalize every surviving transport failure into
        // ProviderUnavailableError (status 0 = no HTTP exchange happened).
        if (err instanceof ProviderUnavailableError) throw err;
        throw new ProviderUnavailableError(0, err instanceof Error ? err.message : String(err));
      }
    },
  });

  return {
    async getMintExtensions(mint) {
      const res = await connection.getParsedAccountInfo(new PublicKey(mint));
      return parseMintExtensions(res.value);
    },

    async getUsdcAtaBalance(owner) {
      // The canonical ATA for (USDC, owner) — never an aux token account,
      // because the swap consumes the ATA. allowOwnerOffCurve keeps the
      // derivation total; a program-owned owner just reads what is on chain.
      const ata = getAssociatedTokenAddressSync(
        new PublicKey(USDC_MINT),
        new PublicKey(owner),
        true,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      const res = await connection.getParsedAccountInfo(ata);
      if (!res.value) {
        // A missing USDC ATA still costs creation rent, so the preflight's
        // SOL coverage checks the live rent-exemption figure — never assumed
        // zero, which would fail the check open.
        const rentLamportsNeeded =
          await connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SPACE);
        if (rentLamportsNeeded <= 0) {
          throw new ProviderUnavailableError(
            0,
            "rent-exemption lookup returned no lamports; rent unknown — failing closed",
          );
        }
        return { exists: false, uiAmount: 0, baseUnits: "0", rentLamportsNeeded };
      }
      const { uiAmount, baseUnits } = readUsdcTokenAmount(res.value);
      return { exists: true, uiAmount, baseUnits, rentLamportsNeeded: null };
    },

    async getSolLamports(owner) {
      // The owner's system-account lamports — the preflight's actual SOL side
      // (SPEC-BE §5.7). A read only; nothing here signs or spends.
      return connection.getBalance(new PublicKey(owner));
    },

    async getBlockHeight() {
      return connection.getBlockHeight();
    },

    async simulateUnsignedTx(base64Tx) {
      const tx = VersionedTransaction.deserialize(Buffer.from(base64Tx, "base64"));
      const res = await connection.simulateTransaction(tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
        innerInstructions: true,
      });
      return { ok: res.value.err === null, logs: res.value.logs ?? [], err: res.value.err };
    },
  };
}
