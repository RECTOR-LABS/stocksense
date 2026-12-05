/**
 * Canonical identity resolution (Task 14, SPEC-BE §2.3/§4.1).
 *
 * Resolves an admitted catalogue symbol to its canonical RWA identity by
 * cross-checking three independent mint sources before anything downstream
 * runs: the CoinGecko RWA token platform mint (`tokens[].platforms.solana`),
 * the admitted gate-result `xstocksMint`, and the issuer-published mint
 * recorded in the evidence manifest (`issuerMintFromDocs`, Task 7).
 *
 * Fail closed: identity is either canonically agreed or blocked, never
 * best-effort. Any disagreement between the three legs, more than one
 * xStocks-issuer token carrying a Solana platform, or a missing xStocks
 * issuer throws `IdentityConflictError` (mapped to `CG_IDENTITY_CONFLICT`
 * in Task 26); a symbol without an admitted gate-result entry throws
 * `UnsupportedAssetError` (mapped to `UNSUPPORTED_ASSET`). The manifest
 * comes from the bundled evidence module so the check works inside the
 * serverless bundle with no fs access.
 *
 * `decimals` stays `null` here: CoinGecko RWA tokens carry no decimals; the
 * onchain mint read (Task 16) supplies it downstream.
 */

import { EVIDENCE, type SupportedAsset } from "../config/evidence.generated";
import type { CoingeckoClient, RwaDetail, RwaToken } from "../providers/coingecko";

export type TokenVariant = {
  kind: "xstocks" | "ondo";
  coinId: string;
  issuerId: string;
  issuerName: string;
  mint: string | null;
  rawSymbol: string;
  decimals: number | null;
};

export type IdentityResult = {
  underlying: { symbol: string; rwaId: string };
  xstocks: TokenVariant;
  ondo: TokenVariant | null;
};

export class UnsupportedAssetError extends Error {
  readonly detail: Record<string, unknown>;

  constructor(symbol: string) {
    super(`symbol ${symbol} is not an admitted catalogue asset`);
    this.name = "UnsupportedAssetError";
    this.detail = { symbol };
  }
}

export class IdentityConflictError extends Error {
  readonly detail: Record<string, unknown>;

  constructor(message: string, detail: Record<string, unknown>) {
    super(message);
    this.name = "IdentityConflictError";
    this.detail = detail;
  }
}

function toVariant(token: RwaToken, kind: TokenVariant["kind"]): TokenVariant {
  return {
    kind,
    coinId: token.id,
    issuerId: token.issuer_details.id,
    issuerName: token.issuer_details.name,
    mint: token.platforms.solana || null,
    rawSymbol: token.symbol,
    decimals: null,
  };
}

export async function resolveIdentity(
  symbol: string,
  supported: SupportedAsset[],
  cg: CoingeckoClient,
): Promise<IdentityResult> {
  const entry = supported.find((asset) => asset.symbol === symbol);
  if (!entry) {
    throw new UnsupportedAssetError(symbol);
  }

  const manifest = EVIDENCE.manifests[symbol.toLowerCase()];
  if (!manifest) {
    throw new IdentityConflictError(
      `no evidence manifest records identity for symbol ${symbol}`,
      { symbol },
    );
  }

  // The two bundled evidence legs must agree before any provider call is
  // spent: a lane whose gate result and issuer docs disagree is blocked
  // locally, with no CoinGecko budget consumed.
  const gateMint = entry.xstocksMint;
  const docsMint = manifest.issuerMintFromDocs.mint;
  if (gateMint !== docsMint) {
    throw new IdentityConflictError(
      `gate-result mint differs from the issuer-docs mint for symbol ${symbol}`,
      { symbol, gateResultMint: gateMint, issuerDocsMint: docsMint },
    );
  }

  const detail: RwaDetail = await cg.rwaById(entry.rwaId);

  const solanaXstocksTokens = detail.tokens.filter(
    (token) => token.issuer_details.id === manifest.issuerIds.xstocksId && token.platforms.solana,
  );
  if (solanaXstocksTokens.length > 1) {
    throw new IdentityConflictError(
      `multiple ${manifest.issuerIds.xstocksId} tokens carry Solana platforms for symbol ${symbol}`,
      {
        symbol,
        candidates: solanaXstocksTokens.map((token) => ({
          coinId: token.id,
          mint: token.platforms.solana,
        })),
      },
    );
  }
  const xstocksToken = solanaXstocksTokens[0];
  if (!xstocksToken) {
    throw new IdentityConflictError(
      `no ${manifest.issuerIds.xstocksId} token with a Solana platform in the rwa detail for symbol ${symbol}`,
      { symbol, rwaId: entry.rwaId, tokenIds: detail.tokens.map((token) => token.id) },
    );
  }

  const cgMint = xstocksToken.platforms.solana;
  if (cgMint !== gateMint) {
    throw new IdentityConflictError(
      `coingecko platform mint differs from the evidence mints for symbol ${symbol}`,
      { symbol, coingeckoMint: cgMint, gateResultMint: gateMint, issuerDocsMint: docsMint },
    );
  }

  const ondoToken = entry.ondoVariantId
    ? detail.tokens.find((token) => token.id === entry.ondoVariantId)
    : undefined;

  return {
    underlying: { symbol: entry.symbol, rwaId: entry.rwaId },
    xstocks: toVariant(xstocksToken, "xstocks"),
    ondo: ondoToken ? toVariant(ondoToken, "ondo") : null,
  };
}
