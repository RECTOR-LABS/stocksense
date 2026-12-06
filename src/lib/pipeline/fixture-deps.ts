/**
 * Fixture-backed `Deps` for the Task 45 harness (SPEC-BE §9.3 recorded-
 * fixture discipline): the Task 26 `PipelineDeps` shape built from the
 * fake provider world — every provider answers from recorded fixture
 * shapes, the queue is stubbed to admit, and receipts are stored in
 * memory. The API routes select it only when `process.env.SDD_FIXTURES
 * === "1"`; that switch is dev/evidence-only and never set in any
 * deployment or CI run (the grep guard in fixture-deps.test.ts asserts
 * it, and the routes import this module dynamically so a production
 * server never even loads it).
 *
 * Scenarios served over HTTP, keyed by the requested asset:
 * - NVDA → the recorded ok path (fresh trade evidence, funded preflight,
 *   comparison + $25 + taker orders over the pinned $100 judge path).
 * - NVDA at `amountUsd=500` → the unfunded-preview scenario: the same ok
 *   path over a coherent $500 order shape whose preflight requirement
 *   exceeds the funded demo taker's balance, so the shortfall rides the
 *   ok receipt and `POST /api/preview` composes the honest
 *   FUNDED_TAKER_INSUFFICIENT block (Task 49 failure-path evidence).
 * - TSLA → the honest CG_STALE_TRADE block: the pipeline's own route gate
 *   fails the 24h trade-evidence window and composes the deck-filled 200
 *   BlockedReceipt — the viewport evidence drives a real blocked state.
 *
 * The clock is request-anchored (`Date.now()`): the fake world freezes all
 * provider DATA, but a frozen clock would stamp `expiresAt` days in the
 * past and push every loaded receipt straight into the FE's expired state —
 * the viewport sweep needs the fresh-expiry contract the real pipeline
 * has. Each flow still evaluates against one clock per stage, exactly like
 * production.
 */

import {
  AMM_KEY,
  NVDAX_MINT,
  orderBody,
  poolDoc,
  TAKER,
  TSLAX_MINT,
  tokenInfoDoc,
  buildUnsignedTx,
  makeWorld,
} from "./pipeline-fakes";

import type { PipelineDeps } from "./receipt-pipeline";

/** The $25 size-impact diagnostic quote (the pinned min-size payload). */
const MIN_QUOTE_BASE = "25000000";
const MIN_QUOTE_OUT_BASE = "125200";
/**
 * The unfunded-preview scenario (Task 49): a coherent $500.00 flow —
 * 501.20 USDC in, 2.5 display token out at the $200 reference ask. Its
 * preflight requirement ($500.00 + the $1.00 design buffer) exceeds the
 * funded demo taker's 250.00 USDC balance, so the shortfall rides the ok
 * receipt (SPEC-BE §7) and the preview flow composes the honest
 * FUNDED_TAKER_INSUFFICIENT block with actual/required detail.
 */
const UNFUNDED_FLOW_BASE = "500000000";
const UNFUNDED_FLOW_IN_BASE = "501200000";
const UNFUNDED_FLOW_OUT_BASE = "2500000";
/** The taker transaction pays the same output the order promises. */
const TAKER_OUT_AMOUNT_BASE = "500000";
/** Taker blockhash validity — strictly above the fake's block height. */
const TAKER_LAST_VALID_BLOCK_HEIGHT = "315000456";

const TSLA_POOL_AMM_KEY = "FxtureTslaAmm111111111111111111111111111111111";

/**
 * The full fixture world: NVDA ok, TSLA honest-stale, both admitted, one
 * funded demo taker, stubbed queue, in-memory receipt store.
 *
 * One world per server process: the receipt and preview route files each
 * hold their own deps cache, and the fixture receipt store is in-memory —
 * a second world would answer `receipt_not_found` for a preview of a
 * receipt the first world minted (production shares the external store
 * instead).
 */
let fixtureWorld: PipelineDeps | null = null;

export function buildFixtureDeps(): PipelineDeps {
  if (fixtureWorld !== null) return fixtureWorld;
  const recordedAtMs = Date.now();
  const world = makeWorld({ symbol: "NVDA", fundedTaker: TAKER });
  const { state } = world;

  // The recorded world pins NVDA; the TSLA scenario adds its own catalogue
  // identity, pool, and a single 25-hour-old trade — outside the 24h
  // evidence window, so the route gate fails TSLA closed.
  state.cg.rwaTokens.push({
    id: "tesla-xstocks",
    symbol: "TSLAx",
    mint: TSLAX_MINT,
    issuerId: "xstocks-ecosystem",
  });
  state.cg.tokenInfoByMint[TSLAX_MINT] = tokenInfoDoc(TSLAX_MINT);
  state.cg.pools[TSLA_POOL_AMM_KEY] = poolDoc(TSLA_POOL_AMM_KEY, TSLAX_MINT, "TSLAx");
  state.cg.trades[TSLA_POOL_AMM_KEY] = [
    {
      id: `stale-trade-${TSLA_POOL_AMM_KEY}`,
      type: "trade",
      attributes: {
        block_timestamp: new Date(recordedAtMs - 25 * 3_600_000).toISOString(),
        kind: "buy",
        volume_in_usd: "212.50",
        is_anomalous: false,
      },
    },
  ];

  // The shared fake's rwaById returns every recorded token for any rwa id;
  // the real endpoint answers one issuer's tokens. Scope the detail to the
  // requested id or identity resolution sees two xstocks candidates and
  // blocks with CG_IDENTITY_CONFLICT.
  const TOKEN_IDS_BY_RWA: Record<string, readonly string[]> = {
    nvidia: ["nvidia-xstocks", "nvidia-ondo-tokenized-stock"],
    tesla: ["tesla-xstocks"],
  };
  const baseCg = world.deps.cg;

  const ammByMint: Record<string, string> = {
    // The recorded world pins the NVDA pool at the shared AMM key.
    [NVDAX_MINT]: AMM_KEY,
    [TSLAX_MINT]: TSLA_POOL_AMM_KEY,
  };

  // One `/order` dispatcher over the recorded payloads: the taker request
  // (its `taker` param) gets the unsigned-transaction body; the remaining
  // amounts map to the comparison and $25 min-size quotes per output mint.
  const deps: PipelineDeps = {
    ...world.deps,
    cg: {
      ...baseCg,
      rwaById: async (id) => {
        const detail = await baseCg.rwaById(id);
        const allowed = TOKEN_IDS_BY_RWA[id];
        if (allowed === undefined) return detail;
        return { ...detail, tokens: detail.tokens.filter((token) => allowed.includes(token.id)) };
      },
    },
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      const outputMint = url.searchParams.get("outputMint");
      const amount = url.searchParams.get("amount");
      const taker = url.searchParams.get("taker");
      const ammKey = outputMint !== null ? ammByMint[outputMint] : undefined;
      if (outputMint === null || ammKey === undefined) {
        throw new Error(`fixture fetch: no recorded order for outputMint ${outputMint}`);
      }
      const body = (() => {
        if (taker !== null) {
          return orderBody(outputMint, {
            routePlanAmmKey: ammKey,
            taker: TAKER,
            transaction: buildUnsignedTx(outputMint, TAKER_OUT_AMOUNT_BASE),
            lastValidBlockHeight: TAKER_LAST_VALID_BLOCK_HEIGHT,
          });
        }
        if (amount === MIN_QUOTE_BASE) {
          return orderBody(outputMint, {
            routePlanAmmKey: ammKey,
            inAmount: MIN_QUOTE_BASE,
            outAmount: MIN_QUOTE_OUT_BASE,
          });
        }
        if (amount === UNFUNDED_FLOW_BASE) {
          return orderBody(outputMint, {
            routePlanAmmKey: ammKey,
            inAmount: UNFUNDED_FLOW_IN_BASE,
            outAmount: UNFUNDED_FLOW_OUT_BASE,
          });
        }
        return orderBody(outputMint, { routePlanAmmKey: ammKey });
      })();
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  };

  fixtureWorld = deps;
  return fixtureWorld;
}
