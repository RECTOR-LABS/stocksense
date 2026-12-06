import { AmountForm } from "@/components/amount/amount-form";

/**
 * `/amount` must render per request so the middleware nonce reaches every
 * served script tag (SPEC-FE §11: `strict-dynamic` CSP makes prerendered,
 * nonce-less script tags fail hydration on direct loads).
 */
export const dynamic = "force-dynamic";

/** Route entry for `/amount` (SPEC-FE §2 route 3). */
export default function AmountRoute() {
  return <AmountForm />;
}
