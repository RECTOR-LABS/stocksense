/**
 * Alpaca reference-feed client (Task 15, SPEC-BE §3.2): snapshot, latest
 * quote, calendar, and clock over the REST API with the `APCA-API-KEY-ID` /
 * `APCA-API-SECRET-KEY` headers. Every data call pins `feed=iex` — the Basic
 * plan is IEX-only, never a SIP or consolidated close. Responses are
 * zod-parsed into narrow shapes and every Alpaca timestamp (RFC 3339 with a
 * numeric ET offset and nanosecond precision, observed live in Task 9) is
 * normalized to UTC ISO so downstream contracts (which validate receipts
 * with Z-form schemas) always accept the values. Calendar and clock live on
 * the trading API, which defaults to the paper host: the configured keys are
 * paper credentials (controller carry, 2026-12-05); pass `tradingBase` for a
 * live-key deployment. Credentials never appear in error messages.
 */

import { z } from "zod";

import type { BackoffOptions } from "./http";
import { boundedBackoffFetch, ProviderUnavailableError } from "./http";

const DEFAULT_TRADING_BASE = "https://paper-api.alpaca.markets";
const DEFAULT_DATA_BASE = "https://data.alpaca.markets";
const DATA_FEED = "iex";

// ---------------------------------------------------------------------------
// Response schemas (docs.alpaca.markets, verified 2026-12-05)
// ---------------------------------------------------------------------------

/** Alpaca feed timestamps: RFC 3339 with numeric offsets or Z. */
const FeedTimestampSchema = z.iso.datetime({ offset: true });

const BarSchema = z.object({
  t: FeedTimestampSchema,
  o: z.number(),
  h: z.number(),
  l: z.number(),
  c: z.number(),
  v: z.number().nonnegative(),
  n: z.number().nonnegative().optional(),
  vw: z.number().optional(),
});

const TradeSchema = z.object({
  t: FeedTimestampSchema,
  x: z.string(),
  p: z.number(),
  s: z.number().nonnegative(),
  c: z.array(z.string()).optional(),
  i: z.number().optional(),
  z: z.string().optional(),
});

const QuoteSchema = z.object({
  t: FeedTimestampSchema,
  ax: z.string(),
  ap: z.number().nonnegative(),
  as: z.number().nonnegative(),
  bx: z.string(),
  bp: z.number().nonnegative(),
  bs: z.number().nonnegative(),
  c: z.array(z.string()).optional(),
  z: z.string().optional(),
});

const SnapshotSchema = z.object({
  symbol: z.string(),
  latestTrade: TradeSchema.nullable(),
  latestQuote: QuoteSchema.nullable(),
  minuteBar: BarSchema.nullable(),
  dailyBar: BarSchema.nullable(),
  prevDailyBar: BarSchema.nullable(),
});

const LatestQuoteEnvelopeSchema = z.object({
  symbol: z.string(),
  quote: QuoteSchema,
});

/** "HH:MM" (observed) or "HHMM" (documented example) ET wall times; null on non-trading rows. */
const WallTimeSchema = z
  .string()
  .regex(/^\d{2}:\d{2}$/)
  .or(z.string().regex(/^\d{4}$/))
  .nullable();

const CalendarRowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  open: WallTimeSchema,
  close: WallTimeSchema,
  session_open: WallTimeSchema.nullish(),
  session_close: WallTimeSchema.nullish(),
});

const ClockSchema = z.object({
  timestamp: FeedTimestampSchema,
  is_open: z.boolean(),
  next_open: FeedTimestampSchema,
  next_close: FeedTimestampSchema,
});

// ---------------------------------------------------------------------------
// Normalized domain shapes — the client's public surface
// ---------------------------------------------------------------------------

export interface AlpacaBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface AlpacaTrade {
  t: string;
  x: string;
  p: number;
  s: number;
}

export interface AlpacaQuote {
  t: string;
  ax: string;
  ap: number;
  as: number;
  bx: string;
  bp: number;
  bs: number;
}

export interface AlpacaSnapshot {
  symbol: string;
  latestTrade: AlpacaTrade | null;
  latestQuote: AlpacaQuote | null;
  minuteBar: AlpacaBar | null;
  dailyBar: AlpacaBar | null;
  prevDailyBar: AlpacaBar | null;
}

export interface AlpacaCalendarRow {
  /** ET date "YYYY-MM-DD". */
  date: string;
  /** Regular-session bounds in ET "HH:MM"; null on a non-trading (holiday) row. */
  open: string | null;
  close: string | null;
  /** Extended session bounds in ET "HH:MM"; null when absent or non-trading. */
  sessionOpen: string | null;
  sessionClose: string | null;
}

export interface AlpacaClock {
  timestamp: string;
  isOpen: boolean;
  nextOpen: string;
  nextClose: string;
}

export interface AlpacaClientOptions {
  /** Key ID; `null` fails every method closed without fetching. */
  keyId: string | null;
  /** Secret key; `null` fails every method closed without fetching. */
  secretKey: string | null;
  /** Trading API base (calendar, clock); defaults to the paper host for paper keys. */
  tradingBase?: string;
  /** Market-data base (snapshot, quotes); defaults to data.alpaca.markets. */
  dataBase?: string;
  /** Fetch implementation; defaults to the ambient `fetch`. */
  fetchImpl?: typeof fetch;
  /** Retry behavior; defaults to the shared bounded-backoff defaults. */
  backoff?: BackoffOptions;
}

export interface AlpacaClient {
  getSnapshot(symbol: string): Promise<AlpacaSnapshot>;
  getLatestQuote(symbol: string): Promise<AlpacaQuote>;
  getCalendar(start: string, end: string): Promise<AlpacaCalendarRow[]>;
  getClock(): Promise<AlpacaClock>;
}

function normalizeUtc(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error(`unparsable alpaca timestamp: ${raw}`);
  return new Date(ms).toISOString();
}

function normalizeWallTime(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  return /^\d{4}$/.test(raw) ? `${raw.slice(0, 2)}:${raw.slice(2)}` : raw;
}

function toBar(bar: z.infer<typeof BarSchema>): AlpacaBar {
  return { t: normalizeUtc(bar.t), o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v };
}

function toTrade(trade: z.infer<typeof TradeSchema>): AlpacaTrade {
  return { t: normalizeUtc(trade.t), x: trade.x, p: trade.p, s: trade.s };
}

function toQuote(quote: z.infer<typeof QuoteSchema>): AlpacaQuote {
  return {
    t: normalizeUtc(quote.t),
    ax: quote.ax,
    ap: quote.ap,
    as: quote.as,
    bx: quote.bx,
    bp: quote.bp,
    bs: quote.bs,
  };
}

function requireSymbol(responseSymbol: string, requested: string, endpoint: string): void {
  if (responseSymbol !== requested) {
    throw new Error(
      `alpaca ${endpoint} symbol mismatch: requested ${requested}, response ${responseSymbol}`,
    );
  }
}

export function createAlpacaClient(opts: AlpacaClientOptions): AlpacaClient {
  const tradingBase = opts.tradingBase ?? DEFAULT_TRADING_BASE;
  const dataBase = opts.dataBase ?? DEFAULT_DATA_BASE;
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.keyId !== null) headers["APCA-API-KEY-ID"] = opts.keyId;
  if (opts.secretKey !== null) headers["APCA-API-SECRET-KEY"] = opts.secretKey;

  const refuseWithoutCredentials = (): ProviderUnavailableError =>
    new ProviderUnavailableError(0, "missing", "alpaca api credentials are not configured");

  const fetchJson = async (url: URL): Promise<unknown> => {
    if (opts.keyId === null || opts.secretKey === null) throw refuseWithoutCredentials();
    const res = await boundedBackoffFetch(
      url,
      { headers },
      { ...opts.backoff, fetchImpl: opts.fetchImpl },
    );
    return (await res.json()) as unknown;
  };

  const parseBody = async <T>(schema: z.ZodType<T>, url: URL, endpoint: string): Promise<T> => {
    const body = await fetchJson(url);
    const result = schema.safeParse(body);
    if (!result.success) {
      const issue = result.error.issues[0];
      const where = issue ? `${issue.path.join(".")}: ${issue.message}` : "unknown issue";
      throw new Error(`unexpected alpaca ${endpoint} response shape (${where})`);
    }
    return result.data;
  };

  return {
    getSnapshot: async (symbol) => {
      const url = new URL(`${dataBase}/v2/stocks/${encodeURIComponent(symbol)}/snapshot`);
      url.searchParams.set("feed", DATA_FEED);
      const raw = await parseBody(SnapshotSchema, url, "snapshot");
      requireSymbol(raw.symbol, symbol, "snapshot");
      return {
        symbol: raw.symbol,
        latestTrade: raw.latestTrade ? toTrade(raw.latestTrade) : null,
        latestQuote: raw.latestQuote ? toQuote(raw.latestQuote) : null,
        minuteBar: raw.minuteBar ? toBar(raw.minuteBar) : null,
        dailyBar: raw.dailyBar ? toBar(raw.dailyBar) : null,
        prevDailyBar: raw.prevDailyBar ? toBar(raw.prevDailyBar) : null,
      };
    },
    getLatestQuote: async (symbol) => {
      const url = new URL(`${dataBase}/v2/stocks/${encodeURIComponent(symbol)}/quotes/latest`);
      url.searchParams.set("feed", DATA_FEED);
      const raw = await parseBody(LatestQuoteEnvelopeSchema, url, "latest quote");
      requireSymbol(raw.symbol, symbol, "latest quote");
      return toQuote(raw.quote);
    },
    getCalendar: async (start, end) => {
      const url = new URL(`${tradingBase}/v2/calendar`);
      url.searchParams.set("start", start);
      url.searchParams.set("end", end);
      const raw = await parseBody(z.array(CalendarRowSchema), url, "calendar");
      return raw.map((row) => ({
        date: row.date,
        open: normalizeWallTime(row.open),
        close: normalizeWallTime(row.close),
        sessionOpen: normalizeWallTime(row.session_open),
        sessionClose: normalizeWallTime(row.session_close),
      }));
    },
    getClock: async () => {
      const url = new URL(`${tradingBase}/v2/clock`);
      const raw = await parseBody(ClockSchema, url, "clock");
      return {
        timestamp: normalizeUtc(raw.timestamp),
        isOpen: raw.is_open,
        nextOpen: normalizeUtc(raw.next_open),
        nextClose: normalizeUtc(raw.next_close),
      };
    },
  };
}
