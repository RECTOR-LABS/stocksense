import { defineConfig, devices } from "@playwright/test";

/**
 * The Task 45 Playwright harness (used by Tasks 45, 46, 49 and 56). It
 * runs the production server in fixture mode (`SDD_FIXTURES=1` — tests
 * never call live providers) on a dedicated port, so `reuseExistingServer`
 * can never adopt an unrelated dev server on 3000. The literal build ahead
 * of `next start` keeps the harness deterministic: every run tests the
 * current tree, never a stale bundle.
 */
const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      use: { ...devices["Desktop Chrome"], viewport: { width: 360, height: 800 } },
    },
  ],
  use: { baseURL: BASE_URL },
  webServer: {
    command: "pnpm build && pnpm exec next start -p 4173",
    url: `${BASE_URL}/`,
    reuseExistingServer: true,
    timeout: 300_000,
    // The two public literals are the ruled harness launch shell (T27
    // re-entry contract): the secret .env carries provider keys but not
    // these cluster/feed names, and the server-rendered entry route parses
    // the environment per request.
    env: {
      ...process.env,
      SDD_FIXTURES: "1",
      SOLANA_CLUSTER: "mainnet-beta",
      REFERENCE_FEED: "alpaca_basic_iex",
    },
  },
});
