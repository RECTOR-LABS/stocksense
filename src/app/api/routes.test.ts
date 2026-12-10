/**
 * API route handler tests (Task 26): HTTP-level contract over the same fake
 * `Deps` world — query validation errors, transport-to-5xx mapping, the
 * blocked-receipt 200s, and the region header wiring. The Next route files
 * are thin adapters over `handleReceiptRequest`/`handlePreviewRequest`;
 * these tests exercise exactly those handlers, never a network. Every JSON
 * body read parses through the zod boundary the API promises.
 */
import { z } from "zod";
import { describe, expect, it } from "vitest";

import { AmountUsdSchema } from "../../lib/config/env";
import { REGION_PROHIBITED_CODES } from "../../lib/config/region";
import { BLOCKED_REASONS, BlockedReceiptSchema } from "../../lib/contracts/blocked";
import { PreviewResponseSchema } from "../../lib/contracts/preview";
import { ReceiptSchema } from "../../lib/contracts/receipt";
import { COPY_DECK } from "../../lib/copy/blocked-copy";
import { ProviderUnavailableError } from "../../lib/providers/http";
import {
  buildUnsignedTx,
  makeWorld,
  NVDAX_MINT,
  serveDefaultOrders,
  TAKER,
  type World,
} from "../../lib/pipeline/pipeline-fakes";
import { handlePreviewRequest, handleReceiptRequest } from "../../lib/pipeline/receipt-pipeline";
import { loadReceipt } from "../../lib/store/receipt-store";

const ErrorResponse = z.object({ error: z.string() });
const TransportErrorResponse = z.object({
  provider: z.string(),
  status: z.number(),
  errorClass: z.enum(["non_2xx", "transport"]),
  retryAfterMs: z.number().optional(),
});

function receiptRequest(query: string): Request {
  return new Request(`http://localhost:3000/api/receipt?${query}`);
}

function previewRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost:3000/api/preview", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function expectError(res: Response, status: number, error: string): Promise<void> {
  expect(res.status).toBe(status);
  expect(ErrorResponse.parse(await res.json()).error).toBe(error);
}

async function okReceiptId(world: World): Promise<string> {
  const res = await handleReceiptRequest(
    receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
    world.deps,
  );
  expect(res.status).toBe(200);
  const receipt = ReceiptSchema.parse(await res.json());
  return receipt.receiptId;
}

describe("GET /api/receipt — query validation", () => {
  it("rejects a missing asset with 400", async () => {
    const world = makeWorld();
    await expectError(
      await handleReceiptRequest(receiptRequest("amountUsd=100&side=buy"), world.deps),
      400,
      "missing_asset",
    );
  });

  it("rejects side other than buy with 400 unsupported_side", async () => {
    const world = makeWorld();
    await expectError(
      await handleReceiptRequest(receiptRequest("asset=NVDA&amountUsd=100&side=sell"), world.deps),
      400,
      "unsupported_side",
    );
  });

  it("rejects a malformed amountUsd with 400", async () => {
    const world = makeWorld();
    for (const bad of ["abc", "0", "100.123", "-5", "100001"]) {
      expect(AmountUsdSchema.safeParse(bad).success).toBe(false);
      await expectError(
        await handleReceiptRequest(receiptRequest(`asset=NVDA&amountUsd=${bad}`), world.deps),
        400,
        "invalid_amountUsd",
      );
    }
  });

  it("defaults amountUsd to the 100 judge-path default", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    const res = await handleReceiptRequest(receiptRequest("asset=NVDA&side=buy"), world.deps);
    expect(res.status).toBe(200);
    expect(ReceiptSchema.parse(await res.json()).amountUsd).toBe(100);
  });

  it("rejects an explicit taker that differs from the env value with 400", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    await expectError(
      await handleReceiptRequest(
        receiptRequest(
          "asset=NVDA&amountUsd=100&side=buy&taker=AnotherAddr1111111111111111111111111",
        ),
        world.deps,
      ),
      400,
      "taker_mismatch",
    );
  });
});

describe("GET /api/receipt — response mapping", () => {
  it("answers an unadmitted asset with a 200 blocked receipt naming alternatives", async () => {
    const world = makeWorld();
    const res = await handleReceiptRequest(
      receiptRequest("asset=SPY&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(200);
    const blocked = BlockedReceiptSchema.parse(await res.json());
    expect(blocked.reason).toBe("UNSUPPORTED_ASSET");
    expect(Array.isArray(blocked.detail.alternatives)).toBe(true);
    expect(blocked.detail.alternatives).toEqual(["NVDA", "TSLA"]);
    expect(blocked.detail.symbol).toBe("SPY");
  });

  it("maps a solana transport outage to 503 naming the provider", async () => {
    const world = makeWorld();
    world.state.solana.failWith = new ProviderUnavailableError(503, "rpc down");
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(503);
    expect(TransportErrorResponse.parse(await res.json())).toEqual({
      provider: "solana_rpc",
      status: 503,
      errorClass: "non_2xx",
    });
  });

  it("maps an xstocks transport outage to 503 naming the provider", async () => {
    const world = makeWorld();
    world.state.xstocks.failWith = new ProviderUnavailableError(503, "xstocks down");
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(503);
    expect(TransportErrorResponse.parse(await res.json())).toEqual({
      provider: "xstocks",
      status: 503,
      errorClass: "non_2xx",
    });
  });

  it("carries a non-503 upstream status through the 503 detail", async () => {
    const world = makeWorld();
    world.state.xstocks.failWith = new ProviderUnavailableError(403, "forbidden");
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(503);
    expect(TransportErrorResponse.parse(await res.json())).toEqual({
      provider: "xstocks",
      status: 403,
      errorClass: "non_2xx",
    });
  });

  it("classifies a raw transport failure (no HTTP exchange) as status 0", async () => {
    const world = makeWorld();
    world.state.xstocks.failWith = new ProviderUnavailableError(0, "socket hung up");
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(503);
    expect(TransportErrorResponse.parse(await res.json())).toEqual({
      provider: "xstocks",
      status: 0,
      errorClass: "transport",
    });
  });

  it("maps a jupiter transport outage to 503 naming jupiter", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    world.state.orders = [{ body: new ProviderUnavailableError(503, "jupiter down") }];
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(503);
    expect(TransportErrorResponse.parse(await res.json())).toEqual({
      provider: "jupiter",
      status: 503,
      errorClass: "non_2xx",
    });
  });

  it("maps a jupiter queue double-refusal to 503 with retryAfterMs", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    world.state.refusals = [
      { admitted: false, retryAfterMs: 5 },
      { admitted: false, retryAfterMs: 5 },
    ];
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(503);
    expect(TransportErrorResponse.parse(await res.json())).toEqual({
      provider: "jupiter",
      status: 0,
      errorClass: "transport",
      retryAfterMs: 5,
    });
  });

  it("returns the ok receipt as JSON over the fake world", async () => {
    const world = makeWorld();
    serveDefaultOrders(world, NVDAX_MINT);
    const res = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(res.status).toBe(200);
    const receipt = ReceiptSchema.parse(await res.json());
    expect(receipt.premium.allInBuyPremiumPct.value).toBe(1.6);
    expect(receipt.premium.totalCashOutlay.value).toBe(101.6);
  });
});

describe("POST /api/preview — HTTP contract", () => {
  it("refuses without a configured taker: 503 taker_not_configured", async () => {
    const world = makeWorld();
    await expectError(
      await handlePreviewRequest(previewRequest({ receiptId: "rcpt_x" }), world.deps),
      503,
      "taker_not_configured",
    );
  });

  it("rejects a malformed body with 400 and an unknown receipt with 404", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    await expectError(
      await handlePreviewRequest(previewRequest("not json"), world.deps),
      400,
      "invalid_body",
    );
    await expectError(
      await handlePreviewRequest(previewRequest({}), world.deps),
      400,
      "invalid_receiptId",
    );
    await expectError(
      await handlePreviewRequest(previewRequest({ receiptId: "rcpt_absent" }), world.deps),
      404,
      "receipt_not_found",
    );
  });

  it("previews a stored receipt: 200 PreviewResponse with simulation ok", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receiptId = await okReceiptId(world);
    const res = await handlePreviewRequest(previewRequest({ receiptId }), world.deps);
    expect(res.status).toBe(200);
    const body = PreviewResponseSchema.parse(await res.json());
    if ("reason" in body) throw new Error(`expected preview success, blocked: ${body.reason}`);
    expect(body.simulation.ok).toBe(true);
  });

  it("reads the x-region header only when the policy gates, and the receipt stays available", async () => {
    const world = makeWorld({ fundedTaker: TAKER, env: { REGION_POLICY: "gating" } });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receiptId = await okReceiptId(world);

    const preview = await handlePreviewRequest(previewRequest({ receiptId }), world.deps);
    expect(preview.status).toBe(200);
    const previewBody = PreviewResponseSchema.parse(await preview.json());
    if (!("reason" in previewBody)) throw new Error("expected a region-disabled preview");
    expect(previewBody.reason).toBe("REGION_DISABLED");

    // The educational comparison remains available on the same gated world.
    const receipt = await handleReceiptRequest(
      receiptRequest("asset=NVDA&amountUsd=100&side=buy"),
      world.deps,
    );
    expect(receipt.status).toBe(200);
    expect(ReceiptSchema.parse(await receipt.json()).status).toBe("ok");
  });

  it("never reads the region header under the default policy", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receiptId = await okReceiptId(world);
    const res = await handlePreviewRequest(previewRequest({ receiptId }), world.deps);
    expect(res.status).toBe(200);
    const body = PreviewResponseSchema.parse(await res.json());
    if ("reason" in body) throw new Error(`expected preview success, blocked: ${body.reason}`);
    expect(body.simulation.ok).toBe(true);
  });

  it("the stored receipt survives a preview run unchanged", async () => {
    const world = makeWorld({ fundedTaker: TAKER });
    serveDefaultOrders(world, NVDAX_MINT, buildUnsignedTx(NVDAX_MINT, "500000"));
    const receiptId = await okReceiptId(world);
    const before = await loadReceipt(world.deps.kv, receiptId);
    await handlePreviewRequest(previewRequest({ receiptId }), world.deps);
    await expect(loadReceipt(world.deps.kv, receiptId)).resolves.toEqual(before);
  });
});

describe("blocked-copy completeness", () => {
  it("every canonical reason has a deck entry with all three parts", () => {
    expect(Object.keys(COPY_DECK).sort()).toEqual([...BLOCKED_REASONS].sort());
    for (const reason of BLOCKED_REASONS) {
      const deck = COPY_DECK[reason];
      expect(deck.whatFailed.length).toBeGreaterThan(0);
      expect(deck.whyItMatters.length).toBeGreaterThan(0);
      expect(deck.safeNextAction.length).toBeGreaterThan(0);
    }
  });

  it("ships REGION_PROHIBITED_CODES empty until Task 58", () => {
    expect(REGION_PROHIBITED_CODES).toEqual([]);
  });
});
