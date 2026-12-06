"use client";

import { useEffect, useRef, useState } from "react";

/** The ruled stale window (SPEC-FE §4.4): refetch at `expiresAt − 5s`. */
const STALE_WINDOW_MS = 5_000;

/** The countdown's poll interval (Task 44: 1s on /receipt and /preview). */
const POLL_INTERVAL_MS = 1_000;

export interface ExpiryPolicy {
  /**
   * Milliseconds until `expiresAt`; `null` when nothing is tracked. Goes
   * negative once `expiresAt` has passed — the honest countdown, never clamped.
   */
  remainingMs: number | null;
  /** Inside the stale window (`remainingMs < 5s`): banner up, forward CTA disabled. */
  stale: boolean;
}

export interface UseExpiryOptions {
  /** ISO expiry of the numbers on screen; null/undefined or unparseable ⇒ nothing tracked. */
  expiresAt?: string | null;
  /**
   * The one visible-notice refetch, fired at most ONCE per mount, when the
   * countdown sees a live crossing into the stale window — a fresh `expiresAt`
   * (the swapped receipt, a user Refresh) never re-arms it; its own expiry
   * lands on the expired state with Refresh as the single action. Mounting
   * already inside the window never fires it either — that receipt renders
   * its stale state and recovers through explicit user action. The budget
   * rule underneath: an unattended reader costs at most one pipeline
   * re-run per mount, never an unattended loop. The hook never awaits the
   * callback: a superseded refresh resolving false cannot fail a newer
   * episode (the Task-40 settle contract). The callback resolves; it
   * never rejects.
   */
  onExpire?: () => void;
}

/** The expired state (SPEC-FE §4.4): the stale window reached `expiresAt`. */
export function isExpired(policy: ExpiryPolicy): boolean {
  return policy.stale && policy.remainingMs !== null && policy.remainingMs <= 0;
}

/**
 * Expiry countdown for the receipt and preview screens (SPEC-FE §4.4, the
 * ruled Spec-conflicts policy): a 1s-interval countdown that flips `stale`
 * at `expiresAt − 5s` and fires `onExpire` — the single refetch — exactly
 * once per stale episode, with the notice already rendered. Numbers swap
 * only under the banner: the screens keep rendering the stored receipt and
 * swap when the store's receipt (and with it this hook's `expiresAt`)
 * changes.
 */
export function useExpiry({ expiresAt, onExpire }: UseExpiryOptions): ExpiryPolicy {
  const expiryMs = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  const tracked = !Number.isNaN(expiryMs);

  const [remainingMs, setRemainingMs] = useState<number | null>(() =>
    tracked ? expiryMs - Date.now() : null,
  );

  const onExpireRef = useRef(onExpire);
  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  // Start latched: a receipt mounted already inside the window never
  // auto-fires — its stale state renders, and recovery is user action.
  // `spent` ends arming forever after the single fire: the swapped
  // receipt's own expiry goes to the expired state, never a second
  // unattended run.
  const firedRef = useRef(true);
  const spentRef = useRef(false);

  useEffect(() => {
    if (!tracked) {
      setRemainingMs(null);
      return;
    }
    const tick = () => setRemainingMs(expiryMs - Date.now());
    tick();
    const interval = setInterval(tick, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [expiryMs, tracked]);

  useEffect(() => {
    if (remainingMs === null || spentRef.current) return;
    if (remainingMs >= STALE_WINDOW_MS) {
      firedRef.current = false;
      return;
    }
    if (firedRef.current) return;
    firedRef.current = true;
    spentRef.current = true;
    void onExpireRef.current?.();
  }, [remainingMs]);

  return {
    remainingMs,
    stale: remainingMs !== null && remainingMs < STALE_WINDOW_MS,
  };
}
