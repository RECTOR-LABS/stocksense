import { existsSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";

import { chromium, type Page } from "@playwright/test";

import { labelFixtureEvidence, seedShellState } from "./helpers";
import { UI_STRINGS } from "../../src/lib/copy/deck";

/**
 * Submission-screenshot harness (Task 53, SPEC-BE §9.3): captures the two
 * fixture-labelled submission shots from Task 45's fixture-deps world —
 * ① the `/compare` screen, the verified NVDAx card beside the NVDAon
 * quote-unavailable branch, and ② the `/preview` funded-taker preflight
 * in the SOL-short variant: the fixture demo taker covers the USDC
 * requirement but is short of the SOL a preview needs, so the honest
 * insufficient banner ("not enough USDC or SOL") matches the displayed
 * rows. The variant is authored at the capture seam (Task 45 mutation
 * precedent, named below) from the fixture $500 receipt; the USDC-short
 * variant stays available as the recorded Task 49 evidence
 * (`evidence/ui/unfunded-taker-preview.png`). The live success shots
 * (③ ④) are Task 60's, after Gate D funds the taker. Every capture is
 * labelled FIXTURE in-frame; captures render under `prefers-reduced-
 * motion` so the settled composition is shot, never a mid-animation frame
 * (the app pins its reduced-motion final states).
 *
 * Run: `pnpm exec tsx tests/e2e/capture-screens.ts`
 * Writes: docs/screens/01-compare-quote-unavailable.png,
 *         docs/screens/02-funded-taker-preflight.png
 */

const PORT = 4198;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = join("docs", "screens");

/** ① the comparison including the quote-unavailable branch. */
const COMPARE_URL = `${BASE_URL}/compare`;
/** ② the funded-taker preflight: the unfunded $500 fixture flow. */
const PREVIEW_URL = `${BASE_URL}/preview`;
const UNFUNDED_QUERY = "asset=NVDA&amountUsd=500&side=buy";

/** Only the fields the script asserts on are named. */
type FixturePreflight = {
  sufficient?: boolean;
  actualUsdcBase?: string;
  requiredUsdcBase?: string;
  actualSolLamports?: string;
  requiredSolLamports?: string;
};
type FixtureReceipt = {
  status?: string;
  receiptId?: string;
  expiresAt?: string;
  preflight?: FixturePreflight;
};

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** next start needs a production build; build once when none exists. */
function ensureBuild(): void {
  if (existsSync(join(".next", "BUILD_ID"))) return;
  const build = spawnSync("pnpm", ["build"], { stdio: "inherit" });
  if (build.status !== 0) {
    throw new Error(`pnpm build failed with status ${build.status}`);
  }
}

async function waitForServer(deadlineMs: number): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE_URL}/`);
      if (response.ok) return;
    } catch {
      // Not up yet; poll again.
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 250);
    await promise;
  }
  throw new Error(`server did not become ready at ${BASE_URL}`);
}

async function captureCompare(page: Page): Promise<void> {
  await page.goto(COMPARE_URL, { waitUntil: "networkidle" });

  // The unavailable branch is the shot's subject: the second-issuer card
  // with the exact quote-unavailable badge, beside the verified card.
  const badge = page.locator('[data-slot="quote-availability-badge"]');
  await badge.waitFor({ state: "visible" });
  const badgeText = (await badge.textContent())?.trim();
  assert(
    badgeText === UI_STRINGS.compare.quoteUnavailable,
    `quote-unavailable badge read "${badgeText}", expected "${UI_STRINGS.compare.quoteUnavailable}"`,
  );
  const cards = page.locator('[data-slot="issuer-card"]');
  const cardCount = await cards.count();
  assert(
    cardCount === 2,
    `expected the verified and unavailable issuer cards, saw ${cardCount}`,
  );
  await page
    .locator('[data-slot="issuer-card"][data-variant="unavailable"]')
    .waitFor({ state: "visible" });

  await labelFixtureEvidence(page);
  // The label paints one frame after its DOM insert; a double rAF makes
  // the screenshot wait for the painted frame (missed-label flake).
  await page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame++) {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => resolve());
      await promise;
    }
  });
  await page.screenshot({ path: join(OUT_DIR, "01-compare-quote-unavailable.png") });
}

/**
 * Capture-only vertical reclaim (T53 fix round): tightens the shell's
 * page padding, composition gaps and footer padding for this document so
 * the §5.3 notice sits fully in-frame at 1280×800. Applied as JS CSSOM
 * writes (`el.style.setProperty`) AFTER the panel render proves
 * hydration has replaced the server tree — earlier writes (injected
 * `<style>` elements included) are lost to that re-render. No app
 * surface changes — the shipped components and copy render untouched;
 * the styles die with the navigation.
 */
function reclaimVerticalChrome(): void {
  const container = document.querySelector<HTMLElement>(
    'body > div:has(> main[data-slot="composition"])',
  );
  const composition = document.querySelector<HTMLElement>('main[data-slot="composition"]');
  const notice = document.querySelector<HTMLElement>('footer[data-slot="footer-notice"]');
  // Tailwind v4 compiles py-* to the logical padding-block, so the
  // override sets the logical and the physical longhands — an inline
  // physical value alone never meets the utility's declaration slot.
  container?.style.setProperty("padding-block", "8px", "important");
  container?.style.setProperty("padding-top", "8px", "important");
  container?.style.setProperty("padding-bottom", "8px", "important");
  composition?.style.setProperty("gap", "8px", "important");
  notice?.style.setProperty("padding-block-start", "12px", "important");
  notice?.style.setProperty("padding-block-end", "8px", "important");
  notice?.style.setProperty("padding-top", "12px", "important");
  notice?.style.setProperty("padding-bottom", "8px", "important");
}

/**
 * The SOL-short unfunded-preview variant (T53 fix round): the fixture
 * taker covers the USDC requirement but is short of the SOL the preview
 * needs, so the banner copy and the displayed rows tell one story. The
 * minted requirements are asserted before authoring — the variant is
 * meaningless if the fixture world's requirement shape drifts.
 */
const VARIANT_USDC_ACTUAL = "600000000";
const VARIANT_SOL_ACTUAL = "400000";

async function capturePreflight(page: Page): Promise<void> {
  const response = await page.request.get(`${BASE_URL}/api/receipt?${UNFUNDED_QUERY}`);
  assert(response.ok(), `fixture receipt route answered HTTP ${response.status()}`);
  // The fetched record is the USDC-short variant (actual USDC below the
  // requirement) — kept available, not shipped (Task 49 evidence carries it).
  const usdcShortReceipt = (await response.json()) as FixtureReceipt;
  assert(
    usdcShortReceipt.status === "ok",
    `the $500 fixture flow rode a ${usdcShortReceipt.status} receipt`,
  );
  const minted = usdcShortReceipt.preflight;
  assert(minted?.sufficient === false, "the fixture preflight reads sufficient");
  assert(
    minted?.requiredUsdcBase === "501000000" && minted?.requiredSolLamports === "1010000",
    `fixture requirements drifted (${minted?.requiredUsdcBase} USDC / ${minted?.requiredSolLamports} SOL)`,
  );

  // Author the SOL-short shipping variant at the capture seam (Task 45
  // mutation precedent, named): USDC covers, SOL is short — the honest
  // insufficient state with the banner matching both displayed rows.
  const preflightReceipt: FixtureReceipt = {
    ...usdcShortReceipt,
    preflight: {
      ...minted,
      actualUsdcBase: VARIANT_USDC_ACTUAL,
      actualSolLamports: VARIANT_SOL_ACTUAL,
    },
  };
  assert(
    preflightReceipt.preflight?.actualUsdcBase === VARIANT_USDC_ACTUAL &&
      preflightReceipt.preflight?.actualSolLamports === VARIANT_SOL_ACTUAL,
    "the SOL-short variant did not take",
  );

  await seedShellState(page, {
    selectedAsset: "NVDA",
    amountUsd: 500,
    receiptId: preflightReceipt.receiptId,
    // Expiry retiming (Task 45 precedent, named): keeps the capture inside
    // the fresh window no matter how long the shot takes to settle — the
    // /preview expiry hooks track the receipt's own expiresAt.
    expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    receipt: {
      ...preflightReceipt,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    },
  });
  await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });

  // The panel is the shot: preflight balances (the SOL shortfall against
  // the covered USDC), the honest insufficient warning, the confirm gate.
  const facts = page.locator('[data-slot="preflight-facts"]');
  await facts.waitFor({ state: "visible" });
  const factsText = (await facts.textContent()) ?? "";
  for (const value of [
    VARIANT_USDC_ACTUAL,
    VARIANT_SOL_ACTUAL,
    "501000000",
    "1010000",
  ]) {
    assert(
      factsText.includes(value),
      `preflight facts lack ${value} (rendered: ${factsText.slice(0, 200)})`,
    );
  }
  await page
    .locator('[data-slot="preflight-panel"] [data-slot="inline-banner"]')
    .waitFor({ state: "visible" });

  // The reclaim runs only after the panel renders: the waits above prove
  // hydration has replaced the server tree, so the CSSOM writes stick
  // (applied pre-hydration they are lost to the re-render). The settle
  // poll reads the applied value back with a bounded wait — the write
  // lands on the live tree, never assumed.
  await page.evaluate(reclaimVerticalChrome);
  await page
    .waitForFunction(
      () =>
        getComputedStyle(
          document.querySelector('body > div:has(> main[data-slot="composition"])')!,
        ).paddingTop === "8px",
      { timeout: 2_000 },
    )
    .catch(() => {
      // The reclaim never read applied (render timing); the scroll nudge
      // below is the deterministic fallback.
    });

  // The §5.3 notice must sit fully in-frame, measured and asserted —
  // never assumed. The reclaim above normally lands it; a scroll nudge
  // covers the remainder.
  const footerBottom = (): Promise<number> =>
    page.evaluate(
      () =>
        document.querySelector('[data-slot="footer-notice"]')!.getBoundingClientRect()
          .bottom,
    );
  const viewportHeight = page.viewportSize()?.height ?? 0;
  let bottom = await footerBottom();
  if (bottom > viewportHeight) {
    await page.evaluate(
      (pixels) => window.scrollBy(0, Math.ceil(pixels)),
      bottom - viewportHeight,
    );
    bottom = await footerBottom();
  }
  assert(
    bottom <= viewportHeight,
    `the footer notice is cropped (${bottom} > ${viewportHeight})`,
  );

  await labelFixtureEvidence(page);
  // The label paints one frame after its DOM insert; a double rAF makes
  // the screenshot wait for the painted frame (missed-label flake).
  await page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame++) {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => resolve());
      await promise;
    }
  });
  await page.screenshot({ path: join(OUT_DIR, "02-funded-taker-preflight.png") });
}

async function main(): Promise<void> {
  ensureBuild();
  mkdirSync(OUT_DIR, { recursive: true });
  const server = spawn("pnpm", ["exec", "next", "start", "-p", String(PORT)], {
    stdio: "ignore",
    // The ruled harness launch shell (T27 re-entry contract): the fixture
    // switch is evidence-only, and the two public literals are the names
    // the secret .env lacks — the entry route parses env per request.
    env: {
      ...process.env,
      SDD_FIXTURES: "1",
      SOLANA_CLUSTER: "mainnet-beta",
      REFERENCE_FEED: "alpaca_basic_iex",
    },
  });
  try {
    await waitForServer(60_000);

    const browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      colorScheme: "light",
      reducedMotion: "reduce",
    });

    await captureCompare(page);
    await capturePreflight(page);

    await browser.close();
    console.log(
      `captured ${join(OUT_DIR, "01-compare-quote-unavailable.png")} and ${join(OUT_DIR, "02-funded-taker-preflight.png")}`,
    );
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
