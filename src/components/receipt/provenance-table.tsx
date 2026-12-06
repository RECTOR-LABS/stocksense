"use client";

import { motion } from "motion/react";

import { NumericField } from "@/components/numeric/numeric-field";
import { EASE_OUT_EXPO } from "@/components/motion/entrance";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Skeleton } from "@/components/ui/skeleton";
import type { NumericField as NumericFieldData } from "@/lib/contracts/numeric";
import type { Receipt } from "@/lib/contracts/receipt";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { cn } from "cn";

/**
 * One provenance row's dt/dd pair: deck label left, the receipt's number
 * right as a NumericField in `sourceDetail="text"` mode — right-aligned
 * tabular figures, the verbatim evidence pointer beside the number, and
 * the per-line source chip (provider-derived) or app-calculated tag
 * (app-computed). The pair renders inside the row's single wrapper div so
 * the `dl` keeps only properly-ordered dt/dd groups (axe definition-list).
 */
function ProvenanceRowItems({
  label,
  field,
  kind,
}: {
  label: string;
  field: NumericFieldData;
  kind: "app" | "provider";
}) {
  return (
    <>
      <dt className="shrink-0 text-xs text-content-subtle">{label}</dt>
      <dd className="min-w-0 text-right">
        <NumericField field={field} label={label} kind={kind} sourceDetail="text" />
      </dd>
    </>
  );
}

/** The row wrapper's classes — one box whether it animates in or not. */
const PROVENANCE_ROW_CLASS =
  "flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4";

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
 * when the receipt carries them (honest absence, never a zero). The
 * receipt's assembling moment (Task 47) cascades the rows in top-to-bottom
 * while the caller keeps its entrance playing; the rows are plain markup
 * before and after it.
 */
export function ProvenancePanel({
  receipt,
  choreograph = false,
}: {
  receipt: Receipt;
  choreograph?: boolean;
}) {
  const { premium, quote } = receipt;
  const labels = UI_STRINGS.receipt.provenance;

  const rows: Array<{ key: string; label: string; field: NumericFieldData; kind: "app" | "provider" }> = [
    {
      key: "reference-value",
      label: labels.referenceValue,
      field: premium.referenceValue,
      kind: "provider",
    },
    {
      key: "market-price",
      label: formatCopy(labels.marketPrice, { variant: receipt.variant.rawSymbol }),
      field: quote.price,
      kind: "provider",
    },
    // The §6 metric name — the sanctioned deck label shared with /amount.
    {
      key: "all-in-premium",
      label: UI_STRINGS.amount.allInPremiumLabel,
      field: premium.allInBuyPremiumPct,
      kind: "app",
    },
    ...(premium.diagnostics.sizeImpactPct
      ? [
          {
            key: "size-impact",
            label: labels.sizeImpact,
            field: premium.diagnostics.sizeImpactPct,
            kind: "provider" as const,
          },
        ]
      : []),
    ...(premium.diagnostics.platformFee
      ? [
          {
            key: "platform-fee",
            label: labels.platformFee,
            field: premium.diagnostics.platformFee,
            kind: "provider" as const,
          },
        ]
      : []),
    ...(premium.lastCloseComparisonPct
      ? [
          {
            key: "last-close",
            label: labels.lastCloseComparison,
            field: premium.lastCloseComparisonPct,
            kind: "app" as const,
          },
        ]
      : []),
  ];

  return (
    <div
      data-slot="provenance-table"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="text-lg font-semibold tracking-tight text-content-emphasis">
        {UI_STRINGS.receipt.provenanceHeading}
      </h2>

      <dl className="flex flex-col gap-3">
        {rows.map((row, index) =>
          choreograph ? (
            <motion.div
              key={row.key}
              data-slot="provenance-row"
              className={PROVENANCE_ROW_CLASS}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.3,
                ease: EASE_OUT_EXPO,
                delay: 0.2 + index * 0.09,
              }}
            >
              <ProvenanceRowItems label={row.label} field={row.field} kind={row.kind} />
            </motion.div>
          ) : (
            <div key={row.key} data-slot="provenance-row" className={PROVENANCE_ROW_CLASS}>
              <ProvenanceRowItems label={row.label} field={row.field} kind={row.kind} />
            </div>
          ),
        )}
      </dl>

      <IntegritySection receipt={receipt} />
    </div>
  );
}

/**
 * The evidence panel's loading mirror (Task 45 no-layout-shift rule): the
 * same section structure as `ProvenancePanel` — heading, six label/value
 * rows with wrapped evidence pointers, integrity block — so the loaded
 * panel lands in the reserved footprint (boxes pinned by
 * tests/e2e/viewport.spec.ts within 2px). The recorded receipt's provenance
 * is a fixed row set, so the mirror is exact for the states the harness
 * drives.
 */
export function ProvenanceSkeleton() {
  return (
    <div
      data-slot="provenance-skeleton"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <Skeleton className="h-7 w-56" />
      <dl className="flex flex-col gap-3">
        <ProvenanceSkeletonRow sourceClassName="h-32 w-20 sm:h-[190px] sm:w-40" withBadge />
        <ProvenanceSkeletonRow sourceClassName="h-[30px] w-20 sm:h-4 sm:w-40" withBadge />
        <ProvenanceSkeletonRow sourceClassName="h-4 w-24 sm:w-32" />
        <ProvenanceSkeletonRow sourceClassName="h-[30px] w-20 sm:w-32" withBadge />
        <ProvenanceSkeletonRow sourceClassName="h-[30px] w-20 sm:w-32" withBadge />
        <ProvenanceSkeletonRow sourceClassName="h-4 w-24 sm:w-32" />
      </dl>
      <div className="mt-auto flex flex-col gap-3">
        <Skeleton className="h-5 w-32" />
        <dl className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
          <div className="flex items-baseline justify-between gap-4">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-10 w-36 sm:h-5 sm:w-56" />
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-10 w-36 sm:h-5 sm:w-56" />
          </div>
        </dl>
        <Skeleton className="h-[52px] w-full" />
      </div>
    </div>
  );
}

/**
 * One mirror row over ProvenanceRow's exact wrapper classes: label slot,
 * the value line with its badge chip, and the wrapped evidence-pointer
 * slot — heights at the recorded line boxes (text-xs 16, base line 24,
 * the pointer's measured wraps).
 */
function ProvenanceSkeletonRow({
  sourceClassName,
  withBadge,
}: {
  sourceClassName: string;
  withBadge?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <Skeleton className="h-4 w-24 shrink-0" />
      <dd className="min-w-0 text-right">
        <span className="inline-flex items-center justify-end gap-1.5">
          <Skeleton className="h-[18px] w-24" />
          {withBadge ? <Skeleton className="h-[17px] w-14 rounded-full" /> : null}
          <Skeleton className={cn("min-w-0", sourceClassName)} />
        </span>
      </dd>
    </div>
  );
}
