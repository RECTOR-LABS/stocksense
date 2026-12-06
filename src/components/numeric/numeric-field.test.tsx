import { fireEvent, render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { formatFieldValue, NumericField } from "@/components/numeric/numeric-field";
import type { NumericField as NumericFieldData } from "@/lib/contracts/numeric";

// jsdom has no ResizeObserver; Radix Popper sizes tooltip content with it.
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const PROVIDER_FIELD: NumericFieldData = {
  value: 101.2,
  unit: "usd",
  priceBasis: "usd",
  amountBasis: "usd",
  sourceRef: "https://api.coingecko.com/api/v3/rwas/markets",
  asOf: "2026-12-02T14:31:02.000Z",
  formulaVersion: "all-in-v1",
};

const APP_FIELD: NumericFieldData = {
  ...PROVIDER_FIELD,
  value: 1.6,
  unit: "percent",
  sourceRef: "formula:all-in-v1",
};

describe("NumericField value formatting", () => {
  it("renders a usd value as currency with tabular, right-aligned figures", () => {
    const { container } = render(<NumericField field={PROVIDER_FIELD} label="total cash outlay" />);

    expect(screen.getByText("$101.20")).toHaveClass("tabular-nums");
    const value = container.querySelector('[data-slot="numeric-field-value"]');
    expect(value).toHaveClass("text-right");
    expect(value?.parentElement).toHaveClass("justify-end");
  });

  it("formats percent values with an explicit +/− sign", () => {
    expect(formatFieldValue({ ...APP_FIELD, value: 1.6 })).toBe("+1.60%");
    expect(formatFieldValue({ ...APP_FIELD, value: -0.4 })).toBe("-0.40%");
    expect(formatFieldValue({ ...APP_FIELD, value: 0 })).toBe("0.00%");
  });

  it("keeps unknown units readable by appending the unit to the number", () => {
    expect(formatFieldValue({ ...PROVIDER_FIELD, value: 0.952, unit: "token" })).toBe(
      "0.952 token",
    );
  });
});

describe("NumericField evidence link", () => {
  it("names the evidence link descriptively, never bare 'link'", () => {
    render(<NumericField field={PROVIDER_FIELD} label="all-in premium" />);

    const evidence = screen.getByRole("link", { name: "evidence for all-in premium" });
    expect(evidence).toHaveAttribute("href", PROVIDER_FIELD.sourceRef);
  });

  // Task-40 scheme-pointer ruling: scheme pointers have no resolvable web
  // URL, so they never render as a navigable link. Default keeps the row
  // compact — the pointer travels in the tooltip instead.
  it("keeps scheme-pointer rows compact by default: no link, pointer in the tooltip", async () => {
    const { container } = render(
      <NumericField
        field={{ ...PROVIDER_FIELD, sourceRef: "jupiter:/order?amount=100" }}
        label="size impact"
      />,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(container.querySelector('[data-slot="numeric-field-source"]')).toBeNull();

    fireEvent.focus(container.querySelector('[data-slot="numeric-field-meta"]') as HTMLElement);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("jupiter:/order?amount=100");
  });

  // Provenance surfaces opt into the verbatim pointer beside the number.
  it("renders the verbatim pointer as text in sourceDetail='text' mode", () => {
    render(
      <NumericField
        field={{ ...PROVIDER_FIELD, sourceRef: "jupiter:/order?amount=100" }}
        label="size impact"
        sourceDetail="text"
      />,
    );

    expect(screen.queryByRole("link")).toBeNull();
    const pointer = screen.getByText("jupiter:/order?amount=100");
    expect(pointer.getAttribute("data-slot")).toBe("numeric-field-source");
  });

  it("keeps http(s) sourceRefs as real evidence links", () => {
    render(<NumericField field={PROVIDER_FIELD} label="reference value" />);

    expect(screen.getByRole("link", { name: "evidence for reference value" })).toBeTruthy();
  });
});

describe("NumericField app-calculated tag", () => {
  it("renders the app-calculated tag with formula version, bases and asOf in the tooltip", async () => {
    const { container } = render(
      <NumericField field={APP_FIELD} label="all-in premium" kind="app" />,
    );

    expect(screen.getByText("app-calculated")).toBeInTheDocument();
    // Never attribute an app-computed number to a provider.
    expect(screen.queryByText("Data provided by CoinGecko")).toBeNull();

    fireEvent.focus(container.querySelector('[data-slot="numeric-field-meta"]') as HTMLElement);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("As of 2026-12-02T14:31:02.000Z");
    expect(tooltip).toHaveTextContent("Price basis usd");
    expect(tooltip).toHaveTextContent("Amount basis usd");
    expect(tooltip).toHaveTextContent("Formula all-in-v1");
  });
});

describe("NumericField provider attribution derived from the sourceRef scheme", () => {
  it("renders the GeckoTerminal badge for a geckoterminal: sourceRef", () => {
    render(
      <NumericField
        field={{ ...PROVIDER_FIELD, sourceRef: "geckoterminal:pools/solana/9qXJF7anRF" }}
        label="pool liquidity"
      />,
    );
    expect(screen.getByText("On-chain data provided by GeckoTerminal")).toBeInTheDocument();
    expect(screen.queryByText("app-calculated")).toBeNull();
  });

  it("renders the solana badge for a solana_rpc: sourceRef", () => {
    render(
      <NumericField
        field={{ ...PROVIDER_FIELD, sourceRef: "solana_rpc:getBlockHeight" }}
        label="observed block height"
      />,
    );
    expect(screen.getByText("Onchain data: Solana RPC")).toBeInTheDocument();
  });

  it("renders the CoinGecko badge for a coingecko: sourceRef", () => {
    render(
      <NumericField
        field={{ ...PROVIDER_FIELD, sourceRef: "coingecko:/api/v3/rwas/markets" }}
        label="reference price"
      />,
    );
    expect(screen.getByText("Data provided by CoinGecko")).toBeInTheDocument();
  });

  it("renders no badge at all for an unknown scheme — never a misattribution", () => {
    render(
      <NumericField
        field={{ ...PROVIDER_FIELD, sourceRef: "mystery:/v1/quote" }}
        label="unknown source"
      />,
    );
    expect(document.querySelector('[data-slot="data-source-badge"]')).toBeNull();
  });
});

describe("NumericField accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(
      <div>
        <NumericField field={PROVIDER_FIELD} label="total cash outlay" />
        <NumericField field={APP_FIELD} label="all-in premium" kind="app" />
      </div>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
