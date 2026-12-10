/**
 * Jupiter quote and unsigned-preview service (Task 23; SPEC-BE §3.4, §5.1,
 * §5.7; ADR-007). Every `/order` call is admitted by the shared queue:
 * quote-only comparison flow at `kind: "normal"` with the dedup cache
 * consulted BEFORE any HTTP call, funded-taker preview flow at
 * `kind: "reserve"` with a fresh `/order` every call and no dedup ever
 * (taker transactions and requestIds are never shared, SPEC-BE §5.7). The
 * ADR-007 router policy is baked into every request —
 * `excludeRouters=jupiterz`, `slippageBps=50`, `swapMode=ExactIn`, never
 * `receiver`, never a `payer != taker` — and every response is asserted
 * `mode === "manual"`; `transaction: ""` with an `errorCode` is a mapped
 * canonical block reason, never a preview (global constraint). Domain
 * failures return `StageBlocked`, provider failures `transport` (SPEC-BE
 * §6 keeps the two distinct). The service is quote-and-decode only: it
 * never signs, never broadcasts, and never touches key material
 * (SPEC-BE §2.2, no-signing invariant).
 */

import { createHash } from "node:crypto";

import { z } from "zod";

import type { StageBlocked } from "../contracts/blocked";
import {
  RoutePlanStepSchema,
  type ExecutableQuote,
  type RoutePlanStep,
} from "../contracts/entities";
import type { SessionState } from "../contracts/session";
import type { AcquireKind, JupiterQueue, QuoteOnlyRequest } from "../queue/jupiter-queue";
import { ProviderUnavailableError, redactUrl } from "../providers/http";
import { redactAddress } from "../store/receipt-store";
import { toDisplayToken, type Units } from "./arithmetic";

const JUPITER_ORDER_URL = "https://api.jup.ag/swap/v2/order";
const SLIPPAGE_BPS = 50;
const EXCLUDED_ROUTERS = "jupiterz";

/** Freshness policy (SPEC-BE §5.5): a token quote lives at most 20 s; the /order payload carries no expiry of its own. */
const QUOTE_TTL_MS = 20_000;
const QUOTE_DEDUP_TTL_SECONDS = QUOTE_TTL_MS / 1000;

/** Signature fee + prioritization fee = the external lamport estimate Tasks 24/26 multiply by solPrice(). */
const SIGNATURE_FEE_LAMPORTS = 5000;
const DEFAULT_PRIORITIZATION_FEE_LAMPORTS = 100_000;

/** The comparison flow's cash leg is always USDC (side "buy"). */
const USDC_DECIMALS = 6;

const FORMULA_VERSION = "quote-price@1";
const QUOTE_SOURCE_REF = "jupiter:swap/v2/order";

// ---------------------------------------------------------------------------
// Params, hashes, fee estimate
// ---------------------------------------------------------------------------

export interface JupiterOrderParamsInput {
  inputMint: string;
  outputMint: string;
  amountBase: string;
  taker?: string;
}

/**
 * `/order` query params under the ADR-007 router policy. The taker param is
 * set only for the funded-taker flow; `receiver` and `payer` never appear
 * (Dflow/OKX-style receiver/payer redirection is out of policy).
 */
export function jupiterOrderParams(input: JupiterOrderParamsInput): URLSearchParams {
  const params = new URLSearchParams({
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amount: input.amountBase,
    swapMode: "ExactIn",
    slippageBps: String(SLIPPAGE_BPS),
    excludeRouters: EXCLUDED_ROUTERS,
  });
  if (input.taker !== undefined) params.set("taker", input.taker);
  return params;
}

/** Router-set identity (SPEC-BE §5.6): sha256 over the sorted ammKey list. */
export function routerSetHashOf(routePlan: RoutePlanStep[]): string {
  const ammKeys = routePlan.map((step) => step.swapInfo.ammKey).sort();
  return `sha256:${createHash("sha256").update(JSON.stringify(ammKeys)).digest("hex")}`;
}

/**
 * External (non-USDC) fee estimate in lamports: 5000 for the signature plus
 * the response's `prioritizationFeeLamports`, defaulting to 100000 when the
 * payload omits it. Callers multiply by `solPrice()` (Tasks 24/26).
 */
export function externalFeeLamports(res: { prioritizationFeeLamports?: number | null }): number {
  return SIGNATURE_FEE_LAMPORTS + (res.prioritizationFeeLamports ?? DEFAULT_PRIORITIZATION_FEE_LAMPORTS);
}

// ---------------------------------------------------------------------------
// Order-response assertion
// ---------------------------------------------------------------------------

/**
 * Thrown by `assertOrderResponse`; `blocked` carries the mapped canonical
 * block reason for the API layer's HTTP 200 `BlockedReceipt` (SPEC-BE §6).
 */
export class InvalidOrderResponseError extends Error {
  readonly blocked: StageBlocked;

  constructor(blocked: StageBlocked) {
    super(`${blocked.reason}: ${blocked.explanation}`);
    this.name = "InvalidOrderResponseError";
    this.blocked = blocked;
  }
}

/**
 * Asserts an /order response is a usable manual-mode preview (ADR-007),
 * mapped to canonical block reasons:
 *
 * 1. `transaction: ""` — the funded taker's order could not be built; the
 *    provider `errorCode` is preserved in the detail (the Gate B fixture
 *    carries no `mode`, so this check runs first),
 * 2. `mode !== "manual"` — the asserted router policy did not hold,
 * 3. no route / `routePlan: []` — SPEC-FE §5 routes "no quote" to
 *    CG_INSUFFICIENT_LIQUIDITY naming jupiter.
 */
export function assertOrderResponse(res: unknown): void {
  const record = (res ?? {}) as Record<string, unknown>;
  if (record.transaction === "") {
    throw new InvalidOrderResponseError({
      reason: "FUNDED_TAKER_INSUFFICIENT",
      explanation:
        "Jupiter could not build the order for the funded taker; the empty transaction carries the provider error code and is never a preview.",
      detail: {
        errorCode: typeof record.errorCode === "number" ? record.errorCode : null,
        error: typeof record.error === "string" ? record.error : null,
      },
    });
  }
  if (record.mode !== "manual") {
    throw new InvalidOrderResponseError({
      reason: "ROUTER_MISMATCH",
      explanation: `Jupiter /order returned mode ${String(record.mode)}; the asserted manual mode (ADR-007) did not hold.`,
      detail: { mode: record.mode ?? null },
    });
  }
  if (!Array.isArray(record.routePlan) || record.routePlan.length === 0) {
    throw new InvalidOrderResponseError({
      reason: "CG_INSUFFICIENT_LIQUIDITY",
      explanation: "Jupiter returned no route for the requested size.",
      detail: { source: "jupiter" },
    });
  }
}

// ---------------------------------------------------------------------------
// Strict response shape (post-assertion) and ExecutableQuote construction
// ---------------------------------------------------------------------------

/**
 * The fields the ExecutableQuote is built from, parsed only after
 * `assertOrderResponse` passed. Live-shape facts pinned by the Task-7
 * capture: `lastValidBlockHeight` may arrive as a string; `feeBps`,
 * `platformFee`, `prioritizationFeeLamports`, `taker` and `transaction`
 * are optional/nullable. Anything missing here is an unusable payload and
 * fails closed as transport — never coerced (units doctrine, §5.2).
 */
const OrderForQuoteSchema = z.object({
  mode: z.literal("manual"),
  inAmount: z.string().regex(/^\d+$/),
  outAmount: z.string().regex(/^\d+$/),
  routePlan: z.array(RoutePlanStepSchema).min(1),
  requestId: z.string().min(1),
  // Quote-only (comparison) payloads never carry a blockhash context (the
  // recorded live no-taker capture, ruling 2026-12-06): absent or null
  // parses to null and is carried honestly. A PRESENT value must still be a
  // positive-safe-integer — present-but-invalid fails closed as transport.
  lastValidBlockHeight: z
    .union([z.number(), z.string().regex(/^\d+$/)])
    .transform(Number)
    .refine((n) => Number.isSafeInteger(n) && n > 0)
    .nullable()
    .optional(),
  feeBps: z.number().int().nullable().optional(),
  platformFee: z.unknown().optional(),
  prioritizationFeeLamports: z.number().nullable().optional(),
  taker: z.string().min(1).nullable().optional(),
  transaction: z.string().nullable().optional(),
});

type OrderForQuote = z.infer<typeof OrderForQuoteSchema>;

/** Base-unit integer string → token-amount decimal string (never a float multiply). */
function baseUnitsToToken(amountBase: string, decimals: number): string {
  if (decimals === 0) return amountBase;
  const padded = amountBase.padStart(decimals + 1, "0");
  return `${padded.slice(0, padded.length - decimals)}.${padded.slice(padded.length - decimals)}`;
}

function toExecutableQuote(order: OrderForQuote, units: Units, nowMs: number): ExecutableQuote {
  const outAmountDisplay = toDisplayToken(baseUnitsToToken(order.outAmount, units.decimals), units);
  const usdcIn = Number(baseUnitsToToken(order.inAmount, USDC_DECIMALS));
  const createdAt = new Date(nowMs).toISOString();
  return {
    side: "buy",
    inputMint: order.routePlan[0].swapInfo.inputMint,
    outputMint: order.routePlan[order.routePlan.length - 1].swapInfo.outputMint,
    inAmountBase: order.inAmount,
    outAmountBase: order.outAmount,
    outAmountDisplay,
    price: {
      value: Math.round((usdcIn / Number(outAmountDisplay)) * 1e6) / 1e6,
      unit: "usd",
      priceBasis: "display",
      amountBasis: "display",
      sourceRef: QUOTE_SOURCE_REF,
      asOf: createdAt,
      formulaVersion: FORMULA_VERSION,
    },
    routers: [...new Set(order.routePlan.map((step) => step.swapInfo.label))],
    routerSetHash: routerSetHashOf(order.routePlan),
    routePlan: order.routePlan,
    slippageBps: SLIPPAGE_BPS,
    feeBps: order.feeBps ?? null,
    platformFee: order.platformFee ?? null,
    takerHash: order.taker ? redactAddress(order.taker) : null,
    requestId: order.requestId,
    createdAt,
    expiresAt: new Date(nowMs + QUOTE_TTL_MS).toISOString(),
    mode: "manual",
    lastValidBlockHeight: order.lastValidBlockHeight ?? null,
  };
}

// ---------------------------------------------------------------------------
// Service results
// ---------------------------------------------------------------------------

export interface ComparisonQuoteInput {
  inputMint: string;
  outputMint: string;
  amountBase: string;
  sessionState: SessionState;
  /** Output-token units for the display amount (SPEC-BE §5.2). */
  units: Units;
  /**
   * The caller's fresh policy router-set hash; a stored dedup entry whose
   * hash differs is a miss (a cache hit is never conflated with a policy
   * mismatch, SPEC-BE §5.7).
   */
  expectedRouterSetHash?: string;
  /** Wall clock; defaults to Date.now. */
  nowMs?: number;
}

export type QuoteResult =
  | { quote: ExecutableQuote; routePlan: RoutePlanStep[]; externalFeeLamports: number }
  | { blocked: StageBlocked }
  | { transport: ProviderUnavailableError }
  | { transport: { provider: "jupiter"; retryAfterMs: number } };

export interface TakerQuoteInput {
  inputMint: string;
  outputMint: string;
  amountBase: string;
  taker: string;
  units: Units;
  /** Wall clock; defaults to Date.now. */
  nowMs?: number;
}

export type TakerQuoteResult =
  | {
      quote: ExecutableQuote;
      routePlan: RoutePlanStep[];
      unsignedTransaction: string;
      externalFeeLamports: number;
    }
  | { blocked: StageBlocked }
  | { transport: ProviderUnavailableError }
  | { transport: { provider: "jupiter"; retryAfterMs: number } };

// ---------------------------------------------------------------------------
// Shared flow internals
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/**
 * Queue admission with the single-retry doctrine (SPEC-BE §5.7): one
 * refusal waits `retryAfterMs` and re-acquires; a second refusal gives up.
 */
async function admitOnce(
  queue: JupiterQueue,
  kind: AcquireKind,
): Promise<{ ok: true } | { ok: false; retryAfterMs: number }> {
  let admission = await queue.acquire(kind);
  if (admission.admitted) return { ok: true };
  await sleep(admission.retryAfterMs);
  admission = await queue.acquire(kind);
  if (admission.admitted) return { ok: true };
  return { ok: false, retryAfterMs: admission.retryAfterMs };
}

type FetchOutcome = { ok: true; body: unknown } | { ok: false; transport: ProviderUnavailableError };

/** One `/order` GET; provider failures surface as transport, never retried here (the queue owns pacing). */
async function fetchOrderBody(
  params: URLSearchParams,
  fetchImpl: typeof fetch,
): Promise<FetchOutcome> {
  const url = `${JUPITER_ORDER_URL}?${params.toString()}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { accept: "application/json" },
    });
  } catch (err) {
    return {
      ok: false,
      transport:
        err instanceof ProviderUnavailableError
          ? err
          : new ProviderUnavailableError(0, err instanceof Error ? err.message : String(err), undefined, redactUrl(url)),
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      transport: new ProviderUnavailableError(res.status, await res.text(), undefined, redactUrl(url)),
    };
  }
  try {
    return { ok: true, body: (await res.json()) as unknown };
  } catch (err) {
    return {
      ok: false,
      transport: new ProviderUnavailableError(
        0,
        `unparsable /order JSON: ${err instanceof Error ? err.message : String(err)}`,
      ),
    };
  }
}

type BuiltOrder = { order: OrderForQuote } | { blocked: StageBlocked } | { transport: ProviderUnavailableError };

/** Asserts the raw payload, then parses the strict quote-building shape; unusable payloads fail closed as transport. */
function buildOrder(body: unknown): BuiltOrder {
  try {
    assertOrderResponse(body);
  } catch (err) {
    if (err instanceof InvalidOrderResponseError) return { blocked: err.blocked };
    throw err;
  }
  const parsed = OrderForQuoteSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      transport: new ProviderUnavailableError(
        0,
        `unusable /order payload: ${issue?.path.map(String).join(".") || "shape"} invalid`,
      ),
    };
  }
  return { order: parsed.data };
}

// ---------------------------------------------------------------------------
// Flows
// ---------------------------------------------------------------------------

/**
 * Quote-only comparison quote (SPEC-BE §5.7): dedup lookup BEFORE any
 * Jupiter HTTP call, `kind: "normal"` admission, and a put-if-absent dedup
 * write of the built quote for the next identical (asset, amount) request.
 */
export async function getComparisonQuote(
  input: ComparisonQuoteInput,
  queue: JupiterQueue,
  fetchImpl: typeof fetch,
): Promise<QuoteResult> {
  const request: QuoteOnlyRequest = {
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amountBase: input.amountBase,
    side: "buy",
    slippageBps: SLIPPAGE_BPS,
    sessionState: input.sessionState,
  };
  const dedupKey = queue.dedupKeyFor(request);
  const cached = await queue.getDedupQuote(dedupKey, input.expectedRouterSetHash);
  if (cached.hit) {
    return {
      quote: cached.quote,
      routePlan: cached.routePlan,
      externalFeeLamports: cached.externalFeeLamports,
    };
  }

  const admission = await admitOnce(queue, "normal");
  if (!admission.ok) {
    return { transport: { provider: "jupiter", retryAfterMs: admission.retryAfterMs } };
  }

  const fetched = await fetchOrderBody(jupiterOrderParams(request), fetchImpl);
  if (!fetched.ok) return { transport: fetched.transport };
  const built = buildOrder(fetched.body);
  if (!("order" in built)) return built;

  const quote = toExecutableQuote(built.order, input.units, input.nowMs ?? Date.now());
  const feeLamports = externalFeeLamports(built.order);
  await queue.putDedupQuote(dedupKey, QUOTE_DEDUP_TTL_SECONDS, {
    routerSetHash: quote.routerSetHash,
    quote,
    routePlan: built.order.routePlan,
    externalFeeLamports: feeLamports,
  });
  return { quote, routePlan: built.order.routePlan, externalFeeLamports: feeLamports };
}

/**
 * Funded-taker preview order (SPEC-BE §5.7): `kind: "reserve"` always, a
 * fresh `/order` every call, never dedup-eligible — taker transactions and
 * requestIds are never shared or reused. The unsigned transaction rides
 * outside the ExecutableQuote, which never carries one (SPEC-BE §2.2).
 */
export async function getTakerTransaction(
  input: TakerQuoteInput,
  queue: JupiterQueue,
  fetchImpl: typeof fetch,
): Promise<TakerQuoteResult> {
  const admission = await admitOnce(queue, "reserve");
  if (!admission.ok) {
    return { transport: { provider: "jupiter", retryAfterMs: admission.retryAfterMs } };
  }

  const fetched = await fetchOrderBody(
    jupiterOrderParams({
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      amountBase: input.amountBase,
      taker: input.taker,
    }),
    fetchImpl,
  );
  if (!fetched.ok) return { transport: fetched.transport };
  const built = buildOrder(fetched.body);
  if (!("order" in built)) return built;
  const { transaction } = built.order;
  if (transaction == null) {
    return {
      transport: new ProviderUnavailableError(0, "taker /order carried no transaction to preview"),
    };
  }
  // Transaction-bearing quotes keep the strict requirement (ruling
  // 2026-12-06): BLOCKHASH_EXPIRED is meaningful only with a built tx, so a
  // taker order without a positive blockhash context is unusable.
  if (built.order.lastValidBlockHeight == null) {
    return {
      transport: new ProviderUnavailableError(
        0,
        "taker /order carried no lastValidBlockHeight",
      ),
    };
  }

  const quote = toExecutableQuote(built.order, input.units, input.nowMs ?? Date.now());
  return {
    quote,
    routePlan: built.order.routePlan,
    unsignedTransaction: transaction,
    externalFeeLamports: externalFeeLamports(built.order),
  };
}
