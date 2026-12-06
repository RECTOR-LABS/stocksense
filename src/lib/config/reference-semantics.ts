/**
 * Reference-semantics loader (Task 10, SPEC-BE §8) — reads the
 * `config/reference-semantics.json` file the Gate C script writes
 * (`pnpm gate:c --checkpoint …`, Task 6) and returns the recorded snapshot
 * semantics the reference adapter (Task 15) selects from.
 *
 * Fail-closed contract (SPEC-BE §8 + T6 review ruling): a missing,
 * unparsable, schema-invalid, or checkpoint-less file returns null — the
 * downstream stage then answers `STALE_REFERENCE` because no trustworthy
 * reference semantics exist. A single recorded checkpoint is a complete file
 * (each gate C run merges into `checkpoints`), and the per-checkpoint
 * entries are the only authoritative semantics: the file's top-level
 * `lastCloseSource`/`lastCloseSemantics` merely mirror the most recent run
 * and flip with checkpoint order, so they are validated for shape fidelity
 * but stripped from the returned object (structurally ignored).
 *
 * Types mirror `scripts/gate-c-alpaca-semantics.ts` (the one
 * `ReferenceSemantics` shape, Task 6); kept structurally identical there.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

export type LastCloseSource = "dailyBar.c" | "prevDailyBar.c";

export type LastCloseSemantics =
  | "regular_session_close"
  | "extended_hours_inclusive"
  | "previous_regular_close";

export interface QuoteWindowRecord {
  checkpoint: "1630" | "pre_market";
  sessionDateEt: string;
  openEt: string;
  closeEt: string;
  firstQuoteEt: string | null;
  lastQuoteEt: string | null;
  quoteCount: number;
  truncated: boolean;
  coverageEt: Array<"pre_market" | "regular" | "post_close">;
}

export interface IexQuoteHours {
  observedWindows: QuoteWindowRecord[];
  coverageEt: Array<"pre_market" | "regular" | "post_close">;
  note: string;
}

export interface CheckpointResult {
  checkpoint: "1630" | "pre_market";
  capturedAtUtc: string;
  /** ET date of the classified session (dailyBar's date, or prevDailyBar's pre-open). */
  sessionDateEt: string;
  /** Calendar close for that session date; the default with a note when absent. */
  sessionCloseEt: string;
  snapshotAvailable: boolean;
  snapshotNotes: string[];
  lastCloseSource: LastCloseSource;
  lastCloseSemantics: LastCloseSemantics;
  /** The selected close price in USD. */
  lastCloseValue: number;
  dailyBarClose: number | null;
  prevDailyBarClose: number | null;
  latestTrade: { timestampUtc: string; price: number } | null;
  latestQuote: {
    bid: number;
    ask: number;
    bidNonZero: boolean;
    askNonZero: boolean;
    timestampUtc: string;
  } | null;
  iexQuoteObservation: {
    windowStartUtc: string;
    windowEndUtc: string;
    quoteCount: number;
    firstQuoteUtc: string | null;
    lastQuoteUtc: string | null;
    truncated: boolean;
  };
}

/**
 * The parsed reference semantics. Deliberately narrower than the file
 * schema: the file's top-level `lastCloseSource`/`lastCloseSemantics` are
 * run-order mirrors (T6 review ruling) and are ignored — consumers read
 * per-checkpoint semantics only.
 */
export interface ReferenceSemantics {
  iexQuoteHours: IexQuoteHours;
  /** ISO UTC of the run that last wrote the file. */
  verifiedAt: string;
  checkpoints: { "1630"?: CheckpointResult; pre_market?: CheckpointResult };
}

const LastCloseSourceSchema = z.enum(["dailyBar.c", "prevDailyBar.c"]);

const LastCloseSemanticsSchema = z.enum([
  "regular_session_close",
  "extended_hours_inclusive",
  "previous_regular_close",
]);

const CheckpointResultSchema = z.object({
  checkpoint: z.enum(["1630", "pre_market"]),
  capturedAtUtc: z.iso.datetime(),
  sessionDateEt: z.string(),
  sessionCloseEt: z.string(),
  snapshotAvailable: z.boolean(),
  snapshotNotes: z.array(z.string()),
  lastCloseSource: LastCloseSourceSchema,
  lastCloseSemantics: LastCloseSemanticsSchema,
  lastCloseValue: z.number(),
  dailyBarClose: z.number().nullable(),
  prevDailyBarClose: z.number().nullable(),
  latestTrade: z
    .object({ timestampUtc: z.iso.datetime({ offset: true }), price: z.number() })
    .nullable(),
  latestQuote: z
    .object({
      bid: z.number(),
      ask: z.number(),
      bidNonZero: z.boolean(),
      askNonZero: z.boolean(),
      timestampUtc: z.iso.datetime({ offset: true }),
    })
    .nullable(),
  iexQuoteObservation: z.object({
    windowStartUtc: z.iso.datetime(),
    windowEndUtc: z.iso.datetime(),
    quoteCount: z.number().nonnegative(),
    firstQuoteUtc: z.iso.datetime({ offset: true }).nullable(),
    lastQuoteUtc: z.iso.datetime({ offset: true }).nullable(),
    truncated: z.boolean(),
  }),
});

const QuoteWindowRecordSchema = z.object({
  checkpoint: z.enum(["1630", "pre_market"]),
  sessionDateEt: z.string(),
  openEt: z.string(),
  closeEt: z.string(),
  firstQuoteEt: z.string().nullable(),
  lastQuoteEt: z.string().nullable(),
  quoteCount: z.number().nonnegative(),
  truncated: z.boolean(),
  coverageEt: z.array(z.enum(["pre_market", "regular", "post_close"])),
});

/**
 * The full file shape as Gate C writes it (Task 6/9). The top-level mirror
 * fields are required here (shape fidelity) and stripped by the transform
 * (structural ignorance, per the T6 review ruling).
 */
const ReferenceSemanticsFileSchema = z
  .object({
    lastCloseSource: LastCloseSourceSchema,
    lastCloseSemantics: LastCloseSemanticsSchema,
    iexQuoteHours: z.object({
      observedWindows: z.array(QuoteWindowRecordSchema),
      coverageEt: z.array(z.enum(["pre_market", "regular", "post_close"])),
      note: z.string(),
    }),
    verifiedAt: z.iso.datetime(),
    checkpoints: z.object({
      "1630": CheckpointResultSchema.optional(),
      pre_market: CheckpointResultSchema.optional(),
    }),
  })
  .transform((file): ReferenceSemantics => ({
    iexQuoteHours: file.iexQuoteHours,
    verifiedAt: file.verifiedAt,
    checkpoints: file.checkpoints,
  }));

/** Path relative to the project root (the Gate C writer's location). */
export const REFERENCE_SEMANTICS_PATH = join("config", "reference-semantics.json");

/**
 * Loads and validates `config/reference-semantics.json`. Returns null when
 * the file is missing, unparsable, schema-invalid, or has no recorded
 * checkpoint — never a partial or unverified semantics object.
 */
export function loadReferenceSemantics(
  path: string = join(process.cwd(), REFERENCE_SEMANTICS_PATH),
): ReferenceSemantics | null {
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
  const result = ReferenceSemanticsFileSchema.safeParse(parsed);
  if (!result.success) {
    return null;
  }
  const { checkpoints } = result.data;
  if (checkpoints["1630"] === undefined && checkpoints.pre_market === undefined) {
    return null;
  }
  return result.data;
}
