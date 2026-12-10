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

### §3 live-UI confirmation — appended 2026-12-10 after the Phase A ten-run block

**Observed state: NOT CONFIRMED this window — no provider-derived number rendered on any live surface, so no badge was observable.**

- Live production (`stocksense.rectorspace.com/compare`, omp Chromium, ~14:29–14:36Z, REGULAR session): every observed state was fail-closed.
  - Pre-open (14:28–14:30Z): `STALE_REFERENCE` blocked state — quote age (ms) / last good update / reference reason only; no provider-derived price, premium, or quote number rendered → no `<DataSourceBadge>` present or required by SPEC-UIUX §7 (badges attach to provider-derived numbers).
  - After xstocks 503s began (14:30:41Z, runs 3–10 of the block): transport-unavailable state ("The request did not go through") — no numbers rendered at all.
  - Attempt 2 (14:49–14:59Z, after two consecutive healthy upstream probes ~60s apart): all ten runs returned 503 `{"provider":"xstocks"}` from the app, while the exact app-called endpoints (`api.xstocks.fi/api/v2/public/assets/NVDAx/multiplier?network=Solana`, `…/multiplier/history?network=Solana`, `/api/v2/public/system/status/NVDAx`) returned 200 with valid payloads from a direct probe. Cause unconfirmed (app↔upstream transport path, not a standing upstream outage) — see `evidence/audits/queue-dedup-2026-12-10.md`.
- Receipt surface: no receipts exist for this block (no run produced a receipt id; store keyspace empty, see `evidence/audits/queue-dedup-2026-12-10.md`), so the receipt provenance-table chip path could not be observed live.
- Screenshot of the observed blocked compare surface: `evidence/day-1/t60a-live-compare-2026-12-10.png`.
- `data-provider` DOM markers counted on `/compare` during these states: **0** (consistent with §7 — the contract requires badges adjacent to rendered provider-derived numbers; none were rendered).
- Verdict: attribution remains **PASS at code + test level** (§2, 23 component tests). Live-UI confirmation is **deferred, not passed**: it requires a window where a comparison actually renders provider-derived numbers. Both 2026-12-10 blocks (attempt 1: 2× STALE_REFERENCE + 8× 503; attempt 2: 10× 503) failed closed before any provider-derived number rendered; **xstocks returned upstream 404 to Vercel egress on every issuer-data read (14:30–14:59Z, 18 runs; status captured live by the typed-503 detail patch, commit d40255e)** — the identical URL returns 200 from the workspace vantage and returned 200 from a same-λ diagnostic probe post-window (WAF/geo treatment of Vercel egress suspected; windowed rule, cause unconfirmed). Must be re-observed on a healthy run before demo-video/recording gates rely on it.

### §3 live-UI re-observation — attempt 3, 2026-12-10 ~16:25Z (fixed build serving prod: `nnhccawg9`, created 16:12:40Z; fix build `ob4e87irq` created 16:04:40Z — vercel inspect exposes createdAt, not readyState; both predate run 1 at 16:14:02Z, and the post-fix claim rests on the behavioral fingerprint: typed MULTIPLIER_CONFLICT + live apiValue is not pre-fix behavior)

- Attempt 3 (16:14:02–16:24:26Z, post-fix `dfda61e`): all ten runs reached the pipeline's real gate and returned typed `MULTIPLIER_CONFLICT` — the xstocks provider read now WORKS (live `apiValue` 1.0028200945446666 rendered from the API), and the conflict view renders provider-derived numbers on `/compare`.
- **Live DOM count of `data-slot="data-source-badge"` / `data-provider` markers on the compare surface in this state: 0** — the MULTIPLIER_CONFLICT view renders "xStocks multiplier 1.0028200945446666" and "onchain multiplier 1.001701196801074" (provider-derived numbers) with NO `<DataSourceBadge>` adjacent. Per SPEC-UIUX §7 ("badge required adjacent to any rendered provider-derived number") this is a **live attribution gap in the conflict-view surface** — recorded as a finding; the §2 code-level PASS covers compare-screen/issuer-card/amount-form/receipt badge placement, but the conflict view's numbers currently render without badges.
- Receipt surface: still unobservable — all ten runs gate at MULTIPLIER_CONFLICT before receipt creation; no receipt id exists.
- Screenshot: `evidence/day-1/t60a-live-compare-attempt3-2026-12-10.png`.
- Conclusion: attribution live-UI confirmation remains **deferred**; it now additionally surfaces a concrete gap (conflict-view badge adjacency) to fix and re-observe before any demo/recording gate.
