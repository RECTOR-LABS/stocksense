"use client";

import { CloudOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { UI_STRINGS } from "@/lib/copy/deck";

export interface TransportErrorProps {
  /** The one sanctioned retry (SPEC-FE §9): re-run the current flow. */
  onRetry: () => void;
}

/**
 * Transport-error state (SPEC-FE §5 `transport-error` row): a network or
 * 5xx failure — generic honest copy plus one Retry action. Deliberately
 * not the blocked-receipt styling: a transport failure carries no verdict
 * about the asset, so it never renders as a domain block (no reason, no
 * deck copy, no detail table).
 */
export function TransportError({ onRetry }: TransportErrorProps) {
  const s = UI_STRINGS.transportError;

  return (
    <section
      data-slot="transport-error"
      data-state="transport-error"
      className="flex flex-col items-start gap-3 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-content-emphasis">
        <CloudOff aria-hidden className="size-5 shrink-0" />
        {s.heading}
      </h2>
      <p className="max-w-[60ch] text-sm text-content-subtle">{s.body}</p>
      <Button
        type="button"
        variant="outline"
        onClick={onRetry}
        className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
      >
        {UI_STRINGS.refresh}
      </Button>
    </section>
  );
}
