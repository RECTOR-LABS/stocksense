/**
 * CSP middleware contract (Task 31; SPEC-FE §11).
 *
 * Every route gets a per-request nonce (`crypto.randomUUID()` → base64)
 * and the exact normative policy string from SPEC-FE §11: scripts are
 * self + nonce + strict-dynamic, styles stay `'unsafe-inline'` (Radix
 * writes runtime style attributes), and `connect-src` never widens
 * beyond `'self'`. The policy is forwarded on the request headers (Next
 * 15 documented pattern) so flight scripts receive the nonce, and set on
 * the response for direct loads.
 */
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { buildCsp, config, middleware } from "./middleware";

/** SPEC-FE §11 normative policy with the nonce placeholder left in. */
const SPEC_POLICY =
  "default-src 'self'; script-src 'self' 'nonce-{generated}' 'strict-dynamic'; " +
  "style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; " +
  "base-uri 'self'; form-action 'self'";

function nonceFrom(csp: string): string {
  const match = csp.match(/'nonce-([^']+)'/);
  const nonce = match?.[1];
  if (nonce === undefined) {
    throw new Error(`no nonce in CSP header: ${csp}`);
  }
  return nonce;
}

function runMiddleware(url = "https://stocksense.test/markets"): Response {
  return middleware(new NextRequest(url));
}

describe("buildCsp", () => {
  const nonce = "YjFhNmM3Yy00ZDkxLTQyM2YtOGJlMS00";

  it("binds the nonce into script-src", () => {
    expect(buildCsp(nonce)).toContain(`'nonce-${nonce}'`);
  });

  it("keeps strict-dynamic alongside the nonce", () => {
    expect(buildCsp(nonce)).toContain("'strict-dynamic'");
  });

  it("keeps unsafe-inline styles for Radix runtime style attributes", () => {
    expect(buildCsp(nonce)).toContain("style-src 'self' 'unsafe-inline'");
  });

  it("forbids framing", () => {
    expect(buildCsp(nonce)).toContain("frame-ancestors 'none'");
  });

  it("allows no connect-src entry beyond 'self'", () => {
    const connectSrc = buildCsp(nonce)
      .split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("connect-src "));
    expect(connectSrc).toBe("connect-src 'self'");
  });

  it("is byte-identical to the SPEC-FE §11 policy modulo the nonce", () => {
    expect(buildCsp(nonce)).toBe(SPEC_POLICY.replace("{generated}", nonce));
  });
});

describe("middleware", () => {
  it("mints a different nonce on every request", () => {
    const first = nonceFrom(
      runMiddleware().headers.get("Content-Security-Policy") ?? "",
    );
    const second = nonceFrom(
      runMiddleware().headers.get("Content-Security-Policy") ?? "",
    );
    expect(first).not.toBe(second);
  });

  it("sets Content-Security-Policy on the response", () => {
    const response = runMiddleware();
    const csp = response.headers.get("Content-Security-Policy");
    expect(csp).toBe(buildCsp(nonceFrom(csp ?? "")));
  });

  it("forwards the policy on the request headers so flight scripts get the nonce", () => {
    const response = runMiddleware();
    const csp = response.headers.get("Content-Security-Policy");
    expect(csp).not.toBeNull();
    const forwardedCsp = response.headers.get(
      "x-middleware-request-content-security-policy",
    );
    expect(forwardedCsp).toBe(csp);
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(
      nonceFrom(csp ?? ""),
    );
  });

  it("covers every route with the /:path* matcher", () => {
    expect(config.matcher).toEqual(["/:path*"]);
  });

describe("parked API gate", () => {
  const original = process.env.API_PARKED;

  function run(url: string): Response {
    return middleware(new NextRequest(url));
  }

  it("returns 410 with the parked body for /api/*", async () => {
    delete process.env.API_PARKED;
    const response = run("https://stocksense.test/api/receipt");
    expect(response.status).toBe(410);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual({
      status: "parked",
      reason: "project parked — hackathon wind-down 2026-12-25",
    });
  });

  it("passes page routes through ungated", () => {
    delete process.env.API_PARKED;
    const response = run("https://stocksense.test/");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "script-src",
    );
  });

  it("disables the gate when API_PARKED=0", () => {
    process.env.API_PARKED = "0";
    const response = run("https://stocksense.test/api/preview");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "script-src",
    );
  });

  it("matcher scopes the gate to /api/* within the full-route CSP matcher", () => {
    expect(config.matcher).toEqual(["/:path*"]);
  });

  it("restores API_PARKED after tests", () => {
    if (original === undefined) delete process.env.API_PARKED;
    else process.env.API_PARKED = original;
    expect(process.env.API_PARKED).toBe(original);
  });
});
});
