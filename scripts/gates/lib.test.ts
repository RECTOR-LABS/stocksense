import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { GateHttpError, boundedBackoffFetch, checkpointNow, redact, writeEvidence } from "./lib";

const SECRET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // 44-char base58
const MINT = "So11111111111111111111111111111111111111112"; // 44-char base58
const PUBLIC_ADDRESS = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"; // 44-char base58
const REDACTED = "[REDACTED]";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("writeEvidence", () => {
  it("writes pretty JSON under the dir opt with a UTC-dated filename and returns the path", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T03:30:00Z"));
    const dir = await mkdtemp(join(tmpdir(), "stocksense-gates-"));
    try {
      const path = await writeEvidence("lib-test", { ok: true }, { dir });
      expect(path).toBe(join(dir, "lib-test-2026-12-05.json"));
      await expect(readFile(path, "utf8")).resolves.toBe('{\n  "ok": true\n}\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("boundedBackoffFetch", () => {
  it("retries 429s and succeeds on attempt 3", async () => {
    const fetchStub = vi.fn(async (input: string | URL) => {
      void input;
      if (fetchStub.mock.calls.length < 3) {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchStub);

    const res = await boundedBackoffFetch("https://example.test/api", undefined, { baseMs: 1 });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(fetchStub).toHaveBeenCalledTimes(3);
  });

  it("throws GateHttpError with status 429 after exactly 3 attempts", async () => {
    const fetchStub = vi.fn(async () => new Response("rate limited", { status: 429 }));
    vi.stubGlobal("fetch", fetchStub);

    const error: unknown = await boundedBackoffFetch("https://example.test/api", undefined, {
      attempts: 3,
      baseMs: 1,
    }).then(
      () => null,
      (err) => err,
    );

    expect(error).toBeInstanceOf(GateHttpError);
    expect((error as GateHttpError).status).toBe(429);
    expect((error as GateHttpError).body).toBe("rate limited");
    expect(fetchStub).toHaveBeenCalledTimes(3);
  });

  it("backs off exponentially between attempts", async () => {
    vi.useFakeTimers();
    const fetchStub = vi.fn(async () => new Response("slow down", { status: 429 }));
    vi.stubGlobal("fetch", fetchStub);

    const pending = boundedBackoffFetch("https://example.test/api", undefined, {
      attempts: 3,
      baseMs: 100,
    });

    const rejected = expect(pending).rejects.toBeInstanceOf(GateHttpError);

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100); // first sleep: baseMs * 2^0
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(200); // second sleep: baseMs * 2^1
    expect(fetchStub).toHaveBeenCalledTimes(3);

    await rejected;
  });

  it("retries network errors and rethrows the last one after the cap", async () => {
    const fetchStub = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchStub);

    await expect(
      boundedBackoffFetch("https://example.test/api", undefined, { attempts: 2, baseMs: 1 }),
    ).rejects.toThrow("fetch failed");
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it("fails fast on non-retryable 4xx without retrying", async () => {
    const fetchStub = vi.fn(async () => new Response("missing", { status: 404 }));
    vi.stubGlobal("fetch", fetchStub);

    const error: unknown = await boundedBackoffFetch("https://example.test/api", undefined, {
      attempts: 3,
      baseMs: 1,
    }).then(
      () => null,
      (err) => err,
    );

    expect(error).toBeInstanceOf(GateHttpError);
    expect((error as GateHttpError).status).toBe(404);
    expect((error as GateHttpError).body).toBe("missing");
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });
});

describe("redact", () => {
  it("replaces base58 strings but keeps mint/pool/ammKey and public-address keys", () => {
    const input = {
      a: SECRET,
      mint: MINT,
      pool: MINT,
      ammKey: MINT,
      payerPublicAddress: PUBLIC_ADDRESS,
      TARGET_PUBLIC_ADDRESS: PUBLIC_ADDRESS,
      note: "x",
      nested: { outputMint: MINT, secret2: PUBLIC_ADDRESS },
      list: [PUBLIC_ADDRESS, "plain"],
    };

    expect(redact(input)).toEqual({
      a: REDACTED,
      mint: MINT,
      pool: MINT,
      ammKey: MINT,
      payerPublicAddress: PUBLIC_ADDRESS,
      TARGET_PUBLIC_ADDRESS: PUBLIC_ADDRESS,
      note: "x",
      nested: { outputMint: REDACTED, secret2: REDACTED },
      list: [REDACTED, "plain"],
    });
    expect(input.a).toBe(SECRET); // deep clone: caller's object is untouched
  });

  it("leaves base58 strings outside the 32-44 char range untouched", () => {
    expect(redact({ short: "a".repeat(31), long: "a".repeat(45), exact: "b".repeat(32) })).toEqual({
      short: "a".repeat(31),
      long: "a".repeat(45),
      exact: REDACTED,
    });
  });
});

describe("checkpointNow", () => {
  it("returns the UTC timestamp and the New York timestamp (standard time)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T03:30:00Z"));
    expect(checkpointNow()).toEqual({
      nowUtc: "2026-12-05T03:30:00.000Z",
      nowEt: "2026-12-04T22:30:00-05:00",
    });
  });

  it("returns the New York timestamp with DST offset (daylight time)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-15T03:30:00Z"));
    expect(checkpointNow()).toEqual({
      nowUtc: "2026-07-15T03:30:00.000Z",
      nowEt: "2026-07-14T23:30:00-04:00",
    });
  });
});
