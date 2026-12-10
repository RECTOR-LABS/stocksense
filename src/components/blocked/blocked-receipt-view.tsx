"use client";

import { Button } from "@/components/ui/button";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { BadgeProvider } from "@/lib/contracts/entities";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { formatCopy, UI_STRINGS, type FormatContext } from "@/lib/copy/deck";
import { REASON_STATE } from "@/lib/state/reason-state";
import { DataSourceBadge } from "@/components/providers/data-source-badge";

const DETAIL_LABELS: Record<string, string> = UI_STRINGS.blockedView.detailLabels;

/**
 * SPEC-UIUX §7: provider-derived detail numbers carry their attribution
 * badge adjacent to the value. `apiValue` is the xStocks API multiplier;
 * `onchainValue` is the Solana RPC `scaledUiAmountConfig` read — the same
 * onchain source class the Solana evidence panels badge.
 */
const DETAIL_BADGES: Record<string, BadgeProvider> = {
  apiValue: "xstocks",
  onchainValue: "solana",
};

export interface BlockedReceiptViewProps {
  receipt: BlockedReceipt;
  ctx: FormatContext;
  onSafeNextAction?: () => void;
}

/**
 * The block-copy context built from the selected asset alone. Blocked
 * receipts carry no identity fields (SPEC-BE §6), so the deck's
 * {ticker}/{variant} slots substitute from the asset symbol and its
 * xstocks variant convention (`${ticker}x`, the only evidenced rawSymbol
 * shape). A missing slot renders visibly by deck design — this helper
 * exists so every blocked surface substitutes instead.
 */
export function blockedCopyCtx(ticker: string): FormatContext {
  return { ticker, variant: `${ticker}x` };
}

/**
 * Detail entries in insertion order, every value verbatim (SPEC-UIUX
 * §5.4): the failing amm key, newest trade timestamp, actual/required
 * balances, both multiplier values. STALE_REFERENCE's `reference` object
 * renders as its last close under the IEX-only label instead of a dumped
 * snapshot. Null fields render nothing — absence is never coerced into a
 * value. Detail fields the deck does not name fall back to their
 * word-spaced key; the value still renders verbatim. `exclude` drops
 * keys the caller renders itself (the amount screen's stale view).
 */
export function detailEntries(
  detail: BlockedReceipt["detail"],
  exclude: readonly string[] = [],
): { label: string; value: string; badge?: BadgeProvider }[] {
  const entries: { label: string; value: string; badge?: BadgeProvider }[] = [];
  for (const [key, value] of Object.entries(detail)) {
    if (exclude.includes(key)) continue;
    if (value === null || value === undefined) continue;
    if (key === "reference" && typeof value === "object") {
      const reference = value as { lastClose?: unknown };
      if (reference.lastClose !== undefined && reference.lastClose !== null) {
        entries.push({ label: UI_STRINGS.lastCloseLabel, value: String(reference.lastClose) });
      }
      continue;
    }
    // Provenance endpoints render as their path segments only — the
    // redaction invariant keeps query strings out of the rendered view.
    if (key === "sources" && Array.isArray(value)) {
      const paths = value
        .filter((endpoint): endpoint is string => typeof endpoint === "string")
        .map((endpoint) => endpoint.split("?")[0]!)
        .join(` ${UI_STRINGS.numericField.basisSeparator} `);
      if (paths.length > 0) entries.push({ label: DETAIL_LABELS.sources ?? key, value: paths });
      continue;
    }
    const label =
      DETAIL_LABELS[key] ?? key.replace(/([A-Z])/g, " $1").trim().toLowerCase();
    entries.push({
      label,
      value: typeof value === "object" ? JSON.stringify(value) : String(value),
      badge: DETAIL_BADGES[key],
    });
  }
  return entries;
}

/**
 * Blocked receipt view (SPEC-FE §6.4): the copy-deck entry for `reason`
 * as a designed moment — what failed, why it matters, exactly one safe
 * next action — with the server's detail fields rendered verbatim when
 * present. Never styled as an error: a block is an honest, calm outcome
 * (SPEC-UIUX §14).
 */
export function BlockedReceiptView({ receipt, ctx, onSafeNextAction }: BlockedReceiptViewProps) {
  const copy = formatCopy(COPY_DECK[receipt.reason], ctx);
  const entries = detailEntries(receipt.detail);

  return (
    <section
      data-slot="blocked-receipt-view"
      data-reason={receipt.reason}
      data-state={REASON_STATE[receipt.reason]}
      className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="text-lg leading-snug font-semibold text-content-emphasis">
        {copy.whatFailed}
      </h2>
      <p className="max-w-[60ch] text-sm text-content-subtle">{copy.whyItMatters}</p>
      {entries.length > 0 ? (
        <dl className="flex flex-col gap-2 rounded-xl bg-bg-muted p-4 text-sm">
          {entries.map((entry) => (
            <div key={entry.label} className="flex items-baseline justify-between gap-4">
              <dt className="shrink-0 text-content-subtle">{entry.label}</dt>
              <dd
                className="flex min-w-0 items-baseline justify-end gap-2 text-right font-mono tabular-nums break-all text-content-default"
                data-has-badge={entry.badge ? "" : undefined}
              >
                {entry.value}
                {entry.badge ? <DataSourceBadge provider={entry.badge} /> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div>
        <Button
          type="button"
          onClick={onSafeNextAction}
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {copy.safeNextAction}
        </Button>
      </div>
      <p className="text-xs text-content-muted">
        {UI_STRINGS.blockedView.observedAt}{" "}
        <span className="tabular-nums">{receipt.asOf}</span>
      </p>
    </section>
  );
}
