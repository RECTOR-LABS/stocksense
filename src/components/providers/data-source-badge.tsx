import type { BadgeProvider } from "@/lib/contracts/entities";
import { UI_STRINGS } from "@/lib/copy/deck";
import { Badge } from "@/components/ui/badge";

/**
 * Provider attribution chip (SPEC-FE §6.2, SPEC-UIUX §7): required adjacent
 * to any rendered provider-derived number. Text per the attribution guide;
 * the official linked logo renders only for providers whose brand asset was
 * fetched from the vendor's own media kit (CoinGecko only today) — a
 * text-only rendering is the documented fallback for everyone else.
 */

const THIRD_PARTY_LOGOS: Partial<
  Record<BadgeProvider, { src: string; href: string; alt: string }>
> = {
  coingecko: {
    src: "/brand/third-party/coingecko-logo.svg",
    href: "https://www.coingecko.com",
    alt: UI_STRINGS.providerNames.coingecko,
  },
};

export interface DataSourceBadgeProps {
  provider: BadgeProvider;
}

export function DataSourceBadge({ provider }: DataSourceBadgeProps) {
  const logo = THIRD_PARTY_LOGOS[provider];

  return (
    <Badge
      variant="outline"
      data-slot="data-source-badge"
      data-provider={provider}
      className="gap-1 px-1.5 py-0 text-[10px] font-normal text-content-subtle"
    >
      {logo ? (
        <a
          href={logo.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex rounded-[6px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70"
        >
          <img src={logo.src} alt={logo.alt} className="size-3.5" />
        </a>
      ) : null}
      {UI_STRINGS.attributionText[provider]}
    </Badge>
  );
}
