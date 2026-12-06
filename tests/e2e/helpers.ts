import { createHash } from "node:crypto";

import { expect, type Page } from "@playwright/test";

import type { BlockedReceipt, BlockedReason } from "../../src/lib/contracts/blocked";
import { COPY_DECK } from "../../src/lib/copy/blocked-copy";
import { formatCopy } from "../../src/lib/copy/deck";

/**
 * Shared harness helpers for the Task 49 failure-path evidence and CSP
 * route sweep (the Task 45 seeding pattern, extracted once for both
 * suites). The shell store's persisted session is seeded one-shot per
 * page via an init script, so direct loads of any route render the
 * seeded state without driving the catalogue-gated entry flow.
 */

/** The shell store's sessionStorage key (src/lib/state/shell-store.ts). */
const SHELL_STORAGE_KEY = "stocksense-shell";

/** The one-shot seeding marker (survives reloads; per-context). */
const SEED_MARKER = "sdd-task-49-seed-applied";

/** Minimal shape of the persisted shell state the screens render from. */
export type ShellSeed = Record<string, unknown>;

/**
 * Anything fetched over HTTP in these suites lands as either an ok
 * `Receipt` or a 200 `BlockedReceipt`; only the fields the assertions
 * touch are named.
 */
export type StoredReceipt = {
  status: string;
  reason?: string;
  receiptId?: string;
  expiresAt?: string;
  session?: { state?: string };
};

/**
 * Seeds the shell store's persisted session state with `state`, so the
 * next document load in this page rehydrates it (AppShell's post-mount
 * rehydrate). One-shot per context: the marker survives reloads, so a
 * later reload with the key removed renders the unseeded skeleton state.
 */
export async function seedShellState(page: Page, state: ShellSeed): Promise<void> {
  const payload = JSON.stringify({ state, version: 0 });
  await page.addInitScript(
    ([key, marker, value]) => {
      if (sessionStorage.getItem(marker) !== null) return;
      sessionStorage.setItem(marker, "1");
      sessionStorage.setItem(key, value as string);
    },
    [SHELL_STORAGE_KEY, SEED_MARKER, payload],
  );
}

/**
 * Loads a receipt (or 200 BlockedReceipt) from the fixture pipeline over
 * HTTP — the same single fetch the §9 flow contract allows — and fails
 * the test when the route does not answer 200.
 */
export async function fetchFixtureReceipt(page: Page, query: string): Promise<StoredReceipt> {
  const response = await page.request.get(`/api/receipt?${query}`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as StoredReceipt;
}

/**
 * Composes a `BlockedReceipt` exactly as the pipeline's composer does
 * (deck explanation + safe next action, placeholder-substituted, ISO
 * asOf). Used for the failure families the fixture server cannot reach
 * over HTTP (SPEC-BE §9.3 recorded-fixture discipline: the captures are
 * labelled FIXTURE in-frame and the report names the composition route).
 */
export function composeBlockedReceipt(
  reason: BlockedReason,
  detail: Record<string, unknown>,
  values: { ticker: string; variant: string },
): BlockedReceipt {
  const deck = COPY_DECK[reason];
  const ctx = { ticker: values.ticker, variant: values.variant };
  return {
    status: "blocked",
    reason,
    explanation: formatCopy(`${deck.whatFailed} ${deck.whyItMatters}`, ctx),
    safeNextAction: formatCopy(deck.safeNextAction, ctx),
    detail,
    asOf: new Date().toISOString(),
  };
}

/** The pipeline's own content-hash formula (canonical JSON, sha256: prefix). */
export function sha256Of(value: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

/**
 * Stamps the FIXTURE label into the frame (SPEC-BE §9.3: fixtures are
 * never presented as live). Every capture in these suites calls this
 * immediately before its screenshot.
 */
export async function labelFixtureEvidence(page: Page): Promise<void> {
  await page.evaluate(() => {
    const existing = document.querySelector('[data-slot="fixture-evidence-label"]');
    if (existing !== null) return;
    const label = document.createElement("div");
    label.dataset.slot = "fixture-evidence-label";
    label.textContent = "FIXTURE EVIDENCE — recorded fixtures, never live";
    label.style.cssText = [
      "position:fixed",
      "top:8px",
      "left:8px",
      "z-index:2147483647",
      "background:#000",
      "color:#fff",
      "font:600 12px/1 ui-monospace, monospace",
      "padding:6px 10px",
      "border-radius:6px",
    ].join(";");
    document.body.appendChild(label);
  });
}
