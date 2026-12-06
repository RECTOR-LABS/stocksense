import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { describe, expect, it } from "vitest";

import { DataSourceBadge } from "@/components/providers/data-source-badge";
import { BadgeProviderSchema } from "@/lib/contracts/entities";
import { UI_STRINGS } from "@/lib/copy/deck";

describe("DataSourceBadge attribution text", () => {
  it("renders all seven providers with their attribution text", () => {
    expect([...Object.keys(UI_STRINGS.attributionText)].sort()).toEqual(
      [...BadgeProviderSchema.options].sort(),
    );

    render(
      <div>
        {BadgeProviderSchema.options.map((provider) => (
          <DataSourceBadge key={provider} provider={provider} />
        ))}
      </div>,
    );

    for (const provider of BadgeProviderSchema.options) {
      expect(screen.getByText(UI_STRINGS.attributionText[provider])).toBeInTheDocument();
    }
  });

  it("carries the CoinGecko phrase from the attribution guide", () => {
    render(<DataSourceBadge provider="coingecko" />);
    expect(screen.getByText("Data provided by CoinGecko")).toBeInTheDocument();
  });
});

describe("DataSourceBadge third-party logo", () => {
  it("links the official CoinGecko logo asset only for coingecko", () => {
    render(<DataSourceBadge provider="coingecko" />);

    const logo = screen.getByRole("img", { name: "CoinGecko" });
    expect(logo).toHaveAttribute("src", "/brand/third-party/coingecko-logo.svg");
    expect(logo.closest("a")).toHaveAttribute("href", "https://www.coingecko.com");
    expect(logo.closest("a")).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders text-only (no logo image) for providers without a fetched asset", () => {
    for (const provider of BadgeProviderSchema.options.filter((p) => p !== "coingecko")) {
      const { container } = render(<DataSourceBadge provider={provider} />);
      expect(container.querySelector("img")).toBeNull();
      container.remove();
    }
  });
});

describe("DataSourceBadge accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(
      <div>
        <DataSourceBadge provider="coingecko" />
        <DataSourceBadge provider="alpaca" />
        <DataSourceBadge provider="ondo" />
      </div>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
