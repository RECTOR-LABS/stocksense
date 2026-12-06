"use client";

import { NumericField } from "@/components/numeric/numeric-field";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import type { NumericField as NumericFieldData } from "@/lib/contracts/numeric";
import type { Receipt } from "@/lib/contracts/receipt";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";

/**
 * One provenance row: deck label left, the receipt's number right as a
 * NumericField in `sourceDetail="text"` mode — right-aligned tabular
 * figures, the verbatim evidence pointer beside the number, and the
 * per-line source chip (provider-derived) or app-calculated tag
 * (app-computed).
 */
function ProvenanceRow({
  label,
  field,
  kind,
}: {
  label: string;
  field: NumericFieldData;
  kind: "app" | "provider";
}) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="shrink-0 text-xs text-content-subtle">{label}</dt>
      <dd className="min-w-0 text-right">
        <NumericField field={field} label={label} kind={kind} sourceDetail="text" />
      </dd>
    </div>
  );
}

/**
 * The receipt's integrity section: the asOf/expiresAt timestamps always
 * visible (never inside the disclosure), with the content and router-set
 * hashes behind a collapsed accordion — visible without scrolling is the
 * timestamps' job; the hashes open on demand.
 */
function IntegritySection({ receipt }: { receipt: Receipt }) {
  return (
    <div data-slot="receipt-integrity" className="mt-auto flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-content-emphasis">
        {UI_STRINGS.receipt.integrityHeading}
      </h3>
      <dl className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">
            {UI_STRINGS.receipt.computedAtLabel}
          </dt>
          <dd className="min-w-0 text-right tabular-nums text-content-default">
            {receipt.asOf}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">
            {UI_STRINGS.receipt.quoteExpiresLabel}
          </dt>
          <dd className="min-w-0 text-right tabular-nums text-content-default">
            {receipt.expiresAt}
          </dd>
        </div>
      </dl>
      <Accordion type="single" collapsible>
        <AccordionItem value="hashes" className="border-border-subtle">
          <AccordionTrigger>{UI_STRINGS.receipt.integrityTrigger}</AccordionTrigger>
          <AccordionContent>
            <dl className="flex flex-col gap-2">
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="shrink-0 text-xs text-content-subtle">
                  {UI_STRINGS.receipt.contentHashLabel}
                </dt>
                <dd className="min-w-0 text-right font-mono text-xs break-all text-content-default">
                  {receipt.contentHash}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="shrink-0 text-xs text-content-subtle">
                  {UI_STRINGS.receipt.routerSetHashLabel}
                </dt>
                <dd className="min-w-0 text-right font-mono text-xs break-all text-content-default">
                  {receipt.quote.routerSetHash}
                </dd>
              </div>
            </dl>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}

/**
 * The evidence panel (SPEC-FE §2 route 5): the decision receipt's provenance
 * mini-table — every number a NumericField with its per-line source chip —
 * plus the collapsed integrity section. Nullable diagnostics render only
 * when the receipt carries them (honest absence, never a zero).
 */
export function ProvenancePanel({ receipt }: { receipt: Receipt }) {
  const { premium, quote } = receipt;
  const labels = UI_STRINGS.receipt.provenance;

  return (
    <div
      data-slot="provenance-table"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="text-lg font-semibold tracking-tight text-content-emphasis">
        {UI_STRINGS.receipt.provenanceHeading}
      </h2>

      <dl className="flex flex-col gap-3">
        <ProvenanceRow
          label={labels.referenceValue}
          field={premium.referenceValue}
          kind="provider"
        />
        <ProvenanceRow
          label={formatCopy(labels.marketPrice, { variant: receipt.variant.rawSymbol })}
          field={quote.price}
          kind="provider"
        />
        {/* The §6 metric name — the sanctioned deck label shared with /amount. */}
        <ProvenanceRow
          label={UI_STRINGS.amount.allInPremiumLabel}
          field={premium.allInBuyPremiumPct}
          kind="app"
        />
        {premium.diagnostics.sizeImpactPct ? (
          <ProvenanceRow
            label={labels.sizeImpact}
            field={premium.diagnostics.sizeImpactPct}
            kind="provider"
          />
        ) : null}
        {premium.diagnostics.platformFee ? (
          <ProvenanceRow
            label={labels.platformFee}
            field={premium.diagnostics.platformFee}
            kind="provider"
          />
        ) : null}
        {premium.lastCloseComparisonPct ? (
          <ProvenanceRow
            label={labels.lastCloseComparison}
            field={premium.lastCloseComparisonPct}
            kind="app"
          />
        ) : null}
      </dl>

      <IntegritySection receipt={receipt} />
    </div>
  );
}
