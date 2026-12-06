import { expect, test, type Page } from "@playwright/test";

import {
  composeBlockedReceipt,
  fetchFixtureReceipt,
  labelFixtureEvidence,
  seedShellState,
  sha256Of,
  type ShellSeed,
  type StoredReceipt,
} from "./helpers";
import { UI_STRINGS } from "../../src/lib/copy/deck";
import { EVIDENCE } from "../../src/lib/config/evidence.generated";

/**
 * Task 49 failure-path evidence (SPEC-FE §13/§14, SPEC-BE §9.3): one
 * FIXTURE-labelled PNG per difficult state into `evidence/ui/` — the
 * source material for Tasks 53/60. The fixture server (`SDD_FIXTURES=1`)
 * mints the states its world can reach over HTTP (NVDA ok, TSLA honest
 * CG_STALE_TRADE, the unfunded $500 preview flow); the remaining block
 * families are seeded as pipeline-shaped `BlockedReceipt`s composed with
 * the same deck + detail shapes the real stages emit (the identity gate's
 * evidence manifests admit only NVDA/TSLA, so per-reason scenario assets
 * cannot pass `resolveIdentity`). Every capture is labelled FIXTURE
 * in-frame; the session-state and expiry mutations follow the Task 45
 * retiming precedent and are named per test.
 */

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, "desktop-project evidence only");

const NVDA_OK_QUERY = "asset=NVDA&amountUsd=100&side=buy";
const TSLA_QUERY = "asset=TSLA&amountUsd=100&side=buy";
/** The unfunded-preview scenario: the $500 flow's preflight comes short. */
const NVDA_UNFUNDED_QUERY = "asset=NVDA&amountUsd=500&side=buy";
const UNFUNDED_ACTUAL_USDC = "250000000";
const UNFUNDED_REQUIRED_USDC = "501000000";

/**
 * Completes the receipt stage's assembling choreography instantly (any
 * interaction with the stage skips it — the hero's completeEntrance
 * clears the count mask in the same committed frame) and settles the
 * headline, so captures show the settled composition, never the §15
 * count mask the seeded-inside-window mounts briefly arm.
 */
async function settleEntrance(page: Page): Promise<void> {
  await page.getByRole("heading", { name: "NVDA", level: 1 }).click();
  await expect(page.locator('[data-slot="receipt-headline"]')).toContainText("101.60");
}

/** Fixture amm keys shaped like the recorded pool identifiers. */
const MISSING_POOL_AMM_KEY = "FxtureMissingPoolAmm1111111111111111111111111111111";
const MISSING_FIELD_AMM_KEY = "FxtureMissingFieldAmm111111111111111111111111111111";

async function seedReceiptAndGoto(
  page: Page,
  receipt: StoredReceipt,
  seed: ShellSeed,
  route: string,
): Promise<void> {
  await seedShellState(page, seed);
  await page.goto(route);
}

test.describe("failure-path evidence", () => {
  test("POST /api/preview returns the fixture-backed preview for the minted receiptId", async ({
    page,
  }) => {
    // The Task 45 review carry: the receipt→preview in-memory handoff
    // through the shared fixture-deps instance, proven across the two
    // route modules in one real server process.
    const receipt = await fetchFixtureReceipt(page, NVDA_OK_QUERY);
    expect(receipt.status).toBe("ok");
    const response = await page.request.post("/api/preview", {
      data: { receiptId: receipt.receiptId },
    });
    expect(response.status()).toBe(200);
    const preview = (await response.json()) as {
      status?: string;
      unsignedTx?: string;
      simulation?: { ok?: boolean };
    };
    expect(preview.status).not.toBe("blocked");
    expect(preview.unsignedTx).toBeTruthy();
    expect(preview.simulation?.ok).toBe(true);
  });

  test("unfunded taker renders the FUNDED_TAKER_INSUFFICIENT block with actual/required", async ({
    page,
  }) => {
    // The $500 flow rides its shortfall on the ok receipt (SPEC-BE §7);
    // only the preview flow blocks on it — with the fresh preflight's
    // actual/required balances in the block detail (SPEC-BE §5.7).
    const receipt = await fetchFixtureReceipt(page, NVDA_UNFUNDED_QUERY);
    expect(receipt.status).toBe("ok");
    const preflight = (
      receipt as StoredReceipt & { preflight?: { sufficient?: boolean } }
    ).preflight;
    expect(preflight?.sufficient).toBe(false);

    await seedReceiptAndGoto(
      page,
      receipt,
      {
        selectedAsset: "NVDA",
        amountUsd: 500,
        receiptId: receipt.receiptId,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        receipt,
      },
      "/preview",
    );
    const confirm = page.getByLabel(UI_STRINGS.previewScreen.confirmLabel);
    await expect(confirm).toBeVisible();
    await confirm.check();
    await page
      .getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction })
      .click();

    const blocked = page.locator(
      '[data-slot="blocked-receipt-view"][data-reason="FUNDED_TAKER_INSUFFICIENT"]',
    );
    await expect(blocked).toBeVisible();
    await expect(blocked.getByText("actual USDC (base units)")).toBeVisible();
    await expect(blocked.getByText(UNFUNDED_ACTUAL_USDC)).toBeVisible();
    await expect(blocked.getByText("required USDC (base units)")).toBeVisible();
    await expect(blocked.getByText(UNFUNDED_REQUIRED_USDC)).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/unfunded-taker-preview.png" });
  });

  test("stale trade renders the pipeline-composed CG_STALE_TRADE block", async ({ page }) => {
    // The fixture world's honest TSLA scenario: the route gate fails the
    // 24h trade-evidence window and composes the deck-filled 200 block.
    const blocked = await fetchFixtureReceipt(page, TSLA_QUERY);
    expect(blocked.status).toBe("blocked");
    expect(blocked.reason).toBe("CG_STALE_TRADE");

    await seedReceiptAndGoto(
      page,
      blocked,
      { selectedAsset: "TSLA", amountUsd: 100, receipt: blocked },
      "/receipt",
    );
    const view = page.locator('[data-slot="blocked-receipt-view"]');
    await expect(view).toHaveAttribute("data-reason", "CG_STALE_TRADE");
    // {variant} substitutes from the blocked-copy context (T2 doctrine)…
    await expect(
      view.getByText("No verified TSLAx trade in the last 24 hours on the route's pool."),
    ).toBeVisible();
    // …and the freshness-fail detail renders its counts (no blockTimestamp
    // on this path — honest absence, the T35 carry).
    await expect(view.getByText("failing pool (amm key)")).toBeVisible();
    await expect(view.getByText("qualifying count")).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/stale-trade-block.png" });
  });

  test("a transport outage renders the TransportError state with Retry", async ({ page }) => {
    // §13/§14: transport outages are the honest "did not go through"
    // state — never a domain block (no reason, no deck copy). The route
    // abort simulates the outage; the app's own fetch-failure path (a
    // network TypeError, not the §9 AbortError) sets the flow status to
    // "error" and the analyzing stage renders TransportError.
    await page.route(/\/api\/receipt/, (route) => route.abort("connectionrefused"));
    await page.goto("/amount");
    const error = page.locator('[data-slot="transport-error"]');
    await expect(error).toHaveAttribute("data-state", "transport-error");
    await expect(error).toContainText(UI_STRINGS.transportError.heading);
    await expect(error.getByRole("button", { name: UI_STRINGS.refresh })).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/transport-error.png" });
  });

  test("missing pool renders the CG_ROUTE_POOL_MISMATCH block", async ({ page }) => {
    // Seeded pipeline shape: the route gate maps a 404 pool document to
    // unresolvable (route-gate.ts hop loop), detail = hopIndex/ammKey/
    // status/cause. The fixture identity gate admits only NVDA/TSLA, so
    // this family is seeded, not HTTP-minted (report: composition route).
    const blocked = composeBlockedReceipt(
      "CG_ROUTE_POOL_MISMATCH",
      {
        hopIndex: 0,
        ammKey: MISSING_POOL_AMM_KEY,
        status: 404,
        cause: "pool did not resolve (404)",
      },
      { ticker: "NVDA", variant: "NVDAx" },
    );
    await seedReceiptAndGoto(
      page,
      blocked,
      { selectedAsset: "NVDA", amountUsd: 100, receipt: blocked },
      "/receipt",
    );
    const view = page.locator('[data-slot="blocked-receipt-view"]');
    await expect(view).toHaveAttribute("data-reason", "CG_ROUTE_POOL_MISMATCH");
    await expect(view.getByText(MISSING_POOL_AMM_KEY)).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/missing-pool-block.png" });
  });

  test("missing field renders the CG_POOL_FIELD_MISSING block", async ({ page }) => {
    // Seeded pipeline shape: the route gate's required-field scan naming
    // the exact missing field (route-gate.ts pool_created_at row).
    const blocked = composeBlockedReceipt(
      "CG_POOL_FIELD_MISSING",
      { hopIndex: 0, ammKey: MISSING_FIELD_AMM_KEY, field: "pool_created_at" },
      { ticker: "NVDA", variant: "NVDAx" },
    );
    await seedReceiptAndGoto(
      page,
      blocked,
      { selectedAsset: "NVDA", amountUsd: 100, receipt: blocked },
      "/receipt",
    );
    const view = page.locator('[data-slot="blocked-receipt-view"]');
    await expect(view).toHaveAttribute("data-reason", "CG_POOL_FIELD_MISSING");
    await expect(view.getByText("pool_created_at")).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/missing-field-block.png" });
  });

  test("multiplier conflict renders the MULTIPLIER_CONFLICT block with both values", async ({
    page,
  }) => {
    // Seeded pipeline shape: the dual-source gate's operator diagnostic —
    // both in-force values, reasons, activation times, source links and
    // content hashes (multiplier.ts block()).
    const xstocksObservation = {
      currentMultiplier: "1",
      newMultiplier: null,
      activationDateTime: null,
      reason: null,
    };
    const onchainObservation = { scaledMultiplier: "2" };
    const blocked = composeBlockedReceipt(
      "MULTIPLIER_CONFLICT",
      {
        apiValue: "1",
        onchainValue: "2",
        reason: null,
        activationDateTime: null,
        onchainActivationDateTime: null,
        sources: [
          "public/assets/NVDAx/multiplier?network=Solana",
          "getAccountInfo(mint, jsonParsed)",
        ],
        hashes: {
          api: sha256Of(xstocksObservation),
          onchain: sha256Of(onchainObservation),
        },
        explanation:
          "In-force multipliers disagree: xStocks reports 1, the on-chain Scaled UI config reports 2.",
      },
      { ticker: "NVDA", variant: "NVDAx" },
    );
    await seedReceiptAndGoto(
      page,
      blocked,
      { selectedAsset: "NVDA", amountUsd: 100, receipt: blocked },
      "/receipt",
    );
    const view = page.locator('[data-slot="blocked-receipt-view"]');
    await expect(view).toHaveAttribute("data-reason", "MULTIPLIER_CONFLICT");
    await expect(view.getByText("xStocks multiplier")).toBeVisible();
    await expect(view.getByText("onchain multiplier")).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/multiplier-conflict-block.png" });
  });

  test("onchain paused renders the ONCHAIN_PAUSED block", async ({ page }) => {
    // Seeded pipeline shape: the pause gate's detail — hook state plus the
    // observed slot (onchain.ts paused branch).
    const blocked = composeBlockedReceipt(
      "ONCHAIN_PAUSED",
      { transferHookState: "not_enforced", pausedObservedSlot: 315_000_123 },
      { ticker: "NVDA", variant: "NVDAx" },
    );
    await seedReceiptAndGoto(
      page,
      blocked,
      { selectedAsset: "NVDA", amountUsd: 100, receipt: blocked },
      "/receipt",
    );
    const view = page.locator('[data-slot="blocked-receipt-view"]');
    await expect(view).toHaveAttribute("data-reason", "ONCHAIN_PAUSED");
    // {variant} substitutes; the pause evidence's slot renders verbatim.
    await expect(
      view.getByText("Transfers of NVDAx are paused onchain right now."),
    ).toBeVisible();
    await expect(view.getByText("315000123")).toBeVisible();

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/onchain-paused-block.png" });
  });

  test("the verified Ondo variant renders the NVDAon quote-unavailable card", async ({
    page,
  }) => {
    // The judge path's honest NVDAon branch: identity/terms evidence
    // only — no quote, no Ondo API key. /compare runs the fixture flow
    // itself (the §9 single fetch) and renders the second-issuer card.
    // The card needs a non-empty catalogue admission: both gate results
    // honestly read pass:false until the re-entry regenerates
    // evidence.generated.ts (pnpm gate:result --regenerate), so /compare
    // currently renders the single-issuer statement instead. The skip
    // clears automatically once admission lands — the suite then
    // captures the branch for Task 53/60.
    test.skip(
      EVIDENCE.supportedAssets.length === 0,
      "catalogue admission is empty (gate results pass:false pending re-entry); /compare honestly renders the single-issuer statement until then",
    );
    await page.goto("/compare");
    const badge = page.locator('[data-slot="quote-availability-badge"]');
    await expect(badge).toHaveText(UI_STRINGS.compare.quoteUnavailable);

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/nvdaon-quote-unavailable.png" });
  });

  test("the session pill renders the closed market state", async ({ page }) => {
    // Rendering-time mutation (Task 45 retiming precedent): the fixture
    // world's clock answers a REGULAR session, so the seeded receipt's
    // session state is set to CLOSED to capture the pill's closed row.
    const receipt = await fetchFixtureReceipt(page, NVDA_OK_QUERY);
    expect(receipt.status).toBe("ok");
    if (receipt.session) receipt.session.state = "CLOSED";

    await seedReceiptAndGoto(
      page,
      receipt,
      {
        selectedAsset: "NVDA",
        amountUsd: 100,
        receiptId: receipt.receiptId,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        receipt,
      },
      "/receipt",
    );
    const pill = page.locator('[data-slot="session-pill"]');
    await expect(pill).toHaveAttribute("data-state", "CLOSED");
    await expect(pill).toContainText("Market closed");
    await settleEntrance(page);

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/session-closed.png" });
  });

  test("the stale banner appears with the forward CTA disabled", async ({ page }) => {
    // Seeded 4.5s from expiry (retimed on the receipt itself — the expiry
    // hooks track receipt.expiresAt, the Task 45 retiming seam): the
    // receipt mounts inside the stale window (SPEC-FE §4.4 — banner up,
    // forward CTA disabled, no unattended refetch; the hook latches at
    // mount).
    const receipt = await fetchFixtureReceipt(page, NVDA_OK_QUERY);
    expect(receipt.status).toBe("ok");
    const staleExpiry = new Date(Date.now() + 4_500).toISOString();
    receipt.expiresAt = staleExpiry;

    await seedReceiptAndGoto(
      page,
      receipt,
      {
        selectedAsset: "NVDA",
        amountUsd: 100,
        receiptId: receipt.receiptId,
        expiresAt: staleExpiry,
        receipt,
      },
      "/receipt",
    );
    const banner = page.locator('[data-slot="stale-banner"]');
    await expect(banner).toContainText(UI_STRINGS.staleBanner);
    await expect(
      page.getByRole("button", { name: UI_STRINGS.previewUnsignedTransaction }),
    ).toBeDisabled();
    await settleEntrance(page);

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/stale-banner.png" });
  });

  test("the expired receipt keeps the banner with Refresh as the single action", async ({
    page,
  }) => {
    // Seeded already past expiry (retimed on the receipt itself — the
    // expiry hooks track receipt.expiresAt): the expiry hook starts
    // latched, so no refetch fires — the expired state persists (pinned
    // with a settle wait) and Refresh is the one action.
    const receipt = await fetchFixtureReceipt(page, NVDA_OK_QUERY);
    expect(receipt.status).toBe("ok");
    const pastExpiry = new Date(Date.now() - 1_000).toISOString();
    receipt.expiresAt = pastExpiry;

    await seedReceiptAndGoto(
      page,
      receipt,
      {
        selectedAsset: "NVDA",
        amountUsd: 100,
        receiptId: receipt.receiptId,
        expiresAt: pastExpiry,
        receipt,
      },
      "/receipt",
    );
    const banner = page.locator('[data-slot="stale-banner"]');
    await expect(banner).toContainText(UI_STRINGS.expiredBanner);
    await expect(
      page.getByRole("button", { name: UI_STRINGS.refresh }).first(),
    ).toBeVisible();
    await settleEntrance(page);
    await page.waitForTimeout(2_000);
    await expect(banner).toContainText(UI_STRINGS.expiredBanner);

    await labelFixtureEvidence(page);
    await page.screenshot({ path: "evidence/ui/expired-receipt.png" });
  });
});
