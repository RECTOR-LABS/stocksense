"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { BlockedReceiptView, blockedCopyCtx } from "@/components/blocked/blocked-receipt-view";
import { TransportError } from "@/components/blocked/transport-error";
import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { SessionPill } from "@/components/session/session-pill";
import { StageSection } from "@/components/shell/stage-section";
import { TermsDialog } from "@/components/terms/terms-dialog";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Receipt, RiskGroup } from "@/lib/contracts/receipt";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { useShellStore } from "@/lib/state/shell-store";
import { useReceipt } from "@/lib/state/use-receipt";

/** Route 6 (SPEC-FE §2): the risks screen leads to the decision receipt. */
const RECEIPT_ROUTE = "/receipt";

/**
 * One disclosure evidence row: deck label left, receipt value right.
 * Provider-derived numbers carry an adjacent attribution badge (§7).
 */
function EvidenceRow({
  label,
  badge,
  children,
}: {
  label: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="shrink-0 text-xs text-content-subtle">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-start gap-1.5 text-right text-sm text-content-default sm:justify-end">
        {children}
        {badge}
      </dd>
    </div>
  );
}

/**
 * The verified-finding badge (§8): a factual status chip in the brand's
 * accent hue — status hues live only in badges, never surfaces.
 */
function VerifiedBadge() {
  return (
    <Badge className="border-transparent bg-brand-subtle text-brand-text">
      {UI_STRINGS.risks.verifiedOnchain}
    </Badge>
  );
}

/**
 * Disclosure content for one risk group: the receipt's own evidence for
 * that group. Verified onchain findings (enforced hook, retained delegate
 * authorities, an onchain pause) render only when the `onchain` evidence
 * itself marks them — factual, never scoring (§8).
 */
function GroupEvidence({ receipt, group }: { receipt: Receipt; group: RiskGroup }) {
  const labels = UI_STRINGS.risks.findings;
  switch (group) {
    case "not_a_share":
      return (
        <>
          <EvidenceRow label={labels.token}>
            <span>{receipt.variant.rawSymbol}</span>
          </EvidenceRow>
          <EvidenceRow label={labels.tokenMint}>
            <span className="font-mono text-xs break-all">{receipt.variant.mint}</span>
          </EvidenceRow>
        </>
      );
    case "issuer_custody": {
      const hookVerified = receipt.onchain.transferHookState === "enforced";
      const hookWarning = receipt.warnings.find(
        (warning) => warning.kind === "enforced_hook_or_delegate",
      );
      return (
        <>
          <EvidenceRow label={labels.issuer}>{receipt.variant.issuer.name}</EvidenceRow>
          <EvidenceRow
            label={labels.transferHook}
            badge={hookVerified ? <VerifiedBadge /> : undefined}
          >
            <span>{receipt.onchain.transferHookState}</span>
            {receipt.onchain.transferHookProgramId ? (
              <span className="font-mono text-xs break-all">
                {receipt.onchain.transferHookProgramId}
              </span>
            ) : null}
            {hookVerified && hookWarning ? (
              <span className="w-full text-left text-xs leading-relaxed text-content-subtle">
                {hookWarning.message}
              </span>
            ) : null}
          </EvidenceRow>
          {receipt.onchain.mintAuthority ? (
            <EvidenceRow label={labels.mintAuthority} badge={<VerifiedBadge />}>
              <span className="font-mono text-xs break-all">
                {receipt.onchain.mintAuthority}
              </span>
            </EvidenceRow>
          ) : null}
          {receipt.onchain.freezeAuthority ? (
            <EvidenceRow label={labels.freezeAuthority} badge={<VerifiedBadge />}>
              <span className="font-mono text-xs break-all">
                {receipt.onchain.freezeAuthority}
              </span>
            </EvidenceRow>
          ) : null}
        </>
      );
    }
    case "exit_reality":
      return (
        <>
          <EvidenceRow label={labels.redemptionOperations}>
            {receipt.onchain.issuer.allowedOperations.length > 0
              ? receipt.onchain.issuer.allowedOperations.join(" · ")
              : "—"}
          </EvidenceRow>
          {receipt.onchain.paused ? (
            <EvidenceRow
              label={labels.onchainPause}
              badge={
                <>
                  <VerifiedBadge />
                  <DataSourceBadge provider="solana" />
                </>
              }
            >
              <span className="tabular-nums">{receipt.onchain.pausedObservedSlot}</span>
              <span className="text-xs text-content-subtle">
                {receipt.onchain.pausedObservedAt}
              </span>
            </EvidenceRow>
          ) : null}
        </>
      );
    case "corporate_actions": {
      const pending =
        receipt.multiplier.api.newMultiplier !== null &&
        receipt.multiplier.api.activationDateTime !== null;
      return (
        <>
          <EvidenceRow
            label={labels.currentMultiplier}
            badge={<DataSourceBadge provider="xstocks" />}
          >
            <span className="tabular-nums">{receipt.multiplier.api.currentMultiplier}</span>
          </EvidenceRow>
          {pending ? (
            <>
              <EvidenceRow label={labels.pendingChange}>
                <span className="tabular-nums">{receipt.multiplier.api.newMultiplier}</span>
              </EvidenceRow>
              <EvidenceRow label={labels.activation}>
                <span className="tabular-nums">
                  {receipt.multiplier.api.activationDateTime}
                </span>
              </EvidenceRow>
            </>
          ) : null}
        </>
      );
    }
    case "market_session_region":
      return (
        <>
          <EvidenceRow label={labels.sessionHours}>
            <span className="tabular-nums">
              {receipt.session.regular_open} {UI_STRINGS.sessionPill.rangeSeparator}{" "}
              {receipt.session.regular_close}
            </span>
          </EvidenceRow>
          {receipt.session.next_open ? (
            <EvidenceRow label={labels.nextOpen}>
              <span className="tabular-nums">{receipt.session.next_open}</span>
            </EvidenceRow>
          ) : null}
        </>
      );
  }
}

/**
 * The five §5.2 risk groups (SPEC-UIUX §3.1 step 4): each shows the
 * novice-first one-liner from the receipt's own risks (server-substituted
 * deck copy), with the group's evidence behind a "Learn more" disclosure.
 * Plain rows only — no nested card inside the accordion detail.
 */
function RiskGroups({ receipt }: { receipt: Receipt }) {
  return (
    <Accordion
      type="single"
      collapsible
      data-slot="risk-groups"
      className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-card p-6"
    >
      {receipt.risks.map((risk) => (
        <AccordionItem key={risk.group} value={risk.group} className="border-border-subtle">
          <p className="pb-2 text-sm leading-relaxed text-content-default">{risk.text}</p>
          <AccordionTrigger>
            <span className="text-sm font-medium text-content-emphasis">
              {UI_STRINGS.risks.groups[risk.group]}
            </span>
            <span className="text-xs font-normal text-content-subtle">
              {UI_STRINGS.learnMore}
            </span>
          </AccordionTrigger>
          <AccordionContent>
            <dl className="flex flex-col gap-2">
              <GroupEvidence receipt={receipt} group={risk.group} />
            </dl>
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}

/** Risks-surface skeleton (SPEC-FE §7 loading row): attribution stays visible. */
function RisksSkeleton({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6">
      <div className="flex items-center gap-2">
        <DataSourceBadge provider="coingecko" />
        <DataSourceBadge provider="jupiter" />
      </div>
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-3/4" />
      {children}
    </div>
  );
}

/**
 * `/risks` (SPEC-FE §2 route 4, SPEC-UIUX §3.1 step 4): the stored
 * receipt's five risk groups plus verified onchain findings — no refetch,
 * one fetch per flow. The issuer-halt warning renders inline above the
 * groups (§8: explains halt ≠ onchain pause); blocked receipts render
 * `BlockedReceiptView` inline, matching `/compare` and `/amount`.
 */
export function RisksScreen() {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const receipt = useShellStore((state) => state.receipt);
  const router = useRouter();
  const { status, refresh } = useReceipt();

  const ok = receipt?.status === "ok" ? receipt : null;
  const blocked = receipt?.status === "blocked" ? receipt : null;
  const loading = status === "loading";
  const pending = loading || receipt === undefined;
  const haltWarning =
    ok?.warnings.some((warning) => warning.kind === "issuer_halt") ?? false;

  return (
    <>
      <StageSection
        area="header"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-content-emphasis">
          {selectedAsset}
        </h1>
        {ok ? <SessionPill session={ok.session} /> : null}
      </StageSection>

      <StageSection area="ref" className="min-h-0">
        {pending ? (
          status === "error" ? (
            <TransportError onRetry={refresh} />
          ) : (
            <RisksSkeleton>
              {loading ? (
                <p className="text-sm text-content-subtle">{UI_STRINGS.queueSkeleton}</p>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={refresh}
                  className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {UI_STRINGS.refresh}
                </Button>
              )}
            </RisksSkeleton>
          )
        ) : blocked ? (
          <BlockedReceiptView receipt={blocked} ctx={blockedCopyCtx(selectedAsset)} />
        ) : ok ? (
          <div className="flex h-full flex-col gap-4" data-slot="risks-content">
            <h2 className="text-lg font-semibold tracking-tight text-content-emphasis">
              {UI_STRINGS.risks.heading}
            </h2>
            {haltWarning ? (
              <div
                data-slot="inline-banner"
                role="status"
                className="flex items-start gap-2 rounded-lg border border-border-subtle bg-warning-subtle px-3 py-2 text-sm text-warning-emphasis"
              >
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  {formatCopy(UI_STRINGS.haltVsPauseWarning, {
                    variant: ok.variant.rawSymbol,
                  })}
                </span>
              </div>
            ) : null}
            <RiskGroups receipt={ok} />
          </div>
        ) : null}
      </StageSection>

      <StageSection area="form" className="min-h-0">
        {pending && status !== "error" ? (
          <div className="flex h-full flex-col items-start justify-end gap-4 rounded-2xl border border-border-subtle bg-card p-6">
            <Skeleton className="h-9 w-44" />
          </div>
        ) : ok ? (
          <div className="flex h-full flex-col items-start justify-end gap-4 rounded-2xl border border-border-subtle bg-card p-6">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={() => router.push(RECEIPT_ROUTE)}
                className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
              >
                {UI_STRINGS.continueToReceipt}
              </Button>
              <TermsDialog symbol={selectedAsset} />
            </div>
          </div>
        ) : null}
      </StageSection>
    </>
  );
}
