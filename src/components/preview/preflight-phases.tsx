"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { cn } from "cn";

import { BlockedReceiptView, blockedCopyCtx } from "@/components/blocked/blocked-receipt-view";
import { PreviewView } from "@/components/preview/preview-view";
import { TermsDialog } from "@/components/terms/terms-dialog";
import { StageSection } from "@/components/shell/stage-section";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { PreflightRecord } from "@/lib/contracts/entities";
import type { PreviewResponse } from "@/lib/contracts/preview";
import type { Receipt } from "@/lib/contracts/receipt";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { UI_STRINGS } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";
import { isExpired, useExpiry } from "@/lib/state/use-expiry";

/** Route 6 (SPEC-FE §2): "Start over" is a real action — back to the entry. */
const ENTRY_ROUTE = "/";

/** The confirmation checkbox's stable id (label association). */
const CONFIRM_ID = "preview-taker-confirm";

/** The preview flow's three named phases (SPEC-FE §2 route 6). */
const PHASES = [
  { key: "preflight", label: UI_STRINGS.previewScreen.phasePreflight },
  { key: "decode", label: UI_STRINGS.previewScreen.phaseDecode },
  { key: "simulation", label: UI_STRINGS.previewScreen.phaseSimulation },
] as const;

type Phase = (typeof PHASES)[number]["key"];

/** Progress at the phase the flow is in — never ahead of completed evidence. */
const PHASE_PROGRESS: Record<Phase, number> = {
  preflight: 33,
  decode: 67,
  simulation: 100,
};

/**
 * Inline warning banner (SPEC-UIUX §8): icon + text, role="status", the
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
 * The three-phase progress (route 6): labels render in flow order, the
 * active phase emphasized, and the bar's value is the flow's current
 * phase — a blocked preview never reads as complete.
 */
function PhaseProgress({ phase }: { phase: Phase }) {
  return (
    <div data-slot="preview-phase-progress" className="flex flex-col gap-2">
      <ol data-slot="preview-phases" className="flex w-full items-baseline justify-between gap-2 text-sm">
        {PHASES.map((step) => (
          <li
            key={step.key}
            data-phase={step.key}
            data-active={step.key === phase || undefined}
            className={cn(
              step.key === phase
                ? "font-medium text-content-emphasis"
                : "text-content-subtle",
            )}
          >
            {step.label}
          </li>
        ))}
      </ol>
      <Progress
        value={PHASE_PROGRESS[phase]}
        aria-label={UI_STRINGS.previewScreen.progressLabel}
      />
    </div>
  );
}

/**
 * One preflight evidence row: deck label left, the record's value
 * rendered verbatim (base units, lamports, ISO time — no unit conversion
 * happens in the UI, SPEC-BE §5.2).
 */
function FactRow({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-content-subtle">{label}</dt>
      <dd
        className={cn(
          "min-w-0 text-right tabular-nums break-all text-content-default",
          mono && "font-mono",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * The preflight phase panel: the funded demo address displayed from
 * `receipt.preflight.displayTaker` (public data only — the client never
 * sends an address and never sees a private key), actual vs required
 * balances, ATA status, block height and checked-at time verbatim, the
 * deck's shortfall copy when the stored record is insufficient (data,
 * never a decision — only the server's fresh preflight blocks), and the
 * explicit confirmation control gating the preview request.
 */
function PreflightPanel({
  preflight,
  confirmed,
  building,
  failed,
  onConfirmedChange,
  onRun,
}: {
  preflight: PreflightRecord | null;
  confirmed: boolean;
  building: boolean;
  failed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  onRun: () => void;
}) {
  const s = UI_STRINGS.previewScreen;

  return (
    <section
      data-slot="preflight-panel"
      className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="text-lg font-semibold tracking-tight text-content-emphasis">
        {s.preflightHeading}
      </h2>
      <p className="max-w-prose text-sm leading-relaxed text-content-subtle">
        {UI_STRINGS.fundedTakerNotice}
      </p>
      {preflight === null ? (
        <p className="text-sm text-content-subtle">{s.preflightNotRecorded}</p>
      ) : (
        <>
          {preflight.sufficient ? null : (
            <div className="flex flex-col gap-2">
              <WarningBanner>
                {COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed}{" "}
                {COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whyItMatters}
              </WarningBanner>
              <p className="text-xs text-content-subtle">
                {COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction}
              </p>
            </div>
          )}
          <dl data-slot="preflight-facts" className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
            <FactRow label={s.publicAddressLabel} value={preflight.displayTaker} />
            <FactRow label={s.actualUsdcLabel} value={preflight.actualUsdcBase} />
            <FactRow label={s.requiredUsdcLabel} value={preflight.requiredUsdcBase} />
            <FactRow label={s.actualSolLabel} value={preflight.actualSolLamports} />
            <FactRow label={s.requiredSolLabel} value={preflight.requiredSolLamports} />
            <FactRow
              label={s.ataLabel}
              value={preflight.ataExists ? s.ataPresent : s.ataAbsent}
              mono={false}
            />
            <FactRow label={s.blockHeightLabel} value={String(preflight.slot)} />
            <FactRow label={s.checkedAtLabel} value={preflight.checkedAt} mono={false} />
          </dl>
          <div className="flex items-center gap-2">
            <input
              id={CONFIRM_ID}
              type="checkbox"
              checked={confirmed}
              onChange={(event) => onConfirmedChange(event.target.checked)}
              className="size-4 rounded-[4px] accent-brand-text focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <Label htmlFor={CONFIRM_ID} className="text-sm text-content-default">
              {s.confirmLabel}
            </Label>
          </div>
        </>
      )}
      {failed ? <WarningBanner>{s.requestFailed}</WarningBanner> : null}
      <div>
        <Button
          type="button"
          onClick={onRun}
          disabled={preflight === null || !confirmed || building}
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70 disabled:pointer-events-none disabled:opacity-50"
        >
          {building ? s.building : UI_STRINGS.previewUnsignedTransaction}
        </Button>
      </div>
    </section>
  );
}

/** The transaction surface's skeleton while the preview request is in flight. */
function PreviewBuildingSkeleton() {
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-3/4" />
      <p className="text-sm text-content-subtle">{UI_STRINGS.previewScreen.building}</p>
    </div>
  );
}

/** Route-arrival skeleton: the stored receipt has not rehydrated yet. */
function PreviewSkeleton() {
  return (
    <div
      data-slot="preview-skeleton"
      className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <Skeleton className="h-6 w-36" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-9 w-44" />
    </div>
  );
}

/**
 * The receipt's integrity record beside the preview: computed/expiry
 * timestamps visible, the content and router-set hashes behind a collapsed
 * disclosure — the same deck labels the receipt screen's integrity section
 * uses. The preview is validated against exactly this router set, so the
 * hashes it was checked against stay on screen (deck-resident copy only).
 */
function IntegrityPanel({ receipt }: { receipt: Receipt }) {
  const s = UI_STRINGS.receipt;

  return (
    <div
      data-slot="preview-integrity"
      className="flex h-full flex-col gap-3 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="text-sm font-semibold text-content-emphasis">{s.integrityHeading}</h2>
      <dl className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">{s.computedAtLabel}</dt>
          <dd className="min-w-0 text-right tabular-nums text-content-default">{receipt.asOf}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">{s.quoteExpiresLabel}</dt>
          <dd className="min-w-0 text-right tabular-nums text-content-default">
            {receipt.expiresAt}
          </dd>
        </div>
      </dl>
      <Accordion type="single" collapsible>
        <AccordionItem value="hashes" className="border-border-subtle">
          <AccordionTrigger>{s.integrityTrigger}</AccordionTrigger>
          <AccordionContent>
            <dl className="flex flex-col gap-2">
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="shrink-0 text-xs text-content-subtle">{s.contentHashLabel}</dt>
                <dd className="min-w-0 text-right font-mono text-xs break-all text-content-default">
                  {receipt.contentHash}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="shrink-0 text-xs text-content-subtle">{s.routerSetHashLabel}</dt>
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
 * The blocked stage's fixed action pair (SPEC-UIUX §13): "Start over"
 * primary, "Review issuer terms" secondary. The terms surface needs the
 * stored receipt's variant symbol — a stored blocked receipt has no
 * variant, so only Start over renders there (never a fabricated
 * surface).
 */
function BlockedActions({
  symbol,
  onStartOver,
}: {
  symbol: string | null;
  onStartOver: () => void;
}) {
  return (
    <div data-slot="preview-blocked-actions" className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        onClick={onStartOver}
        className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
      >
        {UI_STRINGS.startOver}
      </Button>
      {symbol === null ? null : <TermsDialog symbol={symbol} />}
    </div>
  );
}

/**
 * `/preview` (SPEC-FE §2 route 6, SPEC-UIUX §3.1 step 6): the unsigned
 * preview's three phases — preflight evidence and confirmation, then the
 * decoded transaction and its simulation through `PreviewView` (Task 35).
 * The POST carries only `{ receiptId }`; the taker lives server-side and
 * the client never sees key material (SPEC-BE §2.2). Blocked previews
 * render the full-stage `BlockedReceiptView` with the fixed statement
 * policy: "Nothing has been signed or sent." renders only on success.
 * The expiry countdown (§4.4) shows the stale notice in the window and
 * dims the decoded numbers; past expiry the confirmation voids and the
 * old transaction drops — the confirm dialog must be ticked again before
 * any second POST, which is never fired automatically.
 */
export function PreviewScreen() {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const receipt = useShellStore((state) => state.receipt);
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<Phase>("preflight");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const ok = receipt?.status === "ok" ? receipt : null;
  const storedBlocked = receipt?.status === "blocked" ? receipt : null;
  const building = phase === "decode";

  const shownSuccess = preview !== null && !("status" in preview) ? preview : null;
  // The receipt's quote expiry and the decoded transaction's own expiry
  // both govern (SPEC-FE §4.4); the earliest runs the countdown.
  const expiries = [ok?.expiresAt, shownSuccess?.expiresAt].filter(
    (value): value is string => typeof value === "string",
  );
  const effectiveExpiry =
    expiries.length > 0
      ? expiries.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a))
      : null;
  const expiry = useExpiry({ expiresAt: effectiveExpiry });
  const stale = expiry.stale;
  const expired = isExpired(expiry);

  // Expiry voids the stored confirmation and drops any decoded
  // transaction: a second POST needs a fresh confirm-dialog tick, and the
  // old transaction is never reused. A POST is never automatic.
  useEffect(() => {
    if (!expired) return;
    setConfirmed(false);
    setPreview(null);
    setPhase("preflight");
  }, [expired]);

  const runPreview = useCallback(async (): Promise<void> => {
    if (ok === null) return;
    setPhase("decode");
    setFailed(false);
    try {
      const response = await fetch("/api/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ receiptId: ok.receiptId }),
      });
      if (!response.ok) {
        throw new Error(`preview request failed: HTTP ${response.status}`);
      }
      const body = (await response.json()) as PreviewResponse;
      setPreview(body);
      // A blocked preview hands the stage back to the last completed
      // phase; only a success advances the flow to simulation.
      setPhase("status" in body ? "preflight" : "simulation");
    } catch {
      setPreview(null);
      setPhase("preflight");
      setFailed(true);
    }
  }, [ok]);

  const previewIsBlocked = preview !== null && "status" in preview;

  return (
    <>
      <StageSection
        area="header"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-content-emphasis">
          {selectedAsset}
        </h1>
      </StageSection>

      <StageSection
        area="tx"
        className="min-h-0"
        data-slot="preview-live"
        aria-live="polite"
      >
        {ok === null ? (
          storedBlocked === null ? (
            <PreviewSkeleton />
          ) : (
            <div className="flex h-full flex-col gap-4">
              <BlockedReceiptView receipt={storedBlocked} ctx={blockedCopyCtx(selectedAsset)} />
              <BlockedActions symbol={null} onStartOver={() => router.push(ENTRY_ROUTE)} />
            </div>
          )
        ) : (
          <div className="flex h-full flex-col gap-4">
            <PhaseProgress phase={phase} />
            {stale ? (
              <div
                data-slot="stale-banner"
                role="status"
                className="flex items-start gap-2 rounded-lg border border-border-subtle bg-warning-subtle px-3 py-2 text-sm text-warning-emphasis"
              >
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  {expired ? UI_STRINGS.expiredBannerPreview : UI_STRINGS.staleBanner}
                </span>
              </div>
            ) : null}
            {preview === null ? (
              building ? (
                <PreviewBuildingSkeleton />
              ) : (
                <PreflightPanel
                  preflight={ok.preflight}
                  confirmed={confirmed}
                  building={building}
                  failed={failed}
                  onConfirmedChange={setConfirmed}
                  onRun={() => void runPreview()}
                />
              )
            ) : (
              <>
                <section
                  data-slot="preview-tx-surface"
                  className={cn("flex flex-col gap-4", stale && "opacity-60")}
                >
                  <h2 className="text-lg font-semibold tracking-tight text-content-emphasis">
                    {UI_STRINGS.previewScreen.transactionHeading}
                  </h2>
                  <PreviewView preview={preview} ctx={blockedCopyCtx(selectedAsset)} />
                </section>
                {previewIsBlocked ? (
                  <BlockedActions
                    symbol={ok.variant.underlying.symbol}
                    onStartOver={() => router.push(ENTRY_ROUTE)}
                  />
                ) : null}
              </>
            )}
          </div>
        )}
      </StageSection>

      <StageSection area="integrity" className="min-h-0">
        {ok ? <IntegrityPanel receipt={ok} /> : null}
      </StageSection>
    </>
  );
}
