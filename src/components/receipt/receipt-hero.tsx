"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, type ReactNode } from "react";
import { toast } from "sonner";

import { BlockedReceiptView } from "@/components/blocked/blocked-receipt-view";
import { TransportError } from "@/components/blocked/transport-error";
import { DataSourceBadge } from "@/components/providers/data-source-badge";
import {
  formatFieldValue,
  isResolvableSourceRef,
} from "@/components/numeric/numeric-field";
import { ProvenancePanel, ProvenanceSkeleton } from "@/components/receipt/provenance-table";
import { TermsDialog } from "@/components/terms/terms-dialog";
import { SessionPill } from "@/components/session/session-pill";
import { StageSection } from "@/components/shell/stage-section";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ExternalLink } from "lucide-react";
import type { Receipt } from "@/lib/contracts/receipt";
import { formatCopy, UI_STRINGS, type FormatContext } from "@/lib/copy/deck";
import { cn } from "cn";
import { useShellStore } from "@/lib/state/shell-store";
import { isExpired, useExpiry } from "@/lib/state/use-expiry";
import { useReceipt } from "@/lib/state/use-receipt";

/** Route 6 (SPEC-FE §2): the receipt's forward action decodes the preview. */
const PREVIEW_ROUTE = "/preview";

/** Route 1 (SPEC-FE §2): "Do nothing" is a real action — back to the entry. */
const ENTRY_ROUTE = "/";

const USD_WHOLE = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const USD_CENTS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Evidence affordance for a number the hero renders directly: a real link
 * when the sourceRef resolves to a web page, the verbatim scheme pointer
 * as text otherwise (Task-40 evidence-pointer ruling).
 */
function EvidencePointer({ sourceRef, label }: { sourceRef: string; label: string }) {
  if (isResolvableSourceRef(sourceRef)) {
    return (
      <a
        href={sourceRef}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${UI_STRINGS.numericField.evidenceFor} ${label}`}
        className="inline-flex items-center rounded-[6px] text-content-subtle underline-offset-2 hover:text-content-default focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
      >
        <ExternalLink aria-hidden className="size-3" />
      </a>
    );
  }
  return (
    <span
      data-slot="numeric-field-source"
      title={`${UI_STRINGS.numericField.evidenceFor} ${label}`}
      className="font-mono text-[11px] leading-4 break-all text-content-subtle"
    >
      {sourceRef}
    </span>
  );
}

/**
 * Inline warning banner (SPEC-UIUX §8): icon + text, role="status", in the
 * sibling screens' banner treatment — never color-only, never a modal.
 */
function WarningBanner({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="inline-banner"
      role="status"
      className="flex items-start gap-2 rounded-lg border border-border-subtle bg-warning-subtle px-3 py-2 text-sm text-warning-emphasis"
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

/**
 * The decision-receipt hero (SPEC-UIUX §6): the total-cash-outlay headline
 * in display type, the signed premium delta badge (emerald accent in a
 * badge only), the receipt's warnings inline, and the three equal-weight
 * actions. No sparkline renders: the receipt contract carries no series
 * field, and a tokenized-market context line must never be fabricated
 * (a reference trend would be the underlying's, which this surface never
 * shows).
 *
 * The §13 `stale` row: when `stale` is set the inline notice renders above
 * the numbers, the values dim, the forward CTA disables, and "Re-run
 * analysis" replaces it as the primary; once `expired`, "Refresh" is the
 * single flow action (SPEC-FE §4.4).
 */
function ReceiptHero({
  receipt,
  stale = false,
  expired = false,
  onRerun,
  onRefresh,
  onPreview,
  onDoNothing,
}: {
  receipt: Receipt;
  stale?: boolean;
  expired?: boolean;
  onRerun: () => void;
  onRefresh: () => void;
  onPreview: () => void;
  onDoNothing: () => void;
}) {
  const { premium } = receipt;
  const ctx: FormatContext = {
    variant: receipt.variant.rawSymbol,
    amountUsd: Number.isInteger(receipt.amountUsd)
      ? USD_WHOLE.format(receipt.amountUsd)
      : USD_CENTS.format(receipt.amountUsd),
  };

  return (
    <div
      data-slot="receipt-hero"
      data-stale={stale || undefined}
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      {receipt.warnings.map((warning) => (
        <WarningBanner key={warning.kind}>{warning.message}</WarningBanner>
      ))}
      {stale ? (
        <div
          data-slot="stale-banner"
          role="status"
          className="flex items-start gap-2 rounded-lg border border-border-subtle bg-warning-subtle px-3 py-2 text-sm text-warning-emphasis"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{expired ? UI_STRINGS.expiredBanner : UI_STRINGS.staleBanner}</span>
        </div>
      ) : null}

      <div className={cn("flex flex-col gap-1", stale && "opacity-60")}>
        <span className="text-sm text-content-subtle">
          {UI_STRINGS.receipt.totalCashOutlayLabel}
        </span>
        <div data-slot="receipt-headline" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-mono text-3xl tabular-nums text-content-emphasis">
            {formatFieldValue(premium.totalCashOutlay)}
          </span>
          <EvidencePointer
            sourceRef={premium.totalCashOutlay.sourceRef}
            label={UI_STRINGS.receipt.totalCashOutlayLabel}
          />
        </div>
      </div>

      <div className={cn("flex items-center justify-between gap-4", stale && "opacity-60")}>
        <span className="text-sm text-content-subtle">
          {UI_STRINGS.amount.allInPremiumLabel}
        </span>
        <span
          data-slot="premium-delta-badge"
          className="inline-flex items-center rounded-full bg-brand-subtle px-2 py-0.5 text-xs font-medium tabular-nums text-brand-text"
        >
          {formatFieldValue(premium.allInBuyPremiumPct)}
        </span>
      </div>

      <p
        className={cn(
          "max-w-prose text-sm leading-relaxed tabular-nums text-content-subtle",
          stale && "opacity-60",
        )}
      >
        {formatCopy(UI_STRINGS.receipt.exposureLine, ctx)}
      </p>

      <div className="mt-auto flex flex-wrap items-center gap-2">
        {expired ? (
          <Button
            type="button"
            onClick={onRefresh}
            className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
          >
            {UI_STRINGS.refresh}
          </Button>
        ) : stale ? (
          <Button
            type="button"
            onClick={onRerun}
            className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
          >
            {UI_STRINGS.rerunAnalysis}
          </Button>
        ) : null}
        <Button
          type="button"
          onClick={onPreview}
          disabled={stale}
          variant={stale ? "outline" : undefined}
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          {UI_STRINGS.previewUnsignedTransaction}
        </Button>
        <TermsDialog symbol={receipt.variant.underlying.symbol} />
        <Button
          type="button"
          variant="outline"
          onClick={onDoNothing}
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          {UI_STRINGS.doNothing}
        </Button>
      </div>
    </div>
  );
}

/**
 * Receipt-surface skeleton (SPEC-FE §7 loading row): mirrors the loaded
 * hero's row structure — banner slot, headline block, premium row,
 * exposure line, equal-width action slots — so the loaded receipt lands
 * in the same footprint (the Task 45 no-layout-shift rule; boxes pinned
 * by tests/e2e/viewport.spec.ts within 2px). The queue-aware copy renders
 * only while a fetch is actually running (Refresh lives in the header
 * row).
 */
function ReceiptSkeleton({ loading }: { loading: boolean }) {
  return (
    <div
      data-slot="receipt-skeleton"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <Skeleton className="h-[78px] w-full rounded-lg sm:h-[58px]" />
      <div className="flex flex-col gap-1">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-9 w-64" />
      </div>
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-5 w-20 rounded-full" />
      </div>
      <Skeleton className="h-[23px] w-full" />
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-[230px]" />
        <Skeleton className="h-9 w-[169px]" />
        <Skeleton className="h-9 w-[107px]" />
      </div>
      {loading ? (
        <p className="text-sm text-content-subtle">{UI_STRINGS.queueSkeleton}</p>
      ) : null}
    </div>
  );
}

/**
 * `/receipt` (SPEC-FE §2 route 5, SPEC-UIUX §3.1 step 5): the stored
 * receipt's decision moment — no screen re-runs the pipeline (SPEC-FE §9).
 * Hero (headline, delta badge, warnings, equal-weight actions) beside the
 * provenance panel; a blocked receipt renders `BlockedReceiptView` as the
 * full stage. Refresh re-runs the one receipt fetch and reports through
 * `toast.promise`. The expiry countdown (§4.4) drives the ruled policy:
 * at `expiresAt − 5s` the stale notice appears, the forward CTA disables,
 * and exactly one refetch runs under it; past expiry, Refresh is the
 * single action. While the stale episode's refetch is in flight the
 * receipt keeps rendering — the skeleton would erase the numbers the
 * notice is about.
 */
export function ReceiptScreen() {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const receipt = useShellStore((state) => state.receipt);
  const router = useRouter();
  const { status, refresh } = useReceipt();
  const expiry = useExpiry({
    expiresAt: receipt?.status === "ok" ? receipt.expiresAt : null,
    onExpire: refresh,
  });
  const stale = expiry.stale;
  const expired = isExpired(expiry);

  const ok = receipt?.status === "ok" ? receipt : null;
  const blocked = receipt?.status === "blocked" ? receipt : null;
  const loading = status === "loading";
  const pending = receipt === undefined || (loading && !stale);

  const refreshWithToast = useCallback(() => {
    const refreshOutcome = refresh().then((settled) => {
      if (!settled) throw new Error("receipt refresh failed");
    });
    void toast.promise(refreshOutcome, {
      loading: UI_STRINGS.receipt.refreshLoading,
      success: UI_STRINGS.receipt.refreshDone,
      error: UI_STRINGS.receipt.refreshFailed,
    });
    // toast.promise owns the outcome's presentation; this guard only keeps
    // the rejection from surfacing as an unhandled rejection.
    refreshOutcome.catch(() => undefined);
  }, [refresh]);

  return (
    <>
      <StageSection
        area="header"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-content-emphasis">
          {selectedAsset}
        </h1>
        <div className="flex items-center gap-2">
          {pending ? (
            // The session pill's loading slot (Task 45 no-layout-shift
            // rule): the loaded pill lands in the reserved chip.
            <Skeleton className="h-[38px] w-[242px] rounded-full sm:h-[22px] sm:w-[265px]" />
          ) : ok ? (
            <SessionPill session={ok.session} />
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refreshWithToast}
            disabled={loading}
            className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70 disabled:pointer-events-none disabled:opacity-50"
          >
            {UI_STRINGS.refresh}
          </Button>
        </div>
      </StageSection>

      <StageSection
        area="hero"
        className="min-h-0"
        data-slot="receipt-live"
        aria-live="polite"
      >
        {pending ? (
          status === "error" ? (
            <TransportError onRetry={refreshWithToast} />
          ) : (
            <ReceiptSkeleton loading={loading} />
          )
        ) : blocked ? (
          <BlockedReceiptView receipt={blocked} ctx={{ ticker: selectedAsset }} />
        ) : ok ? (
          <ReceiptHero
            receipt={ok}
            stale={stale}
            expired={expired}
            onRerun={refreshWithToast}
            onRefresh={refreshWithToast}
            onPreview={() => router.push(PREVIEW_ROUTE)}
            onDoNothing={() => router.push(ENTRY_ROUTE)}
          />
        ) : null}
      </StageSection>

      <StageSection area="evidence" className="min-h-0">
        {pending ? (
          <ProvenanceSkeleton />
        ) : ok ? (
          <ProvenancePanel receipt={ok} />
        ) : null}
      </StageSection>
    </>
  );
}
