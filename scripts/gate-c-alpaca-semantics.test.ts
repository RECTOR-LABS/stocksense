import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import {
  BarSchema,
  ClockSchema,
  FROZEN_FIXTURE_NOW,
  GateRunAborted,
  JUDGE_SYMBOL,
  LIVE_CONFIG_TREE,
  LIVE_EVIDENCE_ROOT,
  QuoteSchema,
  SUMMARY_PASS,
  TradeSchema,
  checkSnapshotAvailability,
  checkpointWindow,
  isoFloorSecond,
  offlineGateCFetch,
  parseArgs,
  runGateC,
  selectLastClose,
  sessionBoundaryFor,
} from "./gate-c-alpaca-semantics";
import type { AlpacaQuote, AlpacaSnapshot, CalendarRow } from "./gate-c-alpaca-semantics";

const FIXTURE_DIR = join("fixtures", "providers", "alpaca");

interface SnapshotFixture extends AlpacaSnapshot {
  _capture: {
    checkpoint: string;
    capturedAtUtc: string;
    sessionDateEt: string;
    sessionCloseEt?: string;
    sessionOpenEt?: string;
  };
  expectedSemantics: { lastCloseSource: string; lastCloseSemantics: string };
  iexQuotes?: AlpacaQuote[];
}

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as T;
}

const FAST = { backoff: { baseMs: 1 } };

async function tempRoot(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** Chains a per-URL override in front of the offline fixture fetch. */
function withOverride(
  override: (url: string) => Response | undefined,
  fallback: typeof fetch,
): typeof fetch & { calls: string[] } {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const handled = override(url);
    return handled ?? fallback(url);
  }) as typeof fetch & { calls: string[] };
  impl.calls = calls;
  return impl;
}

describe("alpaca feed timestamp contract (live shapes observed 2026-12-05)", () => {
  it("parses the live clock shape: nanosecond precision and numeric ET offsets", () => {
    // Verbatim /v2/clock shape from the live paper-data endpoint.
    const liveClock = {
      timestamp: "2026-12-05T06:21:23.402022207-05:00",
      is_open: false,
      next_open: "2026-12-07T09:30:00-05:00",
      next_close: "2026-12-07T16:00:00-05:00",
    };
    expect(ClockSchema.parse(liveClock)).toEqual(liveClock);
  });

  it("parses feed trade/quote/bar timestamps in the same live shape", () => {
    const t = "2026-12-05T10:00:00.123456789-05:00";
    expect(TradeSchema.parse({ t, x: "XNAS", p: 180.5, s: 10 }).t).toBe(t);
    expect(QuoteSchema.parse({ t, ax: "XNAS", ap: 180.6, as: 10, bx: "XNAS", bp: 180.4, bs: 10 }).t).toBe(t);
    expect(BarSchema.parse({ t, o: 180, h: 181, l: 179, c: 180.5, v: 100 }).t).toBe(t);
  });
});

describe("committed fixtures — latest snapshot availability on Basic (feed=iex)", () => {
  it("1630 snapshot: fields present and dailyBar.c > 0", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    expect(snapshot.symbol).toBe(JUDGE_SYMBOL);
    expect(snapshot.dailyBar).not.toBeNull();
    expect(snapshot.dailyBar?.c).toBeGreaterThan(0);
    expect(snapshot.prevDailyBar?.c).toBeGreaterThan(0);
    expect(snapshot.latestTrade?.p).toBeGreaterThan(0);
    expect(snapshot.latestQuote?.bp).toBeGreaterThan(0);
    expect(snapshot.latestQuote?.ap).toBeGreaterThan(0);
    const availability = checkSnapshotAvailability(snapshot, "1630");
    expect(availability.ok).toBe(true);
    expect(availability.notes).toEqual([]);
  });

  it("pre-market snapshot: prevDailyBar.c > 0 with a null daily bar before the open", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-premarket.json");
    expect(snapshot.dailyBar).toBeNull();
    expect(snapshot.prevDailyBar?.c).toBeGreaterThan(0);
    const availability = checkSnapshotAvailability(snapshot, "pre_market");
    expect(availability.ok).toBe(true);
    expect(availability.notes.some((note) => note.includes("dailyBar"))).toBe(true);
  });

  it("records latestQuote bid/ask zero-ness as a note without failing the snapshot", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    const degraded = { ...snapshot, latestQuote: { ...snapshot.latestQuote!, bp: 0, ap: 0 } };
    const availability = checkSnapshotAvailability(degraded, "1630");
    expect(availability.ok).toBe(true);
    expect(availability.notes.join(" ")).toMatch(/bid\/ask zero-ness/);
  });
});

describe("selectLastClose", () => {
  it("classifies the 16:30 ET fixture per its embedded expected semantics and never as a regular close", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    const selection = selectLastClose(snapshot, "1630", { closeBoundaryEt: "16:00" });
    expect(selection.lastCloseSource).toBe(snapshot.expectedSemantics.lastCloseSource);
    expect(selection.lastCloseSemantics).toBe(snapshot.expectedSemantics.lastCloseSemantics);
    expect(selection.lastCloseSemantics).not.toBe("regular_session_close");
  });

  it("keeps a trade exactly at the close boundary inside the regular close", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    const atBoundary = {
      ...snapshot,
      latestTrade: { ...snapshot.latestTrade!, t: "2026-12-04T21:00:00.000Z" },
    };
    expect(selectLastClose(atBoundary, "1630", { closeBoundaryEt: "16:00" })).toEqual({
      lastCloseSource: "dailyBar.c",
      lastCloseSemantics: "regular_session_close",
    });
  });

  it("labels a post-close trade extended_hours_inclusive", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    const justAfter = {
      ...snapshot,
      latestTrade: { ...snapshot.latestTrade!, t: "2026-12-04T21:00:01.000Z" },
    };
    expect(selectLastClose(justAfter, "1630", { closeBoundaryEt: "16:00" })).toEqual({
      lastCloseSource: "dailyBar.c",
      lastCloseSemantics: "extended_hours_inclusive",
    });
  });

  it("falls back to the previous regular close when the daily bar is absent at 16:30", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    const noDailyBar = { ...snapshot, dailyBar: null };
    expect(selectLastClose(noDailyBar, "1630", { closeBoundaryEt: "16:00" })).toEqual({
      lastCloseSource: "prevDailyBar.c",
      lastCloseSemantics: "previous_regular_close",
    });
  });

  it("throws without closeBoundaryEt and on an absent latestTrade (fail-closed 1630 form)", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    expect(() => selectLastClose(snapshot, "1630")).toThrow(/needs closeBoundaryEt/);
    const noTrade = { ...snapshot, latestTrade: null };
    expect(() => selectLastClose(noTrade, "1630", { closeBoundaryEt: "16:00" })).toThrow(
      /needs latestTrade/,
    );
  });

  it("determines previous_regular_close when the last regular-hours trade equals prevDailyBar.c", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-premarket.json");
    const trades = {
      regular: { t: "2026-12-04T20:59:59Z", x: "V", p: 186.2, s: 180, z: "C" },
      extended: { t: "2026-12-05T00:45:12Z", x: "V", p: 186.33, s: 40, z: "C" },
    };
    expect(selectLastClose(snapshot, "pre_market", { prevSessionTrades: trades })).toEqual({
      lastCloseSource: "prevDailyBar.c",
      lastCloseSemantics: "previous_regular_close",
    });
  });

  it("aborts ambiguous when prevDailyBar.c equals the last extended-hours trade instead", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-premarket.json");
    const trades = {
      regular: { t: "2026-12-04T20:59:59Z", x: "V", p: 186.4, s: 180, z: "C" },
      extended: { t: "2026-12-05T00:45:12Z", x: "V", p: 186.2, s: 40, z: "C" },
    };
    expect(() => selectLastClose(snapshot, "pre_market", { prevSessionTrades: trades })).toThrow(
      /ambiguous semantics/,
    );
    expect(() => selectLastClose(snapshot, "pre_market", { prevSessionTrades: trades })).toThrow(
      /extended-hours trade \(186\.2\)/,
    );
  });

  it("aborts ambiguous when neither previous-session trade equals prevDailyBar.c", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-premarket.json");
    const trades = {
      regular: { t: "2026-12-04T20:59:59Z", x: "V", p: 186.4, s: 180, z: "C" },
      extended: { t: "2026-12-05T00:45:12Z", x: "V", p: 186.33, s: 40, z: "C" },
    };
    expect(() => selectLastClose(snapshot, "pre_market", { prevSessionTrades: trades })).toThrow(
      /ambiguous semantics/,
    );
  });

  it("refuses to assign pre-market semantics without the previous session's trades", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-premarket.json");
    expect(() => selectLastClose(snapshot, "pre_market")).toThrow(
      /determined, not assigned/,
    );
  });
});

describe("calendar session boundaries", () => {
  it("yields the early close, not 16:00, as the boundary on the early-close date", () => {
    const calendar = readFixture<CalendarRow[]>("calendar.json");
    const early = sessionBoundaryFor("2026-11-27", calendar);
    expect(early).not.toBeNull();
    expect(early?.close).toBe("13:00");
    expect(early?.close).not.toBe("16:00");
    expect(sessionBoundaryFor("2026-12-04", calendar)?.close).toBe("16:00");
    expect(sessionBoundaryFor("2026-12-06", calendar)).toBeNull();
  });

  it("classifies an early-close-day 16:30 snapshot against 13:00, not the 16:00 default", () => {
    const snapshot = readFixture<SnapshotFixture>("snapshot-1630.json");
    // A 13:29 ET trade on the 2026-11-27 early-close day is after that
    // session's close (post-close extended trade) but before 16:00.
    const earlyCloseDay = {
      ...snapshot,
      latestTrade: { ...snapshot.latestTrade!, t: "2026-11-27T18:29:00.000Z" },
    };
    expect(selectLastClose(earlyCloseDay, "1630", { closeBoundaryEt: "13:00" })).toEqual({
      lastCloseSource: "dailyBar.c",
      lastCloseSemantics: "extended_hours_inclusive",
    });
    // The boundary-free form is fail-closed now: defaulting to 16:00 would
    // label a 13:29 trade on a 13:00 early-close day a regular close.
    expect(() => selectLastClose(earlyCloseDay, "1630")).toThrow(/needs closeBoundaryEt/);
  });
});

describe("checkpoint windows (Task 9)", () => {
  it("1630 runs inside 16:25-16:45 ET and pre_market inside 04:00-09:30 ET", () => {
    expect(checkpointWindow("1630")).toEqual({ startEt: "16:25:00", endEt: "16:45:00" });
    expect(checkpointWindow("pre_market")).toEqual({ startEt: "04:00:00", endEt: "09:30:00" });
  });

  it("aborts outside the checkpoint window before the snapshot fetch", async () => {
    const root = await tempRoot("gate-c-window-");
    // Friday 2026-12-04 15:00 ET — a trading day, but outside 16:25-16:45 ET.
    const nowMs = Date.parse("2026-12-04T20:00:00Z");
    const fetchImpl = withOverride(() => undefined, offlineGateCFetch("1630"));
    try {
      const result = await runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        nowMs,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("outside checkpoint window");
      expect(fetchImpl.calls.some((url) => url.includes("/snapshot"))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts on a non-trading day", async () => {
    const root = await tempRoot("gate-c-weekend-");
    // Saturday 2026-12-05 07:30 ET — inside the pre_market window's time of
    // day, but not a trading day; the lane holds for the next weekday window.
    const nowMs = Date.parse("2026-12-05T12:30:00Z");
    const fetchImpl = withOverride(() => undefined, offlineGateCFetch("pre_market"));
    try {
      const result = await runGateC({
        checkpoint: "pre_market",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        nowMs,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("outside checkpoint window");
      expect(result.resolution).toContain("not a trading day");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("credentials (live mode)", () => {
  it("exits 1 with a config-error note before any fetch when credentials are missing", async () => {
    const root = await tempRoot("gate-c-creds-");
    const fetchImpl = vi.fn() as unknown as Mock & typeof fetch;
    try {
      const result = await runGateC({
        checkpoint: "1630",
        evidenceRoot: root,
        env: {},
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("ALPACA_API_KEY_ID");
      expect(result.resolution).toContain("ALPACA_API_SECRET_KEY");
      expect(fetchImpl).not.toHaveBeenCalled();
      const files = await readdir(join(root, "day-1"));
      expect(files).toHaveLength(1);
      const evidence = JSON.parse(await readFile(join(root, "day-1", files[0]!), "utf8")) as {
        pass: boolean;
        resolution?: string;
      };
      expect(evidence.pass).toBe(false);
      expect(evidence.resolution).toContain("ALPACA_API_KEY_ID");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("offline runs, evidence, and the reference-semantics merge", () => {
  it("1630 run passes, writes evidence, and merges a config holding only the 1630 checkpoint", async () => {
    const root = await tempRoot("gate-c-1630-");
    try {
      const result = await runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: root,
        ...FAST,
      });
      expect(result.pass).toBe(true);
      expect(result.summary).toBe(SUMMARY_PASS);
      expect(result.evidencePath).toBeDefined();
      expect(existsSync(result.evidencePath!)).toBe(true);
      const files = await readdir(join(root, "day-1"));
      expect(files[0]).toMatch(/^gate-c-1630-.*\.json$/);

      expect(result.configPath).toBeDefined();
      const config = JSON.parse(await readFile(result.configPath!, "utf8")) as {
        lastCloseSource: string;
        lastCloseSemantics: string;
        verifiedAt: string;
        iexQuoteHours: {
          observedWindows: Array<{ checkpoint: string; quoteCount: number }>;
          coverageEt: string[];
        };
        checkpoints: {
          "1630"?: {
            lastCloseValue: number;
            lastCloseSemantics: string;
            iexQuoteObservation: { quoteCount: number };
          };
          pre_market?: unknown;
        };
      };
      expect(config.checkpoints["1630"]).toBeDefined();
      expect(config.checkpoints.pre_market).toBeUndefined();
      expect(config.checkpoints["1630"]?.lastCloseSemantics).toBe("extended_hours_inclusive");
      expect(config.checkpoints["1630"]?.lastCloseValue).toBe(186.42);
      expect(config.checkpoints["1630"]?.iexQuoteObservation.quoteCount).toBeGreaterThan(0);
      expect(config.iexQuoteHours.observedWindows).toHaveLength(1);
      expect(config.iexQuoteHours.coverageEt).toEqual(["regular", "post_close"]);
      expect(config.verifiedAt).toBe(new Date(FROZEN_FIXTURE_NOW["1630"]).toISOString());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("merges the pre-market run into both checkpoints and mirrors the latest run at top level", async () => {
    const root = await tempRoot("gate-c-merge-");
    try {
      await runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: root,
        ...FAST,
      });
      const result = await runGateC({
        checkpoint: "pre_market",
        offlineFixtures: true,
        evidenceRoot: root,
        ...FAST,
      });
      expect(result.pass).toBe(true);
      const config = JSON.parse(await readFile(result.configPath!, "utf8")) as {
        lastCloseSource: string;
        lastCloseSemantics: string;
        iexQuoteHours: {
          observedWindows: Array<{ checkpoint: string }>;
          coverageEt: string[];
        };
        checkpoints: {
          "1630"?: { lastCloseSemantics: string };
          pre_market?: { lastCloseValue: number };
        };
      };
      expect(config.checkpoints["1630"]?.lastCloseSemantics).toBe("extended_hours_inclusive");
      expect(config.checkpoints.pre_market).toBeDefined();
      // The pre-market reference is Friday's finalized regular close from
      // prevDailyBar.c (186.20), never the pre-market trade price (186.55).
      expect(config.checkpoints.pre_market?.lastCloseValue).toBe(186.2);
      expect(config.checkpoints.pre_market?.lastCloseValue).not.toBe(186.55);
      // Top level mirrors the most recent run; Task 15's semanticsFor selects
      // per session state from `checkpoints`.
      expect(config.lastCloseSemantics).toBe("previous_regular_close");
      expect(config.lastCloseSource).toBe("prevDailyBar.c");
      expect(config.iexQuoteHours.observedWindows).toHaveLength(2);
      expect(config.iexQuoteHours.coverageEt).toEqual(["pre_market", "regular", "post_close"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts rather than silently overwriting an unparsable config file", async () => {
    const root = await tempRoot("gate-c-corrupt-");
    const configPath = join(root, "reference-semantics.json");
    await writeFile(configPath, "{ not json at all", "utf8");
    try {
      const result = await runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: root,
        configPath,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("unparsable");
      expect(await readFile(configPath, "utf8")).toBe("{ not json at all");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts when a live pre-open dailyBar makes prevDailyBar two sessions old", async () => {
    const root = await tempRoot("gate-c-stale-");
    // The advisory case: Alpaca's docs never pin prevDailyBar relative to the
    // current session. If the feed keeps Friday's dailyBar live pre-open on
    // Monday, prevDailyBar is Thursday — recording it as the previous regular
    // close would silently go one session stale, so the gate must stop.
    const fixture = readFixture<SnapshotFixture>("snapshot-premarket.json");
    const staleReference = {
      ...fixture,
      dailyBar: {
        t: "2026-12-04T05:00:00Z",
        o: 185.02,
        h: 187.1,
        l: 184.66,
        c: 186.2,
        v: 41105000,
        n: 509880,
        vw: 185.99,
      },
      prevDailyBar: {
        t: "2026-12-03T05:00:00Z",
        o: 183.98,
        h: 185.51,
        l: 183.44,
        c: 185.08,
        v: 39876220,
        n: 480119,
        vw: 184.72,
      },
    };
    const staleBody = JSON.stringify(staleReference);
    const fetchImpl = withOverride((url) => {
      if (url.includes("/snapshot")) {
        return {
          ok: true,
          status: 200,
          text: async () => staleBody,
          json: async () => JSON.parse(staleBody),
        } as unknown as Response;
      }
      return undefined;
    }, offlineGateCFetch("pre_market"));
    try {
      const result = await runGateC({
        checkpoint: "pre_market",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("ambiguous reference session");
      expect(result.resolution).toContain("2026-12-03");
      expect(result.resolution).toContain("2026-12-04");
      // The committed-config shape is never written from a stale run.
      expect(existsSync(result.configPath!)).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses offline evidence inside the live evidence tree", async () => {
    await expect(
      runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: join(LIVE_EVIDENCE_ROOT, "offline"),
      }),
    ).rejects.toThrow(GateRunAborted);
    await expect(
      runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: join(LIVE_EVIDENCE_ROOT, "offline"),
      }),
    ).rejects.toThrow(/must not write into the live evidence tree/);
  });

  it("refuses an offline config path inside the live config tree", async () => {
    await expect(
      runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        configPath: join(LIVE_CONFIG_TREE, "reference-semantics.json"),
      }),
    ).rejects.toThrow(/must not write into the live config tree/);
  });
});

describe("offline fetch and quote-window behavior", () => {
  it("serves snapshot, calendar, clock, and the windowed quotes response", async () => {
    const fetchImpl = offlineGateCFetch("1630");
    const snapshotReply = await fetchImpl(
      `https://data.alpaca.markets/v2/stocks/${JUDGE_SYMBOL}/snapshot?feed=iex`,
    );
    expect(snapshotReply.status).toBe(200);
    const snapshot = (await snapshotReply.json()) as { symbol: string };
    expect(snapshot.symbol).toBe(JUDGE_SYMBOL);

    const quotesReply = await fetchImpl(
      `https://data.alpaca.markets/v2/stocks/${JUDGE_SYMBOL}/quotes?start=2026-12-04T20:45:00Z&end=2026-12-04T21:15:00Z&feed=iex&limit=10000`,
    );
    expect(quotesReply.status).toBe(200);
    const quotes = (await quotesReply.json()) as { quotes: AlpacaQuote[]; next_page_token: null };
    expect(quotes.next_page_token).toBeNull();
    expect(quotes.quotes.map((quote) => quote.t)).toEqual([
      "2026-12-04T20:45:10.22Z",
      "2026-12-04T20:52:31.98Z",
      "2026-12-04T20:59:59.5Z",
      "2026-12-04T21:00:00.15Z",
      "2026-12-04T21:05:22.31Z",
    ]);

    const calendarReply = await fetchImpl(
      "https://api.alpaca.markets/v2/calendar?start=2026-11-13&end=2026-12-18",
    );
    expect(calendarReply.status).toBe(200);
    const calendar = (await calendarReply.json()) as CalendarRow[];
    expect(calendar.some((row) => row.date === "2026-11-27" && row.close === "13:00")).toBe(true);

    const clockReply = await fetchImpl("https://api.alpaca.markets/v2/clock");
    expect(clockReply.status).toBe(200);
    const clock = (await clockReply.json()) as { is_open: boolean };
    expect(clock.is_open).toBe(false);
  });

  it("aborts when quote pagination truncates instead of passing on the earliest pages", async () => {
    const root = await tempRoot("gate-c-pages-");
    const pagePayload = JSON.stringify({
      quotes: [
        {
          t: "2026-12-04T20:30:00.000Z",
          ax: "V",
          ap: 186.21,
          as: 7,
          bx: "V",
          bp: 186.19,
          bs: 4,
          z: "C",
        },
      ],
      next_page_token: "more",
    });
    const stubResponse = (body: string): Response =>
      ({ ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) }) as unknown as Response;
    const fallback = offlineGateCFetch("1630");
    let quotePages = 0;
    const fetchImpl = withOverride((url) => {
      if (url.includes("/quotes")) {
        quotePages += 1;
        return stubResponse(pagePayload);
      }
      return undefined;
    }, fallback);
    try {
      const result = await runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(quotePages).toBeLessThanOrEqual(4);
      expect(result.resolution).toContain("ambiguous quote window");
      expect(result.resolution).toContain("truncated");
      expect(result.resolution).toContain("cannot be established");
      const evidence = JSON.parse(await readFile(result.evidencePath!, "utf8")) as {
        pass: boolean;
        resolution?: string;
      };
      expect(evidence.pass).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts ambiguous semantics when the previous session's tape disagrees with prevDailyBar.c", async () => {
    const root = await tempRoot("gate-c-ambiguous-");
    const fallback = offlineGateCFetch("pre_market");
    const fetchImpl = withOverride((url) => {
      if (url.includes("/trades")) {
        const parsed = new URL(url);
        const start = Date.parse(parsed.searchParams.get("start") ?? "");
        const end = Date.parse(parsed.searchParams.get("end") ?? "");
        const all = [
          { t: "2026-12-04T20:59:59Z", x: "V", p: 186.4, s: 180, z: "C" },
          { t: "2026-12-05T00:45:12Z", x: "V", p: 186.33, s: 40, z: "C" },
        ].filter((trade) => {
          const t = Date.parse(trade.t);
          return (!Number.isNaN(start) && t >= start) && (!Number.isNaN(end) && t <= end);
        });
        const body = JSON.stringify({ trades: all, next_page_token: null });
        return {
          ok: true,
          status: 200,
          text: async () => body,
          json: async () => JSON.parse(body),
        } as unknown as Response;
      }
      return undefined;
    }, fallback);
    try {
      const result = await runGateC({
        checkpoint: "pre_market",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("ambiguous semantics");
      expect(result.resolution).toContain("186.4");
      // The committed-config shape is never written from an ambiguous run.
      expect(existsSync(result.configPath!)).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("follows the trades next_page_token chain to the window's last trade", async () => {
    const root = await tempRoot("gate-c-trades-pages-");
    const fixture = readFixture<SnapshotFixture>("snapshot-premarket.json");
    const prevClose = fixture.prevDailyBar!.c;
    // Pages of two trades ascending; the regular window's LAST trade (the
    // one equal to prevDailyBar.c) only appears on page two of its chain.
    const allTrades = [
      { t: "2026-12-04T14:31:02Z", x: "V", p: 185.9, s: 100, z: "C" },
      { t: "2026-12-04T17:45:10Z", x: "V", p: 186.05, s: 250, z: "C" },
      { t: "2026-12-04T20:59:59Z", x: "V", p: prevClose, s: 180, z: "C" },
      { t: "2026-12-04T21:00:00.400Z", x: "V", p: 186.21, s: 90, z: "C" },
      { t: "2026-12-04T21:30:00Z", x: "V", p: 186.31, s: 90, z: "C" },
      { t: "2026-12-05T00:45:12Z", x: "V", p: 186.33, s: 40, z: "C" },
    ];
    const fallback = offlineGateCFetch("pre_market");
    const fetchImpl = withOverride((url) => {
      if (url.includes("/trades")) {
        const parsed = new URL(url);
        const start = Date.parse(parsed.searchParams.get("start") ?? "");
        const end = Date.parse(parsed.searchParams.get("end") ?? "");
        const windowed = allTrades.filter((trade) => {
          const t = Date.parse(trade.t);
          return (!Number.isNaN(start) && t >= start) && (!Number.isNaN(end) && t <= end);
        });
        const offset = Number(parsed.searchParams.get("page_token") ?? "0");
        const slice = windowed.slice(offset, offset + 2);
        const next = offset + 2 < windowed.length ? String(offset + 2) : null;
        const body = JSON.stringify({ trades: slice, next_page_token: next });
        return {
          ok: true,
          status: 200,
          text: async () => body,
          json: async () => JSON.parse(body),
        } as unknown as Response;
      }
      return undefined;
    }, fallback);
    try {
      const result = await runGateC({
        checkpoint: "pre_market",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(true);
      const config = JSON.parse(await readFile(result.configPath!, "utf8")) as {
        checkpoints: { pre_market?: { lastCloseSemantics: string; lastCloseValue: number } };
      };
      expect(config.checkpoints.pre_market?.lastCloseSemantics).toBe("previous_regular_close");
      expect(config.checkpoints.pre_market?.lastCloseValue).toBe(prevClose);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts ambiguous when a previous-session trade window truncates at the page cap", async () => {
    const root = await tempRoot("gate-c-trades-trunc-");
    const fallback = offlineGateCFetch("pre_market");
    const fetchImpl = withOverride((url) => {
      if (url.includes("/trades")) {
        const body = JSON.stringify({
          trades: [{ t: "2026-12-04T14:31:02Z", x: "V", p: 185.9, s: 100, z: "C" }],
          next_page_token: "more",
        });
        return {
          ok: true,
          status: 200,
          text: async () => body,
          json: async () => JSON.parse(body),
        } as unknown as Response;
      }
      return undefined;
    }, fallback);
    try {
      const result = await runGateC({
        checkpoint: "pre_market",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("ambiguous semantics");
      expect(result.resolution).toContain("truncated");
      expect(result.resolution).toContain("trade window");
      expect(existsSync(result.configPath!)).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("transport failures", () => {
  it("surfaces a snapshot fetch failure with the HTTP status", async () => {
    const root = await tempRoot("gate-c-404-");
    const notFound = (body: string): Response =>
      ({ ok: false, status: 404, text: async () => body, json: async () => JSON.parse(body) }) as unknown as Response;
    const fetchImpl = withOverride((url) => {
      if (url.includes("/snapshot")) {
        return notFound(JSON.stringify({ message: "symbol not found" }));
      }
      return undefined;
    }, offlineGateCFetch("1630"));
    try {
      const result = await runGateC({
        checkpoint: "1630",
        offlineFixtures: true,
        evidenceRoot: root,
        fetchImpl,
        ...FAST,
      });
      expect(result.pass).toBe(false);
      expect(result.resolution).toContain("snapshot fetch failed");
      expect(result.resolution).toContain("404");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("builds RFC-3339 window bounds without fractions of a second", () => {
    expect(isoFloorSecond(Date.parse("2026-12-04T21:30:00.123Z"))).toBe("2026-12-04T21:30:00Z");
  });
});

describe("CLI arguments", () => {
  it("parses the checkpoint and optional roots", () => {
    expect(parseArgs(["--checkpoint", "1630"])).toEqual({ checkpoint: "1630" });
    expect(
      parseArgs(["--checkpoint", "pre_market", "--offline-fixtures", "--evidence-root", "/tmp/e", "--config-path", "/tmp/c.json"]),
    ).toEqual({
      checkpoint: "pre_market",
      offlineFixtures: true,
      evidenceRoot: "/tmp/e",
      configPath: "/tmp/c.json",
    });
  });

  it("rejects a missing or unknown checkpoint", () => {
    expect(() => parseArgs([])).toThrow(/--checkpoint/);
    expect(() => parseArgs(["--checkpoint", "noon"])).toThrow(/1630\|pre_market/);
  });
});
