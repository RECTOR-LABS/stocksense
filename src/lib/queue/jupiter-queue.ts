import type { ExecutableQuote, RoutePlanStep } from "../contracts/entities";
import type { Session } from "../contracts/session";
import type { KvStore } from "../store/kv";

/**
 * Shared Jupiter queue (SPEC-BE §5.7): one shared queue across all instances, keyless cap
 * of 30 rpm = 24 normal + 6 preview-reserve with ≥ 2.1 s spacing between
 * admissions. Only quote-only requests may share the dedup cache; taker
 * transactions and requestIds never do (see `acquire` vs the dedup methods).
 */

/** A quote-only request — everything the dedup key carries (SPEC-BE §5.7). */
export interface QuoteOnlyRequest {
  inputMint: string;
  outputMint: string;
  amountBase: string;
  side: "buy";
  slippageBps: number;
  sessionState: Session["state"];
}

export interface DedupPayload {
  routerSetHash: string;
  quote: ExecutableQuote;
  routePlan: RoutePlanStep[];
  /** Signature + prioritization fee estimate captured with the stored quote (Task 26). */
  externalFeeLamports: number;
}

export type DedupLookup =
  | {
      hit: true;
      quote: ExecutableQuote;
      routePlan: RoutePlanStep[];
      routerSetHash: string;
      externalFeeLamports: number;
    }
  | { hit: false };

export type AcquireKind = "normal" | "reserve";

export interface JupiterQueueOptions {
  normalPerMinute: number;
  reservePerMinute: number;
  minSpacingMs: number;
}

const WINDOW_MS = 60_000;

/** One shared admission stream plus one per-pool stream, both in the jupq namespace. */
const SHARED_STREAM_KEY = "jupq:stream";
const KIND_STREAM_KEYS: Record<AcquireKind, string> = {
  normal: "jupq:normal",
  reserve: "jupq:reserve",
};

const DEDUP_KEY_NAMESPACE = "jupq:dedup";

export class JupiterQueue {
  private readonly kv: KvStore;
  private readonly opts: JupiterQueueOptions;

  constructor(kv: KvStore, opts: JupiterQueueOptions) {
    this.kv = kv;
    this.opts = opts;
  }

  /**
   * Admits one Jupiter call of `kind` through the shared sliding window.
   * The whole decision runs inside the store's `jupiterAcquire` script so
   * concurrent serverless invocations can never over-admit; the consumer
   * derives `admitted ⇔ ts <= nowMs` from the returned `[count, ts]`.
   */
  async acquire(kind: AcquireKind): Promise<{ admitted: boolean; retryAfterMs: number }> {
    const nowMs = Date.now();
    const globalBudget = this.opts.normalPerMinute + this.opts.reservePerMinute;
    const kindBudget = kind === "normal" ? this.opts.normalPerMinute : this.opts.reservePerMinute;
    const result = (await this.kv.runScript(
      "jupiterAcquire",
      [SHARED_STREAM_KEY, KIND_STREAM_KEYS[kind]],
      [
        String(nowMs),
        String(WINDOW_MS),
        String(globalBudget),
        String(kindBudget),
        String(this.opts.minSpacingMs),
      ],
    )) as [number, number];

    const retryAtMs = Number(result[1]);
    return { admitted: retryAtMs <= nowMs, retryAfterMs: Math.max(0, retryAtMs - nowMs) };
  }

  /**
   * Dedup key for a quote-only request: mints, amount, side, slippage and
   * session state are all in the key, so two requests share an entry only
   * when they are interchangeable for the caller (SPEC-BE §5.7).
   */
  dedupKeyFor(req: QuoteOnlyRequest): string {
    return [
      DEDUP_KEY_NAMESPACE,
      req.inputMint,
      req.outputMint,
      req.amountBase,
      req.side,
      String(req.slippageBps),
      req.sessionState,
    ].join(":");
  }

  /**
   * Looks up a stored quote-only payload. When `expectedRouterSetHash` is
   * given, a stored hash mismatch is `{ hit: false }` — a cache hit is never
   * conflated with a policy mismatch. Without it, a hit returns the stored
   * hash so the caller can decide.
   */
  async getDedupQuote(key: string, expectedRouterSetHash?: string): Promise<DedupLookup> {
    const raw = await this.kv.get(key);
    if (raw === null) {
      return { hit: false };
    }
    const stored = JSON.parse(raw) as DedupPayload;
    if (expectedRouterSetHash !== undefined && stored.routerSetHash !== expectedRouterSetHash) {
      return { hit: false };
    }
    return {
      hit: true,
      quote: stored.quote,
      routePlan: stored.routePlan,
      routerSetHash: stored.routerSetHash,
      externalFeeLamports: stored.externalFeeLamports,
    };
  }

  /** Stores a quote-only payload put-if-absent with a TTL: the first writer wins. */
  async putDedupQuote(key: string, ttlSeconds: number, payload: DedupPayload): Promise<void> {
    await this.kv.runScript("jupiterDedup", [key], [JSON.stringify(payload), String(ttlSeconds)]);
  }
}
