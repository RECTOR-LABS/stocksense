import { RisksScreen } from "@/components/risks/risk-groups";

/**
 * `/risks` must render per request so the middleware nonce reaches every
 * served script tag (SPEC-FE §11: `strict-dynamic` CSP makes prerendered,
 * nonce-less script tags fail hydration on direct loads).
 */
export const dynamic = "force-dynamic";

/** Route entry for `/risks` (SPEC-FE §2 route 4). */
export default function RisksRoute() {
  return <RisksScreen />;
}
