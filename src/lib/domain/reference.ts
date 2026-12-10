/**
 * Reference feed domain (Task 15, SPEC-BE §5.1/§5.4/§5.5, §7): builds the
 * underlying `ReferenceSnapshot` from the Alpaca client and the Day-1
 * reference-semantics config, fail-closed.
 *
 * Session-dependent reference rules (SPEC-BE §5.5):
 *  - REGULAR: the mid comes from a fresh two-sided IEX quote (≤ 15s old);
 *    `prevDailyBar.c` is context only. A missing context bar blocks rather
 *    than coercing a value (never coerce missing to zero).
 *  - PRE_MARKET / AFTER_HOURS / CLOSED: the last close IS the reference —
 *    it must come from the checkpoint the Day-1 gate verified, selecting
 *    the daily bar whose ET date matches the verified session date
 *    (`dailyBar.c` per the checkpoint's source, else `prevDailyBar.c` when
 *    that is the bar the semantics described). A newer unverified bar never
 *    silently replaces a verified one.
 *  - Missing/incomplete semantics config: `STALE_REFERENCE` with
 *    `detail.reference: null` — nothing is invented, so nothing is offered.
 *
 * `lastCloseSemantics` carries the config's classification id; `lastCloseLabel`
 * renders the display text that always carries the IEX-only wording — an
 * extended-inclusive value is never labelled a regular-session close
 * (SPEC-BE §3.2).
 */

import type {
  CheckpointResult,
  LastCloseSource,
  ReferenceSemantics,
} from "../config/reference-semantics";
import type { StageBlocked } from "../contracts/blocked";
import type { LatestQuote, ReferenceSnapshot } from "../contracts/entities";
import type { Session } from "../contracts/session";
import type {
  AlpacaBar,
  AlpacaCalendarRow,
  AlpacaClock,
  AlpacaClient,
  AlpacaSnapshot,
} from "../providers/alpaca";
import { deriveSession, etDateOf, etDayOffset, etWall } from "./session";

export type ReferenceOutcome = { snapshot: ReferenceSnapshot } | { blocked: StageBlocked };

/** REGULAR requires the IEX quote to be at most this old (SPEC-BE §5.5). */
export const REGULAR_QUOTE_MAX_AGE_MS = 15_000;

/** Calendar fetch window around the current ET date (trading days plus weekends/holidays). */
const CALENDAR_DAYS_BACK = 7;
const CALENDAR_DAYS_FORWARD = 7;

/**
 * Checkpoint selection per session (plan interface): PRE_MARKET prefers the
 * pre_market checkpoint and falls back to the 1630 one; AFTER_HOURS and
 * CLOSED use the 1630 checkpoint; REGULAR returns null — the fresh-quote
 * path where lastClose is context only.
 */
export function semanticsFor(
  session: Session,
  config: ReferenceSemantics,
): CheckpointResult | null {
  switch (session.state) {
    case "PRE_MARKET":
      return config.checkpoints.pre_market ?? config.checkpoints["1630"] ?? null;
    case "AFTER_HOURS":
    case "CLOSED":
      return config.checkpoints["1630"] ?? null;
    case "REGULAR":
      return null;
  }
}

const LAST_CLOSE_LABELS: Record<string, string> = {
  regular_session_close: "IEX regular-session close — not the consolidated market close",
  extended_hours_inclusive:
    "IEX close including extended hours — not a regular-session close and not the consolidated market close",
  previous_regular_close: "IEX previous-session close — not the consolidated market close",
};

/**
 * Summary label text for a snapshot's last close. Known Day-1 semantics ids
 * render their curated IEX-only wording; anything else (e.g. the REGULAR
 * context fallback) renders as explicitly unverified — never as a verified
 * regular close.
 */
export function lastCloseLabel(
  snapshot: Pick<ReferenceSnapshot, "lastCloseSource" | "lastCloseSemantics">,
): string {
  const known = LAST_CLOSE_LABELS[snapshot.lastCloseSemantics];
  if (known) return known;
  return `${snapshot.lastCloseSemantics} (${snapshot.lastCloseSource}, IEX-only — semantics not Day-1 verified; not the consolidated market close)`;
}

interface LastCloseSelection {
  bar: AlpacaBar;
  source: LastCloseSource;
  semantics: string;
  barDate: string;
}

/**
 * Picks the last-close bar. With a checkpoint: the candidate whose ET date
 * matches the verified session date wins, in the checkpoint's source order
 * (this is the §5.5 "dailyBar.c if bar date/semantics fit the completed
 * trading date, else prevDailyBar.c" rule — a newer unverified bar never
 * replaces the verified one). Without one (REGULAR context only): the
 * previous daily bar, labelled unverified.
 */
function selectLastClose(
  snap: AlpacaSnapshot,
  checkpoint: CheckpointResult | null,
): LastCloseSelection | null {
  if (checkpoint) {
    const candidates: Array<[AlpacaBar | null, LastCloseSource]> =
      checkpoint.lastCloseSource === "dailyBar.c"
        ? [
            [snap.dailyBar, "dailyBar.c"],
            [snap.prevDailyBar, "prevDailyBar.c"],
          ]
        : [
            [snap.prevDailyBar, "prevDailyBar.c"],
            [snap.dailyBar, "dailyBar.c"],
          ];
    for (const [bar, source] of candidates) {
      if (bar && bar.c > 0 && etDateOf(bar.t) === checkpoint.sessionDateEt) {
        return {
          bar,
          source,
          semantics: checkpoint.lastCloseSemantics,
          barDate: checkpoint.sessionDateEt,
        };
      }
    }
    return null;
  }
  const previous = snap.prevDailyBar;
  if (previous && previous.c > 0) {
    return {
      bar: previous,
      source: "prevDailyBar.c",
      semantics: "unverified",
      barDate: etDateOf(previous.t),
    };
  }
  return null;
}

/**
 * Assembles the snapshot. A missing quote renders as a zero bid/ask — the
 * schema's honest encoding of "no current quote" (SPEC-BE §3.2) — and the
 * mid is only computed from a two-sided quote.
 */
function assembleSnapshot(
  session: Session,
  snap: AlpacaSnapshot,
  fetchedAt: string,
  selection: LastCloseSelection,
): ReferenceSnapshot {
  const quote = snap.latestQuote;
  const latestQuote: LatestQuote = quote
    ? { bp: quote.bp, ap: quote.ap, bs: quote.bs, as: quote.as, t: quote.t }
    : { bp: 0, ap: 0, bs: 0, as: 0, t: fetchedAt };
  const twoSided = quote !== null && quote.bp > 0 && quote.ap > 0;
  return {
    latestQuote,
    mid: twoSided ? (quote.bp + quote.ap) / 2 : 0,
    lastClose: selection.bar.c,
    lastCloseSource: selection.source,
    lastCloseSemantics: selection.semantics,
    lastCloseBarDate: selection.barDate,
    feed: "iex",
    session,
    fetchedAt,
    observedAt: quote?.t ?? selection.bar.t,
  };
}

export interface BuildReferenceInput {
  symbol: string;
  alpaca: AlpacaClient;
  /** Loaded Day-1 semantics; `null` (missing config) fails closed. */
  semantics: ReferenceSemantics | null;
  /** Evaluation instant ("now"), UTC ISO — injected for determinism. */
  nowUtc: string;
}

export async function buildReferenceSnapshot(
  input: BuildReferenceInput,
): Promise<ReferenceOutcome> {
  const nowMs = Date.parse(input.nowUtc);
  if (!Number.isFinite(nowMs)) throw new Error(`nowUtc is not a parsable instant: ${input.nowUtc}`);
  const fetchedAt = new Date(nowMs).toISOString();
  const nowDateEt = etWall(nowMs).date;

  let calendar: AlpacaCalendarRow[];
  let clock: AlpacaClock;
  try {
    [calendar, clock] = await Promise.all([
      input.alpaca.getCalendar(
        etDayOffset(nowDateEt, -CALENDAR_DAYS_BACK),
        etDayOffset(nowDateEt, CALENDAR_DAYS_FORWARD),
      ),
      input.alpaca.getClock(),
    ]);
  } catch (err) {
    return {
      blocked: {
        reason: "SESSION_UNKNOWN",
        explanation:
          "The market calendar or clock is unavailable, so the session state cannot be derived.",
        detail: { calendarError: err instanceof Error ? err.message : String(err) },
      },
    };
  }

  const calendarRow = calendar.find((row) => row.date === nowDateEt) ?? null;
  const session = deriveSession(calendarRow, clock, input.nowUtc);

  // Snapshot transport failures (network, 5xx, malformed payload) propagate:
  // SPEC-BE §6 keeps transport distinct from domain failures, and the API
  // layer maps them to FE error states.
  const snap = await input.alpaca.getSnapshot(input.symbol);

  const quote = snap.latestQuote;
  const quoteAgeMs = quote ? nowMs - Date.parse(quote.t) : null;
  const lastGoodUpdate = quote?.t ?? null;

  const checkpoint = input.semantics ? semanticsFor(session, input.semantics) : null;
  const isRegular = session.state === "REGULAR";
  const semanticsIncomplete = !isRegular && (checkpoint === null || !checkpoint.snapshotAvailable);

  const staleReference = (detail: Record<string, unknown>): ReferenceOutcome => ({
    blocked: {
      reason: "STALE_REFERENCE",
      explanation:
        "No verified current reference is available; the last close is offered separately and no premium is computed.",
      detail: { reference: null, quoteAgeMs, lastGoodUpdate, ...detail },
    },
  });

  if (semanticsIncomplete) {
    // Novice-first register (T57 audit F2): this string renders verbatim on
    // the blocked screen, so it must read as an honest state, not an
    // internal config diagnostic.
    return staleReference({
      referenceReason:
        "the verified reference-price checkpoint for this session is not available",
    });
  }

  // REGULAR takes the fresh-quote path: the 1630 checkpoint (when its
  // verified session date matches the context bar) labels the context
  // lastClose, otherwise it renders unverified — context only either way.
  const selection = isRegular
    ? (selectLastClose(snap, input.semantics?.checkpoints["1630"] ?? null) ??
      selectLastClose(snap, null))
    : selectLastClose(snap, checkpoint);

  if (isRegular) {
    const freshTwoSided =
      quote !== null &&
      quote.bp > 0 &&
      quote.ap > 0 &&
      quoteAgeMs !== null &&
      quoteAgeMs <= REGULAR_QUOTE_MAX_AGE_MS;
    if (!freshTwoSided) {
      return {
        blocked: {
          reason: "STALE_REFERENCE",
          explanation:
            "The IEX reference quote is missing, one-sided, or older than 15 seconds; no current premium is computed and the last close is offered separately.",
          detail: {
            reference: selection ? assembleSnapshot(session, snap, fetchedAt, selection) : null,
            quoteAgeMs,
            lastGoodUpdate,
          },
        },
      };
    }
  }

  if (!selection) {
    return staleReference({
      referenceReason: "no daily bar matches the Day-1 verified session for this symbol",
    });
  }

  return { snapshot: assembleSnapshot(session, snap, fetchedAt, selection) };
}
