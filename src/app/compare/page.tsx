import { CompareScreen } from "@/components/compare/compare-screen";
import type { SecondIssuerIdentity } from "@/components/compare/second-issuer-card";
import { loadSupportedAssets } from "@/lib/config/catalogue";
import { EVIDENCE } from "@/lib/config/evidence.generated";
import { UI_STRINGS } from "@/lib/copy/deck";

/**
 * The compare route reads the admitted catalogue per request (env +
 * committed evidence, SPEC-BE §2.3); CI builds run with no secrets, so
 * the route is never prerendered and `loadSupportedAssets` only ever
 * executes on a configured server.
 */
export const dynamic = "force-dynamic";

/**
 * Verified second-issuer identity per symbol, from the generated evidence
 * manifests: `ondoVariantId` presence is the verification of record —
 * written only by the Day-1 gates. Identity without a docs URL never
 * renders (the card's only forward action is the issuer-docs link), so it
 * falls through to the single-issuer state.
 */
function secondIssuerIdentity(symbol: string): SecondIssuerIdentity | null {
  const manifest = EVIDENCE.manifests[symbol.toLowerCase()];
  const docsUrl = manifest?.issuerDocs.ondoDocsUrl;
  if (!manifest?.ondoVariantId || docsUrl === undefined) return null;
  return {
    issuerName: UI_STRINGS.providerNames.ondo,
    symbol: manifest.ondoSymbol ?? manifest.ondoVariantId,
    docsUrl,
    issuerId: manifest.issuerIds.ondoId,
  };
}

/** Route entry for `/compare` (SPEC-FE §2 route 2). */
export default function CompareRoute() {
  const assets = loadSupportedAssets();
  const secondIssuers: Record<string, SecondIssuerIdentity> = {};
  for (const asset of assets) {
    const identity = secondIssuerIdentity(asset.symbol);
    if (identity) secondIssuers[asset.symbol] = identity;
  }
  return <CompareScreen assets={assets} secondIssuers={secondIssuers} />;
}
