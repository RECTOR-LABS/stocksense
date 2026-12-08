import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

/**
 * Task 45 viewport evidence (SPEC-FE §1.2/§7), run in a real browser
 * against the fixture-mode server (`SDD_FIXTURES=1` — no live providers):
 * - no horizontal scroll at 360×800 (and at the desktop width) on every
 *   route — a layout fact jsdom cannot answer;
 * - the /receipt loaded state keeps the skeleton's layout boxes within 2px
 *   — the no-layout-shift rule;
 * - the style guard: `transition-all` and raw color utilities exist only
 *   outside components (globals/tokens and the chart recipes).
 */

const ROUTES = ["/", "/compare", "/amount", "/risks", "/receipt", "/preview", "/terms"];

/** The shell store's sessionStorage key (src/lib/state/shell-store.ts). */
const SHELL_STORAGE_KEY = "stocksense-shell";

type SeededReceipt = { status: string; receiptId?: string; expiresAt?: string };

/**
 * Loads a receipt through the fixture pipeline over HTTP and seeds the
 * shell store's persisted session state with it, so direct loads of any
 * route render that stored state. The catalogue-gated entry flow is
 * bypassed deliberately: admission is bound to Stage-C gate results (the
 * Monday re-roll), not to this harness — the fixture server is what mints
 * the receipt either way.
 */
async function seedStoredReceipt(page: Page, asset: "NVDA" | "TSLA"): Promise<SeededReceipt> {
  const response = await page.request.get(
    `/api/receipt?asset=${asset}&amountUsd=100&side=buy`,
  );
  expect(response.ok()).toBeTruthy();
  const receipt = (await response.json()) as SeededReceipt & { expiresAt?: string };
  // The pipeline stamps the quote's 20s expiry at mint; the harness
  // measures for longer than that, so the seeded session retimes the
  // expiry out of the measured window (the fresh-rendering contract the
  // screens otherwise render under — never the stale/expired banners).
  receipt.expiresAt = new Date(Date.now() + 1_800_000).toISOString();
  const payload = JSON.stringify({
    state: {
      selectedAsset: asset,
      amountUsd: 100,
      receiptId: receipt.receiptId,
      expiresAt: receipt.expiresAt,
      receipt,
    },
    version: 0,
  });
  await page.addInitScript(
    ([key, marker, value]) => {
      // One-shot: the marker survives reloads, so a later reload with the
      // key removed renders the unseeded (skeleton) state.
      if (sessionStorage.getItem(marker) !== null) return;
      sessionStorage.setItem(marker, "1");
      sessionStorage.setItem(key, value as string);
    },
    [SHELL_STORAGE_KEY, "sdd-seed-applied", payload],
  );
  return receipt;
}

test.describe("no horizontal scroll on every route", () => {
  test("every route stays within its viewport width with a stored receipt", async ({ page }) => {
    // Loaded states: the seeded receipt rehydrates into the shell store,
    // so every route below renders its loaded composition.
    await seedStoredReceipt(page, "NVDA");
    for (const target of ROUTES) {
      await page.goto(target);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth, `${target} at ${clientWidth}px`).toBeLessThanOrEqual(clientWidth);
    }
  });

  test("every route stays within its viewport width with a stored block", async ({ page }) => {
    // The honest blocked state: the fixture pipeline's CG_STALE_TRADE run.
    await seedStoredReceipt(page, "TSLA");
    for (const target of ROUTES) {
      await page.goto(target);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth, `${target} at ${clientWidth}px`).toBeLessThanOrEqual(clientWidth);
    }
  });
});

/**
 * Geometry only settles once the self-hosted Inter face is live: text
 * metrics decide wraps, and the fallback metrics differ. Wait for the
 * body font by name (fonts.ready alone can resolve before next/font
 * swaps), then two rAFs for the reflow.
 */
async function settleLayout(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const family = getComputedStyle(document.body).fontFamily.split(",")[0]!.replace(/["']/g, "");
    // Actively load the face (check() alone can pass while the swap is
    // still pending) — text metrics decide the wrap counts under test.
    // The layout test blocks font requests for determinism, so load()
    // rejecting with a network error is the expected path there.
    for (const weight of ["400", "500", "600", "700"]) {
      await document.fonts.load(`${weight} 16px ${family}`).catch(() => undefined);
      await document.fonts.load(`${weight} 16px ${family}`, "NVDAx").catch(() => undefined);
    }
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))),
    );
    // The composition morphs its grid template on load (selecting_asset →
    // receipt, 300ms ease-out-expo); measuring mid-morph made the box
    // comparison racy (width deltas drifted run to run). Wait until the
    // main grid's column template stops changing.
    const template = () => getComputedStyle(document.querySelector("main")!).gridTemplateColumns;
    let previous = template();
    for (let tick = 0; tick < 20; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const current = template();
      if (current === previous) break;
      previous = current;
    }
  });
}

/** The reserved-surface boxes the no-layout-shift rule compares. */
function measureBoxes(page: Page): Promise<{
  live: { h: number; w: number } | null;
  evidence: { h: number; w: number } | null;
  main: { h: number; w: number } | null;
}> {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { h: rect.height, w: rect.width } : null;
    };
    return {
      live: box('[data-slot="receipt-live"]'),
      evidence: box('[data-area="evidence"]'),
      main: box("main"),
    };
  });
}

test.describe("/receipt skeleton-to-loaded layout shift", () => {
  test("the loaded receipt keeps the skeleton's boxes within 2px", async ({ page }) => {
    // The webfont availability settles per CONTEXT (renderer cache), so
    // both measurements run inside one context: loaded state first, then
    // the skeleton state of the very same surfaces after a cache-warmed
    // reload. Font requests are blocked outright — one deterministic
    // metric set per run.
    await page.route(/\.woff2?$/, (route) => route.abort());
    await seedStoredReceipt(page, "NVDA");
    await page.goto("/receipt");
    await expect(page.locator('[data-slot="receipt-hero"]')).toBeVisible();
    await settleLayout(page);
    const loaded = await measureBoxes(page);

    // Skeleton state: drop the stored receipt and reload the same route.
    await page.evaluate((key) => sessionStorage.removeItem(key), SHELL_STORAGE_KEY);
    await page.reload();
    await expect(page.locator('[data-slot="receipt-skeleton"]')).toBeVisible();
    await settleLayout(page);
    const skeleton = await measureBoxes(page);

    // The no-layout-shift rule: the reserved surfaces take the same
    // footprint the loaded surfaces land in (±2px).
    for (const surface of ["live", "evidence", "main"] as const) {
      expect(skeleton[surface], `skeleton ${surface}`).not.toBeNull();
      expect(loaded[surface], `loaded ${surface}`).not.toBeNull();
      expect(
        Math.abs(loaded[surface]!.h - skeleton[surface]!.h),
        `${surface} height`,
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(loaded[surface]!.w - skeleton[surface]!.w),
        `${surface} width`,
      ).toBeLessThanOrEqual(2);
    }
  });
});

// ---------------------------------------------------------------------------
// The style guard: component classes stay on the token system
// ---------------------------------------------------------------------------

const STYLE_SCAN_EXTENSIONS = /\.(tsx|ts|css)$/;
const STYLE_SCAN_ALLOWLIST = [
  // The two token sheets define the design system itself.
  /^src\/app\/(globals|tokens)\.css$/,
  // The chart recipes own their palette reads (SPEC-FE §1.5 chart lane).
  /^src\/components\/charts\//,
  // Test files are not UI surface.
  /\.(test|spec)\.(tsx|ts)$/,
];

const RAW_COLOR_UTILITY =
  /(?:bg|text|border|ring)-(?:neutral|slate|gray|zinc|stone|blue|red|green|yellow|orange|purple|pink|rose|indigo|cyan|teal|emerald|amber|sky|violet|fuchsia|lime)-\d+/;

function collectStyleFiles(dir: string, repoRoot: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (["node_modules", ".next", ".git", ".superpowers", "evidence", "docs"].includes(entry.name)) {
        continue;
      }
      files.push(...collectStyleFiles(join(dir, entry.name), repoRoot));
      continue;
    }
    if (entry.isFile() && STYLE_SCAN_EXTENSIONS.test(entry.name)) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

test.describe("style guard", () => {
  test("`transition-all` and raw color utilities stay outside components", () => {
    const repoRoot = process.cwd();
    const violations: string[] = [];
    for (const file of collectStyleFiles(repoRoot, repoRoot)) {
      const relative = file.slice(repoRoot.length + 1).replaceAll("\\", "/");
      if (STYLE_SCAN_ALLOWLIST.some((pattern) => pattern.test(relative))) continue;
      const source = readFileSync(file, "utf8");
      if (/transition-all/.test(source)) violations.push(`${relative}: transition-all`);
      const colorMatch = source.match(RAW_COLOR_UTILITY);
      if (colorMatch !== null) violations.push(`${relative}: ${colorMatch[0]}`);
    }
    expect(violations).toEqual([]);
  });
});
