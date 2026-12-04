import { z } from "zod";

/** Basis union for every numeric field (SPEC-BE §5.2/§6.3). No default guess. */
export const BasisSchema = z.enum(["raw", "display", "share", "usd"]);

export type Basis = z.infer<typeof BasisSchema>;

/**
 * Numeric field envelope (SPEC-BE §6.3, normative): every numeric field
 * rendered by the UI carries value, unit, bases, provenance link, timestamp,
 * and formula version.
 */
export const NumericFieldSchema = z.object({
  value: z.number(),
  unit: z.string().min(1),
  priceBasis: BasisSchema,
  amountBasis: BasisSchema,
  sourceRef: z.string().min(1),
  asOf: z.iso.datetime(),
  formulaVersion: z.string().min(1),
});

export type NumericField = z.infer<typeof NumericFieldSchema>;
