import { cn } from "cn";

/**
 * The verbatim non-advisory notice (SPEC-UIUX §5.3), rendered in every
 * screen footer. A literal until the copy-deck task absorbs it — the
 * same disclosed-literal pattern as the Task 30 chart labels.
 */
const NON_ADVISORY_NOTICE =
  "StockSense provides an informational comparison and non-broadcast simulation, not investment, legal, or tax advice. A tokenized stock is not a share. Premiums, discounts, and impact estimates are not profit forecasts. You are responsible for reviewing issuer terms and local eligibility.";

export function FooterNotice({ className }: { className?: string }) {
  return (
    <footer
      data-slot="footer-notice"
      className={cn("pt-10 pb-8 text-sm text-content-muted", className)}
    >
      <p className="max-w-[72ch]">{NON_ADVISORY_NOTICE}</p>
    </footer>
  );
}
