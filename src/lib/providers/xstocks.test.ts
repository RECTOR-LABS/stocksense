import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderUnavailableError } from "./http";
import { createXstocksClient } from "./xstocks";

const FIXTURE_DIR = join("fixtures", "providers", "xstocks");
const BASE = "https://xstocks.fixture.test/api/v2";

interface Route {
  file?: string;
  body?: unknown;
  status?: number;
}

/** Named contract for the fixture-serving fetch stub: a vitest mock of `fetch`. */
interface FetchStub {
  (input: string | URL | Request): Promise<Response>;
  mock: { calls: Array<[input: string, init?: RequestInit]> };
}

/**
 * Longest-prefix routes first: `/multiplier` also matches the history path,
 * so the history needle must be tried before the plain multiplier needle.
 */
const ALL_ROUTES: Record<string, Route> = {
  "/multiplier/history": { file: "multiplier-history.json" },
  "/multiplier": { file: "multiplier.json" },
  "/system/status": { file: "status.json" },
};

function fixtureFetch(routes: Record<string, Route>): FetchStub {
  return vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    for (const [needle, route] of Object.entries(routes)) {
      if (!path.includes(needle)) continue;
      if (route.status !== undefined) {
        return new Response(JSON.stringify(route.body ?? { error: "provider error" }), {
          status: route.status,
        });
      }
      const body =
        route.body !== undefined
          ? JSON.stringify(route.body)
          : await readFile(join(FIXTURE_DIR, route.file ?? ""), "utf8");
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: `no fixture route for ${path}` }), { status: 404 });
  }) as unknown as FetchStub;
}

function makeClient(fetchStub: FetchStub) {
  return createXstocksClient({
    base: BASE,
    fetchImpl: fetchStub as unknown as typeof fetch,
    backoff: { attempts: 1 },
  });
}

function calledUrls(fetchStub: FetchStub): string[] {
  return fetchStub.mock.calls.map((call) => call[0] as string);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createXstocksClient ss-20 request contract", () => {
  it("getMultiplier sends the exact case-sensitive ?network=Solana query", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    await client.getMultiplier("NVDAx");

    expect(fetchStub.mock.calls).toHaveLength(1);
    const url = calledUrls(fetchStub)[0] as string;
    expect(url).toBe(`${BASE}/public/assets/NVDAx/multiplier?network=Solana`);
    expect(url.endsWith("?network=Solana")).toBe(true);
    expect(url.includes("network=solana")).toBe(false);
    expect(new URL(url).searchParams.get("network")).toBe("Solana");
    const init = fetchStub.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toEqual({ accept: "application/json" });
  });

  it("getMultiplierHistory sends the exact case-sensitive ?network=Solana query", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    await client.getMultiplierHistory("NVDAx");

    expect(fetchStub.mock.calls).toHaveLength(1);
    const url = calledUrls(fetchStub)[0] as string;
    expect(url).toBe(`${BASE}/public/assets/NVDAx/multiplier/history?network=Solana`);
    expect(url.endsWith("?network=Solana")).toBe(true);
    expect(url.includes("network=solana")).toBe(false);
    expect(new URL(url).searchParams.get("network")).toBe("Solana");
  });

  it("getIssuerStatus sends no query string at all", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    await client.getIssuerStatus("NVDAx");

    expect(fetchStub.mock.calls).toHaveLength(1);
    const url = calledUrls(fetchStub)[0] as string;
    expect(url).toBe(`${BASE}/public/system/status/NVDAx`);
    expect(url.includes("?")).toBe(false);
    expect(new URL(url).searchParams.get("network")).toBeNull();
  });

  it("normalizes raw CoinGecko symbol casing at the boundary (nvdax in, NVDAx out)", async () => {
    // The 503 root cause pin: CoinGecko's token.symbol is lower-case
    // ("nvdax", identity.test.ts), the xstocks paths are case-sensitive
    // TICKER + lower-case x. Every method must request the upper-cased
    // symbol, and the issuer-status echo must match the normalized form.
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    await client.getMultiplier("nvdax");
    await client.getMultiplierHistory("nvdax");
    const status = await client.getIssuerStatus("nvdax");

    const urls = calledUrls(fetchStub);
    expect(urls[0]).toBe(`${BASE}/public/assets/NVDAx/multiplier?network=Solana`);
    expect(urls[1]).toBe(`${BASE}/public/assets/NVDAx/multiplier/history?network=Solana`);
    expect(urls[2]).toBe(`${BASE}/public/system/status/NVDAx`);
    expect(status.isMarketTradingHalted).toBe(false);
  });

  it("getMultiplier fails closed on a 404 instead of resolving a bare null", async () => {
    const fetchStub = fixtureFetch({ "/multiplier": { status: 404 } });
    const client = makeClient(fetchStub);

    await expect(client.getMultiplier("NVDAx")).rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});

describe("createXstocksClient fixture parsing", () => {
  it("multiplier fixture (observed no-event NVDAx state) resolves the evidence-shaped record", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const result = await client.getMultiplier("NVDAx");

    expect(result).toEqual({
      currentMultiplier: "1.0028200945446666",
      newMultiplier: null,
      activationDateTime: null,
      reason: null,
    });
  });

  it("getMultiplier parses a pending event into string multipliers and ISO activation", async () => {
    const fetchStub = fixtureFetch({
      "/multiplier": {
        body: {
          currentMultiplier: 1.001701196801074,
          newMultiplier: 1.0028200945446666,
          activationDateTime: 1796430600000,
          reason: "Dividend",
        },
      },
    });
    const client = makeClient(fetchStub);

    const result = await client.getMultiplier("NVDAx");

    expect(result).toEqual({
      currentMultiplier: "1.001701196801074",
      newMultiplier: "1.0028200945446666",
      activationDateTime: "2026-12-05T00:30:00.000Z",
      reason: "Dividend",
    });
  });

  it("getMultiplier rejects an unknown reason without inventing an enum value", async () => {
    const fetchStub = fixtureFetch({
      "/multiplier": {
        body: {
          currentMultiplier: 1,
          newMultiplier: 2,
          activationDateTime: 1796430600000,
          reason: "Other",
        },
      },
    });
    const client = makeClient(fetchStub);

    await expect(client.getMultiplier("NVDAx")).rejects.toThrow(
      /unexpected xstocks multiplier response shape/,
    );
  });

  it("multiplier-history fixture parses into string multiplier rows", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const rows = await client.getMultiplierHistory("NVDAx");

    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({
      reason: "Dividend",
      multiplier: "1.0028200945446666",
      previousMultiplier: "1.001701196801074",
      activationDateTime: "2026-12-02T01:30:00.000Z",
    });
    expect(rows[5]).toEqual({
      reason: "Dividend",
      multiplier: "1.00003086642674",
      previousMultiplier: "1",
      activationDateTime: "2025-10-02T23:55:00.000Z",
    });
  });

  it("getMultiplierHistory rejects an unknown reason in a history node", async () => {
    const fetchStub = fixtureFetch({
      "/multiplier/history": {
        body: {
          page: { currentPage: 0, hasNextPage: false },
          nodes: [
            {
              id: "fixture-node",
              reason: "Other",
              multiplier: 1.5,
              previousMultiplier: 1,
              activationDateTime: "2026-12-02T01:30:00.000Z",
            },
          ],
        },
      },
    });
    const client = makeClient(fetchStub);

    await expect(client.getMultiplierHistory("NVDAx")).rejects.toThrow(
      /unexpected xstocks multiplier history response shape/,
    );
  });

  it("status fixture parses the issuer status shape", async () => {
    const fetchStub = fixtureFetch(ALL_ROUTES);
    const client = makeClient(fetchStub);

    const status = await client.getIssuerStatus("NVDAx");

    expect(status).toEqual({
      isMarketTradingHalted: false,
      isAtomicTradingHalted: false,
      allowedOperations: ["Issuance", "Redemption", "Bridge"],
    });
  });

  it("getIssuerStatus rejects a response whose symbol does not match the request", async () => {
    const fetchStub = fixtureFetch({
      "/system/status": {
        body: {
          symbol: "TSLAx",
          isMarketTradingHalted: false,
          isAtomicTradingHalted: false,
          allowedOperations: ["Issuance"],
        },
      },
    });
    const client = makeClient(fetchStub);

    await expect(client.getIssuerStatus("NVDAx")).rejects.toThrow(/symbol mismatch/);
  });
});
