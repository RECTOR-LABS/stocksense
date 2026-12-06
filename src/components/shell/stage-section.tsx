import type { ComponentProps } from "react";

import { cn } from "cn";

/** Composition region names (SPEC-FE §1.4 grid-morph contract). */
export type GridArea =
  | "header"
  | "switcher"
  | "explain"
  | "ref"
  | "form"
  | "hero"
  | "evidence"
  | "tx"
  | "integrity"
  | "skeleton";

/** Static literal classes so the Tailwind compiler sees every placement. */
const gridAreaClassNameMap: Record<GridArea, string> = {
  header: "[grid-area:header]",
  switcher: "[grid-area:switcher]",
  explain: "[grid-area:explain]",
  ref: "[grid-area:ref]",
  form: "[grid-area:form]",
  hero: "[grid-area:hero]",
  evidence: "[grid-area:evidence]",
  tx: "[grid-area:tx]",
  integrity: "[grid-area:integrity]",
  skeleton: "[grid-area:skeleton]",
};

export interface StageSectionProps extends ComponentProps<"section"> {
  area: GridArea;
}

/**
 * Placement component (SPEC-FE §1.4): assigns a region of the
 * persistent composition to its `grid-area` slot. Content morphs in
 * place; sections never unmount between stages.
 */
export function StageSection({ area, className, ...props }: StageSectionProps) {
  return (
    <section
      data-slot="stage-section"
      data-area={area}
      className={cn("min-w-0", gridAreaClassNameMap[area], className)}
      {...props}
    />
  );
}
