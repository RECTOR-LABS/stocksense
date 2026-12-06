"use client";

import { ExternalLink } from "lucide-react";

import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { BadgeProvider } from "@/lib/contracts/entities";
import type { NumericField as NumericFieldData } from "@/lib/contracts/numeric";
import { UI_STRINGS } from "@/lib/copy/deck";

/**
 * Contract-shaped numeric value (SPEC-FE §6.1, SPEC-UIUX §6): the value
 * formatted per its unit, right-aligned tabular figures, the evidence link
 * on/adjacent to the number (Task-40 ruling: scheme pointers have no
 * resolvable URL — default keeps the row compact with the pointer in the
 * tooltip; `sourceDetail="text"` renders the pointer verbatim on provenance
 * surfaces), metadata (asOf, bases, formula version) in the tooltip, and
 * the app-computed vs provider-returned visual tag — never attributing an
 * app formula to a provider.
 */

const SOURCE_SCHEME_PROVIDER: Record<string, BadgeProvider> = {
  "coingecko:": "coingecko",
  "geckoterminal:": "geckoterminal",
  "solana_rpc:": "solana",
  "alpaca:": "alpaca",
  "xstocks:": "xstocks",
  "jupiter:": "jupiter",
  "ondo_docs:": "ondo",
};

/** Derives the attribution provider from a sourceRef scheme; null = unknown scheme (never a misattribution). */
export function providerFromSourceRef(sourceRef: string): BadgeProvider | null {
  for (const [scheme, provider] of Object.entries(SOURCE_SCHEME_PROVIDER)) {
    if (sourceRef.startsWith(scheme)) return provider;
  }
  return null;
}

/**
 * Task-40 evidence-pointer ruling: only http(s) sourceRefs resolve to a
 * navigable web page. Scheme pointers (`jupiter:`, `alpaca:`,
 * `geckoterminal:`, `receipt:` …) are evidence identifiers, not URLs —
 * they render verbatim as text beside the number (never a link that
 * cannot navigate, never a fabricated resolution).
 */
export function isResolvableSourceRef(sourceRef: string): boolean {
  return /^https?:\/\//i.test(sourceRef);
}

const USD_FORMAT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const PERCENT_FORMAT = new Intl.NumberFormat("en-US", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const PLAIN_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

export function formatFieldValue(field: NumericFieldData): string {
  if (field.unit === "usd") return USD_FORMAT.format(field.value);
  if (field.unit === "percent") return PERCENT_FORMAT.format(field.value / 100);
  return `${PLAIN_FORMAT.format(field.value)} ${field.unit}`;
}

export interface NumericFieldProps {
  field: NumericFieldData;
  /** The number's name in the surrounding view — the evidence link's accessible name. */
  label: string;
  kind?: "app" | "provider";
  /**
   * Verbatim scheme-pointer text beside the number (provenance surfaces).
   * Default keeps the row compact: no dead link, the pointer travels in
   * the tooltip.
   */
  sourceDetail?: "text";
}

export function NumericField({
  field,
  label,
  kind = "provider",
  sourceDetail,
}: NumericFieldProps) {
  const { evidenceFor, asOfLabel, priceBasisLabel, amountBasisLabel, basisSeparator, formulaLabel } =
    UI_STRINGS.numericField;

  return (
    <span data-slot="numeric-field" className="inline-flex items-center justify-end gap-1.5">
      <TooltipProvider>
        <Tooltip delayDuration={0}>
          <TooltipTrigger asChild>
            <span
              data-slot="numeric-field-meta"
              tabIndex={0}
              className="inline-flex items-center justify-end gap-1.5 rounded-[6px] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span data-slot="numeric-field-value" className="text-right tabular-nums">
                {formatFieldValue(field)}
              </span>
              {kind === "app" ? (
                <span
                  data-slot="numeric-field-tag"
                  className="rounded-full border border-border px-1.5 text-[10px] leading-4 text-content-subtle"
                >
                  {UI_STRINGS.appCalculatedTag}
                </span>
              ) : null}
            </span>
          </TooltipTrigger>
          <TooltipContent className="flex flex-col gap-0.5 tabular-nums">
            <span>
              {asOfLabel} {field.asOf}
            </span>
            <span>
              {priceBasisLabel} {field.priceBasis} {basisSeparator} {amountBasisLabel}{" "}
              {field.amountBasis}
            </span>
            <span>
              {formulaLabel} {field.formulaVersion}
            </span>
            <span className="break-all">
              {UI_STRINGS.sourceLink} {field.sourceRef}
            </span>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {kind === "provider" ? <ProviderBadge sourceRef={field.sourceRef} /> : null}
      {sourceDetail === "text" && !isResolvableSourceRef(field.sourceRef) ? (
        <span
          data-slot="numeric-field-source"
          title={`${evidenceFor} ${label}`}
          className="max-w-full text-right font-mono text-[11px] leading-4 break-all text-content-subtle"
        >
          {field.sourceRef}
        </span>
      ) : null}
      {isResolvableSourceRef(field.sourceRef) ? (
        <a
          href={field.sourceRef}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${evidenceFor} ${label}`}
          className="inline-flex items-center rounded-[6px] text-content-subtle underline-offset-2 hover:text-content-default focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          <ExternalLink aria-hidden className="size-3" />
        </a>
      ) : null}
    </span>
  );
}

function ProviderBadge({ sourceRef }: { sourceRef: string }) {
  const provider = providerFromSourceRef(sourceRef);
  return provider ? <DataSourceBadge provider={provider} /> : null;
}
