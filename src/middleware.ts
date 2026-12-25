/**
 * Per-request nonce CSP middleware (Task 31; SPEC-FE §11, normative).
 *
 * Every route gets the exact §11 policy with a fresh per-request nonce:
 * scripts are self + nonce + strict-dynamic, styles stay 'unsafe-inline'
 * (Radix writes runtime style attributes — never harden this away), and
 * `connect-src` never widens beyond 'self'. The policy is forwarded on
 * the request headers (Next 15 documented pattern) so flight scripts
 * receive the nonce, and set on the response for direct document loads.
 */
import { NextResponse, type NextRequest } from "next/server";

export function buildCsp(nonce: string): string {
  return `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;
}

export function middleware(request: NextRequest) {
  // Parked gate: /api/* short-circuits here, before any route handler,
  // provider, RPC, or KV call. API_PARKED=0 re-enables APIs.
  if (
    request.nextUrl.pathname.startsWith("/api/") &&
    process.env.API_PARKED !== "0"
  ) {
    return NextResponse.json(
      {
        status: "parked",
        reason: "project parked — hackathon wind-down 2026-12-25",
      },
      { status: 410 },
    );
  }


  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}


export const config = {
  matcher: ["/:path*"],
};
