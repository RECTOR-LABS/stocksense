import { ReceiptScreen } from "@/components/receipt/receipt-hero";

/**
 * `/receipt` must render per request so the middleware nonce reaches every
 * served script tag (SPEC-FE §11: `strict-dynamic` CSP makes prerendered,
 * nonce-less script tags fail hydration on direct loads).
 */
export const dynamic = "force-dynamic";

/** Route entry for `/receipt` (SPEC-FE §2 route 5). */
export default function ReceiptRoute() {
  return <ReceiptScreen />;
}
