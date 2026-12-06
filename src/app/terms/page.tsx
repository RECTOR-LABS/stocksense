import { TermsRouteFallback } from "@/components/terms/terms-dialog";

/**
 * `/terms` must render per request so the middleware nonce reaches every
 * served script tag (SPEC-FE §11: `strict-dynamic` CSP makes prerendered,
 * nonce-less script tags fail hydration on direct loads).
 */
export const dynamic = "force-dynamic";

/** Route fallback for `/terms` (SPEC-FE §2 route 7: "modal or route"). */
export default function TermsRoute() {
  return <TermsRouteFallback />;
}
