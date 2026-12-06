import { z } from "zod";

import { BlockedReceiptSchema } from "./blocked";
import { DecodedInstructionSchema, RouteHopSchema } from "./entities";

/**
 * Unsigned preview (SPEC-BE §6.2, additively extended per ruling):
 * base64 unsigned transaction, decoded instructions, simulation result,
 * blockhash-validity context, expiry — plus route hops, slippage, and fee
 * fields mirrored from the quoted receipt so the preview and receipt numbers
 * can be compared on screen. No key material ever crosses this boundary and
 * neither the Jupiter order-execution call nor a transaction send exists
 * behind it (SPEC-BE §2.2).
 */
export const PreviewSuccessSchema = z.object({
  unsignedTx: z.base64(),
  decodedInstructions: z.array(DecodedInstructionSchema),
  simulation: z.object({
    ok: z.boolean(),
    logs: z.array(z.string()),
    diagnosticId: z.string().min(1),
  }),
  lastValidBlockHeight: z.number().int().positive(),
  expiresAt: z.iso.datetime(),
  routeHops: z.array(RouteHopSchema),
  slippageBps: z.number().int().nonnegative(),
  feeBps: z.number().int().nullable(),
  platformFee: z.unknown().nullable(),
});

export type PreviewSuccess = z.infer<typeof PreviewSuccessSchema>;

/**
 * `POST /api/preview {receiptId}` response (SPEC-BE §6.2): a success shape
 * or a `BlockedReceipt` with a reason from the canonical enum (§4.1).
 */
export const PreviewResponseSchema = z.union([PreviewSuccessSchema, BlockedReceiptSchema]);

export type PreviewResponse = z.infer<typeof PreviewResponseSchema>;
