import { expect, test, type Page } from "@playwright/test";

import { fetchFixtureReceipt, seedShellState, type StoredReceipt } from "./helpers";

/**
 * Task 49 CSP route sweep (SPEC-FE §11, normative): every document route
 * serves the exact §11 policy with a per-request nonce (src/middleware.ts,
 * Task 31), rendered pages carry zero `on*=` handler attributes, and a
 * popper-positioned element (Radix Tooltip over a numeric field's inline
 * styles) still lands at real coordinates — the `style-src
 * 'unsafe-inline'` regression check (Radix writes runtime style
 * attributes; that allowance is required, never hardened away).
 */

const ROUTES = ["/", "/compare", "/amount", "/risks", "/receipt", "/preview"] as const;

/** The §11 policy with the nonce slot: buildCsp's output shape. */
function expectedPolicy(nonce: string): string {
  return `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;
}

function nonceOf(csp: string): string {
  const match = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp);
  return match?.[1] ?? "";
}

test.describe("CSP route sweep", () => {
  for (const route of ROUTES) {
    test(`${route} serves the exact §11 policy with a per-request nonce`, async ({
      page,
    }) => {
      const response = await page.goto(route);
      expect(response, route).not.toBeNull();
      const csp = response?.headers()["content-security-policy"];
      expect(csp, `${route} CSP header present and non-empty`).toBeTruthy();
      const nonce = nonceOf(csp ?? "");
      expect(nonce, `${route} nonce present`).not.toBe("");
      expect(csp).toBe(expectedPolicy(nonce));
      // The nonce must reach the served script tags (strict-dynamic
      // makes nonce-less prerendered scripts fail hydration). Checked on
      // the served bytes: the browser strips nonce content attributes
      // from the parsed DOM, so the live tree cannot show them.
      const body = await response!.text();
      const servedNonces = [...body.matchAll(/<script[^>]*\bnonce="([^"]+)"/g)].map(
        (match) => match[1],
      );
      expect(
        servedNonces.length,
        `${route} served script tags carry nonce attributes`,
      ).toBeGreaterThan(0);
      expect(
        servedNonces.every((served) => served === nonce),
        `${route} served scripts carry the response nonce`,
      ).toBe(true);
    });
  }

  test("the / nonce differs between two consecutive loads", async ({ page }) => {
    const first = nonceOf((await page.goto("/"))?.headers()["content-security-policy"] ?? "");
    const second = nonceOf((await page.goto("/"))?.headers()["content-security-policy"] ?? "");
    expect(first).not.toBe("");
    expect(second).not.toBe("");
    expect(second, "per-request nonce rotates").not.toBe(first);
  });

  test("no route renders an on*= handler attribute", async ({ page }) => {
    for (const route of ROUTES) {
      await page.goto(route);
      const offenders = await page.evaluate(() => {
        const found: string[] = [];
        for (const element of document.querySelectorAll("*")) {
          for (const attribute of element.getAttributeNames()) {
            if (/^on/i.test(attribute)) found.push(`${element.tagName}[${attribute}]`);
          }
        }
        return found;
      });
      expect(offenders, `${route} inline handlers`).toEqual([]);
    }
  });

  test("a popper-positioned tooltip renders at non-zero coordinates under the policy", async ({
    page,
  }) => {
    // The stored receipt renders numeric fields; their Radix Tooltip
    // positions through runtime style attributes. A CSP that stripped
    // inline styles would leave the popper degenerate (zero-size or
    // pinned at the origin).
    const receipt = (await fetchFixtureReceipt(
      page,
      "asset=NVDA&amountUsd=100&side=buy",
    )) as StoredReceipt;
    expect(receipt.status).toBe("ok");
    await seedShellState(page, {
      selectedAsset: "NVDA",
      amountUsd: 100,
      receiptId: receipt.receiptId,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      receipt,
    });
    await page.goto("/receipt");
    const trigger = page.locator('[data-slot="numeric-field-meta"]').first();
    await expect(trigger).toBeVisible();
    await trigger.hover();
    const content = page.locator('[data-slot="tooltip-content"]');
    await expect(content).toBeVisible();
    const box = await content.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width, "popper has real width").toBeGreaterThan(0);
    expect(box!.height, "popper has real height").toBeGreaterThan(0);
    expect(box!.x !== 0 || box!.y !== 0, "popper is positioned, not pinned at origin").toBe(
      true,
    );
  });

  test("the receipt API route carries the CSP header", async ({ request }) => {
    const response = await request.get("/api/receipt?asset=NVDA&amountUsd=100&side=buy");
    expect(response.ok()).toBeTruthy();
    const csp = response.headers()["content-security-policy"];
    expect(csp, "API CSP header present and non-empty").toBeTruthy();
    expect(csp).toBe(expectedPolicy(nonceOf(csp ?? "")));
  });
});
