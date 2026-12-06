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
 * with the fixture demo taker's honest insufficient balances (actual vs
 * required, never a failure presented as a pass). The live success shots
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
type FixturePreflight = { sufficient?: boolean };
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
  await page.screenshot({ path: join(OUT_DIR, "01-compare-quote-unavailable.png") });
}

async function capturePreflight(page: Page): Promise<void> {
  const response = await page.request.get(`${BASE_URL}/api/receipt?${UNFUNDED_QUERY}`);
  assert(response.ok(), `fixture receipt route answered HTTP ${response.status()}`);
  const receipt = (await response.json()) as FixtureReceipt;
  assert(receipt.status === "ok", `the $500 fixture flow rode a ${receipt.status} receipt`);
  assert(
    receipt.preflight?.sufficient === false,
    "the fixture preflight reads sufficient — the unfunded scenario did not mint",
  );

  await seedShellState(page, {
    selectedAsset: "NVDA",
    amountUsd: 500,
    receiptId: receipt.receiptId,
    // Expiry retiming (Task 45 precedent, named): keeps the capture inside
    // the fresh window no matter how long the shot takes to settle — the
    // /preview expiry hooks track the receipt's own expiresAt.
    expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    receipt: {
      ...receipt,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    },
  });
  await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });

  // The panel is the shot: preflight balances (actual vs required), the
  // honest insufficient warning, the confirmation gate.
  const facts = page.locator('[data-slot="preflight-facts"]');
  await facts.waitFor({ state: "visible" });
  const factsText = (await facts.textContent()) ?? "";
  assert(
    factsText.includes("250000000") && factsText.includes("501000000"),
    "preflight facts lack the fixture actual/required balances",
  );
  await page
    .locator('[data-slot="preflight-panel"] [data-slot="inline-banner"]')
    .waitFor({ state: "visible" });

  await labelFixtureEvidence(page);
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
