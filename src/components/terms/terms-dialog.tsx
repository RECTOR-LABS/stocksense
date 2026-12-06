"use client";

import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { DetailSurface, useIsDesktopViewport } from "@/components/ui/detail-surface";
import { DrawerClose } from "@/components/ui/drawer";
import { EVIDENCE } from "@/lib/config/evidence.generated";
import { STAGE_ROUTES, useShellStore } from "@/lib/state/shell-store";
import { UI_STRINGS } from "@/lib/copy/deck";

/** Issuer-doc URLs from a symbol's evidence manifest (Tasks 7/14). */
export interface IssuerDocs {
  xstocksTermsUrl: string | null;
  ondoDocsUrl: string | null;
}

/**
 * The identity evidence manifests are the only doc-URL source (SPEC-BE
 * §5.1 IssuerTerms): missing entries resolve to `null` and the surface
 * renders the honest unavailable-docs notice — never a fabricated URL.
 */
export function issuerDocsFor(symbol: string): IssuerDocs {
  const manifest = EVIDENCE.manifests[symbol.toLowerCase()];
  return {
    xstocksTermsUrl: manifest?.issuerDocs.xstocksTermsUrl ?? null,
    ondoDocsUrl: manifest?.issuerDocs.ondoDocsUrl ?? null,
  };
}

/**
 * One prominent link-out row (SPEC-UIUX §3 terms row: "opened
 * prominently"). The visible deck label is the accessible name.
 */
function DocLink({ label, href }: { label: string; href: string }) {
  return (
    <a
      data-slot="terms-doc-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-card px-4 py-3 text-sm font-medium text-content-emphasis hover:bg-bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
    >
      <span>{label}</span>
      <ExternalLink aria-hidden className="size-4 shrink-0 text-content-subtle" />
    </a>
  );
}

/**
 * The honest absence (SPEC-FE §9 Terms row: "Issuer doc unavailable ⇒
 * notice with last observed terms timestamp"). The observed timestamp
 * renders inline only when no doc row exists to carry the labelled row —
 * the timestamp renders exactly once (review finding, fix round 1).
 */
function DocUnavailableNotice({ termsObservedAt }: { termsObservedAt: string | null }) {
  return (
    <p
      data-slot="terms-doc-unavailable"
      className="max-w-prose text-sm leading-relaxed text-content-subtle"
    >
      {UI_STRINGS.terms.docUnavailable}
      {termsObservedAt === null ? null : (
        <span className="ml-1 font-mono text-xs tabular-nums">
          {termsObservedAt}
        </span>
      )}
    </p>
  );
}

/**
 * The issuer terms body (SPEC-FE §2 route 7): xStocks availability
 * restrictions and Ondo eligibility docs as prominent link-outs, with
 * `termsObservedAt` when observed copy exists from evidence. Link-out
 * only — the surface never fetches issuer docs.
 */
export function TermsContent({
  symbol,
  termsObservedAt,
}: {
  symbol: string;
  /** Observed-at timestamp of the terms copy, when evidence carries one. */
  termsObservedAt?: string | null;
}) {
  const s = UI_STRINGS.terms;
  const docs = issuerDocsFor(symbol);
  const observedAt = termsObservedAt ?? null;
  const xstocks = docs.xstocksTermsUrl;
  const ondo = docs.ondoDocsUrl;

  return (
    <div data-slot="terms-surface" className="flex flex-col gap-2">
      {xstocks === null && ondo === null ? (
        <DocUnavailableNotice termsObservedAt={observedAt} />
      ) : (
        <>
          {xstocks === null ? (
            <DocUnavailableNotice termsObservedAt={null} />
          ) : (
            <DocLink label={s.xstocksRestrictions} href={xstocks} />
          )}
          {ondo === null ? (
            <DocUnavailableNotice termsObservedAt={null} />
          ) : (
            <DocLink label={s.ondoEligibility} href={ondo} />
          )}
          {observedAt === null ? null : (
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-content-subtle">{s.observedAtLabel}</span>
              <span className="font-mono tabular-nums text-content-default">
                {observedAt}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The issuer terms surface as the repo's one dialog/drawer pair
 * (SPEC-FE §1.4 via DetailSurface): Dialog on desktop, vaul drawer with
 * the grab handle on mobile — authored once. "Back to flow" closes the
 * overlay; the flow it returns to is the stage underneath.
 */
export function TermsDialog({
  symbol,
  termsObservedAt,
}: {
  symbol: string;
  termsObservedAt?: string | null;
}) {
  // The dialog and drawer wrappers come from separate Radix module
  // instances, so the close control is the mounted branch's own
  // primitive — the same seam that chose the surface.
  const Close = useIsDesktopViewport() ? DialogClose : DrawerClose;
  return (
    <DetailSurface
      trigger={
        <Button
          type="button"
          variant="outline"
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          {UI_STRINGS.reviewIssuerTerms}
        </Button>
      }
      title={UI_STRINGS.terms.heading}
    >
      <TermsContent symbol={symbol} termsObservedAt={termsObservedAt} />
      <Close asChild>
        <Button
          type="button"
          variant="outline"
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          {UI_STRINGS.backToFlow}
        </Button>
      </Close>
    </DetailSurface>
  );
}

/**
 * The `/terms` route fallback (SPEC-FE §2 route 7: "modal or route"):
 * the same body for the selected asset, with Back to flow returning to
 * the persisted stage's route — the entry when no stage is active.
 */
export function TermsRouteFallback() {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const stage = useShellStore((state) => state.stage);
  const router = useRouter();

  const backRoute: string =
    stage === "loading" ? STAGE_ROUTES.selecting_asset : STAGE_ROUTES[stage];

  return (
    <section
      data-slot="terms-route"
      className="flex h-full flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h1 className="text-2xl font-semibold tracking-tight text-content-emphasis">
        {UI_STRINGS.terms.heading}
      </h1>
      <TermsContent symbol={selectedAsset} />
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => router.push(backRoute)}
          className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          {UI_STRINGS.backToFlow}
        </Button>
      </div>
    </section>
  );
}
