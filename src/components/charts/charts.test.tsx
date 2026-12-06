import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { expect, it } from "vitest";
import { CategoryBar } from "@/components/charts/category-bar";
import { SparkChart } from "@/components/charts/spark-chart";
import { buttonVariants } from "@/components/ui/button";

it("CategoryBar sizes segments proportionally to value/total", () => {
  render(
    <CategoryBar
      segments={[
        { label: "Cash outlay", value: 60 },
        { label: "Network fee", value: 90, sourceChip: { provider: "coingecko" } },
        { label: "Size impact", value: 50, sourceChip: { provider: "jupiter" } },
      ]}
      total={200}
    />,
  );

  expect(screen.getByTitle("Cash outlay").style.width).toBe("30%");
  expect(screen.getByTitle("Network fee").style.width).toBe("45%");
  expect(screen.getByTitle("Size impact").style.width).toBe("25%");
});

it("CategoryBar renders a source chip only for segments that carry one", () => {
  render(
    <CategoryBar
      segments={[
        { label: "Cash outlay", value: 60 },
        { label: "Network fee", value: 40, sourceChip: { provider: "jupiter" } },
      ]}
      total={100}
    />,
  );

  const chips = screen.getAllByText("Jupiter");
  expect(chips).toHaveLength(1);
  expect(screen.queryByText("CoinGecko")).toBeNull();
});

it("CategoryBar has no axe violations", async () => {
  const { container } = render(
    <CategoryBar
      segments={[
        { label: "Cash outlay", value: 101.2 },
        { label: "Network fee", value: 0.4, sourceChip: { provider: "solana" } },
      ]}
      total={101.6}
    />,
  );
  expect(await axe(container)).toHaveNoViolations();
});

it("SparkChart exposes its label accessibly and links the source", () => {
  const sourceRef = "https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/nvda";
  render(<SparkChart points={[1, 3, 2, 5, 4]} label="NVDAx reference, last hour" sourceRef={sourceRef} />);

  expect(screen.getByRole("img", { name: "NVDAx reference, last hour" })).toBeInTheDocument();
  expect(screen.getByRole("link")).toHaveAttribute("href", sourceRef);
});

it("SparkChart has no axe violations", async () => {
  const { container } = render(
    <SparkChart points={[2, 2, 3]} label="USDC price" sourceRef="https://example.com/source" />,
  );
  expect(await axe(container)).toHaveNoViolations();
});

it("Button primary is inverted chrome, not an accent or brand fill", () => {
  const classes = buttonVariants({ variant: "primary" });
  expect(classes).toContain("bg-content-emphasis");
  expect(classes).toContain("text-bg-default");
  expect(classes).not.toContain("bg-accent");
  expect(classes).not.toContain("brand");
});

it("Button secondary and outline differ from primary", () => {
  const primary = buttonVariants({ variant: "primary" });
  expect(buttonVariants({ variant: "secondary" })).not.toBe(primary);
  expect(buttonVariants({ variant: "outline" })).not.toBe(primary);
});

it("Button variants share equal-height geometry", () => {
  for (const variant of ["primary", "secondary", "outline"] as const) {
    expect(buttonVariants({ variant })).toContain("h-9");
  }
});
