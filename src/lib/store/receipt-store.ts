import { createHash, randomBytes } from "node:crypto";

import { ReceiptSchema, type Receipt } from "../contracts/receipt";
import type { KvStore } from "./kv";

/** Receipt retention (plan Task 11): 24 hours. */
export const RECEIPT_TTL_SECONDS = 86_400;

function receiptKey(receiptId: string): string {
  return `receipt:${receiptId}`;
}

/** Persists a receipt for 24h under `receipt:<receiptId>`. */
export async function saveReceipt(kv: KvStore, receipt: Receipt): Promise<void> {
  await kv.set(receiptKey(receipt.receiptId), JSON.stringify(receipt), {
    exSeconds: RECEIPT_TTL_SECONDS,
  });
}

/**
 * Loads a receipt by id; null when absent. A stored payload that no longer
 * parses or fails ReceiptSchema throws — a corrupt receipt must never surface
 * as a silently missing one.
 */
export async function loadReceipt(kv: KvStore, receiptId: string): Promise<Receipt | null> {
  const raw = await kv.get(receiptKey(receiptId));
  if (raw === null) {
    return null;
  }
  return ReceiptSchema.parse(JSON.parse(raw));
}

/**
 * The diagnostic salt (SPEC-BE §10, SS-17): the configured DIAGNOSTIC_SALT
 * when present, otherwise a fresh per-process random salt — hashes then rotate
 * across restarts, acceptable for diagnostics. The salt itself is never
 * logged, stored, or returned.
 */
const DIAGNOSTIC_SALT =
  process.env.DIAGNOSTIC_SALT && process.env.DIAGNOSTIC_SALT.length > 0
    ? process.env.DIAGNOSTIC_SALT
    : randomBytes(16).toString("hex");

/**
 * Salted-hash diagnostic form of a public address (SS-17): deterministic per
 * salt, never the input itself. Used wherever a taker address would otherwise
 * reach logs or diagnostics.
 */
export function redactAddress(address: string): string {
  const digest = createHash("sha256").update(`${DIAGNOSTIC_SALT}:${address}`).digest("hex");
  return `addr:${digest.slice(0, 16)}`;
}
