"use client";

import { useReducedMotion } from "motion/react";

/**
 * Entrance-choreography primitives (Task 47, SPEC-UIUX §15). One module so
 * the receipt's assembling moment shares a single clock, easing, and
 * reduced-motion gate across the hero, composition bar, provenance rows,
 * and the preview statement.
 */

/** SPEC-FE §1.3: the one easing (ease-out-expo); tween durations stay 150–400ms. */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

/** The whole receipt moment (SPEC-UIUX §15: 1.5–2s): count + badge settle. */
export const ENTRANCE_TOTAL_MS = 1650;

/** The presentational count-up's window inside the moment. */
export const ENTRANCE_COUNT_MS = 1300;

export const ENTRANCE_TICK_MS = 50;

export const ENTRANCE_TICKS = ENTRANCE_COUNT_MS / ENTRANCE_TICK_MS;

/** Motion plays only when the OS allows it (SPEC-FE §1.5: never essential). */
export function useEntranceMotion(): boolean {
  const reduced = useReducedMotion();
  return reduced !== true;
}

/** ease-out-expo as a scalar curve for the presentational count-up (0→1). */
export function easeOutExpo(progress: number): number {
  return progress >= 1 ? 1 : 1 - 2 ** (-10 * progress);
}
