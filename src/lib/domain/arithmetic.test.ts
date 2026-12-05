import { describe, expect, it } from "vitest";

import {
  SIZE_IMPACT_MIN_USD,
  computeAllIn,
  convertAmountUsdToUsdcBase,
  diagnosticSizeImpact,
  pricePerDisplay,
  toDisplayToken,
  toRawFromDisplay,
  type Units,
} from "./arithmetic";

// ---------------------------------------------------------------------------
// Fixtures: m = 1.05 is the SPEC-BE §9.1 known-answer multiplier.
// ---------------------------------------------------------------------------

const NVDAX: Units = { m: "1.05", decimals: 6 };

describe("units conversion (SPEC-BE §5.2)", () => {
  it("m=1.05 known answer units reconcile (SPEC-BE §9.1)", () => {
    expect(toDisplayToken("1", NVDAX)).toBe("1.05");
    expect(pricePerDisplay("105", NVDAX)).toBe("100");

    // raw × P_raw = display × P_display ⇒ 1 × $105 = 1.05 × $100 ⇒ value $105
    const reconciled = computeAllIn({
      outputDisplayToken: toDisplayToken("1", NVDAX),
      referenceAsk: 100,
      inputUsdc: 105,
      externalNetworkFeeUsd: 0,
    });
    expect(reconciled.referenceValue).toBe(105);
    expect(reconciled.totalCashOutlay).toBe(105);
    expect(reconciled.allInBuyPremiumPct).toBe(0);
  });

  it("keeps raw amounts for transactions while display scales", () => {
    expect(toRawFromDisplay("1.05", NVDAX)).toBe("1");
    // 1 / 1.05 does not terminate: half-up at the 12-digit division scale.
    expect(toRawFromDisplay("1", NVDAX)).toBe("0.952380952381");
    expect(toDisplayToken(toRawFromDisplay("2.1", NVDAX), NVDAX)).toBe("2.1");
  });

  it("display-basis price is not divided again", () => {
    expect(pricePerDisplay({ value: "100", priceBasis: "display" }, NVDAX)).toBe("100");
    expect(pricePerDisplay({ value: "105", priceBasis: "raw" }, NVDAX)).toBe("100");
    expect(pricePerDisplay("105", NVDAX)).toBe("100");
  });

  it("throws on non-decimal amounts and non-positive m — never a best-effort number", () => {
    expect(() => toDisplayToken("abc", NVDAX)).toThrow(TypeError);
    expect(() => pricePerDisplay({ value: "abc", priceBasis: "display" }, NVDAX)).toThrow(
      TypeError,
    );
    expect(() => pricePerDisplay({ value: "", priceBasis: "display" }, NVDAX)).toThrow(TypeError);
    expect(() => toDisplayToken("1", { m: "0", decimals: 6 })).toThrow(RangeError);
    expect(() => toRawFromDisplay("", NVDAX)).toThrow(TypeError);
  });
});

describe("convertAmountUsdToUsdcBase", () => {
  it("scales the USDC input to 6-decimal base units", () => {
    expect(convertAmountUsdToUsdcBase(100)).toBe("100000000");
    expect(convertAmountUsdToUsdcBase(101.2)).toBe("101200000");
    expect(convertAmountUsdToUsdcBase(SIZE_IMPACT_MIN_USD)).toBe("25000000");
    expect(convertAmountUsdToUsdcBase(0.005)).toBe("5000");
  });

  it("rounds sub-base-unit remainders half-up, deterministically", () => {
    expect(convertAmountUsdToUsdcBase(0.0000005)).toBe("1");
    expect(convertAmountUsdToUsdcBase(0.0000015)).toBe("2");
    expect(convertAmountUsdToUsdcBase(0.0000004)).toBe("0");
  });
});

describe("all-in arithmetic (SPEC-BE §5.3, ADR-008)", () => {
  const baseInput = {
    outputDisplayToken: "1",
    referenceAsk: 100.0,
    inputUsdc: 101.2,
    externalNetworkFeeUsd: 0.4,
  };

  it("known answer: $101.60 outlay and exactly +1.60% premium", () => {
    const result = computeAllIn(baseInput);
    expect(result.referenceValue).toBe(100);
    expect(result.totalCashOutlay).toBe(101.6);
    expect(`$${result.totalCashOutlay.toFixed(2)}`).toBe("$101.60");
    expect(result.allInBuyPremiumPct).toBeCloseTo(1.6, 10);
    expect(result.allInBuyPremiumPct).toBe(1.6);
    expect(result.lastCloseComparisonPct).toBeNull();
    expect(result.formulaVersion).toBe("all-in-v1");
  });

  it("last-close comparison computes with source/semantics passthrough", () => {
    const result = computeAllIn({
      ...baseInput,
      lastClose: { value: 98, source: "alpaca:daily-bar", semantics: "iex-regular-close" },
    });
    // source/semantics ride along for the caller's receipt labels; the math
    // uses the last-close value against the same outlay (SPEC-BE §5.3).
    expect(result.lastCloseComparisonPct).toBeCloseTo((101.6 / 98 - 1) * 100, 8);
    expect(result.lastCloseComparisonPct).toBeGreaterThan(result.allInBuyPremiumPct);
  });

  it("computes a negative premium as a discount, honestly", () => {
    const result = computeAllIn({
      outputDisplayToken: "1",
      referenceAsk: 100.0,
      inputUsdc: 99,
      externalNetworkFeeUsd: 0,
    });
    expect(result.allInBuyPremiumPct).toBe(-1);
  });

  it("produces no second total — exactly the pinned result fields", () => {
    const result = computeAllIn(baseInput);
    expect(Object.keys(result).sort()).toEqual([
      "allInBuyPremiumPct",
      "formulaVersion",
      "lastCloseComparisonPct",
      "referenceValue",
      "totalCashOutlay",
    ]);
  });

  it("throws on a non-positive reference value instead of dividing by zero", () => {
    expect(() => computeAllIn({ ...baseInput, outputDisplayToken: "0" })).toThrow(RangeError);
  });
});

describe("diagnostic size impact (SPEC-BE §5.3)", () => {
  it("size impact from two independent quotes", () => {
    expect(SIZE_IMPACT_MIN_USD).toBe(25);
    const impact = diagnosticSizeImpact(
      { pricePerDisplayToken: 100.2 },
      { pricePerDisplayToken: 100.0 },
    );
    expect(impact).toBeCloseTo(0.2, 10);
    expect(impact).toBe(0.2);
  });

  it("is a pure function of the two quoted prices", () => {
    const first = diagnosticSizeImpact(
      { pricePerDisplayToken: 99.5 },
      { pricePerDisplayToken: 100.0 },
    );
    const second = diagnosticSizeImpact(
      { pricePerDisplayToken: 99.5 },
      { pricePerDisplayToken: 100.0 },
    );
    expect(first).toBe(second);
    expect(first).toBe(-0.5);
  });
});
