"use client";

import { BadgeCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { BlockedReceiptView, blockedCopyCtx } from "@/components/blocked/blocked-receipt-view";
import { TransportError } from "@/components/blocked/transport-error";
import { IssuerCard } from "@/components/compare/issuer-card";
import {
  SecondIssuerCard,
  type SecondIssuerIdentity,
} from "@/components/compare/second-issuer-card";
import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { SessionPill } from "@/components/session/session-pill";
import { StageSection } from "@/components/shell/stage-section";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import type { SupportedAsset } from "@/lib/config/evidence.generated";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";
import { REASON_STATE } from "@/lib/state/reason-state";
import { useReceipt } from "@/lib/state/use-receipt";

/** Route 3 (SPEC-FE §2): the next forward step from the comparison. */
const AMOUNT_ROUTE = "/amount";

export interface CompareScreenProps {
  /** The server-loaded admitted catalogue (SPEC-BE §2.3). */
  assets: SupportedAsset[];
  /** Verified second-issuer identity per admitted symbol; server-derived. */
  secondIssuers?: Record<string, SecondIssuerIdentity>;
}

/**
 * Card skeleton (SPEC-FE §7 loading row; SPEC-UIUX §13 loading state):
 * reserves the final card boxes, keeps provider attribution visible, and
 * shows the queue-aware copy only while a fetch is actually running. When
 * the flow holds no receipt and nothing is running (the post-failure idle
 * state Task 32 carries forward), the Refresh control is the single
 * sanctioned one-call retry (SPEC-FE §9).
 */
function CompareSkeleton({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6">
      <Skeleton className="h-7 w-28" />
      <Skeleton className="h-4 w-44" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-9 w-36" />
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * The unsupported-asset empty state (SPEC-UIUX §14): icon tile, plain
 * title, the verified alternatives as equal-weight actions — never error
 * styling. Selecting an alternative re-runs the flow for that asset.
 */
function VerifiedAlternatives({
  assets,
  onSelect,
}: {
  assets: SupportedAsset[];
  onSelect: (symbol: string) => void;
}) {
  return (
    <Empty className="h-full rounded-2xl border border-border-subtle bg-card motion-safe:animate-fade-in-blur">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BadgeCheck aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{UI_STRINGS.compare.verifiedAlternatives}</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          {assets.map((asset) => (
            <Button
              key={asset.symbol}
              type="button"
              variant="outline"
              onClick={() => onSelect(asset.symbol)}
              className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
            >
              {asset.symbol}
            </Button>
          ))}
        </div>
      </EmptyContent>
    </Empty>
  );
}

/**
 * `/compare` (SPEC-FE §2 route 2, SPEC-UIUX §3.1 step 2): the verified
 * issuer's full card beside the second-issuer card. Branch logic is
 * asset-generic (SPEC-BE §2.3): a verified Ondo variant renders the
 * identity/terms card with the quote-unavailable explanation; no verified
 * second issuer renders the single-issuer statement instead. The stored
 * receipt comes from the shell store — filled once by `useReceipt` (one
 * fetch per flow); blocked receipts on this surface render
 * `BlockedReceiptView` inline.
 */
export function CompareScreen({ assets, secondIssuers = {} }: CompareScreenProps) {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const selectAsset = useShellStore((state) => state.selectAsset);
  const receipt = useShellStore((state) => state.receipt);
  const router = useRouter();
  const { status, refresh } = useReceipt();
  const second = secondIssuers[selectedAsset];

  return (
    <>
      <StageSection
        area="header"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-content-emphasis">
          {selectedAsset}
        </h1>
        {receipt?.status === "ok" ? <SessionPill session={receipt.session} /> : null}
      </StageSection>

      <StageSection area="ref" className="min-h-0">
        {receipt === undefined ? (
          status === "error" ? (
            <TransportError onRetry={refresh} />
          ) : (
            <CompareSkeleton>
              <DataSourceBadge provider="coingecko" />
              <DataSourceBadge provider="jupiter" />
              {status === "loading" ? (
                <p className="text-sm text-content-subtle">
                  {UI_STRINGS.queueSkeleton}
                </p>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={refresh}
                  className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
                >
                  {UI_STRINGS.refresh}
                </Button>
              )}
            </CompareSkeleton>
          )
        ) : receipt.status === "blocked" ? (
          <BlockedReceiptView
            receipt={receipt}
            ctx={blockedCopyCtx(selectedAsset)}
            onSafeNextAction={refresh}
          />
        ) : (
          <IssuerCard
            receipt={receipt}
            onCompareQuote={() => router.push(AMOUNT_ROUTE)}
          />
        )}
      </StageSection>

      <StageSection area="form" className="min-h-0">
        {receipt === undefined ? (
          status === "error" ? null : (
            <CompareSkeleton>
              <DataSourceBadge provider="ondo" />
            </CompareSkeleton>
          )
        ) : receipt.status === "blocked" ? (
          REASON_STATE[receipt.reason] === "unsupported-asset" && assets.length > 0 ? (
            <VerifiedAlternatives assets={assets} onSelect={selectAsset} />
          ) : null
        ) : second ? (
          <SecondIssuerCard identity={second} symbol={selectedAsset} />
        ) : (
          <p className="max-w-prose text-sm leading-relaxed text-content-subtle">
            {formatCopy(UI_STRINGS.singleIssuer, { ticker: selectedAsset })}
          </p>
        )}
      </StageSection>
    </>
  );
}
