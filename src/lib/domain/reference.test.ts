import { describe, expect, it, vi } from "vitest";

import type { CheckpointResult, ReferenceSemantics } from "../config/reference-semantics";
import type { StageBlocked } from "../contracts/blocked";
import type { BlockedReason } from "../contracts/blocked";
import { ReferenceSnapshotSchema, type ReferenceSnapshot } from "../contracts/entities";
import type { Session } from "../contracts/session";
import {
  createAlpacaClient,
  type AlpacaCalendarRow,
  type AlpacaClock,
  type AlpacaClient,
  type AlpacaSnapshot,
} from "../providers/alpaca";
import { ProviderUnavailableError } from "../providers/http";
import {
  buildReferenceSnapshot,
  lastCloseLabel,
  semanticsFor,
  type ReferenceOutcome,
} from "./reference";
import { deriveSession } from "./session";

// ---------------------------------------------------------------------------
// Fixture clock: December 2026, America/New_York on EST (UTC-5).
// 04:00 ET = 09:00Z, 09:30 ET = 14:30Z, 16:00 ET = 21:00Z, 20:00 ET = 01:00Z.
// ---------------------------------------------------------------------------

const REGULAR_DAY: AlpacaCalendarRow = {
  date: "2026-12-04",
  open: "09:30",
  close: "16:00",
  sessionOpen: "04:00",
  sessionClose: "20:00",
};

const REGULAR_DAY_MONDAY: AlpacaCalendarRow = {
  date: "2026-12-07",
  open: "09:30",
  close: "16:00",
  sessionOpen: "04:00",
  sessionClose: "20:00",
};

const EARLY_CLOSE_DAY: AlpacaCalendarRow = {
  date: "2026-12-24",
  open: "09:30",
  close: "13:00",
  sessionOpen: "04:00",
  sessionClose: "17:00",
};

const HOLIDAY_ROW: AlpacaCalendarRow = {
  date: "2026-12-25",
  open: null,
  close: null,
  sessionOpen: null,
  sessionClose: null,
};

function clockAt(timestampUtc: string): AlpacaClock {
  return {
    timestamp: timestampUtc,
    isOpen: false,
    nextOpen: "2026-12-07T14:30:00.000Z",
    nextClose: "2026-12-07T21:00:00.000Z",
  };
}

// ---------------------------------------------------------------------------
// Alpaca snapshot fixtures (client-normalized shapes)
// ---------------------------------------------------------------------------

const BAR_DEC3 = {
  t: "2026-12-03T21:00:00.000Z",
  o: 179.5,
  h: 181.2,
  l: 179.1,
  c: 180.11,
  v: 1234,
};

const BAR_DEC4 = {
  t: "2026-12-04T21:00:00.000Z",
  o: 180.2,
  h: 182.6,
  l: 179.9,
  c: 181.9,
  v: 1567,
};

/** Daily bar whose last print is in the extended window (16:29:58 ET). */
const BAR_DEC4_EXTENDED = {
  t: "2026-12-04T21:29:58.402Z",
  o: 180.2,
  h: 182.6,
  l: 179.9,
  c: 182.05,
  v: 1567,
};

const BAR_DEC7 = {
  t: "2026-12-07T21:00:00.000Z",
  o: 181.0,
  h: 183.4,
  l: 180.8,
  c: 183.1,
  v: 1400,
};

const QUOTE_FRESH = {
  t: "2026-12-04T19:59:59.000Z",
  ax: "V",
  ap: 182.43,
  as: 260,
  bx: "V",
  bp: 182.41,
  bs: 120,
};

function snapshotFixture(overrides: Partial<AlpacaSnapshot> = {}): AlpacaSnapshot {
  return {
    symbol: "NVDA",
    latestTrade: null,
    latestQuote: QUOTE_FRESH,
    minuteBar: null,
    dailyBar: BAR_DEC4,
    prevDailyBar: BAR_DEC3,
    ...overrides,
  };
}

function fakeAlpaca(
  overrides: Partial<AlpacaClient> = {},
  snapshot: AlpacaSnapshot = snapshotFixture(),
  calendar: AlpacaCalendarRow[] = [REGULAR_DAY],
): AlpacaClient {
  return {
    getSnapshot: async () => snapshot,
    getLatestQuote: async () => QUOTE_FRESH,
    getCalendar: async () => calendar,
    getClock: async () => clockAt("2026-12-04T21:35:00.000Z"),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Reference-semantics config fixtures
// ---------------------------------------------------------------------------

function checkpoint(overrides: Partial<CheckpointResult> = {}): CheckpointResult {
  return {
    checkpoint: "1630",
    capturedAtUtc: "2026-12-04T21:30:00Z",
    sessionDateEt: "2026-12-04",
    sessionCloseEt: "16:00",
    snapshotAvailable: true,
    snapshotNotes: [],
    lastCloseSource: "dailyBar.c",
    lastCloseSemantics: "regular_session_close",
    lastCloseValue: 181.9,
    dailyBarClose: 181.9,
    prevDailyBarClose: 180.11,
    latestTrade: null,
    latestQuote: null,
    iexQuoteObservation: {
      windowStartUtc: "2026-12-04T21:00:00Z",
      windowEndUtc: "2026-12-04T21:30:00Z",
      quoteCount: 9,
      firstQuoteUtc: "2026-12-04T21:00:03Z",
      lastQuoteUtc: "2026-12-04T21:29:58Z",
      truncated: false,
    },
    ...overrides,
  };
}

function configWith(checkpoints: ReferenceSemantics["checkpoints"]): ReferenceSemantics {
  return {
    iexQuoteHours: { observedWindows: [], coverageEt: ["regular"], note: "fixture" },
    verifiedAt: "2026-12-04T21:30:00Z",
    checkpoints,
  };
}

/**
 * The 1630 checkpoint as the gate recorded it for the Dec 3 session (run
 * Dec 3 16:30 ET) — what a REGULAR-hours flow on Dec 4 sees, since the
 * Dec 4 16:30 checkpoint has not run yet.
 */
const CHECKPOINT_DEC3 = checkpoint({
  capturedAtUtc: "2026-12-03T21:30:00Z",
  sessionDateEt: "2026-12-03",
  lastCloseValue: 180.11,
  dailyBarClose: 180.11,
  prevDailyBarClose: 179.05,
});

function expectSnapshot(result: ReferenceOutcome): ReferenceSnapshot {
  if (!("snapshot" in result)) {
    throw new Error(`expected a snapshot, got blocked: ${JSON.stringify(result.blocked)}`);
  }
  return result.snapshot;
}

function expectBlocked(result: ReferenceOutcome, reason: BlockedReason): StageBlocked {
  if (!("blocked" in result)) throw new Error("expected a blocked outcome");
  expect(result.blocked.reason).toBe(reason);
  return result.blocked;
}

// ---------------------------------------------------------------------------
// deriveSession — SPEC-BE §5.4 rules exactly
// ---------------------------------------------------------------------------

describe("deriveSession", () => {
  it("classifies 16:30 ET on a regular 09:30-16:00 day as AFTER_HOURS", () => {
    const session = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T21:30:00.000Z"),
      "2026-12-04T21:30:00.000Z",
    );
    expect(session.state).toBe("AFTER_HOURS");
    expect(session.session_open).toBe("2026-12-04T09:00:00.000Z");
    expect(session.regular_open).toBe("2026-12-04T14:30:00.000Z");
    expect(session.regular_close).toBe("2026-12-04T21:00:00.000Z");
    expect(session.session_close).toBe("2026-12-05T01:00:00.000Z");
    expect(session.next_open).toBe("2026-12-07T14:30:00.000Z");
  });

  it("classifies the PRE_MARKET boundary: from session_open up to (not incl.) regular open", () => {
    const atOpen = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T09:00:00.000Z"),
      "2026-12-04T09:00:00.000Z",
    );
    expect(atOpen.state).toBe("PRE_MARKET");
    const justBefore = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T14:29:59.000Z"),
      "2026-12-04T14:29:59.000Z",
    );
    expect(justBefore.state).toBe("PRE_MARKET");
    const midPre = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T13:00:00.000Z"),
      "2026-12-04T13:00:00.000Z",
    );
    expect(midPre.state).toBe("PRE_MARKET");
  });

  it("classifies the REGULAR boundary: from regular open up to (not incl.) regular close", () => {
    const atOpen = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T14:30:00.000Z"),
      "2026-12-04T14:30:00.000Z",
    );
    expect(atOpen.state).toBe("REGULAR");
    const justBeforeClose = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T20:59:00.000Z"),
      "2026-12-04T20:59:00.000Z",
    );
    expect(justBeforeClose.state).toBe("REGULAR");
  });

  it("classifies CLOSED before session_open and at/after session_close", () => {
    const before = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T08:59:00.000Z"),
      "2026-12-04T08:59:00.000Z",
    );
    expect(before.state).toBe("CLOSED");
    const atClose = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-05T01:00:00.000Z"),
      "2026-12-05T01:00:00.000Z",
    );
    expect(atClose.state).toBe("CLOSED");
    const after = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-05T02:00:00.000Z"),
      "2026-12-05T02:00:00.000Z",
    );
    expect(after.state).toBe("CLOSED");
  });

  it("classifies the AFTER_HOURS boundary: from regular close up to (not incl.) session_close", () => {
    const atClose = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-04T21:00:00.000Z"),
      "2026-12-04T21:00:00.000Z",
    );
    expect(atClose.state).toBe("AFTER_HOURS");
    const justBeforeSessionClose = deriveSession(
      REGULAR_DAY,
      clockAt("2026-12-05T00:59:00.000Z"),
      "2026-12-05T00:59:00.000Z",
    );
    expect(justBeforeSessionClose.state).toBe("AFTER_HOURS");
  });

  it("classifies a weekend (no calendar row) as CLOSED with the clock's next session bounds", () => {
    const session = deriveSession(
      null,
      clockAt("2026-12-05T15:00:00.000Z"),
      "2026-12-05T15:00:00.000Z",
    );
    expect(session.state).toBe("CLOSED");
    expect(session.regular_open).toBe("2026-12-07T14:30:00.000Z");
    expect(session.regular_close).toBe("2026-12-07T21:00:00.000Z");
    expect(session.next_open).toBe("2026-12-07T14:30:00.000Z");
  });

  it("classifies a holiday calendar row (null open/close) as CLOSED", () => {
    const session = deriveSession(
      HOLIDAY_ROW,
      clockAt("2026-12-25T15:00:00.000Z"),
      "2026-12-25T15:00:00.000Z",
    );
    expect(session.state).toBe("CLOSED");
  });

  it("moves the REGULAR/AFTER_HOURS boundary to the actual early close, not 16:00", () => {
    const justBefore = deriveSession(
      EARLY_CLOSE_DAY,
      clockAt("2026-12-24T17:59:00.000Z"),
      "2026-12-24T17:59:00.000Z",
    );
    expect(justBefore.state).toBe("REGULAR");
    const atEarlyClose = deriveSession(
      EARLY_CLOSE_DAY,
      clockAt("2026-12-24T18:00:00.000Z"),
      "2026-12-24T18:00:00.000Z",
    );
    expect(atEarlyClose.state).toBe("AFTER_HOURS");
    const midAfternoon = deriveSession(
      EARLY_CLOSE_DAY,
      clockAt("2026-12-24T19:00:00.000Z"),
      "2026-12-24T19:00:00.000Z",
    );
    expect(midAfternoon.state).toBe("AFTER_HOURS");
    const atSessionClose = deriveSession(
      EARLY_CLOSE_DAY,
      clockAt("2026-12-24T22:00:00.000Z"),
      "2026-12-24T22:00:00.000Z",
    );
    expect(atSessionClose.state).toBe("CLOSED");
  });

  it("rejects a calendar row whose date does not match the ET date of now", () => {
    expect(() =>
      deriveSession(
        REGULAR_DAY_MONDAY,
        clockAt("2026-12-04T21:30:00.000Z"),
        "2026-12-04T21:30:00.000Z",
      ),
    ).toThrow(/does not match/);
  });
});

// ---------------------------------------------------------------------------
// semanticsFor — checkpoint selection per session state
// ---------------------------------------------------------------------------

describe("semanticsFor", () => {
  const session = (state: Session["state"]): Session => ({
    state,
    session_open: "2026-12-04T09:00:00.000Z",
    session_close: "2026-12-05T01:00:00.000Z",
    regular_open: "2026-12-04T14:30:00.000Z",
    regular_close: "2026-12-04T21:00:00.000Z",
  });

  it("prefers the pre_market checkpoint in PRE_MARKET and falls back to the 1630 one", () => {
    const preMarket = checkpoint({ checkpoint: "pre_market", sessionDateEt: "2026-12-07" });
    const both = configWith({ "1630": checkpoint(), pre_market: preMarket });
    expect(semanticsFor(session("PRE_MARKET"), both)).toBe(preMarket);
    expect(semanticsFor(session("PRE_MARKET"), configWith({ "1630": checkpoint() }))).toBeTypeOf(
      "object",
    );
    expect(semanticsFor(session("PRE_MARKET"), configWith({}))).toBeNull();
  });

  it("uses the 1630 checkpoint for AFTER_HOURS and CLOSED", () => {
    const config = configWith({
      "1630": checkpoint(),
      pre_market: checkpoint({ checkpoint: "pre_market" }),
    });
    expect(semanticsFor(session("AFTER_HOURS"), config)?.checkpoint).toBe("1630");
    expect(semanticsFor(session("CLOSED"), config)?.checkpoint).toBe("1630");
    expect(
      semanticsFor(session("AFTER_HOURS"), configWith({ pre_market: checkpoint() })),
    ).toBeNull();
  });

  it("returns null for REGULAR — the fresh-quote path where lastClose is context only", () => {
    expect(semanticsFor(session("REGULAR"), configWith({ "1630": checkpoint() }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildReferenceSnapshot
// ---------------------------------------------------------------------------

describe("buildReferenceSnapshot", () => {
  it("builds an AFTER_HOURS snapshot from the 1630 checkpoint's verified dailyBar selection", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca(),
      semantics: configWith({ "1630": checkpoint() }),
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    // The snapshot must satisfy the shared receipt contract verbatim
    // (Z-form timestamps included) or downstream receipt parsing fails.
    ReferenceSnapshotSchema.parse(snapshot);
    expect(snapshot.lastClose).toBe(181.9);
    expect(snapshot.lastCloseSource).toBe("dailyBar.c");
    expect(snapshot.lastCloseSemantics).toBe("regular_session_close");
    expect(snapshot.lastCloseBarDate).toBe("2026-12-04");
    expect(snapshot.feed).toBe("iex");
    expect(snapshot.session.state).toBe("AFTER_HOURS");
    expect(snapshot.session.regular_close).toBe("2026-12-04T21:00:00.000Z");
    expect(snapshot.mid).toBeCloseTo(182.42, 10);
    expect(snapshot.fetchedAt).toBe("2026-12-04T21:35:00.000Z");
    expect(snapshot.observedAt).toBe(QUOTE_FRESH.t);
    expect(snapshot.latestQuote).toEqual({
      bp: 182.41,
      ap: 182.43,
      bs: 120,
      as: 260,
      t: QUOTE_FRESH.t,
    });
  });

  it("renders lastClose never labelled regular when extended-inclusive, with IEX-only summary wording", async () => {
    const extended = snapshotFixture({ dailyBar: BAR_DEC4_EXTENDED });
    const config = configWith({
      "1630": checkpoint({
        lastCloseSemantics: "extended_hours_inclusive",
        lastCloseValue: 182.05,
      }),
    });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, extended),
      semantics: config,
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    expect(snapshot.lastClose).toBe(182.05);
    expect(snapshot.lastCloseSemantics).toBe("extended_hours_inclusive");
    expect(snapshot.lastCloseSemantics).not.toBe("regular_session_close");
    expect(snapshot.lastCloseBarDate).toBe("2026-12-04");
    const label = lastCloseLabel(snapshot);
    expect(label).toContain("IEX");
    expect(label).toMatch(/not a regular-session close/);
  });

  it("uses the AFTER_HOURS checkpoint's dailyBar/prevDailyBar fallback in PRE_MARKET", async () => {
    // Monday pre-market: the Friday daily bar (verified by the 1630
    // checkpoint) is still the current dailyBar — same source and semantics.
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, snapshotFixture(), [REGULAR_DAY, REGULAR_DAY_MONDAY]),
      semantics: configWith({ "1630": checkpoint() }),
      nowUtc: "2026-12-07T13:30:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    expect(snapshot.session.state).toBe("PRE_MARKET");
    expect(snapshot.lastCloseSource).toBe("dailyBar.c");
    expect(snapshot.lastClose).toBe(181.9);
    expect(snapshot.lastCloseBarDate).toBe("2026-12-04");
  });

  it("prefers the pre_market checkpoint over the 1630 one in PRE_MARKET", async () => {
    const preMarket = checkpoint({
      checkpoint: "pre_market",
      sessionDateEt: "2026-12-03",
      lastCloseSource: "prevDailyBar.c",
      lastCloseSemantics: "previous_regular_close",
      lastCloseValue: 180.11,
    });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, snapshotFixture(), [REGULAR_DAY, REGULAR_DAY_MONDAY]),
      semantics: configWith({ "1630": checkpoint(), pre_market: preMarket }),
      nowUtc: "2026-12-07T13:30:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    expect(snapshot.lastCloseSource).toBe("prevDailyBar.c");
    expect(snapshot.lastClose).toBe(180.11);
    expect(snapshot.lastCloseSemantics).toBe("previous_regular_close");
    expect(snapshot.lastCloseBarDate).toBe("2026-12-03");
  });

  it("falls back to prevDailyBar.c when the live dailyBar is a newer session than the verified one", async () => {
    // Monday after hours: today's dailyBar (Dec 7) is newer than the
    // verified Dec 4 semantics, so the verified bar is prevDailyBar.
    const monday = snapshotFixture({ dailyBar: BAR_DEC7, prevDailyBar: BAR_DEC4 });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, monday, [REGULAR_DAY, REGULAR_DAY_MONDAY]),
      semantics: configWith({ "1630": checkpoint() }),
      nowUtc: "2026-12-07T21:35:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    expect(snapshot.session.state).toBe("AFTER_HOURS");
    expect(snapshot.lastCloseSource).toBe("prevDailyBar.c");
    expect(snapshot.lastClose).toBe(181.9);
    expect(snapshot.lastCloseSemantics).toBe("regular_session_close");
    expect(snapshot.lastCloseBarDate).toBe("2026-12-04");
  });

  it("blocks STALE_REFERENCE when the semantics config is missing, offering no invented lastClose", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca(),
      semantics: null,
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    const blocked = expectBlocked(result, "STALE_REFERENCE");
    expect(blocked.detail.reference).toBeNull();
    expect(typeof blocked.detail.quoteAgeMs).toBe("number");
    expect(blocked.detail.lastGoodUpdate).toBe(QUOTE_FRESH.t);
  });

  it("blocks STALE_REFERENCE when the 1630 checkpoint is absent in AFTER_HOURS", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca(),
      semantics: configWith({ pre_market: checkpoint({ checkpoint: "pre_market" }) }),
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    const blocked = expectBlocked(result, "STALE_REFERENCE");
    expect(blocked.detail.reference).toBeNull();
  });

  it("blocks STALE_REFERENCE when the checkpoint recorded an unavailable snapshot", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca(),
      semantics: configWith({ "1630": checkpoint({ snapshotAvailable: false }) }),
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    expectBlocked(result, "STALE_REFERENCE");
  });

  it("blocks STALE_REFERENCE when no bar matches the verified session date", async () => {
    const staleBars = snapshotFixture({ dailyBar: BAR_DEC7, prevDailyBar: BAR_DEC7 });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, staleBars, [REGULAR_DAY, REGULAR_DAY_MONDAY]),
      semantics: configWith({ "1630": checkpoint() }),
      nowUtc: "2026-12-07T21:35:00.000Z",
    });
    const blocked = expectBlocked(result, "STALE_REFERENCE");
    expect(blocked.detail.reference).toBeNull();
  });

  it("builds a REGULAR snapshot from a fresh two-sided quote with prevDailyBar as context", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca(),
      semantics: configWith({ "1630": CHECKPOINT_DEC3 }),
      nowUtc: "2026-12-04T20:00:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    ReferenceSnapshotSchema.parse(snapshot);
    expect(snapshot.session.state).toBe("REGULAR");
    expect(snapshot.mid).toBeCloseTo(182.42, 10);
    expect(snapshot.lastClose).toBe(180.11);
    expect(snapshot.lastCloseSource).toBe("prevDailyBar.c");
    expect(snapshot.lastCloseBarDate).toBe("2026-12-03");
    // Context semantics carry the verified 1630 checkpoint's classification
    // for that exact bar date when available.
    expect(snapshot.lastCloseSemantics).toBe("regular_session_close");
  });

  it("labels REGULAR context lastClose unverified when no checkpoint describes its date", async () => {
    const config = configWith({ "1630": checkpoint({ sessionDateEt: "2026-11-20" }) });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca(),
      semantics: config,
      nowUtc: "2026-12-04T20:00:00.000Z",
    });
    const snapshot = expectSnapshot(result);
    expect(snapshot.lastCloseSemantics).toBe("unverified");
    expect(snapshot.lastCloseSource).toBe("prevDailyBar.c");
  });

  it("blocks STALE_REFERENCE on zero bid or ask in REGULAR while preserving lastClose in the detail", async () => {
    const zeroBid = snapshotFixture({ latestQuote: { ...QUOTE_FRESH, bp: 0 } });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, zeroBid),
      semantics: configWith({ "1630": CHECKPOINT_DEC3 }),
      nowUtc: "2026-12-04T20:00:00.000Z",
    });
    const blocked = expectBlocked(result, "STALE_REFERENCE");
    const reference = blocked.detail.reference as ReferenceSnapshot;
    expect(reference.lastClose).toBe(180.11);
    expect(reference.lastCloseSource).toBe("prevDailyBar.c");
    expect(reference.mid).toBe(0);
    expect(reference.latestQuote.bp).toBe(0);
    expect(blocked.detail.quoteAgeMs).toBe(1000);
    expect(blocked.detail.lastGoodUpdate).toBe(QUOTE_FRESH.t);
  });

  it("blocks STALE_REFERENCE on a 16s-old quote in REGULAR and passes at exactly 15s", async () => {
    const sixteen = snapshotFixture({
      latestQuote: { ...QUOTE_FRESH, t: "2026-12-04T19:59:44.000Z" },
    });
    const stale = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, sixteen),
      semantics: configWith({ "1630": CHECKPOINT_DEC3 }),
      nowUtc: "2026-12-04T20:00:00.000Z",
    });
    const blocked = expectBlocked(stale, "STALE_REFERENCE");
    expect(blocked.detail.quoteAgeMs).toBe(16000);

    const fifteen = snapshotFixture({
      latestQuote: { ...QUOTE_FRESH, t: "2026-12-04T19:59:45.000Z" },
    });
    const fresh = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, fifteen),
      semantics: configWith({ "1630": CHECKPOINT_DEC3 }),
      nowUtc: "2026-12-04T20:00:00.000Z",
    });
    expectSnapshot(fresh);
  });

  it("blocks STALE_REFERENCE in REGULAR when prevDailyBar is missing", async () => {
    const noPrev = snapshotFixture({ prevDailyBar: null });
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({}, noPrev),
      semantics: configWith({ "1630": CHECKPOINT_DEC3 }),
      nowUtc: "2026-12-04T20:00:00.000Z",
    });
    const blocked = expectBlocked(result, "STALE_REFERENCE");
    expect(blocked.detail.reference).toBeNull();
    expect(blocked.detail.quoteAgeMs).toBe(1000);
  });

  it("blocks SESSION_UNKNOWN with a calendarError detail when the calendar fetch fails", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({
        getCalendar: async () => {
          throw new ProviderUnavailableError(503, "upstream down");
        },
      }),
      semantics: configWith({ "1630": checkpoint() }),
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    const blocked = expectBlocked(result, "SESSION_UNKNOWN");
    expect(typeof blocked.detail.calendarError).toBe("string");
    expect((blocked.detail.calendarError as string).length).toBeGreaterThan(0);
  });

  it("blocks SESSION_UNKNOWN when the clock fetch fails", async () => {
    const result = await buildReferenceSnapshot({
      symbol: "NVDA",
      alpaca: fakeAlpaca({
        getClock: async () => {
          throw new ProviderUnavailableError(503, "upstream down");
        },
      }),
      semantics: configWith({ "1630": checkpoint() }),
      nowUtc: "2026-12-04T21:35:00.000Z",
    });
    expectBlocked(result, "SESSION_UNKNOWN");
  });

  it("propagates snapshot transport failures instead of inventing a reference", async () => {
    await expect(
      buildReferenceSnapshot({
        symbol: "NVDA",
        alpaca: fakeAlpaca({
          getSnapshot: async () => {
            throw new ProviderUnavailableError(503, "upstream down");
          },
        }),
        semantics: configWith({ "1630": checkpoint() }),
        nowUtc: "2026-12-04T21:35:00.000Z",
      }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});

// ---------------------------------------------------------------------------
// createAlpacaClient — request discipline and response normalization
// ---------------------------------------------------------------------------

const RAW_SNAPSHOT_BODY = {
  symbol: "NVDA",
  latestTrade: { t: "2026-12-04T16:29:50.123456789-05:00", x: "V", p: 182.4, s: 10 },
  latestQuote: {
    t: "2026-12-04T16:29:58.402022207-05:00",
    ax: "V",
    ap: 182.43,
    as: 260,
    bx: "V",
    bp: 182.41,
    bs: 120,
  },
  minuteBar: null,
  dailyBar: {
    t: "2026-12-04T16:29:58.402022207-05:00",
    o: 180.2,
    h: 182.6,
    l: 179.9,
    c: 182.05,
    v: 1567,
  },
  prevDailyBar: {
    t: "2026-12-03T16:00:00-05:00",
    o: 179.5,
    h: 181.2,
    l: 179.1,
    c: 180.11,
    v: 1234,
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function spyFetch(body: unknown, status = 200): ReturnType<typeof vi.fn> {
  return vi.fn(async () => jsonResponse(body, status));
}

describe("createAlpacaClient", () => {
  it("pins feed=iex on the snapshot request and sends the APCA credential headers", async () => {
    const fetchImpl = spyFetch(RAW_SNAPSHOT_BODY);
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const snapshot = await client.getSnapshot("NVDA");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://data.alpaca.markets/v2/stocks/NVDA/snapshot?feed=iex");
    expect(init.headers).toMatchObject({
      "APCA-API-KEY-ID": "PKTESTKEYID",
      "APCA-API-SECRET-KEY": "secret-value",
    });
    expect(snapshot.symbol).toBe("NVDA");
    expect(snapshot.dailyBar?.c).toBe(182.05);
  });

  it("normalizes Alpaca offset timestamps (nanosecond ET offsets) to UTC ISO", async () => {
    const fetchImpl = spyFetch(RAW_SNAPSHOT_BODY);
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const snapshot = await client.getSnapshot("NVDA");
    expect(snapshot.dailyBar?.t).toBe("2026-12-04T21:29:58.402Z");
    expect(snapshot.latestQuote?.t).toBe("2026-12-04T21:29:58.402Z");
    expect(snapshot.latestTrade?.t).toBe("2026-12-04T21:29:50.123Z");
    expect(snapshot.prevDailyBar?.t).toBe("2026-12-03T21:00:00.000Z");
  });

  it("rejects a snapshot whose symbol does not match the request", async () => {
    const fetchImpl = spyFetch({ ...RAW_SNAPSHOT_BODY, symbol: "TSLA" });
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.getSnapshot("NVDA")).rejects.toThrow(/symbol mismatch/);
  });

  it("parses the latest-quote envelope and pins feed=iex", async () => {
    const fetchImpl = spyFetch({ symbol: "NVDA", quote: RAW_SNAPSHOT_BODY.latestQuote });
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const quote = await client.getLatestQuote("NVDA");
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe("https://data.alpaca.markets/v2/stocks/NVDA/quotes/latest?feed=iex");
    expect(quote.bp).toBe(182.41);
    expect(quote.t).toBe("2026-12-04T21:29:58.402Z");
  });

  it("fetches the calendar from the paper trading host and normalizes HHMM times", async () => {
    const fetchImpl = spyFetch([
      {
        date: "2026-12-04",
        open: "09:30",
        close: "16:00",
        session_open: "0700",
        session_close: "1900",
      },
    ]);
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const calendar = await client.getCalendar("2026-11-27", "2026-12-11");
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe(
      "https://paper-api.alpaca.markets/v2/calendar?start=2026-11-27&end=2026-12-11",
    );
    expect(calendar).toEqual([
      {
        date: "2026-12-04",
        open: "09:30",
        close: "16:00",
        sessionOpen: "07:00",
        sessionClose: "19:00",
      },
    ]);
  });

  it("fetches the clock from the paper trading host and normalizes timestamps", async () => {
    const fetchImpl = spyFetch({
      timestamp: "2026-12-04T16:35:00-05:00",
      is_open: false,
      next_open: "2026-12-07T09:30:00-05:00",
      next_close: "2026-12-07T16:00:00-05:00",
    });
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const clock = await client.getClock();
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe("https://paper-api.alpaca.markets/v2/clock");
    expect(clock).toEqual({
      timestamp: "2026-12-04T21:35:00.000Z",
      isOpen: false,
      nextOpen: "2026-12-07T14:30:00.000Z",
      nextClose: "2026-12-07T21:00:00.000Z",
    });
  });

  it("refuses every call closed without credentials before any fetch", async () => {
    const fetchImpl = spyFetch(RAW_SNAPSHOT_BODY);
    const client = createAlpacaClient({
      keyId: null,
      secretKey: null,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.getSnapshot("NVDA")).rejects.toBeInstanceOf(ProviderUnavailableError);
    await expect(client.getClock()).rejects.toBeInstanceOf(ProviderUnavailableError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails immediately on a non-retryable status without retrying", async () => {
    const fetchImpl = spyFetch({ message: "unauthorized" }, 401);
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.getSnapshot("NVDA")).rejects.toMatchObject({ status: 401 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx within the bounded-backoff cap before surfacing the failure", async () => {
    const responses = [
      jsonResponse({ message: "boom" }, 500),
      jsonResponse(RAW_SNAPSHOT_BODY, 200),
    ];
    const fetchImpl = vi.fn(
      async () => responses.shift() ?? jsonResponse({ message: "boom" }, 500),
    );
    const client = createAlpacaClient({
      keyId: "PKTESTKEYID",
      secretKey: "secret-value",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      backoff: { attempts: 2, baseMs: 1 },
    });
    const snapshot = await client.getSnapshot("NVDA");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(snapshot.symbol).toBe("NVDA");
  });
});
