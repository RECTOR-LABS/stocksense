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
