"use client";

import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { TermsDialog } from "@/components/terms/terms-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DetailSurface } from "@/components/ui/detail-surface";
import { UI_STRINGS } from "@/lib/copy/deck";

/**
 * Verified second-issuer identity (SPEC-BE §2.3): read from the generated
 * evidence manifests by the route (ondoVariantId is the verification of
 * record, written only by the Day-1 gates) and passed down as plain data.
 */
export interface SecondIssuerIdentity {
  issuerName: string;
  symbol: string;
  docsUrl: string;
  issuerId?: string;
}

/**
 * The second-issuer identity/terms card (SPEC-UIUX §3.2, asset-generic):
 * verified identity and the exact NVDAon-branch quote-unavailable copy.
 * This is a designed success moment — same entrance animation and card
 * anatomy as the verified card, no error styling, no premium, no impact,
 * no price, no preview affordance; the issuer-app link is the only
 * forward action.
 */
export function SecondIssuerCard({
  identity,
  symbol,
}: {
  identity: SecondIssuerIdentity;
  /** The selected catalogue symbol — the evidence-manifest lookup key. */
  symbol: string;
}) {
  return (
    <div
      data-slot="issuer-card"
      data-variant="unavailable"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6 motion-safe:animate-fade-in-blur"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-2xl font-semibold text-content-emphasis">
          {identity.symbol}
        </span>
        <DataSourceBadge provider="ondo" />
      </div>
      <p className="text-sm font-medium text-content-emphasis">
        {identity.issuerName}
      </p>
      <Badge
        variant="outline"
        data-slot="quote-availability-badge"
        className="w-fit px-2 text-xs text-content-subtle"
      >
        {UI_STRINGS.compare.quoteUnavailable}
      </Badge>
      <p className="max-w-prose text-sm leading-relaxed text-content-default">
        {UI_STRINGS.nvdaonQuoteUnavailable}
      </p>
      <div className="mt-auto flex flex-col gap-2">
        <Button asChild>
          <a href={identity.docsUrl} target="_blank" rel="noopener noreferrer">
            {UI_STRINGS.openIssuerApp}
          </a>
        </Button>
        <TermsDialog symbol={symbol} />
        <DetailSurface
          trigger={
            <Button type="button" variant="outline">
              {UI_STRINGS.compare.issuerDetail}
            </Button>
          }
          title={UI_STRINGS.compare.issuerDetail}
        >
          <div className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
            {identity.issuerId ? (
              <span className="font-mono text-xs break-all text-content-default">
                {identity.issuerId}
              </span>
            ) : null}
            <span className="font-mono text-xs break-all text-content-default">
              {identity.docsUrl}
            </span>
          </div>
        </DetailSurface>
      </div>
    </div>
  );
}
