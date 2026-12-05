/**
 * Environment configuration (Task 10) — the single zod schema for every
 * variable in `.env.example` plus `loadEnv()`, the one parser the runtime
 * uses (SPEC-BE §2 config; Vercel system variables included).
 *
 * Fail-closed rules:
 * - `SOLANA_CLUSTER` is the literal `mainnet-beta` and `REFERENCE_FEED` is the
 *   literal `alpaca_basic_iex`; any other value is a parse error (no
 *   alternative cluster or feed is ever configurable).
 * - Error messages name the offending variable and never echo a received
 *   value: several variables are secrets (provider keys, tokens, the RPC URL).
 * - Empty-string variables are treated as unset, so a verbatim copy of
 *   `.env.example` parses with the documented defaults.
 */

import { z } from "zod";

/** Solana base58 public address (32–44 chars, base58 alphabet). */
const BASE58_ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Decimal with ≤ 2 fraction digits (bounds checked in `AmountUsdSchema`). */
const AMOUNT_USD_PATTERN = /^\d{1,6}(\.\d{1,2})?$/;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** Drops undefined and empty-string entries so defaults apply. */
function stripEmptyEntries(raw: unknown): Record<string, string> {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      ([, value]) => typeof value === "string" && value.length > 0,
    ),
  ) as Record<string, string>;
}

/**
 * `amountUsd` validation shared by the API routes (Task 26) and the entry
 * input (Task 38): decimal string, ≤ 2 fraction digits, `0 < x ≤ 100000`
 * (plan decisions, "amountUsd bounds"). Parses to a number.
 */
export const AmountUsdSchema = z
  .string()
  .regex(AMOUNT_USD_PATTERN, "amountUsd must be a decimal amount with at most 2 fraction digits")
  .refine(
    (value) => {
      const amount = Number(value);
      return Number.isFinite(amount) && amount > 0 && amount <= 100000;
    },
    "amountUsd must be greater than 0 and at most 100000",
  )
  .transform(Number);

export const envSchema = z.preprocess(
  stripEmptyEntries,
  z
    .object({
      COINGECKO_API_KEY: z.string(),
      ALPACA_API_KEY_ID: z.string(),
      ALPACA_API_SECRET_KEY: z.string(),
      JUPITER_API_KEY: z.string().optional(),
      SOLANA_RPC_URL: z.string().refine(isHttpUrl, "SOLANA_RPC_URL must be an http(s) URL"),
      SOLANA_CLUSTER: z.literal("mainnet-beta", {
        error: 'SOLANA_CLUSTER must be exactly "mainnet-beta" — any other value is a configuration error',
      }),
      REFERENCE_FEED: z.literal("alpaca_basic_iex", {
        error: 'REFERENCE_FEED must be exactly "alpaca_basic_iex" — the only allowed slice value',
      }),
      ASSET_CATALOGUE: z.string().default("NVDA,TSLA"),
      REGION_POLICY: z.enum(["proposed_no_gate", "gating"], {
        error: 'REGION_POLICY must be "proposed_no_gate" or "gating"',
      }).default("proposed_no_gate"),
      SMOKE_TEST_TAKER_PUBLIC_ADDRESS: z
        .string()
        .regex(BASE58_ADDRESS_PATTERN, "SMOKE_TEST_TAKER_PUBLIC_ADDRESS must be a base58 public address")
        .optional(),
      FUNDED_TAKER_PUBLIC_ADDRESS: z
        .string()
        .regex(BASE58_ADDRESS_PATTERN, "FUNDED_TAKER_PUBLIC_ADDRESS must be a base58 public address")
        .optional(),
      JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE: z.coerce.number().int().positive().default(24),
      JUPITER_PREVIEW_RESERVE_PER_MINUTE: z.coerce.number().int().positive().default(6),
      UPSTASH_REDIS_REST_URL: z
        .string()
        .refine(isHttpUrl, "UPSTASH_REDIS_REST_URL must be an http(s) URL")
        .optional(),
      UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
      DATABASE_URL: z.string().optional(),
      DATABASE_URL_UNPOOLED: z.string().optional(),
      PGHOST: z.string().optional(),
      PGHOST_UNPOOLED: z.string().optional(),
      PGUSER: z.string().optional(),
      PGDATABASE: z.string().optional(),
      PGPASSWORD: z.string().optional(),
      NEON_PROJECT_ID: z.string().optional(),
      SDD_FIXTURES: z.string().optional(),
      VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
      DIAGNOSTIC_SALT: z.string().optional(),
    })
    .refine(
      (env) => (env.UPSTASH_REDIS_REST_URL === undefined) === (env.UPSTASH_REDIS_REST_TOKEN === undefined),
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set together",
    ),
);

export type Env = z.infer<typeof envSchema>;

/** Thrown by `loadEnv` when the environment fails `envSchema`. */
export class EnvConfigError extends Error {}

/**
 * Parses `process.env` once per call and throws `EnvConfigError` listing
 * every offending variable by name (values are never included).
 */
export function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const details = result.error.issues.map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new EnvConfigError(
      `invalid environment configuration — fix these variables before starting:\n- ${details.join("\n- ")}`,
    );
  }
  return result.data;
}
