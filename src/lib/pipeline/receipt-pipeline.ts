/**
 * Receipt and preview pipeline (Task 26; SPEC-BE §6.1/§6.2/§6/§7, §4 stage
 * order). Pure over an injected `Deps` record — providers, kv, queue, clock
 * are parameters, so tests inject fakes and never touch a network; the API
 * routes construct real deps (`buildDeps`) and delegate to the two handlers.
 *
 * Domain failures return `BlockedReceipt` copies filled from `COPY_DECK`
 * (non-advisory language enforced at composition, SPEC-BE §10; `{variant}`
 * placeholders substituted server-side per the T2 ruling). Transport
 * failures stay transport: CoinGecko and Alpaca outages map to the 200
 * domain blocks `CG_PROVIDER_UNAVAILABLE` / `SESSION_UNKNOWN`; xstocks,
 * Solana RPC and Jupiter outages throw `TransportUnavailableError` and the
 * handler answers 503 `{ provider, status, errorClass }` (Jupiter queue
 * double-refusal adds `retryAfterMs`). Composes over the Task 25 deterministic composer and
 * stores receipts under the 24h TTL; the preview flow re-verifies every
 * gate against fresh reads before requesting the taker order — no gate
 * failure ever reaches a Jupiter taker request (SPEC-BE §7 ordering).
 */

import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import { loadSupportedAssets } from "../config/catalogue";
import type { Env } from "../config/env";
import { AmountUsdSchema } from "../config/env";
import { isRegionDisabled, REGION_PROHIBITED_CODES } from "../config/region";
import { loadReferenceSemantics } from "../config/reference-semantics";
import { BlockedReceiptSchema } from "../contracts/blocked";
import type { BlockedReceipt, StageBlocked } from "../contracts/blocked";
import type {
  ExecutableQuote,
  MultiplierEvidence,
  PreflightRecord,
  ReferenceSnapshot,
  RouteHop,
  VerificationRecord,
} from "../contracts/entities";
import { PreviewSuccessSchema } from "../contracts/preview";
import type { PreviewSuccess } from "../contracts/preview";
import type { Receipt } from "../contracts/receipt";
import { COPY_DECK } from "../copy/blocked-copy";
import { convertAmountUsdToUsdcBase, SIZE_IMPACT_MIN_USD, type Units } from "../domain/arithmetic";
import { decodeTransaction } from "../domain/decode";
import type { IdentityResult } from "../domain/identity";
import { IdentityConflictError, resolveIdentity, UnsupportedAssetError } from "../domain/identity";
import { evaluateMultiplier } from "../domain/multiplier";
import { evaluateOnchainGate } from "../domain/onchain";
import type { PreflightResult } from "../domain/preflight";
import { runPreflight } from "../domain/preflight";
import { buildReferenceSnapshot } from "../domain/reference";
import { composeReceipt } from "../domain/receipt-composer";
import { externalFeeLamports, getComparisonQuote, getTakerTransaction } from "../domain/quote";
import { verifyRoute } from "../domain/route-gate";
import { createAlpacaClient, type AlpacaClient } from "../providers/alpaca";
import { createCoingeckoClient, type CoingeckoClient } from "../providers/coingecko";
import { ProviderUnavailableError } from "../providers/http";
import {
  createSolanaClient,
  USDC_MINT,
  type MintExtensionState,
  type SolanaClient,
} from "../providers/solana";
import { createXstocksClient, type XstocksClient } from "../providers/xstocks";
import type {
  XstocksIssuerStatus,
  XstocksMultiplier,
  XstocksMultiplierHistoryRow,
} from "../providers/xstocks";
import { JupiterQueue } from "../queue/jupiter-queue";
import { makeKvStore, type KvStore } from "../store/kv";
import { loadReceipt, saveReceipt } from "../store/receipt-store";
import type { SupportedAsset } from "../config/evidence.generated";

/**
 * Transport failure of a provider whose outage is never a domain block:
 * xstocks, Solana RPC and Jupiter. The handler maps it to 503
 * `{ provider, status, errorClass }` (plus `retryAfterMs` for a Jupiter
 * queue double-refusal); `status` mirrors the upstream HTTP status (0 when
 * no exchange happened) and `errorClass` is "non_2xx" or "transport".
 */
export class TransportUnavailableError extends Error {
  readonly provider: string;
  readonly retryAfterMs?: number;
  /** Upstream HTTP status; 0 when no HTTP exchange happened (transport failure). */
  readonly status: number;
  /** Coarse class: "non_2xx" for a completed failing exchange, "transport" otherwise. */
  readonly errorClass: "non_2xx" | "transport";

  constructor(provider: string, retryAfterMs?: number, upstreamStatus?: number) {
    super(
      retryAfterMs === undefined
        ? `provider ${provider} is unavailable`
        : `provider ${provider} refused, retry after ${retryAfterMs}ms`,
    );
    this.name = "TransportUnavailableError";
    this.provider = provider;
    this.retryAfterMs = retryAfterMs;
    this.status = upstreamStatus ?? 0;
    this.errorClass = this.status === 0 ? "transport" : "non_2xx";
  }
}

/** Injected collaborators; every field is a test seam (SPEC-BE §9.1 style). */
export interface PipelineDeps {
  readonly env: Env;
  readonly kv: KvStore;
  readonly cg: CoingeckoClient;
  readonly alpaca: AlpacaClient;
  readonly xstocks: XstocksClient;
  readonly solana: SolanaClient;
  readonly queue: JupiterQueue;
  readonly now: () => number;
  /** Defaults to `REGION_PROHIBITED_CODES` (empty until Task 58). */
  readonly prohibitedRegions?: readonly string[];
  /** Defaults to `loadSupportedAssets({ env })`; injectable for tests. */
  readonly supportedAssets?: readonly SupportedAsset[];
  /** Jupiter /order HTTP transport; defaults to the ambient fetch. */
  readonly fetchImpl?: typeof fetch;
}

/** ≥2.1s spacing between queue admissions (SPEC-BE §5.7, keyless cap 30 rpm). */
const QUEUE_MIN_SPACING_MS = 2100;

/** Constructs the real dependency graph from the parsed environment. */
export function buildDeps(env: Env): PipelineDeps {
  const kv = makeKvStore(env);
  return {
    env,
    kv,
    cg: createCoingeckoClient({ apiKey: env.COINGECKO_API_KEY }),
    alpaca: createAlpacaClient({
      keyId: env.ALPACA_API_KEY_ID,
      secretKey: env.ALPACA_API_SECRET_KEY,
    }),
    xstocks: createXstocksClient(),
    solana: createSolanaClient({ rpcUrl: env.SOLANA_RPC_URL }),
    queue: new JupiterQueue(kv, {
      normalPerMinute: env.JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE,
      reservePerMinute: env.JUPITER_PREVIEW_RESERVE_PER_MINUTE,
      minSpacingMs: QUEUE_MIN_SPACING_MS,
    }),
    now: Date.now,
  };
}

// ---------------------------------------------------------------------------
// Blocked-receipt composition (deck-filled, placeholder-substituted)
// ---------------------------------------------------------------------------

interface CopyValues {
  readonly "issuer-name"?: string;
  readonly ticker?: string;
  readonly variant?: string;
}

/** Server-side placeholder substitution (T2 ruling): no literal "{...}" ever ships. */
function substituteCopy(text: string, values: CopyValues): string {
  return text.replace(/\{([a-z-]+)\}/g, (whole, key: string) => {
    const value = values[key as keyof CopyValues];
    if (value === undefined) {
      throw new RangeError(`blocked copy placeholder ${whole} has no flow value`);
    }
    return value;
  });
}

/** Fills a stage failure into a canonical `BlockedReceipt` from the copy deck. */
function blockedReceipt(stage: StageBlocked, values: CopyValues, nowMs: number): BlockedReceipt {
  const deck = COPY_DECK[stage.reason];
  const receipt = BlockedReceiptSchema.parse({
    status: "blocked",
    reason: stage.reason,
    explanation: substituteCopy(`${deck.whatFailed} ${deck.whyItMatters}`, values),
    safeNextAction: substituteCopy(deck.safeNextAction, values),
    detail: stage.detail,
    asOf: new Date(nowMs).toISOString(),
  });
  return receipt;
}

/** Wraps a provider outage as transport for the providers that answer 503. */
function toTransportError(err: unknown, provider: string): TransportUnavailableError {
  if (err instanceof ProviderUnavailableError) {
    logProviderFailure(provider, err);
    return new TransportUnavailableError(provider, undefined, err.status);
  }
  // Not a recognized transport shape: propagate loudly (a bug, not an outage).
  throw err;
}

function sha256Of(value: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

// ---------------------------------------------------------------------------
// Shared stage runners
// ---------------------------------------------------------------------------

/** A stage failure or transport throw, already mapped to its response shape. */
type StageFailure = { blocked: BlockedReceipt };

/** Provenance of one gate evaluation, on the pipeline's frozen clock. */
function buildRecord(input: {
  provider: "coingecko" | "alpaca";
  endpoint: string;
  state: "verified";
  identifiers: Record<string, string>;
  responseHash: string;
  formulaVersion: string;
  nowMs: number;
}): VerificationRecord {
  const at = new Date(input.nowMs).toISOString();
  return {
    provider: input.provider,
    endpoint: input.endpoint,
    state: input.state,
    identifiers: input.identifiers,
    responseHash: input.responseHash,
    formulaVersion: input.formulaVersion,
    observedAt: at,
    fetchedAt: at,
  };
}

/** Identity leg record: provenance of the canonical mint agreement. */
function identityCheckRecord(
  symbol: string,
  rwaId: string,
  mint: string,
  identity: unknown,
  nowMs: number,
): VerificationRecord {
  return buildRecord({
    provider: "coingecko",
    endpoint: `/rwas/${encodeURIComponent(rwaId)}?tokens=true&tokenized_market_data=true`,
    state: "verified",
    identifiers: { symbol, rwaId, mint },
    responseHash: sha256Of(identity),
    formulaVersion: "identity@1",
    nowMs,
  });
}

type IdentityResultOrBlock = { identity: IdentityResult } | StageFailure;

/** Resolves identity or maps its exact failure (asset conflict/outage). */
async function resolveIdentityOrBlock(
  symbol: string,
  supported: readonly SupportedAsset[],
  cg: CoingeckoClient,
  values: CopyValues,
  nowMs: number,
): Promise<IdentityResultOrBlock> {
  try {
    const identity = await resolveIdentity(symbol, [...supported], cg);
    return { identity };
  } catch (err) {
    if (err instanceof UnsupportedAssetError) {
      return {
        blocked: blockedReceipt(
          {
            reason: "UNSUPPORTED_ASSET",
            explanation: "",
            detail: { ...err.detail, alternatives: supported.map((asset) => asset.symbol) },
          },
          values,
          nowMs,
        ),
      };
    }
    if (err instanceof IdentityConflictError) {
      return {
        blocked: blockedReceipt(
          { reason: "CG_IDENTITY_CONFLICT", explanation: "", detail: err.detail },
          values,
          nowMs,
        ),
      };
    }
    if (err instanceof ProviderUnavailableError) {
      return {
        blocked: blockedReceipt(
          {
            reason: "CG_PROVIDER_UNAVAILABLE",
            explanation: "",
            detail: { provider: "coingecko", status: err.status },
          },
          values,
          nowMs,
        ),
      };
    }
    throw err;
  }
}

interface MultiplierState {
  readonly xstocks: XstocksMultiplier | null;
  readonly history: XstocksMultiplierHistoryRow[];
  readonly extensions: MintExtensionState;
}

/** Reads both multiplier sources (xStocks API + onchain Scaled UI config). */
async function readMultiplierState(
  deps: PipelineDeps,
  symbol: string,
  mint: string,
): Promise<MultiplierState> {
  let xstocks: XstocksMultiplier | null;
  let history: XstocksMultiplierHistoryRow[];
  try {
    [xstocks, history] = await Promise.all([
      deps.xstocks.getMultiplier(symbol),
      deps.xstocks.getMultiplierHistory(symbol),
    ]);
  } catch (err) {
    throw toTransportError(err, "xstocks");
  }
  const extensions = await readMintExtensions(deps, mint);
  return { xstocks, history, extensions };
}

async function readMintExtensions(deps: PipelineDeps, mint: string): Promise<MintExtensionState> {
  try {
    return await deps.solana.getMintExtensions(mint);
  } catch (err) {
    throw toTransportError(err, "solana_rpc");
  }
}

async function readBlockHeight(deps: PipelineDeps): Promise<number> {
  try {
    return await deps.solana.getBlockHeight();
  } catch (err) {
    throw toTransportError(err, "solana_rpc");
  }
}

/** Evaluates the dual-source multiplier gate over fresh reads. */
function evaluateMultiplierOrBlock(
  state: MultiplierState,
  mint: string,
  nowMs: number,
  slot: number,
  values: CopyValues,
  symbol: string,
): { evidence: MultiplierEvidence } | StageFailure {
  const result = evaluateMultiplier({
    symbol,
    xstocks: state.xstocks,
    history: state.history,
    onchainScaled: state.extensions.scaledMultiplier,
    nowMs,
    mint,
    onchainNewScaled: state.extensions.newScaledMultiplier,
    onchainEffectiveTimestampSec: state.extensions.newMultiplierEffectiveTimestamp,
    onchainSlot: slot,
    onchainObservedAtMs: nowMs,
    xstocksObservedAtMs: nowMs,
  });
  if (result.status === "blocked") {
    return {
      blocked: blockedReceipt(
        { reason: result.blockReason, explanation: "", detail: { ...result.diagnostic } },
        values,
        nowMs,
      ),
    };
  }
  return { evidence: result.evidence };
}

/** Reads the issuer status trio (display context; transport maps to 503). */
async function readIssuerStatus(deps: PipelineDeps, symbol: string): Promise<XstocksIssuerStatus> {
  try {
    return await deps.xstocks.getIssuerStatus(symbol);
  } catch (err) {
    throw toTransportError(err, "xstocks");
  }
}

/** Server-side diagnosis log for a provider outage; the body excerpt NEVER reaches the 503 response. */
function logProviderFailure(provider: string, err: ProviderUnavailableError): void {
  console.error(
    JSON.stringify({
      event: "provider_unavailable",
      provider,
      status: err.status,
      url: err.url ?? null,
      bodyExcerpt: err.body.slice(0, 200),
    }),
  );
}

/** Maps a quote-service transport result onto the pipeline's transport error. */
function quoteTransportError(
  transport: ProviderUnavailableError | { provider: "jupiter"; retryAfterMs: number },
): TransportUnavailableError {
  if (transport instanceof ProviderUnavailableError) {
    logProviderFailure("jupiter", transport);
    return new TransportUnavailableError("jupiter", undefined, transport.status);
  }
  return new TransportUnavailableError("jupiter", transport.retryAfterMs);
}

/** Runs the route gate, mapping a CoinGecko outage to the 200 domain block. */
async function verifyRouteOrBlock(
  routePlan: ExecutableQuote["routePlan"],
  xstocksMint: string,
  cg: CoingeckoClient,
  values: CopyValues,
  nowMs: number,
): Promise<{ hops: RouteHop[] } | StageFailure> {
  try {
    const result = await verifyRoute({ routePlan, xstocksMint, cg, nowMs });
    if ("blocked" in result) {
      return { blocked: blockedReceipt(result.blocked, values, nowMs) };
    }
    return { hops: result.hops };
  } catch (err) {
    if (err instanceof ProviderUnavailableError) {
      return {
        blocked: blockedReceipt(
          {
            reason: "CG_PROVIDER_UNAVAILABLE",
            explanation: "",
            detail: { provider: "coingecko", status: err.status },
          },
          values,
          nowMs,
        ),
      };
    }
    throw err;
  }
}

interface PreflightOutcome {
  readonly record: PreflightRecord | null;
}

/**
 * Runs the funded-taker preflight when a taker is configured. The result is
 * data, never a decision: a shortfall rides on the ok receipt (SPEC-BE §7);
 * only the preview flow blocks on it.
 */
async function runPreflightOrNull(
  deps: PipelineDeps,
  taker: string | undefined,
  amountUsd: number,
  externalFeeLamportsEstimate: number,
  solUsd: number,
  nowMs: number,
): Promise<PreflightOutcome> {
  if (taker === undefined) {
    return { record: null };
  }
  try {
    const result = await runPreflight({
      taker,
      amountUsd,
      solana: deps.solana,
      externalFeeLamports: externalFeeLamportsEstimate,
      solUsd,
      nowMs,
    });
    return { record: result.record };
  } catch (err) {
    throw toTransportError(err, "solana_rpc");
  }
}

// ---------------------------------------------------------------------------
// Receipt flow (SPEC-BE §6.1)
// ---------------------------------------------------------------------------

export interface ReceiptFlowInput {
  readonly asset: string;
  readonly amountUsd: number;
  /** §6.1 explicit taker; the route validates it against the env value. */
  readonly taker?: string;
}

/**
 * The comparison pipeline: identity → session/reference → multiplier →
 * onchain → comparison quote + the pinned $25 size-impact quote → route
 * gate → arithmetic → compose. Preflight runs whenever a funded taker is
 * configured (env, or the §6.1 query param on the gate path) and a taker
 * `/order` is never requested from this flow.
 */
export async function runReceiptFlow(
  deps: PipelineDeps,
  input: ReceiptFlowInput,
): Promise<Receipt | BlockedReceipt> {
  const nowMs = deps.now();
  const supported = deps.supportedAssets ?? loadSupportedAssets({ env: deps.env });

  const identityOutcome = await resolveIdentityOrBlock(input.asset, supported, deps.cg, {}, nowMs);
  if ("blocked" in identityOutcome) return identityOutcome.blocked;
  const identity = identityOutcome.identity;
  const mint = identity.xstocks.mint;
  if (mint === null) {
    return blockedReceipt(
      {
        reason: "CG_IDENTITY_CONFLICT",
        explanation: "",
        detail: { symbol: input.asset, cause: "verified identity carries no mint" },
      },
      {},
      nowMs,
    );
  }
  const values: CopyValues = {
    "issuer-name": identity.xstocks.issuerName,
    ticker: identity.underlying.symbol,
    variant: identity.xstocks.rawSymbol,
  };

  const extensions = await readMintExtensions(deps, mint);

  const referenceOutcome = await (async (): Promise<
    { snapshot: ReferenceSnapshot } | StageFailure
  > => {
    try {
      const outcome = await buildReferenceSnapshot({
        symbol: identity.underlying.symbol,
        alpaca: deps.alpaca,
        semantics: loadReferenceSemantics(),
        nowUtc: new Date(nowMs).toISOString(),
      });
      if ("blocked" in outcome) {
        return { blocked: blockedReceipt(outcome.blocked, values, nowMs) };
      }
      return outcome;
    } catch (err) {
      if (err instanceof ProviderUnavailableError) {
        return {
          blocked: blockedReceipt(
            {
              reason: "SESSION_UNKNOWN",
              explanation: "",
              detail: { provider: "alpaca", status: err.status },
            },
            values,
            nowMs,
          ),
        };
      }
      throw err;
    }
  })();
  if ("blocked" in referenceOutcome) return referenceOutcome.blocked;
  const snapshot = referenceOutcome.snapshot;

  const slot = await readBlockHeight(deps);
  const multiplierState = await readMultiplierState(deps, identity.xstocks.rawSymbol, mint);
  const multiplierOutcome = evaluateMultiplierOrBlock(multiplierState, mint, nowMs, slot, values, identity.xstocks.rawSymbol);
  if ("blocked" in multiplierOutcome) return multiplierOutcome.blocked;
  const multiplier = multiplierOutcome.evidence;

  const issuerStatus = await readIssuerStatus(deps, identity.xstocks.rawSymbol);
  const observedAt = new Date(nowMs).toISOString();
  const onchain = evaluateOnchainGate({
    extensions,
    issuerStatus,
    sessionState: snapshot.session.state,
    pausedObservedSlot: slot,
    pausedObservedAt: observedAt,
    hookObservedAt: observedAt,
  });
  if (onchain.blocked !== null) {
    return blockedReceipt(
      { reason: onchain.blocked.reason, explanation: "", detail: onchain.blocked.detail },
      values,
      nowMs,
    );
  }

  const units: Units = { m: multiplier.api.currentMultiplier, decimals: extensions.decimals ?? 0 };
  const amountBase = convertAmountUsdToUsdcBase(input.amountUsd);
  const fetchImpl = deps.fetchImpl ?? fetch;

  const comparison = await getComparisonQuote(
    {
      inputMint: USDC_MINT,
      outputMint: mint,
      amountBase,
      sessionState: snapshot.session.state,
      units,
    },
    deps.queue,
    fetchImpl,
  );
  if ("transport" in comparison) throw quoteTransportError(comparison.transport);
  if ("blocked" in comparison) return blockedReceipt(comparison.blocked, values, nowMs);

  // The pinned $25 size-impact quote: a diagnostic, never a gate — its own
  // failure honestly nulls the diagnostic (units doctrine) while transport
  // still answers 503.
  let sizeImpactQuote: ExecutableQuote | null = null;
  const minQuote = await getComparisonQuote(
    {
      inputMint: USDC_MINT,
      outputMint: mint,
      amountBase: convertAmountUsdToUsdcBase(SIZE_IMPACT_MIN_USD),
      sessionState: snapshot.session.state,
      units,
    },
    deps.queue,
    fetchImpl,
  );
  if ("transport" in minQuote) throw quoteTransportError(minQuote.transport);
  if ("quote" in minQuote) sizeImpactQuote = minQuote.quote;

  const routeGate = await verifyRouteOrBlock(comparison.routePlan, mint, deps.cg, values, nowMs);
  if ("blocked" in routeGate) return routeGate.blocked;

  let solUsd: number;
  try {
    solUsd = await deps.cg.solPrice();
  } catch (err) {
    if (err instanceof ProviderUnavailableError) {
      return blockedReceipt(
        {
          reason: "CG_PROVIDER_UNAVAILABLE",
          explanation: "",
          detail: { provider: "coingecko", status: err.status },
        },
        values,
        nowMs,
      );
    }
    throw err;
  }
  const feeLamports = comparison.externalFeeLamports;
  const externalNetworkFeeUsd = (feeLamports / 1e9) * solUsd;

  const taker = deps.env.FUNDED_TAKER_PUBLIC_ADDRESS ?? input.taker;
  const preflight = await runPreflightOrNull(
    deps,
    taker,
    input.amountUsd,
    feeLamports,
    solUsd,
    nowMs,
  );

  const receipt = composeReceipt({
    identity,
    mintRead: extensions,
    reference: snapshot,
    quote: comparison.quote,
    sizeImpactQuote,
    routeHops: routeGate.hops,
    onchain: { warning: onchain.warning, evidence: onchain.evidence },
    multiplier,
    preflight: preflight.record,
    amountUsd: input.amountUsd,
    externalNetworkFeeUsd,
    checks: [
      identityCheckRecord(
        identity.underlying.symbol,
        identity.underlying.rwaId,
        mint,
        identity.xstocks,
        nowMs,
      ),
      buildRecord({
        provider: "alpaca",
        endpoint: `/v2/stocks/${identity.underlying.symbol}/snapshot`,
        state: "verified",
        identifiers: { symbol: identity.underlying.symbol, feed: "iex" },
        responseHash: sha256Of(snapshot),
        formulaVersion: "reference@1",
        nowMs,
      }),
      buildRecord({
        provider: "coingecko",
        endpoint: "/simple/price?ids=solana&vs_currencies=usd",
        state: "verified",
        identifiers: { pair: "SOL/USD" },
        responseHash: sha256Of({ solUsd }),
        formulaVersion: "network-fee@1",
        nowMs,
      }),
    ],
    now: nowMs,
  });
  await saveReceipt(deps.kv, receipt);
  return receipt;
}

// ---------------------------------------------------------------------------
// Preview flow (SPEC-BE §6.2, §7 ordering)
// ---------------------------------------------------------------------------

export interface PreviewFlowInput {
  readonly receiptId: string;
  /** The funded taker — only ever the configured env value. */
  readonly taker: string;
  /** Declared region; null unless the policy is gating (header then read). */
  readonly declaredRegion: string | null;
}

export type PreviewFlowResult =
  { found: false } | { found: true; response: PreviewSuccess | BlockedReceipt };

/** Estimated signature + prioritization fee before the taker order exists. */
const DEFAULT_EXTERNAL_FEE_LAMPORTS = externalFeeLamports({});

/**
 * Re-verifies every gate against fresh reads, then requests the fresh taker
 * order, verifies its route, decodes and simulates it. Any earlier gate
 * failure returns before step 7's Jupiter request (SPEC-BE §7); the taker
 * comes only from the configured environment and its transaction is never
 * reused across calls.
 */
export async function runPreviewFlow(
  deps: PipelineDeps,
  input: PreviewFlowInput,
): Promise<PreviewFlowResult> {
  const nowMs = deps.now();
  const receipt = await loadReceipt(deps.kv, input.receiptId);
  if (receipt === null) {
    return { found: false };
  }

  // Copy substitution values from the stored receipt's own identity fields
  // (T2 ruling): placeholder-bearing deck entries (ONCHAIN_PAUSED,
  // CG_STALE_TRADE) must compose to 200 BlockedReceipts, never throw.
  const values: CopyValues = {
    "issuer-name": receipt.variant.issuer.name,
    ticker: receipt.variant.underlying.symbol,
    variant: receipt.variant.rawSymbol,
  };

  const block = (stage: StageBlocked): { found: true; response: BlockedReceipt } => ({
    found: true,
    response: blockedReceipt(stage, values, nowMs),
  });

  // (2) quote expiry — the receipt's countdown anchor.
  const expiresMs = Date.parse(receipt.expiresAt);
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
    return block({
      reason: "QUOTE_EXPIRED",
      explanation: "",
      detail: { receiptId: receipt.receiptId, expiresAt: receipt.expiresAt },
    });
  }

  // (3) blockhash validity; null context = provider did not report one for
  // the quote-only comparison quote — never mapped to an expiry (ruling).
  const slot = await readBlockHeight(deps);
  const lastValidBlockHeight = receipt.quote.lastValidBlockHeight;
  if (lastValidBlockHeight !== null && slot > lastValidBlockHeight) {
    return block({
      reason: "BLOCKHASH_EXPIRED",
      explanation: "",
      detail: { receiptLastValidBlockHeight: lastValidBlockHeight, observedBlockHeight: slot },
    });
  }

  // (4) fresh re-reads: identity, multiplier, issuer status + onchain pause.
  const supported = deps.supportedAssets ?? loadSupportedAssets({ env: deps.env });
  const identityOutcome = await resolveIdentityOrBlock(
    receipt.variant.underlying.symbol,
    supported,
    deps.cg,
    values,
    nowMs,
  );
  if ("blocked" in identityOutcome) return { found: true, response: identityOutcome.blocked };
  if (identityOutcome.identity.xstocks.mint !== receipt.variant.mint) {
    return block({
      reason: "SPOOFED_MINT",
      explanation: "",
      detail: {
        receiptMint: receipt.variant.mint,
        verifiedMint: identityOutcome.identity.xstocks.mint,
      },
    });
  }

  const multiplierState = await readMultiplierState(
    deps,
    receipt.variant.rawSymbol,
    receipt.variant.mint,
  );
  const multiplierOutcome = evaluateMultiplierOrBlock(
    multiplierState,
    receipt.variant.mint,
    nowMs,
    slot,
    values,
    receipt.variant.rawSymbol,
  );
  if ("blocked" in multiplierOutcome) return { found: true, response: multiplierOutcome.blocked };

  const issuerStatus = await readIssuerStatus(deps, receipt.variant.rawSymbol);
  const observedAt = new Date(nowMs).toISOString();
  const onchain = evaluateOnchainGate({
    extensions: multiplierState.extensions,
    issuerStatus,
    sessionState: receipt.session.state,
    pausedObservedSlot: slot,
    pausedObservedAt: observedAt,
    hookObservedAt: observedAt,
  });
  if (onchain.blocked !== null) {
    return block({
      reason: onchain.blocked.reason,
      explanation: "",
      detail: onchain.blocked.detail,
    });
  }

  // (5) region gate — preview disabled; the educational comparison (receipt
  // flow) never reads the region and stays available in every case.
  if (
    isRegionDisabled(
      deps.env.REGION_POLICY,
      input.declaredRegion,
      deps.prohibitedRegions ?? REGION_PROHIBITED_CODES,
    )
  ) {
    return block({
      reason: "REGION_DISABLED",
      explanation: "",
      detail: {
        policy: deps.env.REGION_POLICY,
        declaredRegion: input.declaredRegion,
      },
    });
  }

  // (6) fresh preflight — records are never reused across requests; a
  // shortfall blocks here (only the preview blocks on it, SPEC-BE §7).
  let solUsd: number;
  try {
    solUsd = await deps.cg.solPrice();
  } catch (err) {
    if (err instanceof ProviderUnavailableError) {
      return {
        found: true,
        response: blockedReceipt(
          {
            reason: "CG_PROVIDER_UNAVAILABLE",
            explanation: "",
            detail: { provider: "coingecko", status: err.status },
          },
          values,
          nowMs,
        ),
      };
    }
    throw err;
  }
  const preflight = await (async (): Promise<PreflightResult> => {
    try {
      return await runPreflight({
        taker: input.taker,
        amountUsd: receipt.amountUsd,
        solana: deps.solana,
        externalFeeLamports: DEFAULT_EXTERNAL_FEE_LAMPORTS,
        solUsd,
        nowMs,
      });
    } catch (err) {
      throw toTransportError(err, "solana_rpc");
    }
  })();
  if (!preflight.pass) {
    return block({
      reason: "FUNDED_TAKER_INSUFFICIENT",
      explanation: "",
      detail: { ...preflight.blocked.detail },
    });
  }

  // (7) fresh taker /order at kind "reserve" — never deduped, never reused.
  const taker = await getTakerTransaction(
    {
      inputMint: USDC_MINT,
      outputMint: receipt.variant.mint,
      amountBase: convertAmountUsdToUsdcBase(receipt.amountUsd),
      taker: input.taker,
      units: { m: receipt.variant.sharesMultiplier, decimals: receipt.variant.decimals },
    },
    deps.queue,
    deps.fetchImpl ?? fetch,
  );
  if ("transport" in taker) throw quoteTransportError(taker.transport);
  if ("blocked" in taker) {
    const detail = { ...taker.blocked.detail };
    if (typeof detail.errorCode === "number") {
      // Task-24 carry: a Jupiter empty-transaction errorCode is surfaced as
      // `jupiterErrorCode` on the preflight-shaped block detail.
      detail.jupiterErrorCode = detail.errorCode;
    }
    return block({ reason: taker.blocked.reason, explanation: "", detail });
  }

  // (8) router-set identity: the preview route must match the quoted route.
  if (taker.quote.routerSetHash !== receipt.quote.routerSetHash) {
    return block({
      reason: "ROUTER_MISMATCH",
      explanation: "",
      detail: {
        receiptRouterSetHash: receipt.quote.routerSetHash,
        orderRouterSetHash: taker.quote.routerSetHash,
      },
    });
  }

  // (9) every hop of the taker order's own routePlan (ADR-003).
  const routeGate = await verifyRouteOrBlock(
    taker.routePlan,
    receipt.variant.mint,
    deps.cg,
    values,
    nowMs,
  );
  if ("blocked" in routeGate) return { found: true, response: routeGate.blocked };

  // (10) decode: the transaction must pay the receipt's verified mint and
  // the fresh order's own promised output amount.
  const decodedInstructions = decodeTransaction(taker.unsignedTransaction);
  const paysOutput = decodedInstructions.some(
    (ix) =>
      ix.mints.includes(receipt.variant.mint) && ix.rawAmounts.includes(taker.quote.outAmountBase),
  );
  if (!paysOutput) {
    return block({
      reason: "SPOOFED_MINT",
      explanation: "",
      detail: {
        receiptMint: receipt.variant.mint,
        expectedOutAmountBase: taker.quote.outAmountBase,
        decodedInstructions,
      },
    });
  }

  // (11) simulate without broadcasting: hook rejections and other failures
  // each carry a diagnostic id (SPEC-BE §6.2, §10 diagnostics).
  let simulation;
  try {
    simulation = await deps.solana.simulateUnsignedTx(taker.unsignedTransaction);
  } catch (err) {
    throw toTransportError(err, "solana_rpc");
  }
  const diagnosticId = `sim_${randomUUID()}`;
  if (!simulation.ok) {
    const hookProgramId = onchain.evidence.transferHookProgramId;
    const hookRejected =
      hookProgramId !== null &&
      simulation.logs.some((line) => line.startsWith(`Program ${hookProgramId} failed`));
    return block({
      reason: hookRejected ? "TRANSFER_HOOK_FAILED" : "SIMULATION_FAILED",
      explanation: "",
      detail: {
        diagnosticId,
        simulationLogs: simulation.logs,
        err: simulation.err === null ? null : String(simulation.err),
        ...(hookRejected ? { transferHookProgramId: hookProgramId } : {}),
      },
    });
  }

  const success = PreviewSuccessSchema.parse({
    unsignedTx: taker.unsignedTransaction,
    decodedInstructions,
    simulation: { ok: true, logs: simulation.logs, diagnosticId },
    lastValidBlockHeight: taker.quote.lastValidBlockHeight,
    expiresAt: taker.quote.expiresAt,
    routeHops: routeGate.hops,
    slippageBps: taker.quote.slippageBps,
    feeBps: taker.quote.feeBps,
    platformFee: taker.quote.platformFee,
  });
  return { found: true, response: success };
}

// ---------------------------------------------------------------------------
// HTTP handlers (the route files delegate here with real deps)
// ---------------------------------------------------------------------------

const previewBodySchema = z.object({ receiptId: z.string().min(1) });

function jsonResponse(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

/** Maps a pipeline transport throw onto the 503 contract; anything else rethrows. */
function transportResponse(err: unknown): Response {
  if (err instanceof TransportUnavailableError) {
    return jsonResponse(
      {
        provider: err.provider,
        status: err.status,
        errorClass: err.errorClass,
        ...(err.retryAfterMs === undefined ? {} : { retryAfterMs: err.retryAfterMs }),
      },
      503,
    );
  }
  throw err;
}

/**
 * `GET /api/receipt?asset=&amountUsd=&side=buy[&taker=]` (SPEC-BE §6.1):
 * domain failures are 200 `BlockedReceipt`s; xstocks/solana_rpc/jupiter
 * outages are 503 `{ provider, status, errorClass }`.
 */
export async function handleReceiptRequest(
  request: Request,
  deps: PipelineDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const asset = url.searchParams.get("asset");
  if (asset === null || asset.length === 0) {
    return jsonResponse({ error: "missing_asset" }, 400);
  }
  const side = url.searchParams.get("side") ?? "buy";
  if (side !== "buy") {
    return jsonResponse({ error: "unsupported_side" }, 400);
  }
  const amount = AmountUsdSchema.safeParse(url.searchParams.get("amountUsd") ?? "100");
  if (!amount.success) {
    return jsonResponse({ error: "invalid_amountUsd" }, 400);
  }
  const takerParam = url.searchParams.get("taker") ?? undefined;
  const envTaker = deps.env.FUNDED_TAKER_PUBLIC_ADDRESS;
  if (envTaker !== undefined && takerParam !== undefined && takerParam !== envTaker) {
    return jsonResponse({ error: "taker_mismatch" }, 400);
  }
  // The env taker drives the preflight on every request; the §6.1 query
  // param is honored for the gate path only when the env value is absent.
  const taker = envTaker ?? takerParam;
  try {
    const result = await runReceiptFlow(deps, { asset, amountUsd: amount.data, taker });
    return jsonResponse(result, 200);
  } catch (err) {
    return transportResponse(err);
  }
}

/**
 * `POST /api/preview { receiptId }` (SPEC-BE §6.2): the taker comes only
 * from the configured environment; unknown receipts answer 404; region is
 * read from `x-region` only when the policy gates.
 */
export async function handlePreviewRequest(
  request: Request,
  deps: PipelineDeps,
): Promise<Response> {
  const envTaker = deps.env.FUNDED_TAKER_PUBLIC_ADDRESS;
  if (envTaker === undefined) {
    return jsonResponse({ error: "taker_not_configured" }, 503);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_body" }, 400);
  }
  const parsed = previewBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_receiptId" }, 400);
  }
  // With the default policy the declared region is never read.
  const declaredRegion =
    deps.env.REGION_POLICY === "gating" ? (request.headers.get("x-region") ?? null) : null;
  try {
    const result = await runPreviewFlow(deps, {
      receiptId: parsed.data.receiptId,
      taker: envTaker,
      declaredRegion,
    });
    if (!result.found) {
      return jsonResponse({ error: "receipt_not_found" }, 404);
    }
    return jsonResponse(result.response, 200);
  } catch (err) {
    return transportResponse(err);
  }
}
