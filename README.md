# StockSense

![StockSense](public/brand/readme-badge.svg)

**A pre-signing decision receipt and unsigned Solana preview for first-time tokenized-equity buyers.**

StockSense answers one question before a person signs a swap into a tokenized stock: *What would I actually own and pay, and what could prevent me from selling or redeeming it?* It produces a source-linked, user-sized decision receipt (default **$100 of NVDA exposure**) and then assembles and simulates the resulting Solana transaction **without signing or broadcasting anything**. A config-driven asset catalogue (default **NVDA + TSLA**) lets the buyer switch underlying assets; every configured asset runs the identical verification pipeline, and the mandatory judge path stays NVDA at the $100 default.

**Status: shipped and submitted.** StockSense is live in production at [https://stocksense.rectorspace.com](https://stocksense.rectorspace.com) and was submitted to the track on **2026-12-11**; judging runs through **15 December 2026, 23:59 UTC**. The build of record is `main` — the evidence-gated catalogue is admitted (NVDA + TSLA, per-asset gate records under `evidence/catalogue/`), Upstash KV and the production Vercel environments are provisioned, and the gate ledger with every outcome, pass or honest stop, stays in [Runbook](#runbook). Judges can exercise the mandatory path directly at [`/api/receipt?asset=NVDA&amountUsd=100&side=buy`](https://stocksense.rectorspace.com/api/receipt?asset=NVDA&amountUsd=100&side=buy) — NVDA at the $100 default; it currently answers the documented fail-closed `STALE_REFERENCE` block until an in-window Gate C run records the reference ([Runbook](#runbook) 3).

**Stack:** Next.js 15 (App Router, React 19, TypeScript) · **shadcn/ui (new-york-v4 registry) over Radix UI primitives** · **Tailwind CSS v4** (CSS-first `@theme inline`, semantic OKLCH tokens, class dark mode) · Recharts via the shadcn chart wrapper · motion, vaul, sonner, cmdk, lucide-react. The design language — semantic tokens, motion vocabulary, the morphing single-composition flow, and the self-assembling decision receipt — is adopted from the studied designs of dub (AGPL — patterns and values only, no source copied), cal.com (MIT), and Tremor Raw / shadcn (Apache-2.0 / MIT, copy-in with headers); provenance and license discipline in [docs/DESIGN-ADR.md ADR-012](docs/DESIGN-ADR.md) and [docs/SPEC-UIUX.md §12–16](docs/SPEC-UIUX.md).

**Design of record:** the StockSense design SPEC at `~/.local/handoffs/long-tail-hackathon/artifacts/long-tail-spec-stocksense.md` (evidence cutoff 2026-12-02), as refined by the deep review of 2026-12-04. The docs below are the authoritative, standalone expression of that design for this repository.

---

## The product in one screen

For a first-time buyer choosing NVDA on Solana, StockSense shows:

- **Verified identity** — the exact issuer, token, and mint (NVDAx by xStocks for the full comparison; NVDAon by Ondo for identity/terms only), resolved canonically from CoinGecko RWA data and cross-checked against issuer documentation and Solana RPC.
- **The real, all-in cost** — a buy quote at the user's own amount compared against the fresh NVDA reference price (or an explicitly labelled IEX previous close), yielding one all-in premium. Size impact and platform fees are shown as diagnostics that are *already included*, never added again.
- **The exit reality** — liquidity, redemption restrictions, corporate-action behavior, delegate/transfer-hook/pause state, and market-session context in five plain-language risk groups.
- **An unsigned preview** — the decoded Solana transaction with every route hop verified through CoinGecko pool data, simulated without broadcasting, ending in the fixed statement: **"Nothing has been signed or sent."**
- **Honest failure states** — when a quote is unavailable, a route hop can't be verified, trades are stale, or the token is onchain-paused, the app says exactly what failed and why, with one safe next action. The NVDAon branch is deliberately honest: Ondo's price is quote-driven, so its pool price is never presented as a purchase price.

The only forward actions are **Review issuer terms**, **Preview unsigned transaction**, and **Do nothing**. There is no buy button, no score, and no investment advice.

> StockSense provides an informational comparison and non-broadcast simulation, not investment, legal, or tax advice. A tokenized stock is not a share. Premiums, discounts, and impact estimates are not profit forecasts. You are responsible for reviewing issuer terms and local eligibility.

---

## Documentation index

| Document | Contents |
|---|---|
| [docs/PRD.md](docs/PRD.md) | Problem, users, competition, viability verdict, phased goals/non-goals, success metrics, compliance, risks, open decisions |
| [docs/SPEC-BE.md](docs/SPEC-BE.md) | Architecture, provider contracts (CoinGecko/Alpaca/xStocks/Jupiter/Solana RPC), route gate, data model, API surface, fail-closed behavior, Day-1 gates, test strategy |
| [docs/SPEC-FE.md](docs/SPEC-FE.md) | Frontend architecture, BE↔FE contracts, UI state machine, loading/empty/error states, accessibility, tests |
| [docs/SPEC-UIUX.md](docs/SPEC-UIUX.md) | IA, novice flows, screen inventory, copy deck, attribution contract, WCAG AA, demo storyboard |
| [docs/DESIGN-ADR.md](docs/DESIGN-ADR.md) | Numbered architecture decisions, including pending RECTOR items |
| [docs/plans/2026-12-04-stocksense-implementation-plan.md](docs/plans/2026-12-04-stocksense-implementation-plan.md) | Task-by-task implementation plan (phases, interfaces, tests, RECTOR-gated steps) |
| [.env.example](.env.example) | Environment variable names only — never real values |

---

## Hackathon context

| Fact | Value |
|---|---|
| Track | [Consumer Apps with CoinGecko Data](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data) — Long Tail hackathon (Superteam Earn × CoinGecko) |
| Analyst access form | By **12 December 2026, 23:59 UTC** |
| Submission deadline | **15 December 2026** |
| Complimentary key access ends | **31 December 2026** |
| Winners announced | By **22 December 2026** |
| Prizes | $27.31k pool: 1st–3rd $3,000/$2,000/$1,250 USDC + 1-year CoinGecko API Lite plan; 4th–5th Analyst plan only |
| Field | **58 submissions displayed on the Consumer listing as of 2026-12-04** (57 earlier the same day) — clone risk is real; differentiation (user-sized receipt + unsigned preview + failure states) leads the demo's first 15 seconds |
| Submitted | **2026-12-11** (Consumer Apps) — judging through **15 December 2026, 23:59 UTC** |
| Build window | New project begun **1 December**; no existing-project scope statement required |

### Mandatory judge path (frozen)

**NVDA only, $100 default → verified NVDAx comparison → source-linked decision receipt → funded-taker preflight → unsigned/simulated Solana preview → honest NVDAon quote-unavailable branch.** The shipped app is the app the Day-1 hard gates produced: route coverage with the Analyst key, the funded mainnet smoke test, and Alpaca snapshot semantics on Basic each recorded their outcome as evidence, and failure always stopped and fixed the design — it never relaxed evidence. Details: [docs/SPEC-BE.md §8](docs/SPEC-BE.md).

Behind that frozen path, the app ships a config-driven catalogue (default NVDA + TSLA, [ADR-011](docs/DESIGN-ADR.md)): the switcher's second asset runs the identical pipeline with its own passed gate, the preview stays unsigned for every asset, and anything outside the catalogue blocks with `UNSUPPORTED_ASSET`.

---

## Submission checklist

Mapped to the track page's "What to submit" requirements, verbatim in intent. Status reflects the shipped build on `main`, submitted 2026-12-11.

| # | Requirement (from the track page) | Plan / status |
|---|---|---|
| 1 | A link to your live app or demo | ✅ **https://stocksense.rectorspace.com** — production deployment on Vercel Pro, custom domain on LABS-1 (DNS via Cloudflare on rectorspace.com). Submission-day UI captures sit in the repo's evidence tree. **Brand assets** — logo (SVG wordmark + mark), favicon set, og-image — shipped before demo recording, per the [Brand assets section](docs/SPEC-UIUX.md) |
| 2 | A public GitHub repo | This repository, public since submission |
| 3 | A demo video of up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link | ✅ **[Watch the demo (180s)](https://1ojcg23jkfuhvqnp.public.blob.vercel-storage.com/demo/stocksense-demo.mp4)** — recorded live 2026-12-11 against the [storyboard](docs/SPEC-UIUX.md) (voice + burned captions, explicit "no mainnet execution"). Recorded during the live NVDAx issuer-dividend conflict: the app **fail-closes on camera** — both attributed multipliers shown, no fabricated totals, §11's honesty doctrine demonstrated rather than spliced around |
| 4 | README with setup steps | Added — [Setup](#setup) (clean-checkout steps, verified against a fresh clone; env via documented variables only) |
| 5 | An .env.example (no real keys) | Present — variable names and comments only; no values, no secrets, no Ondo key, no devnet setting |
| 6 | A short "How CoinGecko API is used" section | Below, quantified |
| 7 | A "How Solana is used" section | Below, concrete-first |
| 8 | Two to four screenshots or GIFs | ✅ **2 captured live 2026-12-11**: the fail-closed block as it renders on the **compare stage** (both attributed multipliers on the card: xStocks `1.0028200945446666` / onchain `1.001701196801074`) and on the **receipt stage** (live-observed, same conflict card + provenance + safe next action). The four-stage ideal set (comparison incl. quote-unavailable, funded-taker preflight, all-in receipt, unsigned preview) films when the issuer resolves the NVDAx multiplier — under the conflict the block replaces those surfaces (see row 3's on-camera disclosure) |
| 9 | CoinGecko API data attributed wherever it's shown, following the attribution guide | Enforced by the `<DataSourceBadge>` contract ([SPEC-UIUX §7](docs/SPEC-UIUX.md)) and a component test; attribution guide: https://brand.coingecko.com/resources/attribution-guide |
| 10 | Eligibility statements | Built during the hackathon (begun 1 Dec); one project, one track; no leaked keys; no fabricated results; participation subject to [CoinGecko's Excluded Countries List](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List) |

**Not-a-recipe statement.** The official Builder Kit consumer-wallet recipe (connect/paste wallet, priced holdings, PnL, safety badge, xStocks flag) is a holdings page. StockSense deliberately reuses none of that shape: no wallet-connect holdings view, no PnL table, no composite safety badge, no tokenized-stocks portfolio flag. What it adds — a user-sized all-in premium against an IEX-labelled reference, the issuer-halt versus onchain-pause distinction, an unsigned simulated preview with decoded instructions, and machine-reasoned failure states — is exactly what the recipe and the page's idea prompts lack.

---

## How CoinGecko API is used (quantified)

CoinGecko is not a decoration — **preview is impossible without it**. Removing CoinGecko removes the product's ability to verify any route.

- **Canonical identity (load-bearing):** `/rwas/list`, `/rwas/issuers/list`, `/rwas/{id}?tokens=true&tokenized_market_data=true` resolve the actual NVDA RWA ID, the xStocks and Ondo issuer IDs, the NVDAx token ID and Solana mint, and NVDAon identity for the educational branch. No guessed identifiers; conflicts block with `CG_IDENTITY_CONFLICT`.
- **Every-hop route verification (load-bearing):** every Jupiter `routePlan[].swapInfo.ammKey` is resolved through `/onchain/networks/solana/pools/{ammKey}` — pool address, token-mint identity/orientation, dex, and required non-negative fields (`reserve_in_usd`, `volume_usd.h24`, prices, balances, liquidity, `pool_created_at`). Missing/invalid fields or a mismatched hop blocks with the exact `CG_*` reason.
- **Trade freshness (load-bearing):** `/onchain/networks/solana/pools/{pool}/trades` must show at least one non-anomalous NVDAx-side trade within 24 hours (by `block_timestamp`), or preview blocks with `CG_STALE_TRADE`.
- **Context (never a reference price):** `/rwas/markets`, `/rwas/{id}/tickers`, and `/onchain/.../tokens/multi` provide tokenized-market context. RWA `tokenized_market_data` is the aggregated onchain tokenized market, **not** the NVDA spot price; 2% depth figures are context, never user-sized impact.
- **Budget (SPEC-BE §3.1):** 12–20 calls per asset per cold flow, two shared catalogue calls deduplicated, two-asset peak ≈ 26–42 — within the complimentary Analyst allowance (500,000 calls / 500 RPM, access ending 31 Dec 2026). Attribution appears wherever the data is shown.

## How Solana is used (concrete-first)

- **Read-only mainnet verification:** Solana RPC `getAccountInfo` (jsonParsed) reads the NVDAx mint account — decimals, token program, mint/freeze authorities, and Token-2022 extensions: `pausableConfig.paused`, `transferHook.programId`, and `scaledUiAmountConfig` (raw vs displayed multiplier reconciliation). Onchain pause is authoritative over issuer market-status flags.
- **Funded-taker preflight:** public-address checks of USDC ATA/balance and SOL for fees/rent (≤30s freshness) before any preview; private keys are never requested, stored, or accepted.
- **Unsigned transaction assembly + proof:** Jupiter `/order` with the funded taker assembles the transaction (`excludeRouters=jupiterz`, self-contained routers, `mode="manual"` asserted); every instruction is decoded and shown (mints, raw amounts, route pools, fees, slippage, blockhash expiry); `simulateTransaction` (`sigVerify=false`, `replaceRecentBlockhash=true`) proves the selected router handles the NVDAx transferHook.
- **Nothing is ever signed or sent:** no `/execute`, no `sendTransaction`, no devnet path exists in the codebase.

---

## Setup

From a clean checkout. Requirements: Node 26.14+ (`engines` caps `<27`) and pnpm 9.15.9 (`corepack enable` if needed).

```bash
git clone <repo-url> stocksense && cd stocksense
pnpm install --frozen-lockfile
cp .env.example .env   # documented variable names only; fill values you hold
pnpm dev               # http://localhost:3000
```

- **Required to serve:** `COINGECKO_API_KEY`, `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY`, `SOLANA_RPC_URL`, `SOLANA_CLUSTER` (exactly `mainnet-beta`), `REFERENCE_FEED` (exactly `alpaca_basic_iex`). Any other cluster or feed value is a configuration error — no devnet configuration exists.
- **Optional — Upstash (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, provided together):** without them the Jupiter keyless queue and the 24 h receipt/session store run on an in-memory backend scoped to the server process — identical budgets, spacing, and atomicity per process, but state is not shared across instances or restarts. This is also the mode tests and CI use.
- **Optional — everything else:** `JUPITER_API_KEY` (keyless 30-rpm budget is the default), `REGION_POLICY` (defaults `proposed_no_gate`), `ASSET_CATALOGUE` (defaults `NVDA,TSLA`), the public taker addresses, `DIAGNOSTIC_SALT`.
- **Offline demo/evidence mode:** `SDD_FIXTURES=1` swaps in the recorded-fixture dependency graph (NVDA ok path, a $500 unfunded-preview `FUNDED_TAKER_INSUFFICIENT` block, a TSLA `CG_STALE_TRADE` block). Dev/evidence only — never set in a deployment or CI run, and fixture data is never presented as live.
- **Catalogue admission is evidence-gated** (SPEC-BE §2.3): a symbol renders in the switcher only when `evidence/catalogue/<symbol>/gate-result.json` records `pass: true` (bundled via the generated module; `pnpm gate:result --regenerate` refreshes it). NVDA and TSLA are admitted; a new symbol admits only through the same per-asset gate.
- The app never requests, stores, or accepts private keys or seed phrases; the only wallet material in `.env` is public mainnet addresses.

---

## Limitations (stated, not hidden)

- **IEX-only reference.** Alpaca Basic provides IEX-only data — not the consolidated tape and not the official consolidated close. `lastClose` carries its actual source field (`dailyBar.c` or `prevDailyBar.c`); it is never labelled a regular-session close when it is an extended-hours-inclusive last trade. Gate C's semantics checkpoints run only inside their scheduled windows on trading days — the 2026-12-10 in-window pre-market run stopped honestly (`evidence/day-1/gate-c-pre_market-2026-12-10.json`: ambiguous reference session — the pre-market bar was dated off-calendar, so the gate refused to record a stale close) — and until an in-window run records `config/reference-semantics.json`, the reference stage answers `STALE_REFERENCE` rather than labelling an unverified close.
- **NVDAon quote model.** Ondo's indicative price is not an executable quote (order-specific, ~30 seconds, proprietary spread); its pool prices are not reliable purchase prices. StockSense provides identity/terms only and links to the issuer app — no Ondo premium, impact, or preview.
- **Unsigned-only flow.** Nobody can execute from the app in the hackathon build — for any catalogue asset, including TSLA. This is deliberate, not deferred lazily: a user-wallet-signed hand-off creates an acquisition path that would collapse the legal basis for the no-region-gate decision (xStocks unavailable in the US/UK/Canada/Australia; US judges must be able to run the demo without an acquisition suggestion). Signing is a production v1 promotion sequenced after region-gating design work (ADR-011/ADR-005).
- **Funded demo taker.** The judge preview requires a RECTOR-controlled funded public mainnet address (USDC ≥ amount + buffer, plus SOL). The currently configured smoke taker is the public Solana incinerator address (permanent-zero), so the preflight records the honest `FUNDED_TAKER_INSUFFICIENT` block — actual balances, shortfall, slot, timestamp — instead of a fabricated pass (`evidence/day-1/gate-b-2026-12-05.json`); funding is deferred, not denied, and the gate re-runs when a funded address is supplied. Arbitrary unfunded wallets are not expected to work, and the app says so rather than simulating failures.
- **Bounded catalogue.** The slice ships a config-driven catalogue with default `[NVDA, TSLA]` (ADR-011): each asset passed the same per-asset gate before catalogue-entry — NVDA on 2026-12-06, TSLA in the same pass (`evidence/catalogue/<symbol>/gate-result.json`) — and anything outside the catalogue blocks with `UNSUPPORTED_ASSET`. The broader catalogue (SPY, six variants, more issuers) is a named production phase, not scope creep.
- **Session and region.** Sessions derive from the Alpaca calendar; if the calendar is unavailable, market state is unknown and preview blocks. Issuer terms are displayed prominently; no eligibility is ever claimed; no bypass is ever suggested.

---

## Runbook

Day-1 gate evidence lives under `evidence/day-1/`; per-asset catalogue records under `evidence/catalogue/<symbol>/` (`gate-result.json` + `manifest.json`). Gates run with lane credentials: `pnpm gate:a`, `pnpm gate:b`, `pnpm gate:c --checkpoint 1630|pre_market`, `pnpm gate:e`; `pnpm gate:result --regenerate` regenerates the bundled admission module from the evidence tree.

1. **Gate A (route coverage) — PASS, catalogue admitted.** First run 2026-12-05 (`evidence/day-1/gate-a-2026-12-05.json`) failed route coverage — the winning Jupiter routes landed on pools CoinGecko's onchain data has not indexed. The recorded re-roll 2026-12-06 (`evidence/day-1/gate-a-2026-12-06.json`; per-symbol attempt records in `evidence/catalogue/<symbol>/gate-a.json`) passed on indexed pools, and `pnpm gate:result --regenerate` admitted NVDA and TSLA (`gate-result.json` `pass: true` for both).
2. **Gate B (funded smoke) — honest no-funds record.** Ran 2026-12-05 and again 2026-12-06 (`evidence/day-1/gate-b-2026-12-05.json`, `evidence/day-1/gate-b-2026-12-06.json`) against the ruled public smoke address (the Solana incinerator): the preflight recorded `FUNDED_TAKER_INSUFFICIENT` with actual balances, shortfall, and slot — no unfunded fallback exists. Re-runs when a funded demo taker is supplied.
3. **Gate C (reference semantics) — in-window stop recorded; `config/reference-semantics.json` still unwritten.** The 2026-12-05 checkpoint runs landed outside their windows (non-trading day). The 2026-12-10 in-window pre-market run (`evidence/day-1/gate-c-pre_market-2026-12-10.json`) stopped rather than record an ambiguous reference session; the reference stage answers `STALE_REFERENCE` until a clean in-window run writes the file.
4. **Reliability, e2e, and UI evidence:** `evidence/day-1/reliability-run-2026-12-06.json`, `evidence/day-1/e2e-run-2026-12-06.json`, UI sweeps under `evidence/ui/` (including the submission-day capture set), novice-test results template under `evidence/novice-test/` (protocol: `docs/testing/novice-test-protocol.md`; no results recorded yet).
5. **Through judging (15 December):** balance-monitor the funded taker before every demo, recording, and judging session; top up only via RECTOR.
6. **Shipped-and-verified:** secret scan, attribution audit, queue/dedup audit, clean-checkout setup test ([Setup](#setup)), submission checklist verification (§ above), and the recorded ≤3-minute demo — all completed before the 2026-12-11 submission.

---

## Attribution

- RWA and price displays: "Data provided by CoinGecko" with the official linked logo, per the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).
- Onchain displays: "On-chain data provided by GeckoTerminal" / "Powered by CoinGecko API".
- Reference data: "Reference data: Alpaca — IEX only" wherever a reference price appears.
- Issuer data: "Issuer data: xStocks"; Ondo content links to issuer documentation.
- Routing: "Routing: Jupiter". Attribution is enforced by a component test ([SPEC-UIUX §7](docs/SPEC-UIUX.md)); CoinGecko endorsement is never implied.
