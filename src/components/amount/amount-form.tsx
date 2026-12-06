"use client";

import { Moon, Sunrise, Sunset, TriangleAlert, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";

import {
  BlockedReceiptView,
  blockedCopyCtx,
  detailEntries,
} from "@/components/blocked/blocked-receipt-view";
import { TransportError } from "@/components/blocked/transport-error";
import { CategoryBar } from "@/components/charts/category-bar";
import { NumericField, formatFieldValue } from "@/components/numeric/numeric-field";
import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { SessionPill } from "@/components/session/session-pill";
import { StageSection } from "@/components/shell/stage-section";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { AmountUsdSchema } from "@/lib/config/env";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { ReferenceSnapshot } from "@/lib/contracts/entities";
import type { NumericField as NumericFieldData } from "@/lib/contracts/numeric";
import type { Receipt } from "@/lib/contracts/receipt";
import type { SessionState } from "@/lib/contracts/session";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { formatCopy, UI_STRINGS, type FormatContext } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";
import { REASON_STATE } from "@/lib/state/reason-state";
import { useReceipt } from "@/lib/state/use-receipt";

/** Route 5 (SPEC-FE §2): the risks screen follows the amount step. */
const RISKS_ROUTE = "/risks";

const AMOUNT_INPUT_ID = "amount-input";
const AMOUNT_DESCRIPTION_ID = "amount-description";
const AMOUNT_ERROR_ID = "amount-error";

/** USDC is the quote's cash leg: 6 raw decimals (ADR-008 inputUSDC). */
const USDC_DECIMALS = 1e6;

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

const UTC_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Session states that carry an inline banner; REGULAR stays quiet. */
const SESSION_BANNERS: Record<Exclude<SessionState, "REGULAR">, string> = {
  PRE_MARKET: UI_STRINGS.sessionBanners.preMarket,
  AFTER_HOURS: UI_STRINGS.sessionBanners.afterHours,
  CLOSED: UI_STRINGS.sessionBanners.closed,
};

const SESSION_BANNER_ICONS: Record<Exclude<SessionState, "REGULAR">, LucideIcon> = {
  PRE_MARKET: Sunrise,
  AFTER_HOURS: Sunset,
  CLOSED: Moon,
};

/**
 * The quote's cash leg in display USD — the ADR-008 `inputUSDC` the summary
 * sentence and the cost buckets are built from.
 */
function quoteInputUsdc(inAmountBase: string): number {
  return Number(inAmountBase) / USDC_DECIMALS;
}

/**
 * The stale-reference state's reference (Task 15's pinned payload: the full
 * snapshot rides in `BlockedReceipt.detail.reference`). Null — including the
 * adapter's `reference: null` variance — falls through to the generic block
 * view; nothing stale is marked without the evidence to show.
 */
function staleReferenceOf(receipt: BlockedReceipt): ReferenceSnapshot | null {
  const reference = receipt.detail["reference"];
  if (typeof reference !== "object" || reference === null) return null;
  const candidate = reference as Partial<ReferenceSnapshot>;
  if (
    typeof candidate.lastClose !== "number" ||
    typeof candidate.lastCloseBarDate !== "string" ||
    candidate.session === undefined
  ) {
    return null;
  }
  return reference as ReferenceSnapshot;
}

/**
 * Inline banner (SPEC-FE §5 state rows; SPEC-UIUX §8): icon + text beside
 * the affected numbers — never a modal, never color-only status.
 */
function InlineBanner({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="inline-banner"
      role="status"
      className="flex items-start gap-2 rounded-lg border border-border-subtle bg-warning-subtle px-3 py-2 text-sm text-warning-emphasis"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

/**
 * Amount-surface skeleton (SPEC-FE §7 loading row): reserves the summary's
 * boxes and keeps provider attribution visible. The children carry the
 * queue-aware copy while a fetch is running, or the one sanctioned one-call
 * Refresh retry (SPEC-FE §9) in the post-failure idle state.
 */
function AmountSkeleton({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6">
      <Skeleton className="h-7 w-32" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-9 w-40" />
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * The ok-receipt hero (SPEC-UIUX §6): session banner above, then the summary
 * line with the receipt's real numbers, the all-in premium delta badge, and
 * the reference rows with their source field and IEX-only labels.
 */
function PremiumSummary({ receipt, ticker }: { receipt: Receipt; ticker: string }) {
  const { premium, reference, session, quote, amountUsd } = receipt;
  const input = quoteInputUsdc(quote.inAmountBase);
  const networkFee = premium.totalCashOutlay.value - input;
  const bannerState: SessionState | null = session.state === "REGULAR" ? null : session.state;
  const twoSided = reference.latestQuote.bp > 0 && reference.latestQuote.ap > 0;
  const premiumPct = formatFieldValue(premium.allInBuyPremiumPct);

  const ctx: FormatContext = {
    ticker,
    amountUsd: Number.isInteger(amountUsd)
      ? USD_WHOLE.format(amountUsd)
      : USD_CENTS.format(amountUsd),
    usdcInput: USD_CENTS.format(input),
    networkFee: USD_CENTS.format(networkFee),
    totalOutlay: formatFieldValue(premium.totalCashOutlay),
    premiumPct,
    sessionLabel: UI_STRINGS.sessionPill[session.state],
    referenceTime: UTC_CLOCK.format(new Date(reference.observedAt)),
    quoteTime: UTC_CLOCK.format(new Date(quote.createdAt)),
  };

  return (
    <div
      data-slot="amount-summary"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      {bannerState ? (
        <InlineBanner icon={SESSION_BANNER_ICONS[bannerState]}>
          {SESSION_BANNERS[bannerState]}
        </InlineBanner>
      ) : null}

      <p className="max-w-prose text-base leading-relaxed tabular-nums text-content-emphasis">
        {formatCopy(UI_STRINGS.amount.summaryExposure, ctx)}{" "}
        {formatCopy(UI_STRINGS.amount.summaryOutlay, ctx)}
      </p>
      <p className="text-sm tabular-nums text-content-subtle">
        {formatCopy(UI_STRINGS.amount.summaryReference, ctx)}
      </p>

      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-content-subtle">
          {UI_STRINGS.amount.allInPremiumLabel}
        </span>
        <span
          data-slot="premium-delta-badge"
          className="inline-flex items-center rounded-full bg-brand-subtle px-2 py-0.5 text-xs font-medium tabular-nums text-brand-text"
        >
          {premiumPct}
        </span>
      </div>

      <dl className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">{UI_STRINGS.amount.iexBidAskLabel}</dt>
          <dd className="min-w-0 text-right tabular-nums text-content-default">
            {twoSided
              ? `${USD_CENTS.format(reference.latestQuote.bp)} / ${USD_CENTS.format(reference.latestQuote.ap)}`
              : UI_STRINGS.amount.notReported}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">{UI_STRINGS.lastCloseLabel}</dt>
          <dd className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5 text-right">
            <span className="tabular-nums text-content-default">
              {USD_CENTS.format(reference.lastClose)}
            </span>
            <span className="text-xs text-content-subtle">
              {`${UI_STRINGS.amount.lastCloseBarDateLabel} ${reference.lastCloseBarDate}`}
            </span>
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <DataSourceBadge provider="alpaca" />
        <span className="text-xs text-content-subtle">{reference.lastCloseSemantics}</span>
      </div>
    </div>
  );
}

/**
 * One diagnostic row; a null field renders honest absence ("not reported")
 * — never a zero, never a fabricated value.
 */
function DiagnosticRow({
  label,
  field,
  kind,
}: {
  label: string;
  field: NumericFieldData | null;
  kind: "app" | "provider";
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <span className="shrink-0 text-content-subtle">{label}</span>
      {field ? (
        <NumericField field={field} label={label} kind={kind} />
      ) : (
        <span className="text-content-subtle">{UI_STRINGS.amount.notReported}</span>
      )}
    </div>
  );
}

/**
 * The stale-reference inline state (SPEC-FE §5 `stale-reference` row): the
 * session pill's session, the last close with its IEX-only label and bar
 * date from `BlockedReceipt.detail.reference`, and the stale banner where
 * the premium would be — with Refresh as the single safe action.
 */
function StaleReferenceState({
  blocked,
  reference,
  onRefresh,
}: {
  blocked: BlockedReceipt;
  reference: ReferenceSnapshot;
  onRefresh: () => void;
}) {
  const copy = COPY_DECK[blocked.reason];
  // SPEC-FE §5 stale-reference row: exact quote age and last successful
  // update render beside the offered last close; `reference` is rendered
  // above by this view itself.
  const details = detailEntries(blocked.detail, ["reference"]);

  return (
    <section
      data-slot="stale-reference"
      data-reason={blocked.reason}
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="text-lg leading-snug font-semibold text-content-emphasis">
        {copy.whatFailed}
      </h2>
      <p className="max-w-[60ch] text-sm text-content-subtle">{copy.whyItMatters}</p>

      <InlineBanner icon={TriangleAlert}>{UI_STRINGS.staleBanner}</InlineBanner>

      <dl className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-content-subtle">{UI_STRINGS.lastCloseLabel}</dt>
          <dd className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5 text-right">
            <span className="tabular-nums text-content-default">
              {USD_CENTS.format(reference.lastClose)}
            </span>
            <span className="text-xs text-content-subtle">
              {`${UI_STRINGS.amount.lastCloseBarDateLabel} ${reference.lastCloseBarDate}`}
            </span>
          </dd>
        </div>
        {details.map((entry) => (
          <div key={entry.label} className="flex items-baseline justify-between gap-4">
            <dt className="shrink-0 text-content-subtle">{entry.label}</dt>
            <dd className="min-w-0 text-right font-mono tabular-nums break-all text-content-default">
              {entry.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <DataSourceBadge provider="alpaca" />
        <span className="text-xs text-content-subtle">{reference.lastCloseSemantics}</span>
      </div>

      <div>
        <Button type="button" variant="outline" onClick={onRefresh}>
          {UI_STRINGS.refresh}
        </Button>
      </div>
    </section>
  );
}

/**
 * The amount form plus, for an ok receipt, the cost buckets and the
 * non-additive diagnostics. Committing a valid amount re-runs the flow
 * (one fetch per (asset, amount) — SPEC-FE §9); typing never fetches.
 */
function AmountPanel({
  receipt,
  committed,
  onCommit,
  onSeeRisks,
}: {
  receipt?: Receipt;
  committed: number;
  onCommit: (amountUsd: number) => void;
  onSeeRisks?: () => void;
}) {
  const [raw, setRaw] = useState(String(committed));
  const [invalid, setInvalid] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = AmountUsdSchema.safeParse(raw.trim());
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (parsed.data !== committed) onCommit(parsed.data);
  };

  return (
    <div className="flex h-full flex-col gap-6 rounded-2xl border border-border-subtle bg-card p-6">
      <FieldGroup>
        <form onSubmit={submit} noValidate>
          <Field data-invalid={invalid || undefined}>
            <FieldLabel htmlFor={AMOUNT_INPUT_ID}>{UI_STRINGS.amount.amountLabel}</FieldLabel>
            <div className="relative">
              <span
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-content-subtle"
              >
                $
              </span>
              <Input
                id={AMOUNT_INPUT_ID}
                type="text"
                inputMode="decimal"
                value={raw}
                onChange={(event) => setRaw(event.target.value)}
                aria-describedby={invalid ? AMOUNT_ERROR_ID : AMOUNT_DESCRIPTION_ID}
                aria-invalid={invalid || undefined}
                className="pl-7 tabular-nums focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </div>
            <FieldDescription id={AMOUNT_DESCRIPTION_ID}>
              {UI_STRINGS.amount.amountDescription}
            </FieldDescription>
            {invalid ? (
              <FieldError id={AMOUNT_ERROR_ID}>{UI_STRINGS.amount.amountInvalid}</FieldError>
            ) : null}
            <div>
              <Button type="submit" variant="outline">
                {UI_STRINGS.amount.updateComparison}
              </Button>
            </div>
          </Field>
        </form>

        {receipt ? (
          <>
            <CategoryBar
              segments={[
                {
                  label: UI_STRINGS.amount.usdcInputLabel,
                  value: quoteInputUsdc(receipt.quote.inAmountBase),
                  sourceChip: { provider: "jupiter" },
                },
                {
                  label: UI_STRINGS.amount.networkFeeLabel,
                  value:
                    receipt.premium.totalCashOutlay.value -
                    quoteInputUsdc(receipt.quote.inAmountBase),
                  sourceChip: { provider: "solana" },
                },
              ]}
              total={receipt.premium.totalCashOutlay.value}
            />

            <div
              data-slot="diagnostics"
              className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4"
            >
              <p className="text-xs text-content-subtle">{UI_STRINGS.diagnosticLabel}</p>
              <DiagnosticRow
                label={UI_STRINGS.amount.sizeImpactLabel}
                field={receipt.premium.diagnostics.sizeImpactPct}
                kind="app"
              />
              <DiagnosticRow
                label={UI_STRINGS.amount.platformFeeLabel}
                field={receipt.premium.diagnostics.platformFee}
                kind="provider"
              />
            </div>

            {onSeeRisks ? (
              <div>
                <Button type="button" onClick={onSeeRisks}>
                  {UI_STRINGS.seeRisks}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </FieldGroup>
    </div>
  );
}

/**
 * `/amount` (SPEC-FE §2 route 3, SPEC-UIUX §3.1 step 3): the stored
 * receipt's premium/reference/session from the shell store — no refetch,
 * one fetch per flow. The summary line leads; the stale-reference block
 * renders inline and replaces the premium; blocked receipts otherwise
 * render `BlockedReceiptView` inline.
 */
export function AmountForm() {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const amountUsd = useShellStore((state) => state.amountUsd);
  const setAmountUsd = useShellStore((state) => state.setAmountUsd);
  const receipt = useShellStore((state) => state.receipt);
  const router = useRouter();
  const { status, refresh } = useReceipt();

  const ok = receipt?.status === "ok" ? receipt : null;
  const staleReference =
    receipt?.status === "blocked" ? staleReferenceOf(receipt) : null;
  const stale =
    receipt?.status === "blocked" &&
    REASON_STATE[receipt.reason] === "stale-reference" &&
    staleReference !== null
      ? { blocked: receipt, reference: staleReference }
      : null;
  const otherBlocked =
    receipt?.status === "blocked" && staleReference === null ? receipt : null;
  const loading = status === "loading";

  return (
    <>
      <StageSection
        area="header"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-content-emphasis">
          {selectedAsset}
        </h1>
        {ok ? (
          <SessionPill session={ok.session} />
        ) : stale ? (
          <SessionPill session={stale.reference.session} />
        ) : null}
      </StageSection>

      <StageSection area="ref" className="min-h-0">
        {loading || receipt === undefined ? (
          status === "error" ? (
            <TransportError onRetry={refresh} />
          ) : (
            <AmountSkeleton>
              <DataSourceBadge provider="coingecko" />
              <DataSourceBadge provider="jupiter" />
              {loading ? (
                <p className="text-sm text-content-subtle">{UI_STRINGS.queueSkeleton}</p>
              ) : (
                <Button type="button" variant="outline" onClick={refresh}>
                  {UI_STRINGS.refresh}
                </Button>
              )}
            </AmountSkeleton>
          )
        ) : ok ? (
          <PremiumSummary receipt={ok} ticker={selectedAsset} />
        ) : stale ? (
          <StaleReferenceState
            blocked={stale.blocked}
            reference={stale.reference}
            onRefresh={refresh}
          />
        ) : otherBlocked ? (
          <BlockedReceiptView receipt={otherBlocked} ctx={blockedCopyCtx(selectedAsset)} />
        ) : null}
      </StageSection>

      <StageSection area="form" className="min-h-0">
        {loading ? (
          <div className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-9 w-36" />
          </div>
        ) : ok ? (
          <AmountPanel
            receipt={ok}
            committed={amountUsd}
            onCommit={setAmountUsd}
            onSeeRisks={() => router.push(RISKS_ROUTE)}
          />
        ) : receipt === undefined ? (
          <AmountPanel committed={amountUsd} onCommit={setAmountUsd} />
        ) : null}
      </StageSection>
    </>
  );
}
