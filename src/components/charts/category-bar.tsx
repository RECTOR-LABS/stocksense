import { motion } from "motion/react";

import { EASE_OUT_EXPO } from "@/components/motion/entrance";
import type { BadgeProvider } from "@/lib/contracts/entities";
import { UI_STRINGS } from "@/lib/copy/deck";
import { Badge } from "@/components/ui/badge";
import { cn } from "cn";

/**
 * Hand-rolled stacked composition bar (Task 30): one horizontal data
 * mark per receipt composition segment. Emerald/teal chart ramp sits
 * on the marks only — the chrome around them stays neutral. Every
 * segment is named in the accessible label and the legend row, so no
 * reading ever relies on color alone.
 */

const SEGMENT_MARKS = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
] as const;

const PROVIDER_LABELS: Record<BadgeProvider, string> = UI_STRINGS.providerNames;

export interface CategoryBarProps {
  segments: Array<{
    label: string;
    value: number;
    sourceChip?: { provider: BadgeProvider };
  }>;
  total: number;
  /**
   * The receipt's assembling moment (Task 47): segments grow to their
   * proportions, source chips pop in with scale-in after them. Opt-in —
   * transform/opacity only, and the caller passes its reduced-motion
   * decision, so the default rendering never animates.
   */
  choreograph?: boolean;
}

export function CategoryBar({ segments, total, choreograph = false }: CategoryBarProps) {
  if (segments.length === 0) return null;

  // One rounding site: width and accessible name always agree.
  const rendered = segments.map((segment, index) => ({
    ...segment,
    mark: SEGMENT_MARKS[index % SEGMENT_MARKS.length],
    percent: Math.round((segment.value / total) * 1000) / 10,
  }));

  return (
    <figure data-slot="category-bar" className="flex flex-col gap-2">
      <div
        role="img"
        aria-label={rendered
          .map((segment) => `${segment.label} ${segment.percent}%`)
          .join(", ")}
        className="flex h-2 w-full overflow-hidden rounded-full bg-bg-muted"
      >
        {rendered.map((segment, index) =>
          choreograph ? (
            <motion.div
              key={segment.label}
              title={segment.label}
              data-slot="category-segment"
              className={cn("h-full", segment.mark)}
              style={{
                width: `${segment.percent}%`,
                transformOrigin: "left",
              }}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{
                duration: 0.35,
                ease: EASE_OUT_EXPO,
                delay: 0.1 + index * 0.1,
              }}
            />
          ) : (
            <div
              key={segment.label}
              title={segment.label}
              data-slot="category-segment"
              className={cn("h-full", segment.mark)}
              style={{ width: `${segment.percent}%` }}
            />
          ),
        )}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-content-subtle">
        {rendered.map((segment, index) => (
          <span
            key={segment.label}
            className="inline-flex items-center gap-1.5 tabular-nums"
          >
            <span aria-hidden className={cn("size-1.5 rounded-full", segment.mark)} />
            {segment.label}
            {segment.sourceChip ? (
              choreograph ? (
                <motion.span
                  data-slot="category-chip"
                  className="inline-flex"
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{
                    duration: 0.2,
                    ease: EASE_OUT_EXPO,
                    delay: 0.8 + index * 0.15,
                  }}
                >
                  <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                    {PROVIDER_LABELS[segment.sourceChip.provider]}
                  </Badge>
                </motion.span>
              ) : (
                <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                  {PROVIDER_LABELS[segment.sourceChip.provider]}
                </Badge>
              )
            ) : null}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
