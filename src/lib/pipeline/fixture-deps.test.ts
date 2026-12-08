/**
 * Task 45 fixture-switch tests: the route modules, run with
 * `SDD_FIXTURES=1`, answer from the recorded fixture world (NVDA ok; the
 * TSLA run composes the honest CG_STALE_TRADE 200 block through the real
 * pipeline); without the switch they build the real deps and fail on the
 * unconfigured environment. Also the guard the brief pins: the
 * `SDD_FIXTURES` literal may appear only in the two route files, this
 * module, test files, the e2e harness, and `.env.example` — never in
 * `next.config.ts`, CI, or any other runtime code.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi, afterEach } from "vitest";

import { BLOCKED_REASONS, BlockedReceiptSchema } from "../contracts/blocked";
import { PreviewSuccessSchema } from "../contracts/preview";
import { ReceiptSchema } from "../contracts/receipt";

/** The route-module surface the switch tests exercise (fresh per import). */
interface ReceiptRouteModule {
  GET(request: Request): Promise<Response>;
}

/** The route-module surface the preview tests exercise (fresh per import). */
interface PreviewRouteModule {
  POST(request: Request): Promise<Response>;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

function receiptRequest(query: string): Request {
  return new Request(`http://localhost:3000/api/receipt?${query}`);
}

function previewRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Fresh route module instance: the deps cache never survives resetModules. */
async function importReceiptRoute(): Promise<ReceiptRouteModule> {
  await vi.resetModules();
  return import("../../app/api/receipt/route");
}

/**
 * Both routes from ONE module generation: the deps cache (and with it the
 * in-memory receipt store) must be shared for a preview to find the
 * receipt the receipt route saved.
 */
async function importBothRoutes(): Promise<{
  receipt: ReceiptRouteModule;
  preview: PreviewRouteModule;
}> {
  await vi.resetModules();
  const [receipt, preview] = await Promise.all([
    import("../../app/api/receipt/route"),
    import("../../app/api/preview/route"),
  ]);
  return { receipt, preview };
}

describe("route modules with SDD_FIXTURES=1", () => {
  it("GET /api/receipt answers the recorded NVDA ok receipt through the real pipeline", async () => {
    vi.stubEnv("SDD_FIXTURES", "1");
    const route = await importReceiptRoute();
    const response = await route.GET(receiptRequest("asset=NVDA&amountUsd=100&side=buy"));
    expect(response.status).toBe(200);
    const receipt = ReceiptSchema.parse(await response.json());
    expect(receipt.status).toBe("ok");
    expect(receipt.amountUsd).toBe(100);
    expect(receipt.quote.mode).toBe("manual");
    // The ADR-008 known answer, composed from the recorded fixtures.
    expect(receipt.premium.totalCashOutlay.value).toBe(101.6);
    expect(receipt.premium.allInBuyPremiumPct.value).toBe(1.6);
  });

  it("GET /api/receipt composes the honest CG_STALE_TRADE block for TSLA", async () => {
    vi.stubEnv("SDD_FIXTURES", "1");
    const route = await importReceiptRoute();
    const response = await route.GET(receiptRequest("asset=TSLA&amountUsd=100&side=buy"));
    expect(response.status).toBe(200);
    const receipt = BlockedReceiptSchema.parse(await response.json());
    expect(receipt.reason).toBe("CG_STALE_TRADE");
    expect(BLOCKED_REASONS).toContain(receipt.reason);
    // Server-side placeholder substitution: no literal "{...}" ever ships.
    expect(receipt.explanation).not.toContain("{");
    expect(receipt.safeNextAction).not.toContain("{");
  });

  it("POST /api/preview serves the fixture-backed unsigned preview", async () => {
    vi.stubEnv("SDD_FIXTURES", "1");
    const { receipt: receiptRoute, preview: previewRoute } = await importBothRoutes();
    const receiptResponse = await receiptRoute.GET(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
    );
    const receipt = ReceiptSchema.parse(await receiptResponse.json());

    const response = await previewRoute.POST(previewRequest({ receiptId: receipt.receiptId }));
    expect(response.status).toBe(200);
    const preview = PreviewSuccessSchema.parse(await response.json());
    expect(preview.simulation.ok).toBe(true);
    expect(preview.unsignedTx.length).toBeGreaterThan(0);
  });
});

describe("route modules without SDD_FIXTURES", () => {
  it("build the real deps, which fail closed on an unconfigured environment", async () => {
    vi.stubEnv("SDD_FIXTURES", "");
    // Force the real parse to fail deterministically even if the ambient
    // process env ever carries secrets: the cluster literal is pinned, so
    // any non-mainnet value fails the env schema.
    vi.stubEnv("SOLANA_CLUSTER", "cluster-invalid");
    const route = await importReceiptRoute();
    // Message-shaped because resetModules re-instantiates the env module:
    // the thrown class is a distinct constructor from the one imported here.
    await expect(
      route.GET(receiptRequest("asset=NVDA&amountUsd=100&side=buy")),
    ).rejects.toThrowError(/invalid environment configuration/);
  });
});

// ---------------------------------------------------------------------------
// The grep guard: SDD_FIXTURES stays inside its allowed surfaces
// ---------------------------------------------------------------------------

const GUARD_PATTERN = /\bSDD_FIXTURES\b/;
const ALLOWED = [
  /^\.env\.example$/,
  // The parse side of the example entry: the config schema knows the
  // variable (Task 10); the switch itself lives in the routes.
  /^src\/lib\/config\/env\.ts$/,
  /^src\/app\/api\/(receipt|preview)\/route\.ts$/,
  /^src\/lib\/pipeline\/fixture-deps\.ts$/,
  // Test files and the e2e harness (playwright config + specs + scripts).
  /^src\/.*\.test\.(ts|tsx)$/,
  /^tests\//,
  /^playwright\.config\.ts$/,
  // The plan document quotes the guard contract itself.
  /^docs\//,
  // The root README documents the offline demo mode for humans (T52
  // runbook/provider reconciliation); prose, never a code surface.
  /^README\.md$/,
];
const SKIP_DIRECTORIES: Record<string, true> = {
  node_modules: true,
  ".next": true,
  ".git": true,
  dist: true,
  build: true,
  coverage: true,
  evidence: true,
  ".superpowers": true,
};

function collectFiles(dir: string, repoRoot: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRECTORIES[entry.name] !== true) {
        files.push(...collectFiles(join(dir, entry.name), repoRoot));
      }
      continue;
    }
    if (!entry.isFile()) continue;
    const name = entry.name;
    // Dotfiles are skipped, except the example env (committed) and the
    // .github workflow tree. The secret `.env` symlink is never read.
    if (name.startsWith(".") && name !== ".env.example") continue;
    if (!/\.(ts|tsx|js|mjs|cjs|json|yml|yaml|css|md|txt|example)$/.test(name)) continue;
    files.push(join(dir, name));
  }
  return files;
}

describe("SDD_FIXTURES grep guard", () => {
  it("confines the literal to the routes, fixture-deps, tests, harness, and .env.example", () => {
    const repoRoot = process.cwd();
    const violations: string[] = [];
    for (const file of collectFiles(repoRoot, repoRoot)) {
      if (!GUARD_PATTERN.test(readFileSync(file, "utf8"))) continue;
      const relative = file.slice(repoRoot.length + 1).replaceAll("\\", "/");
      if (!ALLOWED.some((pattern) => pattern.test(relative))) violations.push(relative);
    }
    expect(violations).toEqual([]);
  });

  it("keeps the literal out of next.config.ts and every CI workflow", () => {
    expect(GUARD_PATTERN.test(readFileSync("next.config.ts", "utf8"))).toBe(false);
    const workflows = readdirSync(join(".github", "workflows"));
    for (const workflow of workflows) {
      expect(GUARD_PATTERN.test(readFileSync(join(".github", "workflows", workflow), "utf8"))).toBe(
        false,
      );
    }
  });
});
