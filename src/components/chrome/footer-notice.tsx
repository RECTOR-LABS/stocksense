import { UI_STRINGS } from "@/lib/copy/deck";
import { cn } from "cn";

/** The verbatim non-advisory notice (SPEC-UIUX §5.3), rendered in every screen footer. */
const NON_ADVISORY_NOTICE = UI_STRINGS.nonAdvisoryNotice;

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
