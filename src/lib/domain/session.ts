/**
 * Session state machine (Task 15, SPEC-BE §5.4): derives the receipt's
 * session from an Alpaca calendar row and clock. The calendar carries ET
 * wall-clock bounds ("HH:MM") for one date; all conversions go through the
 * America/New_York helpers below so early closes move the regular-close
 * boundary to the actual early close and DST is handled by the zone data.
 *
 * SPEC-BE §5.4 rules exactly:
 *   PRE_MARKET  session_open <= now < regular open
 *   REGULAR     regular open <= now < regular close
 *   AFTER_HOURS regular close <= now < session_close
 *   CLOSED      before session_open, at/after session_close, or any
 *               non-trading date (weekend, holiday row, no row)
 *
 * On a non-trading date (no calendar row, or a holiday row with null
 * bounds) the state is CLOSED and the session bounds fall back to the
 * clock's next regular open/close: nothing downstream gates on those
 * bounds in CLOSED, and the clock is the only available source. The
 * clock's `is_open` flag is deliberately unused — the calendar rules are
 * authoritative per §5.4.
 */

import type { Session } from "../contracts/session";
import type { AlpacaCalendarRow, AlpacaClock } from "../providers/alpaca";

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

/** ET wall date of an ISO UTC instant ("YYYY-MM-DD"). */
export function etDateOf(isoUtc: string): string {
  return etWall(Date.parse(isoUtc)).date;
}

/** ET date offset by whole days from a given ET date ("YYYY-MM-DD"), DST-safe via a noon anchor. */
export function etDayOffset(dateEt: string, days: number): string {
  const ms = Date.parse(`${dateEt}T12:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * UTC instant for an ET wall time on an ET date — the inverse of `etWall`
 * (two correction steps absorb a DST boundary inside the window).
 */
export function etWallToUtcMs(dateEt: string, timeEt: string): number {
  const time = timeEt.length === 5 ? `${timeEt}:00` : timeEt;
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

function parseInstant(iso: string, label: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`${label} is not a parsable instant: ${iso}`);
  return ms;
}

export function deriveSession(
  calendarRow: AlpacaCalendarRow | null,
  clock: AlpacaClock,
  nowUtc: string,
): Session {
  const nowMs = parseInstant(nowUtc, "nowUtc");

  // Non-trading date: no row (weekend) or a holiday row with null bounds.
  if (!calendarRow || calendarRow.open === null || calendarRow.close === null) {
    return {
      state: "CLOSED",
      session_open: clock.nextOpen,
      session_close: clock.nextClose,
      regular_open: clock.nextOpen,
      regular_close: clock.nextClose,
      next_open: clock.nextOpen,
    };
  }

  const nowDateEt = etWall(nowMs).date;
  if (calendarRow.date !== nowDateEt) {
    throw new Error(
      `calendar row for ${calendarRow.date} does not match the ET date of now (${nowDateEt})`,
    );
  }

  const iso = (ms: number): string => new Date(ms).toISOString();
  const sessionOpenMs = etWallToUtcMs(
    calendarRow.date,
    calendarRow.sessionOpen ?? calendarRow.open,
  );
  const sessionCloseMs = etWallToUtcMs(
    calendarRow.date,
    calendarRow.sessionClose ?? calendarRow.close,
  );
  const regularOpenMs = etWallToUtcMs(calendarRow.date, calendarRow.open);
  const regularCloseMs = etWallToUtcMs(calendarRow.date, calendarRow.close);

  let state: Session["state"];
  if (nowMs < sessionOpenMs) state = "CLOSED";
  else if (nowMs < regularOpenMs) state = "PRE_MARKET";
  else if (nowMs < regularCloseMs) state = "REGULAR";
  else if (nowMs < sessionCloseMs) state = "AFTER_HOURS";
  else state = "CLOSED";

  return {
    state,
    session_open: iso(sessionOpenMs),
    session_close: iso(sessionCloseMs),
    regular_open: iso(regularOpenMs),
    regular_close: iso(regularCloseMs),
    next_open: clock.nextOpen,
  };
}
