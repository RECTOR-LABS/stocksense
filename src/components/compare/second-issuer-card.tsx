"use client";

import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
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
export function SecondIssuerCard({ identity }: { identity: SecondIssuerIdentity }) {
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
      <p className="max-w-prose text-sm leading-relaxed text-content-default">
        {UI_STRINGS.nvdaonQuoteUnavailable}
      </p>
      <div className="mt-auto flex flex-col gap-2">
        <Button asChild>
          <a href={identity.docsUrl} target="_blank" rel="noopener noreferrer">
            {UI_STRINGS.openIssuerApp}
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={identity.docsUrl} target="_blank" rel="noopener noreferrer">
            {UI_STRINGS.reviewIssuerTerms}
          </a>
        </Button>
        <Drawer>
          <DrawerTrigger asChild>
            <Button type="button" variant="outline">
              {UI_STRINGS.compare.detail}
            </Button>
          </DrawerTrigger>
          <DrawerContent>
            <div className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4 pb-8">
              <DrawerTitle className="text-base font-semibold text-content-emphasis">
                {UI_STRINGS.compare.detail}
              </DrawerTitle>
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
            </div>
          </DrawerContent>
        </Drawer>
      </div>
    </div>
  );
}
