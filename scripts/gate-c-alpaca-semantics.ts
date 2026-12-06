/**
 * Gate C — Alpaca snapshot semantics (SPEC-BE §8), the third Day-1 gate, in
 * the shape of Tasks 4/5's frozen evidence scripts. One run captures ONE
 * checkpoint: `pnpm gate:c --checkpoint 1630` (16:25-16:45 ET, Task 9's
 * window) or `--checkpoint pre_market` (04:00-09:30 ET), against the judge
 * asset NVDA only. Offline runs (`--offline-fixtures`) serve the committed
 * sanitized fixtures under `fixtures/providers/alpaca/` through a stub
 * `fetch` and never touch a live service; live runs (Task 9, RECTOR-gated)
 * need `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY` from the checkout's
 * `.env` (a symlink into secret storage whose values are never printed or
 * logged).
 *
 * The run: latest-snapshot availability on the Basic feed — Alpaca's Basic
 * plan serves IEX data, so every data call pins `feed=iex` — with
 * `latestQuote` bid/ask zero-ness recorded, actual IEX quote hours observed
 * from the quote timestamps in a 60-minute window ending at the checkpoint,
 * and the `dailyBar.c` semantics classification for the checkpoint (regular
 * session close vs extended-hours-inclusive, or the previous regular close
 * from `prevDailyBar.c` pre-open). The classification merges into
 * `config/reference-semantics.json` across checkpoint runs (the one
 * `ReferenceSemantics` type Task 10 parses and Task 15 selects from via
 * `semanticsFor`), and the run writes `evidence/day-1/gate-c-<checkpoint>-<date>.json`.
 *
 * Data host: https://data.alpaca.markets (snapshot, quotes) with the
 * `APCA-API-KEY-ID` / `APCA-API-SECRET-KEY` headers; trading host:
 * https://api.alpaca.markets (calendar, clock) with the same headers. The
 * classification is evidence tooling only — this script never signs,
 * broadcasts, or participates in any transaction path.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

import { z } from "zod";

import type { BackoffOptions } from "./gates/lib";
import { GateHttpError, boundedBackoffFetch, checkpointNow, writeEvidence } from "./gates/lib";

export const JUDGE_SYMBOL = "NVDA";
const DATA_HOST = "https://data.alpaca.markets";
const TRADING_HOST = "https://api.alpaca.markets";
const FIXTURE_DIR = join("fixtures", "providers", "alpaca");
export const LIVE_EVIDENCE_ROOT = join("evidence");
export const LIVE_CONFIG_TREE = join("config");
const LIVE_CONFIG_PATH = join(LIVE_CONFIG_TREE, "reference-semantics.json");
/** Alpaca Basic plan = IEX data; pinned so the gate observes the free feed. */
const DATA_FEED = "iex";
/** Quote-observation window ending at the checkpoint wall clock. */
const QUOTE_WINDOW_MS = 60 * 60 * 1000;
const QUOTE_PAGE_LIMIT = 10000;
const MAX_QUOTE_PAGES = 4;
/** Trade-window pagination cap; a run that hits it aborts ambiguous. */
const MAX_TRADE_PAGES = 20;
/** Calendar fetch window around the run date (trading days only). */
const CALENDAR_DAYS_BACK = 21;
const CALENDAR_DAYS_FORWARD = 14;
/** Clock timestamps this far from the run clock get a recorded skew note. */
const CLOCK_SKEW_NOTE_MS = 5 * 60 * 1000;
/** Task 9's checkpoint windows, verbatim. */
const CHECKPOINT_1630_WINDOW = { startEt: "16:25:00", endEt: "16:45:00" };
const PRE_MARKET_WINDOW = { startEt: "04:00:00", endEt: "09:30:00" };
const DEFAULT_CLOSE_ET = "16:00";
/** Alpaca extended-hours end (docs.alpaca.markets); bounds the extended trade window. */
const EXTENDED_CLOSE_ET = "20:00";
/** Normalized default session open for quote-coverage classes. */
const DEFAULT_OPEN_ET = "09:30";

export const SUMMARY_PASS = "gate C: PASS snapshot availability / quote hours / last-close semantics";

export type CheckpointName = "1630" | "pre_market";
export type LastCloseSource = "dailyBar.c" | "prevDailyBar.c";
export type LastCloseSemantics =
  | "regular_session_close"
  | "extended_hours_inclusive"
  | "previous_regular_close";
export type QuoteCoverage = "pre_market" | "regular" | "post_close";

/**
 * Frozen evaluation clocks for offline runs, one per checkpoint, matching the
 * fixtures' `_capture.capturedAtUtc` values. Live runs use the wall clock
 * under Task 9's checkpoint windows instead.
 */
export const FROZEN_FIXTURE_NOW: Record<CheckpointName, number> = {
  "1630": Date.parse("2026-12-04T21:30:00Z"),
  pre_market: Date.parse("2026-12-07T13:30:00Z"),
};

// ---------------------------------------------------------------------------
// Alpaca response shapes (docs.alpaca.markets, verified 2026-12-05)
// ---------------------------------------------------------------------------

const BarSchema = z.object({
  // Alpaca feed timestamps are RFC 3339 with a numeric ET offset and
  // nanosecond precision ("2026-12-05T06:21:23.402022207-05:00", observed
  // live during Task 9); the modeled fixtures were Z-suffixed, which hid the
  // offset form offline. `offset: true` accepts both.
  t: z.iso.datetime({ offset: true }),
  o: z.number(),
  h: z.number(),
  l: z.number(),
  c: z.number(),
  v: z.number().nonnegative(),
  n: z.number().nonnegative().optional(),
  vw: z.number().optional(),
});

const TradeSchema = z.object({
  t: z.iso.datetime({ offset: true }),
  x: z.string(),
  p: z.number(),
  s: z.number().nonnegative(),
  c: z.array(z.string()).optional(),
  i: z.number().optional(),
  z: z.string().optional(),
});

const QuoteSchema = z.object({
  t: z.iso.datetime({ offset: true }),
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

const QuotesResponseSchema = z.object({
  quotes: z.array(QuoteSchema),
  next_page_token: z.string().nullish(),
});

const TradesResponseSchema = z.object({
  trades: z.array(TradeSchema),
  next_page_token: z.string().nullish(),
});

const CalendarRowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  open: z.string().regex(/^\d{2}:\d{2}$/),
  close: z.string().regex(/^\d{2}:\d{2}$/),
  session_open: z.string().optional(),
  session_close: z.string().optional(),
});

export const ClockSchema = z.object({
  timestamp: z.iso.datetime({ offset: true }),
  is_open: z.boolean(),
  next_open: z.iso.datetime({ offset: true }),
  next_close: z.iso.datetime({ offset: true }),
});

export { BarSchema, QuoteSchema, TradeSchema };

export type AlpacaBar = z.infer<typeof BarSchema>;
export type AlpacaTrade = z.infer<typeof TradeSchema>;
export type AlpacaQuote = z.infer<typeof QuoteSchema>;
export type AlpacaSnapshot = z.infer<typeof SnapshotSchema>;
export type CalendarRow = z.infer<typeof CalendarRowSchema>;
export type AlpacaClock = z.infer<typeof ClockSchema>;

// ---------------------------------------------------------------------------
// Reference semantics types (the one type Task 10 parses / Task 15 selects from)
// ---------------------------------------------------------------------------

export interface QuoteWindowRecord {
  checkpoint: CheckpointName;
  sessionDateEt: string;
  openEt: string;
  closeEt: string;
  firstQuoteEt: string | null;
  lastQuoteEt: string | null;
  quoteCount: number;
  truncated: boolean;
  coverageEt: QuoteCoverage[];
}

export interface IexQuoteHours {
  observedWindows: QuoteWindowRecord[];
  coverageEt: QuoteCoverage[];
  note: string;
}

export interface CheckpointResult {
  checkpoint: CheckpointName;
  capturedAtUtc: string;
  /** ET date of the classified session (dailyBar's date, or prevDailyBar's pre-open). */
  sessionDateEt: string;
  /** Calendar close for that session date; the default with a note when absent. */
  sessionCloseEt: string;
  snapshotAvailable: boolean;
  snapshotNotes: string[];
  lastCloseSource: LastCloseSource;
  lastCloseSemantics: LastCloseSemantics;
  /** The selected close price in USD. */
  lastCloseValue: number;
  dailyBarClose: number | null;
  prevDailyBarClose: number | null;
  latestTrade: { timestampUtc: string; price: number } | null;
  latestQuote: {
    bid: number;
    ask: number;
    bidNonZero: boolean;
    askNonZero: boolean;
    timestampUtc: string;
  } | null;
  iexQuoteObservation: {
    windowStartUtc: string;
    windowEndUtc: string;
    quoteCount: number;
    firstQuoteUtc: string | null;
    lastQuoteUtc: string | null;
    truncated: boolean;
  };
}

export interface ReferenceSemantics {
  /** Mirrors the most recent checkpoint run; `checkpoints` is authoritative. */
  lastCloseSource: LastCloseSource;
  lastCloseSemantics: LastCloseSemantics;
  iexQuoteHours: IexQuoteHours;
  /** ISO UTC of the run that last wrote the file. */
  verifiedAt: string;
  checkpoints: { "1630"?: CheckpointResult; pre_market?: CheckpointResult };
}

const CheckpointResultSchema = z.object({
  checkpoint: z.enum(["1630", "pre_market"]),
  capturedAtUtc: z.iso.datetime(),
  sessionDateEt: z.string(),
  sessionCloseEt: z.string(),
  snapshotAvailable: z.boolean(),
  snapshotNotes: z.array(z.string()),
  lastCloseSource: z.enum(["dailyBar.c", "prevDailyBar.c"]),
  lastCloseSemantics: z.enum([
    "regular_session_close",
    "extended_hours_inclusive",
    "previous_regular_close",
  ]),
  lastCloseValue: z.number(),
  dailyBarClose: z.number().nullable(),
  prevDailyBarClose: z.number().nullable(),
  latestTrade: z
    .object({ timestampUtc: z.iso.datetime({ offset: true }), price: z.number() })
    .nullable(),
  latestQuote: z
    .object({
      bid: z.number(),
      ask: z.number(),
      bidNonZero: z.boolean(),
      askNonZero: z.boolean(),
      timestampUtc: z.iso.datetime({ offset: true }),
    })
    .nullable(),
  iexQuoteObservation: z.object({
    windowStartUtc: z.iso.datetime(),
    windowEndUtc: z.iso.datetime(),
    quoteCount: z.number().nonnegative(),
    firstQuoteUtc: z.iso.datetime({ offset: true }).nullable(),
    lastQuoteUtc: z.iso.datetime({ offset: true }).nullable(),
    truncated: z.boolean(),
  }),
});

const QuoteWindowRecordSchema = z.object({
  checkpoint: z.enum(["1630", "pre_market"]),
  sessionDateEt: z.string(),
  openEt: z.string(),
  closeEt: z.string(),
  firstQuoteEt: z.string().nullable(),
  lastQuoteEt: z.string().nullable(),
  quoteCount: z.number().nonnegative(),
  truncated: z.boolean(),
  coverageEt: z.array(z.enum(["pre_market", "regular", "post_close"])),
});

const ReferenceSemanticsFileSchema = z.object({
  lastCloseSource: z.enum(["dailyBar.c", "prevDailyBar.c"]),
  lastCloseSemantics: z.enum([
    "regular_session_close",
    "extended_hours_inclusive",
    "previous_regular_close",
  ]),
  iexQuoteHours: z.object({
    observedWindows: z.array(QuoteWindowRecordSchema),
    coverageEt: z.array(z.enum(["pre_market", "regular", "post_close"])),
    note: z.string(),
  }),
  verifiedAt: z.iso.datetime(),
  checkpoints: z.object({
    "1630": CheckpointResultSchema.optional(),
    pre_market: CheckpointResultSchema.optional(),
  }),
});

// ---------------------------------------------------------------------------
// ET wall-clock helpers
// ---------------------------------------------------------------------------

const ET_WALL_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** America/New_York wall date ("YYYY-MM-DD") and time ("HH:MM:SS") for a UTC ms instant. */
export function etWall(ms: number): { date: string; time: string } {
  const parts = new Map(
    ET_WALL_PARTS.formatToParts(new Date(ms)).map((part) => [part.type, part.value] as const),
  );
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.get(type) ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
  };
}

/**
 * RFC-3339 UTC timestamp without fractions of a second — the Alpaca quotes
 * endpoint rejects fractional-second bounds ("Fractions of a second are not
 * accepted", docs verified 2026-12-05).
 */
export function isoFloorSecond(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
}

function normalizeHm(timeEt: string): string {
  return /^\d{2}:\d{2}$/.test(timeEt) ? `${timeEt}:00` : timeEt;
}

/**
 * UTC instant for an ET wall time on an ET date — the inverse of `etWall`
 * (two correction steps absorb a DST boundary inside the window).
 */
export function etWallToUtcMs(dateEt: string, timeEt: string): number {
  const time = normalizeHm(timeEt);
  const target = Date.parse(`${dateEt}T${time}Z`);
  let utc = target;
  for (let step = 0; step < 2; step += 1) {
    const wall = etWall(utc);
    const guess = Date.parse(`${wall.date}T${wall.time}Z`);
    if (guess === utc) break;
    utc += target - guess;
  }
  return utc;
}

// ---------------------------------------------------------------------------
// Session boundary and classification
// ---------------------------------------------------------------------------

/** The calendar row for an ET date, or null when the date is not a trading day. */
export function sessionBoundaryFor(dateEt: string, calendar: CalendarRow[]): CalendarRow | null {
  return calendar.find((row) => row.date === dateEt) ?? null;
}

export interface LastCloseSelection {
  lastCloseSource: LastCloseSource;
  lastCloseSemantics: LastCloseSemantics;
}

export interface PrevSessionTrades {
  /** The previous session's last regular-hours trade (09:30-close ET window), null when the window was empty. */
  regular: AlpacaTrade | null;
  /** The previous session's last extended-hours trade (close-20:00 ET window), null when the window was empty. */
  extended: AlpacaTrade | null;
}

/**
 * Classifies what `dailyBar.c` means at a checkpoint — the gate's own frozen
 * copy of the SPEC-BE §8 reference-semantics rule.
 *
 * - `pre_market`: the daily bar is not yet the session's bar (null pre-open on
 *   the IEX/Basic feed), so the reference is `prevDailyBar.c` — but the
 *   semantics are DETERMINED, not assigned: the previous session's last
 *   regular-hours trade must equal `prevDailyBar.c` for
 *   `previous_regular_close`; when it does not (e.g. the close matches that
 *   session's last extended-hours trade, making the bar
 *   extended-inclusive), the gate aborts with an "ambiguous semantics"
 *   resolution — SPEC-BE §8's stop condition. Pass `prevSessionTrades`
 *   (fetched by the runner from the trades endpoint, windows bounded by the
 *   calendar row already in hand).
 * - `1630`: requires the calendar `closeBoundaryEt` for the session date
 *   (no 16:00 default — an early close would mislabel), and a trade
 *   strictly after that boundary means the daily bar was extended with
 *   after-hours trades (`extended_hours_inclusive`) — never labeled a
 *   regular close. A trade at or before the boundary keeps
 *   `regular_session_close`; an absent `latestTrade` throws (the runner
 *   pre-guards this in snapshot availability).
 * - A missing or non-positive daily bar at 16:30 falls back to
 *   `prevDailyBar.c` with `previous_regular_close`.
 */
export function selectLastClose(
  snapshot: Pick<AlpacaSnapshot, "dailyBar" | "prevDailyBar" | "latestTrade">,
  checkpoint: CheckpointName,
  opts: { closeBoundaryEt?: string; prevSessionTrades?: PrevSessionTrades } = {},
): LastCloseSelection {
  if (checkpoint === "pre_market") {
    if (!snapshot.prevDailyBar || !(snapshot.prevDailyBar.c > 0)) {
      throw new Error(
        "pre-market classification needs prevDailyBar.c (the previous regular close) — snapshot lacks it",
      );
    }
    const trades = opts.prevSessionTrades;
    if (!trades) {
      throw new Error(
        "pre-market semantics must be determined, not assigned — fetch the previous session's last regular-hours and extended-hours trades and pass prevSessionTrades",
      );
    }
    const prevClose = snapshot.prevDailyBar.c;
    if (trades.regular && trades.regular.p === prevClose) {
      return { lastCloseSource: "prevDailyBar.c", lastCloseSemantics: "previous_regular_close" };
    }
    abort(
      `ambiguous semantics — prevDailyBar.c (${prevClose}) does not equal the previous session's last regular-hours trade (${trades.regular?.p ?? "none"})` +
        (trades.extended && trades.extended.p === prevClose
          ? ` but equals that session's last extended-hours trade (${trades.extended.p}); the carried close is extended-inclusive, not a regular close`
          : "") +
        " — SPEC-BE §8 stops on ambiguous semantics instead of labeling a false regular close",
    );
  }
  if (opts.closeBoundaryEt === undefined) {
    throw new Error(
      "1630 classification needs closeBoundaryEt (the calendar close for the session date) — the boundary-free form would mislabel an early close against the 16:00 default",
    );
  }
  if (!snapshot.dailyBar || !(snapshot.dailyBar.c > 0)) {
    if (!snapshot.prevDailyBar || !(snapshot.prevDailyBar.c > 0)) {
      throw new Error(
        "16:30 classification needs dailyBar.c or, absent it, prevDailyBar.c — snapshot has neither",
      );
    }
    return { lastCloseSource: "prevDailyBar.c", lastCloseSemantics: "previous_regular_close" };
  }
  if (!snapshot.latestTrade) {
    throw new Error(
      "1630 classification needs latestTrade — absent it, the daily bar's semantics cannot be determined (the runner's availability check aborts first)",
    );
  }
  const boundary = normalizeHm(opts.closeBoundaryEt);
  const trade = etWall(Date.parse(snapshot.latestTrade.t));
  if (trade.time > boundary) {
    return { lastCloseSource: "dailyBar.c", lastCloseSemantics: "extended_hours_inclusive" };
  }
  return { lastCloseSource: "dailyBar.c", lastCloseSemantics: "regular_session_close" };
}

/** Snapshot availability on the Basic feed: the fields this gate needs, present and sane. */
export function checkSnapshotAvailability(
  snapshot: AlpacaSnapshot,
  checkpoint: CheckpointName,
): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  let ok = true;
  if (snapshot.symbol !== JUDGE_SYMBOL) {
    ok = false;
    notes.push(`snapshot symbol ${snapshot.symbol}, expected ${JUDGE_SYMBOL}`);
  }
  if (!snapshot.latestQuote) {
    notes.push("latestQuote absent — no IEX quote observed at capture");
  } else if (!(snapshot.latestQuote.bp > 0) || !(snapshot.latestQuote.ap > 0)) {
    notes.push(
      `latestQuote bid/ask zero-ness recorded: bid=${snapshot.latestQuote.bp > 0 ? "nonzero" : "zero"}, ` +
        `ask=${snapshot.latestQuote.ap > 0 ? "nonzero" : "zero"} (locked or one-sided book; recorded, not gating)`,
    );
  }
  if (checkpoint === "1630") {
    if (!snapshot.dailyBar || !(snapshot.dailyBar.c > 0)) {
      ok = false;
      notes.push("dailyBar.c missing or non-positive — no last close to classify");
    }
    if (!snapshot.latestTrade) {
      ok = false;
      notes.push("latestTrade absent — cannot classify dailyBar.c semantics at this checkpoint");
    }
    if (!snapshot.prevDailyBar || !(snapshot.prevDailyBar.c > 0)) {
      notes.push("prevDailyBar.c missing or non-positive — fallback reference unavailable");
    }
  } else {
    if (!snapshot.prevDailyBar || !(snapshot.prevDailyBar.c > 0)) {
      ok = false;
      notes.push(
        "prevDailyBar.c missing or non-positive — no previous regular close to reference",
      );
    }
    if (snapshot.dailyBar === null) {
      notes.push("dailyBar is null before the open (as captured on the IEX/Basic feed)");
    }
  }
  return { ok, notes };
}

// ---------------------------------------------------------------------------
// Quote-window observation
// ---------------------------------------------------------------------------

function quoteCoverageClass(quoteTimeEt: string, openEt: string, closeEt: string): QuoteCoverage {
  if (quoteTimeEt < openEt) return "pre_market";
  if (quoteTimeEt > closeEt) return "post_close";
  return "regular";
}

const COVERAGE_ORDER: QuoteCoverage[] = ["pre_market", "regular", "post_close"];

function mergeCoverageEt(windows: QuoteWindowRecord[]): QuoteCoverage[] {
  const union = new Set<QuoteCoverage>();
  for (const window of windows) {
    for (const coverage of window.coverageEt) union.add(coverage);
  }
  return COVERAGE_ORDER.filter((coverage) => union.has(coverage));
}

function buildQuoteWindowRecord(
  checkpoint: CheckpointName,
  sessionDateEt: string,
  openEt: string,
  closeEt: string,
  quotes: AlpacaQuote[],
  truncated: boolean,
): QuoteWindowRecord {
  const times = quotes.map((quote) => etWall(Date.parse(quote.t)).time).sort();
  const coverage = new Set<QuoteCoverage>(
    quotes.map((quote) => {
      const time = etWall(Date.parse(quote.t)).time;
      return quoteCoverageClass(time, openEt, closeEt);
    }),
  );
  return {
    checkpoint,
    sessionDateEt,
    openEt,
    closeEt,
    firstQuoteEt: times[0] ?? null,
    lastQuoteEt: times[times.length - 1] ?? null,
    quoteCount: quotes.length,
    truncated,
    coverageEt: COVERAGE_ORDER.filter((entry) => coverage.has(entry)),
  };
}

// ---------------------------------------------------------------------------
// Offline fixture fetch
// ---------------------------------------------------------------------------

function stubResponse(status: number, bodyText: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => bodyText,
    json: async () => JSON.parse(bodyText) as unknown,
  } as unknown as Response;
}

function readFixtureJson(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as unknown;
}

/**
 * Stub fetch serving the committed sanitized Alpaca fixtures by URL path.
 * The snapshot fixtures embed the `iexQuotes` observation array captured
 * alongside them; the quotes route serves that array through the live
 * response shape (`{ quotes, next_page_token }`), filtered to the requested
 * window. Unknown paths answer 404 (never retried).
 */
export function offlineGateCFetch(checkpoint: CheckpointName): typeof fetch {
  const snapshotFile =
    checkpoint === "1630" ? "snapshot-1630.json" : "snapshot-premarket.json";
  return async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(url);
    if (parsed.pathname.endsWith(`/stocks/${JUDGE_SYMBOL}/snapshot`)) {
      return serveFixtureFile(snapshotFile);
    }
    if (parsed.pathname.endsWith(`/stocks/${JUDGE_SYMBOL}/quotes`)) {
      const fixture = readFixtureJson(snapshotFile) as { symbol: string; iexQuotes?: AlpacaQuote[] };
      const start = Date.parse(parsed.searchParams.get("start") ?? "");
      const end = Date.parse(parsed.searchParams.get("end") ?? "");
      const quotes = (fixture.iexQuotes ?? []).filter((quote) => {
        const t = Date.parse(quote.t);
        if (!Number.isNaN(start) && t < start) return false;
        if (!Number.isNaN(end) && t > end) return false;
        return true;
      });
      return stubResponse(200, JSON.stringify({ quotes, next_page_token: null }));
    }
    if (parsed.pathname.endsWith(`/stocks/${JUDGE_SYMBOL}/trades`)) {
      if (checkpoint !== "pre_market") {
        return stubResponse(
          404,
          JSON.stringify({ message: `no trades capture for ${checkpoint}` }),
        );
      }
      const fixture = readFixtureJson("trades-premarket.json") as { trades?: AlpacaTrade[] };
      const start = Date.parse(parsed.searchParams.get("start") ?? "");
      const end = Date.parse(parsed.searchParams.get("end") ?? "");
      const windowed = (fixture.trades ?? []).filter((trade) => {
        const t = Date.parse(trade.t);
        if (!Number.isNaN(start) && t < start) return false;
        if (!Number.isNaN(end) && t > end) return false;
        return true;
      });
      // Live-shape pagination: honor limit/page_token so multi-page chains
      // behave exactly as against the real endpoint.
      const limit = Number(parsed.searchParams.get("limit") ?? String(QUOTE_PAGE_LIMIT));
      const offset = Number(parsed.searchParams.get("page_token") ?? "0");
      const slice = windowed.slice(offset, offset + limit);
      const next = offset + limit < windowed.length ? String(offset + limit) : null;
      return stubResponse(200, JSON.stringify({ trades: slice, next_page_token: next }));
    }
    if (parsed.pathname === "/v2/calendar") {
      return serveFixtureFile("calendar.json");
    }
    if (parsed.pathname === "/v2/clock") {
      const fixture = readFixtureJson("clock.json") as Record<string, unknown>;
      const entry = fixture[checkpoint];
      if (entry === undefined) {
        return stubResponse(404, JSON.stringify({ message: `no clock capture for ${checkpoint}` }));
      }
      return stubResponse(200, JSON.stringify(entry));
    }
    return stubResponse(404, JSON.stringify({ message: `no fixture route for ${parsed.pathname}` }));
  };
}

function serveFixtureFile(name: string): Response {
  let body: string;
  try {
    body = readFileSync(join(FIXTURE_DIR, name), "utf8");
  } catch {
    return stubResponse(404, JSON.stringify({ message: `fixture missing: ${name}` }));
  }
  return stubResponse(200, body);
}

// ---------------------------------------------------------------------------
// Live Alpaca access
// ---------------------------------------------------------------------------

export interface AlpacaCredentials {
  keyId?: string;
  secretKey?: string;
}

export class GateRunAborted extends Error {
  readonly resolution: string;

  constructor(resolution: string) {
    super(resolution);
    this.name = "GateRunAborted";
    this.resolution = resolution;
  }
}

function abort(resolution: string): never {
  throw new GateRunAborted(resolution);
}

function isInsideTree(treeRoot: string, candidate: string): boolean {
  const rootAbs = resolve(treeRoot);
  const candidateAbs = resolve(candidate);
  return candidateAbs === rootAbs || candidateAbs.startsWith(rootAbs + sep);
}

async function fetchAlpacaJson(
  url: URL,
  creds: AlpacaCredentials,
  what: string,
  backoff?: BackoffOptions,
): Promise<unknown> {
  let response: Response;
  try {
    response = await boundedBackoffFetch(
      url,
      {
        headers: {
          "APCA-API-KEY-ID": creds.keyId ?? "",
          "APCA-API-SECRET-KEY": creds.secretKey ?? "",
        },
      },
      backoff,
    );
  } catch (err) {
    if (err instanceof GateHttpError) {
      const retryable = err.status === 429 || err.status >= 500;
      abort(
        `${what} fetch failed — HTTP ${err.status}${retryable ? " after bounded backoff" : ""}: ${err.body.slice(0, 200)}`,
      );
    }
    throw err;
  }
  return (await response.json()) as unknown;
}

async function fetchQuotePages(
  creds: AlpacaCredentials,
  windowStartMs: number,
  windowEndMs: number,
  backoff?: BackoffOptions,
): Promise<{ quotes: AlpacaQuote[]; truncated: boolean; pages: number }> {
  const quotes: AlpacaQuote[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  let truncated = false;
  for (;;) {
    const url = new URL(`${DATA_HOST}/v2/stocks/${JUDGE_SYMBOL}/quotes`);
    url.searchParams.set("start", isoFloorSecond(windowStartMs));
    url.searchParams.set("end", isoFloorSecond(windowEndMs));
    url.searchParams.set("feed", DATA_FEED);
    url.searchParams.set("limit", String(QUOTE_PAGE_LIMIT));
    if (pageToken !== undefined) url.searchParams.set("page_token", pageToken);
    const reply = QuotesResponseSchema.parse(
      await fetchAlpacaJson(url, creds, "quotes", backoff),
    );
    quotes.push(...reply.quotes);
    pageToken = reply.next_page_token ?? undefined;
    pages += 1;
    if (pageToken === undefined) break;
    if (pages >= MAX_QUOTE_PAGES) {
      truncated = true;
      break;
    }
  }
  return { quotes, truncated, pages };
}

/**
 * All IEX trades in a UTC window (`GET /v2/stocks/{symbol}/trades`,
 * feed=iex), following `next_page_token` to exhaustion. Alpaca paginates
 * ascending from `start`, so a single page would leave the window's LAST
 * trade unobserved whenever the tape exceeds one page — the same
 * earliest-pages trap the quote window guards against. A run that hits the
 * page cap reports `truncated` and the gate aborts rather than compare
 * `prevDailyBar.c` against a mid-window trade.
 */
async function fetchTradesInWindow(
  creds: AlpacaCredentials,
  windowStartMs: number,
  windowEndMs: number,
  backoff?: BackoffOptions,
): Promise<{ trades: AlpacaTrade[]; truncated: boolean }> {
  const trades: AlpacaTrade[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  let truncated = false;
  for (;;) {
    const url = new URL(`${DATA_HOST}/v2/stocks/${JUDGE_SYMBOL}/trades`);
    url.searchParams.set("start", isoFloorSecond(windowStartMs));
    url.searchParams.set("end", isoFloorSecond(windowEndMs));
    url.searchParams.set("feed", DATA_FEED);
    url.searchParams.set("limit", String(QUOTE_PAGE_LIMIT));
    if (pageToken !== undefined) url.searchParams.set("page_token", pageToken);
    const reply = TradesResponseSchema.parse(
      await fetchAlpacaJson(url, creds, "trades", backoff),
    );
    trades.push(...reply.trades);
    pageToken = reply.next_page_token ?? undefined;
    pages += 1;
    if (pageToken === undefined) break;
    if (pages >= MAX_TRADE_PAGES) {
      truncated = true;
      break;
    }
  }
  return { trades, truncated };
}

/** The last trade whose etWall time satisfies the predicate, or null. */
function lastTradeMatching(
  trades: AlpacaTrade[],
  keep: (timeEt: string) => boolean,
): AlpacaTrade | null {
  const matching = trades.filter((trade) => keep(etWall(Date.parse(trade.t)).time));
  const sorted = matching.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return sorted.at(-1) ?? null;
}

// ---------------------------------------------------------------------------
// Evidence shapes
// ---------------------------------------------------------------------------

export interface GateCEvidence {
  gate: "C";
  description: string;
  mode: "live" | "offline-fixtures";
  ranAt: { nowUtc: string; nowEt: string };
  evaluationClock: string;
  checkpoint: CheckpointName;
  judgeSymbol: string;
  feed: string;
  pass: boolean;
  wallClockEt?: { date: string; time: string };
  checkpointWindow?: { startEt: string; endEt: string };
  calendarRange?: { start: string; end: string; rows: number; earlyCloses: string[] };
  clock?: { timestamp: string; isOpen: boolean; nextOpen: string; nextClose: string; skewNote?: string };
  snapshot?: {
    snapshotAvailable: boolean;
    notes: string[];
    sessionDateEt: string;
    sessionCloseEt: string;
    dailyBarClose: number | null;
    prevDailyBarClose: number | null;
    latestTrade: { timestampUtc: string; price: number } | null;
    latestQuote: { bid: number; ask: number; bidNonZero: boolean; askNonZero: boolean; timestampUtc: string } | null;
  };
  window?: {
    startEt: string;
    endEt: string;
    observedStartUtc: string;
    observedEndUtc: string;
    quoteCount: number;
    pages: number;
    truncated: boolean;
    firstQuoteEt: string | null;
    lastQuoteEt: string | null;
    coverageEt: QuoteCoverage[];
  };
  referenceSemantics?: {
    configPath: string;
    mergedCheckpoints: string[];
    coverageEt: QuoteCoverage[];
  };
  resolution?: string;
}

export interface RunGateCOptions {
  checkpoint: CheckpointName;
  offlineFixtures?: boolean;
  /**
   * Evidence tree root override. Live runs default to `evidence/`; offline
   * runs default to a fresh temp directory and refuse a root inside the live
   * evidence tree (fixture evidence must never overwrite live evidence).
   */
  evidenceRoot?: string;
  /**
   * Reference-semantics file override. Live runs default to
   * `config/reference-semantics.json`; offline runs default to a file in the
   * evidence root's temp directory and refuse a path inside the live `config/`
   * tree (fixture merges must never overwrite the committed config).
   */
  configPath?: string;
  /**
   * Credential override; when the option is present it wins over the
   * environment (even as undefined), so tests can force the missing-key path
   * regardless of the ambient environment. Offline runs need no credentials.
   */
  env?: AlpacaCredentials;
  /** Fetch override (test seam); defaults to the fixture stub offline, real fetch live. */
  fetchImpl?: typeof fetch;
  /** Evaluation clock override; defaults to the frozen fixture time offline, wall clock live. */
  nowMs?: number;
  /** Backoff tuning (test seam); defaults to the gate lib's bounded backoff. */
  backoff?: BackoffOptions;
}

export interface GateCResult {
  pass: boolean;
  resolution?: string;
  evidencePath?: string;
  configPath?: string;
  summary: string;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function loadMergedConfig(configPath: string): { config: ReferenceSemantics; existed: boolean } {
  let raw: string;
  try {
    raw = readFileSync(configPath, "utf8");
  } catch {
    return {
      config: {
        lastCloseSource: "dailyBar.c",
        lastCloseSemantics: "regular_session_close",
        iexQuoteHours: {
          observedWindows: [],
          coverageEt: [],
          note:
            "Actual IEX quote hours from quote timestamps in a 60-minute window ending at each checkpoint (feed=iex, Alpaca Basic); windows replace per checkpoint on re-run; coverage classes are derived against that session's calendar open/close.",
        },
        verifiedAt: "",
        checkpoints: {},
      },
      existed: false,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (err) {
    abort(
      `existing reference-semantics config is unparsable (${configPath}): ${err instanceof Error ? err.message : String(err)} — fix or remove it by hand; gate C never overwrites it silently`,
    );
  }
  const result = ReferenceSemanticsFileSchema.safeParse(parsed);
  if (!result.success) {
    abort(
      `existing reference-semantics config does not match the ReferenceSemantics schema (${configPath}): ${result.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")} — fix or remove it by hand; gate C never overwrites it silently`,
    );
  }
  return { config: result.data as ReferenceSemantics, existed: true };
}

/**
 * Runs Gate C for one checkpoint per SPEC-BE §8 (Task 9's windows): calendar
 * and clock context, the checkpoint-window guard, latest-snapshot
 * availability on the Basic feed (feed=iex), latestQuote bid/ask zero-ness,
 * the IEX quote-hours observation, the dailyBar.c semantics classification
 * merged into `config/reference-semantics.json`, and the day-1 evidence file.
 * Stops at the first failed check with a resolution note. Never signs,
 * broadcasts, or requests any signing material.
 */
export async function runGateC(opts: RunGateCOptions): Promise<GateCResult> {
  const offline = opts.offlineFixtures === true;
  const checkpoint = opts.checkpoint;
  const nowMs = opts.nowMs ?? (offline ? FROZEN_FIXTURE_NOW[checkpoint] : Date.now());
  const evidenceRoot =
    opts.evidenceRoot ??
    (offline ? mkdtempSync(join(tmpdir(), "gate-c-offline-")) : LIVE_EVIDENCE_ROOT);
  const configPath =
    opts.configPath ?? (offline ? join(evidenceRoot, "reference-semantics.json") : LIVE_CONFIG_PATH);
  if (offline && isInsideTree(LIVE_EVIDENCE_ROOT, evidenceRoot)) {
    throw new GateRunAborted(
      `offline runs must not write into the live evidence tree (${resolve(evidenceRoot)} is inside ${resolve(LIVE_EVIDENCE_ROOT)}) — pass an evidenceRoot outside it`,
    );
  }
  if (offline && isInsideTree(LIVE_CONFIG_TREE, configPath)) {
    throw new GateRunAborted(
      `offline runs must not write into the live config tree (${resolve(configPath)} is inside ${resolve(LIVE_CONFIG_TREE)}) — pass a configPath outside it`,
    );
  }
  const creds =
    "env" in opts
      ? (opts.env ?? {})
      : {
          keyId: process.env.ALPACA_API_KEY_ID,
          secretKey: process.env.ALPACA_API_SECRET_KEY,
        };
  // `boundedBackoffFetch` reads the ambient `fetch`, so the seam (and the
  // offline fixture stub) installs itself on `globalThis.fetch` for the run
  // and restores the previous implementation afterwards — offline runs can
  // never reach a live service even without a test-level stub.
  const previousFetch = globalThis.fetch;
  const fetchImpl = opts.fetchImpl ?? (offline ? offlineGateCFetch(checkpoint) : undefined);
  if (fetchImpl !== undefined) globalThis.fetch = fetchImpl;

  const evidence: GateCEvidence = {
    gate: "C",
    description:
      "Alpaca snapshot semantics — SPEC-BE §8 Gate C (snapshot availability on Basic/IEX, latestQuote bid/ask zero-ness, IEX quote hours, dailyBar.c last-close classification)",
    mode: offline ? "offline-fixtures" : "live",
    ranAt: checkpointNow(),
    evaluationClock: offline
      ? `frozen fixture time ${new Date(nowMs).toISOString()}`
      : "wall clock",
    checkpoint,
    judgeSymbol: JUDGE_SYMBOL,
    feed: `feed=${DATA_FEED} (Alpaca Basic plan serves IEX data)`,
    pass: false,
  };

  let resolution: string | undefined;
  let checkpointResult: CheckpointResult | undefined;
  let mergedConfig: ReferenceSemantics | undefined;
  try {
    // Fail fast before any network call. Offline runs need no credentials.
    if (!offline && (!creds.keyId || !creds.secretKey)) {
      abort(
        "gate C requires ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY (loaded from the checkout's .env by the CLI entry) — configure the Alpaca Basic credentials before running without --offline-fixtures; nothing was fetched",
      );
    }

    // Calendar context (trading days + early closes) and the current clock.
    const wall = etWall(nowMs);
    const calendarStart = isoDayOffset(wall.date, -CALENDAR_DAYS_BACK);
    const calendarEnd = isoDayOffset(wall.date, CALENDAR_DAYS_FORWARD);
    const calendarUrl = new URL(`${TRADING_HOST}/v2/calendar`);
    calendarUrl.searchParams.set("start", calendarStart);
    calendarUrl.searchParams.set("end", calendarEnd);
    const calendar = z.array(CalendarRowSchema).parse(
      await fetchAlpacaJson(calendarUrl, creds, "calendar", opts.backoff),
    );
    const earlyCloses = calendar
      .filter((row) => normalizeHm(row.close) !== DEFAULT_CLOSE_ET)
      .map((row) => `${row.date} close ${row.close} ET`);
    evidence.calendarRange = {
      start: calendarStart,
      end: calendarEnd,
      rows: calendar.length,
      earlyCloses,
    };
    const clock = ClockSchema.parse(
      await fetchAlpacaJson(new URL(`${TRADING_HOST}/v2/clock`), creds, "clock", opts.backoff),
    );
    const clockSkewMs = Math.abs(Date.parse(clock.timestamp) - nowMs);
    evidence.clock = {
      timestamp: clock.timestamp,
      isOpen: clock.is_open,
      nextOpen: clock.next_open,
      nextClose: clock.next_close,
      ...(clockSkewMs > CLOCK_SKEW_NOTE_MS
        ? {
            skewNote: `clock timestamp is ${Math.round(clockSkewMs / 1000)}s from the evaluation clock`,
          }
        : {}),
    };

    // Task 9's checkpoint-window guard, verbatim.
    const window = checkpointWindow(checkpoint);
    evidence.checkpointWindow = window;
    evidence.wallClockEt = wall;
    const todayRow = sessionBoundaryFor(wall.date, calendar);
    if (!todayRow) {
      abort(
        `outside checkpoint window — ${wall.date} is not a trading day (wall clock ${wall.date}T${wall.time} ET); gate C ${checkpoint} runs ${window.startEt}-${window.endEt} ET on a trading day`,
      );
    }
    if (wall.time < window.startEt || wall.time > window.endEt) {
      abort(
        `outside checkpoint window — wall clock ${wall.date}T${wall.time} ET is outside the ${checkpoint} window ${window.startEt}-${window.endEt} ET; rerun inside the window, never with a faked timestamp`,
      );
    }

    // Latest snapshot on the Basic feed.
    const snapshotUrl = new URL(`${DATA_HOST}/v2/stocks/${JUDGE_SYMBOL}/snapshot`);
    snapshotUrl.searchParams.set("feed", DATA_FEED);
    const snapshot = SnapshotSchema.parse(
      await fetchAlpacaJson(snapshotUrl, creds, "snapshot", opts.backoff),
    );
    const availability = checkSnapshotAvailability(snapshot, checkpoint);
    // Folded review note: at 16:30 the classification rests on latestTrade
    // being the bar's close print; record the agreement as the Task 9
    // ruling's evidence (a strict abort would waste the window on feed lag).
    if (checkpoint === "1630" && snapshot.dailyBar && snapshot.latestTrade) {
      availability.notes.push(
        `dailyBar.c ${snapshot.dailyBar.c === snapshot.latestTrade.p ? "equals" : "differs from"} latestTrade.p at capture (${snapshot.dailyBar.c} vs ${snapshot.latestTrade.p}) — the semantics ruling's agreement evidence`,
      );
    }
    if (!availability.ok) {
      abort(`snapshot not usable on Basic — ${availability.notes.join("; ")}`);
    }

    // Session context for the classification: the calendar close of the
    // session the daily bar belongs to (early-close aware).
    const referenceBar =
      checkpoint === "pre_market"
        ? snapshot.prevDailyBar
        : (snapshot.dailyBar ?? snapshot.prevDailyBar);
    const sessionDateEt = etWall(Date.parse(referenceBar?.t ?? new Date(nowMs).toISOString())).date;
    // Session-currency guard (Task 9: ambiguous semantics ⇒ stop). Alpaca's
    // docs do not pin prevDailyBar relative to the current session, so the
    // reference bar is checked against the session the checkpoint means to
    // reference: today at 16:30, the last trading day before today pre-open.
    // A feed that keeps yesterday's dailyBar live past the open would make
    // prevDailyBar two sessions old — a stale close must stop the gate, not
    // pass labeled as the fresh reference.
    const expectedSessionDateEt =
      checkpoint === "1630"
        ? wall.date
        : calendar
            .filter((row) => row.date < wall.date)
            .map((row) => row.date)
            .at(-1);
    if (expectedSessionDateEt === undefined || sessionDateEt !== expectedSessionDateEt) {
      abort(
        `ambiguous reference session — the ${checkpoint} reference bar is dated ${sessionDateEt} ET, expected ${expectedSessionDateEt ?? "the previous trading day"} per the calendar; stop instead of recording a stale close`,
      );
    }
    const sessionRow = sessionBoundaryFor(sessionDateEt, calendar);
    const closeBoundaryEt = sessionRow ? normalizeHm(sessionRow.close) : DEFAULT_CLOSE_ET;
    if (!sessionRow) {
      availability.notes.push(
        `calendar has no row for ${sessionDateEt} — assumed the ${DEFAULT_CLOSE_ET} ET default close`,
      );
    }
    // The snapshot observation, built ONCE and spread into both the evidence
    // file and the checkpoint result (never two hand-kept copies).
    const snapshotObservation = {
      sessionDateEt,
      sessionCloseEt: closeBoundaryEt,
      dailyBarClose: snapshot.dailyBar?.c ?? null,
      prevDailyBarClose: snapshot.prevDailyBar?.c ?? null,
      latestTrade: snapshot.latestTrade
        ? { timestampUtc: snapshot.latestTrade.t, price: snapshot.latestTrade.p }
        : null,
      latestQuote: snapshot.latestQuote
        ? {
            bid: snapshot.latestQuote.bp,
            ask: snapshot.latestQuote.ap,
            bidNonZero: snapshot.latestQuote.bp > 0,
            askNonZero: snapshot.latestQuote.ap > 0,
            timestampUtc: snapshot.latestQuote.t,
          }
        : null,
    };
    evidence.snapshot = {
      snapshotAvailable: true,
      notes: availability.notes,
      ...snapshotObservation,
    };

    // IEX quote hours: quote timestamps observed in a 60-minute window ending
    // at the checkpoint, paginated up to the cap.
    const windowStartMs = nowMs - QUOTE_WINDOW_MS;
    const observed = await fetchQuotePages(creds, windowStartMs, nowMs, opts.backoff);
    if (observed.truncated) {
      // Forward pagination from `start` keeps the earliest pages; the quotes
      // nearest the checkpoint — and with them the actual IEX quote hours —
      // are exactly what the cap dropped, so the observation cannot be
      // established and SPEC-BE §8 stops (Task 9 may re-observe in a
      // narrower window).
      abort(
        `ambiguous quote window — the 60-minute IEX quote window ending at this checkpoint truncated at the ${MAX_QUOTE_PAGES}-page (${MAX_QUOTE_PAGES * QUOTE_PAGE_LIMIT}-quote) cap; pagination keeps the earliest pages only, so the minutes nearest the checkpoint are unobserved and the actual IEX quote hours cannot be established — stop instead of understating the observation`,
      );
    }
    if (observed.quotes.length === 0) {
      availability.notes.push(
        "no IEX quotes observed in the 60-minute window ending at this checkpoint — the Basic feed carried no quote tape here",
      );
    }
    const todayCloseEt = todayRow ? normalizeHm(todayRow.close) : DEFAULT_CLOSE_ET;
    const todayOpenEt = todayRow ? normalizeHm(todayRow.open) : DEFAULT_OPEN_ET;
    const windowRecord = buildQuoteWindowRecord(
      checkpoint,
      wall.date,
      todayOpenEt,
      todayCloseEt,
      observed.quotes,
      observed.truncated,
    );
    evidence.window = {
      startEt: window.startEt,
      endEt: window.endEt,
      observedStartUtc: new Date(windowStartMs).toISOString(),
      observedEndUtc: new Date(nowMs).toISOString(),
      quoteCount: windowRecord.quoteCount,
      pages: observed.pages,
      truncated: windowRecord.truncated,
      firstQuoteEt: windowRecord.firstQuoteEt,
      lastQuoteEt: windowRecord.lastQuoteEt,
      coverageEt: windowRecord.coverageEt,
    };

    // The classification and the reference value it selects. Pre-market
    // semantics are DETERMINED from the previous session's tape: the last
    // regular-hours trade must equal prevDailyBar.c; anything else (e.g. a
    // close matching the last extended-hours trade) is SPEC-BE §8's
    // ambiguous-semantics stop.
    let prevSessionTrades: PrevSessionTrades | undefined;
    if (checkpoint === "pre_market") {
      if (!sessionRow) {
        abort(
          `ambiguous semantics — the calendar has no row for the previous session ${sessionDateEt}, so the regular/extended trade windows that determine the reference cannot be bounded; stop instead of assuming the previous regular close`,
        );
      }
      const regularStartMs = etWallToUtcMs(sessionDateEt, normalizeHm(sessionRow.open));
      const regularEndMs = etWallToUtcMs(sessionDateEt, closeBoundaryEt);
      const extendedEndMs = etWallToUtcMs(sessionDateEt, EXTENDED_CLOSE_ET);
      const regularWindow = await fetchTradesInWindow(creds, regularStartMs, regularEndMs, opts.backoff);
      const extendedWindow = await fetchTradesInWindow(creds, regularEndMs, extendedEndMs, opts.backoff);
      if (regularWindow.truncated || extendedWindow.truncated) {
        abort(
          `ambiguous semantics — the previous session's ${regularWindow.truncated ? "regular-hours" : "extended-hours"} trade window truncated at the ${MAX_TRADE_PAGES}-page cap; pagination keeps the earliest pages only, so the window's last trade is unobserved and the reference semantics cannot be determined — stop instead of comparing prevDailyBar.c against a mid-window trade`,
        );
      }
      // Boundary-second alignment with the 1630 rule: the UTC end bound is
      // second-truncated, so a 16:00:00.xxx closing print would fall into the
      // extended fetch; classify each trade by its etWall second exactly as
      // selectLastClose does.
      prevSessionTrades = {
        regular: lastTradeMatching(regularWindow.trades, (time) => time <= closeBoundaryEt),
        extended: lastTradeMatching(extendedWindow.trades, (time) => time > closeBoundaryEt),
      };
      if (prevSessionTrades.regular) {
        availability.notes.push(
          `pre-market determination: prevDailyBar.c (${snapshot.prevDailyBar?.c}) vs previous session's last regular-hours trade (${prevSessionTrades.regular.p} at ${prevSessionTrades.regular.t}, window ${normalizeHm(sessionRow.open)}-${closeBoundaryEt} ET) and last extended-hours trade (${prevSessionTrades.extended?.p ?? "none"}); determined below`,
        );
      }
    }
    const selection = selectLastClose(snapshot, checkpoint, { closeBoundaryEt, prevSessionTrades });
    const selectedBar =
      selection.lastCloseSource === "dailyBar.c" ? snapshot.dailyBar : snapshot.prevDailyBar;
    const lastCloseValue = selectedBar?.c ?? Number.NaN;
    if (!(lastCloseValue > 0)) {
      abort("classified reference close is missing or non-positive — cannot record semantics");
    }
    checkpointResult = {
      checkpoint,
      capturedAtUtc: new Date(nowMs).toISOString(),
      snapshotAvailable: true,
      snapshotNotes: availability.notes,
      ...snapshotObservation,
      lastCloseSource: selection.lastCloseSource,
      lastCloseSemantics: selection.lastCloseSemantics,
      lastCloseValue,
      iexQuoteObservation: {
        windowStartUtc: new Date(windowStartMs).toISOString(),
        windowEndUtc: new Date(nowMs).toISOString(),
        quoteCount: observed.quotes.length,
        firstQuoteUtc: observed.quotes[0]?.t ?? null,
        lastQuoteUtc: observed.quotes[observed.quotes.length - 1]?.t ?? null,
        truncated: observed.truncated,
      },
    };

    // Merge into config/reference-semantics.json (never overwriting an
    // unparsable committed file; windows replace per checkpoint so re-runs
    // are idempotent).
    const existing = loadMergedConfig(configPath);
    const windows = existing.config.iexQuoteHours.observedWindows.filter(
      (entry) => entry.checkpoint !== checkpoint,
    );
    windows.push(windowRecord);
    mergedConfig = {
      lastCloseSource: selection.lastCloseSource,
      lastCloseSemantics: selection.lastCloseSemantics,
      iexQuoteHours: {
        observedWindows: windows,
        coverageEt: mergeCoverageEt(windows),
        note: existing.config.iexQuoteHours.note,
      },
      verifiedAt: new Date(nowMs).toISOString(),
      checkpoints: { ...existing.config.checkpoints, [checkpoint]: checkpointResult },
    };
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, `${JSON.stringify(mergedConfig, null, 2)}\n`, "utf8");
    evidence.referenceSemantics = {
      configPath,
      mergedCheckpoints: Object.keys(mergedConfig.checkpoints),
      coverageEt: mergedConfig.iexQuoteHours.coverageEt,
    };

    evidence.pass = true;
  } catch (err) {
    if (err instanceof GateRunAborted) resolution = err.resolution;
    else if (err instanceof z.ZodError) {
      resolution = `alpaca response shape mismatch — ${err.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`;
    } else if (err instanceof GateHttpError) {
      resolution = `alpaca transport failure — HTTP ${err.status}: ${err.body.slice(0, 200)}`;
    } else {
      resolution = err instanceof Error ? err.message : String(err);
    }
  }
  // All Alpaca calls happen above; restore the ambient fetch before writing
  // evidence so no later path can route through the run's seam.
  if (globalThis.fetch !== previousFetch) globalThis.fetch = previousFetch;
  if (resolution !== undefined) evidence.resolution = resolution;
  const evidencePath = await writeEvidence(`gate-c-${checkpoint}`, evidence, {
    dir: join(evidenceRoot, "day-1"),
  });
  const summary = evidence.pass
    ? SUMMARY_PASS
    : `gate C FAIL — ${resolution ?? "unknown"}`;
  return { pass: evidence.pass, resolution, evidencePath, configPath, summary };
}

/** Calendar fetch bounds as YYYY-MM-DD, offset in days from an ET date. */
function isoDayOffset(dateEt: string, days: number): string {
  const utc = Date.parse(`${dateEt}T12:00:00Z`) + days * 24 * 60 * 60 * 1000;
  return new Date(utc).toISOString().slice(0, 10);
}

/** Task 9's checkpoint windows, verbatim: 16:25-16:45 ET and 04:00-09:30 ET. */
export function checkpointWindow(checkpoint: CheckpointName): { startEt: string; endEt: string } {
  return checkpoint === "1630" ? CHECKPOINT_1630_WINDOW : PRE_MARKET_WINDOW;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface GateCCliOptions {
  checkpoint: CheckpointName;
  offlineFixtures?: boolean;
  evidenceRoot?: string;
  configPath?: string;
}

export function parseArgs(argv: string[]): GateCCliOptions {
  const cli: GateCCliOptions = { checkpoint: "1630" };
  let checkpointSeen = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--checkpoint") {
      const value = argv[i + 1];
      if (value !== "1630" && value !== "pre_market") {
        throw new Error(`--checkpoint must be 1630|pre_market (got: ${value ?? "(missing)"})`);
      }
      cli.checkpoint = value;
      checkpointSeen = true;
      i += 1;
    } else if (arg === "--offline-fixtures") {
      cli.offlineFixtures = true;
    } else if (arg === "--evidence-root") {
      cli.evidenceRoot = argv[i + 1];
      if (cli.evidenceRoot === undefined) throw new Error("--evidence-root requires a value");
      i += 1;
    } else if (arg === "--config-path") {
      cli.configPath = argv[i + 1];
      if (cli.configPath === undefined) throw new Error("--config-path requires a value");
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!checkpointSeen) {
    throw new Error("usage: pnpm gate:c --checkpoint 1630|pre_market [--offline-fixtures]");
  }
  return cli;
}

export async function main(argv: string[]): Promise<number> {
  const cli = parseArgs(argv);
  if (cli.offlineFixtures) globalThis.fetch = offlineGateCFetch(cli.checkpoint);
  try {
    // The checkout's `.env` is a symlink into secret storage; loading is
    // optional (a missing file is fine) and values are never printed.
    process.loadEnvFile();
  } catch {
    // env-file-if-exists semantics; live mode fails fast inside runGateC.
  }
  let result: GateCResult;
  try {
    result = await runGateC({
      checkpoint: cli.checkpoint,
      offlineFixtures: cli.offlineFixtures,
      evidenceRoot: cli.evidenceRoot,
      configPath: cli.configPath,
    });
  } catch (err) {
    if (err instanceof GateRunAborted) {
      console.log(`gate C FAIL — ${err.resolution}`);
      return 1;
    }
    throw err;
  }
  console.log(result.summary);
  if (result.evidencePath !== undefined) console.log(`evidence: ${result.evidencePath}`);
  if (result.configPath !== undefined) console.log(`reference semantics: ${result.configPath}`);
  return result.pass ? 0 : 1;
}

// CLI entry point; skipped when the module is imported (tests, tooling).
if (process.argv[1] !== undefined && process.argv[1].endsWith("gate-c-alpaca-semantics.ts")) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
