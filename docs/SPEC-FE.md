# StockSense — Frontend Specification (SPEC-FE)

**Status:** documentation baseline (no implementation authorized by this document alone)
**Version:** 1.0 · **Date:** 2026-12-04
**Design of record:** `~/.local/handoffs/long-tail-hackathon/artifacts/long-tail-spec-stocksense.md`
**Companion documents:** [PRD](PRD.md) · [SPEC-BE](SPEC-BE.md) · [SPEC-UIUX](SPEC-UIUX.md) · [DESIGN-ADR](DESIGN-ADR.md)

The BE↔FE contract in §4 is **normative**. The UI state machine in §5 is **normative, not illustrative**: every difficult-state row from the design SPEC maps to a named FE state and a block-reason enum value, and the UI may not improvise copy for unmapped reasons.

---

## 1. Frontend architecture

| Concern | Decision |
|---|---|
| Framework | Next.js 15 (App Router, TypeScript) |
| Rendering | Server Components fetch via server-only route handlers; the browser never sees provider secrets |
| UI layer | **shadcn/ui** (new-york-v4 registry, copy-in components, MIT) over **Radix UI** primitives + **Tailwind CSS v4** (CSS-first `@theme inline`, semantic OKLCH tokens, class dark mode via `@custom-variant dark`) + **Recharts** via the shadcn `chart.tsx` wrapper and hand-rolled Tailwind micro-viz (CategoryBar, SparkChart). `motion` (framer) for layout/grid-morph animation; `vaul` for mobile drawers; `sonner` toasts; `cmdk` command palette; `lucide-react` icons (never emoji as icons). `next/font` for Inter (UI) + a self-hosted display face |
| Client provider SDKs | None. Zero provider calls originate in the browser |
| Validation/contracts | Zod schemas shared FE/BE (`Receipt`, `BlockedReceipt`, `Session`, `NumericField`) — one source of truth drives the API contract, runtime validation, and tests |
| State | One persisted shell store (§3, §1.4); no other global state |
| Deployment target | Vercel (single-instance serverless is an accepted hackathon assumption; production migrates the queue/store, not the UI boundary) |

**Secrets rule:** no `NEXT_PUBLIC_*` variable ever carries a provider key. All provider traffic flows through route handlers (`/api/*`), which are the only consumers of `.env` credentials.

### 1.1 Design tokens (normative)

One token file (`app/globals.css`) owns every color, radius, shadow, and animation. Tokens are OKLCH CSS custom properties declared under `:root` and `.dark`, exposed through Tailwind v4 `@theme inline { --color-*: var(--*); }`, with class dark mode via `@custom-variant dark (&:is(.dark *))`. **Every color/font in every component goes through a declared token — raw color utilities (`bg-neutral-500`, `text-blue-600`) are banned outside the token file and chart series recipes.**

| Token group | Values |
|---|---|
| Neutral surfaces | `--background`, `--card`, `--popover`, `--muted`, `--accent`, `--secondary`, `--primary` (+ `*-foreground` pairs) |
| Structure | `--border`, `--input`, `--ring` |
| Status | `--success`, `--warning`, `--attention`, `--destructive` (+ subtle/emphasis background pairs) |
| Data series | `--chart-1` … `--chart-5` (shadcn defaults, re-picked for light/dark AA) |
| Radii | `--radius` base 6px; buttons/inputs `rounded-[6px]`, cards `rounded-2xl` (16px), toasts forced to 6px, drawers 6px-top |
| Motion | `--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)`; named keyframes `scale-in`, `fade-in`, `fade-in-blur`, `slide-*-fade` (2px offsets), `spinner`, `shimmer` |

Values are re-expressed in our own `@theme` block (see [DESIGN-ADR](DESIGN-ADR.md) ADR-012 for provenance and license discipline).

**Token vocabulary — one system.** The 3-tier semantic axis of [SPEC-UIUX §12.1](SPEC-UIUX.md) (bg / border / content × muted / subtle / default / emphasis / inverted, plus status pairs) is declared in the same token file, and the shadcn base tokens above are defined as mappings onto it — e.g. `--background: var(--bg-default)`, `--card: var(--bg-muted)`, `--border: var(--border-default)`, `--input: var(--border-default)`, `--ring: var(--border-emphasis)`, `--muted-foreground: var(--content-subtle)`, `--foreground: var(--content-emphasis)`. Both names resolve through `@theme inline`; the axis names are canonical for new components and all spec prose (`ring-border-subtle`, `focus-visible:border-emphasis`).

### 1.2 Component inventory (copy-in under `src/components/ui/`)

| Screen | Components |
|---|---|
| `/` (selecting_asset) | `CardSelector` (two catalogue cards, NVDA preselected), `Button` (cva: primary/secondary/outline), `Kbd` shortcut chips, `EmptyState` pattern (unused by default — catalogue is never empty) |
| `/compare` | `Card` pair, `Badge` (status deltas, quote availability), `CopyButton` on the mint, `DataSourceBadge` (§6.2), `Accordion` for terms detail, `Tooltip` for timestamps, modal→drawer detail view (`Dialog` desktop / `vaul` drawer mobile with grab handle) |
| `/amount` | `Field`/`FieldGroup` form (USD input, `$` prefix, `aria-describedby`), `SessionPill` (§6.3), `CategoryBar` (cost buckets), `Skeleton` quote placeholders, `Badge` session banner |
| `/risks` | `Accordion` (five risk groups with "learn more" disclosures), `Badge` for verified onchain findings |
| `/receipt` | Receipt hero `Card` (`text-3xl font-mono tabular-nums` headline + delta `Badge` + optional `SparkChart` of the CoinGecko `/rwas/markets` sparkline, labelled tokenized-market context — never presented as the underlying's reference trend; no timeframe switcher), provenance mini-`Table` (right-aligned `tabular-nums`, per-line source chips), `CategoryBar` all-in split, `Button` trio (equal weight, "Do nothing" included), `sonner` toast on refresh |
| `/preview` | `Table` decoded instructions, `Accordion` route hops, `Progress` three-phase preflight, `Alert` for warnings, fixed closing statement component |
| Global | `Toaster` (sonner, bottom-center, `toast.promise` on every mutation), `CommandMenu` (⌘K via cmdk), `Skeleton` primitives, `Alert`, `Tooltip` |

Chart micro-viz (`CategoryBar`, `SparkChart`) is hand-rolled Tailwind DOM or the shadcn `chart.tsx` + Recharts composition — no other chart library.

### 1.3 Motion conventions (normative)

- Single spring-ish easing everywhere: `cubic-bezier(0.16, 1, 0.3, 1)` (ease-out-expo), durations 150–400ms.
- **Only `transform` and `opacity` animate.** `transition: all` is banned; width/height/top/left never animate (the grid-morph animates `grid-template-*` explicitly, which is the one sanctioned layout animation, always with a reduced-motion bypass).
- Named entrances: `fade-in-blur 0.5s` (blur 4px→0) on screen/hero entrances; `scale-in 0.2s` on dialogs; `slide-*-fade 0.4s` with 2px offsets on popovers/tooltips; skeletons use `shimmer`/`pulse` only.
- Every animation declares a `prefers-reduced-motion: reduce` fallback (opacity-only or none). Motion is never essential: no state is communicated by animation alone.

### 1.4 Shell state machine and grid-morph contract (normative)

The seven routes (§2) render inside ONE persistent CSS-grid composition. The shell state machine — persisted in the store of §3 — is:

```text
loading → selecting_asset → analyzing → receipt → preview
                 ↑______________________|  (restart / asset switch)
```

`analyzing` covers `/compare` + `/amount` + `/risks` (the same composition, panel content swapped); `/terms` never occupies a stage — it renders as the modal/drawer overlay pair (§1.2) from any stage. The FE difficult-state families (`stale-reference`, `session-*`, NVDAon unavailable, blocked, transport-error) render as overlay/inline states within the current stage, never as separate pages. Implementation, modeled on cal.com's Booker:

- Each region of the composition is placed by a `<StageSection area="…">` placement component with a static `gridAreaClassNameMap` (literal classes so Tailwind sees them); per-state `gridTemplateAreas`/`Columns`/`Rows` live in one config table keyed by `stage × viewport`.
- Stage transitions animate `gridTemplateAreas` (and `grid-template-columns/rows`) with `motion` layout animation; `prefers-reduced-motion` (or `forced-colors`) skips animation entirely — the composition snaps.
- Nothing unmounts between stages: panels morph; per-stage skeletons (§7) reserve the exact boxes so no layout shift occurs.
- Routes remain the URL truth (shareable, testable); the store rehydrates `stage` from the route on load and on navigation. The machine never advances past a blocked state.

### 1.5 Accessibility and anti-slop floor (binding, verified in CI)

- `:focus-visible` ring on every interactive element; visible focus never removed.
- WCAG AA contrast (4.5:1 text / 3:1 large + UI) in light **and** dark; verified per token pair, not per screenshot.
- One primary button style (cva `primary`); "Do nothing" and "Review issuer terms" are `secondary`/`outline` of equal prominence.
- No card-inside-card; no purple-blue gradients; no tracked-caps labels; no invented metrics or testimonials; Lucide icons only — never emoji as icons.
- Designed loading (skeleton reserving exact boxes), empty (EmptyState pattern), and error (§7 table + copy deck) states are first-class moments on every surface — never a bare spinner or unexplained zero.


---

## 2. Screen inventory and routes

| # | Route | Screen | Purpose |
|---|---|---|---|
| 1 | `/` | Entry: "What would you like to understand?" | Asset switcher over the configured catalogue (default NVDA + TSLA as two cards, not a ticker grid or directory); NVDA preselected as the judge-path default. One-sentence issuer explanation: "Several issuers can create tokens linked to the same stock. They are different assets with different prices and exit rules." |
| 2 | `/compare` | Issuer comparison | The selected asset's xStocks-variant full card (issuer/legal name, settlement token, full mint with copy control, raw symbol + displayed share-equivalent units, reference session/source timestamps, tokenized-market price/liquidity context, last-trade time, quote availability, multiplier treatment, redemption route, transfer/delegate restrictions, issuer-doc link, neutral "compare quote" action) beside the second-issuer card (verified identity/terms + quote-unavailable explanation; no quote action, no premium). Branch logic is asset-generic (SPEC-BE §2.3): a verified second issuer runs the full comparison; otherwise the screen renders the **single-issuer state** — the verified issuer's card plus a statement that no other verified issuer exists for this ticker |
| 3 | `/amount` | Amount, session, spread, all-in premium (xStocks variant of the selected asset) | $100 default; custom USD input; USD + raw + displayed token units; session state; reference bid/ask or `lastClose` with source field and IEX-only label; all-in premium; non-additive diagnostics; spread/round-trip only with fresh executable evidence |
| 4 | `/risks` | Risks and exit reality | At most five novice-relevant risk groups (not-a-share; issuer/custody; exit; corporate actions; market/session/region); delegate/hook/pause findings only when verified onchain and relevant |
| 5 | `/receipt` | Plain decision receipt | Deterministic, source-linked summary with evidence link per number, router-set hash, funded-taker preflight, CoinGecko conclusion, `asOf`/`expiresAt`, warnings, content hash; actions: Review issuer terms / Preview unsigned transaction / Do nothing |
| 6 | `/preview` | Funded-taker preflight + unsigned preview | Preflight balances (≤30s freshness), then decoded unsigned transaction, route pools, fees, slippage, blockhash expiry, simulation result; fixed statement "Nothing has been signed or sent." |
| 7 | `/terms` (modal or route) | Issuer terms | xStocks availability restrictions / Ondo eligibility docs, opened prominently, always reachable from every screen carrying issuer-derived content |

**No other routes.** No dashboard, no catalogue, no watchlist, no settings page beyond the terms/region display. Every screen renders the non-advisory notice (SPEC-UIUX §5.3) in its footer.

---

## 3. State management

The product is a server-first read flow; client state is deliberately tiny — one persisted shell store (§1.4) plus per-receipt client values:

| State | Type | Notes |
|---|---|---|
| `selectedAsset` | client (per session) | Asset switcher selection from the configured catalogue (default `[NVDA, TSLA]`); defaults to `NVDA` on every fresh session (judge path); carried into `/api/receipt?asset=…` and every derived screen; switching assets resets the receipt/preview continuity (a stale receipt for the previous asset is never rendered) |
| `amountUsd` | client (per session) | Default `100`; custom USD input on `/amount`; mirrored in the receipt query |
| `receiptId` + `expiresAt` | client (per receipt) | Drives expiry countdown and refetch policy (§4.4) |
| `takerAddress` | client (optional) | Public address entered/confirmed on `/preview`; never a private key |
| `copy deck` | static | All strings from the copy deck (SPEC-UIUX §5); no ad-hoc UI strings |
| derived status | client | `loading | ok | blocked | stale | expired | error` per §5 |

One small persisted store holds the shell state machine and its inputs (`stage`, `selectedAsset`, `amountUsd`, `receiptId`/`expiresAt`); everything else stays the per-request/per-receipt values above. Receipts may be persisted locally (content-hashed, 24h) but the UI treats a local receipt as stale unless `expiresAt` is in the future.

---

## 4. Data-fetch contracts (normative BE↔FE)

### 4.1 Receipt

```text
GET /api/receipt?asset=NVDA&amountUsd=100&side=buy[&taker=<pubkey>]
```

- Success: `Receipt` (SPEC-BE §6.1).
- Domain failure: HTTP **200** with `BlockedReceipt { reason, explanation, safeNextAction, detail, asOf }`. **Never a 5xx.** A 5xx is a transport failure and renders the generic error state (§7), not a domain block.
- Every numeric field in the payload is a `NumericField` envelope `{ value, unit, priceBasis, amountBasis, sourceRef, asOf, formulaVersion }`; the UI renders the `sourceRef` link on every number.

### 4.2 Preview

```text
POST /api/preview { "receiptId": "string" }
```

- Success: `{ unsignedTx (base64), decodedInstructions[], simulation { ok, logs, diagnosticId }, lastValidBlockHeight, expiresAt }`.
- Blocked: `BlockedReceipt` with a canonical reason (SPEC-BE §4.1). No key material ever crosses this boundary; the client never assembles, signs, or sends transactions.

### 4.3 Session object (shared FE/BE)

```ts
{
  "state": "REGULAR|PRE_MARKET|AFTER_HOURS|CLOSED",
  "session_open": "RFC3339",
  "session_close": "RFC3339",
  "regular_open": "RFC3339",
  "regular_close": "RFC3339",
  "next_open": "RFC3339?"
}
```

Displayed in `America/New_York` for explanation; UTC retained in receipts and tooltips.

### 4.4 Expiry and refetch policy (normative)

- The FE refetches when `expiresAt − now < 5s`; the UI shows an explicit stale state rather than silently swapping numbers.
- **No silent auto-refresh of a receipt the user is reading.** Refetch happens on explicit user action (Refresh) or on the expiry threshold with a visible notice; a receipt whose `expiresAt` has passed renders the expired state with "Refresh" as the single safe action.
- The preview's `expiresAt` and `lastValidBlockHeight` govern the same policy on `/preview`; an expired preview re-requests `/api/preview` only after the user confirms — the old transaction is never reused.

### 4.5 Failure UX contract (normative)

- Every `reason` enum value maps to a copy-deck entry: what failed / why it matters / one safe next action (SPEC-UIUX §5.4).
- Unmapped reasons render generic honest copy from the deck's fallback entry; **the UI may not improvise**.

---

## 5. UI state machine (normative)

Every difficult-state row of the design SPEC §7 becomes a named FE state. **All states are asset-parameterized**: each renders for whichever catalogue asset is selected (`selectedAsset`), with asset-specific identity, mints, and issuer terms; the state machine itself is asset-generic. The canonical `BlockedReceipt.reason` enum is defined once in [SPEC-BE §4.1](SPEC-BE.md) and is **unchanged** by catalogue expansion — all 20 values, including `UNSUPPORTED_ASSET` (a selected asset outside the catalogue, or a configured asset failing any per-asset gate, SPEC-BE §2.3), already exist; no new enum value is introduced. Block rows below carry its values 1:1, while success/warning rows (`nvda-compare-ok`, `nvdaon-quote-unavailable`, `session-regular`, `session-extended`, `session-closed`, `issuer-halt-warning`, `transport-error`, loading states) carry no reason. FE state names exist for rendering and testing.

| FE state | Trigger | Rendering contract |
|---|---|---|
| `nvda-compare-ok` | CoinGecko identity + pool gates pass for NVDAx | Full NVDAx card + NVDAon identity card with quote-unavailable copy |
| `nvdaon-quote-unavailable` | NVDAon branch reached | Identity/terms card; copy explains quote-driven execution and that pool price is not the purchase price; issuer-app link; **no premium, impact, or preview affordance** |
| `session-regular` | `session.state = REGULAR` | Fresh reference quote timestamps; premium from bid/ask |
| `session-extended` | `PRE_MARKET` / `AFTER_HOURS` | Explicit session banner; IEX-only reference limitations; Day-1-verified `lastClose` semantics label; preview allowed with visible warning |
| `session-closed` | `CLOSED` (weekend/holiday/early close) | "Share market closed; token may still trade"; `lastClose` labelled IEX-only with bar date; next open when available |
| `session-unknown` | `SESSION_UNKNOWN` | Market state unknown; preview blocked; calendar unavailability named |
| `stale-reference` | Reference beyond TTL or zero bid/ask; blocks as `STALE_REFERENCE` when a current reference is required | Exact quote age and last successful update; no current premium; `lastClose` offered separately |
| `issuer-halt-warning` | `isMarketTradingHalted=true`, onchain unpaused | Warning explains issuer primary-market halt ≠ onchain secondary pause; simulation allowed outside regular hours |
| `onchain-paused` | `ONCHAIN_PAUSED` | Block screen: onchain pause blocks regardless of issuer flags; no preview |
| `hook-failed` | `TRANSFER_HOOK_FAILED` | Router/program/error shown with diagnostic ID preserved; no signing path |
| `multiplier-conflict` | `MULTIPLIER_CONFLICT` / non-routine pending | Exact reason and both source values; block during activation pause; operator-resolvable diagnostic |
| `insufficient-liquidity` | `CG_INSUFFICIENT_LIQUIDITY` or no quote | Amount cannot be reliably priced; no extrapolation; block |
| `spoofed-mint` | `SPOOFED_MINT` | Selected token ≠ verified issuer asset; official mint + documentation shown; block before taker request |
| `unsupported-asset` | Asset outside the configured catalogue, or an asset never admitted because its catalogue-entry gate failed → `UNSUPPORTED_ASSET` (SPEC-BE §2.3: runtime gate failures on an admitted asset return their exact reasons, never this one) | "Not yet supported"; names the verified catalogue alternatives; no numbers from similarly named assets |
| `cg-route-mismatch` | `CG_ROUTE_POOL_MISMATCH` | Failing `ammKey`, input/output mints, orientation, pool mismatch named; no inference from `top_pools` |
| `cg-field-missing` / `cg-field-invalid` | `CG_POOL_FIELD_MISSING` / `CG_POOL_FIELD_INVALID` | Missing/invalid field named; never zero-coerced |
| `cg-stale-trade` | `CG_STALE_TRADE` | Newest non-anomalous `block_timestamp` and pool shown, or absence of evidence |
| `cg-provider-unavailable` | `CG_PROVIDER_UNAVAILABLE` | Named unavailable input + last good update if any |
| `cg-identity-conflict` | `CG_IDENTITY_CONFLICT` | Conflicting RWA/token/issuer/mint mapping named; official identity and docs shown; no comparison for the conflicting variant |
| `quote-expired` / `blockhash-expired` | `QUOTE_EXPIRED` / `BLOCKHASH_EXPIRED` | Refresh requested; old transaction never reused |
| `taker-unfunded` | `FUNDED_TAKER_INSUFFICIENT` | Distinguishes no wallet from unfunded taker; actual vs required USDC/SOL; Jupiter error 1/2 where returned; no request for funds or keys |
| `router-mismatch` | JupiterZ selected / router sets differ → `ROUTER_MISMATCH` | Explanation that RFQ needs a market-maker signature; recompute with same self-contained set |
| `simulation-error` | Simulation failure other than a transfer-hook rejection → `SIMULATION_FAILED` | Router/program/error + diagnostic ID; receipt states the router could not validate the transfer |
| `region-disabled` | `REGION_DISABLED` | Preview disabled for unknown/prohibited region under RECTOR-selected gating; educational comparison remains; official restriction lists linked; no bypass suggested |
| `transport-error` | Network/5xx | Generic honest copy + Retry; never rendered as a domain block |
| `loading-receipt` / `loading-preview` | Fetch in flight | Skeleton with provider attribution visible; queue-aware copy ("checking route pools…") during CoinGecko gate phase |

**Normative mapping test:** the table above maps the canonical enum (SPEC-BE §4.1) 1:1. A contract test asserts that every value in the canonical enum has (a) a FE state mapping above and (b) a copy-deck entry, and that every block row above carries a reason that exists in the canonical enum. Adding a reason on either side without both fails CI.

---

## 6. Component contracts

### 6.1 `<NumericField field={NumericField} />`

- Renders `value` formatted per `unit`; attaches the `sourceRef` evidence link on/adjacent to the number; tooltip carries `asOf`, bases, and formula version.
- Visually distinguishes **app-computed** values (premium, outlay) from **provider-returned** values (quote, reference) per the A14 disclaimer pattern (SPEC-UIUX §6).

### 6.2 `<DataSourceBadge provider="coingecko|geckoterminal|alpaca|xstocks|jupiter|ondo" />`

- Required adjacent to any rendered provider-derived number; text/logo per the attribution guide (SPEC-UIUX §7); enforced by test scanning receipt components.

### 6.3 `<SessionPill session={Session} />`

- Renders state + `America/New_York` times; color is never the only carrier of state (icon + text always present).

### 6.4 `<BlockedReceiptView receipt={BlockedReceipt} />`

- Renders copy-deck entry for `reason`; `detail` fields shown when present (e.g., failing `ammKey`, newest trade timestamp, actual/required balances); exactly one safe next action button.

### 6.5 `<PreviewView preview={PreviewResponse} />`

- Decoded instruction list (program, instruction name, mints, raw amounts), route hops with resolved pool identities, fees/slippage, blockhash expiry; simulation result with logs and diagnostic ID; the fixed statement "Nothing has been signed or sent." directly beneath the transaction summary.

---

## 7. Loading, empty, and error states

| Surface | Loading | Empty | Error/edge |
|---|---|---|---|
| `/` | Instant (static) | n/a (switcher over the configured catalogue, NVDA preselected — deliberately not a directory) | n/a |
| `/compare` | Skeletons per card + badges | Second-issuer card always renders (identity/terms; single-issuer state when no verified second issuer) | `cg-provider-unavailable`, `cg-identity-conflict`, `spoofed-mint`, `unsupported-asset` |
| `/amount` | Reference/quote skeletons; queue-aware phase copy | — | `stale-reference`, `session-*` states, `cg-*` states, `quote-expired` |
| `/receipt` | Composer skeleton with `asOf` placeholder replaced only on real data | — | Any `BlockedReceipt`; `transport-error` |
| `/preview` | Preflight phase → decode phase → simulation phase (three named phases) | — | `taker-unfunded`, `onchain-paused`, `hook-failed`, `router-mismatch`, `simulation-error`, expiry states |
| Terms | Link-out (no fetch) | — | Issuer doc unavailable ⇒ notice with last observed terms timestamp |

The NVDAon quote-unavailable branch is a **first-class success path**, not an error: it renders on `/compare` with full identity/terms evidence and the explanation copy, and the demo shows it deliberately (storyboard 0:30–0:45).

---

## 8. Accessibility (WCAG 2.1 AA)

- **Contrast:** all text and meaningful iconography ≥ 4.5:1 (normal) / 3:1 (large, UI components).
- **No color-only status:** every state carries text + icon; premium sign (+/−) never color-only.
- **Keyboard:** full flow operable without a pointer; visible focus indicators; logical tab order; "Do nothing" is a reachable, equal-action button, never a hidden escape.
- **Screen readers:** semantic headings per screen; `aria-live="polite"` for receipt/preview updates and expiry notices; numeric values announced with units; evidence links with descriptive names ("evidence for all-in premium", not "link").
- **Forms:** custom USD input labeled, with `$` prefix and validation message tied via `aria-describedby`.
- **Motion:** no essential motion; reduced-motion respected.
- **360px acceptance:** at 360 px mobile width, all actions reachable without horizontal scrolling; receipt summary stacks; decoded instructions collapse behind expanders.
- **Language:** plain-language rules (SPEC-UIUX §5.1); error copy always what/why/next-action.

These acceptance criteria are part of the five-person novice test and the submission checklist; they are verified in the recorded test, not assumed.

---

## 9. Performance

- One receipt request renders the full receipt; the client makes no other provider calls.
- Server-side aggregation respects the provider queue (≥2.1s spacing); FE copy sets expectations during the CoinGecko gate phase rather than spinning generically.
- Receipt payload budget: decoded receipt JSON ≤ 64 KB in the slice (route hop + evidence records included); images/logos static and pre-optimized.
- First contentful paint on `/` and `/compare` ≤ 1.5s on a ordinary connection; no layout shift from badge/logo loading (reserved space).
- Poll timer (expiry countdown) runs at 1s granularity on `/receipt` and `/preview` only; no background polling elsewhere.

---

## 10. Frontend test strategy

| Layer | Tooling | Coverage |
|---|---|---|
| Contract | Vitest + shared Zod schemas | Every FE component consumes the same schemas as the BE; fixture receipts (ok/blocked per reason) validate end to end |
| Reason mapping | Vitest | Every canonical-enum reason (SPEC-BE §4.1) has a FE state + copy-deck entry, and every FE block-row reason exists in the enum (§5 normative test) |
| Catalogue parameterization | Vitest | Fixture receipts for every default-catalogue asset (NVDA, TSLA) drive the same state machine; `unsupported-asset` renders for out-of-catalogue requests (e.g. SPY) and for a non-admitted asset; an admitted asset's runtime failure (stale trade, onchain pause, multiplier conflict) renders its exact reason, never `unsupported-asset`; switching assets never renders the previous asset's receipt |
| Numeric envelope | Vitest | Every rendered number in receipt/preview fixtures renders a `sourceRef` link; app-computed vs provider-returned distinction present |
| Attribution | Vitest (component scan) | `<DataSourceBadge>` adjacent to every provider-derived number; attribution guide text/logo present |
| Component/unit | Vitest + Testing Library | NumericField formatting/bases; SessionPill states; BlockedReceiptView detail rendering; PreviewView decoded instructions + fixed statement |
| Accessibility | axe-core in component tests + manual pass | WCAG AA checks from §8; 360px snapshot tests |
| Failure-path evidence | Playwright scripts | Drive the API against failure fixtures to record §7 states for README/video (unfunded taker, stale trade, missing pool, missing field, multiplier conflict) — labelled as fixtures, never spliced into apparent live success |
| Expiry behavior | Vitest (fake timers) | Refetch at `expiresAt − 5s`; stale state; no silent auto-refresh; expired preview requires confirmation |

---

## 11. Production Content-Security-Policy (normative)

Served by middleware with a per-request nonce; the header is present on **every** route (page, API, RSC flight responses).

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'nonce-{generated}' 'strict-dynamic';
  style-src 'self' 'unsafe-inline';
  connect-src 'self';
  frame-ancestors 'none';
  base-uri 'self';
  form-action 'self';
```

- **`style-src 'unsafe-inline'` is required, not a relaxation:** Radix UI primitives inject runtime inline `style=` attributes at render time — popper positioning variables (`--radix-popup-content-transform-origin`, `--radix-*-*content-position`), RemoveScroll body-compensation padding on `<body>`, and Dialog/Popover open-state styles. Blocking inline style attributes breaks the drawer, command palette, and popover positioning on first render. Inline **style attributes are not script execution**; script injection remains fully blocked by the nonce'd `script-src`. Tailwind v4 production builds emit external CSS files (covered by `'self'`); the `unsafe-inline` allowance covers runtime style **attributes** only, never `<style>`-tag CSS injection into documents by application code.
- **`script-src 'nonce-{generated}' 'strict-dynamic'`:** Next 15 SSR inlines flight-data `<script>` tags that cannot carry hashes; the middleware-generated nonce plus `strict-dynamic` covers them and any loader-hydrated script they inject. Hash-based allowlists are not viable for App Router flight payloads.
- `connect-src 'self'`: all provider data flows through the app's own API routes (SPEC-BE §4); the browser never calls CoinGecko/GeckoTerminal/Alpaca/Jupiter/Ondo directly.
- `frame-ancestors 'none'` (no embedding — the signed-out unsigned-preview tool is never framed), `base-uri 'self'`, `form-action 'self'`.
- No inline event handlers anywhere (`onclick=` etc. banned in review and CI grep); React event props only.

**Test assertions (binding):** CSP header present and non-empty on all routes in the Playwright route sweep; nonce differs between two consecutive page loads (rotation verified); a rendered page contains zero `on*=` handler attributes in the static HTML; popper-positioned popover renders with correct coordinates under the policy (regression against style blocking).
