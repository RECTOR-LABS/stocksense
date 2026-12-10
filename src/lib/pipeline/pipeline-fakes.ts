/**
 * Fake `Deps` world for the Task 26 pipeline and route tests (SPEC-BE §9.1
 * recorded-fixture discipline): every provider is an in-process fake, the
 * queue runs over `MemoryKv`, and the Jupiter HTTP transport is a recording
 * spy — tests never hit the network. The fake providers are reconfigurable
 * through the returned `state` so each stub-condition row can break exactly
 * one gate.
 */

import { createTransferCheckedInstruction, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Env } from "../config/env";
import type { SupportedAsset } from "../config/evidence.generated";
import type {
  CoingeckoClient,
  PoolDocument,
  PoolTrade,
  TokenInfoDocument,
} from "../providers/coingecko";
import type {
  AlpacaCalendarRow,
  AlpacaClient,
  AlpacaClock,
  AlpacaSnapshot,
} from "../providers/alpaca";
import { ProviderUnavailableError } from "../providers/http";
import type {
  MintExtensionState,
  SimulationResult,
  SolanaClient,
  UsdcAtaBalance,
} from "../providers/solana";
import { USDC_MINT } from "../providers/solana";
import type {
  XstocksClient,
  XstocksIssuerStatus,
  XstocksMultiplier,
  XstocksMultiplierHistoryRow,
} from "../providers/xstocks";
import { JupiterQueue } from "../queue/jupiter-queue";
import { MemoryKv } from "../store/memory-kv";
import type { PipelineDeps } from "./receipt-pipeline";

/** The frozen test clock: Friday 2026-12-04, 10:30:12 ET — REGULAR session. */
export const NOW_MS = Date.parse("2026-12-04T15:30:12Z");

/** Fabricated funded-taker public address (the sanitized fixture taker). */
export const TAKER = "HWgropqe86PEQPLJF9pw5S71Atb91SCSFbmcEnv3KfYA";

/** The evidence mints resolveIdentity cross-checks against the bundled manifests. */
export const NVDAX_MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
export const TSLAX_MINT = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
/** A different valid mint, for the decoded-output spoof row. */
export const OTHER_MINT = "6QWeT6FpJrm8AF1btu6WH2k2Xhq6t5vbheKVfQavmeoZ";
export const AMM_KEY = "FxtureTwoHopAmm111111111111111111111111111111";

/** $100.00 in USDC base units — the pinned judge-path amount. */
export const AMOUNT_BASE_100 = "101200000";
const MIN_QUOTE_BASE = "25000000";

const POOL_TEMPLATE = JSON.parse(
  readFileSync(join("fixtures", "providers", "coingecko", "pool-hop.json"), "utf8"),
) as PoolDocument;

// ---------------------------------------------------------------------------
// Recorded-fixture mutators (same approach as route-gate.test.ts)
// ---------------------------------------------------------------------------

function setIncludedToken(
  doc: PoolDocument,
  relationship: "base_token" | "quote_token",
  mint: string,
  symbol: string,
): void {
  const relationshipId = doc.data.relationships[relationship].data.id;
  const included = doc.included.find((entry) => entry.id === relationshipId);
  if (!included) throw new Error(`fixture template lost its ${relationship} included entry`);
  included.id = `solana/${mint}`;
  included.attributes = { address: mint, symbol, name: symbol, decimals: "6" };
  doc.data.relationships[relationship].data.id = included.id;
}

/** A single-hop USDC → variant pool document over the committed template. */
export function poolDoc(ammKey: string, variantMint: string, variantSymbol: string): PoolDocument {
  const doc = structuredClone(POOL_TEMPLATE);
  doc.data.id = `solana/${ammKey}`;
  doc.data.attributes.address = ammKey;
  setIncludedToken(doc, "base_token", variantMint, variantSymbol);
  setIncludedToken(doc, "quote_token", USDC_MINT, "USDC");
  doc.data.attributes.name = `${variantSymbol} / USDC`;
  return doc;
}

/** One fresh non-anomalous variant-side trade an hour before `nowMs`. */
export function freshTrades(nowMs: number, ammKey: string): PoolTrade[] {
  return [
    {
      id: `trade-${ammKey}`,
      type: "trade",
      attributes: {
        block_timestamp: new Date(nowMs - 3_600_000).toISOString(),
        kind: "buy",
        volume_in_usd: "212.50",
        is_anomalous: false,
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Jupiter /order payloads and the unsigned-transaction builder
// ---------------------------------------------------------------------------

export interface OrderOverrides {
  inAmount?: string;
  outAmount?: string;
  routePlanAmmKey?: string;
  routePlanOutputMint?: string;
  prioritizationFeeLamports?: number;
  taker?: string | null;
  transaction?: string | null;
  lastValidBlockHeight?: string | number | null;
}

/**
 * A quote-only or taker `/order` payload over the pinned $100 judge-path
 * shape: 101.20 USDC in, 0.5 display token out at a $200 reference ask so
 * the ADR-008 known answer composes exactly ($101.60 outlay, +1.60%).
 */
export function orderBody(
  variantMint: string,
  overrides: OrderOverrides = {},
): Record<string, unknown> {
  const ammKey = overrides.routePlanAmmKey ?? AMM_KEY;
  const outputMint = overrides.routePlanOutputMint ?? variantMint;
  return {
    mode: "manual",
    router: "metis",
    routingSource: "metis",
    swapMode: "ExactIn",
    inAmount: overrides.inAmount ?? AMOUNT_BASE_100,
    outAmount: overrides.outAmount ?? "500000",
    feeBps: 10,
    platformFee: { feeAmount: "10000", feeMint: USDC_MINT },
    priceImpactPct: "0.005944174562300694",
    taker: overrides.taker === undefined ? null : overrides.taker,
    prioritizationFeeLamports: overrides.prioritizationFeeLamports ?? 995_000,
    transaction: overrides.transaction === undefined ? null : overrides.transaction,
    requestId: `fixture-request-${Math.random().toString(36).slice(2)}`,
    ...(overrides.lastValidBlockHeight === undefined
      ? {}
      : { lastValidBlockHeight: overrides.lastValidBlockHeight }),
    routePlan: [
      {
        swapInfo: {
          ammKey,
          label: "Raydium CLMM",
          inputMint: USDC_MINT,
          outputMint,
          inAmount: overrides.inAmount ?? AMOUNT_BASE_100,
          outAmount: overrides.outAmount ?? "500000",
        },
        percent: 100,
        bps: 10000,
        usdValue: 101.2,
      },
    ],
  };
}

/** $25 size-impact comparison payload (same pool, slightly better min-size price). */
export function minQuoteBody(variantMint: string): Record<string, unknown> {
  return orderBody(variantMint, { inAmount: MIN_QUOTE_BASE, outAmount: "125200" });
}

/**
 * Encodes a real unsigned v0 transaction paying `outAmountBase` of
 * `outputMint` (a Token TransferChecked instruction). Nothing is ever
 * signed: the versioned message serializes with a zeroed signature.
 */
export function buildUnsignedTx(outputMint: string, outAmountBase: string): string {
  const payer = PublicKey.unique();
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: "11111111111111111111111111111111",
    instructions: [
      createTransferCheckedInstruction(
        PublicKey.unique(),
        new PublicKey(outputMint),
        PublicKey.unique(),
        payer,
        BigInt(outAmountBase),
        6,
        [],
        TOKEN_PROGRAM_ID,
      ),
    ],
  }).compileToV0Message();
  return Buffer.from(new VersionedTransaction(message).serialize()).toString("base64");
}

// ---------------------------------------------------------------------------
// Client fakes
// ---------------------------------------------------------------------------

export interface FakeCgConfig {
  /** `Error` entries throw; `null` means 404-shaped unresolvable. */
  rwaTokens: Array<{ id: string; symbol: string; mint: string | null; issuerId: string }>;
  /** Token-info documents by mint; a mismatching address drives CG_IDENTITY_CONFLICT. */
  tokenInfoByMint: Record<string, TokenInfoDocument | Error>;
  solPrice: number;
  pools: Record<string, PoolDocument | Error>;
  trades: Record<string, PoolTrade[] | Error>;
  failRwaWith?: ProviderUnavailableError;
}

/** A minimal TokenInfoDocument answering for `mint` (identity-provenance fake). */
export function tokenInfoDoc(mint: string): TokenInfoDocument {
  return {
    data: {
      id: `solana_${mint}`,
      type: "token",
      attributes: {
        address: mint,
        name: "Fixture Variant Token",
        symbol: "FXT",
        decimals: 6,
        image_url: null,
        coingecko_coin_id: null,
        websites: [],
        description: "",
        gt_verified: true,
        categories: [],
        mint_authority: "none",
        freeze_authority: "none",
        is_nsfw: false,
      },
    },
  };
}

function fakeCg(config: FakeCgConfig): CoingeckoClient {
  return {
    rwasList: async () => [],
    issuersList: async () => [],
    rwaById: async (id: string) => {
      if (config.failRwaWith) throw config.failRwaWith;
      return {
        id,
        symbol: id,
        name: id,
        asset_type: "tokenized-stock",
        tokens: config.rwaTokens.map((token) => {
          const platforms: Record<string, string> =
            token.mint === null ? {} : { solana: token.mint };
          return {
            id: token.id,
            symbol: token.symbol,
            name: token.symbol,
            platforms,
            issuer_details: { id: token.issuerId, name: "xStocks" },
          };
        }),
      };
    },
    issuerById: async () => {
      throw new Error("fake cg: issuerById not expected in this flow");
    },
    rwaMarkets: async () => [],
    rwaTickers: async () => [],
    solPrice: async () => config.solPrice,
    tokensMulti: async () => [],
    poolByAddress: async (ammKey: string) => {
      const entry = config.pools[ammKey];
      if (entry instanceof Error) throw entry;
      if (!entry) {
        throw new ProviderUnavailableError(
          404,
          "not found",
          `pool ${ammKey} did not resolve (404)`,
        );
      }
      return entry;
    },
    poolTrades: async (poolAddress: string) => {
      const entry = config.trades[poolAddress];
      if (entry instanceof Error) throw entry;
      if (!entry) {
        throw new ProviderUnavailableError(
          404,
          "not found",
          `trades ${poolAddress} did not resolve (404)`,
        );
      }
      return entry;
    },
    tokenInfo: async (address: string) => {
      const entry = config.tokenInfoByMint[address];
      if (entry instanceof Error) throw entry;
      if (!entry) throw new Error(`fake cg: no token-info stub for ${address}`);
      return entry;
    },
    budget: () => ({ calls: 0 }),
  };
}

export interface FakeAlpacaConfig {
  symbol: string;
  nowMs: number;
  quoteAgeMs: number;
  referenceAsk: number;
  referenceBid: number;
  lastClose: number;
  failCalendarWith?: ProviderUnavailableError;
  failSnapshotWith?: ProviderUnavailableError;
}

function fakeAlpaca(config: FakeAlpacaConfig): AlpacaClient {
  const etDate = "2026-12-04";
  const calendarRow: AlpacaCalendarRow = {
    date: etDate,
    open: "09:30",
    close: "16:00",
    sessionOpen: "04:00",
    sessionClose: "20:00",
  };
  const clock: AlpacaClock = {
    timestamp: new Date(config.nowMs).toISOString(),
    isOpen: true,
    nextOpen: "2026-12-07T14:30:00Z",
    nextClose: "2026-12-07T21:00:00Z",
  };
  const bar = (day: number, close: number) => ({
    t: `2026-12-0${day}T21:00:00Z`,
    o: close - 0.5,
    h: close + 0.5,
    l: close - 1,
    c: close,
    v: 1000,
  });
  // The snapshot is built per call so tests can retarget `config` between
  // construction and flow (e.g. quoteAgeMs for the stale-reference row).
  const snapshot = (): AlpacaSnapshot => ({
    symbol: config.symbol,
    latestTrade: {
      t: new Date(config.nowMs - config.quoteAgeMs).toISOString(),
      x: "IEX",
      p: config.referenceAsk,
      s: 10,
    },
    latestQuote: {
      t: new Date(config.nowMs - config.quoteAgeMs).toISOString(),
      ax: "IEX",
      ap: config.referenceAsk,
      as: 260,
      bx: "IEX",
      bp: config.referenceBid,
      bs: 120,
    },
    minuteBar: null,
    dailyBar: bar(3, config.lastClose),
    prevDailyBar: bar(2, config.lastClose - 0.75),
  });
  return {
    getSnapshot: async () => {
      if (config.failSnapshotWith) throw config.failSnapshotWith;
      return snapshot();
    },
    getLatestQuote: async () => snapshot().latestQuote!,
    getCalendar: async () => {
      if (config.failCalendarWith) throw config.failCalendarWith;
      return [calendarRow];
    },
    getClock: async () => clock,
  };
}

export interface FakeXstocksConfig {
  symbol: string;
  multiplier: string;
  failWith?: ProviderUnavailableError;
  status: XstocksIssuerStatus;
}

function fakeXstocks(config: FakeXstocksConfig, calls: string[]): XstocksClient {
  // Built per call so a test can retarget `config.multiplier` (the
  // MULTIPLIER_CONFLICT row) after the world was constructed.
  const multiplier = (): XstocksMultiplier => ({
    currentMultiplier: config.multiplier,
    newMultiplier: null,
    activationDateTime: null,
    reason: null,
  });
  const history = (): XstocksMultiplierHistoryRow[] => [];
  return {
    getMultiplier: async (symbol) => {
      calls.push(symbol);
      if (config.failWith) throw config.failWith;
      return multiplier();
    },
    getMultiplierHistory: async (symbol) => {
      calls.push(symbol);
      if (config.failWith) throw config.failWith;
      return history();
    },
    getIssuerStatus: async (symbol) => {
      calls.push(symbol);
      if (config.failWith) throw config.failWith;
      return config.status;
    },
  };
}

export interface FakeSolanaConfig {
  nowMs: number;
  paused: boolean;
  hookProgramId: string | null;
  multiplier: string;
  decimals: number;
  blockHeight: number;
  taker: string;
  usdcBase: string;
  solLamports: number;
  ataExists: boolean;
  simulation: SimulationResult;
  failWith?: ProviderUnavailableError;
}

function fakeSolana(config: FakeSolanaConfig): SolanaClient {
  // Extension and balance reads are built per call so tests can retarget
  // `config` between construction and flow (pause, hook, simulation rows).
  const extensions = (): MintExtensionState => ({
    paused: config.paused,
    transferHookProgramId: config.hookProgramId,
    scaledMultiplier: config.multiplier,
    newScaledMultiplier: null,
    newMultiplierEffectiveTimestamp: null,
    mintAuthority: null,
    freezeAuthority: null,
    decimals: config.decimals,
    tokenProgram: "TokenZ7sAdVmF1q5vKonznV5TUBqWK6iBhjGZmNNuHh",
  });
  const balance = (): UsdcAtaBalance => ({
    exists: config.ataExists,
    uiAmount: Number(config.usdcBase) / 1e6,
    baseUnits: config.usdcBase,
    rentLamportsNeeded: config.ataExists ? null : 2_072_800,
  });
  return {
    getMintExtensions: async () => {
      if (config.failWith) throw config.failWith;
      return extensions();
    },
    getUsdcAtaBalance: async () => {
      if (config.failWith) throw config.failWith;
      return balance();
    },
    getSolLamports: async () => {
      if (config.failWith) throw config.failWith;
      return config.solLamports;
    },
    getBlockHeight: async () => {
      if (config.failWith) throw config.failWith;
      return config.blockHeight;
    },
    simulateUnsignedTx: async () => {
      if (config.failWith) throw config.failWith;
      return config.simulation;
    },
  };
}

// ---------------------------------------------------------------------------
// Env and admission fakes
// ---------------------------------------------------------------------------

export function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    COINGECKO_API_KEY: "test-cg-key",
    ALPACA_API_KEY_ID: "test-alpaca-key-id",
    ALPACA_API_SECRET_KEY: "test-alpaca-secret",
    SOLANA_RPC_URL: "https://rpc.fixture.invalid",
    SOLANA_CLUSTER: "mainnet-beta",
    REFERENCE_FEED: "alpaca_basic_iex",
    ASSET_CATALOGUE: "NVDA,TSLA",
    REGION_POLICY: "proposed_no_gate",
    JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE: 24,
    JUPITER_PREVIEW_RESERVE_PER_MINUTE: 6,
    ...overrides,
  } as Env;
}

export function supportedAssets(variant: "nvda" | "tsla" | "both"): SupportedAsset[] {
  const nvda: SupportedAsset = {
    symbol: "NVDA",
    rwaId: "nvidia",
    xstocksMint: NVDAX_MINT,
    ondoVariantId: "nvidia-ondo-tokenized-stock",
    admittedAt: "2026-12-04T12:00:00Z",
  };
  const tsla: SupportedAsset = {
    symbol: "TSLA",
    rwaId: "tesla",
    xstocksMint: TSLAX_MINT,
    ondoVariantId: "tesla-ondo-tokenized-stock",
    admittedAt: "2026-12-04T12:00:00Z",
  };
  return variant === "nvda" ? [nvda] : variant === "tsla" ? [tsla] : [nvda, tsla];
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

export interface WorldState {
  cg: FakeCgConfig;
  alpaca: FakeAlpacaConfig;
  xstocks: FakeXstocksConfig;
  solana: FakeSolanaConfig;
  /** Jupiter HTTP responses by route: the fake fetch returns `body` JSON. */
  orders: Array<{ match?: string; body: Record<string, unknown> | Error }>;
  /** Queue behavior override: refusals are (attempt, retryAfterMs) pairs. */
  refusals: Array<{ admitted: false; retryAfterMs: number }>;
}

export interface World {
  state: WorldState;
  deps: PipelineDeps;
  /** Every Jupiter URL the fake fetch served, in order. */
  orderCalls: string[];
  /** Every symbol the fake xstocks client was called with, in order. */
  xstocksCalls: string[];
}

export interface WorldOptions {
  nowMs?: number;
  env?: Partial<Env>;
  symbol?: "NVDA" | "TSLA";
  /** Funded-taker env configuration; omit for educational-only flows. */
  fundedTaker?: string;
  usdcBase?: string;
  solLamports?: number;
  ataExists?: boolean;
  paused?: boolean;
  hookProgramId?: string | null;
  /** The xStocks API multiplier leg (both legs agree unless overridden). */
  multiplier?: string;
  /** The on-chain Scaled UI multiplier leg; defaults to `multiplier`. */
  onchainMultiplier?: string;
  /** Age of the stubbed reference quote; >15s in REGULAR fails the reference. */
  quoteAgeMs?: number;
  blockHeight?: number;
  simulation?: SimulationResult;
  prohibitedRegions?: readonly string[];
}

/**
 * Builds the full fake world for the NVDA judge path: admitted NVDA (and
 * optionally TSLA), a fresh REGULAR reference at a $200 ask, agreeing
 * multiplier sources at "1", an unpaused mint, a funded taker, and two
 * Jupiter /order payloads (comparison + $25 size impact).
 */
export function makeWorld(options: WorldOptions = {}): World {
  const nowMs = options.nowMs ?? NOW_MS;
  const symbol = options.symbol ?? "NVDA";
  const variantMint = symbol === "TSLA" ? TSLAX_MINT : NVDAX_MINT;
  const variantSymbol = symbol === "TSLA" ? "TSLAx" : "NVDAx";
  const multiplier = options.multiplier ?? "1";

  const state: WorldState = {
    cg: {
      rwaTokens:
        symbol === "TSLA"
          ? [
              {
                id: "tesla-xstocks",
                // Real CoinGecko token.symbol casing (identity.test.ts pin):
                // lower-case. The xstocks provider boundary re-cases it.
                symbol: "tslax",
                mint: TSLAX_MINT,
                issuerId: "xstocks-ecosystem",
              },
            ]
          : [
              {
                id: "nvidia-xstocks",
                symbol: "nvdax",
                mint: NVDAX_MINT,
                issuerId: "xstocks-ecosystem",
              },
              {
                id: "nvidia-ondo-tokenized-stock",
                symbol: "nvdaon",
                mint: "OndoNvdaMintOndoNvdaMintOndoNvdaMintOndo",
                issuerId: "ondo-tokenized-assets",
              },
            ],
      tokenInfoByMint: {
        [NVDAX_MINT]: tokenInfoDoc(NVDAX_MINT),
        [TSLAX_MINT]: tokenInfoDoc(TSLAX_MINT),
        [OTHER_MINT]: tokenInfoDoc(OTHER_MINT),
      },
      solPrice: 400,
      pools: { [AMM_KEY]: poolDoc(AMM_KEY, variantMint, variantSymbol) },
      trades: { [AMM_KEY]: freshTrades(nowMs, AMM_KEY) },
    },
    alpaca: {
      symbol,
      nowMs,
      quoteAgeMs: options.quoteAgeMs ?? 2_000,
      referenceAsk: 200,
      referenceBid: 199.99,
      lastClose: 199.5,
    },
    xstocks: {
      symbol: variantSymbol,
      multiplier,
      status: {
        isMarketTradingHalted: false,
        isAtomicTradingHalted: false,
        allowedOperations: ["Issuance", "Redemption", "Bridge"],
      },
    },
    solana: {
      nowMs,
      paused: options.paused ?? false,
      hookProgramId: options.hookProgramId ?? null,
      multiplier: options.onchainMultiplier ?? multiplier,
      decimals: 6,
      blockHeight: options.blockHeight ?? 315_000_123,
      taker: options.fundedTaker ?? TAKER,
      usdcBase: options.usdcBase ?? "250000000",
      solLamports: options.solLamports ?? 500_000_000,
      ataExists: options.ataExists ?? true,
      simulation: options.simulation ?? {
        ok: true,
        logs: ["Program log: simulated ok"],
        err: null,
      },
    },
    orders: [],
    refusals: [],
  };

  const orderCalls: string[] = [];
  const xstocksCalls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    orderCalls.push(url);
    for (const order of state.orders) {
      if (order.match !== undefined && !url.includes(order.match)) continue;
      if (order.body instanceof Error) throw order.body;
      return new Response(JSON.stringify(order.body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`fake fetch: no order stub matches ${url}`);
  };

  const kv = new MemoryKv();
  const queue = new JupiterQueue(kv, {
    normalPerMinute: 30,
    reservePerMinute: 30,
    minSpacingMs: 0,
  });
  // Spacing-0 budgets admit every call; tests stage refusals in `refusals`
  // to drive the single-retry and double-refusal doctrines deterministically.
  queue.acquire = async () => {
    const next = state.refusals.shift();
    if (next) return next;
    return { admitted: true, retryAfterMs: 0 };
  };

  const deps: PipelineDeps = {
    env: fakeEnv({
      ...(options.fundedTaker !== undefined
        ? { FUNDED_TAKER_PUBLIC_ADDRESS: options.fundedTaker }
        : {}),
      ...(options.env ?? {}),
    }),
    kv,
    cg: fakeCg(state.cg),
    alpaca: fakeAlpaca(state.alpaca),
    xstocks: fakeXstocks(state.xstocks, xstocksCalls),
    solana: fakeSolana(state.solana),
    queue,
    now: () => nowMs,
    // The route handler omits this field (the pipeline then loads the real
    // evidence-backed admission); the fake world pins its own admission.
    supportedAssets: supportedAssets("both"),
    ...(options.prohibitedRegions !== undefined
      ? { prohibitedRegions: options.prohibitedRegions }
      : {}),
    fetchImpl,
  };

  return { state, deps, orderCalls, xstocksCalls };
}

/** Serves the default comparison + $25 orders and a taker order as configured. */
export function serveDefaultOrders(world: World, variantMint: string, takerTx?: string): void {
  world.state.orders = [
    // The taker stub matches FIRST: the taker URL also carries the amount
    // param, and the flow's comparison/taker bodies differ.
    {
      match: "taker=",
      body: orderBody(variantMint, {
        taker: TAKER,
        transaction: takerTx ?? buildUnsignedTx(variantMint, "500000"),
        lastValidBlockHeight: "315000456",
      }),
    },
    // The pipeline requests exact USDC base amounts ($100 / $25); the
    // payloads answer with the recorded fixture amounts (inAmount 101.2
    // USDC), which compose the pinned $101.60 / +1.60% known answer.
    { match: "amount=100000000", body: orderBody(variantMint) },
    { match: "amount=25000000", body: minQuoteBody(variantMint) },
  ];
}
