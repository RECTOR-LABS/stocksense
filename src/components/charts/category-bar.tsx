import type { BadgeProvider } from "@/lib/contracts/entities";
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

const PROVIDER_LABELS: Record<BadgeProvider, string> = {
  coingecko: "CoinGecko",
  geckoterminal: "GeckoTerminal",
  alpaca: "Alpaca",
  xstocks: "xStocks",
  jupiter: "Jupiter",
  ondo: "Ondo",
  solana: "Solana",
};

export interface CategoryBarProps {
  segments: Array<{
    label: string;
    value: number;
    sourceChip?: { provider: BadgeProvider };
  }>;
  total: number;
}

export function CategoryBar({ segments, total }: CategoryBarProps) {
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
        {rendered.map((segment) => (
          <div
            key={segment.label}
            title={segment.label}
            className={cn("h-full", segment.mark)}
            style={{ width: `${segment.percent}%` }}
          />
        ))}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-content-subtle">
        {rendered.map((segment) => (
          <span
            key={segment.label}
            className="inline-flex items-center gap-1.5 tabular-nums"
          >
            <span aria-hidden className={cn("size-1.5 rounded-full", segment.mark)} />
            {segment.label}
            {segment.sourceChip ? (
              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                {PROVIDER_LABELS[segment.sourceChip.provider]}
              </Badge>
            ) : null}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
