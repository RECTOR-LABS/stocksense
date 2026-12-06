"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { NumericField } from "@/components/numeric/numeric-field";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Kbd } from "@/components/ui/kbd";
import type { Receipt } from "@/lib/contracts/receipt";
import { UI_STRINGS } from "@/lib/copy/deck";

/** Timestamps in America/New_York (SPEC-UIUX §6); UTC lives in the receipt fields. */
const ET_TIMESTAMP = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  dateStyle: "medium",
  timeStyle: "short",
});

const USD_AMOUNT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/**
 * Custom mint copy control (Task 37): the full mint as a Kbd chip beside an
 * icon button; the icon swaps to a check for two seconds after a successful
 * write. Clipboard feedback never replaces the mint text itself.
 */
function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      type="button"
      variant="outline"
      size="icon-xs"
      aria-label={UI_STRINGS.compare.copyMint}
      onClick={() => {
        // A rejected write (e.g. permission denied) keeps the state
        // uncopied instead of surfacing an unhandled rejection.
        navigator.clipboard
          ?.writeText(value)
          .then(() => setCopied(true))
          .catch(() => undefined);
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </Button>
  );
}

/**
 * One labelled card row (SPEC-UIUX §6 progressive disclosure): label left,
 * value right. Provider-derived figures carry `data-slot="provider-figure"`
 * — the attribution badge must be adjacent inside (SPEC-UIUX §7, enforced
 * by the component scan in compare.test.tsx).
 */
function CardRow({
  label,
  figure,
  children,
}: {
  label: string;
  figure?: "provider";
  children: ReactNode;
}) {
  return (
    <div
      className="flex items-baseline justify-between gap-4"
      data-slot={figure === "provider" ? "provider-figure" : undefined}
    >
      <dt className="shrink-0 text-content-subtle">{label}</dt>
      <dd className="flex min-w-0 flex-col items-end gap-0.5 text-right">
        {children}
      </dd>
    </div>
  );
}

export interface IssuerCardProps {
  receipt: Receipt;
  onCompareQuote: () => void;
}

/**
 * The verified xStocks-variant full card (SPEC-FE §2 route 2, SPEC-UIUX
 * §3.1 step 2): issuer and product identity, settlement token, full mint
 * with the copy control, raw symbol plus displayed share-equivalent units,
 * tokenized-market price/liquidity context with attribution badges, last
 * trade, multiplier treatment, redemption route, transfer/delegate
 * restrictions, the issuer-doc link, and the neutral "Compare quote"
 * action — never a best-issuer ranking. Pool route evidence collapses
 * behind the detail drawer.
 */
export function IssuerCard({ receipt, onCompareQuote }: IssuerCardProps) {
  const fields = UI_STRINGS.compare;
  const { variant, quote, onchain } = receipt;
  const hop = receipt.routeHops[0];
  const pendingMultiplier =
    receipt.multiplier.api.newMultiplier !== null &&
    receipt.multiplier.api.activationDateTime !== null
      ? [
          receipt.multiplier.api.newMultiplier,
          receipt.multiplier.api.reason,
          ET_TIMESTAMP.format(
            new Date(receipt.multiplier.api.activationDateTime),
          ),
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  return (
    <div
      data-slot="issuer-card"
      data-variant="verified"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6 motion-safe:animate-fade-in-blur"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-2xl font-semibold text-content-emphasis">
          {variant.rawSymbol}
        </span>
        <span className="text-sm text-content-subtle">
          {variant.issuer.name}
        </span>
      </div>

      <dl className="flex flex-col gap-3 text-sm">
        <CardRow label={fields.settlementToken}>
          <span className="text-content-default">
            {hop.pool.quoteTokenSymbol}
          </span>
        </CardRow>
        <CardRow label={fields.displayedUnits}>
          <span className="flex items-center gap-1.5">
            <span className="tabular-nums text-content-default">
              {quote.outAmountDisplay} {variant.rawSymbol}
            </span>
            <span
              data-slot="app-calculated-tag"
              className="rounded-full border border-border px-1.5 text-[10px] leading-4 text-content-subtle"
            >
              {UI_STRINGS.appCalculatedTag}
            </span>
          </span>
        </CardRow>
        <CardRow label={fields.marketContext} figure="provider">
          <NumericField
            field={quote.price}
            label={`${variant.rawSymbol} tokenized-market price`}
            kind="provider"
          />
        </CardRow>
        <CardRow label={fields.liquidity} figure="provider">
          <span className="flex items-center gap-1.5">
            <span className="tabular-nums text-content-default">
              {USD_AMOUNT.format(hop.requiredFields.reserveInUsd)}
            </span>
            <DataSourceBadge provider="coingecko" />
          </span>
        </CardRow>
        {hop.tradeEvidence ? (
          <CardRow label={fields.lastTrade} figure="provider">
            <span className="flex items-center gap-1.5">
              <span className="tabular-nums text-content-default">
                {ET_TIMESTAMP.format(new Date(hop.tradeEvidence.blockTimestamp))}
              </span>
              <DataSourceBadge provider="coingecko" />
            </span>
          </CardRow>
        ) : null}
        <CardRow label={fields.multiplierTreatment} figure="provider">
          <span className="flex items-center gap-1.5">
            <span className="tabular-nums text-content-default">
              {receipt.multiplier.api.currentMultiplier}
            </span>
            <DataSourceBadge provider="xstocks" />
          </span>
          {pendingMultiplier ? (
            <span className="tabular-nums text-xs text-content-subtle">
              {pendingMultiplier}
            </span>
          ) : null}
        </CardRow>
        <CardRow label={fields.redemptionRoute}>
          <span className="text-content-default">
            {onchain.issuer.allowedOperations.length > 0
              ? onchain.issuer.allowedOperations.join(" · ")
              : "—"}
          </span>
        </CardRow>
        <CardRow label={fields.restrictions}>
          <span className="flex items-center gap-1.5 text-content-default">
            <span>{onchain.transferHookState}</span>
            {onchain.transferHookProgramId ? (
              <span className="font-mono text-xs break-all">
                {onchain.transferHookProgramId}
              </span>
            ) : null}
          </span>
        </CardRow>
      </dl>

      <div className="flex items-center gap-1.5">
        <Kbd className="max-w-[24ch] truncate font-mono text-[11px]">
          {variant.mint}
        </Kbd>
        <CopyButton value={variant.mint} />
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onCompareQuote}
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          {UI_STRINGS.compareQuote}
        </Button>
        <Button
          asChild
          variant="outline"
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          <a href={variant.issuerDocsUrl} target="_blank" rel="noopener noreferrer">
            {UI_STRINGS.reviewIssuerTerms}
          </a>
        </Button>
        <Drawer>
          <DrawerTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
            >
              {fields.detail}
            </Button>
          </DrawerTrigger>
          <DrawerContent>
            <div className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4 pb-8">
              <DrawerTitle className="text-base font-semibold text-content-emphasis">
                {fields.detail}
              </DrawerTitle>
              <Accordion
                type="single"
                collapsible
                className="rounded-xl border border-border-subtle bg-bg-muted px-4"
              >
                <AccordionItem value="route-pools" className="border-border-subtle">
                  <AccordionTrigger>{UI_STRINGS.preview.routeHops}</AccordionTrigger>
                  <AccordionContent className="flex flex-col gap-3">
                    {receipt.routeHops.map((routeHop) => (
                      <div key={routeHop.ammKey} className="flex flex-col gap-1">
                        <span className="text-xs text-content-subtle">
                          {routeHop.label}
                        </span>
                        <div className="flex items-baseline justify-between gap-4">
                          <span className="shrink-0 text-content-subtle">
                            {UI_STRINGS.preview.hopAmmKey}
                          </span>
                          <span className="min-w-0 text-right font-mono tabular-nums break-all text-content-default">
                            {routeHop.ammKey}
                          </span>
                        </div>
                      </div>
                    ))}
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          </DrawerContent>
        </Drawer>
      </div>
    </div>
  );
}
