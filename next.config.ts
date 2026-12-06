import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The reference-semantics loader (src/lib/config/reference-semantics.ts)
  // fs-reads config/reference-semantics.json from process.cwd() at request
  // time — a string-only path Next's file tracing cannot see. Trace it into
  // every API serverless bundle or production silently degrades to null
  // semantics => STALE_REFERENCE (T10 review carry, Task 15).
  outputFileTracingIncludes: {
    "/api/receipt": ["./config/reference-semantics.json"],
    "/api/preview": ["./config/reference-semantics.json"],
  },
};

export default nextConfig;
