"use client";

import { motion } from "motion/react";
import { cn } from "cn";

import { BlockedReceiptView } from "@/components/blocked/blocked-receipt-view";
import { EASE_OUT_EXPO, useEntranceMotion } from "@/components/motion/entrance";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PreviewResponse, PreviewSuccess } from "@/lib/contracts/preview";
import { UI_STRINGS, type FormatContext } from "@/lib/copy/deck";

export interface PreviewViewProps {
  preview: PreviewResponse;
  ctx?: FormatContext;
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-content-subtle">{label}</dt>
      <dd className="min-w-0 text-right font-mono tabular-nums break-all text-content-default">
        {value}
      </dd>
    </div>
  );
}

function RouteHops({ hops }: { hops: PreviewSuccess["routeHops"] }) {
  const s = UI_STRINGS.preview;

  return (
    <section
      data-slot="preview-route-hops"
      className="flex flex-col gap-2 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h3 className="text-sm font-semibold text-content-emphasis">{s.routeHops}</h3>
      <Accordion type="single" collapsible>
        {hops.map((hop, index) => (
          <AccordionItem key={`${hop.ammKey}-${index}`} value={`hop-${index}`}>
            <AccordionTrigger>
              <span>
                {hop.pool.baseTokenSymbol} → {hop.pool.quoteTokenSymbol} · {hop.pool.dex}
              </span>
            </AccordionTrigger>
            <AccordionContent>
              <dl className="flex flex-col gap-2 text-sm">
                <SummaryRow label={s.hopAmmKey} value={hop.ammKey} />
                <SummaryRow label={s.hopAmountIn} value={hop.inAmount} />
                <SummaryRow label={s.hopAmountOut} value={hop.outAmount} />
                <SummaryRow label={s.hopShare} value={`${hop.percent}%`} />
              </dl>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}

function SimulationResult({ simulation }: { simulation: PreviewSuccess["simulation"] }) {
  const s = UI_STRINGS.preview;

  return (
    <section
      data-slot="preview-simulation"
      className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-card p-6"
    >
      <h3 className="text-sm font-semibold text-content-emphasis">{s.simulation}</h3>
      <p
        data-slot="preview-simulation-status"
        data-ok={simulation.ok}
        className="text-sm text-content-default"
      >
        <span className={cn("font-medium", simulation.ok ? null : "text-warning-emphasis")}>
          {simulation.ok ? s.simulationPassed : s.simulationFailed}
        </span>
        {" · "}
        {s.diagnosticId}{" "}
        <span className="font-mono tabular-nums break-all">{simulation.diagnosticId}</span>
      </p>
      {simulation.logs.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-content-subtle">{s.simulationLogs}</p>
          <ul className="flex flex-col gap-1 rounded-xl bg-bg-muted p-4 font-mono text-xs break-all text-content-default">
            {simulation.logs.map((log, index) => (
              <li key={`${index}-${log}`}>{log}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function PreviewSuccessView({ preview }: { preview: PreviewSuccess }) {
  const s = UI_STRINGS.preview;
  // The closing statement is the moment's last element (SPEC-UIUX §15
  // step 4): it fades in after the decoded view has landed, and renders
  // plain under reduced motion.
  const choreograph = useEntranceMotion();
  const statementClassName = "text-sm font-medium text-content-default";

  return (
    <section data-slot="preview-view" className="flex flex-col gap-6">
      <section
        data-slot="preview-summary"
        className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-card p-6"
      >
        <h3 className="text-sm font-semibold text-content-emphasis">
          {s.decodedInstructions}
        </h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{s.colProgram}</TableHead>
              <TableHead>{s.colInstruction}</TableHead>
              <TableHead>{s.colMints}</TableHead>
              <TableHead className="text-right">{s.colRawAmounts}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.decodedInstructions.map((instruction, index) => (
              <TableRow key={`${instruction.program}-${index}`}>
                <TableCell className="font-mono text-xs break-all">{instruction.program}</TableCell>
                <TableCell className="text-sm">{instruction.name}</TableCell>
                <TableCell className="font-mono text-xs break-all">
                  {instruction.mints.map((mint) => (
                    <span key={mint} className="block">
                      {mint}
                    </span>
                  ))}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {instruction.rawAmounts.map((amount) => (
                    <span key={amount} className="block">
                      {amount}
                    </span>
                  ))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <dl className="flex flex-col gap-2 border-t border-border-subtle pt-4 text-sm">
          <SummaryRow
            label={s.feeBps}
            value={preview.feeBps === null ? s.feeUnavailable : String(preview.feeBps)}
          />
          <SummaryRow label={s.slippageBps} value={String(preview.slippageBps)} />
          <SummaryRow label={s.validUntilBlock} value={String(preview.lastValidBlockHeight)} />
          <SummaryRow label={s.expiresAt} value={preview.expiresAt} />
        </dl>
      </section>
      <RouteHops hops={preview.routeHops} />
      <SimulationResult simulation={preview.simulation} />
      {choreograph ? (
        <motion.p
          data-slot="preview-statement"
          className={statementClassName}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO, delay: 0.45 }}
        >
          {UI_STRINGS.nothingSignedOrSent}
        </motion.p>
      ) : (
        <p data-slot="preview-statement" className={statementClassName}>
          {UI_STRINGS.nothingSignedOrSent}
        </p>
      )}
    </section>
  );
}

/** Type guard: the preview response is a blocked receipt, not a success shape. */
function isBlockedReceipt(preview: PreviewResponse): preview is BlockedReceipt {
  return "status" in preview && preview.status === "blocked";
}

/**
 * Unsigned preview view (SPEC-FE §6.5): decoded instructions, route hops
 * with their resolved pool identities, fees/slippage/blockhash expiry, and
 * the simulation result with its diagnostic id — every value rendered from
 * the response only, never re-fetched. The fixed statement "Nothing has
 * been signed or sent." renders directly beneath the transaction summary,
 * and only on a success: a blocked preview renders the blocked receipt
 * view instead and never the statement (SPEC-UIUX §5.4, Task 41 policy).
 */
export function PreviewView({ preview, ctx = {} }: PreviewViewProps) {
  if (isBlockedReceipt(preview)) {
    return <BlockedReceiptView receipt={preview} ctx={ctx} />;
  }
  return <PreviewSuccessView preview={preview} />;
}
