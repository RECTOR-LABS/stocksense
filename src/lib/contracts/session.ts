import { z } from "zod";

/** Session state machine (SPEC-BE §5.4). */
export const SessionStateSchema = z.enum(["PRE_MARKET", "REGULAR", "AFTER_HOURS", "CLOSED"]);

export type SessionState = z.infer<typeof SessionStateSchema>;

/** Session context carried by the receipt and reference snapshot (SPEC-BE §6.1). */
export const SessionSchema = z.object({
  state: SessionStateSchema,
  session_open: z.iso.datetime(),
  session_close: z.iso.datetime(),
  regular_open: z.iso.datetime(),
  regular_close: z.iso.datetime(),
  next_open: z.iso.datetime().optional(),
});

export type Session = z.infer<typeof SessionSchema>;
