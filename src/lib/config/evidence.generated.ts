// GENERATED FILE — do not edit.
// Written by scripts/gates/gate-result.ts (--regenerate, also run by
// --from-gates and Task 20's gate:e) from evidence/catalogue/*/{gate-result,manifest}.json.
// supportedAssets lists exactly the pass:true catalogue admissions
// (SPEC-BE §2.3); manifests carries every evidenced asset's source manifest.
// Regenerate with: pnpm gate:result --regenerate

export interface SupportedAsset {
  symbol: string;
  rwaId: string;
  xstocksMint: string;
  ondoVariantId?: string;
  admittedAt: string;
}

export interface Manifest {
  symbol: string;
  rwaId: string;
  xstocksMint: string;
  issuerMintFromDocs: { mint: string; url: string; observedAt: string };
  ondoVariantId?: string;
  ondoSymbol?: string;
  issuerIds: Record<string, string>;
  issuerDocs: Record<string, string>;
  verifiedAt: string;
  sources: string[];
  notes: string[];
}

export interface GeneratedEvidence {
  supportedAssets: SupportedAsset[];
  manifests: Record<string, Manifest>;
}

export const EVIDENCE: GeneratedEvidence = {
  "supportedAssets": [
    {
      "symbol": "NVDA",
      "rwaId": "nvidia",
      "xstocksMint": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
      "ondoVariantId": "nvidia-ondo-tokenized-stock",
      "admittedAt": "2026-12-06T17:07:23.767Z"
    },
    {
      "symbol": "TSLA",
      "rwaId": "tesla",
      "xstocksMint": "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
      "ondoVariantId": "tesla-ondo-tokenized-stock",
      "admittedAt": "2026-12-06T17:07:23.309Z"
    }
  ],
  "manifests": {
    "nvda": {
      "symbol": "NVDA",
      "rwaId": "nvidia",
      "xstocksMint": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
      "issuerMintFromDocs": {
        "mint": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
        "url": "https://xstocks.fi/products",
        "observedAt": "2026-12-05T01:32:24Z"
      },
      "ondoVariantId": "nvidia-ondo-tokenized-stock",
      "ondoSymbol": "nvdaon",
      "issuerIds": {
        "xstocksId": "xstocks-ecosystem",
        "ondoId": "ondo-tokenized-assets"
      },
      "issuerDocs": {
        "xstocksTermsUrl": "https://xstocks.fi/documents/xstocks-terms-of-service.pdf",
        "ondoDocsUrl": "https://docs.ondo.finance/ondo-stocks/overview"
      },
      "verifiedAt": "2026-12-05T01:28:09Z",
      "sources": [
        "https://pro-api.coingecko.com/api/v3/rwas/list",
        "https://pro-api.coingecko.com/api/v3/rwas/issuers/list",
        "https://pro-api.coingecko.com/api/v3/rwas/nvidia?tokens=true&tokenized_market_data=true",
        "https://xstocks.fi/products",
        "https://xstocks.fi/documents/xstocks-terms-of-service.pdf",
        "https://docs.ondo.finance/ondo-stocks/overview"
      ],
      "notes": [
        "Identity resolved live by Gate A check (1) on 2026-12-05 (gate-a-2026-12-05.json): rwa id nvidia, xStocks-issuer Solana variant NVDAx, Ondo-issuer variant nvdaon, issuers xstocks-ecosystem / ondo-tokenized-assets, no conflicts.",
        "Mint cross-check — all three legs now agree exactly: CoinGecko RWA tokens[].platforms.solana == issuer-published contract address (xstocks.fi/products products[].addresses.solana) == the onchain mint account read. Leg (3) recorded 2026-12-05T03:15:37Z: capture-nvdax-mint.ts fetched the mint account via getAccountInfo jsonParsed (mainnet-beta) at the gate-identity address and wrote fixtures/solana/nvdax-mint.json, sanitized to public mint/extensions/authorities data — spl-token-2022 mint, decimals 8, mintAuthority 7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj, freezeAuthority JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs, extensions metadataPointer, permanentDelegate, defaultAccountState, scaledUiAmountConfig, pausableConfig, confidentialTransferMint, transferHook, tokenMetadata. (Step 3 was gated on SOLANA_RPC_URL and the identity PASS only, per RECTOR ruling 2026-12-05; the capture sources the mint from the day-1 evidence identity block, not the pass-only catalogue file.)",
        "xStocks docs confirmed live at docs.xstocks.fi (200) during this task; the contract-address publication used for issuerMintFromDocs is the official xstocks.fi products page (canonical https://xstocks.fi/products, footer-linked from xstocks.fi, per-token addresses JSON embedded in the page payload, publisher-fetchedAt 2026-12-03T11:28:07.980Z).",
        "Gate A check (2) route coverage FAILED for NVDA on 2026-12-05 under the bounded re-roll ruling (5 recorded attempts, gate-a-2026-12-05.json): winning routes landed on CoinGecko-unindexed venues — GoonFi V2 8hotzuT21Lj9ekjHV7GBBxp8NaaCDk5MVx7d7GmKdc17 (attempts 1-2), Riptide GxGxQBvMQ7vUZWRM6v26umC9w8bCxu4hXTHxCtgEcopa (attempt 3) — and attempts 4-5 were refused by the §3.4 topology check on split-path shapes. Operator probes confirmed all four failing pools (including TSLA's Riptide/BinaryFi pools) answer 404 via the exact pools/{ammKey} URL the gate uses, while CoinGecko indexes 20 NVDAx pools incl. NVDAx/USDC Raydium CLMM 49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6 (reserve_in_usd 2388921.9958) that Jupiter never selected. Stop-and-fix hold recorded in gate-a-2026-12-05.json (stopAndFix); no pass committed.",
        "NVDA catalogue admission has NOT happened yet: gate-result.json is written by Task 9 only after all Day-1 gates pass."
      ]
    },
    "tsla": {
      "symbol": "TSLA",
      "rwaId": "tesla",
      "xstocksMint": "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
      "issuerMintFromDocs": {
        "mint": "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
        "url": "https://xstocks.fi/products",
        "observedAt": "2026-12-05T01:32:24Z"
      },
      "ondoVariantId": "tesla-ondo-tokenized-stock",
      "ondoSymbol": "tslaon",
      "issuerIds": {
        "xstocksId": "xstocks-ecosystem",
        "ondoId": "ondo-tokenized-assets"
      },
      "issuerDocs": {
        "xstocksTermsUrl": "https://xstocks.fi/documents/xstocks-terms-of-service.pdf",
        "ondoDocsUrl": "https://docs.ondo.finance/ondo-stocks/overview"
      },
      "verifiedAt": "2026-12-05T01:28:09Z",
      "sources": [
        "https://pro-api.coingecko.com/api/v3/rwas/list",
        "https://pro-api.coingecko.com/api/v3/rwas/issuers/list",
        "https://pro-api.coingecko.com/api/v3/rwas/tesla?tokens=true&tokenized_market_data=true",
        "https://xstocks.fi/products",
        "https://xstocks.fi/documents/xstocks-terms-of-service.pdf",
        "https://docs.ondo.finance/ondo-stocks/overview"
      ],
      "notes": [
        "Identity resolved live by Gate A check (1) on 2026-12-05 (gate-a-2026-12-05.json): rwa id tesla, xStocks-issuer Solana variant TSLAx, Ondo-issuer variant tslaon (both issuers present; a missing Ondo variant would not fail a non-judge asset), no conflicts.",
        "Mint cross-check legs (1) and (2) of three agree exactly: CoinGecko RWA tokens[].platforms.solana == issuer-published contract address (xstocks.fi/products products[].addresses.solana, publisher-fetchedAt 2026-12-03T11:28:07.980Z). The onchain leg for TSLAx is not part of Task 7; Task 20 (catalogue-entry gate) performs TSLA's own onchain and multiplier reads.",
        "TSLA's Gate A route/trade checks ran for the first time on 2026-12-05 (same-pass rule after the bounded re-roll ruling): 5 recorded attempts, all failing check (2) — Riptide HxNaPy1oYA8xkyg2GSSzcF3VwEX5bH6Mo6BLLAHF3Ack (attempts 1 and 5) and BinaryFi 7k7iPmeSYcvHf2qEg7c4CsDQxteHrsdKCLVaipQArU6k (attempts 3-4) answer 404 via CoinGecko pools/{ammKey}, attempt 2 was refused by the §3.4 topology check. evidence/catalogue/tsla/gate-a.json is still unwritten (the gate writes it on symbol pass only) and remains Task 20's dependency.",
        "xStocks docs confirmed live at docs.xstocks.fi (200) during this task; the contract-address publication used for issuerMintFromDocs is the official xstocks.fi products page (canonical https://xstocks.fi/products, footer-linked from xstocks.fi).",
        "TSLA catalogue admission has NOT happened yet: Task 20 writes tsla/gate-result.json only after its catalogue-entry gate passes."
      ]
    }
  }
};
