/**
 * Units conversion and non-additive all-in arithmetic (Task 22; SPEC-BE
 * §5.2/§5.3, ADR-008). Every token/USD computation runs on scaled BigInt
 * base units — never float `+`/`*` on token amounts. Floats cross only the
 * boundaries: numbers enter as their canonical decimal strings (`String(n)`,
 * the shortest round-trip form) and leave through that decimal string, so
 * the pinned known answers are bit-exact.
 *
 * Non-additive discipline: computeAllIn returns the reference value, the
 * total cash outlay, and the all-in premium only. Size impact (and the
 * receipt's platform fee) are diagnostics embedded in the route price —
 * they are never summed into a second total.
 */

import type { Basis } from "../contracts/numeric";

/** Issuer display multiplier and raw-token base-unit decimals (SPEC-BE §5.2). */
export interface Units {
  /** Display multiplier m (shares per raw token) as an exact decimal string; must be > 0. */
  m: string;
  /**
   * Raw token base-unit decimals. Transactions settle in raw base units
   * (`rawBase = rawToken × 10^decimals`); the conversions here stay at
   * raw-token granularity.
   */
  decimals: number;
}

/** A provider price together with its basis. */
export interface BasedPrice {
  value: string;
  priceBasis: Extract<Basis, "raw" | "display">;
}

export interface ComputeAllInInput {
  /** Display token amount received (SPEC-BE §5.3: outputDisplayToken × R). */
  outputDisplayToken: string;
  /** Fresh reference ask R_ask in USD per share. */
  referenceAsk: number;
  /** USDC input (ruled semantics), in USD. */
  inputUsdc: number;
  /** Network fee paid outside the USDC input (SOL fees at verified price), in USD. */
  externalNetworkFeeUsd: number;
  /** Closed-market context; source/semantics label the caller's receipt, math uses `value`. */
  lastClose?: { value: number; source: string; semantics: string } | null;
}

export interface ComputeAllInResult {
  referenceValue: number;
  totalCashOutlay: number;
  allInBuyPremiumPct: number;
  lastCloseComparisonPct: number | null;
  formulaVersion: "all-in-v1";
}

/** Quote size (USD) of the minimum-size quote the size-impact diagnostic compares against. */
export const SIZE_IMPACT_MIN_USD = 25;

/** Fractional digits kept by non-terminating divisions; excess digits round half-up. */
const DIVISION_SCALE = 12;

/** USDC base-unit decimals (SPEC-BE §5.7 preflight math). */
const USDC_DECIMALS = 6;

const ZERO = BigInt(0);
const TEN = BigInt(10);
const ONE: Dec = { v: BigInt(1), s: 0 };
const HUNDRED: Dec = { v: BigInt(100), s: 0 };

/**
 * Exact decimal: value / 10^scale. `canonical` forms are normalized
 * (trailing zero digits folded into the scale), so every decimal string
 * this module returns is canonical.
 */
interface Dec {
  v: bigint;
  s: number;
}

/** ^[+-]?digits(.digits)?([eE][+-]?digits)?$ — plain decimal, no hex/NaN/Infinity. */
const DECIMAL_RE = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** |exponent| cap on scientific-notation inputs; beyond this a decimal is not a real amount. */
const MAX_EXPONENT = 64;

function normalize({ v, s }: Dec): Dec {
  if (v === ZERO) return { v: ZERO, s: 0 };
  while (s > 0 && v % TEN === ZERO) {
    v /= TEN;
    s -= 1;
  }
  return { v, s };
}

function parseDecimal(input: string, what: string): Dec {
  const match = DECIMAL_RE.exec(input.trim());
  if (!match) {
    throw new TypeError(`${what}: not a decimal number: ${JSON.stringify(input)}`);
  }
  const exponent = match[4] === undefined ? 0 : Number(match[4]);
  if (Math.abs(exponent) > MAX_EXPONENT) {
    throw new RangeError(`${what}: exponent out of range: ${match[4]}`);
  }
  const sign = match[1] === "-" ? BigInt(-1) : ONE.v;
  const frac = match[3] ?? "";
  let v = BigInt(match[2] + frac) * sign;
  let s = frac.length - exponent;
  if (s < 0) {
    v *= pow10(-s);
    s = 0;
  }
  return normalize({ v, s });
}

function pow10(n: number): bigint {
  return TEN ** BigInt(n);
}

function decAdd(a: Dec, b: Dec): Dec {
  const s = Math.max(a.s, b.s);
  return normalize({ v: a.v * pow10(s - a.s) + b.v * pow10(s - b.s), s });
}

function decSub(a: Dec, b: Dec): Dec {
  const s = Math.max(a.s, b.s);
  return normalize({ v: a.v * pow10(s - a.s) - b.v * pow10(s - b.s), s });
}

function decMul(a: Dec, b: Dec): Dec {
  return normalize({ v: a.v * b.v, s: a.s + b.s });
}

/**
 * a / b at exactly `scale` fractional digits, rounded half-up on the
 * magnitude; the result keeps its full scale (callers normalize when they
 * want the canonical string).
 */
function decDiv(a: Dec, b: Dec, scale: number): Dec {
  if (b.v === ZERO) {
    throw new RangeError(`${decToString(a)} / ${decToString(b)}: division by zero`);
  }
  const negative = a.v < ZERO !== b.v < ZERO;
  const av = a.v < ZERO ? -a.v : a.v;
  const bv = b.v < ZERO ? -b.v : b.v;
  const shift = scale + b.s - a.s;
  const [num, den] = shift >= 0 ? [av * pow10(shift), bv] : [av, bv * pow10(-shift)];
  const q = (BigInt(2) * num + den) / (BigInt(2) * den); // half-up on the magnitude
  return { v: negative ? -q : q, s: scale };
}

function decToString({ v, s }: Dec): string {
  const digits = (v < ZERO ? -v : v).toString();
  let text: string;
  if (s === 0) {
    text = digits;
  } else if (digits.length <= s) {
    text = `0.${"0".repeat(s - digits.length)}${digits}`;
  } else {
    text = `${digits.slice(0, digits.length - s)}.${digits.slice(digits.length - s)}`;
  }
  return v < ZERO && text !== "0" ? `-${text}` : text;
}

function toNumber(d: Dec): number {
  return Number(decToString(d));
}

/** Parses and validates a Units multiplier. */
function parseUnits(units: Units): Dec {
  if (!Number.isInteger(units.decimals) || units.decimals < 0) {
    throw new RangeError(`units.decimals must be a non-negative integer, got ${units.decimals}`);
  }
  const m = parseDecimal(units.m, "units.m");
  if (m.v <= ZERO) throw new RangeError(`units.m must be positive, got ${units.m}`);
  return m;
}

/** displayToken = rawToken × m (SPEC-BE §5.2). Exact decimal product. */
export function toDisplayToken(rawToken: string, units: Units): string {
  const m = parseUnits(units);
  return decToString(decMul(parseDecimal(rawToken, "rawToken"), m));
}

/** rawToken = displayToken / m (SPEC-BE §5.2). Non-terminating divisions round half-up at 12 digits. */
export function toRawFromDisplay(displayToken: string, units: Units): string {
  const m = parseUnits(units);
  return decToString(
    normalize(decDiv(parseDecimal(displayToken, "displayToken"), m, DIVISION_SCALE)),
  );
}

/**
 * P_display = P_raw / m (SPEC-BE §5.2). A price already carrying
 * `priceBasis: "display"` is validated as a decimal, then passes through
 * unchanged — the provider scaled it and it is never divided again.
 */
export function pricePerDisplay(rawPrice: string | BasedPrice, units: Units): string {
  const m = parseUnits(units);
  if (typeof rawPrice === "string") {
    return decToString(normalize(decDiv(parseDecimal(rawPrice, "rawPrice"), m, DIVISION_SCALE)));
  }
  if (rawPrice.priceBasis === "display") {
    parseDecimal(rawPrice.value, "rawPrice.value");
    return rawPrice.value;
  }
  return decToString(
    normalize(decDiv(parseDecimal(rawPrice.value, "rawPrice.value"), m, DIVISION_SCALE)),
  );
}

/**
 * Converts the USDC input to 6-decimal base units for Jupiter `amount`
 * (ruled semantics: `amountUsd` is the USDC input). Decimal shift with
 * half-up rounding of sub-base-unit remainders — never a float multiply.
 */
export function convertAmountUsdToUsdcBase(amountUsd: number): string {
  const d = parseDecimal(String(amountUsd), "amountUsd");
  return decDiv(d, ONE, USDC_DECIMALS).v.toString();
}

/**
 * All-in arithmetic (ADR-008, SPEC-BE §5.3): referenceValue =
 * outputDisplayToken × referenceAsk; totalCashOutlay = inputUsdc +
 * externallyPaidNetworkFeeUSD; allInBuyPremiumPct = (totalCashOutlay /
 * referenceValue − 1) × 100. Size impact and platform fee are diagnostics
 * the caller itemizes separately — never added here, never summed again.
 * The last-close comparison uses the same outlay over the display amount ×
 * last close, and is null without a positive last-close value.
 */
export function computeAllIn(input: ComputeAllInInput): ComputeAllInResult {
  const display = parseDecimal(input.outputDisplayToken, "outputDisplayToken");
  const ask = parseDecimal(String(input.referenceAsk), "referenceAsk");
  const referenceValue = decMul(display, ask);
  if (referenceValue.v <= ZERO) {
    throw new RangeError(`referenceValue must be positive, got ${decToString(referenceValue)}`);
  }
  const outlay = decAdd(
    parseDecimal(String(input.inputUsdc), "inputUsdc"),
    parseDecimal(String(input.externalNetworkFeeUsd), "externalNetworkFeeUsd"),
  );
  const premium = decMul(decSub(decDiv(outlay, referenceValue, DIVISION_SCALE), ONE), HUNDRED);

  let lastCloseComparisonPct: number | null = null;
  if (input.lastClose != null) {
    const lastCloseValue = decMul(
      display,
      parseDecimal(String(input.lastClose.value), "lastClose.value"),
    );
    if (lastCloseValue.v > ZERO) {
      lastCloseComparisonPct = toNumber(
        decMul(decSub(decDiv(outlay, lastCloseValue, DIVISION_SCALE), ONE), HUNDRED),
      );
    }
  }

  return {
    referenceValue: toNumber(referenceValue),
    totalCashOutlay: toNumber(outlay),
    allInBuyPremiumPct: toNumber(premium),
    lastCloseComparisonPct,
    formulaVersion: "all-in-v1",
  };
}

/**
 * Diagnostic size impact (SPEC-BE §5.3): (P_user − P_min) / P_min × 100.
 * Takes two independently quoted same-side execution prices — never
 * reserves or depth — and is a pure function of them. Embedded in the
 * route price already; never added to a total.
 */
export function diagnosticSizeImpact(
  userQuote: { pricePerDisplayToken: number },
  minQuote: { pricePerDisplayToken: number },
): number {
  const user = parseDecimal(
    String(userQuote.pricePerDisplayToken),
    "userQuote.pricePerDisplayToken",
  );
  const min = parseDecimal(String(minQuote.pricePerDisplayToken), "minQuote.pricePerDisplayToken");
  if (min.v <= ZERO) {
    throw new RangeError(`minQuote.pricePerDisplayToken must be positive, got ${decToString(min)}`);
  }
  return toNumber(decMul(decDiv(decSub(user, min), min, DIVISION_SCALE), HUNDRED));
}
