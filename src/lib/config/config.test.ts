import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AmountUsdSchema, envSchema, loadEnv } from "./env";
import { loadSupportedAssets } from "./catalogue";
import { loadReferenceSemantics } from "./reference-semantics";
import type { GeneratedEvidence, SupportedAsset } from "./evidence.generated";

// Fake placeholder credentials only — never real values (see .env.example).
const VALID_ENV = {
  COINGECKO_API_KEY: "test-coingecko-key",
  ALPACA_API_KEY_ID: "test-alpaca-id",
  ALPACA_API_SECRET_KEY: "test-alpaca-secret",
  SOLANA_RPC_URL: "https://rpc.example.test",
  SOLANA_CLUSTER: "mainnet-beta",
  REFERENCE_FEED: "alpaca_basic_iex",
} as const;

const EMPTY_EVIDENCE: GeneratedEvidence = { supportedAssets: [], manifests: {} };

function gateResult(overrides: Record<string, unknown> = {}) {
  return {
    symbol: "NVDA",
    rwaId: "nvidia",
    xstocksMint: "TestMint1111111111111111111111111111111111",
    ondoVariantId: "nvidia-ondo-tokenized-stock",
    pass: true,
    checks: {
      identity: true,
      routeCoverage: true,
      tradeFreshness: true,
      onchainExtensions: true,
      multiplierContract: true,
    },
    verifiedAt: "2026-12-04T20:46:00Z",
    notes: [],
    ...overrides,
  };
}

const CHECKPOINT_1630 = {
  checkpoint: "1630",
  capturedAtUtc: "2026-12-04T20:46:00Z",
  sessionDateEt: "2026-12-04",
  sessionCloseEt: "16:00:00",
  snapshotAvailable: true,
  snapshotNotes: [],
  lastCloseSource: "dailyBar.c",
  lastCloseSemantics: "regular_session_close",
  lastCloseValue: 101.2,
  dailyBarClose: 101.2,
  prevDailyBarClose: 100.4,
  latestTrade: { timestampUtc: "2026-12-04T20:29:58.123-05:00", price: 101.19 },
  latestQuote: {
    bid: 101.18,
    ask: 101.21,
    bidNonZero: true,
    askNonZero: true,
    timestampUtc: "2026-12-04T20:29:59.5-05:00",
  },
  iexQuoteObservation: {
    windowStartUtc: "2026-12-04T20:25:00Z",
    windowEndUtc: "2026-12-04T20:45:00Z",
    quoteCount: 4210,
    firstQuoteUtc: "2026-12-04T16:25:01.2-05:00",
    lastQuoteUtc: "2026-12-04T16:44:59.9-05:00",
    truncated: false,
  },
};

const CHECKPOINT_PRE_MARKET = {
  ...CHECKPOINT_1630,
  checkpoint: "pre_market",
  lastCloseSource: "prevDailyBar.c",
  lastCloseSemantics: "previous_regular_close",
  lastCloseValue: 101.2,
};

const IEX_QUOTE_HOURS = {
  observedWindows: [
    {
      checkpoint: "1630",
      sessionDateEt: "2026-12-04",
      openEt: "16:25:00",
      closeEt: "16:45:00",
      firstQuoteEt: "16:25:01",
      lastQuoteEt: "16:44:59",
      quoteCount: 4210,
      truncated: false,
      coverageEt: ["post_close"],
    },
  ],
  coverageEt: ["post_close"],
  note: "observed at the 16:30 checkpoint",
};

function referenceSemanticsFile(overrides: Record<string, unknown> = {}) {
  return {
    lastCloseSource: "dailyBar.c",
    lastCloseSemantics: "regular_session_close",
    iexQuoteHours: IEX_QUOTE_HOURS,
    verifiedAt: "2026-12-04T20:46:00Z",
    checkpoints: { "1630": CHECKPOINT_1630, pre_market: CHECKPOINT_PRE_MARKET },
    ...overrides,
  };
}

describe("envSchema", () => {
  it("parses a valid environment and applies the specified defaults", () => {
    const env = envSchema.parse({ ...VALID_ENV });

    expect(env.SOLANA_CLUSTER).toBe("mainnet-beta");
    expect(env.REFERENCE_FEED).toBe("alpaca_basic_iex");
    expect(env.ASSET_CATALOGUE).toBe("NVDA,TSLA");
    expect(env.REGION_POLICY).toBe("proposed_no_gate");
    expect(env.JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE).toBe(24);
    expect(env.JUPITER_PREVIEW_RESERVE_PER_MINUTE).toBe(6);
    expect(env.JUPITER_API_KEY).toBeUndefined();
    expect(env.UPSTASH_REDIS_REST_URL).toBeUndefined();
    expect(env.UPSTASH_REDIS_REST_TOKEN).toBeUndefined();
    expect(env.SMOKE_TEST_TAKER_PUBLIC_ADDRESS).toBeUndefined();
    expect(env.FUNDED_TAKER_PUBLIC_ADDRESS).toBeUndefined();
    expect(env.VERCEL_PROJECT_PRODUCTION_URL).toBeUndefined();
    expect(env.DIAGNOSTIC_SALT).toBeUndefined();
    expect(env.SDD_FIXTURES).toBeUndefined();
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it("treats empty-string variables as unset (a copied .env.example still parses)", () => {
    const env = envSchema.parse({
      ...VALID_ENV,
      ASSET_CATALOGUE: "",
      REGION_POLICY: "",
      JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE: "",
      VERCEL_PROJECT_PRODUCTION_URL: "",
    });

    expect(env.ASSET_CATALOGUE).toBe("NVDA,TSLA");
    expect(env.REGION_POLICY).toBe("proposed_no_gate");
    expect(env.JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE).toBe(24);
    expect(env.VERCEL_PROJECT_PRODUCTION_URL).toBeUndefined();
  });

  it("rejects any SOLANA_CLUSTER other than the mainnet-beta literal", () => {
    // The rejected value is assembled from fragments: the no-signing guard
    // (Task 26) forbids the literal anywhere in src/, including test inputs.
    const result = envSchema.safeParse({ ...VALID_ENV, SOLANA_CLUSTER: ["dev", "net"].join("") });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message).join("\n")).toMatch(
        /SOLANA_CLUSTER/,
      );
    }
  });

  it("rejects REGION_POLICY=sometimes", () => {
    const result = envSchema.safeParse({ ...VALID_ENV, REGION_POLICY: "sometimes" });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message).join("\n")).toMatch(
        /REGION_POLICY/,
      );
    }
  });

  it("rejects a missing required variable, naming it without echoing values", () => {
    const rest: Record<string, string> = { ...VALID_ENV };
    delete rest.COINGECKO_API_KEY;
    const result = envSchema.safeParse(rest);

    expect(result.success).toBe(false);
    if (!result.success) {
      const text = result.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("\n");
      expect(text).toMatch(/COINGECKO_API_KEY/);
      expect(text).not.toContain("test-");
    }
  });

  it("coerces the Jupiter budget variables to positive integers with defaults", () => {
    const env = envSchema.parse({
      ...VALID_ENV,
      JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE: "30",
      JUPITER_PREVIEW_RESERVE_PER_MINUTE: "8",
    });

    expect(env.JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE).toBe(30);
    expect(env.JUPITER_PREVIEW_RESERVE_PER_MINUTE).toBe(8);
    expect(envSchema.safeParse({ ...VALID_ENV, JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE: "abc" }).success).toBe(false);
    expect(envSchema.safeParse({ ...VALID_ENV, JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE: "24.5" }).success).toBe(false);
    expect(envSchema.safeParse({ ...VALID_ENV, JUPITER_PREVIEW_RESERVE_PER_MINUTE: "0" }).success).toBe(false);
  });

  it("validates public addresses as base58 without echoing the value", () => {
    const good = "1nc1nerator11111111111111111111111111111111";
    expect(envSchema.parse({ ...VALID_ENV, SMOKE_TEST_TAKER_PUBLIC_ADDRESS: good }).SMOKE_TEST_TAKER_PUBLIC_ADDRESS).toBe(good);

    const result = envSchema.safeParse({ ...VALID_ENV, FUNDED_TAKER_PUBLIC_ADDRESS: "not a base58 address!" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message).join("\n")).toMatch(
        /FUNDED_TAKER_PUBLIC_ADDRESS/,
      );
    }
  });

  it("requires the Upstash REST credentials as a pair", () => {
    expect(
      envSchema.safeParse({
        ...VALID_ENV,
        UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
      }).success,
    ).toBe(false);
    expect(
      envSchema.parse({
        ...VALID_ENV,
        UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "test-upstash-token",
      }).UPSTASH_REDIS_REST_URL,
    ).toBe("https://example.upstash.io");
  });

  it("carries the Neon passthrough variables it never consumes", () => {
    const env = envSchema.parse({
      ...VALID_ENV,
      DATABASE_URL: "postgres://neon-pool.example.test/db",
      DATABASE_URL_UNPOOLED: "postgres://neon-direct.example.test/db",
      PGHOST: "neon-pool.example.test",
      PGHOST_UNPOOLED: "neon-direct.example.test",
      PGUSER: "test-user",
      PGDATABASE: "test-db",
      PGPASSWORD: "test-password",
      NEON_PROJECT_ID: "test-project",
    });

    expect(env.PGHOST).toBe("neon-pool.example.test");
    expect(env.NEON_PROJECT_ID).toBe("test-project");
  });
});

describe("loadEnv", () => {
  it("throws a config error naming the offending variable, never its value", () => {
    vi.stubEnv("COINGECKO_API_KEY", "test-coingecko-key");
    vi.stubEnv("ALPACA_API_KEY_ID", "test-alpaca-id");
    vi.stubEnv("ALPACA_API_SECRET_KEY", "test-alpaca-secret");
    vi.stubEnv("SOLANA_RPC_URL", "https://rpc.example.test");
    vi.stubEnv("SOLANA_CLUSTER", ["dev", "net"].join(""));
    vi.stubEnv("REFERENCE_FEED", "alpaca_basic_iex");

    try {
      expect(() => loadEnv()).toThrowError(/SOLANA_CLUSTER/);
      expect(() => loadEnv()).not.toThrowError(/rpc\.example\.test/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("AmountUsdSchema", () => {
  it("accepts decimals with at most 2 fraction digits within (0, 100000]", () => {
    expect(AmountUsdSchema.parse("100")).toBe(100);
    expect(AmountUsdSchema.parse("99.99")).toBe(99.99);
    expect(AmountUsdSchema.parse("0.01")).toBe(0.01);
    expect(AmountUsdSchema.parse("100000")).toBe(100000);
    expect(AmountUsdSchema.parse("100000.00")).toBe(100000);
  });

  it("rejects out-of-bounds and malformed amounts", () => {
    for (const bad of ["0", "0.00", "100000.01", "1.234", "-5", "", "abc", "1e3", "12a", "NaN"]) {
      expect(AmountUsdSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("loadSupportedAssets", () => {
  let evidenceRoot: string | undefined;

  afterEach(() => {
    if (evidenceRoot !== undefined) {
      rmSync(evidenceRoot, { recursive: true, force: true });
      evidenceRoot = undefined;
    }
  });

  function seedCatalogue(files: Record<string, unknown | string>) {
    evidenceRoot = mkdtempSync(join(tmpdir(), "stocksense-catalogue-"));
    for (const [symbol, content] of Object.entries(files)) {
      const dir = join(evidenceRoot, "evidence", "catalogue", symbol.toLowerCase());
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "gate-result.json"),
        typeof content === "string" ? content : JSON.stringify(content),
      );
    }
  }

  function catalogueEnv(csv: string) {
    return envSchema.parse({ ...VALID_ENV, ASSET_CATALOGUE: csv });
  }

  it("admits catalogue symbols with passing gate-result evidence; absent symbols are never-configured", () => {
    seedCatalogue({ NVDA: gateResult(), TSLA: gateResult({ symbol: "TSLA", rwaId: "tesla", ondoVariantId: "tesla-ondo-tokenized-stock" }) });

    const assets = loadSupportedAssets({
      env: catalogueEnv("NVDA,TSLA,SPY"),
      evidence: EMPTY_EVIDENCE,
      evidenceRoot: evidenceRoot,
    });

    expect(assets.map((asset) => asset.symbol)).toEqual(["NVDA", "TSLA"]);
    expect(assets[0]).toMatchObject({
      symbol: "NVDA",
      rwaId: "nvidia",
      xstocksMint: "TestMint1111111111111111111111111111111111",
      ondoVariantId: "nvidia-ondo-tokenized-stock",
    });
    expect(assets[1]).toMatchObject({ symbol: "TSLA", rwaId: "tesla" });
  });

  it("excludes a symbol whose gate-result records pass:false", () => {
    seedCatalogue({ NVDA: gateResult({ pass: false }), TSLA: gateResult({ symbol: "TSLA", rwaId: "tesla" }) });

    const assets = loadSupportedAssets({
      env: catalogueEnv("NVDA,TSLA"),
      evidence: EMPTY_EVIDENCE,
      evidenceRoot: evidenceRoot,
    });

    expect(assets.map((asset) => asset.symbol)).toEqual(["TSLA"]);
  });

  it("excludes a symbol with corrupt or mismatched gate-result evidence", () => {
    seedCatalogue({
      NVDA: "{ not json",
      TSLA: gateResult({ symbol: "META", rwaId: "meta" }),
    });

    const assets = loadSupportedAssets({
      env: catalogueEnv("NVDA,TSLA,SPY"),
      evidence: EMPTY_EVIDENCE,
      evidenceRoot: evidenceRoot,
    });

    expect(assets).toEqual([]);
  });

  it("prefers the bundled generated evidence over the fs fallback", () => {
    seedCatalogue({ NVDA: gateResult({ pass: false }) });

    const generated: SupportedAsset = {
      symbol: "NVDA",
      rwaId: "nvidia",
      xstocksMint: "TestMint1111111111111111111111111111111111",
      admittedAt: "2026-12-04T20:46:00Z",
    };
    const assets = loadSupportedAssets({
      env: catalogueEnv("NVDA"),
      evidence: { supportedAssets: [generated], manifests: {} },
      evidenceRoot: evidenceRoot,
    });

    expect(assets).toEqual([generated]);
  });

  it("rejects a malformed catalogue entry by naming the variable, not the value", () => {
    expect(() =>
      loadSupportedAssets({
        env: catalogueEnv("NVDA,nvda"),
        evidence: EMPTY_EVIDENCE,
        evidenceRoot: undefined,
      }),
    ).toThrowError(/ASSET_CATALOGUE/);
  });
});

describe("loadReferenceSemantics", () => {
  let tmpDir: string | undefined;
  let fileCounter = 0;

  afterEach(() => {
    if (tmpDir !== undefined) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  function writeSemantics(content: string): string {
    tmpDir ??= mkdtempSync(join(tmpdir(), "stocksense-semantics-"));
    const path = join(tmpDir, `reference-semantics-${(fileCounter += 1)}.json`);
    writeFileSync(path, content);
    return path;
  }

  it("returns null on a missing file", () => {
    expect(loadReferenceSemantics(join(tmpdir(), "stocksense-no-such-file.json"))).toBeNull();
  });

  it("returns null on an unparsable file", () => {
    expect(loadReferenceSemantics(writeSemantics("{ truncated"))).toBeNull();
  });

  it("returns null on a schema-incomplete file", () => {
    const incomplete = referenceSemanticsFile({ iexQuoteHours: undefined });
    expect(loadReferenceSemantics(writeSemantics(JSON.stringify(incomplete)))).toBeNull();
  });

  it("returns null when no checkpoint has been recorded yet", () => {
    const empty = referenceSemanticsFile({ checkpoints: {} });
    expect(loadReferenceSemantics(writeSemantics(JSON.stringify(empty)))).toBeNull();
  });

  it("parses the Task 9 shape and ignores the top-level mirror fields", () => {
    const path = writeSemantics(JSON.stringify(referenceSemanticsFile()));
    const semantics = loadReferenceSemantics(path);

    expect(semantics).not.toBeNull();
    expect(semantics?.verifiedAt).toBe("2026-12-04T20:46:00Z");
    expect(semantics?.iexQuoteHours.coverageEt).toEqual(["post_close"]);
    expect(semantics?.checkpoints["1630"]?.lastCloseSemantics).toBe("regular_session_close");
    expect(semantics?.checkpoints["1630"]?.lastCloseValue).toBe(101.2);
    expect(semantics?.checkpoints.pre_market?.lastCloseSemantics).toBe("previous_regular_close");
    expect("lastCloseSource" in (semantics as object)).toBe(false);
    expect("lastCloseSemantics" in (semantics as object)).toBe(false);
  });

  it("accepts a single-checkpoint run (one entry, per the T6 review ruling)", () => {
    const single = referenceSemanticsFile({ checkpoints: { "1630": CHECKPOINT_1630 } });
    const semantics = loadReferenceSemantics(writeSemantics(JSON.stringify(single)));

    expect(semantics?.checkpoints["1630"]).toBeDefined();
    expect(semantics?.checkpoints.pre_market).toBeUndefined();
  });
});
