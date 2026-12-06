"use client";

import { Inbox } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Kbd } from "@/components/ui/kbd";
import type { SupportedAsset } from "@/lib/config/evidence.generated";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { STAGE_ROUTES, useShellStore } from "@/lib/state/shell-store";
import { cn } from "cn";

export interface CardSelectorProps {
  /** The admitted catalogue assets, in catalogue order. */
  assets: SupportedAsset[];
  /** Id of the element that names the switcher group. */
  labelId: string;
}

/**
 * The asset switcher (SPEC-UIUX §2/§13 `selecting_asset`): one card per
 * server-loaded admitted asset — never a ticker grid or searchable
 * directory; catalogue breadth is configuration (SPEC-BE §2.3) and the
 * cards re-render from whatever the catalogue admits. The shell store
 * preselects NVDA on every fresh session; the preselected card carries
 * the emerald selection ring (the one brand-hue mark on this screen) and
 * the primary "Understand {ticker}" CTA with the kbd chip, while every
 * card offers the soft-ring hover affordance and the pinned
 * `fade-in-blur` entrance. Choosing a card selects the asset — which
 * resets the previous asset's receipt continuity — and advances to the
 * analyzing route. A catalogue that admits nothing renders the designed
 * zero-admission empty state (SPEC-UIUX §14): deck-resident copy on the
 * Empty pattern — honest and fail-closed, no skeleton pretending a card
 * is coming, no fabricated card.
 */
export function CardSelector({ assets, labelId }: CardSelectorProps) {
  const selectedAsset = useShellStore((state) => state.selectedAsset);
  const selectAsset = useShellStore((state) => state.selectAsset);
  const router = useRouter();

  if (assets.length === 0) {
    return (
      <Empty
        data-slot="catalogue-empty"
        className="h-full rounded-2xl border border-border-subtle bg-card motion-safe:animate-fade-in-blur"
      >
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Inbox aria-hidden />
          </EmptyMedia>
          <EmptyTitle>{UI_STRINGS.catalogueEmpty.title}</EmptyTitle>
          <EmptyDescription>{UI_STRINGS.catalogueEmpty.description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div role="group" aria-labelledby={labelId} className="grid gap-4 sm:grid-cols-2">
      {assets.map((asset) => {
        const selected = asset.symbol === selectedAsset;
        return (
          <div
            key={asset.symbol}
            data-slot="asset-card"
            data-selected={selected ? "true" : undefined}
            className={cn(
              "flex flex-col items-start justify-between gap-6 rounded-2xl border border-border-subtle bg-card p-6",
              "ring-border-subtle hover:ring-4",
              "motion-safe:animate-fade-in-blur",
              selected ? "ring-2 ring-brand-strong" : "ring-1",
            )}
          >
            <span className="text-2xl font-semibold text-content-emphasis">
              {asset.symbol}
            </span>
            <Button
              type="button"
              variant={selected ? "primary" : "outline"}
              aria-current={selected ? "true" : undefined}
              className="focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={() => {
                if (!selected) selectAsset(asset.symbol);
                router.push(STAGE_ROUTES.analyzing);
              }}
            >
              {formatCopy(UI_STRINGS.understandAsset, { ticker: asset.symbol })}
              {selected ? <Kbd className="hidden md:inline-block">↵</Kbd> : null}
            </Button>
          </div>
        );
      })}
    </div>
  );
}
