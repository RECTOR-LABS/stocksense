import { PreviewScreen } from "@/components/preview/preflight-phases";

/**
 * `/preview` must render per request so the middleware nonce reaches every
 * served script tag (SPEC-FE §11: `strict-dynamic` CSP makes prerendered,
 * nonce-less script tags fail hydration on direct loads).
 */
export const dynamic = "force-dynamic";

/** Route entry for `/preview` (SPEC-FE §2 route 6). */
export default function PreviewRoute() {
  return <PreviewScreen />;
}
