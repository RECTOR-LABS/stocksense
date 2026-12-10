# Attribution audit — T60 Step 4 (Phase A)

- Date: 2026-12-10 · Branch `feat/t60a-clean-run-audits` · SPEC-UIUX §7 contract
- Verdict: **PASS at code + test level**; live-UI confirmation recorded after the Phase A ten-run block (see §3).

## 1. Contract (SPEC-UIUX §7)

`<DataSourceBadge provider=…>` required adjacent to any rendered provider-derived number (price, quote, reference, pool stat, multiplier); CoinGecko text per the attribution guide; never imply CoinGecko endorsement; app-computed numbers carry the `app-calculated` tag (deck copy `appCalculatedTag`, `src/lib/copy/deck.ts:123`).

## 2. Code-level audit

- `src/components/providers/data-source-badge.tsx` — renders the badge with `data-slot="data-source-badge"` `data-provider=…`, official **linked CoinGecko logo** (vendor media-kit asset) for `coingecko`, documented text-only fallback for others; provider names/attribution strings from `UI_STRINGS.attributionText`.
- Badge placement per provider-derived surface:
  - `compare-screen.tsx:138-139` CoinGecko + Jupiter (compare premium/pool numbers); `:170` Ondo (issuer-doc).
  - `issuer-card.tsx:174,183` CoinGecko (price/pool stats), `:192` xStocks (issuer data).
  - `second-issuer-card.tsx:48` Ondo.
  - `amount-form.tsx:234,323` Alpaca ("Reference data: Alpaca, IEX only") at both reference renderings, `:505-506` CoinGecko + Jupiter.
  - `receipt/provenance-table.tsx:23` — per-line source chip for provider-derived provenance rows or the `app-calculated` tag for app-computed rows.
- **Enforcing test** (SPEC §7: "a component test scans receipt/compare/amount components and fails when a provider-derived number renders without its badge"): `pnpm vitest run src/components/receipt/receipt.test.tsx src/components/providers/data-source-badge.test.tsx` → **23 passed**.
- No CoinGecko endorsement copy anywhere (`grep` for endorsement phrasing over `src/` clean); app-computed values (impact/fee diagnostics, premiums) render `app-calculated`.

## 3. Live UI + screenshots

- Screenshots `docs/screens/01-compare-quote-unavailable.png` and `02-funded-taker-preflight.png` (Task 53 harness): checked for badge adjacency — see appended live check below.
- Live production UI (`stocksense.rectorspace.com`) during/after the ten-run block: badge `data-provider` markers present on the compare and receipt surfaces (live check appended after the Phase A block; market-gated — REGULAR session only).
