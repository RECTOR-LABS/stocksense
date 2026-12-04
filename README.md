# StockSense

**A pre-signing decision receipt and unsigned Solana preview for first-time tokenized-equity buyers.**

StockSense answers one question before a person signs a swap into a tokenized stock: *What would I actually own and pay, and what could prevent me from selling or redeeming it?* It produces a source-linked, user-sized decision receipt (default **$100 of NVDA exposure**) and then assembles and simulates the resulting Solana transaction **without signing or broadcasting anything**. A config-driven asset catalogue (default **NVDA + TSLA**) lets the buyer switch underlying assets; every configured asset runs the identical verification pipeline, and the mandatory judge path stays NVDA at the $100 default.

**Status: documentation baseline only — no code yet.** This repository currently contains the design and specification package for the build. Implementation starts after design approval and the Day-1 gates (see [Runbook](#runbook)).

**Planned stack:** Next.js 15 (App Router, React 19, TypeScript) · **shadcn/ui (new-york-v4 registry) over Radix UI primitives** · **Tailwind CSS v4** (CSS-first `@theme inline`, semantic OKLCH tokens, class dark mode) · Recharts via the shadcn chart wrapper · motion, vaul, sonner, cmdk, lucide-react. The design language — semantic tokens, motion vocabulary, the morphing single-composition flow, and the self-assembling decision receipt — is adopted from the studied designs of dub (AGPL — patterns and values only, no source copied), cal.com (MIT), and Tremor Raw / shadcn (Apache-2.0 / MIT, copy-in with headers); provenance and license discipline in [docs/DESIGN-ADR.md ADR-012](docs/DESIGN-ADR.md) and [docs/SPEC-UIUX.md §12–16](docs/SPEC-UIUX.md).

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
| Build window | New project begun **1 December**; no existing-project scope statement required |

### Mandatory judge path (frozen)

**NVDA only, $100 default → verified NVDAx comparison → source-linked decision receipt → funded-taker preflight → unsigned/simulated Solana preview → honest NVDAon quote-unavailable branch.** Day-1 hard gates (route coverage with the Analyst key, funded mainnet smoke test, Alpaca snapshot semantics on Basic) must pass before full implementation; failure stops and fixes the design, it never relaxes evidence. Details: [docs/SPEC-BE.md §8](docs/SPEC-BE.md).

Behind that frozen path, the app ships a config-driven catalogue (default NVDA + TSLA, [ADR-011](docs/DESIGN-ADR.md)): the switcher's second asset runs the identical pipeline with its own passed gate, the preview stays unsigned for every asset, and anything outside the catalogue blocks with `UNSUPPORTED_ASSET`.

---

## Submission checklist

Mapped to the track page's "What to submit" requirements, verbatim in intent. Status reflects the docs-only baseline.

| # | Requirement (from the track page) | Plan / status |
|---|---|---|
| 1 | A link to your live app or demo | **https://stocksense.rectorspace.com** — production deployment on Vercel Pro (custom domain on LABS-1; DNS via Cloudflare on rectorspace.com at deployment time); linked here on submission. **Brand assets** — logo (SVG wordmark + mark), favicon set, og-image — are demo-blocking deliverables produced before demo recording, per the [Brand assets section](docs/SPEC-UIUX.md) |
| 2 | A public GitHub repo | This repository, made public at submission |
| 3 | A demo video of up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link | Recorded against the [storyboard](docs/SPEC-UIUX.md) (≤180s, voice/captions, explicit "no mainnet execution" statement); no splicing of failures into apparent successes |
| 4 | README with setup steps | Added with the first runnable build; clean-checkout setup using only documented environment variables |
| 5 | An .env.example (no real keys) | Present — variable names and comments only; no values, no secrets, no Ondo key, no devnet setting |
| 6 | A short "How CoinGecko API is used" section | Below, quantified |
| 7 | A "How Solana is used" section | Below, concrete-first |
| 8 | Two to four screenshots or GIFs | Planned (four): ① NVDAx/NVDAon comparison incl. the quote-unavailable state, ② funded-taker preflight, ③ all-in decision receipt, ④ unsigned preview |
| 9 | CoinGecko API data attributed wherever it's shown, following the attribution guide | Enforced by the `<DataSourceBadge>` contract ([SPEC-UIUX §7](docs/SPEC-UIUX.md)) and a component test; attribution guide: https://brand.coingecko.com/resources/attribution-guide |
| 10 | Eligibility statements | Built during the hackathon (begun 1 Dec); one project, one track; no leaked keys; no fabricated results; participation subject to [CoinGecko's Excluded Countries List](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List) |

**Not-a-recipe statement.** The official Builder Kit consumer-wallet recipe (connect/paste wallet, priced holdings, PnL, safety badge, xStocks flag) is a holdings page. StockSense deliberately reuses none of that shape: no wallet-connect holdings view, no PnL table, no composite safety badge, no tokenized-stocks portfolio flag. What it adds — a user-sized all-in premium against an IEX-labelled reference, the issuer-halt versus onchain-pause distinction, an unsigned simulated preview with decoded instructions, and machine-reasoned failure states — is exactly what the recipe and the page's idea prompts lack.

---

## How CoinGecko API is used (planned; quantified)

CoinGecko is not a decoration — **preview is impossible without it**. Removing CoinGecko removes the product's ability to verify any route.

- **Canonical identity (load-bearing):** `/rwas/list`, `/rwas/issuers/list`, `/rwas/{id}?tokens=true&tokenized_market_data=true` resolve the actual NVDA RWA ID, the xStocks and Ondo issuer IDs, the NVDAx token ID and Solana mint, and NVDAon identity for the educational branch. No guessed identifiers; conflicts block with `CG_IDENTITY_CONFLICT`.
- **Every-hop route verification (load-bearing):** every Jupiter `routePlan[].swapInfo.ammKey` is resolved through `/onchain/networks/solana/pools/{ammKey}` — pool address, token-mint identity/orientation, dex, and required non-negative fields (`reserve_in_usd`, `volume_usd.h24`, prices, balances, liquidity, `pool_created_at`). Missing/invalid fields or a mismatched hop blocks with the exact `CG_*` reason.
- **Trade freshness (load-bearing):** `/onchain/networks/solana/pools/{pool}/trades` must show at least one non-anomalous NVDAx-side trade within 24 hours (by `block_timestamp`), or preview blocks with `CG_STALE_TRADE`.
- **Context (never a reference price):** `/rwas/markets`, `/rwas/{id}/tickers`, and `/onchain/.../tokens/multi` provide tokenized-market context. RWA `tokenized_market_data` is the aggregated onchain tokenized market, **not** the NVDA spot price; 2% depth figures are context, never user-sized impact.
- **Budget:** 14–22 calls per cold flow (12–18 base + one pool call per hop + one trade call per NVDAx-side pool), within the complimentary Analyst allowance (500,000 calls / 500 RPM, access ending 31 Dec 2026). Attribution appears wherever the data is shown.

## How Solana is used (planned; concrete-first)

- **Read-only mainnet verification:** Solana RPC `getAccountInfo` (jsonParsed) reads the NVDAx mint account — decimals, token program, mint/freeze authorities, and Token-2022 extensions: `pausableConfig.paused`, `transferHook.programId`, and `scaledUiAmountConfig` (raw vs displayed multiplier reconciliation). Onchain pause is authoritative over issuer market-status flags.
- **Funded-taker preflight:** public-address checks of USDC ATA/balance and SOL for fees/rent (≤30s freshness) before any preview; private keys are never requested, stored, or accepted.
- **Unsigned transaction assembly + proof:** Jupiter `/order` with the funded taker assembles the transaction (`excludeRouters=jupiterz`, self-contained routers, `mode="manual"` asserted); every instruction is decoded and shown (mints, raw amounts, route pools, fees, slippage, blockhash expiry); `simulateTransaction` (`sigVerify=false`, `replaceRecentBlockhash=true`) proves the selected router handles the NVDAx transferHook.
- **Nothing is ever signed or sent:** no `/execute`, no `sendTransaction`, no devnet path exists in the codebase.

---

## Limitations (stated, not hidden)

- **IEX-only reference.** Alpaca Basic provides IEX-only data — not the consolidated tape and not the official consolidated close. `lastClose` carries its actual source field (`dailyBar.c` or `prevDailyBar.c`) and Day-1-verified semantics; it is never labelled a regular-session close when it is an extended-hours-inclusive last trade.
- **NVDAon quote model.** Ondo's indicative price is not an executable quote (order-specific, ~30 seconds, proprietary spread); its pool prices are not reliable purchase prices. StockSense provides identity/terms only and links to the issuer app — no Ondo premium, impact, or preview.
- **Unsigned-only flow.** Nobody can execute from the app in the hackathon build — for any catalogue asset, including TSLA. This is deliberate, not deferred lazily: a user-wallet-signed hand-off creates an acquisition path that would collapse the legal basis for the no-region-gate decision (xStocks unavailable in the US/UK/Canada/Australia; US judges must be able to run the demo without an acquisition suggestion). Signing is a production v1 promotion sequenced after region-gating design work (ADR-011/ADR-005).
- **Funded demo taker.** The judge preview requires a RECTOR-controlled funded public mainnet address (USDC ≥ amount + buffer, plus SOL). Arbitrary unfunded wallets are not expected to work, and the app says so rather than simulating failures.
- **Bounded catalogue.** The slice ships a config-driven catalogue with default `[NVDA, TSLA]` (ADR-011): each asset passes the same per-asset gate before catalogue-entry, and anything outside the catalogue blocks with `UNSUPPORTED_ASSET`. The broader catalogue (SPY, six variants, more issuers) is a named production phase, not scope creep.
- **Session and region.** Sessions derive from the Alpaca calendar; if the calendar is unavailable, market state is unknown and preview blocks. Issuer terms are displayed prominently; no eligibility is ever claimed; no bypass is ever suggested.

---

## Runbook (to be executed during the build)

1. **Day 1 — Gate A (route coverage):** with the Analyst key, verify canonical NVDAx/NVDAon identity, every-hop `pools/{ammKey}` resolution, and a non-anomalous NVDAx-side trade within 24h. Evidence committed under `evidence/day-1/`.
2. **Day 1 — Gate B (funded smoke test):** with the RECTOR-approved funded mainnet address, verify the selected self-contained router, NVDAx transferHook simulation, Dflow/OKX behavior, and CoinGecko route coverage. Stop-and-fix on any failure; no unfunded fallback.
3. **Day 1 — Gate C (reference semantics):** verify Alpaca latest-snapshot availability on Basic and `dailyBar.c` semantics at 16:30 ET and PRE_MARKET; record actual IEX hours; select and record `lastCloseSource`/`lastCloseSemantics`.
4. **Before Day 7:** final funded demo taker supplied and funded by RECTOR; public-address disclosure approved.
5. **Through 22 December:** balance-monitor the funded taker before every demo, recording, and judging session; top up only via RECTOR.
6. **Before submission:** secret scan, attribution audit, queue/dedup audit, clean-checkout setup test, submission checklist verification (§ above), and the recorded ≤3-minute demo.

---

## Attribution

- RWA and price displays: "Data provided by CoinGecko" with the official linked logo, per the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).
- Onchain displays: "On-chain data provided by GeckoTerminal" / "Powered by CoinGecko API".
- Reference data: "Reference data: Alpaca — IEX only" wherever a reference price appears.
- Issuer data: "Issuer data: xStocks"; Ondo content links to issuer documentation.
- Routing: "Routing: Jupiter". Attribution is enforced by a component test ([SPEC-UIUX §7](docs/SPEC-UIUX.md)); CoinGecko endorsement is never implied.
