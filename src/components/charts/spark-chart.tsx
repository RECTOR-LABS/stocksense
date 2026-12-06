import { ExternalLink } from "lucide-react";

import { UI_STRINGS } from "@/lib/copy/deck";

/**
 * Hand-rolled context-labelled sparkline (Task 30): one polyline over
 * the caller's points, an accessible name, and a provenance link to
 * the source the line was drawn from. No timeframe switcher — the
 * chart always shows exactly the window its caller pinned.
 */

export interface SparkChartProps {
  points: number[];
  label: string;
  sourceRef: string;
}

const VIEW_WIDTH = 100;
const VIEW_HEIGHT = 32;
const EDGE_INSET = 1;

function polylinePoints(points: number[]): string | null {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  return points
    .map((value, index) => {
      const x =
        EDGE_INSET + (index / (points.length - 1)) * (VIEW_WIDTH - EDGE_INSET * 2);
      const y =
        EDGE_INSET + (1 - (value - min) / span) * (VIEW_HEIGHT - EDGE_INSET * 2);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

export function SparkChart({ points, label, sourceRef }: SparkChartProps) {
  const line = polylinePoints(points);

  return (
    <figure data-slot="spark-chart" className="flex flex-col gap-1">
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-8 w-full"
      >
        {line ? (
          <polyline
            points={line}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            className="stroke-chart-1"
          />
        ) : null}
      </svg>
      <figcaption className="text-xs text-content-subtle">
        <a
          href={sourceRef}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-sm underline decoration-border-default underline-offset-2 hover:text-content-default focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          <ExternalLink aria-hidden className="size-3" />
          {UI_STRINGS.sourceLink}
        </a>
      </figcaption>
    </figure>
  );
}
