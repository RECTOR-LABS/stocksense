# StockSense — Design Decision Records (DESIGN-ADR)

**Status:** documentation baseline · **Version:** 1.0 · **Date:** 2026-12-04
**Design of record:** `~/.local/handoffs/long-tail-hackathon/artifacts/long-tail-spec-stocksense.md`
**Convention:** each ADR records status, context, decision, consequences, and alternatives. ADRs 005, 006, and 004 carry RECTOR-pending elements; all others are settled design for the hackathon slice. Production deltas are collected in ADR-010.

---

## ADR-001 — NVDA-only scope lock

**Status:** Accepted (judge-path lock unchanged; catalogue breadth revised by ADR-011 — configured default is `[NVDA, TSLA]` with the judge path still NVDA-only)

**Context.** The Consumer track rewards a clear 3-minute story and depth of execution. Tokenized-equity support spans multiple underlyings and two issuer families (xStocks, Ondo). Supporting a catalogue in 14 days would spread verification work thin and multiply failure surface (corporate actions, calendars, issuer quirks per asset).

**Decision.** NVDA is the only mandatory underlying asset for the hackathon slice: the binding judge path is NVDA-only. NVDAx (xStocks) receives the complete verified comparison, decision receipt, and unsigned/simulated preview. NVDAon (Ondo) receives only identity/terms verification and the honest quote-unavailable branch. A catalogue beyond the judge path is admitted only as the config-driven expansion of ADR-011 (default `[NVDA, TSLA]`, identical pipeline, per-asset gate); SPY and the six-variant catalogue remain non-goals.

**Consequences.**
- Verification depth (canonical identity, every-hop pool gate, trade evidence, transferHook, multiplier semantics) is achievable and demonstrable on one asset.
- Honest limitation: single-asset coverage is not production-viable — the user's second question is always another ticker, and search demand is "tokenized stocks," not "NVDAx." This is owned, not hidden: the slice mitigates it with the ADR-011 catalogue default `[NVDA, TSLA]` running the already asset-generic pipeline, and production generalizes it to the full catalogue (findings C1).
- Any expansion beyond the configured default before submission requires a new explicit RECTOR decision and cannot be treated as an implementation shortcut.

**Alternatives.** Two-asset scope with per-asset code paths: rejected (at ADR-001's original time) — doubled reference/calendar/issuer verification before the pipeline was proven; revised by ADR-011 once the asset-generic pipeline made the marginal cost one gate run. Full catalogue: rejected — dilutes the story, multiplies failure modes, invites the "directory" collision the product must avoid.

---

## ADR-002 — Unsigned-preview boundary

**Status:** Accepted for the slice

**Context.** The mandatory judge path requires a Solana proof without custody, advice, or execution risk. Signing or broadcasting real transactions would make the app a broker-like surface with regulatory exposure and key-handling risk in a hackathon build; a mock preview would be fabricated execution, which the track disqualifies.

**Decision.** The mainnet flow stops at an unsigned, simulated transaction. Jupiter `/order` (with the funded taker) assembles the transaction; Solana `simulateTransaction` (`sigVerify=false`, `replaceRecentBlockhash=true`) proves the selected router handles any enforced NVDAx transferHook; `/execute` and `sendTransaction` do not exist anywhere in the codebase; no private key, seed phrase, or devnet path exists. The preview ends with the fixed statement "Nothing has been signed or sent."

**Consequences.**
- Zero custody/advice/execution risk; simpler, judge-safe demo; every claim verifiable without broadcasting.
- For real users, the preview delivers no actable value in the slice — "judge theater" by design. The production fix is the Phase-1 user-wallet-signed execution hand-off (findings C5): the app assembles the same verified unsigned transaction and hands it to the user's connected wallet; keys never touch the app. This is the single most important production delta and requires its own RECTOR decision.
- Reliability requirements stay strict (≥9/10 valid receipts; 100% correct failure behavior) because the preview is the product's proof, not a decoration.

**Alternatives.** Devnet signing/test transfers: rejected — fabricated xStocks on devnet and a false "works" signal. Real signed execution with a funded key: rejected — custody and regulatory exposure; also makes the demo irreproducible for judges.

---

## ADR-003 — CoinGecko as canonical identity with an every-hop gate

**Status:** Accepted

**Context.** Jupiter's route topology is execution truth but not identity truth: an aggregator can route through pools the issuer never sanctioned, and `top_pools` say nothing about the specific route actually quoted. The track requires CoinGecko data to be a core product input, and the design requires that identity, pool, and trade-freshness evidence be **indispensable** to preview availability (SS-19).

**Decision.** CoinGecko is canonical for RWA/issuer/mint resolution. Every Jupiter `routePlan` hop is resolved through `GET /onchain/networks/solana/pools/{ammKey}` (never merely `top_pools`), with exact pool address, token-mint identity, base/quote orientation, dex, and required non-negative fields verified; each NVDAx-side pool must show a non-anomalous trade within 24 hours by `block_timestamp`. Any failure blocks preview with the exact `CG_*` reason and appears in the receipt. Per-quote amounts are validated from Jupiter's `routePlan`, since the pool endpoint does not carry them.

**Consequences.**
- CoinGecko removal equals no preview — the API is structurally load-bearing, not decorative (satisfies the track's core-input rule at the strongest level).
- Spoofed mints, unverified pools, and stale/abnormal liquidity are caught before any transaction is shown.
- Cost: 12–20 CoinGecko calls per cold flow (within the Analyst allowance: 500k calls/500 RPM through 31 Dec); per-hop calls add latency the queue manages.
- The 24-hour trade window and the required-field set are design assumptions, labelled as such and re-checkable (production: configurable freshness policy, findings C3).

**Alternatives.** Trusting Jupiter topology alone: rejected — unverifiable pools and identity drift. Sampling only `top_pools`: rejected — proves nothing about the actual route. Synchronous per-hop verification with graceful degradation: rejected — degradation here would mean previewing an unverifiable route, which is fail-open.

---

## ADR-004 — IEX-only reference feed with explicit `lastClose` semantics

**Status:** Accepted for the slice; feed upgrade is RECTOR-pending (§19.2.5)

**Context.** Alpaca Basic is IEX-only — not the consolidated SIP tape and not the official consolidated close. During PRE_MARKET/AFTER_HOURS (and at 16:30 ET specifically, after a 16:00 regular close), `dailyBar.c` may be either the regular-session close or an extended-hours-inclusive last trade; mislabelling either direction corrupts the premium's meaning.

**Decision.** Use Alpaca Basic/IEX as the reference feed for the slice, with mandatory Day-1 Gate C: verify latest-snapshot availability on Basic and determine `dailyBar.c` semantics at 16:30 ET and PRE_MARKET; verify actual IEX quote hours. Record `lastCloseSource` (`dailyBar.c` | `prevDailyBar.c`) and `lastCloseSemantics` (regular-session close / extended-hours-inclusive last trade / previous regular-session close) on every reference snapshot, carry them end to end, and never label an extended-inclusive value a regular-session close or anything an "official consolidated close."

**Consequences.**
- Premiums are honest but IEX-biased: for real deciders this misprices vs NBBO, so production v1 promotes a licensed consolidated feed (Algo Trader Plus or equivalent — findings C13), with the Day-1 gate recurring as feed QA.
- The IEX-only label appears next to every reference number and in the README limitations.
- Zero bid/ask and stale quotes are explicit unknowns; no premium is computed from them.

**Alternatives.** Paid SIP feed for the slice: rejected for the slice (cost/RECTOR approval; no display/redistribution terms settled), accepted as the Phase-1 promotion. Unlabelled `dailyBar.c` usage: rejected — a false regular-session-close label is a credibility and correctness failure, tested against in the known-answer suite.

---

## ADR-005 — Region policy (PROPOSED / PENDING RECTOR)

**Status:** PROPOSED — awaiting RECTOR decision (§19.2.2); recorded here so the decision is explicit, not implicit

**Context.** Two distinct obligations exist and must never be conflated: (a) **builder participation eligibility** under the hackathon rules, which references CoinGecko's [Excluded Countries List](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List); and (b) **product region policy for users**, governed by issuer rules — xStocks unavailable in the US/UK/Canada/Australia; Ondo prohibits US persons and other restricted jurisdictions.

**Decision (proposed).** No region gate for the slice: educational comparison and non-broadcast unsigned simulation are available without asking region. Issuer eligibility/terms are displayed prominently on every relevant screen; no eligibility is claimed for any user or judge; no signing or acquisition path exists; no bypass is ever suggested. The US-judge implication is explicit: a US judge receives educational evidence and a non-broadcast simulation only.

**Alternative (if RECTOR selects gating).** Unknown or prohibited region disables preview while educational comparison remains available; region input is self-declared; the disabled state names the restriction and links the official lists. Both variants keep issuer terms prominent and never suggest bypass.

**Consequences.**
- The proposed variant keeps the flow friction-free for judges in restricted regions and avoids collecting personal data (region) the product cannot verify.
- Either way, ADR-005 must be resolved and recorded before submission — an unresolved decision at submission time is a judge-visible weakness (review finding A2).
- Production v1 promotes region-awareness **display** (declared region → issuer-published restrictions side-by-side with official list links, labelled "not a legal determination") rather than a universal eligibility "check," which stays a permanent non-goal (findings C12).

**Alternatives.** Silent no-gate without documentation: rejected — contradicts the anti-goal on optional-region-vs-disabled contradictions. IP-based geolocation: rejected — inaccurate, invasive, and still not a legal determination.

---

## ADR-006 — Funded demo taker as a hard external dependency

**Status:** Required; address selection and funding are RECTOR decisions (§19.2.3/§19.2.4)

**Context.** The mandatory preview path needs a real taker for Jupiter `/order` and a real preflight. Arbitrary unfunded wallets would simulate knowingly failing transactions — a fabricated execution signal the design forbids.

**Decision.** Two RECTOR-supplied funded mainnet public addresses: (1) the Day-1 smoke-test address for Gate B (not necessarily the final demo taker); (2) the final funded demo taker for the $100 judge quote, funded before the Day-7 clean run with USDC ≥ `inputUSDC` + $1 design buffer and SOL for fees/rent. Private keys never enter the app; no signature or broadcast occurs; the address may be publicly disclosed only with RECTOR approval; balances are monitored through the 22 December winner announcement (key access ends 31 Dec).

**Consequences.**
- This is the project's one submission-blocking external dependency (review finding A11): if RECTOR does not fund by the deadlines, the mandatory path cannot complete — treated as a stop-and-fix gate, never an unfunded fallback.
- The shared taker is a shared **account**, not a shared transaction: every preview takes a fresh `/order` and `requestId`; taker transactions are never shared across users or reused.
- Preflight (≤30s freshness, actual vs required balances, Jupiter error codes 1/2 surfaced) keeps failures honest.
- Production replacement: preflight against the user's own connected wallet with the same checks; the $1 buffer becomes a configurable policy (findings C15).

**Alternatives.** Simulated balances / mock taker: rejected — fabricated evidence. Any-wallet preflight in the slice: rejected — the judge path is defined on the funded taker; unfunded-wallet behavior is documented as unsupported, not half-supported.

---

## ADR-007 — JupiterZ exclusion and one router set for comparison and preview

**Status:** Accepted

**Context.** JupiterZ executes as RFQ: the final `/execute` requires an additional market-maker signature, so a JupiterZ-containing quote cannot be previewed honestly — the unsigned transaction is not the whole story. Separately, showing the user a comparison quote computed on one router set and then assembling the preview on another would invalidate every number on the receipt.

**Decision.** All comparison quotes and the preview transaction use the identical router set and price policy: `excludeRouters=jupiterz`, self-contained routers only; response `mode="manual"` is asserted (a response field, never an invented request parameter). Optional `receiver` or a different `payer` is not set unless intentionally disabling Dflow/OKX (verified at Gate B). The router-set hash is recorded on the receipt.

**Consequences.**
- Every receipt number corresponds exactly to the previewed transaction.
- Routing breadth is slightly reduced; acceptable — the product competes on verification and comprehension, not best execution.
- A router-set mismatch between quote and preview is a blockable failure (`recompute`), tested in the known-answer suite.
- Keyless access budget: 30 rpm (24 normal + 6 preview reserve, ≥2.1s spacing); optional Jupiter Free key is a RECTOR decision; paid tiers are not required (production: durable queue + paid tier, findings C14).

**Alternatives.** Allowing JupiterZ for comparison only: rejected — the comparison would advertise an execution that cannot be previewed. Two router sets: rejected — receipt/preview divergence.

---

## ADR-008 — Non-additive diagnostics arithmetic

**Status:** Accepted

**Context.** A naive UI adds size impact + platform fee + "premium" and produces three overlapping totals that disagree. In reality the route price already embeds impact and fees: `inputUSDC` is all-in by construction.

**Decision.** One all-in total: `totalCashOutlay = inputUSDC + externallyPaidNetworkFeeUSD`; `allInBuyPremiumPct = (totalCashOutlay / referenceValue − 1) × 100`. Size impact (independently quoted, same side/window) and platform fee are **diagnostics, displayed but never added again**; the last-close comparison and estimated round-trip are context-only figures with their own labels and never merge into the all-in total. RWA ticker `cost_to_move_up/down_usd` (2% orderbook movement) is context, never user-sized impact.

**Consequences.**
- Known-answer fixtures pin the arithmetic: $100 reference / $101.20 input / $0.40 fee ⇒ $101.60 outlay, +1.60%; changing diagnostic presentation never changes the total.
- UI copy must carry the "already included; not added again" label on every diagnostic (SPEC-UIUX §6); a second total on any screen is a test failure.
- Novice testing explicitly probes comprehension of non-additivity.

**Alternatives.** Decomposed pricing (impact + fee + spread as separate addends): rejected — double counting, and the components are not independently observable from a single route. Showing only the all-in total with no diagnostics: rejected — loses transparency the provenance principle requires.

---

## ADR-009 — Dual-source multiplier gate; onchain pause authority over issuer market flags

**Status:** Accepted

**Context.** xStocks display balances change via a metadata multiplier (raw balances do not); a pending multiplier change (dividend, split, reverse split, administrative) can alter unit semantics mid-decision. Separately, the issuer API's `isMarketTradingHalted` describes the primary issuance/redemption/bridge window, while onchain secondary transfers are governed by `pausableConfig.paused` and any enforced transfer hook — two different things that are easy to conflate.

**Decision.**
- **Multiplier:** dual-source gate — xStocks public API (`multiplier?network=Solana`, `multiplier/history?network=Solana`; status endpoint takes **no** `network` parameter; exact case-sensitive contract tests reject violations) vs onchain Scaled UI Amount metadata. Routine `Dividend` auto-passes only on agreement, continuous history, and no conflict; `Split`/`ReverseSplit`/`Administrative`/`FeeAccrual`/unknown require agreement plus a 15-minute activation pause (design assumption, not an issuer rule); any conflict blocks with an operator-resolvable diagnostic (both values, reasons, activation times, source links, hashes). `Administrative` is the documented "other" category; no `Other` enum is invented. Transactions always use raw amounts; users see scaled amounts.
- **Pause authority:** onchain state is authoritative. `pausableConfig.paused=true` → block with `ONCHAIN_PAUSED` regardless of issuer flags; enforced-hook failure → block with the hook diagnostic. An issuer market-halt flag alone, outside regular hours with onchain unpaused, warns but permits an otherwise valid secondary-market simulation. The observed NVDAx fixture (2026-12-02: `isMarketTradingHalted=true`, `isAtomicTradingHalted=false`, `allowedOperations=["Issuance","Redemption","Bridge"]` vs `paused=false`, `transferHook.programId=null`, slot `476380770`) is tested as evidence, not assumed permanent; all values re-read at preview time.

**Consequences.**
- Unit math stays correct through corporate actions; the raw/displayed distinction is visible to the user.
- The halt-vs-pause distinction becomes a demonstrable differentiator (demo 1:45–2:00) that generic clones will not have.
- Contract tests carry the exact endpoint semantics (SS-20), so a provider-side parameter change fails loudly instead of silently.

**Alternatives.** Single-source (API-only) multiplier: rejected — no onchain cross-check. Treating issuer halt as a transfer block: rejected — factually wrong and observed false on NVDAx. Vague "manual review" on conflicts: rejected — anti-goal; diagnostics must be operator-resolvable.

---

## ADR-010 — Production deltas catalogue (post-hackathon, explicit)

**Status:** Recorded; none of this is authorized for the hackathon slice

**Context.** The deep review classified every SPEC non-goal and MVP-ism (findings C1–C19). Recording the dispositions here prevents both scope creep into the slice and silent abandonment of the production path.

**Decision.** The production plan is additive around the frozen judge path (ADR-001/002 boundaries hold until a new RECTOR decision changes them):

| Phase | Item | From findings |
|---|---|---|
| Phase 1 (production v1 — "the pre-trade checkup for every tokenized stock on Solana") | Full Solana catalogue via the asset-generic pipeline **beyond the in-slice default `[NVDA, TSLA]`** (in-slice expansion: ADR-011) | C1 |
| Phase 1 | User-wallet-signed execution hand-off (same verified unsigned tx → connected wallet; keys never touch the app) **after region-gating design work lands** — signing creates an acquisition path that collapses ADR-005's no-region-gate basis (ADR-011) | C5, C15 |
| Phase 1 | Licensed consolidated reference feed; Day-1 gate becomes recurring feed QA | C13 |
| Phase 1 | Region-awareness display (official lists side-by-side; "not a legal determination") | C12 |
| Phase 1 | Ondo quote-entry comparison (user pastes the quote; compared against the receipt) before any API integration | C4 |
| Phase 1 | Saved/shareable receipts; buy+sell symmetry; corporate-action event history for the selected token | C11-lite |
| Phase 1 | User-wallet preflight (ATA/USDC/SOL/rent; configurable buffer); durable queue/store; observability/SLOs | C15, C19 |
| Phase 1 | Continuous usability research replacing the five-person panel | C18 |
| Phase 2 (growth) | Swap-moment distribution: extension overlay, Telegram bot, Blinks **with mandatory web fallback** (Phantom discontinued Blinks) | — |
| Phase 2 | Multichain via CoinGecko RWA `platforms` after the Solana catalogue stabilizes | C10 |
| Phase 2 | Exit-planner for holders + corporate-action watch (the repeat loop; generic portfolio/PnL stays out) | C6 |
| Phase 2 | Full issuer-quote API integrations; embed/API; WebSocket live receipt refresh | C4-full |

**Kept as documented assumptions, made tunable in production:** 15-minute multiplier pause, $1 funded-taker buffer, 24-hour trade window (C17). **Kept permanently out:** trading execution claims, best-execution routing, fiat/KYC/custody rails, safety scores, universal eligibility checks, pre-IPO/perps/prediction markets (PRD §7.4).

**Consequences.** Phase 1 is roughly a quarter of small-team work because the verification pipeline is already asset-generic; the balloon risk lives in Phase 2 breadth and is sequenced. Judge-path integrity is preserved: every Phase-1 item is additive surface, not a change to the NVDA gates.

**Alternatives.** Building signing or a region engine into the slice: rejected (ADR-002/005; dilutes the 3-minute story, adds failure surface). Building a full catalogue into the slice: rejected at ADR-001's scope; revised by ADR-011 to the bounded, gated default `[NVDA, TSLA]`. Leaving production unnamed: rejected — the review's core finding is that the slice is a good hackathon bet and an incomplete product; the phase plan is what makes it a product.

---

## ADR-011 — Catalogue expansion in the slice, signing deferred

**Status:** Accepted for the slice (supersedes ADR-001's two-asset rejection for C1 only; ADR-002 boundary unchanged)

**Context.** ADR-001 locked the slice to NVDA-only because a full catalogue would spread verification thin in 14 days. That reasoning holds against the *full* catalogue (six variants, every issuer family), but the review's C1 finding also established the opposite fact: single-asset coverage is not viable — the user's second question is always another ticker, and search demand is "tokenized stocks," not "NVDAx." The verification pipeline (canonical CoinGecko identity, multiplier/session gates, every-hop route gate, onchain pause/hook checks, receipt) is already asset-generic; refusing a second asset means refusing to flip a config switch, not refusing real work.

**Decision.** Catalogue expansion enters the hackathon slice as a **config-driven asset list, default `[NVDA, TSLA]`**, with every configured asset running the identical pipeline (SPEC-BE §2.3) and the binding judge path frozen verbatim on **NVDA, $100 default**. A new asset enters the catalogue only after passing the same Day-1-style gate once for its own mints and issuer fixture (evidence under `evidence/catalogue/<symbol>/`); a failed catalogue-entry gate means the asset is never admitted and requests for it block with `UNSUPPORTED_ASSET` — no degraded pipeline, no similarly named substitute, and (per SPEC-BE §2.3) never as a runtime reason: an admitted asset's runtime failures return their exact `CG_*`/`ONCHAIN_*`/`MULTIPLIER_CONFLICT` reason. The second-issuer comparison is asset-generic: a verified second issuer runs the comparison branch, otherwise the screen renders the single-issuer state. SPY and everything beyond the configured list stays out.

**Signing is explicitly NOT part of this expansion.** The preview remains unsigned/simulated for every asset, including TSLA. The reason is the region basis, recorded here verbatim from ADR-005's context: the no-region-gate decision is legally defensible **only** while no acquisition path exists — xStocks are unavailable in the US/UK/Canada/Australia and Ondo prohibits US persons and other restricted jurisdictions (CoinGecko's [Excluded Countries List](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List) governs builder eligibility separately). A user-wallet-signed hand-off is precisely such an acquisition path: it would collapse ADR-005's basis, force region-gating design to land first, and risk locking a US judge out of the demo with an acquisition suggestion on screen. User-wallet-signed hand-off therefore stays a **production v1** promotion (C5), sequenced after region-gating design work — not deferred indefinitely, and not smuggled into the slice via the catalogue.

**Consequences.**
- The judge sees NVDA as the default and one more verified asset (TSLA) proving the pipeline generalizes — differentiation evidence clones lack, at bounded cost: one extra set of gates, ~12–20 additional CoinGecko calls per cold flow (under 0.01% of the Analyst allowance; shared catalogue calls deduplicate across assets).
- The 3-minute story is unchanged: every scene, gate, and fixture stays NVDA; TSLA appears as the switcher's second card and one identical-pipeline demonstration, never as the demo's spine.
- ADR-001's "two-asset scope: rejected" alternative is hereby revised: rejected then (verification depth first), accepted now (pipeline proven, marginal cost bounded). ADR-001's NVDA-only judge-path lock is untouched.
- The `BlockedReceipt.reason` enum needs no new values; `UNSUPPORTED_ASSET` already covers every failure shape.
- Signing remains out of the slice with a strengthened rationale: unsigned preview + no acquisition path is what keeps the no-region-gate posture (ADR-005) honest for US/UK/CA/AU-restricted xStocks.

**Alternatives.** Full six-variant catalogue in the slice: rejected — the original ADR-001 reasoning holds; every issuer family multiplies gates and failure surface. TSLA without its own gate: rejected — an unverified catalogue entry is exactly the spoofed-identity risk the product exists to prevent. Catalogue + signing hand-off together: rejected — the acquisition path collapses ADR-005's region basis before region-gating design exists (this ADR's core finding). Two separate catalogue entries per asset with per-asset code paths: rejected — the pipeline is already asset-generic; branching it would be a second convention and a correctness hazard.

---

## ADR-012 — UI stack and design-language adoption

**Status:** Accepted for the slice

**Context.** The docs baseline specified the UI layer only loosely ("React 19 + Tailwind v4, minimal shadcn/ui; no chart library beyond an optional sparkline"). A consumer product competing in a 58-submission field on trust cannot hit the world-class bar on an unpinned stack and an undesigned visual language: unpinned choices invite per-component improvisation, which is exactly how AI-slop UI happens — inconsistent tokens, three button styles, `transition: all`, animated layout properties, color-only status. The design targets were studied on 2026-12-04 from three production references: dub (link management; canonical shadcn-era consumer polish), cal.com (the Booker multi-step surface), and Tremor Raw + shadcn/ui charts (data-dense dashboard vocabulary). Their relevant properties and licenses are recorded in `.long-tail-review/design-reference-{dub,cal,data}.md`.

**Decision.** Adopt one design system across the whole app:

1. **Stack, pinned:** shadcn/ui (new-york-v4 registry, copy-in components we own) over Radix UI primitives, on Tailwind CSS v4 with CSS-first `@theme inline` tokens (OKLCH, class dark mode via `@custom-variant dark`). Supporting cast: Recharts through the shadcn `chart.tsx` wrapper plus hand-rolled Tailwind micro-viz (CategoryBar, SparkChart), `motion` for layout animation, `vaul` for the mobile drawer half of the modal→drawer pair, `sonner` (bottom-center, `toast.promise`) as the feedback spine, `cmdk` for the ⌘K palette, `lucide-react` icons. cn()/CVA conventions throughout; semantic tokens only.
2. **Design language:** dub's 3-tier semantic scale (bg/border/content × muted/subtle/default/emphasis/inverted), 5 status hues in subtle/emphasis pairs, black/white inversion brand, ease-out-expo motion vocabulary (`fade-in-blur`, 2px slide offsets), 6px radii (16px cards), soft-ring hover, `tabular-nums` numeric discipline.
3. **Flow architecture:** cal.com's Booker model — one persisted shell state machine (`loading → selecting_asset → analyzing → receipt → preview`) over ONE CSS-grid composition whose grid areas morph per state (Section-style placement + per-state `gridTemplateAreas` config), framer layout animation with a reduced-motion bypass; the "slot lost" honesty pattern becomes the "signal stale — re-run analysis" state that disables the forward CTA instead of failing silently.
4. **Receipt:** Tremor/shadcn data vocabulary — hero card with large `font-mono tabular-nums` headline + delta badge, CategoryBar all-in split, optional tokenized-market SparkChart (the CoinGecko `/rwas/markets` sparkline, context-labelled; no timeframe switcher — historical charts of the underlying remain a PRD non-goal), right-aligned provenance mini-table with per-line source chips; the **signature moment** is the receipt assembling itself, ending in the pinned "Nothing has been signed or sent." state (SPEC-UIUX §15).
5. **License discipline (binding):** shadcn/ui (MIT), Radix (MIT), Tremor Raw (Apache-2.0, headers retained) may be copied in. **dub is AGPL-3.0-or-later: no source file of any kind is copied** — token values, naming schemes, APIs, motion vocabulary, and UX patterns are adopted as facts and re-expressed in our own `@theme` block and components; a line-for-line `themes.css` port is still copied code and is forbidden. No Cal Sans (brand-licensed); Inter + one open display face instead.

**Consequences.**
- The UI bar becomes checkable, not aspirational: SPEC-FE §1.1–1.5 pins tokens, component inventory, motion conventions, the grid-morph contract, and an anti-slop a11y floor verified in CI; SPEC-UIUX §12–16 defines the design language, the eight-state control matrix, designed states (including the NVDAon unavailable branch as a designed moment), and the signature moment.
- All difficult-state copy, the copy deck, the 20-value reason enum, the judge path, the no-signing invariant, and the `[NVDA, TSLA]` catalogue are untouched; this ADR is presentation-layer only.
- Cost: adopting a design system up front is slower than loose Tailwind on day one and pays back by eliminating per-screen styling decisions across the state machine's designed states.

**Alternatives.** Loose Tailwind + hand-rolled components ("full control"): rejected — it is the slop-generating default, and the primitives (dialog/tooltip/accordion a11y, drawer morphing) would be rebuilt badly. Component library dependency (MUI, Mantine): rejected — styling against an outside theme fights the token system and drags runtime dependencies into a copy-in culture. Copying dub/cal source directly: rejected — AGPL obligations and brand licensing; only cal's current MIT tree could be copied, and even there re-expression keeps one convention (ours), not two. Headless-only (Radix + nothing): rejected — shadcn's copy-in recipes already encode the Radix + CVA conventions we want; duplicating them buys nothing.

---

## ADR-013 — Production domain and brand-asset set

**Status:** Accepted

**Context.** The submission checklist's "live app or demo" row was unpinned ("to be produced; deploy target Vercel"), and no brand assets were specified anywhere. A 58-submission field judged on trust needs a canonical production URL in every submission-facing artifact, and a coherent logo/favicon/og-image set produced deliberately rather than assembled from defaults at recording time.

**Decision.**

1. **Production domain pinned:** `https://stocksense.rectorspace.com` — Vercel Pro custom domain on LABS-1, DNS via Cloudflare on rectorspace.com at deployment time. The URL is canonical in README (checklist row 1), PRD §9.1 (submission readiness), and SPEC-UIUX §17.
2. **Brand-asset set specified (SPEC-UIUX §17, normative):** primary SVG logo (mark / wordmark / lockup), monogram favicon, full favicon set (SVG, ico 16/32, apple-touch 180, maskable PWA 192/512), og-image 1200×630 (decision-receipt motif), README badge variant. Direction aligned to the consumer-finance register: rounded friendly "StockSense" wordmark + receipt/decision mark (receipt stub with a check, or upward exit-tick glyph); tokens only; emerald/teal accent in the mark, never large surfaces; 16px legibility floor; light + dark variants.
3. **Sequencing:** brand assets are a demo-blocking deliverable, built at implementation phase before demo recording.

**Consequences.**
- Submission artifacts cross-reference one canonical URL; no per-artifact drift.
- No assets are generated by this ADR — it is a docs-only spec; generation happens during implementation with the token system in place.
- The judge path, no-signing invariant, BE contracts, and the design language of ADR-012 are untouched.

**Alternatives.** Deploying on the raw `*.vercel.app` URL: rejected — no brand surface, no custom-domain credibility for a consumer register. Localhost screenshots in the demo: rejected — the checklist requires a live, publicly reachable link. Stock icon/og-image defaults: rejected — default-brand artifacts read as slop in a trust-graded field and contradict the receipt-first product identity.
