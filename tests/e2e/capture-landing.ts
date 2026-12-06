import { existsSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";

import { chromium } from "@playwright/test";

/**
 * Landing-capture script (Task 45; Task 46's boundary and Task 53's
 * screenshot harness reuse this setup): starts the production server,
 * captures `/` at 1280×800 in the light theme and with the `.dark` token
 * sheet applied. SDD_FIXTURES stays unset — the landing never calls a
 * provider, and this script is evidence tooling, not a test.
 *
 * Run: `pnpm exec tsx tests/e2e/capture-landing.ts`
 * Writes: docs/design/shots/landing-1280x800.png, docs/design/shots/landing-1280x800-dark.png
 */

const PORT = 4199;
const URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = join("docs", "design", "shots");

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
      const response = await fetch(URL);
      if (response.ok) return;
    } catch {
      // Not up yet; poll again.
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 250);
    await promise;
  }
  throw new Error(`server did not become ready at ${URL}`);
}

async function main(): Promise<void> {
  ensureBuild();
  const server = spawn("pnpm", ["exec", "next", "start", "-p", String(PORT)], {
    stdio: "ignore",
    // The ruled harness launch shell (T27 re-entry contract): two public
    // literals the secret .env lacks; the entry route parses env per
    // request. SDD_FIXTURES stays unset — evidence tooling, not a test.
    env: {
      ...process.env,
      SOLANA_CLUSTER: "mainnet-beta",
      REFERENCE_FEED: "alpaca_basic_iex",
    },
  });
  try {
    await waitForServer(60_000);

    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(URL, { waitUntil: "networkidle" });

    mkdirSync(OUT_DIR, { recursive: true });
    await page.screenshot({ path: join(OUT_DIR, "landing-1280x800.png") });

    // The repo's dark tokens flip on the `.dark` root class (Tailwind v4
    // custom variant); the capture applies it the same way a theme toggle
    // would, with prefers-color-scheme matched.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({ path: join(OUT_DIR, "landing-1280x800-dark.png") });

    await browser.close();
    console.log(`captured ${join(OUT_DIR, "landing-1280x800.png")} and ${join(OUT_DIR, "landing-1280x800-dark.png")}`);
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
