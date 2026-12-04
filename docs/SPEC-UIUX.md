# StockSense — UI/UX Specification (SPEC-UIUX)

**Status:** documentation baseline (no implementation authorized by this document alone)
**Version:** 1.0 · **Date:** 2026-12-04
**Design of record:** `~/.local/handoffs/long-tail-hackathon/artifacts/long-tail-spec-stocksense.md`
**Companion documents:** [PRD](PRD.md) · [SPEC-BE](SPEC-BE.md) · [SPEC-FE](SPEC-FE.md) · [DESIGN-ADR](DESIGN-ADR.md)

---

## 1. Design principles

1. **Novice-first.** The track lens is "could someone new to crypto use it without help?" Every screen answers in plain language before showing precision; jargon appears only after the plain statement, never instead of it.
2. **Honesty over persuasion.** The UI's job is an informed decision, including the decision to do nothing. "Do nothing" is a first-class, equal-styling action.
3. **Provenance on tap, density in check.** Every number carries its source one tap away; the summary stays readable at a glance.
4. **No scores, no verdicts, no advice.** No "safe," "best," "cheap," "guaranteed," no 0–100 score, no "buy" button, no recommendation.
5. **Failures are content.** Exact block reasons rendered as what failed / why it matters / one safe next action — a failure state is a product surface, not an apology.

---

## 2. Information architecture

A single linear flow with no dashboard:

```text
Entry (asset switcher: NVDA + TSLA; NVDA preselected)
  -> Compare (selected asset's xStocks card | second-issuer identity card, quote-unavailable)
  -> Amount & session ($100 default; all-in premium; non-additive diagnostics)
  -> Risks & exit reality (five groups)
  -> Decision receipt (source-linked, deterministic)
  -> Funded-taker preflight
  -> Unsigned preview ("Nothing has been signed or sent.")
```

The switcher is two catalogue cards (default NVDA + TSLA), never a ticker grid or searchable directory — catalogue breadth is configuration (SPEC-BE §2.3), not a browse surface. NVDA is preselected on every fresh session: the binding judge path starts with NVDA untouched, and a judge who does nothing still gets the mandatory path. Selecting an asset carries it through every screen; switching resets the flow without rendering the previous asset's numbers.

Persistent elements: provider attribution badges adjacent to their data; issuer-terms link on every screen carrying issuer-derived content; the non-advisory notice in every footer. No menu, no settings, no history. The back path is always visible; the user can abandon at any point without a modal begging them to stay.

---

## 3. Novice-first user flows

### 3.1 Happy path (judge path)

1. **Entry.** "What would you like to understand?" — the asset switcher: NVDA (preselected) and TSLA as two catalogue cards. One sentence explains issuers create different tokens for the same stock. The judge path begins with NVDA; selecting TSLA runs the identical flow with TSLA's own identity, gates, and issuers.
2. **Compare.** Two cards for the selected asset. xStocks variant: issuer, legal/product name, settlement token, full mint (copy control), raw symbol + displayed share-equivalent units, reference session and source timestamps, tokenized-market price/liquidity context, last-trade time, quote availability, dividend/multiplier treatment, redemption route, transfer/delegate restrictions, issuer-document link, neutral "Compare quote" action (never "best issuer" ranking). Second issuer (Ondo variant when verified, e.g. NVDAon or TSLAon): verified identity/terms and the quote-unavailable explanation; when no verified second issuer exists for the ticker, the screen renders the **single-issuer state** — the verified issuer's full card plus a plain-language statement that no other verified issuer exists for this ticker (SPEC-BE §2.3).
3. **Amount.** $100 prefilled; custom USD allowed. Show session state, reference bid/ask or `lastClose` (source field + IEX-only label), then the all-in premium with the summary line first (§6).
4. **Risks.** Five groups (§5.2), each one line novice-first with a "learn more" disclosure.
5. **Receipt.** Summary line, then evidence, then actions: **Review issuer terms / Preview unsigned transaction / Do nothing**.
6. **Preflight.** Funded-taker balances (actual vs required, ≤30s freshness), explicit "public address only — no private key requested."
7. **Preview.** Decoded transaction, route pools, fees, slippage, blockhash expiry, simulation success; the fixed statement "Nothing has been signed or sent."

### 3.2 NVDAon branch (mandatory honest branch, asset-generic)

Reached from Compare for any selected asset with a verified Ondo variant. The card shows verified identity and issuer terms, then: *"Ondo's price is quote-driven. Pool prices are not a reliable buy price. Get a quote in the issuer app; StockSense cannot compare this route yet."* No premium, no impact figure, no preview affordance, no pool last-trade presented as a price. The issuer-app link is the only forward action. When a selected asset has no verified second issuer, the screen renders the **single-issuer state** instead (SPEC-BE §2.3) — the same honesty rule, parameterized by asset.

### 3.3 Failure branches

Every block reason (SPEC-BE §4.1) renders through `<BlockedReceiptView>`: what failed, why it matters, one safe next action. Details (failing `ammKey`, newest trade timestamp, actual/required balances, both multiplier values) are shown when present. Warnings never modal-block comparison (§8).

---

## 4. Screen inventory

| Screen | Primary content | Forward actions |
|---|---|---|
| Entry | Asset switcher (NVDA preselected + TSLA cards); issuer explanation sentence | Understand {selected asset} |
| Compare | Selected asset's xStocks card; second-issuer identity card; CoinGecko/GeckoTerminal badges; issuer-terms links | Compare quote (xStocks variant); Review issuer terms (both) |
| Amount & session | Summary line (§6); session pill; reference source label; diagnostics (non-additive) | See risks |
| Risks | Five groups; verified onchain findings where relevant | Continue to receipt |
| Receipt | Summary line; evidence links per number; router-set hash; preflight; CoinGecko conclusion; `asOf`/`expiresAt`; warnings; content hash; non-advisory notice | Review issuer terms / Preview unsigned transaction / Do nothing |
| Preflight | Actual vs required USDC/SOL; ATA status; slot/timestamp; "no private key requested" | Continue to preview |
| Preview | Decoded instructions; route hops with pools; fees; blockhash expiry; simulation result + logs; "Nothing has been signed or sent." | Start over / Review issuer terms |
| Terms | Issuer eligibility/restriction docs (link-out or observed copy with `termsObservedAt`) | Back to flow |

---

## 5. Copy deck

### 5.1 Voice and plain-language rules

- Short sentences. Active voice. Second person.
- Name the provider and the limitation, not a vague "data issue."
- Every number states its basis (per token / per share / USD) and its time (`asOf`).
- Banned words anywhere in the UI: "buy," "buy now," "safe," "safe buy," "best," "recommended," "guaranteed," "score," "approved," "eligible" (as a claim about the user), "cheap."
- Jargon policy: first mention carries a plain gloss ("raw amount (what the blockchain settles, before display scaling)").
- Never call `lastClose` a "current price" or "official close." Always "previous close (IEX only)" with its actual source field.
- **Per-asset plain language.** Every copy-deck string is parameterized by the selected asset: names, issuers, tokens, and mints come from the verified identity data, and the strings stay plain-language for every catalogue asset — the same sentence patterns ("You would own a token, not a {issuer-name} share of {ticker}") re-render per asset; no per-asset ad-hoc wording, no jargon that only fits NVDA. Failure copy is likewise asset-generic: block reasons read identically for any catalogue asset, with asset-specific detail (mints, pools, trades) carried in the `detail` fields, not improvised prose.

### 5.2 Five risk groups (novice-first wording)

1. **Not a share.** "You would own a token, not an NVIDIA share. It does not give you voting rights or direct ownership of the company."
2. **Issuer and custody.** "The token's value depends on the issuer (xStocks) and its custody arrangements. If the issuer has problems, the token can be affected."
3. **Exit reality.** "Selling onchain needs liquidity. Primary redemption may require issuer onboarding, KYC/AML approval, whitelisted wallets, minimums, and issuer availability."
4. **Corporate actions.** "Dividends, splits, and administrative changes can change your token's units and prices, and trading can pause around them."
5. **Market, session, and region.** "The share market may be closed while the token trades. Off-hours spreads and limits change. Regional rules may prohibit you from acquiring or redeeming this token — StockSense cannot approve your access."

### 5.3 Required non-advisory notice (verbatim, every footer)

> StockSense provides an informational comparison and non-broadcast simulation, not investment, legal, or tax advice. A tokenized stock is not a share. Premiums, discounts, and impact estimates are not profit forecasts. You are responsible for reviewing issuer terms and local eligibility.

### 5.4 Failure copy contract

Every `reason` maps to a deck entry with exactly three parts — what failed / why it matters / one safe next action. Canonical examples:

| Reason | What failed | Why it matters | Safe next action |
|---|---|---|---|
| `CG_STALE_TRADE` | "No verified NVDAx trade in the last 24 hours on the route's pool." | "Without recent trading evidence, the quoted price cannot be trusted." | "Refresh later, or compare at a smaller amount." |
| `CG_ROUTE_POOL_MISMATCH` | "A route pool could not be verified against CoinGecko." | "The route may include an unverified or spoofed pool." | "Start over with a fresh quote." |
| `ONCHAIN_PAUSED` | "Transfers of NVDAx are paused onchain right now." | "Even a valid quote cannot execute while the pause is active." | "Check back after the issuer lifts the pause." |
| `FUNDED_TAKER_INSUFFICIENT` | "The demo taker does not have enough USDC or SOL." | "The preview must reflect real balances, not an assumed wallet." | "Review the required amounts below." |
| `SESSION_UNKNOWN` | "The market calendar is unavailable." | "Without the calendar, the market state cannot be known." | "Try again when the calendar is back." |

Unmapped reasons render the fallback entry: "This check could not be completed. / Without it, StockSense cannot give you a verified answer. / Refresh, or review the issuer terms." The UI may not improvise copy.

### 5.5 Fixed labels and statements

- Button labels (exact): **"Review issuer terms"** · **"Preview unsigned transaction"** · **"Do nothing"**. (Production Phase 1 adds "Sign in your wallet" — never in the hackathon slice.)
- Fixed closing statement on the preview screen: **"Nothing has been signed or sent."**
- NVDAon branch copy (exact, §3.2).
- Funded-taker copy (exact): "This preview uses a public demo address. StockSense never asks for private keys and nothing is signed or sent."
- Non-advisory notice (exact, §5.3).

---

## 6. Numeric presentation and the cognitive-load budget

**Summary line first.** The receipt and the amount screen lead with one sentence a novice can act on:

> For **$100 of NVDA reference exposure**, the quoted route requires **$101.20 USDC input**. Externally paid network cost is **$0.40**, so **total cash outlay is $101.60** and **all-in buy premium is +1.60%**. Reference: IEX ask, regular session, 14:31:02 UTC; token quote: 14:31:03 UTC.

Then progressive disclosure — evidence, formulas, and diagnostics on tap, never stacked on the first screen:

1. Summary line (outlay, reference value, premium, session).
2. Timestamps and sources (`asOf`, reference source field + IEX label, token quote time).
3. Router set + hash ("self-contained routers only; JupiterZ excluded").
4. Diagnostics: size impact and platform fee, explicitly labelled **"diagnostic — already included in the total above; not added again."**
5. Raw vs displayed units ("the transaction settles 0.952 raw tokens; you'll see 0.952 share-equivalent tokens at the current multiplier").
6. Full evidence table (per-number `sourceRef` links).

**App-computed vs provider-returned (hard requirement).** Every rendered number is visually tagged: provider-returned numbers carry a `DataSourceBadge`; app-computed numbers (all-in premium, total outlay, unit conversions) carry an "app-calculated" tag with the formula version in the tooltip. This mirrors the Builder Kit disclaimer discipline and prevents a judge or user from mistaking an app formula for a provider field.

**Units and timestamps.** Raw vs displayed token amounts always shown together when both matter; prices state per-what; timestamps shown in `America/New_York` with UTC on hover/in receipt fields.

**Warnings never modal-block comparison.** Session, IEX-only, issuer-halt, and stale warnings render inline above the affected numbers; only preview-blocking states stop the flow, and they do it with a full block screen (reason copy), never a dismissible popup pretending everything is fine.

**Receipt layout.** Evidence link on every number; `asOf` and `expiresAt` visible without scrolling; warnings inline; content hash + router-set hash in a collapsed "integrity" section; the three action buttons equal-weight, "Do nothing" included.

---

## 7. Attribution and `<DataSourceBadge>` contract

**UI contract (enforced by test):**

```html
<DataSourceBadge provider="coingecko|geckoterminal|alpaca|xstocks|jupiter|ondo" />
```

- Required **adjacent to any rendered provider-derived number** (price, quote, reference, pool stat, multiplier).
- Text per the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide): "Data provided by CoinGecko" (RWA/price displays), "On-chain data provided by GeckoTerminal" or "Powered by CoinGecko API" (onchain displays), official linked logo near the data.
- Alpaca ("Reference data: Alpaca, IEX only"), xStocks ("Issuer data: xStocks"), Jupiter ("Routing: Jupiter"), Ondo (issuer-doc link only) receive their own accurate labels. Never imply CoinGecko endorsement of StockSense conclusions; never attribute an app-computed number to a provider.

A component test scans receipt/compare/amount components and fails when a provider-derived number renders without its badge.

---

## 8. Warnings policy

| Warning | Placement | Behavior |
|---|---|---|
| Session (PRE_MARKET/AFTER_HOURS/CLOSED) | Inline banner above premium | Informative; preview allowed with visible session warning |
| IEX-only reference | Inline next to every reference number | Permanent while on Basic feed |
| Stale reference | Inline, replaces premium | Offers `lastClose`; preview requires acknowledgment or blocks |
| Issuer primary-market halt | Inline, risks + receipt | Explains halt ≠ onchain pause; simulation allowed outside regular hours when onchain unpaused |
| Enforced-hook/delegate findings | Risks disclosure, only when verified onchain | Factual; never scores the token |
| Pending corporate action | Inline, receipt | Shows routine reason, values, activation time; blocks only inside the pause/conflict |

---

## 9. Accessibility acceptance (WCAG 2.1 AA)

- Contrast ≥ 4.5:1 text / 3:1 large text and UI components.
- Status never by color alone: text + icon on every state; premium sign shown as +/−.
- Full keyboard operability; visible focus; logical tab order; "Do nothing" reachable with equal prominence.
- Screen-reader semantics: headings per screen; `aria-live="polite"` on receipt/preview updates and expiry notices; numeric values announced with units; descriptive link names.
- 360px width: all actions reachable, no horizontal scrolling; summary stacks; decoded instructions in expanders.
- Error copy always what/why/next-action; "Error," "something went wrong," and an unexplained zero are test failures.
- Reduced motion respected; no essential animation.

---

## 10. Novice usability protocol (unchanged from design SPEC §14)

Run a recorded test with five people who have not bought a tokenized stock. Do not teach the interface before the test or assume arbitrary unfunded wallets work.

| Task | Pass condition |
|---|---|
| Choose NVDA and identify both issuer variants | Correct underlying, issuer names, distinct token identities within 60 seconds |
| Explain why Ondo has no pool premium | ≥4/5 say the real price requires an issuer quote; none chooses a pool last-trade as executable |
| Compare a $100 amount | Identifies total cash outlay, reference value, all-in premium; understands impact/fee are diagnostic and not added again |
| Interpret raw/scaled units | ≥4/5 explain raw count need not equal share count; no one says one token = one share |
| Interpret session and last close | ≥4/5 distinguish all four states; `lastClose` understood as IEX-only, not official consolidated close |
| Interpret issuer halt vs onchain pause | ≥4/5 explain a primary-market halt does not pause onchain transfers; a true onchain pause blocks |
| State one exit restriction | Names ≥1 valid issuer, redemption, liquidity, corporate-action, or regional restriction |
| Explain region and funded taker | Everyone: no eligibility claimed, no private key requested, funded demo taker required for the preview, nothing signed or broadcast |
| Reach and explain the receipt/preview | ≥4/5 complete unassisted; everyone understands nothing was signed or sent |

Additional acceptance: ≥80% unassisted completion; median stock-to-receipt ≤3 minutes; 100% identify actual issuer + mint + not-a-share; 360px/color/keyboard/screen-reader checks pass; every error passes the what/why/next-action test.

---

## 11. Demo storyboard (≤180 seconds)

| Time | Scene | Evidence the judge sees |
|---|---|---|
| 0:00–0:15 | First-time buyer chooses NVDA (switcher shows TSLA alongside; NVDA preselected) | Underlying stock, not a ticker grid; "token is not a share" and issuer eligibility notices |
| 0:15–0:30 | Compare NVDAx and NVDAon | Different issuers, mints, pricing models, redemption terms |
| 0:30–0:45 | NVDAon quote-unavailable branch | No misleading pool premium; issuer-app guidance; explicit limitation |
| 0:45–1:05 | Enter $100 for NVDAx | Session state; `lastClose` field/IEX label; all-in outlay/reference/premium; non-additive diagnostics |
| 1:05–1:25 | Day-1 smoke-test and funded-taker evidence | Approved funded address, sufficient USDC/SOL, no private key, selected self-contained router, Dflow/OKX behavior, NVDAx transferHook simulation |
| 1:25–1:45 | CoinGecko every-hop gate | Canonical RWA/issuer/mint mapping; each `ammKey` resolved through `pools/{address}`; required fields; NVDAx-side non-anomalous trade within 24h |
| 1:45–2:00 | Onchain pause distinction | Issuer primary-market halt vs `pausableConfig.paused=false`; only onchain pause or hook failure blocks |
| 2:00–2:25 | Decision receipt and unsigned preview | Reconciled $101.20 + $0.40 = $101.60 / +1.60%; decoded Solana transaction; transferHook simulation success; **"Nothing has been signed or sent."** on screen |
| 2:25–2:40 | Failure-path evidence | Unfunded taker, stale/anomaly-only trade, missing pool, missing field, or corporate-action conflict blocks with exact reason and safe next action |
| 2:40–3:00 | Evidence close | Region decision, CoinGecko/GeckoTerminal and issuer/source links, test summary, README, limitations |

**Recording rules:** the demo must not splice a failed live comparison into an apparent success. If live inputs fail, show the real failure state; use a labelled recorded fixture for arithmetic explanation only. The differentiation triad (receipt + preview + failure states) is on screen within the first 15 seconds — in a 58-submission field, clones of the page's idea #5 will look like directories and premium tables; this demo must not.

---

## 12. Design language (adopted system, production bar)

The UI is built on one adopted design system — **shadcn/ui (new-york-v4 registry) + Tailwind CSS v4 (CSS-first `@theme inline`) + Radix UI primitives** — raised to a world-class consumer bar, not a default-theme pass. This section is the design-language contract; [SPEC-FE §1.1–1.5](SPEC-FE.md) is its implementation contract. Full provenance and license discipline: [DESIGN-ADR ADR-012](DESIGN-ADR.md).

**Cross-track register differentiation.** StockSense's register is the **light-default consumer-finance assistant**: emerald/teal brand hue (growth/exit affordances — never the slate's dark-terminal or editorial-ink looks), friendly radii (base 6px on controls, 16px cards), an Inter-style UI face with a rounded display accent for the entry headline and receipt hero, and generous whitespace tuned for novice-first reading. Brand chrome stays black/white inverted per §12.1 (the primary button is inverted chrome); emerald/teal is the accent hue carried by status badges, data marks, and growth/exit affordances — never large surfaces. The slate's other tracks deliberately read differently: ClaimFlow is a light-default editorial research journal (serif display, crisp low radii); TraceWhy is a dark-default evidence document (black/white inversion + mono accents); LPVerdict is a dark-default pure-black trading terminal (minimal radii). The token SCHEMA is shared across the slate; the token VALUES (brand hue, radius scale, type pairing, default theme) are per-repo and deliberately divergent — no two repos ship identical theme files.

**References (read 2026-12-04):** dub's 3-tier semantic scale, motion vocabulary (`fade-in-blur`, spring ease-out-expo), modal→drawer duality, card-selector rows, status scale, skeleton placeholders, and kbd-chip shortcuts (`design-reference-dub`); cal.com's Booker multi-step state machine over one CSS-grid composition that morphs, WizardForm step scaffolding, EmptyScreen, and the "slot lost" honesty pattern (`design-reference-cal`); Tremor Raw + shadcn charts' receipt-hero anatomy, CategoryBar, SparkChart, delta badges, tabular-nums, and provenance table discipline (`design-reference-data`).

### 12.1 Semantic tokens

Every color is a declared OKLCH CSS variable exposed through `@theme inline`, class dark mode via `@custom-variant dark`. The scale is three-tier per axis (background / border / content × muted / subtle / default / emphasis / inverted), plus status hues (success, warning, attention, destructive) in subtle-background + emphasis-content pairs, plus `--chart-1..5` for data series. Consequences, binding:

- No component contains a `dark:` override for a semantic color — the `.dark` class swaps the token set and components follow.
- Raw color utilities are banned outside the token file and chart series recipes (Tremor-style `-500`-tone recipes copied in with Apache-2.0 headers retained).
- Brand is black/white inversion (dub's model): the primary button is inverted chrome; status color lives only in badges, banners, and data, never in large surfaces. No purple-blue gradients anywhere.

### 12.2 Typography, radii, shadows

- **Inter** for all UI text via `next/font`; one open-licensed display face for the entry headline and receipt hero only (never Cal Sans — its licensing is cal.com brand-specific). Body `text-sm`; hierarchy from the content-emphasis token scale, not font-size inflation. `text-xs` for dense labels and `<kbd>` chips.
- **`tabular-nums` on every numeric value**, `font-mono` on the receipt headline, raw token amounts, and decoded instruction amounts. Values right-aligned, labels left.
- Radii: 6px base (buttons, inputs, toasts), `rounded-2xl` (16px) cards and dialogs, 6px-top drawers.
- Shadows minimal: `shadow-xs` resting cards, `shadow-xl` modals only. The hover affordance is a **soft ring** (`hover:ring-4 ring-border-subtle`), never a shadow jump; focus is `focus-visible:border-emphasis` + ring.

### 12.3 Motion vocabulary

One easing (`cubic-bezier(0.16, 1, 0.3, 1)`), transform/opacity only, `prefers-reduced-motion` fallback on everything (SPEC-FE §1.3). The state-machine transitions get the named vocabulary: stage changes morph the grid with layout animation; `fade-in-blur` on new-stage content entrances; `scale-in` on dialogs; `slide-*-fade` (2px) on tooltips/popovers; skeletons shimmer in place. Motion never carries state alone (§9).

### 12.4 Composition rules

Capped centered container (`max-w-wrapper`); one primary button style; no card-inside-card (nested detail lives in Accordions or the drawer); modals become **drawers on mobile** (vaul grab-handle) automatically — every detail view (issuer terms, evidence tooltip expansion, decoded instruction) is authored once as a dialog/drawer pair. Power-user affordances: ⌘K command palette (jump between stages/assets) and kbd chips inside the primary CTA (`hidden md:inline-block`). There is deliberately no timeframe switcher: the only sparkline in the product is the optional CoinGecko `/rwas/markets` tokenized-market sparkline (SPEC-FE §1.2), context-labelled and rendered as-is — historical charts of the underlying are an MVP non-goal ([PRD §8](PRD.md)).

## 13. Eight-state control matrix

The shell state machine (SPEC-FE §1.4) plus its three designed overlay states. Every stage renders the same controls with stage-appropriate prominence; "Do nothing" remains reachable from `receipt` and `preview`.

| State | Composition (grid areas) | Primary control | Secondary controls | Numbers | Motion |
|---|---|---|---|---|---|
| `loading` | Header + skeleton stage | none (CTA area shows shimmer pill) | attribution badges visible | skeletons reserve exact boxes | shimmer; reduced-motion: pulse opacity |
| `selecting_asset` | Switcher + explanation | "Understand {asset}" on preselected NVDA card | TSLA card, terms link, ⌘K | none displayed | card-selector ring hover; `fade-in-blur` entrance |
| `analyzing` | Reference/session panel + form panel | "See risks" → "Continue to receipt" | amount input, session pill, diagnostics accordions | reference quote with source chip; premium with delta badge | panel content swap; CategoryBar segments settle |
| `receipt` | Hero card + evidence table | "Preview unsigned transaction" | "Review issuer terms", **"Do nothing"** (equal weight), ⌘K | full receipt: headline counts up, per-line source chips, CategoryBar all-in split, optional context SparkChart (tokenized-market, CoinGecko) | **signature moment (§15)** |
| `preview` | Transaction panel + integrity panel | "Start over" | "Review issuer terms"; fixed closing statement pinned | decoded amounts `font-mono tabular-nums` | three-phase preflight progress; statement fades in last |
| `stale` (signal stale) | current stage + inline banner | "Re-run analysis" (replaces the forward CTA — **forward CTA disabled**) | refresh, terms link | previous values greyed with staleness timestamp | banner slides in; numbers dim |
| `unavailable` (NVDAon branch) | compare stage, second card | "Open issuer app" (link-out, the only forward action) | terms link | **no premium, no impact, no price** — identity/terms only | card renders with same entrance as verified card |
| `blocked` | full-stage block screen | the one safe next action (copy deck §5.4) | "Review issuer terms" | detail fields shown verbatim (ammKey, balances, timestamps) | block screen replaces stage; no dismiss |

The `stale` row is the adopted "slot lost" honesty pattern: when `expiresAt` passes or the reference goes stale, the forward CTA disables and an explicit "signal stale — re-run analysis" state appears. Numbers are never silently swapped (SPEC-FE §4.4); `unavailable` and `blocked` are designed moments (§14), not error styling.

## 14. Designed states per surface

Loading, empty, error are first-class moments on every surface (SPEC-FE §7 gives the surface table; this section gives the design).

- **Loading:** `Skeleton` components reserve the exact final boxes (hero card aspect, evidence-table rows, chart frame) — no layout shift, no bare spinner. During the CoinGecko gate phase the composer skeleton shows queue-aware copy ("checking route pools…") with provider attribution already visible.
- **Empty:** the catalogue switcher is deliberately never a directory, so the only empty-adjacent moment is `unsupported-asset`, which renders the EmptyState pattern (icon tile, plain title, "verified alternatives" list) — not an error.
- **The NVDAon quote-unavailable branch is a designed success moment, not a failure:** the identity/terms card renders with the same entrance animation and card anatomy as the verified xStocks card, with the explanation copy as its content and the issuer-app link as its single forward action. No error styling, no disabled grey card.
- **`stale`:** inline banner + disabled forward CTA per §13; the receipt keeps rendering with dimmed values and explicit timestamps — a reading user is never surprised by a silent swap.
- **`blocked`:** full-stage block screens with the three-part copy deck entry (what failed / why it matters / one safe next action) and verbatim detail fields. Transport failures render the generic `transport-error` state, never disguised as a domain block.

## 15. Signature moment: the receipt assembling itself

On entering `receipt`, the hero card plays a 1.5–2s choreography (skipped under reduced motion — the final state renders immediately):

1. The headline number (total cash outlay) **counts up** in `font-mono tabular-nums` from $0 to the final value, with the delta badge (all-in premium, e.g. `+1.60%`) settling after the count.
2. The **CategoryBar** segments (USDC input / network fee) grow to their proportions, each segment's source chip (Jupiter, Solana) popping in with `scale-in`.
3. The optional **SparkChart** of the CoinGecko tokenized-market sparkline — labelled as tokenized-market context, never the underlying's reference trend — draws in; the provenance mini-table rows cascade in top-to-bottom, each row right-aligned `tabular-nums` with its per-line evidence chip.
4. The choreography ends on the pinned closing state — the receipt holds, `asOf`/`expiresAt` visible, and on `/preview` the fixed statement **"Nothing has been signed or sent."** fades in as the last element on the screen.

The moment must survive interruption: any interaction during the choreography completes it instantly to the final state. It is decoration on top of already-correct numbers, never a substitute for them.

## 16. License discipline (design sources)

- **shadcn/ui (MIT)** and **Radix UI (MIT)**: copied-in components are permitted as-is.
- **Tremor Raw (Apache-2.0)**: copied-in files permitted with the `// Tremor … [vN]` attribution headers retained and a LICENSE mention.
- **dub (AGPL-3.0-or-later)** and **cal.com historical AGPL tree**: token *values*, naming schemes, component APIs, motion vocabulary, and UX patterns are adopted as facts and re-expressed in our own `@theme` block and our own components. **No source file is copied from either** — not a single TSX/TS/CSS file, not a line-for-line `themes.css` port.
- No Cal Sans font, no dub/cal branding, logos, or product copy.


## 17. Brand assets (normative)

**Production domain:** `https://stocksense.rectorspace.com` (Vercel Pro custom domain on LABS-1; DNS via Cloudflare on rectorspace.com at deployment time). This URL is the canonical live-app link on the submission.

**Direction.** Brand assets must match the consumer-finance register: a rounded, friendly **"StockSense" wordmark** plus a **decision-receipt mark** — a receipt stub bearing a check, or an upward exit-tick glyph. The mark encodes the product's promise (a decided, verified trade on a receipt), not generic finance iconography (no bull/bear, no candlesticks, no generic coin).

**Deliverables (all built at implementation phase, before demo recording):**

1. **Primary SVG logo** — three variants, one file each: mark alone, wordmark alone, and the combined lockup (mark + wordmark, horizontal). Vector source lives in the repo under `public/brand/`.
2. **Monogram favicon** — an "S" (or the mark reduced to a 16px-legible glyph) as the base for the favicon set.
3. **Favicon set** — `favicon.svg`, `favicon.ico` (16/32 px), `apple-touch-icon.png` (180 px), maskable PWA icons at 192 px and 512 px (`purpose: maskable`), wired via the standard link manifest.
4. **OG image** — 1200×630 PNG carrying the decision-receipt motif: lockup plus a stylized receipt fragment (headline number, delta badge, "Nothing has been signed or sent." closing line) on the app's light background.
5. **README badge variant** — a compact lockup suitable for the README header, legible at typical rendered badge size.

**Usage rules:**

- **Tokens only.** Every color in every asset resolves to a `@theme` token value; no ad-hoc hex outside the token system.
- **Accent discipline.** The emerald/teal accent lives in the mark and small glyphs, never as large filled surfaces — accent hue in the mark, not in big blocks.
- **Legibility floor.** The monogram/favicon must remain identifiable at 16 px; the lockup at 24 px height.
- **Light and dark variants.** The wordmark and lockup ship in both light (dark-on-light) and dark (light-on-dark) treatments; the mark keeps the accent across both.
- **No licensing risk.** No copied third-party logos, fonts, or branding (per §16); wordmark set in the project's own open type stack.

The brand-asset set is a **demo-blocking deliverable**: demo video, OG image, and favicon/metadata must exist together before recording, since they appear on screen and in link unfurls.
