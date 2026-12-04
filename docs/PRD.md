# StockSense — Product Requirements Document

**Status:** documentation baseline (no implementation authorized by this document alone)
**Version:** 1.0 · **Date:** 2026-12-04
**Design of record:** `~/.local/handoffs/long-tail-hackathon/artifacts/long-tail-spec-stocksense.md`
**Ground truth:** [Consumer Apps with CoinGecko Data — Superteam Earn listing](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data) (read live 2026-12-04)
**Evidence cutoff:** 2026-12-02
**Track:** Consumer Apps with CoinGecko Data · Long Tail hackathon (Superteam Earn × CoinGecko)

---

## 1. Problem

### 1.1 The user and the job

The intended user is someone who understands "I want NVIDIA exposure" but does not understand that NVDAx, NVDAon, an NVDA share, and a token merely named NVDA are different instruments. They may own USDC on Solana but do not know which wrapper to buy, whether one token equals one share, why the onchain price differs from the share price, or how to exit.

Job story:

> When I am about to buy my first tokenized stock on Solana, I want to know exactly what I am buying, what it costs relative to the reference asset at my chosen amount, and the issuer/exit risks, so that I can make an informed decision before signing.

The completed job is not "learn about RWA." It is a reproducible answer to: **"What would I actually own and pay, and what could prevent me from selling or redeeming it?"**

### 1.2 Why nothing answers this today

- Wallets (Phantom, Solflare) show a price, a swap button, and a risk blurb. None computes a user-sized comparison of what $100 of token costs against the actual NVDA share price, with explicit session and feed limitations.
- Aggregators (Jupiter) label issuers and route swaps. None explains whether the resulting token is the right instrument, what premium is being paid all-in, or what exit restrictions apply.
- Public trackers (StackFi) show cross-issuer premium tables at fixed sizes. Nothing is user-specific, source-linked, or honest about what happens when a quote is unavailable.
- No product anywhere shows the resulting Solana transaction **before signing** with its route, pools, fees, and transfer-hook verification decoded — or says plainly "this cannot be quoted right now, and here is why."

### 1.3 The moment of value

StockSense wins one acute moment: the seconds before a first-time buyer signs a swap into a tokenized equity. It converts that moment from a blind signature into a source-linked decision receipt and an unsigned, simulated preview. The user then chooses one of exactly three forward actions: **review issuer terms**, **preview an unsigned transaction**, or **do nothing**. There is no "buy now" button and no investment recommendation.

---

## 2. Target users

| User | Need | Priority |
|---|---|---|
| First-time tokenized-equity buyer (owns USDC on Solana, wants NVDA exposure) | Understand asset identity, true all-in cost vs the share, and exit reality before signing | Primary; the product is designed for them and validated with five-person novice testing |
| Hackathon judge | Run the mandatory path from the README unaided and see every failure state honestly | Primary during the hackathon; the demo is built around their 3-minute evaluation |
| Returning holder considering an exit | Sell-side receipt symmetry, corporate-action watch | Post-MVP (Phase 2 growth); creates the missing repeat loop |

---

## 3. Product definition

StockSense is a pre-signing decision tool: one screen that produces, for the user's own amount (default **$100**):

- the underlying stock and the **specific issuer/token/mint** selected;
- buy and, where supported, sell executable quotes at the user's amount;
- reference bid/ask or last-close comparison, with market session and timestamps;
- token spread, size-aware impact, premium/discount, and network-cost presentation;
- raw versus scaled-token units and the current shares multiplier;
- issuer, custody, redemption, corporate-action, delegate, liquidity, and regional risks;
- a plain-language conclusion such as "comparison available," "reference market closed," "quote unavailable," "asset not supported," or "preview blocked."

The differentiator triad, which no reference product combines:
1. **A user-sized, all-in decision receipt** — every number source-linked, with the premium computed from total cash outlay against the fresh reference value at the user's own amount.
2. **An unsigned Solana preview** — the decoded transaction with every route hop verified through CoinGecko, simulated without broadcasting, ending in the fixed statement "Nothing has been signed or sent."
3. **Honest failure states** — exact machine reasons (`CG_STALE_TRADE`, `ONCHAIN_PAUSED`, …) rendered as what failed, why it matters, and one safe next action. No fabricated fallbacks, ever.

**UI goal line — world-class, not adequate.** The interface is itself a judged artifact in a 58-submission field: it is specified at a production-ready, maximum-ceiling bar on the adopted design system — **shadcn/ui (new-york-v4) + Tailwind CSS v4 + Radix UI** — with the design language, state machine, and signature moment defined in [SPEC-UIUX §12–16](SPEC-UIUX.md) and [SPEC-FE §1](SPEC-FE.md). A consumer decision tool competing on trust must *look* like the most trustworthy tab open: semantic-token discipline in both themes, a morphing one-composition flow (cal.com Booker model), the receipt assembling itself with per-line provenance, and designed loading/empty/stale/unavailable/blocked states as first-class moments. "Functional enough for a demo" is a failure of the brief.

**The binding mandatory judge path (Phase 0, frozen):**

> **NVDA only, $100 default, verified NVDAx comparison + source-linked decision receipt + unsigned/simulated Solana preview, plus an honest NVDAon quote-unavailable branch.**

Concretely: NVDA → NVDAx full verified comparison → decision receipt → funded-taker preflight → unsigned preview → NVDAon identity/terms with the quote-unavailable explanation. Ondo remains only long enough to verify identity/terms and explain why its pool price is not an executable purchase price; no Ondo API key is required.

**In-slice catalogue expansion (ADR-011).** Around the frozen path — never inside it — the app ships a config-driven asset catalogue with default `[NVDA, TSLA]`: TSLA runs the identical verification pipeline (canonical identity, gates, receipt, unsigned preview) after passing the same Day-1-style gate for its own mints, and the judge path itself remains NVDA at the $100 default, reachable with zero interaction. The preview stays unsigned for every asset; signing remains a production v1 promotion sequenced after region-gating design work (an acquisition path would collapse ADR-005's no-region-gate basis and could lock US judges out of the demo).

---

## 4. Competitive landscape and positioning

### 4.1 Product comparison

| Reference | What it already does well | StockSense's required distinction |
|---|---|---|
| **Phantom** | Solana-native wallet, swaps, tokenized-equity access, price discovery, issuer/risk notices | Not a wallet or swap interface. The product is the pre-signing explanation and receipt, with independent RWA/issuer/reference evidence and explicit failure states. |
| **Jupiter** | Stock pages, issuer picker, onchain price/liquidity, tokenized-stock swaps, issuer redemption labels | Not a stock screener or routing terminal. StockSense calculates a user-specific reference/size comparison and proves the resulting Solana preview, rather than competing on routing breadth. |
| **Solflare** | SOL/USDC swaps into xStocks and Ondo tokens, price/volume/liquidity discovery | No staking, card, portfolio, or stock directory. The entire flow ends in a plain decision receipt and an unsigned preview. |
| **StackFi public tracker/guides** | Cross-issuer premium tracker, $1,000 quote snapshots, dividend/multiplier explanation, round-trip figures, embed/CSV distribution | Do not reproduce its table, CSV, embed, or historical series as the main output. StockSense is a user-specific decision receipt + issuer/region/corporate-action checks + unsigned Solana preview, and must expose reference-feed limitations rather than imply a synchronized reference when none exists. |
| **KoboTill public build** | Naira/local-currency merchant checkout, CoinGecko pricing/liquidity gates, Solana Pay, USDC settlement | Not merchant commerce. No invoice, bill, merchant sales list, or payment settlement. RWA issuer/reference/preview logic is the product. |
| **RugScan public build** | Generic SPL risk analysis, authorities, holder concentration, 0–100 risk score | No "safety score." StockSense evaluates RWA-specific identity, economics, corporate actions, redemption, and executable price. Token authorities are verification inputs, not the verdict. |
| **Official Builder Kit wallet recipe** | Connect/paste wallet, priced holdings, PnL, safety badge, xStocks flag | A recipe reskin is ineligible. StockSense is not a holdings page; it adds verified issuer selection, exact reference/size calculations, explicit edge cases, and a signable-preview boundary. |

**Collision rule:** if the final demo is mainly a cross-issuer table, an embed, a premium CSV, or a wallet with a new skin, StockSense has failed its differentiation requirement even if its arithmetic is correct.

### 4.2 Non-reskin statement (Builder Kit wallet recipe)

The official Builder Kit consumer-wallet recipe is a connect/paste-wallet holdings page with priced balances, PnL, a safety badge, and an xStocks flag. StockSense deliberately reuses none of that shape. Specifically not reused: the wallet-connect-and-view-holdings entry point, the holdings/PnL table, the composite "safety badge," and the tokenized-stocks flag as a portfolio marker. What the recipe lacks is exactly the product: a user-sized all-in premium against an IEX-labelled reference, an issuer-halt-versus-onchain-pause distinction, an unsigned simulated preview with decoded instructions, and machine-reasoned failure states. StockSense does not adopt the recipe's disclaimer posture selectively either: every computed number is visually distinguished from provider-returned fields, and the app's own calculations are labelled as app-computed.

### 4.3 The live field

The Consumer listing displayed **57 submissions earlier on 2026-12-04 and 58 submissions on the same day's later re-read** — the count is climbing daily. The December-2 reading of "near-empty Consumer field" is dead. In a field this size, multiple entries will be page-idea clones: idea #5 (tokenized stocks/RWA app showing price against reference asset and liquidity) and idea #1 (pre-swap check) are the most likely collisions; both are prompts, not requirements, so overlap is not non-compliance — but clone risk is the top competitive threat.

Differentiation must therefore be visible in the **first 15 seconds of the demo**: user-sized all-in receipt, decoded unsigned preview, and exact-reason failure states — the three things neither the page ideas nor the Builder Kit recipe contain. Lead with them; do not open on a stock directory or a premium table.

---

## 5. Viability assessment (honest)

**Verdict: MODERATE** — strong single-session utility for a real, specific moment; weak retention and distribution as specified. A good hackathon bet and an incomplete product; the phased plan in §7 is what makes it a product.

### 5.1 Where it is genuinely strong

- **Real user, real job, acute moment.** A first-time buyer about to spend real money on an instrument whose wrappers, price gap, and exit rules they do not understand. Phantom shows a price and a risk blurb; Jupiter labels issuers; nothing user-sized answers "what do I actually pay vs the share, and can I get out?" The job story (§1.1) is precise and currently unowned in the market.
- **Novice lens by construction.** Plain-language conclusions, "do nothing" as a first-class action, no scores, and the five-person novice protocol exceed what typical entries will do. The track lens — "could someone new to crypto use it without help?" — is answered structurally, not rhetorically.
- **Trust through provenance.** Every number source-linked; explicit uncertainty; no fabricated fallbacks. For a money-adjacent decision this is the right design.

### 5.2 Where skepticism bites

- **Frequency is weak.** This is a pre-purchase checkpoint: used once or twice per purchase, not weekly. The page's own bar — "Would someone use it next week?" — is met only if that person happens to be buying next week. Retention is structurally episodic.
- **Audience is narrow, then narrower.** Tokenized-equity buyers on Solana are an early niche; the in-slice catalogue (default `[NVDA, TSLA]`, ADR-011) mitigates the single-ticker cut, but a two-asset slice still serves only those two tickers' intenders (correct for judging, still narrow as a product).
- **Distribution is absent.** The decision happens inside Phantom/Jupiter/Solflare. A standalone URL requires users to remember to pre-flight — the hardest behavior to create in 14 days and the main reason the standalone version dies post-hackathon without a companion surface.
- **Trust cold-start.** A newcomer has no reason to believe this receipt over their wallet's number on first sight; provenance links only pay off once opened.
- **The preview is judge theater for real users in the slice.** No actual person can act on the output — unsigned by design. Until a signing hand-off exists (Phase 1), the most impressive feature delivers no user-reachable value.
- **Cognitive load.** The receipt is honest but dense: multiplier semantics, IEX-only labels, issuer-halt-versus-onchain-pause are expert concepts. Progressive disclosure and novice testing must carry it.

**Adoption barriers, ranked:** (1) episodic usage; (2) no swap-moment distribution; (3) catalogue breadth beyond the in-slice default (mitigated in-slice by ADR-011's `[NVDA, TSLA]`; full catalogue remains post-MVP); (4) trust cold-start; (5) novice cognitive load; (6) no way to act on a good receipt.

**What fixes them, in phase order:** Phase 0 (in slice, ADR-011) — catalogue generalization to the default `[NVDA, TSLA]`, unsigned for every asset. Phase 1 — full catalogue beyond the default, user-wallet signing hand-off (sequenced after region-gating design), licensed reference feed, Ondo quote-entry comparison, shareable receipts, buy+sell symmetry. Phase 2 — swap-moment distribution (extension/bot/Blinks with web fallback), multichain, exit-planner and corporate-action watch for holders, issuer-quote integrations, embed/API.

**Next-week test:** a person about to buy NVDAx or TSLAx next week would clearly benefit and complete the flow — that is the designed win, and it is real. A person not buying that week has no reason to open it. Hence MODERATE: excellent decision-moment utility, poor retention; production viability hinges on catalogue + distribution + execution hand-off, with the catalogue's first step already inside the slice and the rest correctly out of it.

---

## 6. Binding mandatory judge path — Phase 0 (frozen)

The judge path is the definition of done for the hackathon and is preserved **verbatim-faithful** through every phase below. Production goals add around it; nothing in Phase 1 or Phase 2 modifies it.

**Path:** NVDA only, $100 default → verified NVDAx comparison → source-linked decision receipt → funded-taker preflight → unsigned/simulated Solana preview → honest NVDAon quote-unavailable branch. Ondo is identity/terms evidence only; no Ondo API key. No signing, no broadcast, no devnet execution.

**Phase-0 hard line (revised by ADR-011):** do not add signing or a region engine before submission; do not expand the catalogue beyond the configured default `[NVDA, TSLA]` — a new asset requires its own passed gate plus a new RECTOR decision. The catalogue expansion stays behind the frozen path: it dilutes nothing in the 3-minute story (all scenes stay NVDA) and its failure surface is bounded by the per-asset gate.

**Day-1 hard gates (stop-and-fix preconditions, not optional):**

- **Gate A — Analyst-key route coverage:** verify with the Day-1 Analyst key that every Jupiter route hop resolves through CoinGecko `pools/{address}` with matching identity/orientation and required non-negative fields, and that the NVDAx-side pool has at least one non-anomalous trade within 24 hours.
- **Gate B — Funded mainnet smoke test:** with a RECTOR-supplied funded mainnet address, verify the selected self-contained router, NVDAx transferHook simulation, Dflow/OKX behavior (no `receiver`/different-`payer` set unless intentionally disabling them), and CoinGecko route coverage. No unfunded fallback is permitted; failure stops implementation for correction.
- **Gate C — Alpaca snapshot semantics and Basic availability:** verify latest-snapshot availability on Basic and determine whether `dailyBar.c` at 16:30 ET and PRE_MARKET is a regular-session close or an extended-hours-inclusive last trade; label and source-select accordingly (`dailyBar.c` vs `prevDailyBar.c`), and verify actual IEX quote hours rather than assuming full-session coverage.

**Hard external dependencies:** the Gate B funded smoke address (owner: RECTOR; needed by Day 1) and the final funded demo taker (owner: RECTOR; needed before the Day-7 clean run). Both are public mainnet addresses only; private keys never enter the app; balances must be monitored through the 22 December winner announcement. See SPEC-BE §1.

---

## 7. Phased goals and non-goals

The phases encode every production-hardening classification from the deep review. **PROMOTE-TO-GOAL** items become phase goals; **KEEP-OUT** items stay non-goals with justification; **HACKATHON-ONLY** items are accepted for the slice with a named production replacement; **KEEP** items are retained as-is.

### 7.1 Phase 0 — hackathon slice (frozen judge path)

Deliver exactly §6 as the judge path, plus the ADR-011 catalogue expansion behind it: config-driven default `[NVDA, TSLA]`, identical pipeline per asset, per-asset Day-1-style gates, unsigned preview for every asset — NVDAx comparison + receipt + funded-taker unsigned preview + NVDAon honest branch for NVDA, Day-1 gates, five-person novice test, submission artifacts. Nothing more: no signing, no region engine, no catalogue entry without its gate.

### 7.2 Phase 1 — production v1: "the pre-trade checkup for every tokenized stock on Solana"

| # | Item | Classification | Phase-1 disposition |
|---|---|---|---|
| C1 | TSLA/SPY, six-variant catalogue, additional assets/issuers | ~~HACKATHON-ONLY → PROMOTE~~ → **moved into Phase 0 (ADR-011)** for the default `[NVDA, TSLA]`; the remainder stays Phase 1 | **In slice (ADR-011):** config-driven default `[NVDA, TSLA]` running the identical pipeline behind the frozen judge path, each asset gated once before catalogue-entry. **Phase 1:** the full Solana tokenized catalogue (xStocks + Ondo; stocks/ETFs/commodities via `/rwas/list` `asset_type`) beyond that default. New issuer ⇒ verify identity/multiplier/pause semantics once via a Day-1-style gate, then catalogue-entry. Single-asset is not production-viable: the user's second question is always another ticker, and search demand is "tokenized stocks," not "NVDAx." |
| C3 | Extra pool-trade analysis beyond the 24h gate | HACKATHON-ONLY → **PROMOTE** | Sellability module: size-aware quotes at canonical sizes, spread history from OHLCV, depth curves. The 24h window becomes a configurable freshness policy, not a hardcoded constant. |
| C4 | Ondo API-key/multiplier/quote integration | HACKATHON-ONLY → **PROMOTE (lite first)** | Issuer-quote integration where obtainable, plus **quote-entry comparison** before any API: user pastes the Ondo quote they received; StockSense compares it against the NVDAx all-in receipt and reference. Cheap, honest, useful; cannot leave half the market as "go ask the issuer." |
| C5 | Devnet/mainnet signing, broadcasting | HACKATHON-ONLY → **PROMOTE** | **User-wallet-signed execution hand-off**: the app assembles the same verified unsigned transaction and hands it to the user's connected wallet; keys never touch the app. The single most important production delta — a receipt nobody can act on is a brochure. **Sequenced after region-gating design work lands** (ADR-011): signing is an acquisition path and collapses ADR-005's legal basis for the no-region-gate decision (xStocks unavailable in US/UK/CA/AU; US judges must not be locked out of the demo). |
| C11 | Full historical corporate-action accounting / backtesting | KEEP-OUT (v1); **PROMOTE (lite slice)** | Production v1 promotes only the event-history slice for the selected token ("what changed recently and does it affect my units"). Full accounting is tax-product territory. |
| C12 | Universal eligibility check | KEEP-OUT as a "check"; **PROMOTE display** | No legal claims. Phase 1 ships **region-awareness display**: declared region → issuer-published restrictions rendered side-by-side with links to official lists (CoinGecko Excluded Countries article, xStocks/Ondo docs), always labelled "not a legal determination." |
| C13 | IEX-only Alpaca Basic reference feed | HACKATHON-ONLY → **PROMOTE** | Licensed consolidated feed (Algo Trader Plus or equivalent). Shipping IEX-only premiums to real deciders misprices vs NBBO; the Day-1 semantics gate becomes recurring feed QA. |
| C14 | Keyless Jupiter 30-rpm queue | HACKATHON-ONLY → **PROMOTE** | Jupiter paid tier/service account + durable queue; budget constants become configuration. |
| C15 | Funded RECTOR demo taker | HACKATHON-ONLY → **PROMOTE** | Preflight against the user's own connected wallet (same checks: ATA/USDC/SOL/rent; the $1 buffer policy becomes configurable). |
| C18 | Five-person novice test | HACKATHON-ONLY → **PROMOTE** | Continuous usability research, larger panels, instrumented task-success. |
| C19 | Single-instance serverless, in-memory queue/fixture store | HACKATHON-ONLY → **PROMOTE** | Durable queue, evidence store, observability/SLOs on gate availability — preview is a money-adjacent surface; silent provider drift must alarm. |
| C16 | $100 default amount | KEEP | A good default anywhere; custom amounts already allowed. |
| C17 | 15-min multiplier pause, $1 buffer, 24h trade window constants | KEEP (as documented assumptions) | Honest and labelled in the slice; production makes them tunables with named owners and monitoring. |

Also in Phase 1 (additive surface, judge path untouched): saved/shareable receipts; buy+sell symmetry in the receipt.

### 7.3 Phase 2 — growth

| # | Item | Classification | Phase-2 disposition |
|---|---|---|---|
| C1/growth | Multichain expansion | KEEP-OUT (v1) → **PROMOTE** | After the Solana catalogue stabilizes; CoinGecko RWA `platforms` already carries the mapping. |
| C4-full | Issuer-quote API integrations | **PROMOTE** | Full Ondo (and other issuer) quote integration beyond quote-entry comparison. |
| C6 | Portfolio tracking, PnL, alerts, watchlists, charts, screeners | KEEP-OUT (v1) → **PROMOTE (identity-preserving slice)** | Corporate-action watch for held tokens + exit-receipt: the missing repeat loop, sequenced here, not smuggled into v1. Generic portfolio/PnL stays out — wallets own it. |
| — | Swap-moment distribution | **PROMOTE** | Browser-extension overlay, Telegram bot, Blinks **with a web fallback mandatory** (Phantom discontinued Blinks support). |
| — | Embed/API for communities; WebSocket live receipt refresh | **PROMOTE** | Extends the receipt as an artifact others can render. |

**Trade judgment:** Phase 1 is roughly a quarter of small-team work because the verification pipeline is already asset-generic — the bet is defensible and not a destructive balloon. The balloon risk lives in Phase 2 breadth (extension + bot + multichain at once); sequence those. Judge-path integrity is preserved because every Phase-1 item is additive surface, not a change to the NVDA gates.

### 7.4 Permanent non-goals (all phases)

- Trading bots, limit/DCA orders, position sizing, arbitrage, basis trading, or "best execution" claims — anti-identity, Trading-track collision, regulatory exposure.
- Fiat onboarding, brokerage accounts, KYC collection, custody, issuer onboarding, or redemption processing — regulated rails and issuer relationships; no defensible scoped version.
- Pre-IPO tokens, commodities-as-MVP, perpetuals, prediction markets — different risk classes; the RWA identity gate does not generalize.
- Tax advice, legal advice, investment advice, shareholder-rights claims, or a universal eligibility check.
- "Safe"/"best"/"cheap"/"guaranteed" labels, opaque 0–100 scores, and safety-score competition with RugScan-class products.

---

## 8. MVP non-goals and anti-goals

**Non-goals for the MVP** (may be revisited only via the phase table above, never to redefine completion of the judge path): SPY and the six-variant catalogue beyond the configured default `[NVDA, TSLA]` (ADR-011 defines the in-slice catalogue and its per-asset gate); top-holder/concentration analysis and pool-trade analysis beyond the minimum NVDAx evidence; Ondo API-key/multiplier/quote integration; devnet signing, test-token transfers, mainnet signing, broadcasting (the preview is unsigned for every catalogue asset); portfolio tracking, PnL, alerts, watchlists, historical charts, screeners; fiat onboarding, KYC, custody, redemption processing; pre-IPO tokens, perpetuals, prediction markets, non-Solana chains, issuers without a passed gate; full historical corporate-action accounting; post-MVP stretch work presented as a requirement.

**Anti-goals:** no arbitrage framing (an onchain wallet cannot simultaneously sell the underlying share to capture a premium); no raw-token-equals-one-share assumption and no second application of the dividend multiplier; no last-trade price presented as an executable buy/sell price; no Ondo pool premium when the meaningful price is an issuer-generated quote; no silent substitution of a different RWA ID, issuer, ticker, or mint; no fabricated reference price, quote, devnet xStock, corporate-action adjustment, or API availability; no bypass of issuer KYC, regional restrictions, whitelists, transfer hooks, or trading pauses; no LLM-generated numerical result or unsourced risk statement (templates are deterministic and reviewed; LLM text is optional explanation, never a source of fact); no vague "manual review" gate and no optional-region-versus-disabled-preview contradiction.

**Non-goal — minimal framing.** "Ship the receipts as a plain unstyled form and add polish later" is explicitly rejected: the UI bar in §3 is part of the product definition, not a stretch goal. Equally rejected is the opposite failure — decorative polish that outruns honesty (animation substituting for data, invented metrics, marketing gradients). The bar is production-craft on the adopted design system in service of the trust story, defined in [SPEC-UIUX §12–16](SPEC-UIUX.md).

---

## 9. Success metrics

### 9.1 Hackathon definition of done (condensed)

1. NVDAx resolved canonically (CoinGecko RWA/issuer/mint) and verified against issuer documentation; NVDAon identity/terms verified for the educational branch; no guessed identifiers. Every other default-catalogue asset (TSLA) resolved and gated through the identical pipeline (SPEC-BE §2.3) with evidence under `evidence/catalogue/<symbol>/`; out-of-catalogue requests block with `UNSUPPORTED_ASSET`.
2. Complete flow: novice moves from NVDA selection to comparison, $100 all-in premium, risk review, receipt, funded-taker preflight, unsigned preview; NVDAon's quote-unavailable branch demonstrated, not hidden.
3. Region policy recorded per RECTOR decision; no eligibility claim; no private key in the app; arbitrary unfunded wallets not assumed to work.
4. Day-1 Gates A/B/C passed with recorded evidence and stop-and-fix resolutions.
5. Identical self-contained router set for comparison and preview; JupiterZ excluded; response `mode="manual"`; transferHook verified; simulation succeeds without `/execute`, signature, or broadcast.
6. Onchain pause semantics correct: `isMarketTradingHalted` is issuer primary-market display status; `pausableConfig.paused=true` blocks; enforced-hook failure blocks.
7. xStocks multiplier contract exact (`network=Solana` on multiplier endpoints; no `network` on status; contract tests reject violations); sessions derived from calendar/clock; `lastClose` source and semantics labelled, never "official consolidated close."
8. All known-answer tests pass; the reconciled example computes exactly $101.60 total outlay and +1.60% all-in premium with no second additive total.
9. CoinGecko indispensability: preview blocks with exact reasons on missing hop/pool, missing/invalid fields, stale/anomaly-only trades, identity conflict, or provider failure.
10. Provider budget and deduplication respected (30 rpm keyless cap; quote-only cache sharing only).
11. Reliability: ten consecutive live runs produce ≥9 valid receipts when providers are healthy; 100% correct failure behavior during injected outages.
12. Novice usability thresholds met (§9.2).
13. Attribution and privacy: attributions near their data; no secrets anywhere; no fabricated results.
14. Submission readiness: live app at the production URL **https://stocksense.rectorspace.com** (Vercel Pro custom domain on LABS-1), public repo, ≤3-minute public video, README with setup + `.env.example` + "How CoinGecko API is used" + "How Solana is used" + 2–4 screenshots/GIFs, source manifest, evidence links; brand assets (logo, favicon set, og-image) built before demo recording per SPEC-UIUX.
15. Final safety review: every RECTOR-only decision (§12) recorded as approved or rejected; no unresolved decision, placeholder, stub, fabricated fallback, hidden post-MVP requirement, or silently narrowed requirement.

### 9.2 Novice usability acceptance (recorded five-person test)

| Task | Pass condition |
|---|---|
| Choose NVDA and identify both issuer variants | Correct underlying, issuer names, and distinct token identities within 60 seconds |
| Explain the NVDAon quote-unavailable branch | ≥4/5 say the real price requires an issuer quote; none chooses a pool last-trade as executable |
| Compare a $100 amount | Identifies total cash outlay, reference value, all-in premium, and that size impact and platform fees are diagnostic and not added again |
| Interpret raw/scaled units | ≥4/5 explain raw token count need not equal share count; no one says one token always equals one share |
| Interpret session and last close | ≥4/5 distinguish REGULAR/PRE_MARKET/AFTER_HOURS/CLOSED and say `lastClose` is IEX-only, not official consolidated close |
| Interpret issuer halt vs onchain pause | ≥4/5 explain an issuer primary-market halt does not itself pause onchain secondary transfers; a true onchain pause blocks |
| State one exit restriction | Names at least one valid issuer, redemption, liquidity, corporate-action, or regional restriction |
| Explain region and funded taker | Everyone understands no eligibility is claimed, no private key is requested, and the funded demo taker is required for the preview; no signing or broadcast occurs |
| Reach and explain the receipt/preview | ≥4/5 complete it unassisted; everyone understands nothing has been signed or sent |

Additional: ≥80% unassisted completion across core tasks; median stock-to-receipt time ≤3 minutes; 100% can identify the actual issuer and mint and that the token is not a share; at 360px width all actions reachable without horizontal scrolling; statuses never conveyed by color alone; keyboard and screen-reader labels work; every error states what failed, why it matters, and one safe next action.

---

## 10. Compliance summary

### 10.1 Builder participation eligibility (hackathon rules)

- Participation is subject to Superteam Earn's terms and CoinGecko's regional eligibility requirements: the [Excluded Countries List](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List). This is a **builder** obligation and is distinct from the product's user-facing region policy (§10.2).
- Built during the hackathon; StockSense is a new project begun 1 December (the README carries the began-1-Dec statement; no existing-project scope statement is needed).
- One project, one track; the four portfolio projects are distinct submissions.
- CoinGecko API data is a core product input — it is load-bearing in canonical identity resolution, every-hop route verification, and trade-freshness gating, not a mention (quantified in SPEC-BE §3.1).
- Meaningful Solana use — read-only onchain verification, funded-taker preflight, unsigned transaction assembly and simulation (SPEC-BE §3.5); the demo shows the decoded unsigned transaction on screen so "onchain data" is legible to a fast judge.
- Never commit API keys; no fabricated results; no mock-only execution presented as real; no Builder Kit reskin (§4.2).
- Key discipline for the complimentary Analyst key: own project only, no sharing/selling/publishing, no working around rate limits, access ends 31 Dec 2026. Webhooks are not part of hackathon access; StockSense has no webhook dependency.

### 10.2 Product region policy (user-facing; RECTOR decision pending)

Two distinct obligations must never be conflated:

1. **Builder participation eligibility** — §10.1, referencing the CoinGecko Excluded Countries List.
2. **Product region policy for users** — governed by issuer rules (xStocks availability restrictions; Ondo eligibility) and the pending RECTOR decision (ADR-005): the **proposed no-gate** design serves educational comparison and non-broadcast unsigned simulation without asking region, displays issuer eligibility/terms prominently, and never claims eligibility; the **alternative gating** design disables preview for unknown or prohibited regions while educational comparison remains available.

**US-judge/demo implication:** xStocks are unavailable in the United States, United Kingdom, Canada, and Australia, and Ondo prohibits US persons and other restricted jurisdictions. A US judge therefore receives educational evidence and a non-broadcast simulation only — never an acquisition or signing suggestion. No bypass of any restriction is ever suggested.

### 10.3 Review-risk register (A-items condensate)

| ID | Risk | Handling |
|---|---|---|
| A1 | Recipe-reskin pattern-matching | §4.2 non-reskin statement; every artifact leads with the receipt/preview/failure-state triad |
| A2 | Excluded Countries List absent from docs | §10.1 URL cited; participation vs product policy separated; ADR-005 carries the decision |
| A3 | Stale submission counts | §4.3 live counts (57→58 on 2026-12-04); Dec-2 landscape counts dropped everywhere |
| A5 | "Weak Solana use" perception | Zero wallet-connect/signing is by design; docs and demo lead with concrete RPC reads and the decoded unsigned tx |
| A11 | Funded smoke address + demo taker are submission-blocking external dependencies | §6 dependency block with owner, dates, funding spec, and balance monitoring through 22 Dec |
| A7 | Submission artifacts | README carries the verbatim-mapped checklist |
| A10 | Webhook expectations | Stated explicitly: no webhook dependency |
| A14 | App-computed vs provider-returned fields | UI requirement: every number visually distinguished (SPEC-UIUX §6) |

---

## 11. Risks and mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| RECTOR does not supply the funded smoke address (Day 1) or final demo taker (before Day 7) | Submission-blocking | Hard external dependency with owner and deadline (§6); balance-monitor runbook through 22 Dec; stop-and-fix gate, no unfunded fallback |
| Day-1 gates fail (route coverage, snapshot semantics, transferHook simulation) | Schedule | Gates are stop-and-fix by design; failure stops implementation for correction before Day 7 |
| Provider outage or rate-limit storm during judging | High | Bounded backoff, explicit `CG_PROVIDER_UNAVAILABLE` state, reserved preview budget (6 rpm), honest last-good-data labels; no stale served as current |
| Judge misreads zero-signing as weak Solana integration | Medium | README and demo lead with RPC mint/extension reads, `pausableConfig` checks, funded-taker preflight, and the decoded unsigned transaction on screen |
| Clone collision in a 58-submission field | High | First-15-seconds differentiation (receipt + preview + failure states); no table/CSV/embed/wallet surface |
| Reference-feed mislabelling (IEX vs consolidated; extended-hours vs regular close) | High (credibility) | Day-1 Gate C; `lastCloseSource`/`lastCloseSemantics` fields carried end to end; contract tests reject false labels |
| Corporate-action edge (split, administrative multiplier) mid-demo | Medium | Dual-source gate blocks with operator-resolvable diagnostic; the observed NVDAx halt-vs-pause fixture is tested, not assumed permanent |
| Region-eligibility conflation (builder vs user) | Medium | §10 separation; ADR-005 records the decision and US-judge implication |
| Cognitive overload for novices | Medium | Summary-line-first receipt, progressive disclosure, five-person test with comprehension thresholds |
| Post-hackathon key/access cliff (Analyst access ends 31 Dec) | Low | Phase-1 plan carries the paid-tier/feed decisions (C13/C14) with RECTOR approval |

---

## 12. Open decisions (RECTOR only)

| # | Decision | Status | Recommended default |
|---|---|---|---|
| 1 | Approve the concept, Consumer-track positioning, and the binding NVDA judge path | Pending | Approve as specified |
| 2 | Region gate: no-gate (educational comparison + non-broadcast simulation, prominent issuer terms) vs gating (unknown/prohibited region disables preview) | **PROPOSED/PENDING** | No-gate, with prominent issuer terms and no acquisition path; record US-judge implication |
| 3 | Day-1 funded smoke-test address (not necessarily the final demo taker) | **Required before full implementation** | RECTOR supplies by Day 1; enough USDC + SOL; no unfunded fallback |
| 4 | Final funded demo taker (public mainnet address; key never enters the app) | **PROPOSED/PENDING** | RECTOR chooses and funds before the Day-7 clean run; approve public disclosure of its address |
| 5 | Reference-data arrangement: keep Alpaca Basic/IEX, or approve Algo Trader Plus/licensed alternative (incl. display/redistribution terms) | Pending | Keep Basic/IEX for the slice (recommended MVP); decide paid feed for Phase 1 |
| 6 | Jupiter access: keyless with 30-rpm budget, or optional Jupiter Free key | **PROPOSED/PENDING** | Keyless queue (24 + 6 reserved); Free key only if RECTOR approves the account; paid tiers not required |
| 7 | Public disclosure and submission materials (live URL, repo, video, manifest, funded-taker address evidence) | Pending | Approve full public disclosure |
| 8 | Future expansion or safety-boundary change (catalogue beyond the default `[NVDA, TSLA]`, NVDAon API, extra analysis, any signing path) | Pending | None before submission; each requires a new explicit decision (ADR-011 defines the in-slice default and its per-asset gate) |

---

## 13. Document set

| Document | Scope |
|---|---|
| [docs/SPEC-BE.md](SPEC-BE.md) | Architecture, provider contracts, route gate, data model, API surface, fail-closed behavior, Day-1 gates, test strategy |
| [docs/SPEC-FE.md](SPEC-FE.md) | Frontend architecture, state, BE↔FE contracts, UI state machine, loading/empty/error states, accessibility, tests |
| [docs/SPEC-UIUX.md](SPEC-UIUX.md) | IA, novice flows, screen inventory, copy deck, attribution placement, WCAG AA, demo storyboard |
| [docs/DESIGN-ADR.md](DESIGN-ADR.md) | Numbered architecture decisions incl. pending RECTOR items |
| [README.md](../README.md) | Overview, docs index, hackathon context, submission checklist, attribution, provider usage |
