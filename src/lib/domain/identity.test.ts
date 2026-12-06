import { describe, expect, it } from "vitest";

import type { SupportedAsset } from "../config/evidence.generated";
import type { CoingeckoClient, RwaDetail, RwaToken } from "../providers/coingecko";
import { IdentityConflictError, resolveIdentity, UnsupportedAssetError } from "./identity";

// Issuer-published xStocks mint constants, mirrored from the generated
// evidence manifests (public onchain addresses, evidence.generated.ts).
const NVDA_MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const TSLA_MINT = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const NVDAON_MINT = "FxtureNvdaonSolanaMint1111111111111111111";
const OTHER_MINT = "FxtureOtherSolanaMint111111111111111111111";

const SUPPORTED: SupportedAsset[] = [
  {
    symbol: "NVDA",
    rwaId: "nvidia",
    xstocksMint: NVDA_MINT,
    ondoVariantId: "nvidia-ondo-tokenized-stock",
    admittedAt: "2026-12-05T01:28:09Z",
  },
  {
    symbol: "TSLA",
    rwaId: "tesla",
    xstocksMint: TSLA_MINT,
    ondoVariantId: "tesla-ondo-tokenized-stock",
    admittedAt: "2026-12-05T01:28:09Z",
  },
];

function rwaToken(overrides: Partial<RwaToken> & Pick<RwaToken, "id">): RwaToken {
  return {
    symbol: "",
    name: "",
    platforms: {},
    issuer_details: { id: "", name: "" },
    ...overrides,
  };
}

const ONDO_NVDA_TOKEN = rwaToken({
  id: "nvidia-ondo-tokenized-stock",
  symbol: "nvdaon",
  name: "NVIDIA Ondo Tokenized Stock",
  platforms: { solana: NVDAON_MINT },
  issuer_details: { id: "ondo-tokenized-assets", name: "Ondo Tokenized Assets" },
});

const XSTOCKS_NVDA_TOKEN = rwaToken({
  id: "nvda-xstock",
  symbol: "nvdax",
  name: "NVIDIA xStock",
  platforms: { solana: NVDA_MINT },
  issuer_details: { id: "xstocks-ecosystem", name: "xStocks" },
});

const XSTOCKS_TSLA_TOKEN = rwaToken({
  id: "tsla-xstock",
  symbol: "tslax",
  name: "Tesla xStock",
  platforms: { solana: TSLA_MINT },
  issuer_details: { id: "xstocks-ecosystem", name: "xStocks" },
});

function rwaDetail(id: string, tokens: RwaToken[]): RwaDetail {
  return { id, symbol: id.toUpperCase(), name: id, asset_type: "stock", tokens };
}

function cgWithDetail(detail: RwaDetail): { client: CoingeckoClient; rwaCalls: string[] } {
  const rwaCalls: string[] = [];
  const client = {
    rwaById: async (rwaId: string) => {
      rwaCalls.push(rwaId);
      return detail;
    },
  } as unknown as CoingeckoClient;
  return { client, rwaCalls };
}

describe("resolveIdentity", () => {
  it("resolves NVDA to the manifest mint with an Ondo variant", async () => {
    const { client, rwaCalls } = cgWithDetail(
      rwaDetail("nvidia", [ONDO_NVDA_TOKEN, XSTOCKS_NVDA_TOKEN]),
    );

    const result = await resolveIdentity("NVDA", SUPPORTED, client);

    expect(result.underlying).toEqual({ symbol: "NVDA", rwaId: "nvidia" });
    expect(result.xstocks).toEqual({
      kind: "xstocks",
      coinId: "nvda-xstock",
      issuerId: "xstocks-ecosystem",
      issuerName: "xStocks",
      mint: NVDA_MINT,
      rawSymbol: "nvdax",
      decimals: null,
    });
    expect(result.ondo).toEqual({
      kind: "ondo",
      coinId: "nvidia-ondo-tokenized-stock",
      issuerId: "ondo-tokenized-assets",
      issuerName: "Ondo Tokenized Assets",
      mint: NVDAON_MINT,
      rawSymbol: "nvdaon",
      decimals: null,
    });
    expect(rwaCalls).toEqual(["nvidia"]);
  });

  it("resolves ondo null when the declared Ondo variant is absent from the rwa detail", async () => {
    const { client } = cgWithDetail(rwaDetail("tesla", [XSTOCKS_TSLA_TOKEN]));

    const result = await resolveIdentity("TSLA", SUPPORTED, client);

    expect(result.ondo).toBeNull();
    expect(result.xstocks.mint).toBe(TSLA_MINT);
  });

  it("throws IdentityConflictError on two xStocks-issuer tokens with Solana platforms", async () => {
    const doubleMint = rwaToken({
      id: "nvda-xstock-duplicate",
      symbol: "nvdax",
      name: "NVIDIA xStock (second)",
      platforms: { solana: OTHER_MINT },
      issuer_details: { id: "xstocks-ecosystem", name: "xStocks" },
    });
    const { client } = cgWithDetail(rwaDetail("nvidia", [XSTOCKS_NVDA_TOKEN, doubleMint]));

    await expect(resolveIdentity("NVDA", SUPPORTED, client)).rejects.toBeInstanceOf(
      IdentityConflictError,
    );
  });

  it("throws UnsupportedAssetError for a symbol outside the admitted catalogue", async () => {
    const { client, rwaCalls } = cgWithDetail(rwaDetail("nvidia", [XSTOCKS_NVDA_TOKEN]));

    await expect(resolveIdentity("AAPL", SUPPORTED, client)).rejects.toBeInstanceOf(
      UnsupportedAssetError,
    );
    expect(rwaCalls).toEqual([]);
  });

  it("throws IdentityConflictError when the gate-result mint differs from the issuer-docs mint", async () => {
    const staleGate = SUPPORTED.map((asset) =>
      asset.symbol === "NVDA" ? { ...asset, xstocksMint: OTHER_MINT } : asset,
    );
    const { client, rwaCalls } = cgWithDetail(rwaDetail("nvidia", [XSTOCKS_NVDA_TOKEN]));

    await expect(resolveIdentity("NVDA", staleGate, client)).rejects.toBeInstanceOf(
      IdentityConflictError,
    );
    expect(rwaCalls).toEqual([]);
  });

  it("throws IdentityConflictError when the CoinGecko platform mint differs from the evidence mints", async () => {
    const spoofedPlatform = rwaToken({
      ...XSTOCKS_NVDA_TOKEN,
      platforms: { solana: OTHER_MINT },
    });
    const { client } = cgWithDetail(rwaDetail("nvidia", [spoofedPlatform]));

    await expect(resolveIdentity("NVDA", SUPPORTED, client)).rejects.toBeInstanceOf(
      IdentityConflictError,
    );
  });

  it("throws IdentityConflictError when the rwa detail has no xStocks-issuer token", async () => {
    const { client } = cgWithDetail(rwaDetail("nvidia", [ONDO_NVDA_TOKEN]));

    await expect(resolveIdentity("NVDA", SUPPORTED, client)).rejects.toBeInstanceOf(
      IdentityConflictError,
    );
  });
});
