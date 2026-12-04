# StockSense Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build StockSense — a pre-signing decision receipt and unsigned Solana preview for first-time tokenized-equity buyers (judge path: NVDA, $100 default) — with the config-driven `[NVDA, TSLA]` catalogue behind it, per the frozen design docs.

**Architecture:** Next.js 15 App Router with route handlers as the server-only provider boundary (CoinGecko, Alpaca, xStocks, Jupiter, Solana RPC — the browser never sees keys or assembles transactions). Domain modules compose a fail-closed pipeline: canonical CoinGecko identity → reference/session → every-hop route gate → onchain pause/hook gate → multiplier dual-source gate → funded-taker preflight → receipt (content-hashed, provenance on every number) → unsigned preview with simulation. Runtime state (sessions/receipts, 24h TTL) lives in Upstash Redis with an in-memory backend for dev/tests; the Jupiter queue is one shared token bucket (24 + 6 rpm) over the same backend. The FE is one persisted shell state machine (`loading → selecting_asset → analyzing → receipt → preview`) morphing one CSS-grid composition, with the 20-value block-reason enum mapped 1:1 to FE states and copy-deck entries.

**Tech Stack:** Next.js 15 (App Router, React 19, TypeScript strict) · Tailwind CSS v4 (`@theme inline`, OKLCH, class dark via `@custom-variant`) · shadcn/ui new-york-v4 (copy-in) over Radix UI · Recharts via shadcn `chart.tsx` + hand-rolled `CategoryBar`/`SparkChart` · motion, vaul, sonner, cmdk, lucide-react · Zod v4 shared FE/BE schemas · `@solana/web3.js` 1.x · `@upstash/redis` · Vitest + Testing Library + jest-axe + Playwright · pnpm 9.15.9 · Node 26.x.

**Spec:** `docs/PRD.md` → `docs/SPEC-BE.md` → `docs/SPEC-FE.md` → `docs/SPEC-UIUX.md` → `docs/DESIGN-ADR.md` (authority order per slate conventions: PRD > DESIGN-ADR Accepted/RESOLVED > SPEC-BE > SPEC-FE > SPEC-UIUX > README). This plan argues from those docs; executors read both. `/Users/rector/local-dev/RECTOR-LABS/.long-tail-review/findings-consumer.md` is advisory only.

## Slate sequencing

Four lanes run in parallel, one per repo, strictly sequential inside each lane. The four repos share one CoinGecko Analyst key (500 RPM / 500k calls, valid to 31 Dec 2026): every gate script and live evidence run serializes its own calls and treats a 429 after bounded backoff as stop-and-fix, never a retry storm. This lane's date pressure: **Gate B (funded mainnet smoke address, Task 8) and Gate C (Alpaca credentials + 16:30 ET and PRE_MARKET checkpoints, Task 9) hard-stop the whole build** — RECTOR's provisioning ask goes out at lane start. Gate C's checkpoint timing is wall-clock-bound: a lane that reaches Task 9 on a weekend idles there until the **Tuesday 04:00–09:30 ET** PRE_MARKET window (worst case ≈ 3 days; ruled in Spec conflicts — docs put the gates before all implementation). The **final funded demo taker (Gate D, Task 59) must be funded before the Day-7 clean run (≈ 2026-12-08)**; the pipeline's live taker path is proven earlier by Task 27's end-to-end evidence run on the Gate B address. Deadline 2026-12-15 23:59 UTC; Tasks 57–63 are sequenced to finish by 2026-12-14, leaving the flip and domain verification a day of margin.

## Plan decisions

| Decision | Value chosen | Why |
|---|---|---|
| Package manager | pnpm 9.15.9, `"packageManager": "pnpm@9.15.9"` | Slate conventions; machine default |
| Node | 26.x — `.nvmrc` = `26.14.0`; `engines.node` = `">=26.14.0 <27"`; Vercel project `stocksense` already 26.x | Slate conventions; matches Vercel project setting |
| Dependency pins (verified via `npm view` 2026-12-04) | `next@15.5.29` + `create-next-app@15.5.29` · `react@19.3.1` · `zod@4.6.7` · `@solana/web3.js@1.99.0` · `@solana/spl-token@0.4.15` · `@upstash/redis@1.41.1` · `vitest@5.1.2` · `@vitejs/plugin-react@6.3.1` · `jsdom@31.0.1` · `@testing-library/react@16.3.3` · `@testing-library/jest-dom@8.0.0` · `@testing-library/user-event@14.6.14` · `jest-axe@11.0.0` · `zustand@5.1.0` · `recharts@3.11.3` · `motion@14.14.0` · `next-themes@0.4.6` (imported by shadcn `sonner`) · `vaul@1.1.2` · `sonner@2.0.8` · `cmdk@1.1.1` · `lucide-react@1.87.0` · `tsx@4.23.15` · `prettier@3.10.2` · `@playwright/test@1.65.2` — installed with `pnpm add <pkg>@<exact>`; `shadcn@latest` stays floating (conventions sanction it) | Conventions: pin exact versions at scaffold time |
| Framework | Next.js `15.5.29` (App Router, React 19, `src/` dir, alias `@/*`), scaffolded into a temp dir and merged (Task 1 — the worktree is non-empty) | SPEC-BE §11 pins Next 15; exact version pinned above |
| Vitest jsdom selection | inline `projects` in `vitest.config.ts` (node project for `*.test.ts`, jsdom project for `*.test.tsx`); `environmentMatchGlobs` was removed in Vitest 4 — if the pinned major's `projects` shape differs, per-file `// @vitest-environment jsdom` docblocks are the fallback (confirm against the pinned version's docs at scaffold) | Verified: vitest@5.1.2 contains no `environmentMatchGlobs` |
| Tailwind | Tailwind v4 CSS-first as scaffolded by create-next-app 15.5.29 (`@theme inline`, `@custom-variant dark`) | SPEC-FE §1.1; scaffold emits exactly this shape |
| TypeScript | `strict: true`; `scripts/` stays inside typecheck (no tsconfig exclusion) | Slate conventions; gate scripts are type-checked |
| Solana SDK | `@solana/web3.js@1.99.0` (docs pin 1.x); `@solana/spl-token@0.4.15` for ATA derivation; versioned-tx decode via `VersionedTransaction.deserialize` first, `Transaction.from` fallback | SPEC-BE §11; Jupiter V2 defaults to v0 transactions |
| Jupiter client | Plain `fetch`, no SDK; base `https://api.jup.ag/swap/v2` | SPEC-BE §11; verified against developers.jup.ag OpenAPI (GET `/order`; `mode` is a response field; `excludeRouters` accepts `jupiterz`; `receiver`/`payer` disable Dflow/OKX; `swapMode` enum is `ExactIn` only) |
| Slippage | `slippageBps=50` on both comparison and preview `/order` calls | Identical price policy (ADR-007) needs identical params; docs leave the value open |
| Queue/persistence backend | `UPSTASH_REDIS_REST_URL` present ⇒ `@upstash/redis` `Redis.fromEnv()`; absent ⇒ in-memory backend (local dev, unit tests) | SPEC-BE §11 prescribes per-env wiring as a plan decision; tests never touch live services |
| Receipt/preview storage | Receipts + sessions in KV with 24h TTL, key `receipt:<receiptId>`; previews are never persisted server-side — re-request recomputes fresh; receipts expire with the 24h TTL and no delete endpoint exists in the slice | SPEC-BE §10/§11 |
| Taker source | `/api/preview` reads the taker from `env.FUNDED_TAKER_PUBLIC_ADDRESS` (absent ⇒ HTTP 503 `{ error: "taker_not_configured" }` ⇒ FE `transport-error`); `GET /api/receipt?…&taker=` runs **preflight only** and records it in `receipt.preflight` — the taker transaction is requested only in `/api/preview` (SPEC-BE §6.1: taker param ⇒ "funded-taker preflight and preview eligibility"); the `/preview` screen displays the funded address from the preflight record with a confirmation control and sends only `receiptId` | ADR-006 (arbitrary unfunded wallets unsupported; shared taker is a shared account); SPEC-BE §6.1/§6.2 |
| Network-fee estimate | `externalNetworkFeeUsd` = (5000 signature + `prioritizationFeeLamports` from the `/order` response, default 100000) × SOL/USD, SOL price from a new CoinGecko client method `solPrice()` (`/simple/price?ids=solana&vs_currencies=usd`, TTL 30s, 1 call, counted in the budget) | SPEC-BE §5.3 "SOL fees at contemporaneous verified price" requires a verified SOL/USD source |
| Size-impact quote | A second quote-only `/order` at `SIZE_IMPACT_MIN_USD = 25` (constant, Task 22), same side/window, normal queue class, dedup-eligible; `diagnosticSizeImpact` takes the two quotes' per-display-token prices | SPEC-BE §9.1 "independently sourced same-side quotes ($25 vs $100)" |
| Neon Postgres | Provisioned via the Vercel Marketplace ask (free tier, conventions) but **no slice runtime code reads it** — it is the docs' production migration target (SPEC-BE §9.3/§11, C19) | Conventions fix the service per repo; docs pin Neon to production only |
| Neon serverless pooling | `unverified — confirm first`: connection setup for any future C19 code must be checked against Neon's pooling guidance for serverless before it is written | Conventions flag; confirming task is the future C19 migration, not in this slice |
| Runtime fs reads on Vercel | `unverified — confirm first`: whether Next's output file tracing bundles `evidence/` and `config/` into the serverless function. Fallback designed in: gate scripts also emit `src/lib/config/evidence.generated.ts` (an imported module, therefore bundled) that `loadSupportedAssets()` and the manifest readers prefer, with the fs read as the local-dev fallback | Conventions require unverified facts to be marked and given a confirming task (Task 28's boundary checks) |
| Display typeface | Inter (UI) + **Bricolage Grotesque** (OFL) for entry headline + receipt hero, both via `next/font/google` (build-time self-hosting; no runtime external font fetch — satisfies CSP `connect-src 'self'`) | SPEC-UIUX §12.2 "one open-licensed display face, never Cal Sans"; SPEC-FE §1 "self-hosted display face" |
| Brand accent (OKLCH) | Emerald/teal brand family named `--brand-*` (never shadcn's `--accent`, which stays a neutral hover surface): brand-text `oklch(0.508 0.118 165.612)` (AA on white), brand-strong `oklch(0.596 0.145 163.225)`, brand-subtle bg `oklch(0.95 0.04 170)`; all other values pinned in Task 29's token table | SPEC-UIUX §12/§12.1 register; exact values were open; the name collision would put emerald on hover surfaces |
| Gate C output | `config/reference-semantics.json` written by Gate C: `ReferenceSemantics = { lastCloseSource, lastCloseSemantics, iexQuoteHours, verifiedAt, checkpoints: { "1630": CheckpointResult, "pre_market": CheckpointResult } }` (one type, Task 6; `semanticsFor(session, config)` picks the checkpoint per session state); reference adapter fails closed with `STALE_REFERENCE` when the file is missing/incomplete (enum is frozen at 20 values; no trustworthy current reference exists without it) | README Runbook 3 + SPEC-BE §8; values are Gate-C-recorded runtime data, not constants |
| Catalogue admission | `loadSupportedAssets()` admits a symbol from `ASSET_CATALOGUE` iff `evidence/catalogue/<symbol>/gate-result.json` parses `{ symbol, rwaId, xstocksMint, ondoVariantId?, pass, checks, verifiedAt, notes }` with `pass: true`; rwaId/mint come from **this file** (one source, written only by the shared `scripts/gates/gate-result.ts` helper — never hand-edited) | SPEC-BE §2.3: an asset without its passed gate is not in the config; requests block `UNSUPPORTED_ASSET` |
| Receipt identity | `receiptId = crypto.randomUUID()`; `contentHash = sha256(canonicalJson(receipt minus receiptId, expiresAt, asOf, and every composer-wall-clock-derived field))` — provider-data timestamps (observedAt, fetchedAt, block timestamps) stay hashed | SPEC-BE §5.6 determinism "excluding generation time" |
| amountUsd bounds | `AmountUsdSchema` exported from Task 10: decimal with ≤ 2 fraction digits, `0 < amountUsd ≤ 100000`; else HTTP 400 validation error | Docs leave bounds open; zod-enforced, judge path uses 100 |
| Sell side | Slice accepts `side=buy` only; `side=sell` ⇒ HTTP 400 (validation error, not a domain block); no sell quotes fetched, no round-trip diagnostic | PRD: buy+sell symmetry is Phase 1; §5.3 round-trip is optional diagnostics |
| Upstream transport outages | CoinGecko outage/429 ⇒ 200 `BlockedReceipt` `CG_PROVIDER_UNAVAILABLE`; Alpaca outage ⇒ 200 `SESSION_UNKNOWN`; xStocks / Solana-RPC / Jupiter outage after bounded backoff ⇒ **HTTP 503** JSON `{ provider }` ⇒ FE `transport-error` (named input, Retry); Jupiter queue refusal ⇒ wait `retryAfterMs` once, second refusal ⇒ 503 `{ provider: "jupiter", retryAfterMs }` | SPEC-BE §6 domain-vs-transport split + §9.1 "named input, bounded backoff, then unknown"; the 20-value enum stays untouched |
| Region gating (until Gate F) | The default build ships `proposed_no_gate` only: `REGION_POLICY` parses the two literals (`proposed_no_gate`, `gating`), `REGION_DISABLED` is reachable only when the policy is `gating` **and** the declared region is absent (`x-region` missing ⇒ unknown) or in `REGION_PROHIBITED_CODES` — injectable as `Deps.prohibitedRegions` for tests, the constant staying empty until RECTOR rules at Task 58; no FE region control exists before Task 58 | PRD §6/§7.1 hard line ("do not add … a region engine before submission") governs the default build; SPEC-BE §4.1/§9.1 semantics are implemented only after the ruling (Task 58) |
| `SDD_FIXTURES` | Dev/evidence-only switch selecting `buildFixtureDeps()` in the two API routes; listed in `.env.example` with the never-in-deployments comment; grep-guarded (Task 45) | SPEC-BE §9.3 fixtures never presented as live |
| xStocks base URL | `https://api.xstocks.com` — `unverified — confirm first` against docs.xstocks.fi at Task 17 | SPEC-BE §3.3 pins the paths, not the host |
| `REFERENCE_FEED` | Closed enum: `alpaca_basic_iex` is the only allowed value in the slice (any other value is a parse error); `dailyBar.c`/`prevDailyBar.c` per Gate C | SPEC-BE §3.2; ADR-004 |
| Nonce/CSP | `src/middleware.ts` generates a per-request nonce (crypto, base64), sets the CSP on request + response headers (Next 15 documented pattern) | SPEC-FE §11 normative policy |
| Scripts runner | `tsx@4.23.15`; `pnpm gate:a|gate:b|gate:c|gate:e` run the Day-1 scripts | SPEC-BE §8 "runnable scripts" |
| OG image pipeline | `public/brand/og-source.svg` authored, rendered to 1200×630 PNG with a Playwright screenshot script | Deterministic, no new native deps |

## RECTOR-gated steps

| Task | Exact ask | What it unblocks |
|---|---|---|
| B.4 provisioning (not a task) | Install `upstash` (product "Upstash for Redis") from the Vercel Marketplace on the **Free plan**, connected to project `stocksense` for production, preview, and development — RECTOR clicks through, or authorizes: `vercel integration add upstash --name stocksense-upstash --billing-plan <free plan id> -e production -e preview -e development` | Task 12 (shared queue), every deployed run |
| B.4 provisioning (not a task) | Install `neon` from the Vercel Marketplace on the **Free plan**, connected to `stocksense` (`vercel integration add neon --name stocksense-neon --billing-plan <free plan id> -e production -e preview -e development`); RECTOR pastes the pooled connection string as `DATABASE_URL` into the secret env | Docs' production store (C19); unused by slice code |
| B.4 provisioning (not a task) | Add `ALPACA_API_KEY_ID` + `ALPACA_API_SECRET_KEY` to `~/Documents/secret/stocksense/.env` (controller verifies `grep -c` without printing; controller syncs to Vercel production + preview) | Task 9 (Gate C), Task 15 (reference feed) |
| B.4 provisioning (not a task) | Add `SOLANA_RPC_URL` (mainnet endpoint; may be a private URL) to the secret env + Vercel; `SOLANA_CLUSTER=mainnet-beta` | Tasks 7, 16, 20, 24, 27, 60 |
| B.4 provisioning (not a task) | Confirm `COINGECKO_API_KEY` is present in the secret env + Vercel (already provisioned) | Tasks 7, 13, 20, 27 |
| B.4 provisioning (not a task) | Jupiter access decision (PRD §12 #6): default **keyless 30-rpm queue** preselected; Jupiter Free key only if RECTOR approves an account | Task 12 budget constants |
| Task 8 | Supply a funded mainnet public address (USDC ≥ quote input + $1 buffer, plus SOL for fees/rent) into `SMOKE_TEST_TAKER_PUBLIC_ADDRESS` — Gate B hard-stops without it; no unfunded fallback | Tasks 9+ (the whole build waits on Day-1 gates per SPEC-BE §8) |
| Task 9 | Confirm Alpaca Basic credentials are in the secret env (see B.4 provisioning row) | Task 15 reference feed; Task 9 evidence |
| Task 54 | Approve the brand mark (from Task 51's three variants) before anything derives from it | Task 55 (favicon set, og-image, README badge) |
| Task 57 | Schedule and run the recorded five-person novice test (SPEC-UIUX §10 protocol); supply the five participants and the recording | DoD #12; submission checklist |
| Task 58 | Region policy decision (ADR-005 / PRD §12 #2): choose `proposed_no_gate` (preselected) or the gating value; record the US-judge implication either way | DoD #3/#15; Task 60 demo; submission |
| Task 59 | Fund the final demo taker (`FUNDED_TAKER_PUBLIC_ADDRESS`) with USDC ≥ input + $1 buffer + SOL before the Day-7 clean run, and approve public disclosure of its address | Task 60 clean run; demo; judging |
| Task 61 | Ratify remaining §12 decisions: #1 concept/judge path, #5 reference-feed arrangement (keep Basic/IEX), #6 Jupiter keyless, #7 public-disclosure set, #8 no expansion beyond `[NVDA, TSLA]` | DoD #15 final safety review |
| Task 62 | Create the CNAME `<repo>.rectorspace.com` → the project's Vercel target at Cloudflare (controller supplies the exact target from the project's Domains settings) | Live production URL for submission |
| Task 63 | Explicit go for the flip: repo public + Vercel Authentication off, each at the point of risk | Submission state |

## Spec conflicts ruled

| Conflict (§ vs §) | Ruling | Authority |
|---|---|---|
| README "How CoinGecko API is used" + ADR-003 consequences say "14–22 calls per cold flow"; SPEC-BE §3.1 itemizes **12–20 per asset per cold flow, 26–42 two-asset peak** (2 shared calls) | SPEC-BE itemization is the budget of record; the README section is reconciled to it in Task 52, not now (README is the live submission doc and carries "planned" already) | Conventions authority order (SPEC-BE > README); scout §6 discrepancy |
| Conventions backend table lists Neon Postgres for stocksense; SPEC-BE §9.3/§11 pin Neon as the **production** store with Upstash Redis as the slice runtime store | Provision Neon now via the B.4 ask (conventions bind the provisioning path); slice runtime code reads only Upstash + the in-memory dev backend; no Drizzle client in the slice | SPEC-BE §9.3/§11 + conventions ("docs' storage pins stay") |
| Scout Gate C row says Alpaca creds are "builder-held"; the slate RECTOR supply table lists `ALPACA_API_KEY_ID`/`ALPACA_API_SECRET_KEY` as RECTOR-supplied | RECTOR supplies them into the secret env (B.4 provisioning row); Task 9 carries the RECTOR-GATED marker so the lane holds rather than mis-fires | Slate plan's RECTOR-gated table is the authority |
| SPEC-FE §1 "a self-hosted display face" vs practical font loading | `next/font/google` self-hosts at build time (files bundled, zero runtime external font requests), satisfying both the self-hosting intent and CSP `connect-src 'self'` | SPEC-FE §11 CSP; Next.js font docs |
| PRD §1.2/§6 "$100" vs SPEC-UIUX §6's "$100 of NVDA reference exposure" — `amountUsd` semantics | `amountUsd` is the **USDC input** (`swapMode=ExactIn` — verified: Jupiter V2 `/order` supports ExactIn only); reference exposure is derived (`outputDisplayToken × R_ask`); one comparison quote per flow; the known-answer fixture ($101.20 input for $100.00 reference) stays the formula pin | Jupiter V2 OpenAPI (ExactIn-only) + PRD Gate-A wording; SPEC-UIUX's sentence renders with the derived exposure |
| SPEC-FE §4.4 "refetches when `expiresAt − now < 5s`" + "no silent auto-refresh" vs SPEC-UIUX §13 stale-row CTA | At `expiresAt − 5s`: visible stale banner appears, the forward CTA disables (§13 "the reference goes stale"), and **one** refetch runs with the notice visible — numbers swap only under the banner, never silently; `expiresAt` passed without a successful refetch ⇒ expired state with Refresh as the single action | SPEC-FE §4.4 bullet 1 + SPEC-UIUX §13 read together; Task 44 and Review Focus line 5 aligned |
| PRD §6/§7.1 "do not add … a region engine before submission" vs SPEC-BE §4.1/§9.1 carrying the gating alternative | The default build ships `proposed_no_gate` only (`REGION_PROHIBITED_CODES` empty, no FE region control); the gating branch is implemented only inside Task 58 **if** RECTOR selects it | PRD judge-path freeze wins for the slice; SPEC-BE semantics are conditional on the Gate F ruling |
| SPEC-FE §6.5 `PreviewView` needs route hops/fees/slippage vs SPEC-BE §6.2 `PreviewResponse` fields | `/api/preview`'s response **additively extends** §6.2 with the fresh order's verified `routeHops`, `slippageBps`, `feeBps`, `platformFee`; §6.2's fields are unchanged | SPEC-FE §6.5 rendering contract requires them; additive, never replacing the §6.2 shape |
| SPEC-FE §6.2 badge union (six providers) vs onchain/Solana attribution needs | The `sourceRef` scheme **is** the badge provider; the union is extended with `solana` (for `solana_rpc:` numbers — the SPEC-UIUX §15 "Solana" source chip), recorded here as a deliberate SPEC-FE deviation | SPEC-UIUX §7/§15 attribution placement |
| Conventions' ordering rule ("tasks runnable without a RECTOR input first") vs SPEC-BE §1/PRD §6 "gates before full implementation" | Gates stay before all pipeline tasks (docs win); the wall-clock cost is stated: a weekend lane start idles at Task 9 until the **Tuesday 04:00–09:30 ET** PRE_MARKET window (worst case ≈ 3 days) | SPEC-BE §1 "Needed by Day 1, before full implementation"; "failure stops implementation" |
| Gate scripts vs product domain logic (Task 4/5/6 copies vs Tasks 14/21/23/24) | The duplication is deliberate and bounded: gate scripts are frozen Day-1 evidence tooling; both copies are driven by the same fixture tests (Tasks 4/5/6), and `scripts/gates/lib.ts` imports `src/lib/providers/http.ts` (Task 13) so the HTTP path has one implementation | SPEC-BE §8 (gates are evidence scripts) + review ruling accepted with the equivalence tests as the guard |

## Global Constraints

- **Judge path (frozen, PRD §6 verbatim):** "NVDA only, $100 default → verified NVDAx comparison → source-linked decision receipt → funded-taker preflight → unsigned/simulated Solana preview → honest NVDAon quote-unavailable branch. Ondo is identity/terms evidence only; no Ondo API key. No signing, no broadcast, no devnet execution."
- **No-signing invariant (absolute, SPEC-BE §2.2):** no code path calls Jupiter `/execute` or Solana `sendTransaction`; no private key, seed phrase, or signing material is stored, requested, or accepted; devnet is out of scope entirely. Any test asserting their absence is a CI guard (Task 26).
- **Canonical block-reason enum (SPEC-BE §4.1):** exactly 20 values — `CG_ROUTE_POOL_MISMATCH`, `CG_POOL_FIELD_MISSING`, `CG_POOL_FIELD_INVALID`, `CG_INSUFFICIENT_LIQUIDITY`, `CG_STALE_TRADE`, `CG_IDENTITY_CONFLICT`, `CG_PROVIDER_UNAVAILABLE`, `ONCHAIN_PAUSED`, `TRANSFER_HOOK_FAILED`, `FUNDED_TAKER_INSUFFICIENT`, `SESSION_UNKNOWN`, `QUOTE_EXPIRED`, `BLOCKHASH_EXPIRED`, `SPOOFED_MINT`, `STALE_REFERENCE`, `ROUTER_MISMATCH`, `SIMULATION_FAILED`, `MULTIPLIER_CONFLICT`, `UNSUPPORTED_ASSET`, `REGION_DISABLED`. No value may be added, removed, or renamed anywhere in the system; the FE + copy-deck mapping test fails CI on drift (Task 43).
- **Domain vs transport (SPEC-BE §6):** domain failures return HTTP 200 with `BlockedReceipt` — never a 5xx. Every numeric field the API returns is a `NumericField` envelope `{ value, unit, priceBasis, amountBasis, sourceRef, asOf, formulaVersion }`.
- **Router policy (ADR-007):** identical router set and price policy for comparison and preview: `excludeRouters=jupiterz`, self-contained routers only; response `mode="manual"` asserted; `receiver`/`payer` never set; `transaction: ""` with an `errorCode` is a failure, never a preview.
- **Jupiter queue (SPEC-BE §5.7):** one shared queue, keyless cap 30 rpm = 24 normal + 6 preview-reserve, ≥2.1s spacing; optional Free key only per RECTOR approval; **only quote-only requests may share cache/dedup keys** — a dedup key carries input/output mints, amount, side, `slippageBps`, session state, and is served only when the stored router-set hash equals the current policy's; taker transactions and `requestId`s are never shared or reused; every preview takes a fresh `/order`; preview `/order` calls always acquire `kind: "reserve"`.
- **One quote per flow (SPEC-FE §9):** exactly one comparison `/order` (plus the pinned $25 size-impact quote) and one `GET /api/receipt` per (asset, amountUsd) flow; every screen renders the stored receipt — no screen re-runs the pipeline.
- **CoinGecko budget (SPEC-BE §3.1):** 12–20 calls per asset per cold flow (2 shared catalogue calls deduplicated), two-asset peak ≈ 26–42; cache TTLs: catalogue 24h(daily), identity/context 30s, tickers 15s, trades 10s, pools 30s, token info 5min, SOL price 30s; never coerce missing values to zero; pool evidence via `pools/{ammKey}?include=base_token,quote_token,dex&include_composition=true` (verified against docs.coingecko.com 2026-12-04); ≥1 non-anomalous NVDAx-side trade within 24h by `block_timestamp`.
- **Funded-taker preflight (SPEC-BE §5.7):** USDC ≥ `inputUSDC` + **$1 design buffer**; SOL covers signature/priority/rent incl. ATA creation if missing; preflight ≤ 30s old with actual vs required balances, slot, timestamp; Jupiter `errorCode` 1/2 surfaced.
- **Freshness and staleness (SPEC-BE §5.5 + SPEC-FE §4.4/§13, per the ruled policy):** `REGULAR` reference quote ≤ 15s; token quote shorter of provider expiry and 20s; at `expiresAt − 5s` the stale banner appears, the forward CTA disables, and one refetch runs with the notice visible — never a silent swap; `expiresAt` passed ⇒ expired state with Refresh as the single action; receipt payload ≤ 64 KB.
- **Multiplier contract (SPEC-BE §3.3, SS-20):** exact case-sensitive `network=Solana` on multiplier endpoints; **no** `network` on `/public/system/status/{symbol}`; enum `FeeAccrual|Dividend|Split|ReverseSplit|Administrative` only; 15-minute pause before/after `activationDateTime`; onchain `pausableConfig.paused` is authoritative over issuer flags; observed NVDAx fixture (2026-12-02) is evidence, re-read at preview time.
- **Arithmetic (ADR-008, SPEC-BE §5.3):** `totalCashOutlay = inputUSDC + externallyPaidNetworkFeeUSD`; `allInBuyPremiumPct = (totalCashOutlay / referenceValue − 1) × 100`; known answer: $100.00 / $101.20 / $0.40 ⇒ $101.60 and +1.60%; size impact and platform fee are diagnostics **never added again**; no screen sums them into a second total.
- **Units (SPEC-BE §5.2):** every price/amount carries `priceBasis`/`amountBasis`; `displayToken = rawToken × m`, `P_display = P_raw / m`; if a provider returns scaled prices, record `priceBasis=display` and do not divide again; transactions always raw; mismatch yields `unknown`, never a best-effort number.
- **Backend services (conventions):** Neon Free (100 CU-hours/mo, scale-to-zero, 1 GB) + Upstash Redis Free (250 MB, 500K commands/mo, 10 GB bandwidth/mo) via Vercel Marketplace, free tier only. Expected slice usage: Upstash ≈ 10–40 commands per receipt flow + 24h-TTL receipt writes (≪ 500K/mo); Neon: 0 (provisioned, unused). Any limit reached ⇒ lane stops writing, records measured usage, asks RECTOR — never an automatic upgrade. Tests and CI never call a live service.
- **CSP (SPEC-FE §11, normative):** `default-src 'self'; script-src 'self' 'nonce-{generated}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` on every route with a per-request nonce; `style-src 'unsafe-inline'` is required (Radix runtime style attributes) — never "harden" it away; no inline `on*=` handlers anywhere.
- **Register (SPEC-UIUX "Cross-track register differentiation", verbatim):** "StockSense's register is the **light-default consumer-finance assistant**: emerald/teal brand hue (growth/exit affordances — never the slate's dark-terminal or editorial-ink looks), friendly radii (base 6px on controls, 16px cards), an Inter-style UI face with a rounded display accent for the entry headline and receipt hero, and generous whitespace tuned for novice-first reading. Brand chrome stays black/white inverted per §12.1 (the primary button is inverted chrome); emerald/teal is the accent hue carried by status badges, data marks, and growth/exit affordances — never large surfaces." Must not: the dark-terminal or editorial-ink look; emerald on large surfaces. Genre for `sloplint`: `playful`.
- **Anti-slop floor (SPEC-FE §1.5):** every UI task satisfies it and ends with `node /Users/rector/.agents/skills/hallmark/scripts/sloplint.mjs <changed src paths> --scope app --genre playful` — zero `FAIL`; every `REFLEX` waiver is written in the task report with its reason. One primary button style; "Do nothing" equal weight; no card-inside-card; no purple-blue gradients; no tracked-caps labels; Lucide icons only; `tabular-nums` on every numeric value; no color-only status.
- **Copy discipline (SPEC-UIUX §5):** all UI strings come from the copy deck (`src/lib/copy/deck.ts`); banned words anywhere in the UI: "buy," "buy now," "safe," "safe buy," "best," "recommended," "guaranteed," "score," "approved," "eligible" (as a user claim), "cheap"; the non-advisory notice (SPEC-UIUX §5.3, verbatim) renders in every footer; button labels exactly "Review issuer terms" / "Preview unsigned transaction" / "Do nothing"; preview ends "Nothing has been signed or sent."
- **Credentials:** `COINGECKO_API_KEY` (Analyst, 500k calls / 500 RPM to 31 Dec 2026), Alpaca keys, `SOLANA_RPC_URL`, Upstash/Neon integration values live only in `~/Documents/secret/stocksense/.env` (symlinked as `.env`) and in Vercel. Never print, paste, log, commit, or screenshot any value. Tests use recorded sanitized fixtures; only gate/evidence scripts touch live services.
- **Toolchain:** pnpm 9.15.9; Node 26.x; TypeScript strict; 2-space indent; ESLint + Prettier; scripts `test` (Vitest), `lint`, `typecheck` (`tsc --noEmit`), `build`; `.github/workflows/ci.yml` = install (frozen lockfile) → lint → typecheck → test → build on PRs and pushes to `main`, no secrets, never a live service call.
- **Git:** the lane works on `feat/stocksense-build` in `.worktrees/feat-stocksense-build` cut from `main` after the plan commit; implementers never push, open PRs, or deploy; batch boundaries are controller-run. Commits: Conventional Commits, one per task step, English, no AI attribution of any kind.
- **Deadline:** 2026-12-15 23:59 UTC. Repos stay private with Vercel Authentication on until the submission flip. Never run `vercel link` (the checkout's link is the copied `.vercel/`).

## Review Focus

- **Reference mislabelling** — an extended-hours-inclusive `dailyBar.c` must never render as a regular-session close, and a missing Gate C record must block rather than guess: pinned by `test lastClose never labelled regular when extended-inclusive` and `test missing semantics config fails closed STALE_REFERENCE` (Task 15).
- **A second total** — impact and platform fee are diagnostics already inside `inputUSDC`; any surface that sums them with the premium produces a fabricated number: pinned by `test known answer $101.60 outlay +1.60% premium` (Task 22) and `test no second total on receipt surfaces` (Task 40).
- **Issuer halt vs onchain pause** — a primary-market halt must warn, not block; only `pausableConfig.paused` (or an enforced-hook failure) blocks: pinned by `test issuer halt with onchain unpaused warns and permits` and `test onchain paused blocks regardless of issuer flags` (Task 19).
- **Raw-vs-scaled double scaling** — applying `m` twice or re-dividing a `priceBasis=display` price silently corrupts every unit on the receipt: pinned by `test m=1.05 known answer units reconcile` and `test display-basis price is not divided again` (Task 22).
- **Silent stale swap** — numbers the user is reading must never be swapped underneath them without the visible stale notice, and an expired preview transaction must never be reused: pinned by `test stale banner at expiresAt−5s; one refetch with the notice visible; never a silent swap` (Task 44) and `test expired preview forces fresh /order; old tx never reused` (Task 26).

---

---

## Phase 0 — Day-1 gates

*Purpose: stand up the toolchain, the shared contracts, and the three Day-1 gate scripts (SPEC-BE §8), then run the gates. Gates A/B/C pass before any pipeline code is written (PRD §6 "stop-and-fix preconditions"); a gate failure holds the lane for correction — it never relaxes evidence.*

### Task 1: Scaffold and toolchain

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.nvmrc`, `.prettierrc.json`, `eslint.config.mjs`, `.github/workflows/ci.yml`, `src/app/layout.tsx`, `src/app/page.tsx`
- Modify: `.gitignore` (append `.worktrees/` and `.superpowers/`)

**Interfaces:**
- Produces: pnpm scripts `test` / `lint` / `typecheck` / `build` used by every later task; `@/*` → `src/*` path alias; Vitest config consumed by all test files.

- [ ] **Step 1: Scaffold in a temp dir, then merge** — `pnpm create next-app@15.5.29 /tmp/stocksense-scaffold --typescript --eslint --app --src-dir --tailwind --import-alias "@/*" --use-pnpm --turbopack --yes` (the worktree is non-empty — `README.md`, `.env.example`, `.env`, `.vercel/` are not on create-next-app's allow-list, so scaffolding in place aborts and would overwrite the repo's README/.gitignore). Move the generated files into the repo **except** `README.md`, `.gitignore`, and `.git`; merge any new `.gitignore` lines Next emits into the existing file (keep `.worktrees/`, `.superpowers/`).
- [ ] **Step 2: Install pinned dependencies** — `pnpm add zod@4.6.7 @solana/web3.js@1.99.0 @solana/spl-token@0.4.15 @upstash/redis@1.41.1 zustand@5.1.0 recharts@3.11.3 motion@14.14.0 next-themes@0.4.6 vaul@1.1.2 sonner@2.0.8 cmdk@1.1.1 lucide-react@1.87.0` and `pnpm add -D vitest@5.1.2 @vitejs/plugin-react@6.3.1 jsdom@31.0.1 @testing-library/react@16.3.3 @testing-library/jest-dom@8.0.0 @testing-library/user-event@14.6.14 jest-axe@11.0.0 tsx@4.23.15 prettier@3.10.2 @playwright/test@1.65.2` (exact versions per Plan decisions; `@playwright/test` is what specs and `playwright.config.ts` import; `@solana/spl-token` derives ATA addresses; `next-themes` satisfies the shadcn `sonner` component's import). Later bumps require justification in the task report.
- [ ] **Step 3: Pin the toolchain** — `package.json`: `"packageManager": "pnpm@9.15.9"`, `"engines": { "node": ">=26.14.0 <27" }`, scripts `"test": "vitest run"`, `"lint": "next lint"` (`unverified — confirm first` against the 15.5.29 scaffold's `eslint.config.mjs`; if `next lint` is gone in the scaffold's ESLint shape, use `eslint .` and record it), `"typecheck": "tsc --noEmit"`, `"build": "next build"`. `.nvmrc`: `26.14.0`. `.prettierrc.json`: `{ "semi": true, "singleQuote": false, "printWidth": 100, "tabWidth": 2 }`. `tsconfig.json`: `"strict": true`; do **not** exclude `scripts/` (gate scripts are type-checked); exclude only `evidence/` and `node_modules`.
- [ ] **Step 4: Vitest config** — `vitest.config.ts` with `@vitejs/plugin-react`, alias `@` → `src`, and inline `projects`: a node project (environment `"node"`, include `src/**/*.test.ts` + `scripts/**/*.test.ts`) and a jsdom project (environment `"jsdom"`, include `src/**/*.test.tsx`), `setupFiles` loading `@testing-library/jest-dom` + `jest-axe` matchers (`environmentMatchGlobs` was removed in Vitest 4 — see Plan decisions for the fallback). Smoke test `src/app/page.test.tsx`: `render(<Page />); expect(screen.getByRole("main")).toBeTruthy()`.
- [ ] **Step 5: CI** — `.github/workflows/ci.yml`: on `pull_request` and `push` to `main`, `pnpm install --frozen-lockfile`, then `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`; Node 26.14.0; no secrets, no live-service calls.
- [ ] **Step 6: Verify** — `pnpm lint && pnpm typecheck && pnpm test && pnpm build` all exit 0.
- [ ] **Step 7: Commit** — `git add -A && git commit -m "chore: scaffold Next.js 15 + Tailwind v4 + Vitest toolchain"`

### Task 2: Shared Zod contracts and blocked-copy source of truth

**Files:**
- Create: `src/lib/contracts/blocked.ts`, `src/lib/contracts/numeric.ts`, `src/lib/contracts/session.ts`, `src/lib/contracts/entities.ts`, `src/lib/contracts/receipt.ts`, `src/lib/contracts/preview.ts`, `src/lib/contracts/evidence.ts`, `src/lib/copy/blocked-copy.ts`
- Test: `src/lib/contracts/contracts.test.ts`

**Interfaces:**
- Produces (consumed by every later task; producers import these types and declare none locally): `BLOCKED_REASONS` (readonly tuple of the 20 literals in SPEC-BE §4.1 order), `BlockedReason`, `BlockedReceiptSchema`/`BlockedReceipt` (`{ status: "blocked", reason, explanation, safeNextAction, detail: Record<string, unknown>, asOf }`), `StageBlocked = { reason: BlockedReason; explanation: string; detail: Record<string, unknown> }` (the internal pre-HTTP shape every domain stage returns), `NumericFieldSchema`/`NumericField`, `SessionSchema`/`Session`, `RoutePlanStepSchema`/`RoutePlanStep` (SPEC-BE §3.4), `ExecutableQuoteSchema`/`ExecutableQuote` (SPEC-BE §5.1 **plus `lastValidBlockHeight: number`** — the §3.5 blockhash-validity context the preview's `BLOCKHASH_EXPIRED` check reads). Nested entity schemas in `entities.ts`, fields verbatim from SPEC-BE §5.1/§5.6: `ReferenceSnapshot` (`latestQuote {bp,ap,bs,as,t}`, mid, `lastClose`, `lastCloseSource`, `lastCloseSemantics`, `lastCloseBarDate`, `feed: "iex"`, `session`, `fetchedAt`, `observedAt`), `TokenMarketSnapshot`, `RouteHop` (hop fields + resolved pool identity + required fields + trade evidence + `verification: VerificationRecord`), `MultiplierEvidence` (api/onchain values, reasons, activation, history continuity, sources, hashes), `OnchainPauseEvidence` (`paused`, `transferHookProgramId`, hook state, authorities, `pausedObservedSlot`, `pausedObservedAt`, issuer status trio), `PreflightRecord` (required/actual USDC + SOL, `ataExists`, slot, `checkedAt`, `freshUntil`, assumptions, `taker` salted-hash redaction, `displayTaker` raw public address for UI display, `sufficient: boolean`, `shortfall?: { usdcBase: string; solLamports: string }` — populated by the receipt path when the funded taker cannot cover `amountUsd`), `DecodedInstruction` (program, name, mints, raw amounts), `IssuerTerms`-shaped doc references. `VerificationRecordSchema`/`VerificationRecord` per SPEC-BE §5.6: `{ provider: ProviderName, endpoint, state: "verified"|"degraded"|"unknown"|"blocked", identifiers, requestId?, requestHash?, responseHash, formulaVersion, priceBasis?, routerSetHash?, observedAt, fetchedAt }`; `ProviderName` = `"coingecko"|"geckoterminal"|"alpaca"|"xstocks"|"jupiter"|"solana_rpc"|"ondo_docs"`; `BadgeProvider` = `"coingecko"|"geckoterminal"|"alpaca"|"xstocks"|"jupiter"|"ondo"|"solana"` (the badge union — `solana_rpc:` scheme maps to `solana`, `ondo_docs:` to `ondo`). `ReceiptSchema`/`Receipt` (SPEC-BE §6.1 verbatim, nesting the entity schemas above), `PreviewResponseSchema`/`PreviewResponse` (SPEC-BE §6.2 **additively extended** with `routeHops: RouteHop[]`, `slippageBps: number`, `feeBps: number | null`, `platformFee: unknown | null` — ruled in Spec conflicts), `RiskItem`, `Warning`. `src/lib/copy/blocked-copy.ts`: `COPY_DECK: Record<BlockedReason, { whatFailed; whyItMatters; safeNextAction }>` — pure data, no React, the single source the pipeline (Task 26) reads to fill `explanation`/`safeNextAction` and the FE (Tasks 33/35) renders; plus `RISK_GROUP_TEXTS: string[]` (the five SPEC-UIUX §5.2 texts verbatim, consumed by Task 25's composer).

- [ ] **Step 1: Write the failing tests** — `contracts.test.ts` asserts: `BLOCKED_REASONS.length === 20`, frozen; unknown reason (`"MADE_UP_REASON"`) and 5xx-style `status` rejected by `BlockedReceiptSchema`; `priceBasis: "guess"` rejected; `Session` rejects `state: "OPEN"`; `ReceiptSchema.parse(FIXTURE_OK_NVDA)` keeps `risks.length <= 5` and parses the nested `reference`/`routeHops`/`onchain`/`multiplier` entity schemas; `PreviewResponseSchema` rejects non-base64 `unsignedTx` and requires the additive `routeHops`/`slippageBps` fields; `ExecutableQuote` requires `lastValidBlockHeight`; `COPY_DECK` has exactly the 20 keys, every entry's three parts non-empty; **banned-words scan** over every `COPY_DECK` + `RISK_GROUP_TEXTS` string: none matches `/\b(buy now|safe( buy)?|best|recommended|guaranteed|scored?|cheap)\b/i`, plus "approved" and "eligible" rejected as user claims (`/\b(you are|you're)\s+(approved|eligible)\b/i` — the footer notice's "local eligibility" is the sanctioned phrase and allow-listed), and "buy" appears only inside the sanctioned technical label "all-in buy premium".
- [ ] **Step 2: Run** — `pnpm vitest run src/lib/contracts` → FAIL (modules missing).
- [ ] **Step 3: Implement** — schemas field-for-field from SPEC-BE §5.1/§5.6/§6.1/§6.2/§6.3 (the spec text is the field map); `z.enum(BLOCKED_REASONS)` everywhere; `detail` defaults `{}`; timestamps `z.iso.datetime()`. The twenty deck entries: the five SPEC-UIUX §5.4 rows verbatim (`CG_STALE_TRADE`, `CG_ROUTE_POOL_MISMATCH`, `ONCHAIN_PAUSED`, `FUNDED_TAKER_INSUFFICIENT`, `SESSION_UNKNOWN`); the other fifteen written here, three-part and plain-language, one line each — `CG_POOL_FIELD_MISSING` ("A required liquidity-pool field was missing from the market data." / "Without it the route cannot be verified." / "Start over with a fresh quote."), `CG_POOL_FIELD_INVALID` ("A liquidity-pool field had an impossible value." / "The route data cannot be trusted." / "Start over with a fresh quote."), `CG_INSUFFICIENT_LIQUIDITY` ("This route does not have enough liquidity at your amount." / "The price cannot be trusted at this size." / "Try a smaller amount, or refresh later."), `CG_IDENTITY_CONFLICT` ("Two sources disagree about this token's identity." / "Ending up with the wrong token is the main risk this check prevents." / "Review the issuer's official documentation."), `CG_PROVIDER_UNAVAILABLE` ("A market-data provider is not responding." / "Without it, a verified comparison is impossible." / "Try again in a few minutes."), `TRANSFER_HOOK_FAILED` ("The token's transfer hook rejected the simulated route." / "The route may fail onchain even though it looks valid." / "Check back later, or review the issuer terms."), `QUOTE_EXPIRED` ("The quote has expired." / "Expired prices no longer reflect the market." / "Refresh for a new quote."), `BLOCKHASH_EXPIRED` ("The transaction's validity window has passed." / "An old transaction can no longer be used." / "Refresh to build a fresh transaction."), `SPOOFED_MINT` ("The selected token does not match the verified issuer asset." / "Imitation tokens are a real risk." / "Check the official mint shown below."), `STALE_REFERENCE` ("The share reference price is too old to use." / "A premium computed from it would be misleading." / "Refresh, or review the last close below."), `ROUTER_MISMATCH` ("The preview route differs from the quoted route." / "The receipt numbers would not match the transaction." / "Start over with a fresh quote."), `SIMULATION_FAILED` ("The simulated transaction did not run cleanly." / "Something in the route is not executable as shown." / "Start over, or review the issuer terms."), `MULTIPLIER_CONFLICT` ("Two sources disagree about the token's share multiplier." / "Your unit math could be wrong by the disagreement." / "Check back after the issuer resolves it."), `UNSUPPORTED_ASSET` ("This asset is not in the verified catalogue." / "Only verified assets get the full checks." / "Choose one of the verified assets shown."), `REGION_DISABLED` ("Preview is disabled for your declared region." / "The issuer restricts this token in your region; comparison stays available." / "Review the issuer's official restriction lists."); `RISK_GROUP_TEXTS` = SPEC-UIUX §5.2's five texts verbatim.
- [ ] **Step 4: Run** — `pnpm vitest run src/lib/contracts` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: shared zod contracts, entity schemas, and blocked-copy source of truth"`

### Task 3: Gate tooling library

**Files:**
- Create: `scripts/gates/lib.ts`
- Test: `scripts/gates/lib.test.ts`

**Interfaces:**
- Produces (consumed by Tasks 4–6, 20, 27, 59): `writeEvidence(name: string, data: unknown): Promise<string>` — writes pretty JSON under `evidence/day-1/<name>-<YYYY-MM-DD>.json` (or the explicit `dir` opt) and returns the path; `boundedBackoffFetch(url, init, opts { attempts = 3, baseMs = 2000 })` — retries on 429/5xx/network error with exponential backoff, throws `GateHttpError { status, body }` after the cap; `redact(obj)` — deep-clones and replaces any string matching `/^[1-9A-HJ-NP-Za-km-z]{32,44}$/` (base58) except keys named `*PUBLIC_ADDRESS*` / `mint` / `pool` / `ammKey` (public data stays); `checkpointNow(): { nowUtc: string, nowEt: string }`.
- Consumes: nothing repo-specific.

- [ ] **Step 1: Failing tests** — `lib.test.ts`: `writeEvidence("lib-test", { ok: true })` creates `evidence/day-1/lib-test-<date>.json` (test cleans up; `evidence/` is committed territory — write into a temp dir via the `dir` opt); `boundedBackoffFetch` against a stub fetch that 429s twice then 200s succeeds on attempt 3; one that always 429s throws `GateHttpError` with `status === 429` after exactly 3 attempts; `redact({ a: "5Ghx…44chars", mint: "So111…", note: "x" })` keeps `mint` and replaces `a`.
- [ ] **Step 2: Run** — `pnpm vitest run scripts/gates` → FAIL.
- [ ] **Step 3: Implement** — the four exports; scripts are tooling, never imported by product code (enforce in review; no `src/` import of `scripts/`).
- [ ] **Step 4: Run** — PASS. `pnpm typecheck` green.
- [ ] **Step 5: Commit** — `git commit -m "feat: gate evidence and http tooling"`

### Task 4: Gate A script — Analyst-key route coverage

**Files:**
- Create: `scripts/gate-a-route-coverage.ts`
- Modify: `package.json` (`gate:a` script)
- Test: `scripts/gate-a-route-coverage.test.ts`
- Create: `fixtures/providers/coingecko/rwas-list.json`, `fixtures/providers/coingecko/rwas-issuers-list.json`, `fixtures/providers/coingecko/rwa-nvda.json`, `fixtures/providers/coingecko/pool-hop.json`, `fixtures/providers/coingecko/pool-trades-fresh.json` (sanitized shapes modeled on the verified live docs: `/rwas/{id}` returns `tokens[]` with `platforms` (asset-platform → address) + `issuer_details.id`; pool attributes carry `reserve_in_usd`, `volume_usd.h24`, `base_token_price_usd`, `quote_token_price_usd`, `base_token_balance`, `quote_token_balance`, `base_token_liquidity_usd`, `quote_token_liquidity_usd`, `pool_created_at` as string numerics; trades carry `block_timestamp`, `volume_in_usd`, `is_anomalous`)

**Interfaces:**
- Consumes: Task 3 lib; `COINGECKO_API_KEY` from env (live run only).
- Produces: `pnpm gate:a [--symbol NVDA] [--offline-fixtures]` script; check functions exported for tests: `resolveIdentity(catalogue: string[], cg: CgClient): Promise<IdentityResult>`, `verifyRouteHops(routePlan, variantMint, cg): Promise<HopResult[]>`, `checkTradeFreshness(trades, nowMs): FreshnessResult`. These are the gate script's own frozen copies of the SPEC-BE §4 rules; the runtime route gate (Task 21) implements the same rules against the same fixture tests — the duplication is ruled in Spec conflicts (frozen evidence tooling; the shared fixture suite is the equivalence guard). The script also emits per-symbol data through the shared `scripts/gates/gate-result.ts` helper (Task 9) when invoked by Task 9's flow.

- [ ] **Step 1: Failing tests** — run in `--offline-fixtures` mode against the fixture JSONs (a stub `fetch` serves them): identity resolution finds NVDA's RWA id, the xStocks-variant Solana mint and the Ondo variant identity for NVDA, and resolves TSLA through the same endpoints (a missing second issuer for a non-judge asset does **not** fail check (1) — SPEC-BE §8 requires only that TSLA resolves); throws `CG_IDENTITY_CONFLICT` on a fixture with two conflicting mints; `verifyRouteHops` passes a one-hop NVDAx route and fails with `CG_ROUTE_POOL_MISMATCH` when a hop's `ammKey` is absent from pool data, `CG_POOL_FIELD_MISSING` when `reserve_in_usd` is absent, `CG_POOL_FIELD_INVALID` on a negative value, `CG_INSUFFICIENT_LIQUIDITY` on numeric zero reserve; `checkTradeFreshness` passes ≥1 non-anomalous trade within 24h, returns `CG_STALE_TRADE` for anomaly-only and for future-dated-only trades.
- [ ] **Step 2: Run** — FAIL (script missing).
- [ ] **Step 3: Implement** — the script: live mode fetches `/rwas/list`, `/rwas/issuers/list`, `/rwas/{id}?tokens=true&tokenized_market_data=true` (base `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`), requests a live Jupiter `/order` (no taker, `excludeRouters=jupiterz`, `slippageBps=50`, USDC→variant-mint, amount `100000000` base units = 100 USDC × 10^6) for each catalogue symbol, then runs checks (1)–(3) of SPEC-BE §8 Gate A; NVDA evidence to `evidence/day-1/gate-a-<date>.json`, per-symbol catalogue evidence to `evidence/catalogue/<symbol>/gate-a.json` (via `writeEvidence` with `dir`); stops at the first failed check with a `resolution` note field.
- [ ] **Step 4: Run** — `pnpm vitest run scripts/gate-a-route-coverage` → PASS; `pnpm typecheck` green.
- [ ] **Step 5: Commit** — `git commit -m "feat: gate A route-coverage script with fixture tests"`

### Task 5: Gate B script — funded mainnet smoke test

**Files:**
- Create: `scripts/gate-b-funded-smoke.ts`
- Modify: `package.json` (`gate:b` script)
- Test: `scripts/gate-b-funded-smoke.test.ts`
- Create: `fixtures/providers/jupiter/order-with-taker.json`, `fixtures/providers/jupiter/order-error-codes.json`, `fixtures/solana/simulate-ok.json`, `fixtures/solana/preflight-balances.json`

**Interfaces:**
- Consumes: Task 3 lib; env `SMOKE_TEST_TAKER_PUBLIC_ADDRESS`, `SOLANA_RPC_URL`, `SOLANA_CLUSTER` (live run only).
- Produces: `pnpm gate:b` script + exported `assertModeManual(res)`, `assertNoReceiverOrPayer(params)`, `decodeAndSimulate(base64Tx, rpc)` re-used by the offline tests; evidence to `evidence/day-1/gate-b-<date>.json`.

- [ ] **Step 1: Failing tests** — `assertModeManual` passes `mode:"manual"` and throws on `mode:"ultra"`; `assertNoReceiverOrPayer` throws when either param is present; decode step parses the fixture transaction (v0 base64) into instructions with program names and raw amounts; `decodeAndSimulate` (stubbed RPC) returns ok + logs, and maps a fixture program-error containing the NVDAx transfer-hook program to a `TRANSFER_HOOK_FAILED`-shaped result; errorCode fixtures: `transaction:""` + `errorCode:1|2` is a failure with the code preserved, never a preview; **the no-signing check builds its needles at runtime** — the script constructs `["/", "exe", "cute"].join("")` and `["send", "Trans", "action"].join("")` and spawns `grep -RE -- "<needle1>|<needle2>" scripts/ src/` via child_process, asserting exit 1 — so the script's own source (which contains the fragments) cannot match.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — the script runs, in order: preflight balances (USDC ≥ `inputUSDC` + $1 buffer = 101 USDC in base units for the $100 quote, matching Task 24's formula; SOL ≥ 5000 + prioritization estimate + ATA rent if missing + margin, matching Task 24's formula), `/order` **with** `taker` (same router policy as Task 4), `mode="manual"` assertion, full route coverage re-check via CoinGecko (checks of Task 4 against the taker route), `simulateTransaction` with `sigVerify:false, replaceRecentBlockhash:true`, Dflow/OKX behavior assertion (`receiver`/`payer` absent from request; documented expectation), and the runtime-constructed no-signing grep. No signing, no broadcast anywhere. Evidence via `writeEvidence`.
- [ ] **Step 4: Run** — `pnpm vitest run scripts/gate-b-funded-smoke` → PASS; `pnpm typecheck` green.
- [ ] **Step 5: Commit** — `git commit -m "feat: gate B funded smoke script with fixture tests"`

### Task 6: Gate C script — Alpaca snapshot semantics

**Files:**
- Create: `scripts/gate-c-alpaca-semantics.ts`
- Modify: `package.json` (`gate:c` script)
- Test: `scripts/gate-c-alpaca-semantics.test.ts`
- Create: `fixtures/providers/alpaca/snapshot-1630.json`, `fixtures/providers/alpaca/snapshot-premarket.json`, `fixtures/providers/alpaca/calendar.json`, `fixtures/providers/alpaca/clock.json`

**Interfaces:**
- Consumes: Task 3 lib; env `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY` (live run only).
- Produces: `pnpm gate:c --checkpoint 1630|pre_market`; `type ReferenceSemantics = { lastCloseSource, lastCloseSemantics, iexQuoteHours, verifiedAt, checkpoints: { "1630": CheckpointResult, "pre_market": CheckpointResult } }` (the one type; Task 10 parses it, Task 15 selects via `semanticsFor`); `selectLastClose(snapshot, checkpoint): { lastCloseSource: "dailyBar.c"|"prevDailyBar.c", lastCloseSemantics: "regular_session_close"|"extended_hours_inclusive"|"previous_regular_close" }`; writes `config/reference-semantics.json` `{ lastCloseSource, lastCloseSemantics, iexQuoteHours, verifiedAt, checkpoints: { "1630": ..., "pre_market": ... } }` (merged across checkpoint runs) and `evidence/day-1/gate-c-<checkpoint>-<date>.json`.

- [ ] **Step 1: Failing tests** — against fixtures: snapshot on Basic available (fields present, `dailyBar.c > 0`); `selectLastClose` at the 16:30 ET fixture classifies per the fixture's embedded expected-semantics field and never labels an extended-inclusive close as `regular_session_close`; PRE_MARKET fixture falls back to `prevDailyBar.c` with `previous_regular_close`; calendar fixture yields an early-close date whose session boundary is the early close, not 16:00; missing credentials make the script exit 1 with a config-error note (not a fetch).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — the script checks latest-snapshot availability on Basic, records `latestQuote` bid/ask non-zero-ness, records actual IEX quote hours from quote timestamps observed at the checkpoint, classifies `dailyBar.c` semantics (regular close vs extended-hours-inclusive) per checkpoint, merges `config/reference-semantics.json`, and writes evidence. Auth headers `APCA-API-KEY-ID` / `APCA-API-SECRET-KEY` against `https://data.alpaca.markets` (snapshot/quotes) and `https://api.alpaca.markets` (calendar/clock).
- [ ] **Step 4: Run** — `pnpm vitest run scripts/gate-c-alpaca-semantics` → PASS; `pnpm typecheck` green.
- [ ] **Step 5: Commit** — `git commit -m "feat: gate C alpaca semantics script with fixture tests"`

### Task 7: Gate A live run (NVDA + TSLA evidence)

**Files:**
- Create: `evidence/day-1/gate-a-<date>.json`, `evidence/catalogue/nvda/gate-a.json`, `evidence/catalogue/nvda/manifest.json`, `evidence/catalogue/tsla/gate-a.json`, `evidence/catalogue/tsla/manifest.json`, `fixtures/solana/nvdax-mint.json`
- Create: `scripts/capture-nvdax-mint.ts` (one-shot evidence capture)

**Interfaces:**
- Consumes: Task 4 script; `COINGECKO_API_KEY`, `SOLANA_RPC_URL` from the secret env.
- Produces: committed, sanitized Day-1 evidence; `fixtures/solana/nvdax-mint.json` — the recorded jsonParsed mint account consumed by Task 16's parser tests; TSLA's partial gate evidence consumed by Task 20.

- [ ] **Step 1: Preflight** — `test -s ~/Documents/secret/stocksense/.env` (never print it); `grep -c '^COINGECKO_API_KEY='` → 1; `grep -c '^SOLANA_RPC_URL='` → 1. Absent ⇒ report `BLOCKED` with the missing name — never fabricate.
- [ ] **Step 2: Run Gate A** — `pnpm gate:a` — expect the summary `gate A: PASS identity (2 assets) / hops (all verified) / trades (fresh)`; serialized calls, ≥2.1s between Jupiter requests; a 429 after bounded backoff ⇒ stop, record, report `BLOCKED` (stop-and-fix, never relax).
- [ ] **Step 3: Capture the mint fixture** — `pnpm tsx scripts/capture-nvdax-mint.ts` fetches NVDAx mint `getAccountInfo(… jsonParsed)` and writes the sanitized parsed account to `fixtures/solana/nvdax-mint.json` (public onchain data; verify no key material, only mint/extensions/authorities).
- [ ] **Step 4: Record evidence manifest** — `evidence/catalogue/<symbol>/manifest.json`: `{ symbol, rwaId, xstocksMint, issuerMintFromDocs: { mint, url, observedAt }, ondoVariantId?, issuerIds, issuerDocs: { xstocksTermsUrl, ondoDocsUrl? }, verifiedAt, sources: [endpoint…], notes }` for NVDA and TSLA. `issuerMintFromDocs.mint` is the mint string **as published in the issuer's documentation** (read from the issuer docs pages linked from the verified identity — the xStocks docs URL is `unverified — confirm first` at this step); it is the third leg of the mint cross-check Tasks 14 and Gate A's check (1) perform (PRD DoD #1 "verified against issuer documentation"). The `issuerDocs` URLs are what Task 42's terms dialog links.
- [ ] **Step 5: Gate ruling** — PASS criterion (SPEC-BE §8, quoted in the evidence file): all three check groups clean for NVDA **and** TSLA identity checks. PASS ⇒ commit (`git commit -m "chore: day-1 gate A evidence"`); FAIL ⇒ do not commit a "pass", record the failure + resolution note in the evidence file, commit that, and report `BLOCKED` with the failing check — the lane holds for stop-and-fix (PRD §6).
- [ ] **Step 6: Verify** — `git status --short` shows only the evidence + fixture files; `pnpm test` still green (no product code changed).

### Task 8: Gate B live run — RECTOR-GATED

**RECTOR-GATED:** Supply a funded mainnet public address (not necessarily the final demo taker) with USDC ≥ `inputUSDC` + $1 buffer (= 101 USDC for the $100 quote) and SOL for fees/rent incl. possible ATA creation. Controller adds it as `SMOKE_TEST_TAKER_PUBLIC_ADDRESS` to the secret env; no private key is ever requested.

**Files:**
- Create: `evidence/day-1/gate-b-<date>.json`

**Interfaces:**
- Consumes: Task 5 script; env `SMOKE_TEST_TAKER_PUBLIC_ADDRESS`, `SOLANA_RPC_URL`.

- [ ] **Step 1: Preflight** — `grep -c '^SMOKE_TEST_TAKER_PUBLIC_ADDRESS='` → 1; validate the value parses as a Solana pubkey (base58, 32 bytes) **without printing it**; the address is public data and may appear in committed evidence per ADR-006.
- [ ] **Step 2: Run Gate B** — `pnpm gate:b` — expect `gate B: PASS preflight / order (mode=manual) / transferHook simulation / dflow-okx / route coverage` and the runtime-constructed no-signing grep clean.
- [ ] **Step 3: Gate ruling** — PASS criterion (SPEC-BE §8): all checks green including the NVDAx transfer-hook simulation; **no unfunded fallback proceeds**. PASS ⇒ commit `git commit -m "chore: day-1 gate B evidence"`; any failure ⇒ record evidence + resolution, commit, report `BLOCKED` — the lane holds for stop-and-fix per PRD §6.

### Task 9: Gate C live run and NVDA catalogue admission — RECTOR-GATED

**RECTOR-GATED:** Confirm Alpaca Basic credentials exist in `~/Documents/secret/stocksense/.env` (B.4 provisioning row: `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY`).

**Files:**
- Create: `scripts/gates/gate-result.ts`, `src/lib/config/evidence.generated.ts` (generated), `config/reference-semantics.json` (written by the script), `evidence/day-1/gate-c-1630-<date>.json`, `evidence/day-1/gate-c-pre_market-<date>.json`, `evidence/catalogue/nvda/gate-result.json`, `evidence/catalogue/nvda/onchain.json`, `evidence/catalogue/nvda/multiplier.json`
- Modify: `package.json` (gate scripts if needed)

**Interfaces:**
- Consumes: Tasks 4's gate-a evidence (both symbols), Task 8's gate-b evidence, the Solana/xStocks read shapes recorded live.
- Produces: the committed `config/reference-semantics.json` Task 15's adapter reads; the shared `writeGateResult(symbol, result): GateResult` helper (`scripts/gates/gate-result.ts`) whose output schema is `{ symbol, rwaId, xstocksMint, ondoVariantId?, pass, checks: { identity, routeCoverage, tradeFreshness, onchainExtensions, multiplierContract }, verifiedAt, notes }` — the **only** writer of any `gate-result.json` (never hand-edited); NVDA's `evidence/catalogue/nvda/gate-result.json` (admitting NVDA — without it the judge path answers `UNSUPPORTED_ASSET`); `src/lib/config/evidence.generated.ts` exporting `EVIDENCE = { supportedAssets: SupportedAsset[], manifests: Record<string, Manifest> }`, regenerated by this task and Task 20 — an imported module, therefore bundled into the serverless function regardless of file tracing (the runtime-fs-reads fallback from Plan decisions).

- [ ] **Step 1: Preflight** — `grep -c '^ALPACA_API_KEY_ID='` → 1 and `grep -c '^ALPACA_API_SECRET_KEY='` → 1 (never print).
- [ ] **Step 2: Run checkpoint 1630** — `pnpm gate:c --checkpoint 1630` — must execute between 16:25–16:45 ET on a trading day; if the wall clock is outside the window, the script exits 1 with `outside checkpoint window` and the report notes the next window (do not fake a timestamp).
- [ ] **Step 3: Run checkpoint pre_market** — `pnpm gate:c --checkpoint pre_market` — must execute during the next PRE_MARKET window (04:00–09:30 ET; **on a weekend start this can hold the lane until the Tuesday window** — the report says so explicitly rather than skipping).
- [ ] **Step 4: Record NVDA's §9.3 evidence and admit it** — capture NVDA's live onchain extension reads and xStocks multiplier/status into `evidence/catalogue/nvda/onchain.json` + `multiplier.json` (same shape as Task 20's TSLA files — SPEC-BE §9.3 requires them for every catalogue asset), then run the shared helper: `pnpm tsx scripts/gates/gate-result.ts nvda --from-gates` assembles `{ symbol, rwaId, xstocksMint, ondoVariantId?, pass, checks, verifiedAt, notes }` from the gate-a/gate-b/gate-c/onchain/multiplier evidence and writes `evidence/catalogue/nvda/gate-result.json`; regenerate `src/lib/config/evidence.generated.ts`.
- [ ] **Step 5: Gate ruling** — PASS criterion (SPEC-BE §8): snapshot available on Basic, semantics unambiguous at both checkpoints, IEX hours recorded, `config/reference-semantics.json` complete with both checkpoints, and NVDA's `gate-result.json` has `pass: true`. Ambiguous semantics ⇒ stop (hard-stop per SPEC-BE §8) ⇒ report `BLOCKED` with the ambiguity; PASS ⇒ `git commit -m "chore: day-1 gate C evidence, reference semantics, and NVDA catalogue admission"`.

## Phase 1 — Backend pipeline (batch 1)

*Purpose: the server-only provider boundary and the fail-closed domain pipeline per SPEC-BE §2–§7, ending in the two API routes and the live reliability run. Every module is pure-or-store-injected and tested against recorded fixtures; nothing here calls a live service except the two marked evidence runs.*

### Task 10: Env and catalogue configuration

**Files:**
- Create: `src/lib/config/env.ts`, `src/lib/config/catalogue.ts`, `src/lib/config/reference-semantics.ts`
- Modify: `config/reference-semantics.json` (exists from Task 9)
- Test: `src/lib/config/config.test.ts`

**Interfaces:**
- Produces: `envSchema` (zod) parsing every variable in `.env.example` (incl. `VERCEL_PROJECT_PRODUCTION_URL?`, system-provided by Vercel); `loadEnv(): Env` — `COINGECKO_API_KEY`, `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY`, `JUPITER_API_KEY?`, `SOLANA_RPC_URL`, `SOLANA_CLUSTER` (literal `mainnet-beta` — any other value is a parse error), `REFERENCE_FEED` (literal `alpaca_basic_iex` — the only allowed slice value), `ASSET_CATALOGUE` (CSV, default `"NVDA,TSLA"`), `REGION_POLICY` (enum `"proposed_no_gate"|"gating"`, default `"proposed_no_gate"`), `SMOKE_TEST_TAKER_PUBLIC_ADDRESS?`, `FUNDED_TAKER_PUBLIC_ADDRESS?`, `JUPITER_KEYLESS_NORMAL_BUDGET_PER_MINUTE` (default 24), `JUPITER_PREVIEW_RESERVE_PER_MINUTE` (default 6), `UPSTASH_REDIS_REST_URL?`, `UPSTASH_REDIS_REST_TOKEN?`, `DATABASE_URL?` (read, never used in slice code paths), `DIAGNOSTIC_SALT?` (Task 11's `redactAddress`; per-process random fallback when absent). `AmountUsdSchema` — decimal with ≤ 2 fraction digits, `0 < x ≤ 100000` (consumed by Tasks 26 and 38). `loadSupportedAssets(): SupportedAsset[]` — for each symbol in `ASSET_CATALOGUE`, admitted iff the gate-result file (preferred: `EVIDENCE.supportedAssets` from `src/lib/config/evidence.generated.ts`; fallback: fs-read `evidence/catalogue/<symbol>/gate-result.json` — the runtime-fs-reads rule in Plan decisions) parses `{ pass: true }`; returns `{ symbol, rwaId, xstocksMint }` entries (rwaId/mint from the gate-result file); `loadReferenceSemantics(): ReferenceSemantics | null` (null ⇒ downstream `STALE_REFERENCE`).

- [ ] **Step 1: Verify `.env.example`** — the new names are already present (added in the plan commit): the two Upstash names, the eight Neon names, `SDD_FIXTURES`, and `VERCEL_PROJECT_PRODUCTION_URL`, each with its comment. `grep -c` each name ⇒ ≥ 1; add nothing new in this task.
- [ ] **Step 2: Failing tests** — `config.test.ts`: env schema rejects `SOLANA_CLUSTER=devnet`; rejects `REGION_POLICY=sometimes`; `loadSupportedAssets` with a temp `ASSET_CATALOGUE=NVDA,TSLA,SPY` + fixture evidence (TSLA pass, SPY absent) returns `["NVDA","TSLA"]` and treats SPY as never-configured; a `gate-result.json` with `pass:false` excludes the symbol; `loadReferenceSemantics` returns null on a missing/incomplete file and parses the Task 9 shape.
- [ ] **Step 3: Run** — FAIL → **Step 4: Implement** → **Step 5: Run** PASS, `pnpm typecheck` green.
- [ ] **Step 6: Commit** — `git commit -m "feat: env schema and evidence-gated catalogue config"`

### Task 11: KV backends and receipt/session store

**Files:**
- Create: `src/lib/store/kv.ts`, `src/lib/store/memory-kv.ts`, `src/lib/store/upstash-kv.ts`, `src/lib/store/receipt-store.ts`
- Test: `src/lib/store/kv.test.ts`

**Interfaces:**
- Produces: `interface KvStore { get(key: string): Promise<string | null>; set(key: string, value: string, opts?: { exSeconds?: number }): Promise<void>; del(key: string): Promise<void>; runScript(name: "jupiterAcquire" | "jupiterDedup", keys: string[], args: string[]): Promise<unknown>; ping(): Promise<boolean> }` — named scripts, not raw Lua: the Upstash backend maps each name to its Lua body; MemoryKv implements the same two scripts atomically in-process (an in-memory store cannot execute Lua text); `makeKvStore(env): KvStore` — Upstash REST (`Redis.fromEnv()` semantics over the two `UPSTASH_*` vars) when `UPSTASH_REDIS_REST_URL` is set, else `MemoryKv`; `saveReceipt(kv, receipt): Promise<void>` (key `receipt:<receiptId>`, `exSeconds: 86400`), `loadReceipt(kv, receiptId): Promise<Receipt | null>`; plus `redactAddress(addr: string): string` — the SPEC-BE §10 rotating salted-hash diagnostic form (salt from `env.DIAGNOSTIC_SALT`; when absent, a per-process `crypto.randomBytes(16)` salt — hashes not stable across restarts, acceptable for diagnostics; never logged), used by Task 24.

- [ ] **Step 1: Failing tests** — one shared behavior suite run against both backends (MemoryKv directly, Upstash via an injected stub transport): set/get roundtrip; `exSeconds` expiry under fake timers; `del`; `runScript("jupiterAcquire", …)` returns the `[count, ts]` shape Task 12 consumes and is atomic (two concurrent calls never over-admit); `redactAddress` is deterministic per salt and never returns the input; `saveReceipt`/`loadReceipt` roundtrip a `ReceiptSchema`-valid fixture; loading an unknown id returns null.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** (Upstash backend wraps `@upstash/redis`; each named script maps to `redis.eval(luaBody, keys, args)`) → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: kv store backends and 24h receipt store"`

### Task 12: Jupiter queue (shared token bucket)

**Files:**
- Create: `src/lib/queue/jupiter-queue.ts`
- Test: `src/lib/queue/jupiter-queue.test.ts`

**Interfaces:**
- Consumes: `KvStore` (Task 11), env budgets (Task 10), Task 2 contracts (`ExecutableQuote`, `Session`, `RoutePlanStep`).
- Produces: `class JupiterQueue { constructor(kv: KvStore, opts: { normalPerMinute: number; reservePerMinute: number; minSpacingMs: number }) ; acquire(kind: "normal" | "reserve"): Promise<{ admitted: boolean; retryAfterMs: number }> ; dedupKeyFor(req: QuoteOnlyRequest): string ; getDedupQuote(key: string, expectedRouterSetHash?: string): Promise<{ hit: true; quote: ExecutableQuote; routePlan: RoutePlanStep[]; routerSetHash: string } | { hit: false }> ; putDedupQuote(key: string, ttlSeconds: number, payload: { routerSetHash: string; quote: ExecutableQuote; routePlan: RoutePlanStep[] }): Promise<void> }` where `QuoteOnlyRequest = { inputMint, outputMint, amountBase: string, side: "buy", slippageBps: number, sessionState: Session["state"] }` — the key carries everything SPEC-BE §5.7 names (mints, amount, side, price policy, **session state**; the stored `routerSetHash` is returned on a hit and compared against `expectedRouterSetHash` only when provided, so a cache hit is never conflated with a hash mismatch).

- [ ] **Step 1: Failing tests** — (fake timers) 24 `normal` admissions succeed then the 25th is refused with `retryAfterMs > 0`; with the minute window reset, `reserve` admits up to 6 and refuses the 7th; a `normal` request when 24 normal are consumed but reserve remains is refused (reserve is not a normal overflow); spacing: two admissions ≥ 2100 ms apart (third admitted only after the window); dedup: `getDedupQuote` misses until `putDedupQuote` stores a payload, then hits within ttl for the same `QuoteOnlyRequest` and misses for a different amount **or a different `sessionState`**; a hit is served only when the stored `routerSetHash` equals `expectedRouterSetHash` (mismatch ⇒ `{ hit: false }`, not a conflated boolean); the dedup entry expires with the quote TTL; **behavioural taker assertion**: Task 23's `getTakerTransaction` never calls `getDedupQuote`/`putDedupQuote` (spy on the kv — asserted here against a stub caller, re-asserted in Task 23).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** — atomic scripts via `kv.runScript` (`jupiterAcquire`: sliding window counters `jupq:normal`/`jupq:reserve` + last-admit timestamp; `jupiterDedup`: set-if-absent with TTL) → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: shared jupiter token bucket queue with quote-only dedup"`

### Task 13: CoinGecko client

**Files:**
- Create: `src/lib/providers/coingecko.ts`, `src/lib/providers/http.ts`
- Modify: `scripts/gates/lib.ts` (import + re-export `ProviderUnavailableError` as `GateHttpError`; drop the duplicated fetch helper)
- Test: `src/lib/providers/coingecko.test.ts`
- Create: `fixtures/providers/coingecko/rwas-markets.json`, `fixtures/providers/coingecko/rwa-tickers.json`, `fixtures/providers/coingecko/tokens-multi.json`, `fixtures/providers/coingecko/token-info.json`, `fixtures/providers/coingecko/sol-price.json`

**Interfaces:**
- Consumes: env, `boundedBackoffFetch` semantics (re-implemented in `src/lib/providers/http.ts` — move Task 3's helper here so product code owns one copy and `scripts/gates/lib.ts` imports from `src/lib/providers/http.ts`; delete the duplicated copy from the gate lib in the same task, re-exporting `ProviderUnavailableError` under the gate lib's `GateHttpError` name so Task 3's tests hold).
- Produces: `createCoingeckoClient(opts: { apiKey: string | null; fetchImpl?: typeof fetch; now?: () => number; cache?: Map<string, { at: number; ttlMs: number; body: unknown }> })` returning: `rwasList()`, `issuersList()`, `rwaById(id)`, `issuerById(id)` (`GET /rwas/issuers/{id}`, daily TTL, ≤ 2 calls — the §3.1 issuer cross-check), `rwaMarkets(ids)`, `solPrice()` (`/simple/price?ids=solana&vs_currencies=usd`, TTL 30s — the verified SOL/USD for the network-fee estimate), `rwaTickers(id)`, `tokensMulti(addresses)`, `poolByAddress(ammKey)`, `poolTrades(poolAddress)`, `tokenInfo(address)` — each zod-parsed into narrow domain types; `class ProviderUnavailableError extends Error` thrown after 3 bounded attempts on 429/5xx; **401/403 are not retried** — thrown immediately as `ProviderUnavailableError` with the status in the message and never logged with the key; TTLs exactly: catalogue/issuers/issuerById 24h, rwaById/markets/tokensMulti/pools 30s, tickers 15s, trades 10s, tokenInfo 5min, solPrice 30s; `budget(): { calls: number }` counter. Missing `apiKey` ⇒ every method throws `ProviderUnavailableError` immediately (fail-closed).

- [ ] **Step 1: Failing tests** — fixture-served fetch: each method parses its fixture into its domain type (assert specific verified fields: `tokens[].platforms` keys, `issuer_details.id`, pool attributes string numerics, trade `is_anomalous`, `solPrice()` returns a number); cache: two calls within TTL = 1 fetch; TTL boundaries honored per endpoint family; 429→429→429 throws `ProviderUnavailableError` after exactly 3 attempts; 401 throws immediately with exactly 1 fetch; null apiKey throws without fetching; `budget().calls` counts upstream fetches only.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: coingecko client with cache ttls, budget counter, bounded backoff"`

### Task 14: Canonical identity resolution

**Files:**
- Create: `src/lib/domain/identity.ts`
- Test: `src/lib/domain/identity.test.ts`

**Interfaces:**
- Consumes: `CoingeckoClient` (Task 13), `loadSupportedAssets` (Task 10).
- Produces: `type TokenVariant = { kind: "xstocks" | "ondo", coinId: string, issuerId: string, issuerName: string, mint: string | null, rawSymbol: string, decimals: number | null }`; `type IdentityResult = { underlying: { symbol, rwaId }, xstocks: TokenVariant, ondo: TokenVariant | null }`; `resolveIdentity(symbol, supported, cg): Promise<IdentityResult>`; throws `IdentityConflictError` (maps to `CG_IDENTITY_CONFLICT` in Task 26) on: multiple xStocks-issuer tokens with Solana platforms, a three-way mint mismatch — CoinGecko `tokens[].platforms.solana` vs the gate-result `xstocksMint` vs the **issuer-docs mint** recorded in the manifest (`issuerMintFromDocs`, Task 7) — or a missing issuer. `resolveIdentity` requires the admitted asset's gate-result entry (via `loadSupportedAssets`) and cross-checks all three mint sources.

- [ ] **Step 1: Failing tests** — fixtures: NVDA resolves `{ xstocks.mint = manifest mint, ondo != null }`; TSLA without an Ondo variant in fixtures resolves `ondo: null` (single-issuer state downstream); conflicting double-mint fixture throws `IdentityConflictError`; unsupported symbol throws `UnsupportedAssetError` (maps to `UNSUPPORTED_ASSET`); manifest-mint mismatch throws `IdentityConflictError`.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: canonical rwa identity resolution with conflict detection"`

### Task 15: Reference feed adapter (Alpaca)

**Files:**
- Create: `src/lib/providers/alpaca.ts`, `src/lib/domain/reference.ts`, `src/lib/domain/session.ts`
- Test: `src/lib/domain/reference.test.ts`

**Interfaces:**
- Consumes: `loadReferenceSemantics` (Task 10); Alpaca REST (headers `APCA-API-KEY-ID`/`APCA-API-SECRET-KEY`).
- Produces: `createAlpacaClient(opts)` → `getSnapshot(symbol)`, `getLatestQuote(symbol)`, `getCalendar(start, end)`, `getClock()`; `deriveSession(calendarRow, clock, nowUtc): Session` (SPEC-BE §5.4 rules exactly; early close moves the boundary); `semanticsFor(session, config: ReferenceSemantics)` — `PRE_MARKET` ⇒ `checkpoints.pre_market ?? checkpoints["1630"]`, `AFTER_HOURS`/`CLOSED` ⇒ `checkpoints["1630"]`, `REGULAR` ⇒ fresh-quote path (lastClose is context only); `buildReferenceSnapshot(input: { symbol, alpaca, semantics, nowUtc }): Promise<{ snapshot: ReferenceSnapshot } | { blocked: StageBlocked }>` — `ReferenceSnapshot` per SPEC-BE §5.1 with `lastCloseSource`/`lastCloseSemantics`/`feed: "iex"`; `REGULAR` requires `latestQuote` ≤ 15s old with non-zero bid/ask else `STALE_REFERENCE`; calendar/clock unavailable ⇒ `SESSION_UNKNOWN`; missing/incomplete semantics config ⇒ `STALE_REFERENCE`. Pinned blocked `detail` payloads (typed in Task 2's entities): `STALE_REFERENCE` ⇒ `{ reference: ReferenceSnapshot (lastClose + source + semantics + bar date preserved — SPEC-BE §7 "offer lastClose separately"), quoteAgeMs, lastGoodUpdate }`; `SESSION_UNKNOWN` ⇒ `{ calendarError: string }`. Entity types are imported from `@/lib/contracts` — none declared locally.

- [ ] **Step 1: Failing tests** — session fixtures (all via calendar/clock fixture rows): 16:30 ET on a regular 09:30–16:00 day ⇒ `AFTER_HOURS`; PRE_MARKET/REGULAR/CLOSED boundaries; weekend; holiday row; early close ⇒ boundary at the early close; PRE_MARKET uses the AFTER_HOURS `dailyBar.c`/`prevDailyBar.c` fallback; **`test lastClose never labelled regular when extended-inclusive`** — a snapshot whose `dailyBar.t` is 16:29:58 ET with extended-trade semantics from the config renders `lastCloseSemantics: "extended_hours_inclusive"` and the summary label text carries the IEX-only wording; `test missing semantics config fails closed STALE_REFERENCE`; zero bid/ask ⇒ `STALE_REFERENCE`; quote 16s old in REGULAR ⇒ `STALE_REFERENCE`; calendar fetch failure ⇒ `SESSION_UNKNOWN`.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: alpaca reference adapter with session machine and fail-closed lastClose"`

### Task 16: Solana RPC client

**Files:**
- Create: `src/lib/providers/solana.ts`
- Test: `src/lib/providers/solana.test.ts`

**Interfaces:**
- Consumes: `@solana/web3.js` `Connection`; fixture `fixtures/solana/nvdax-mint.json` (Task 7).
- Produces: `type MintExtensionState = { paused: boolean | null; transferHookProgramId: string | null; scaledMultiplier: string | null; newScaledMultiplier: string | null; newMultiplierEffectiveTimestamp: number | null; mintAuthority: string | null; freezeAuthority: string | null; decimals: number | null; tokenProgram: string | null }`; `createSolanaClient(opts { rpcUrl, fetchImpl? })` → `getMintExtensions(mint): Promise<MintExtensionState>` (parses `data.parsed.info.extensions[]` discriminants for the pausable / transfer-hook / scaled-UI-amount configs — assert the recorded fixture's exact names during the RED test and pin them in the report), `getUsdcAtaBalance(owner): Promise<{ exists: boolean; uiAmount: number; baseUnits: string; rentLamportsNeeded: number | null }>`, `getBlockHeight(): Promise<number>`, `simulateUnsignedTx(base64Tx): Promise<{ ok: boolean; logs: string[]; err: unknown }>` (options `{ sigVerify: false, replaceRecentBlockhash: true, innerInstructions: true }`); every method throws `ProviderUnavailableError` on transport failure after 3 bounded attempts.

- [ ] **Step 1: Failing tests** — parser test against the recorded fixture: decimals, token program, authorities, and the three extension states extracted (the observed §5.8 values — `paused=false`, `transferHook.programId=null`, `scaledUiAmountConfig.multiplier="1.001701196801074"`, `newMultiplier="1.0028200945446666"`, `newMultiplierEffectiveTimestamp=1796175000` — are the known answer); a synthetic fixture with `paused=true` parses `paused=true`; `getUsdcAtaBalance` fixture: missing ATA ⇒ `exists:false` with `rentLamportsNeeded` > 0; `simulateUnsignedTx` passes the exact options object (spy assertion).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: read-only solana rpc client for token-2022 extensions and simulation"`

### Task 17: xStocks client (SS-20 contract)

**Files:**
- Create: `src/lib/providers/xstocks.ts`, `fixtures/providers/xstocks/multiplier.json`, `fixtures/providers/xstocks/multiplier-history.json`, `fixtures/providers/xstocks/status.json`
- Test: `src/lib/providers/xstocks.test.ts`

**Interfaces:**
- Produces: `createXstocksClient(opts { fetchImpl? })` → `getMultiplier(symbol): Promise<{ currentMultiplier: string, newMultiplier: string | null, activationDateTime: string | null, reason: "FeeAccrual"|"Dividend"|"Split"|"ReverseSplit"|"Administrative" } | null>`, `getMultiplierHistory(symbol): Promise<Array<{ reason, multiplier, previousMultiplier, activationDateTime }>>`, `getIssuerStatus(symbol): Promise<{ isMarketTradingHalted: boolean, isAtomicTradingHalted: boolean, allowedOperations: string[] }>`; base `https://api.xstocks.com` (unverified — confirm first against docs.xstocks.fi during this task and record the confirmed base URL in the report; the contract shapes are pinned by SPEC-BE §3.3).

- [ ] **Step 1: Failing tests** — request-spy assertions are the point: `getMultiplier`/`getMultiplierHistory` are called with the URL ending exactly `?network=Solana` (case-sensitive; a client built to send `network=solana` fails the test); `getIssuerStatus` is called with **no** query string; response fixtures parse into the return types; an unknown `reason` value (`"Other"`) rejects the zod parse (no invented enum).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: xstocks multiplier and status client with exact ss-20 contract"`

### Task 18: Multiplier dual-source gate

**Files:**
- Create: `src/lib/domain/multiplier.ts`
- Test: `src/lib/domain/multiplier.test.ts`

**Interfaces:**
- Consumes: Task 16 `MintExtensionState.scaledMultiplier`, Task 17 client.
- Produces: `evaluateMultiplier(input: { xstocks: ReturnType<getMultiplier>, history, onchainScaled: string | null, nowMs: number }): { status: "pass" | "blocked"; evidence: MultiplierEvidence; blockReason?: "MULTIPLIER_CONFLICT"; diagnostic?: { apiValue, onchainValue, reason, activationDateTime, sources: string[] } }` — routine `Dividend` auto-passes only on agreement + continuous history + no pending conflict; `Split`/`ReverseSplit`/`Administrative`/`FeeAccrual`/unknown require agreement **and** now ∉ [activationDateTime − 15min, +15min]; conflict (values differ) ⇒ blocked with both values, reasons, activation times, source links, hashes in `diagnostic`.

- [ ] **Step 1: Failing tests** — routine Dividend agreeing passes; Dividend with history gap (`previousMultiplier` discontinuity) blocks; `Split` agreeing but now 10 min before activation blocks; same 16 min after activation passes; a pending routine `Dividend` **inside** the 15-minute window blocks (SPEC-BE §5.8: pending changes "do not block outside the pause window" — inside it they do); disagreement blocks with a diagnostic carrying both values; `null` onchainScaled blocks; a `null` xStocks record blocks (unknown ≠ agreement).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: dual-source multiplier gate with activation pause"`

### Task 19: Onchain pause and hook gate

**Files:**
- Create: `src/lib/domain/onchain.ts`
- Test: `src/lib/domain/onchain.test.ts`

**Interfaces:**
- Consumes: Task 16 state, Task 17 `getIssuerStatus`.
- Produces: `evaluateOnchainGate(input: { extensions: MintExtensionState, issuerStatus, sessionState: Session["state"], simulation?: { ok: boolean; err: unknown } }): { blocked: null | { reason: "ONCHAIN_PAUSED" | "TRANSFER_HOOK_FAILED"; explanation; detail }, warning: string | null, evidence: OnchainPauseEvidence }` — `paused=true` ⇒ `ONCHAIN_PAUSED` regardless of issuer flags; an enforced-hook rejection (passed in as `simulation` with `ok: false` and the hook program in the error) ⇒ `TRANSFER_HOOK_FAILED`; issuer `isMarketTradingHalted=true` with onchain unpaused ⇒ `warning` **only when `sessionState !== "REGULAR"`** (SPEC-BE §7: "warning outside regular hours") — during `REGULAR` the halt is display context alone, no warning, no block.

- [ ] **Step 1: Failing tests** — **`test issuer halt with onchain unpaused warns and permits`** (the observed 2026-12-02 fixture: halt=true, paused=false, hook=null, session AFTER_HOURS ⇒ blocked null, warning non-null, evidence recorded); **`test onchain paused blocks regardless of issuer flags`** (paused=true with halt=false ⇒ ONCHAIN_PAUSED); `test halt during REGULAR neither warns nor blocks` (halt=true, paused=false, session REGULAR ⇒ warning null); `simulation` present with `ok:false` + hook program ⇒ `TRANSFER_HOOK_FAILED`; no `simulation` ⇒ never a hook block; evidence captures observed slot/timestamp passthrough fields.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: onchain pause authority gate with halt-vs-pause semantics"`

### Task 20: TSLA catalogue-entry gate

**Files:**
- Create: `scripts/gate-e-catalogue-entry.ts`
- Modify: `package.json` (`gate:e` script)
- Test: `scripts/gate-e-catalogue-entry.test.ts`
- Create: `evidence/catalogue/tsla/gate-result.json`, `evidence/catalogue/tsla/onchain.json`, `evidence/catalogue/tsla/multiplier.json`

**Interfaces:**
- Consumes: Task 4's check functions (offline mode), Tasks 16/17 clients (live mode), Task 7's `evidence/catalogue/tsla/gate-a.json`, Task 9's `scripts/gates/gate-result.ts` helper (the only writer of gate-result files).
- Produces: `pnpm gate:e --symbol TSLA`; writes `evidence/catalogue/tsla/gate-result.json` via the shared helper — `{ symbol, rwaId, xstocksMint, ondoVariantId?, pass, checks: { identity, routeCoverage, tradeFreshness, onchainExtensions, multiplierContract }, verifiedAt, notes }` — plus `evidence/catalogue/tsla/onchain.json` + `multiplier.json`; regenerates `src/lib/config/evidence.generated.ts`. The file `loadSupportedAssets` (Task 10) requires for admission.

- [ ] **Step 1: Failing tests** — offline mode with fixtures: all five check groups must be `pass` for `pass:true`; identity pass but trade staleness ⇒ `pass:false` with the failing group named; missing gate-a evidence ⇒ script exits 1 (`identity evidence missing — run gate A first`).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run offline** PASS.
- [ ] **Step 5: Live run** — `pnpm gate:e --symbol TSLA` (Analyst key + keyless Jupiter + RPC; no taker — unsigned coverage only; any RECTOR-supplied value absent ⇒ report `BLOCKED` naming it — the controller converts it to a hold). PASS ⇒ `git commit -m "chore: tsla catalogue-entry gate evidence"`; FAIL ⇒ TSLA is **not admitted**: write `pass:false` evidence, commit it, report `DONE_WITH_CONCERNS` — per SPEC-BE §2.3 the asset then blocks `UNSUPPORTED_ASSET` at runtime (a degrade, not a hard stop).
- [ ] **Step 6: Verify** — `pnpm tsx -e "import { loadSupportedAssets } from './src/lib/config/catalogue'; loadSupportedAssets().then(a => console.log(a.map(x => x.symbol)))"` prints `["NVDA","TSLA"]` (NVDA via Task 9, TSLA via this task — admission derives from the gate-result files, nothing hand-edited).

### Task 21: Route gate (runtime)

**Files:**
- Create: `src/lib/domain/route-gate.ts`, `fixtures/providers/jupiter/routeplan-two-hop.json`
- Test: `src/lib/domain/route-gate.test.ts`

**Interfaces:**
- Consumes: `CoingeckoClient.poolByAddress`/`poolTrades`, Jupiter `routePlan` shape (Task 23).
- Produces: `verifyRoute(input: { routePlan: RoutePlanStep[]; xstocksMint: string; cg: CoingeckoClient; nowMs: number }): Promise<{ hops: RouteHop[] } | { blocked: { reason: BlockedReason; explanation: string; detail: Record<string, unknown> } }>` — each `RouteHop` carries a `verification: VerificationRecord` (provider `coingecko`, endpoint `pools/{ammKey}` or `pools/{pool}/trades`, response hash, identifiers, state) which Task 25/26 accumulate into `receipt.coingecko.checks`; SPEC-BE §4 steps 1–5 exactly: per-hop required fields and internal consistency; **every** hop through `pools/{ammKey}` (never top_pools); exact identity/orientation/dex/hop-consistency; the nine required non-negative pool fields (missing ⇒ `CG_POOL_FIELD_MISSING`, never zero-coerced; negative/malformed ⇒ `CG_POOL_FIELD_INVALID`; numeric zero reserve/volume ⇒ `CG_INSUFFICIENT_LIQUIDITY`); xStocks-variant-side pools (inputMint or outputMint equals `xstocksMint`) need ≥1 non-anomalous trade within 24h by `block_timestamp` (future-dated excluded) else `CG_STALE_TRADE`; intermediate hops need fields only; unverifiable hop ⇒ `CG_ROUTE_POOL_MISMATCH`.

- [ ] **Step 1: Failing tests** — one per branch, driven by mutated copies of `fixtures/providers/coingecko/pool-hop.json` + a two-hop routePlan fixture: fresh pass (hops carry resolved pool identity + trade evidence records); missing hop ⇒ `CG_ROUTE_POOL_MISMATCH`; each of the four field/liquidity reasons; stale trade; anomaly-only trade; future-dated-only trade; intermediate (non-variant-side) hop with no trades passes; orientation flipped ⇒ mismatch.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: runtime every-hop route gate with exact cg block reasons"`

### Task 22: Units and all-in arithmetic

**Files:**
- Create: `src/lib/domain/arithmetic.ts`
- Test: `src/lib/domain/arithmetic.test.ts`

**Interfaces:**
- Produces: `type Units = { m: string; decimals: number }`; `toDisplayToken(rawToken: string, units): string`; `toRawFromDisplay(displayToken: string, units): string`; `pricePerDisplay(rawPrice: string, units): string`; `convertAmountUsdToUsdcBase(amountUsd: number): string` (6 decimals; `amountUsd` is the **USDC input** per the ruled semantics); `computeAllIn(input: { outputDisplayToken: string; referenceAsk: number; inputUsdc: number; externalNetworkFeeUsd: number; lastClose?: { value: number; source: string; semantics: string } | null }): { referenceValue: number; totalCashOutlay: number; allInBuyPremiumPct: number; lastCloseComparisonPct: number | null; formulaVersion: "all-in-v1" }`; `SIZE_IMPACT_MIN_USD = 25`; `diagnosticSizeImpact(userQuote: { pricePerDisplayToken: number }, minQuote: { pricePerDisplayToken: number }): number` = `(P_user − P_min) / P_min × 100` — takes two independently quoted same-side execution prices, never reserves or depth.

- [ ] **Step 1: Failing tests** — **`test known answer $101.60 outlay +1.60% premium`**: referenceValue 100.00, inputUsdc 101.20, fee 0.40 ⇒ outlay 101.60, premium exactly `+1.6` (float-exact assertion with `toBeCloseTo(1.6, 10)` AND a decimal-string check `"$101.60"`); **`test m=1.05 known answer units reconcile`**: m=1.05, raw price 105, raw amount 1, reference 100 ⇒ displayed price 100, displayed amount 1.05, value 105 (SPEC-BE §9.1); **`test display-basis price is not divided again`** — a `priceBasis:"display"` input passes through unchanged; **`test size impact from two independent quotes`**: user quote price-per-display 100.2, min-size (25 USD) quote 100.0 ⇒ `+0.2`; last-close comparison computes with source/semantics passthrough; diagnostics are pure functions of the two quoted prices.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** (decimal math via integer/string arithmetic on scaled BigInt base units — never float `+`/`*` on token amounts) → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: units conversion and non-additive all-in arithmetic"`

### Task 23: Quote and unsigned-preview service

**Files:**
- Create: `src/lib/domain/quote.ts`, `src/lib/domain/decode.ts`, `fixtures/providers/jupiter/order-quote-only.json`, `fixtures/solana/legacy-tx.json`
- Test: `src/lib/domain/quote.test.ts`, `src/lib/domain/decode.test.ts`

**Interfaces:**
- Consumes: `JupiterQueue` (Task 12), `CoingeckoClient` (13), `route-gate` (21), `solana` (16), `arithmetic` (22), contracts (Task 2).
- Produces: `jupiterOrderParams(input: { inputMint, outputMint, amountBase, taker?: string }): URLSearchParams` — always `excludeRouters=jupiterz`, `slippageBps=50`, `swapMode=ExactIn`, never `receiver`, never a `payer ≠ taker`; `getComparisonQuote(input, queue, fetchImpl): Promise<{ quote: ExecutableQuote; routePlan: RoutePlanStep[] } | { blocked: StageBlocked } | { transport: ProviderUnavailableError } | { transport: { provider: "jupiter"; retryAfterMs: number } }>` — quote-only, `kind: "normal"`; dedup: `getDedupQuote(dedupKeyFor(req))` **before** any Jupiter HTTP call — `{ hit: true }` serves the stored `ExecutableQuote` + `routePlan`; a miss fetches `/order` then `putDedupQuote(key, ttlSeconds, { routerSetHash, quote, routePlan })`; a caller holding a fresh `routerSetHash` passes it as `expectedRouterSetHash` and a mismatching entry is treated as a miss; a queue refusal waits `retryAfterMs` once and re-acquires; a second refusal returns `{ transport: { provider: "jupiter", retryAfterMs } }`; a response with **no route** (or `routePlan: []`) ⇒ `{ blocked: { reason: "CG_INSUFFICIENT_LIQUIDITY", detail: { source: "jupiter" } } }` (SPEC-FE §5 routes "no quote" there); `transaction: ""` with `errorCode` 1/2/3 ⇒ blocked `FUNDED_TAKER_INSUFFICIENT` with the code in detail; `getTakerTransaction(input + { taker }, …)` — fresh `/order` every call, **always `kind: "reserve"`**, **never** dedup-eligible (spy-asserted: never touches `getDedupQuote`/`putDedupQuote`); `assertOrderResponse(res)` — `mode === "manual"`, `transaction !== ""` else mapped as above; `quote.lastValidBlockHeight` carried from the response into `ExecutableQuote` (the `BLOCKHASH_EXPIRED` input); router-set hash = sha256 of the sorted ammKey list; `externalFeeLamports(res)` = 5000 + `prioritizationFeeLamports ?? 100000` (the response field) — the lamport estimate Tasks 24 and 26 multiply by `solPrice()`; `decodeTransaction(base64Tx): DecodedInstruction[]` — `VersionedTransaction.deserialize` first, `Transaction.from` fallback; per instruction: program name (from a pinned program-id map: Token-2022, Token, ComputeBudget, Associated Token, and the route program labels present in fixtures), instruction name, mints, raw amounts.

- [ ] **Step 1: Failing tests** — params builder: spy asserts `excludeRouters=jupiterz` present, `receiver`/`payer` absent, identical params for the same logical request on comparison vs taker (minus `taker`); `assertOrderResponse` throws on `mode:"ultra"` and on `transaction:""` + errorCode 2 with the mapped reason; a `routePlan: []` response maps to `CG_INSUFFICIENT_LIQUIDITY` with `detail.source === "jupiter"`; quote service against stub queue+fetch: two consecutive queue refusals produce one wait then the transport result; a taker call acquires `kind: "reserve"` and issues a fresh HTTP `/order` (no dedup — spy on `getDedupQuote`); a second identical comparison request is served from the cache with exactly one `/order` spy-counted; a stored entry whose `routerSetHash` mismatches the expected is treated as a miss and triggers a fresh `/order`; the router-set hash is stable for the same route; `lastValidBlockHeight` flows into the quote; `externalFeeLamports` uses the response's `prioritizationFeeLamports` when present and the 100000 default when absent; decode fixtures: v0 base64 transaction decodes to the expected instruction list with raw amounts as strings; a legacy base64 decodes via the fallback; an unexpected program id yields an instruction named `unknown(<base58>)` — never dropped silently.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: jupiter quote and unsigned tx service with decode"`

### Task 24: Funded-taker preflight

**Files:**
- Create: `src/lib/domain/preflight.ts`
- Test: `src/lib/domain/preflight.test.ts`

**Interfaces:**
- Consumes: Task 16 client, Task 22 `convertAmountUsdToUsdcBase`, Task 11 `redactAddress`, Task 23 `externalFeeLamports` + `solPrice()`.
- Produces: `runPreflight(input: { taker: string; amountUsd: number; solana: SolanaClient; externalFeeLamports: number; solUsd: number; nowMs: number }): Promise<{ pass: true; record: PreflightRecord } | { pass: false; record: PreflightRecord; blocked: { reason: "FUNDED_TAKER_INSUFFICIENT"; explanation; safeNextAction; detail: { actualUsdc, requiredUsdc, actualSolLamports, requiredSolLamports, jupiterErrorCode? } } }>`; `PreflightRecord = { sufficient: boolean; shortfall?: { usdcBase: string; solLamports: string }; taker: redactAddress(taker), displayTaker: string (the raw public address — public data, Gate-D disclosure approved — rendered by the /preview screen; the salted `taker` hash is for logs/diagnostics only, SPEC-BE §10), requiredUsdcBase, actualUsdcBase, requiredSolLamports, actualSolLamports, ataExists, slot, checkedAt, freshUntil: checkedAt + 30s, assumptions }`; required USDC = `convertAmountUsdToUsdcBase(amountUsd) + 1_000_000` ($1 buffer, matching Gate B's formula); required SOL = `externalFeeLamports` (Task 23's 5000 + prioritization estimate) + (`ataExists ? 0 : 2072800`) + 10000 margin, converted at `solUsd` for display — a labelled design assumption in `assumptions`. On size insufficiency `runPreflight` returns the blocked result as data — the consumer decides blocking (Task 26: only `POST /api/preview` blocks; `GET /api/receipt` converts it to `{ ...record, sufficient: false, shortfall }` per SPEC-BE §7's educational-comparison rule).

- [ ] **Step 1: Failing tests** — sufficient balances pass with a record whose `freshUntil − checkedAt === 30000`; USDC one base-unit short ⇒ blocked with actual vs required and no Jupiter code; SOL short ⇒ blocked; missing ATA folds rent into required; the record's `taker` field equals `redactAddress(taker)` (never the raw address) while `displayTaker` equals the raw address; a preflight record older than 30s (fake clock) is rejected by `assertPreflightFresh(record, nowMs)` ⇒ fresh preflight required (Task 26 re-runs, never reuses).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: funded-taker preflight with 30s freshness and shortfall detail"`

### Task 25: Receipt composer

**Files:**
- Create: `src/lib/domain/receipt-composer.ts`, `src/lib/domain/canonical-json.ts`
- Test: `src/lib/domain/receipt-composer.test.ts`

**Interfaces:**
- Consumes: every domain module above; contracts (Task 2).
- Produces: `canonicalJson(value): string` (recursively sorted keys); `contentHash(receipt): string` = sha256 of `canonicalJson` of the receipt minus `receiptId`, `expiresAt`, `asOf`, and every composer-wall-clock-derived field — provider-data timestamps (observedAt, fetchedAt, block timestamps) stay hashed (Plan decisions row); `composeReceipt(inputs: CompositionInputs): Receipt` — `CompositionInputs` is the record of all upstream results (identity, reference, quote, route verification, onchain, multiplier, preflight?, `checks: VerificationRecord[]` — one per upstream gate evaluation, seeded from the route hops' verification records, now); every number rendered as a `NumericField` with a resolvable `sourceRef` whose scheme names the badge provider — RWA endpoints `coingecko:…`, onchain pool/trade endpoints `geckoterminal:/onchain/…`, RPC evidence `solana_rpc:…`, formulas `formula:all-in-v1`, Alpaca `alpaca:/v2/stocks/NVDA/snapshot` (the scheme-is-the-badge rule, Spec conflicts); `risks` = exactly the five SPEC-UIUX §5.2 groups with texts imported from `RISK_GROUP_TEXTS` (Task 2 — available since the composer needs them before Task 33's UI strings); `warnings` from session/IEX/halt/pending-action rules; `coingecko.checks` = the `VerificationRecord[]` accumulated upstream; `asOf`/`expiresAt` = quote expiry (provider expiry wins over derived 20s); `MULTIPLIER_CONFLICT`/`ONCHAIN_PAUSED` etc. never reach the composer — the pipeline (Task 26) short-circuits to `BlockedReceipt` upstream.

- [ ] **Step 1: Failing tests** — **`test receipt determinism identical fixtures identical hash`**: compose twice from identical `CompositionInputs` under different injected system clocks ⇒ identical `contentHash`, different `receiptId`; a changed **provider** timestamp (observedAt) ⇒ different hash; hash ignores `receiptId`/`expiresAt`/`asOf` mutation; **`test no second total on receipt surfaces`**: the composed receipt has exactly one additive pair (`totalCashOutlay`), `premium.diagnostics` carries `sizeImpactPct`/`platformFee` but the composer emits no field that a consumer could sum (`diagnostics` values are `NumericField`s with `formulaVersion: "diagnostic-v1"` and the receipt JSON contains no `"grandTotal"`-like key — assert `Object.keys` of premium); risks length ≤ 5 and group ids 1–5; receipt JSON stringified ≤ 64 KB for the full NVDA fixture (§9 payload budget); every `NumericField.sourceRef` matches `/^(coingecko|geckoterminal|alpaca|xstocks|jupiter|solana_rpc|formula|ondo_docs):/` — and every onchain pool/trade sourceRef starts `geckoterminal:` (the scheme-is-the-badge rule).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: deterministic receipt composer with provenance envelopes"`

### Task 26: API routes — receipt and preview

**Files:**
- Create: `src/app/api/receipt/route.ts`, `src/app/api/preview/route.ts`, `src/lib/pipeline/receipt-pipeline.ts`, `src/lib/config/region.ts` (`REGION_PROHIBITED_CODES`, empty until Task 58), `src/lib/no-signing-guard.test.ts`
- Test: `src/lib/pipeline/receipt-pipeline.test.ts`, `src/app/api/routes.test.ts`

**Interfaces:**
- Consumes: everything above; `loadEnv`, `makeKvStore`, clients via a `Deps` parameter (`{ env, kv, cg, alpaca, xstocks, solana, queue, now, prohibitedRegions?: readonly string[] }` — defaults to `REGION_PROHIBITED_CODES` in the route handler) so tests inject fakes — routes construct real deps at module load, tests never hit the network. Declares `class TransportUnavailableError extends Error { provider: string }` (the internal error Tasks 15/21/23's transport results map to).
- Produces: `GET /api/receipt?asset=&amountUsd=&side=buy[&taker=]` — zod-validates query with `AmountUsdSchema` (Task 10; `side` other than `buy` ⇒ HTTP 400 `{ error: "unsupported_side" }`); asset not admitted ⇒ **200** `BlockedReceipt` `UNSUPPORTED_ASSET` naming the verified catalogue alternatives in `detail.alternatives`; comparison pipeline order: identity → session/reference → multiplier → onchain → comparison quote **+ the pinned $25 size-impact quote** (Task 22/23) → route gate → arithmetic → compose. Preflight runs on **every receipt request from `env.FUNDED_TAKER_PUBLIC_ADDRESS` when configured** — so browser flows (which send no query param) still get `receipt.preflight` with `displayTaker` for the `/preview` screen; when `amountUsd` exceeds the funded taker's balance, the shortfall **never blocks the educational receipt** (SPEC-BE §7) — the record lands on the ok receipt as `{ ...record, sufficient: false, shortfall }` and the pipeline continues; only `POST /api/preview` blocks with `FUNDED_TAKER_INSUFFICIENT`; an explicit `?taker=` query param (SPEC-BE §6.1) is honored for the gate path and must equal the env value when both are present; **no taker `/order` is ever requested from this route**. `explanation`/`safeNextAction` of every `BlockedReceipt` are filled from `COPY_DECK` (Task 2) — non-advisory language enforced at composition (SPEC-BE §10). **REGION_POLICY**: `REGION_DISABLED` is returned only when the policy is `gating` **and** the declared region is absent (`x-region` missing ⇒ unknown ⇒ disabled) or in `REGION_PROHIBITED_CODES` (injectable as `Deps.prohibitedRegions`); the educational comparison remains available in every `REGION_DISABLED` case — a `src/lib/config/region.ts` constant that is **empty** until Task 58; with the default policy the header is never read. Upstream transport mapping: CG ⇒ 200 `CG_PROVIDER_UNAVAILABLE`; Alpaca ⇒ 200 `SESSION_UNKNOWN`; xstocks/solana_rpc/jupiter ⇒ **503** `{ provider }`; Jupiter queue double-refusal ⇒ 503 `{ provider: "jupiter", retryAfterMs }` (Plan decisions row). Receipts expire with the 24h TTL; no delete endpoint exists in the slice. `POST /api/preview { receiptId }` — the taker comes **only** from `env.FUNDED_TAKER_PUBLIC_ADDRESS` (absent ⇒ HTTP 503 `{ error: "taker_not_configured" }`; the client never sends an address). Full step list, each with its gate: (1) load receipt by id (unknown ⇒ 404 `{ error: "receipt_not_found" }`); (2) `expiresAt` past ⇒ 200 `QUOTE_EXPIRED`; (3) `getBlockHeight()` vs `receipt.quote.lastValidBlockHeight` ⇒ past ⇒ 200 `BLOCKHASH_EXPIRED`; (4) re-reads: identity (SPOOFED_MINT if the verified mint changed), multiplier gate (`MULTIPLIER_CONFLICT`), issuer status + onchain pause (`ONCHAIN_PAUSED`); (5) `REGION_DISABLED` per the rule above; (6) preflight (fresh ≤30s ⇒ `FUNDED_TAKER_INSUFFICIENT` with shortfall detail); (7) fresh taker `/order` (`kind: "reserve"`) → `assertOrderResponse` (errorCode ⇒ `FUNDED_TAKER_INSUFFICIENT`); (8) router-set hash equality with the receipt ⇒ differ ⇒ 200 `ROUTER_MISMATCH`; (9) `verifyRoute` on the **taker** order's own `routePlan` (ADR-003: every hop of every routePlan) ⇒ exact `CG_*`; (10) decode ⇒ expected-vs-actual output mint and amount vs the receipt ⇒ mismatch ⇒ 200 `SPOOFED_MINT` (SPEC-BE §7 "block before requesting a taker transaction" is honored by ordering: any earlier gate fails before step 7's request); (11) simulate ⇒ hook rejection ⇒ `TRANSFER_HOOK_FAILED`, other error ⇒ `SIMULATION_FAILED` (each with `diagnosticId`); success ⇒ the §6.2 payload **plus** the fresh order's verified `routeHops`, `slippageBps`, `feeBps`, `platformFee` (the additive extension ruled in Spec conflicts). **No-signing guard test** (`src/lib/no-signing-guard.test.ts`): walks `src/` recursively, builds the needles at runtime (`["/", "exe", "cute"].join("")`, `["send", "Trans", "action"].join("")`, `["sign", "Trans", "action"].join("")`, `["dev", "net"].join("")`), excludes its own file, and fails on any match — with an assertion that the self-exclusion is the only exemption.

- [ ] **Step 1: Failing pipeline tests** — a stub-condition table covering **all 20 reasons** with the receipt-flow trigger named (each row = a `Deps` stub + the expected 200 block): stale trade / missing hop / field missing / field invalid / zero reserve / provider outage / identity conflict (CG family) · paused mint / hook failure (simulation stub) / taker shortfall / calendar unavailable / quote expired / blockhash expired / spoofed mint (receipt mint vs decoded output) / stale reference / router mismatch (mutated taker routePlan) / simulation failure / multiplier conflict / SPY request (unsupported) / gating region: absent `x-region` ⇒ `REGION_DISABLED`, and a `Deps.prohibitedRegions`-stubbed prohibited code ⇒ `REGION_DISABLED`; plus the **success rows**: the NVDA fixture path produces a `ReceiptSchema`-valid receipt with the $101.60/+1.60% numbers, and a **TSLA success row** exercises the identical pipeline with its own fixtures (SPEC-BE §9.1); preview success returns `simulation.ok === true`, `decodedInstructions.length > 0`, and the additive `routeHops`; **`test receipt runs preflight from env; never an /order`**: `GET /api/receipt` with `FUNDED_TAKER_PUBLIC_ADDRESS` set populates `receipt.preflight` (with `displayTaker`) and issues zero taker `/order` calls (spy); with the env absent, `preflight` is absent and the flow stays educational; **`test preview taker comes from env`**: absent `FUNDED_TAKER_PUBLIC_ADDRESS` ⇒ 503 `taker_not_configured`; **`test expired preview forces fresh /order; old tx never reused`**: two preview calls issue two `/order` HTTP calls (spy), and a receipt whose quote expired returns `QUOTE_EXPIRED` without any `/order` call; **`test deck-filled explanations are non-advisory`**: every blocked response's `explanation`/`safeNextAction` equals its `COPY_DECK` entry; transport: stub CG throwing `ProviderUnavailableError` ⇒ 200 CG reason; stub solana throwing ⇒ 503 `{ provider: "solana_rpc" }`; **`test taker shortfall stays educational`**: `amountUsd = 500` against a `$101`-funded `FUNDED_TAKER_PUBLIC_ADDRESS` stub ⇒ `/api/receipt` returns `status: "ok"` with `preflight.sufficient === false` and `preflight.shortfall` set, while `POST /api/preview` returns `FUNDED_TAKER_INSUFFICIENT` (SPEC-BE §7).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** (routes wire real deps; pipeline is pure over `Deps`) → **Step 4: Run** PASS; `pnpm build` green (route handlers compile; run `pnpm dev` once, `curl -s "http://localhost:3000/api/receipt?asset=SPY"` with provider env absent ⇒ expect HTTP 200 `UNSUPPORTED_ASSET` — config errors are domain blocks; then Ctrl-C).
- [ ] **Step 5: Commit** — `git commit -m "feat: receipt and preview api routes over the fail-closed pipeline"`

### Task 27: Live reliability + end-to-end evidence run

**Files:**
- Create: `scripts/reliability-run.ts`, `scripts/reliability-run.test.ts`, `evidence/day-1/reliability-run-<date>.json`, `evidence/day-1/e2e-run-<date>.json`

**Interfaces:**
- Consumes: the live pipeline via `pnpm dev` + HTTP (not unit imports — the script drives `fetch("http://localhost:3000/api/receipt?asset=NVDA&amountUsd=100&side=buy")` against a locally-run dev server with real env).
- Produces: (i) PRD DoD #11 evidence — ten consecutive live NVDA **comparison** runs (no taker), ≥ 9 `status:"ok"` receipts when providers are healthy (100% correct failure behavior is pinned by Task 26's stub matrix); (ii) the **Day-7 end-to-end proof, early** — one full funded-taker run: `GET /api/receipt?…&taker=` (preflight recorded) then `POST /api/preview` with `simulation.ok === true`, plus the NVDAon branch check, using `env.FUNDED_TAKER_PUBLIC_ADDRESS` when present else the Gate B smoke address `SMOKE_TEST_TAKER_PUBLIC_ADDRESS` (SPEC-BE §1 allows the accounts to coincide; the final demo-taker ask stays Gate D/Task 59).

- [ ] **Step 1: Failing test** — `scripts/reliability-run.test.ts`: the summarizer `summarize(results): { ok: number; blocked: number; errors: number; verdict: "pass"|"fail" }` passes at 9 ok / 10 and fails at 8; verdict includes per-run `receiptId` + `contentHash` + timings (never provider keys).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run offline** PASS.
- [ ] **Step 5: Live run** — start `pnpm dev` with the secret env plus the taker fallback wired in the launch shell (never printed): `FUNDED_TAKER_PUBLIC_ADDRESS="${FUNDED_TAKER_PUBLIC_ADDRESS:-$SMOKE_TEST_TAKER_PUBLIC_ADDRESS}"` so the preview route has a taker before Gate D supplies the final one; `pnpm tsx scripts/reliability-run.ts`; serialized (the queue enforces spacing; the script additionally sleeps 15s between runs; RECTOR-supplied values absent ⇒ report `BLOCKED` naming the missing variable). PASS ⇒ `git commit -m "chore: ten-run live reliability and end-to-end evidence"`; < 9 or preview failure ⇒ record + report `BLOCKED` (reliability target missed is stop-and-fix per PRD DoD #11).
- [ ] **Step 6: Verify** — evidence files committed, `pnpm test` green.

### Task 28: Batch-boundary — batch 1 close (backend pipeline)

**BATCH-BOUNDARY:** batch 1 close — backend pipeline. *Controller-run task; implementers never push or deploy.*

**Files:**
- Modify: none in-repo (controller-run verification; the SDD ledger records the measured free-tier usage)

- [ ] **Step 1: Full suite in the worktree** — `pnpm test && pnpm lint && pnpm typecheck && pnpm build` all green.
- [ ] **Step 2: Push** — `git -C <W> push -u origin feat/stocksense-build`.
- [ ] **Step 3: Preview verification** — newest `READY` deployment of the branch: `vercel ls stocksense --scope rectors-primary-workspace` then `vercel inspect <url> --scope rectors-primary-workspace`; confirm the framework preset is no longer "Other" (if it is, record the dashboard change RECTOR must make in the ledger — RECTOR-gated follow-up) and the runtime Node is 26.x from the build logs (unverified how the project honors `.nvmrc` — if it is not 26.x, record the dashboard change as a RECTOR-gated step).
- [ ] **Step 4: Preview checks** — `vercel curl https://<preview-url>/api/receipt?asset=SPY` ⇒ HTTP 200 `UNSUPPORTED_ASSET`; **`vercel curl "https://<preview-url>/api/receipt?asset=NVDA&amountUsd=100&side=buy"` must NOT return `UNSUPPORTED_ASSET` or `CG_IDENTITY_CONFLICT`** — either of those on the deployment means the runtime fs-read fallback failed to bundle (anything else — an ok receipt or a live-data block — is an honest outcome); `vercel curl "https://<preview-url>/api/receipt?asset=TSLA&amountUsd=100&side=buy"` proves the second admission the same way; CSP header present with a nonce on all three.
- [ ] **Step 5: PR** — `gh pr create --repo RECTOR-LABS/stocksense --base main --head feat/stocksense-build --title "stocksense: batch 1 — backend pipeline" --body-file <WS>/pr-body-batch-1.md` (scope, task list with commit range, verification evidence; no AI attribution).
- [ ] **Step 6: Merge + production check** — `gh pr merge <n> --repo RECTOR-LABS/stocksense --merge`; `vercel inspect <production-url> --scope rectors-primary-workspace` ⇒ `Ready`; repeat the two Step 4 checks against production.
- [ ] **Step 7: Ledger + usage** — `git -C <R> pull --ff-only`; ledger records the measured free-tier usage at this boundary: `vercel integration resource inspect stocksense-upstash --scope rectors-primary-workspace` (commands/bandwidth counters) and Neon status (provisioned, 0 usage).

## Phase 2 — Frontend (batch 2)

*Purpose: the shell state machine, the seven routes, and every designed state per SPEC-FE — on the stocksense register (light-default consumer-finance assistant), with the normative reason↔state↔copy mapping test. Every UI task ends with the sloplint gate and names its register traits in the report.*

### Task 29: Design tokens and display face

**Files:**
- Modify: `src/app/globals.css` (rewrite the scaffold theme), `src/app/layout.tsx`
- Test: `src/app/globals.test.ts`

**Interfaces:**
- Produces: the full 3-tier semantic axis + status pairs + `--chart-1..5` as OKLCH custom properties under `:root` and `.dark`, mapped onto the shadcn base tokens via `@theme inline`. Brand family is `--brand-*` (never shadcn's `--accent` — see below). Value table (light / dark):

| Token | Light | Dark |
|---|---|---|
| `--bg-default` | `oklch(1 0 0)` | `oklch(0.145 0 0)` |
| `--bg-subtle` | `oklch(0.985 0 0)` | `oklch(0.175 0 0)` |
| `--bg-muted` | `oklch(0.97 0 0)` | `oklch(0.205 0 0)` |
| `--bg-emphasis` / `--bg-inverted` | `oklch(0.145 0 0)` | `oklch(0.985 0 0)` |
| `--border-muted` | `oklch(0.955 0 0)` | `oklch(0.22 0 0)` |
| `--border-subtle` | `oklch(0.93 0 0)` | `oklch(0.25 0 0)` |
| `--border-default` (carries the 3:1 UI-component bar — `--input` maps to it) | `oklch(0.65 0 0)` — 3.23:1 | `oklch(0.49 0 0)` — 3.16:1 |
| `--border-emphasis` | `oklch(0.62 0 0)` | `oklch(0.55 0 0)` |
| `--border-inverted` | `oklch(0.80 0 0)` | `oklch(0.30 0 0)` |
| `--content-muted` | `oklch(0.70 0 0)` | `oklch(0.45 0 0)` |
| `--content-subtle` | `oklch(0.55 0 0)` | `oklch(0.60 0 0)` |
| `--content-default` | `oklch(0.26 0 0)` | `oklch(0.85 0 0)` |
| `--content-emphasis` | `oklch(0.145 0 0)` | `oklch(0.97 0 0)` |
| `--content-inverted` | `oklch(0.985 0 0)` | `oklch(0.145 0 0)` |
| `--success-emphasis` / `--success-subtle` | `oklch(0.508 0.118 165.612)` / `oklch(0.96 0.03 170)` | `oklch(0.72 0.12 165)` / `oklch(0.25 0.03 170)` |
| `--warning-emphasis` / `--warning-subtle` | `oklch(0.53 0.13 75)` — 4.79:1 / `oklch(0.96 0.05 85)` | `oklch(0.75 0.12 80)` / `oklch(0.25 0.05 85)` |
| `--attention-emphasis` / `--attention-subtle` | `oklch(0.52 0.14 250)` / `oklch(0.95 0.04 250)` | `oklch(0.70 0.12 250)` / `oklch(0.24 0.04 250)` |
| `--destructive-emphasis` / `--destructive-subtle` | `oklch(0.52 0.20 25)` / `oklch(0.96 0.04 25)` | `oklch(0.70 0.17 25)` / `oklch(0.25 0.04 25)` |
| `--brand-text` / `--brand-strong` / `--brand-subtle` | `oklch(0.508 0.118 165.612)` / `oklch(0.596 0.145 163.225)` / `oklch(0.95 0.04 170)` | `oklch(0.72 0.12 165)` / `oklch(0.66 0.13 164)` / `oklch(0.28 0.05 170)` |
| `--chart-1..5` | `oklch(0.55 0.14 165)`, `oklch(0.62 0.11 195)`, `oklch(0.55 0.13 250)`, `oklch(0.68 0.13 80)`, `oklch(0.55 0 0)` | same hues, L +0.12 |

shadcn mappings (exact, no "e.g."): `--background: var(--bg-default)`, `--foreground: var(--content-emphasis)`, `--card: var(--bg-muted)`, `--card-foreground: var(--content-emphasis)`, `--popover: var(--bg-default)`, `--popover-foreground: var(--content-emphasis)`, `--primary: var(--content-emphasis)`, `--primary-foreground: var(--bg-default)` (inverted chrome), `--secondary: var(--bg-muted)`, `--secondary-foreground: var(--content-emphasis)`, `--muted: var(--bg-muted)`, `--muted-foreground: var(--content-subtle)`, `--accent: var(--bg-muted)` (neutral hover surface — **never** the brand hue), `--accent-foreground: var(--content-emphasis)`, `--destructive: var(--destructive-emphasis)`, `--border: var(--border-default)`, `--input: var(--border-default)`, `--ring: var(--border-emphasis)`. Radii `--radius: 6px` (+ `rounded-[6px]` controls, `rounded-2xl` cards, 6px toasts/drawer tops). Motion tokens `--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)` with the pinned durations: `fade-in-blur 0.5s` (blur 4px→0), `scale-in 0.2s`, `slide-*-fade 0.4s` (2px offsets), skeleton `shimmer`/`pulse`; every animation 150–400ms except the named entrances. `fonts` export from `layout.tsx` — `Inter` + `Bricolage_Grotesque` via `next/font/google` with CSS variables `--font-inter`, `--font-display`.

- [ ] **Step 1: Failing test** — `globals.test.ts` reads `src/app/globals.css` and asserts: every axis token above exists in both `:root` and `.dark` with the pinned literal value; **no component wires the brand hue to `--accent`** (grep: `--accent` maps only to a neutral var); no `dark:` semantic overrides exist under `src/components/`; a WCAG contrast helper (relative luminance from parsed OKLCH → sRGB) asserts ≥ 4.5:1 for (`--content-emphasis`,`--bg-default`), (`--content-subtle`,`--bg-default`), (`--success-emphasis`,`--success-subtle`), (`--destructive-emphasis`,`--destructive-subtle`), (`--brand-text`,`--brand-subtle`) and ≥ 3:1 for (`--border-default`,`--bg-default`) in BOTH themes.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** the token file + fonts → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — `node /Users/rector/.agents/skills/hallmark/scripts/sloplint.mjs src/app/globals.css --scope app --genre playful` ⇒ zero `FAIL`; report names traits expressed: emerald/teal accent hue, inverted black/white chrome, light default, 6px/16px radii, rounded display face.
- [ ] **Step 6: Commit** — `git commit -m "feat: oklch semantic token system and display face"`

### Task 30: shadcn component set + hand-rolled chart micro-viz

**Files:**
- Create: `src/components/ui/*` (copy-in), `src/components/charts/category-bar.tsx`, `src/components/charts/spark-chart.tsx`
- Test: `src/components/charts/charts.test.tsx`

**Interfaces:**
- Produces: copy-in shadcn components (new-york-v4): `button card badge accordion tooltip dialog drawer sonner skeleton alert progress table command input label field kbd empty separator chart` — `pnpm dlx shadcn@latest add button card badge accordion tooltip dialog drawer sonner skeleton alert progress table command input label field kbd empty separator chart`; `Button` cva variants `primary | secondary | outline` with equal-height geometry (the trio on `/receipt` shares the variant classes); `CategoryBar` — props `{ segments: Array<{ label: string; value: number; sourceChip?: { provider: BadgeProvider } }> , total: number }`, renders stacked segments with the accent on data marks only; `SparkChart` — props `{ points: number[]; label: string; sourceRef: string }` (context-labelled tokenized-market sparkline; **no timeframe switcher anywhere**); `recharts` installed as the `chart.tsx` dependency.

- [ ] **Step 1: Failing tests** — `CategoryBar` renders segment widths proportional to `value/total` and renders a source chip per segment when provided; `SparkChart` renders an accessible label and the `sourceRef` link; `Button` variants: `primary` is inverted chrome (assert the cva class list contains the `bg-content-emphasis text-bg-default`-style inversion, not an accent fill), `secondary`/`outline` differ from `primary`.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — sloplint over `src/components/charts src/components/ui/button.tsx` ⇒ zero `FAIL`; report names traits: emerald data marks only (never large surfaces), 6px control radii, tabular-nums on chart labels.
- [ ] **Step 6: Commit** — `git commit -m "feat: shadcn component set and hand-rolled chart micro-viz"`

### Task 31: CSP middleware

**Files:**
- Create: `src/middleware.ts`
- Test: `src/middleware.test.ts`

**Interfaces:**
- Produces: middleware generating a per-request nonce (`crypto.randomUUID()` → base64), setting `Content-Security-Policy` on the **request** headers (Next 15 documented pattern so flight scripts receive the nonce) and the response, with the exact policy string from Global Constraints; every route covered (matcher `/:path*`).

- [ ] **Step 1: Failing tests** — unit-test the exported `buildCsp(nonce)`: contains `'nonce-<nonce>'`, `'strict-dynamic'`, `style-src 'self' 'unsafe-inline'`, `frame-ancestors 'none'`, and **no** `connect-src` entry beyond `'self'`; middleware spy: two sequential invocations produce different nonces; the policy string is byte-identical to the Global Constraints value modulo the nonce.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: nonce-based csp middleware on every route"`

### Task 32: Shell store, grid composition, global chrome

**Files:**
- Create: `src/lib/state/shell-store.ts`, `src/lib/state/grid-config.ts`, `src/lib/state/use-receipt.ts`, `src/components/shell/stage-section.tsx`, `src/components/shell/app-shell.tsx`, `src/components/chrome/command-menu.tsx`, `src/components/chrome/footer-notice.tsx`
- Modify: `src/app/layout.tsx` (Toaster + shell mount)
- Test: `src/lib/state/shell-store.test.tsx`, `src/components/shell/app-shell.test.tsx`

**Interfaces:**
- Produces: zustand store (dependency installed in Task 1) `useShellStore` persisted to `sessionStorage` key `stocksense-shell` holding `{ stage: "loading"|"selecting_asset"|"analyzing"|"receipt"|"preview"; selectedAsset: string (default "NVDA"); amountUsd: number (default 100); receiptId?: string; expiresAt?: string; receipt?: Receipt | BlockedReceipt }` + actions `setStage`, `selectAsset(symbol)` (resets `receiptId`/`expiresAt`/`receipt` — a stale receipt for the previous asset is never rendered), `setAmountUsd`, `setReceipt(receipt)`; route rehydration: each page sets `stage` from its route on mount (`/`→selecting_asset, `/compare`|`/amount`|`/risks`→analyzing, `/receipt`, `/preview`). **`useReceipt()` (src/lib/state/use-receipt.ts) owns the FE data flow** — the single-fetch contract: exactly one `GET /api/receipt?asset=<selected>&amountUsd=<committed>&side=buy` per (asset, amountUsd) flow, triggered when the flow enters `analyzing` and on a **committed** amount change (form submit/blur — never per keystroke); the response (`Receipt | BlockedReceipt`) is stored via `setReceipt` and every screen (`/compare`, `/amount`, `/risks`, `/receipt`) renders from the store without refetching (SPEC-FE §9: one receipt request renders the full receipt); blocked/transport-error/stale/expired states derive from that one call; Refresh and "Re-run analysis" each perform a new call + `setReceipt`. `GRID_CONFIG: Record<Stage, Record<"mobile"|"desktop", { areas: string; columns: string; rows: string }>>` — the pinned full table: `selecting_asset` desktop `"header header" "switcher explain"` / `1fr 1fr` / `auto 1fr`, mobile `"header" "switcher" "explain"` / `1fr` / `auto auto 1fr`; `analyzing` desktop `"header header" "ref form"` / `3fr 2fr` / `auto 1fr`, mobile `"header" "ref" "form"` / `1fr` / `auto auto 1fr`; `receipt` desktop `"header header" "hero evidence"` / `5fr 4fr` / `auto 1fr`, mobile `"header" "hero" "evidence"` / `1fr` / `auto auto 1fr`; `preview` desktop `"header header" "tx integrity"` / `3fr 2fr` / `auto 1fr`, mobile `"header" "tx" "integrity"` / `1fr` / `auto auto 1fr`; `loading` desktop `"header" "skeleton"` / `1fr` / `auto 1fr`, mobile `"header" "skeleton"` / `1fr` / `auto 1fr`. `<StageSection area="…">` with a static `gridAreaClassNameMap` (literal Tailwind classes so the compiler sees them); stage transitions animate `gridTemplateAreas`/`columns`/`rows` via `motion` layout animation with `prefers-reduced-motion`/`forced-colors` bypass (snap); nothing unmounts between stages; `max-w-wrapper` utility = `max-width: 72rem` centered (the composition container); `<CommandMenu>` (⌘K via cmdk: jump to stages/assets/terms); `<FooterNotice>` (the verbatim non-advisory notice, SPEC-UIUX §5.3); `Toaster` (sonner, bottom-center).

- [ ] **Step 1: Failing tests** — store: default state is `stage: "selecting_asset"`, `selectedAsset: "NVDA"`, `amountUsd: 100` (the judge path starts untouched); `selectAsset("TSLA")` clears `receiptId`; rehydration from sessionStorage restores stage; **`useReceipt`**: one fetch per (asset, committed amount) flow (fetch spy = 1 after mount + amount submit), no fetch on keystrokes, screens read the stored receipt without refetching, Refresh triggers exactly one new fetch; shell: renders all stage sections for the current `GRID_CONFIG[stage]` entry with the pinned `areas`/`columns`/`rows` strings, `aria-live="polite"` on the stage container; reduced-motion media stub ⇒ no layout animation invoked (motion spy); FooterNotice contains the exact notice string.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — sloplint over the new files ⇒ zero `FAIL`; report names traits: generous whitespace, single-composition morphing flow (cal.com Booker model adopted as pattern, not copied code), one primary button style reserved for stage CTAs.
- [ ] **Step 6: Commit** — `git commit -m "feat: shell state machine, grid-morph composition, and global chrome"`

### Task 33: Copy deck

**Files:**
- Create: `src/lib/copy/deck.ts`
- Test: `src/lib/copy/deck.test.ts`

**Interfaces:**
- Consumes: `BLOCKED_REASONS` and `COPY_DECK`/`RISK_GROUP_TEXTS` (Task 2's `src/lib/copy/blocked-copy.ts` — the single source).
- Produces: `src/lib/copy/deck.ts` re-exporting `COPY_DECK` + `RISK_GROUP_TEXTS` and adding `UI_STRINGS` for every non-block string (entry headline, issuer explanation sentence, `singleIssuer` no-other-issuer statement, fixed labels "Review issuer terms" / "Preview unsigned transaction" / "Do nothing", closing statement "Nothing has been signed or sent.", funded-taker copy, session banner texts, "app-calculated" tag, diagnostic label "diagnostic — already included in the total above; not added again"); `type CopyEntry = { whatFailed: string; whyItMatters: string; safeNextAction: string }` (exactly Task 2's deck shape — no `title` field); `formatCopy(entry, ctx)` — asset-generic substitution of `{variant}`, `{ticker}`, `{issuer-name}` (unknown placeholders render visibly, never swallowed).

- [ ] **Step 1: Failing tests** — re-export identity: `deck.COPY_DECK === blockedCopy.COPY_DECK` (one source of truth — the pipeline fills server `explanation`/`safeNextAction` from the same module, no second copy to drift); **banned-words scan** over every string in `COPY_DECK` + `RISK_GROUP_TEXTS` + `UI_STRINGS` (the Task 2 scan, extended): none matches `/\b(buy now|safe( buy)?|best|recommended|guaranteed|scored?|cheap)\b/i`, "approved"/"eligible" only as user claims rejected (`/\b(you are|you're)\s+(approved|eligible)\b/i`), "buy" only inside "all-in buy premium"; `formatCopy` substitutes `{variant}`/`{ticker}`/`{issuer-name}` and leaves unknown placeholders intact.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: copy deck ui strings over the shared blocked-copy module"`

### Task 34: Numeric, attribution, and session components

**Files:**
- Create: `src/components/providers/data-source-badge.tsx`, `src/components/numeric/numeric-field.tsx`, `src/components/session/session-pill.tsx`, `public/brand/third-party/` (attribution logo assets)
- Test: `src/components/providers/data-source-badge.test.tsx`, `src/components/numeric/numeric-field.test.tsx`, `src/components/session/session-pill.test.tsx`

**Interfaces:**
- Produces: `<DataSourceBadge provider="coingecko|geckoterminal|alpaca|xstocks|jupiter|ondo|solana" />` — the union is SPEC-FE §6.2's six plus `solana` (for `solana_rpc:` sourceRefs — the ruled deviation, Spec conflicts); text/logo per SPEC-UIUX §7 ("Data provided by CoinGecko" with the official linked logo fetched from the attribution guide's media assets during this task into `public/brand/third-party/coingecko-logo.svg` — exact asset URL `unverified — confirm first` at the guide page; a text-only rendering is the documented fallback and is recorded in the report if used); `<NumericField field={NumericField} kind?: "app" | "provider" />` — formatted per `unit`, `tabular-nums`, right-aligned, evidence `<a>` (descriptive name: "evidence for all-in premium") on/adjacent to the number, tooltip with `asOf`/bases/`formulaVersion`, and the **app-computed vs provider-returned visual tag** ("app-calculated" for `kind:"app"`, `DataSourceBadge` for `kind:"provider"` with the provider **derived from the `sourceRef` scheme** — `coingecko:`→coingecko, `geckoterminal:`→geckoterminal, `solana_rpc:`→solana, `alpaca:`→alpaca, `xstocks:`→xstocks, `jupiter:`→jupiter, `ondo_docs:`→ondo); `<SessionPill session={Session} />` — state + `America/New_York` times, icon + text (never color-only).

- [ ] **Step 1: Failing tests** — NumericField renders the formatted value with `tabular-nums` class and a link whose accessible name is descriptive (not "link"); `kind:"app"` renders the "app-calculated" tag with the formula version in the tooltip; `kind:"provider"` derives the badge provider from the scheme — a `geckoterminal:` fixture renders the GeckoTerminal badge, a `solana_rpc:` fixture renders the `solana` badge, a `coingecko:` fixture renders CoinGecko; axe scan has no violations; SessionPill renders all four states with text + icon and correct ET conversion (16:30Z fixture ⇒ ET-offset-correct value); DataSourceBadge renders the seven providers and includes the logo image only for coingecko when the asset exists.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — sloplint ⇒ zero `FAIL`; report traits: provenance chips, tabular-nums discipline.
- [ ] **Step 6: Commit** — `git commit -m "feat: numeric field, attribution badge, session pill components"`

### Task 35: Blocked and preview views

**Files:**
- Create: `src/components/blocked/blocked-receipt-view.tsx`, `src/components/preview/preview-view.tsx`
- Test: `src/components/blocked/blocked-receipt-view.test.tsx`, `src/components/preview/preview-view.test.tsx`

**Interfaces:**
- Consumes: `COPY_DECK`/`formatCopy` (Task 33), `PreviewResponse` (Task 2).
- Produces: `<BlockedReceiptView receipt={BlockedReceipt} ctx={{ variant, ticker }} />` — deck entry for `reason` (from the shared `COPY_DECK` — the same strings the server emitted in `explanation`/`safeNextAction`), `detail` fields rendered verbatim when present (failing `ammKey`, newest trade timestamp, actual/required balances, both multiplier values, `STALE_REFERENCE`'s `detail.reference` with its `lastClose` + IEX-only label), exactly one safe-next-action button; `<PreviewView preview={PreviewResponse} />` — decoded instruction `<Table>` (program, instruction, mints, raw amounts in `font-mono tabular-nums`), route-hop `<Accordion>` with the resolved pool identities from the response's `routeHops` (the additive extension), fees/`slippageBps`/blockhash expiry, simulation result with logs + diagnostic ID, and the fixed statement rendered **directly beneath the transaction summary** — all rendered from the response only, never re-fetched.

- [ ] **Step 1: Failing tests** — BlockedReceiptView: renders the three-part copy for a `CG_STALE_TRADE` fixture with the newest timestamp from `detail`; renders `detail.ammKey` verbatim; exactly one button labeled the deck's `safeNextAction`; PreviewView: renders the fixed statement exactly once; instruction rows show raw amounts as strings; axe-clean; a preview with `simulation.ok === false` shows the diagnostic ID.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: block screens as designed moments (no error styling), mono amounts.
- [ ] **Step 6: Commit** — `git commit -m "feat: blocked receipt and preview views"`

### Task 36: `/` entry screen

**Files:**
- Modify: `src/app/page.tsx` (Task 1 scaffolded it)
- Create: `src/components/entry/card-selector.tsx`
- Test: `src/components/entry/entry.test.tsx`

**Interfaces:**
- Consumes: `loadSupportedAssets` (server), shell store, `Button`/`Kbd`, `UI_STRINGS`.
- Produces: the entry screen — headline "What would you like to understand?" in the display face; two catalogue cards (from the server-loaded admitted list; NVDA preselected; NVDA first, TSLA second; single-issuer or asset count changes re-render from config, never a directory); the one-sentence issuer explanation verbatim; kbd chip inside the primary CTA (`hidden md:inline-block`); card-selector soft-ring hover (`hover:ring-4 ring-border-subtle`), `fade-in-blur` entrance.

- [ ] **Step 1: Failing tests** — renders exactly the admitted assets as cards (fixture: NVDA+TSLA ⇒ two cards; NVDA-only ⇒ one card, no empty state); NVDA card carries the preselected ring + "Understand NVDA" CTA; the issuer explanation string renders verbatim; clicking TSLA calls `selectAsset("TSLA")`; axe-clean. (The 360px no-horizontal-scroll check is a layout assertion — it lives in Task 45's Playwright viewport spec, not jsdom.)
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: rounded display headline, friendly card radii, emerald only in the selection ring/mark.
- [ ] **Step 6: Commit** — `git commit -m "feat: entry screen with catalogue card selector"`

### Task 37: `/compare` screen

**Files:**
- Create: `src/app/compare/page.tsx`, `src/components/compare/issuer-card.tsx`, `src/components/compare/second-issuer-card.tsx`
- Test: `src/components/compare/compare.test.tsx`

**Interfaces:**
- Consumes: the stored receipt from `useShellStore` (filled once by `useReceipt`, Task 32), `Receipt`/`BlockedReceipt` contracts, `DataSourceBadge`, `CopyButton` (custom, with `Kbd`), `Accordion`, dialog/drawer pair.
- Produces: the xStocks-variant full card (issuer/legal name, settlement token, full mint with copy control, raw symbol + displayed units, session/source timestamps, tokenized-market price/liquidity context with badges, last-trade time, quote availability, multiplier treatment, redemption route, transfer/delegate restrictions, issuer-doc link, neutral "Compare quote" action) beside the second-issuer card — asset-generic branch: verified Ondo variant ⇒ identity/terms + the exact NVDAon-branch copy (§3.2) with **no premium/impact/price and no preview affordance**, issuer-app link as the only forward action; no verified second issuer ⇒ the **single-issuer state** (verified card + the plain-language no-other-issuer statement, `UI_STRINGS.singleIssuer`); blocked reasons on this surface (`cg-provider-unavailable`, `cg-identity-conflict`, `spoofed-mint`, `unsupported-asset`) render `BlockedReceiptView` inline.

- [ ] **Step 1: Failing tests** — NVDA fixture: both cards render, second card carries the quote-unavailable copy and **zero** NumericFields; TSLA fixture without Ondo variant ⇒ single-issuer state string; SPY/unsupported ⇒ `BlockedReceiptView` naming NVDA/TSLA alternatives; mint copy control writes to clipboard (user-event stub); the unavailable card's entrance matches the verified card's (same animation class asserted); axe-clean; badges adjacent to every provider-derived number (component scan over the rendered cards).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: two-card comparison (not a table), attribution badges, drawer pair for detail.
- [ ] **Step 6: Commit** — `git commit -m "feat: issuer comparison screen with asset-generic branch logic"`

### Task 38: `/amount` screen

**Files:**
- Create: `src/app/amount/page.tsx`, `src/components/amount/amount-form.tsx`
- Test: `src/components/amount/amount-form.test.tsx`

**Interfaces:**
- Consumes: the stored receipt's `premium`/`reference`/`session` fields from the shell store (no refetch — one fetch per flow), `AmountUsdSchema` (Task 10) for the input's bounds, `Field`/`FieldGroup` (shadcn), `SessionPill`, `CategoryBar`, `NumericField`, `Skeleton`.
- Produces: $100 prefilled custom USD input (labeled, `$` prefix, validation message via `aria-describedby`, bounds from Task 10); session pill + session banner (inline, never modal); reference bid/ask or `lastClose` with source field + IEX-only label; all-in premium with the **summary line first** (SPEC-UIUX §6 sentence pattern with the receipt's real numbers); `CategoryBar` cost buckets (USDC input / network fee); diagnostics section with the exact "diagnostic — already included in the total above; not added again" label; stale-reference inline state replacing the premium; queue-aware skeleton copy ("checking route pools…") with attribution visible.

- [ ] **Step 1: Failing tests** — **`test no second total on receipt surfaces`**: renders exactly one additive pair — the summary sentence's outlay — and the diagnostics section carries the non-additive label (assert the label string renders and no element sums diagnostics into a total); input rejects "0", "-5", "abc", "100.001" with a described validation message; `PRE_MARKET` fixture renders the session banner + IEX label; a `stale-reference` blocked fixture renders the session pill, the `lastClose` value with its IEX-only label and bar date from `BlockedReceipt.detail.reference` (Task 15's pinned payload), and the stale banner replacing the premium (layout checks stay in Task 45's Playwright spec).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: summary-line-first, delta badge, emerald only on the delta/badges.
- [ ] **Step 6: Commit** — `git commit -m "feat: amount screen with session, reference, and all-in premium"`

### Task 39: `/risks` screen

**Files:**
- Create: `src/app/risks/page.tsx`, `src/components/risks/risk-groups.tsx`
- Test: `src/components/risks/risks.test.tsx`

**Interfaces:**
- Consumes: receipt `risks` (five groups) + `onchain` evidence + `warnings`.
- Produces: five accordion groups (not-a-share; issuer/custody; exit; corporate actions; market/session/region), novice-first one-liner + "learn more" disclosure per group; verified onchain findings (delegate/hook/pause) rendered only when `onchain` evidence marks them verified; issuer-halt warning inline explaining halt ≠ pause.

- [ ] **Step 1: Failing tests** — exactly five groups render with the deck texts; onchain-verified fixture renders the delegate/hook finding, a receipt without verified onchain findings does not; the halt-vs-pause warning string renders for the halt fixture; axe-clean; accordion keyboard-operable (focus + Enter toggles).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: no card-inside-card (accordion detail), status hues only in badges.
- [ ] **Step 6: Commit** — `git commit -m "feat: risks and exit-reality screen"`

### Task 40: `/receipt` screen (functional)

**Files:**
- Create: `src/app/receipt/page.tsx`, `src/components/receipt/receipt-hero.tsx`, `src/components/receipt/provenance-table.tsx`
- Test: `src/components/receipt/receipt.test.tsx`

**Interfaces:**
- Consumes: `Receipt`, `CategoryBar`, `SparkChart`, `NumericField`, `Button` trio, shell store, sonner.
- Produces: hero card (`text-3xl font-mono tabular-nums` total-cash-outlay headline + premium delta badge + optional `SparkChart` of the tokenized-market sparkline labelled as context — never the underlying's reference trend); provenance mini-table (right-aligned `tabular-nums`, per-line source chips, every number a `NumericField`); collapsed "integrity" section (content hash + router-set hash + `asOf`/`expiresAt` visible without scrolling); warnings inline; the three action buttons **equal weight** ("Preview unsigned transaction" primary; "Review issuer terms", "Do nothing" secondary/outline); Refresh re-runs `useReceipt`'s fetch (one call) then `toast.promise` (sonner); blocked receipt ⇒ full-stage `BlockedReceiptView`; "Do nothing" navigates back to `/` (it is a real action, never a hidden escape).

- [ ] **Step 1: Failing tests** — the OK NVDA fixture renders the headline `$101.60` (formatted), the `+1.60%` delta badge with a `+` sign (never color-only), provenance rows with a source chip per line; every rendered number has a `sourceRef` link (scan); **`test no second total on receipt surfaces`** (same assertion as Task 38, now on the hero + table); integrity section is collapsed but `asOf`/`expiresAt` are visible outside it; the three buttons have equal prominence (same size classes); blocked fixture renders `BlockedReceiptView` and no hero; `aria-live="polite"` on the receipt container; axe-clean at 1280 and 360 widths.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: receipt-hero anatomy (Tremor vocabulary adopted as pattern), emerald delta badge only.
- [ ] **Step 6: Commit** — `git commit -m "feat: decision receipt screen with provenance and equal-weight actions"`

### Task 41: `/preview` screen

**Files:**
- Create: `src/app/preview/page.tsx`, `src/components/preview/preflight-phases.tsx`
- Test: `src/components/preview/preview-screen.test.tsx`

**Interfaces:**
- Consumes: `POST /api/preview { receiptId }` (no address is ever sent — the taker comes from server env, Plan decisions), the funded address displayed from `receipt.preflight`, `Progress`, `PreviewView` (Task 35), deck copy.
- Produces: three named phases — preflight (balances actual vs required, ATA status, slot/timestamp, "public address only — no private key requested" copy) → decode → simulation; the funded demo address is displayed from `receipt.preflight.displayTaker` with an explicit confirmation control before the preview request (display-only — the client never sends an address and never sees a private key); `PreviewView` render on success; blocked states (`taker-unfunded`, `onchain-paused`, `hook-failed`, `router-mismatch`, `simulation-error`, expiry states) as full-stage blocks with the fixed statement policy: the closing statement renders **only** on a successful preview; "Start over" primary, "Review issuer terms" secondary.

- [ ] **Step 1: Failing tests** — phase progress renders three labeled steps in order; unfunded fixture shows actual vs required balances and the deck's `FUNDED_TAKER_INSUFFICIENT` copy with no funds request; success fixture renders `PreviewView` and the closing statement; a blocked preview never renders the closing statement; the preview button is disabled until the confirmation control is checked (no POST before confirmation); axe-clean.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: three-phase progress, mono decoded amounts, statement pinned last.
- [ ] **Step 6: Commit** — `git commit -m "feat: preview screen with three-phase preflight and fixed closing statement"`

### Task 42: `/terms` dialog/drawer pair

**Files:**
- Create: `src/components/terms/terms-dialog.tsx` (+ mounted from every screen carrying issuer-derived content), `src/app/terms/page.tsx` (route fallback)
- Test: `src/components/terms/terms-dialog.test.tsx`

**Interfaces:**
- Consumes: issuer-doc URLs from the identity evidence manifests (Tasks 7/14: `evidence/catalogue/<symbol>/manifest.json` `issuerDocs` entries); shadcn `Dialog` + `drawer` (vaul grab handle) — authored once as the dialog/drawer pair.
- Produces: issuer terms surface — xStocks availability restrictions and Ondo eligibility docs as prominent link-outs (with `termsObservedAt` when observed copy exists from evidence), "Back to flow" action; reachable from every screen with issuer-derived content via the "Review issuer terms" button.

- [ ] **Step 1: Failing tests** — desktop viewport renders the Dialog; mobile (`vaul` drawer stub) renders the drawer with the grab handle (assert on the viewport-dependent class/role); both link-outs present with descriptive names; `termsObservedAt` renders when provided and the unavailable-docs notice renders when not; axe-clean.
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: modal→drawer duality, 16px dialog radii.
- [ ] **Step 6: Commit** — `git commit -m "feat: issuer terms dialog and drawer pair"`

### Task 43: FE state wiring + normative mapping test

**Files:**
- Create: `src/lib/state/reason-state.ts` (reason → FE state name map), `src/components/blocked/transport-error.tsx`
- Modify: screens consuming the map
- Test: `src/lib/state/reason-mapping.test.ts`

**Interfaces:**
- Produces: `REASON_STATE: Record<BlockedReason, FeStateName>` — the SPEC-FE §5 table as data (all 20 reasons 1:1; `region-disabled` included; success/warning states — `nvda-compare-ok`, `nvdaon-quote-unavailable`, `session-regular|extended|closed|unknown`, `issuer-halt-warning`, `stale-reference`, `transport-error`, loading states — enumerated as `FE_STATES` without reasons); `<TransportError />` — generic honest copy + Retry, never styled as a domain block.

- [ ] **Step 1: Failing tests** — **the normative mapping test**: every `BlockedReason` has (a) a `REASON_STATE` entry, (b) a `COPY_DECK` entry; every block-row state name in `REASON_STATE` maps back to exactly one reason; `FE_STATES` ∩ `Object.values(REASON_STATE)` is exactly the reason-carrying set; deleting a deck entry or a state entry fails the test (mutation probe).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS, full suite green (screens already rendered via the map).
- [ ] **Step 5: Sloplint + register** — `node /Users/rector/.agents/skills/hallmark/scripts/sloplint.mjs src/lib/state/reason-state.ts src/components/blocked/transport-error.tsx --scope app --genre playful` ⇒ zero `FAIL`; report names traits: block states carry text + icon, never color-only.
- [ ] **Step 6: Commit** — `git commit -m "feat: normative reason-to-state mapping with ci guard"`

### Task 44: Expiry and refetch policy

**Files:**
- Create: `src/lib/state/use-expiry.ts`
- Modify: `/receipt` + `/preview` screens
- Test: `src/lib/state/use-expiry.test.tsx`

**Interfaces:**
- Produces: `useExpiry({ expiresAt, onExpire }): { remainingMs: number | null; stale: boolean }` — 1s-interval countdown (only on `/receipt`/`/preview`); the ruled policy (Spec conflicts row): at `expiresAt − 5s` the **stale banner appears, the forward CTA disables** ("Re-run analysis" replaces it — SPEC-UIUX §13's "the reference goes stale"), and **one refetch runs with the notice visible** — numbers swap only under the banner, never silently; if `expiresAt` passes without a successful refetch ⇒ the expired state with Refresh as the single safe action; the preview's expiry requires the confirm dialog before a second POST (old transaction never reused).

- [ ] **Step 1: Failing tests** — **`test stale banner at expiresAt−5s; one refetch with the notice visible; never a silent swap`** (fake timers): receipt fixture with `expiresAt` in 10s ⇒ at −5s the banner renders, the forward CTA is disabled, and the fetch spy has been called **exactly once** (the visible-notice refetch); no further fetches without user action; if the refetch fails and `expiresAt` passes ⇒ expired state with Refresh as the single action (each Refresh click = exactly one fetch); preview expiry requires the confirm dialog before a second POST; the poll timer unmounts on route change (interval cleared).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; traits: slot-lost honesty banner, dimmed values.
- [ ] **Step 6: Commit** — `git commit -m "feat: expiry countdown and no-silent-refresh policy"`

### Task 45: Accessibility sweep

**Files:**
- Create: `playwright.config.ts`, `tests/e2e/viewport.spec.ts`, `tests/e2e/capture-landing.ts`, `src/lib/pipeline/fixture-deps.ts`
- Modify: `src/app/api/receipt/route.ts`, `src/app/api/preview/route.ts` (the `SDD_FIXTURES` switch — moved here so the viewport spec can drive loaded receipt states without live providers), any screen/component the sweep fails
- Test: `src/app/a11y-sweep.test.tsx`, `src/lib/pipeline/fixture-deps.test.ts`

**Interfaces:**
- Consumes: every screen mounted with fixture receipts (NVDA ok, TSLA ok, each block family once); `@playwright/test` (Task 1); Task 26's `Deps` shape.
- Produces: `buildFixtureDeps(): Deps` — the Task 26 `Deps` shape backed entirely by the recorded fixtures (deterministic clock, stubbed queue), selected by the routes when `process.env.SDD_FIXTURES === "1"`; **never set in any deployment or CI run** (the grep guard below asserts `SDD_FIXTURES` appears only in the two route files + `fixture-deps.ts` + tests + its `.env.example` entry, and is absent from `next.config.ts` and CI).

- [ ] **Step 1: Failing-then-fixing jsdom sweep** — `a11y-sweep.test.tsx` mounts every screen and runs `axe` on each (structural assertions only — jsdom performs no layout): zero violations; full keyboard path (Tab order reaches the CTA trio in order, "Do nothing" reachable); headings semantic per screen; `aria-live` present on receipt/preview updates; focus-visible ring class on every interactive element (scan); premium sign rendered as text (`+`/`−`) — grep the rendered HTML for the sign characters; same number and order of skeleton slots as loaded rows (structure, not pixels).
- [ ] **Step 2: Fixture switch** — `buildFixtureDeps` + the `SDD_FIXTURES` route switch with its unit test (routes module with `SDD_FIXTURES=1` returns fixture-backed responses, e.g. the stale-trade scenario; without it, real deps) + the grep guard.
- [ ] **Step 3: Playwright harness + viewport spec** — `pnpm exec playwright install chromium` (**first use** — before any `playwright test` run in Tasks 45, 46, 49, or 56); `playwright.config.ts` (projects: desktop 1280×800, mobile 360×800); `viewport.spec.ts` asserts, in a real browser against the fixture-mode server (`SDD_FIXTURES=1` — tests never call live providers): no horizontal scroll at 360×800 on every route (`scrollWidth <= clientWidth` — a layout fact jsdom cannot answer); skeleton boxes equal the loaded boxes on `/receipt` (bounding boxes, tolerance 2px — the no-layout-shift rule); `transition-all` absent and raw color utilities (`bg-neutral-*`, `text-blue-*` style literals) absent outside `globals.css` and the chart recipes (the grep guard).
- [ ] **Step 4: Landing-capture script** — `tests/e2e/capture-landing.ts` written here (used by Task 46's boundary; Task 53's screenshot harness reuses the setup): starts `pnpm start`, captures `/` at 1280×800 light + `.dark`.
- [ ] **Step 5: Run** — collect failures → **Step 6: Fix** each violated surface (the fixes are the work) → **Step 7: Run** PASS (vitest + `pnpm exec playwright test`), full suite green.
- [ ] **Step 8: Sloplint + register** — sloplint over all `src/components src/app` ⇒ zero `FAIL`; report lists any `REFLEX` waivers with reasons and names the register traits (light-default, inverted chrome, emerald accents on badges/marks only, generous whitespace).
- [ ] **Step 9: Commit** — `git commit -m "fix: accessibility sweep, fixture harness, viewport evidence, and landing capture"`

### Task 46: Batch-boundary — batch 2 close (frontend + landing shots)

**BATCH-BOUNDARY:** batch 2 close — frontend. *Controller-run task.*

**Files:**
- Create: `docs/design/shots/landing-1280x800.png`, `docs/design/shots/landing-1280x800-dark.png` (captures produced by Task 45's script)

- [ ] **Step 1: Full suite** — `pnpm test && pnpm lint && pnpm typecheck && pnpm build && pnpm exec playwright test` green.
- [ ] **Step 2: Landing captures** — `pnpm tsx tests/e2e/capture-landing.ts` runs `pnpm start` (plain production server — `/` reads the committed evidence + `ASSET_CATALOGUE`, no provider calls) and captures `/` at 1280×800 in light **and** `.dark` into `docs/design/shots/` (committed — the controller's cross-lane register-divergence review reads these; the shot shows the real entry screen with the two catalogue cards).
- [ ] **Step 3: Push + preview verification** — push branch; `vercel inspect` newest `READY` preview; `vercel curl https://<preview-url>/` ⇒ HTML with CSP header + nonce; two consecutive fetches yield different nonces; rendered HTML contains zero `on*=` handler attributes.
- [ ] **Step 4: PR + merge + production check** — `gh pr create … "stocksense: batch 2 — frontend"` → `gh pr merge --merge` → production `Ready` → repeat the CSP checks on the production URL.
- [ ] **Step 5: Pull** — `git -C <R> pull --ff-only`.

## Phase 3 — UI/UX polish and evidence

*Purpose: the SPEC-UIUX layer — the signature moment, the designed-state polish pass, the Playwright failure-path and CSP evidence, and the novice-test protocol (the recorded execution is Task 57, in Phase 5, after RECTOR supplies the panel).*

### Task 47: Signature moment — the receipt assembling itself

**Files:**
- Modify: `src/components/receipt/receipt-hero.tsx`, `src/components/preview/preview-view.tsx`
- Test: `src/components/receipt/receipt-choreography.test.tsx`

**Interfaces:**
- Consumes: Task 40's functional receipt; `motion` (transform/opacity only); Global Constraints motion rules.

- [ ] **Step 1: Failing tests** — mounting `/receipt` with the OK fixture (animations enabled): the headline renders the final value `$101.60` in the DOM from the first paint (count-up is presentational — assert `getByText("$101.60")` exists immediately, the numeric content never depends on animation frames); the delta badge settles after the count (class sequence asserted via motion spy); CategoryBar segments + source chips pop with `scale-in`; provenance rows cascade; under `prefers-reduced-motion: reduce` (media stub) the final state renders immediately with zero animation calls; interruption: dispatching a click mid-choreography completes to the final state instantly (spy sees the skip path).
- [ ] **Step 2: Run** — FAIL → **Step 3: Implement** the 1.5–2s choreography (count-up on the outlay headline, segment growth, chip pop-in, cascade, and on `/preview` the closing statement fading in last) → **Step 4: Run** PASS.
- [ ] **Step 5: Sloplint + register** — zero `FAIL`; report traits: the receipt moment, statement fade, motion never essential.
- [ ] **Step 6: Commit** — `git commit -m "feat: receipt assembly choreography with reduced-motion bypass"`

### Task 48: Designed-states and register polish sweep

**Files:**
- Modify: screens/components per the audit
- Test: `src/app/designed-states.test.tsx`

**Interfaces:**
- Consumes: SPEC-UIUX §13 eight-state matrix, §14 designed states.

- [ ] **Step 1: Failing audit test** — `designed-states.test.tsx` mounts each matrix state and asserts: `loading` renders skeleton boxes reserving the exact final slots (structural: same count and order as loaded rows — the pixel-level no-layout-shift check lives in Task 45's Playwright viewport spec) with queue-aware copy and attribution visible; `selecting_asset` shows the ring hover affordance class; `stale` disables the forward CTA and renders the "signal stale — re-run analysis" banner with dimmed values; `unavailable` (NVDAon branch) renders the identity/terms card with the same entrance as the verified card and **no price fields**; `blocked` replaces the stage with the full block screen (no dismiss control); warnings render inline above affected numbers, never as modals.
- [ ] **Step 2: Run** — collect failures → **Step 3: Fix** → **Step 4: Run** PASS, full suite green.
- [ ] **Step 5: Sloplint full sweep + register** — `node /Users/rector/.agents/skills/hallmark/scripts/sloplint.mjs src --scope app --genre playful` ⇒ zero `FAIL` across the app; report lists every `REFLEX` waiver with its reason and names the register traits across the sweep (light-default, inverted chrome, emerald accents on badges/marks only, 6px/16px radii, rounded display accent, generous whitespace; must-not check: no dark default, no editorial serif, no emerald large surfaces).
- [ ] **Step 6: Commit** — `git commit -m "feat: designed states and register polish across the eight-state matrix"`

### Task 49: Playwright failure-path evidence + CSP route sweep

**Files:**
- Create: `tests/e2e/failure-paths.spec.ts`, `tests/e2e/csp-sweep.spec.ts`, `evidence/ui/*.png` (script output)

**Interfaces:**
- Consumes: Task 45's Playwright harness (`playwright.config.ts`, `buildFixtureDeps`, the `SDD_FIXTURES` switch) and its chromium install.

- [ ] **Step 1: Failure-path Playwright suite** — `failure-paths.spec.ts` starts the server with `SDD_FIXTURES=1` and drives, labelling every capture `FIXTURE` in-frame (SPEC-BE §9.3: fixtures are never presented as live): unfunded taker (`FUNDED_TAKER_INSUFFICIENT` block with actual/required), stale trade, missing pool, missing field, multiplier conflict, onchain paused, NVDAon quote-unavailable branch, session-closed banner, stale/expired receipt; writes one labeled PNG per state into `evidence/ui/` (source material for Tasks 53/60 — Task 53 captures the fixture-labelled comparison + preflight shots from this harness, Task 60 adds the live receipt/preview shots).
- [ ] **Step 2: CSP route sweep** — `csp-sweep.spec.ts` visits `/`, `/compare`, `/amount`, `/risks`, `/receipt`, `/preview` (+ one API route via `request`): CSP header present and non-empty on every route; nonce differs between two consecutive loads of `/`; rendered page contains zero `on*=` handler attributes; a popper-positioned element (open the terms tooltip/accordion tooltip) renders at non-zero coordinates under the policy (style-attribute regression).
- [ ] **Step 3: Run + commit** — both suites pass; `git commit -m "test: playwright failure-path evidence and csp route sweep"` (evidence PNGs committed with them).

### Task 50: Novice-test protocol and materials

**Files:**
- Create: `docs/testing/novice-test-protocol.md`, `evidence/novice-test/results-template.md`

**Interfaces:**
- Consumes: SPEC-UIUX §10 protocol table verbatim (nine tasks + additional acceptance).

- [ ] **Step 1: Write the protocol** — the nine tasks with pass conditions (verbatim from SPEC-UIUX §10), the script (no teaching before the test; no assumption unfunded wallets work), the recording checklist (screen + face or screen + voice; nothing edited to look successful — PRD demo rules), the metrics table (≥ 4/5 comprehension rows, ≥ 80% unassisted, ≤ 3 min median), and the evidence layout under `evidence/novice-test/`.
- [ ] **Step 2: Write the results template** — per-participant rows (task, pass/fail, time, notes), the aggregate thresholds table, and a findings section; a placeholder participant table that Task 57 fills.
- [ ] **Step 3: Verify** — the protocol's nine task rows match SPEC-UIUX §10 exactly (diff-check by hand; no task added or dropped); commit `git commit -m "docs: five-person novice test protocol and results template"`.

## Phase 4 — Brand, README, and submission artifacts

*Purpose: the demo-blocking brand set (SPEC-UIUX §17 / ADR-013) and the artifact tasks that need no RECTOR input — all numbered before the first gated task of this stretch. Logo first, RECTOR's approval before anything derives from the mark.*

### Task 51: Primary SVG logo set

**Files:**
- Create: `public/brand/mark.svg`, `public/brand/wordmark-light.svg`, `public/brand/wordmark-dark.svg`, `public/brand/lockup-light.svg`, `public/brand/lockup-dark.svg`, `scripts/render-brand-check.ts`

**Interfaces:**
- Produces: the three SPEC-UIUX §17 variants — mark alone, wordmark alone, combined horizontal lockup — in light (dark-on-light) and dark (light-on-dark) treatments where applicable; direction: rounded friendly "StockSense" wordmark + decision-receipt mark (receipt stub bearing a check, or upward exit-tick glyph — never bull/bear, candlesticks, or generic coin imagery); every color resolves to a token value from `globals.css` (hardcoded hex in the SVGs only as the compiled OKLCH→sRGB equivalents, each annotated with its source token in an XML comment); brand accent in the mark and small glyphs only; wordmark set in the project's own open type stack (Bricolage Grotesque outlines or text-converted paths — no font-embedding license risk). `scripts/render-brand-check.ts` (Playwright) is reused by Task 55.

- [ ] **Step 1: Author the SVGs** — hand-authored vector source (no third-party logos/fonts per §16); the mark is legible at 16px (test in Step 2), the lockup at 24px height.
- [ ] **Step 2: Verify** — `pnpm tsx scripts/render-brand-check.ts` rasterizes each SVG at 16px/24px/128px into a temp contact sheet; assert file sizes sane and viewBoxes valid (`xmllint --noout public/brand/*.svg` or a node XML parse); grep each SVG for colors and confirm each maps to a declared token comment.
- [ ] **Step 3: Report** — the report attaches the three variants' descriptions and states which glyph direction (receipt-stub-check vs exit-tick) the mark took, for Task 54's approval.
- [ ] **Step 4: Commit** — `git commit -m "feat: brand svg logo set (mark, wordmark, lockup)"`

### Task 52: README reconciliation

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: the live app (deployed), the implemented pipeline, Task 20/27 evidence.

- [ ] **Step 1: Reconcile "How CoinGecko API is used"** — replace the planned "14–22 calls" figures with SPEC-BE §3.1's itemization verbatim: 12–20 calls per asset per cold flow, two shared catalogue calls deduplicated, two-asset peak ≈ 26–42; keep the endpoint-purpose bullets (canonical identity, every-hop verification, trade freshness, context-not-reference) and the Analyst allowance facts (500k calls / 500 RPM, access ends 31 Dec 2026).
- [ ] **Step 2: Finalize "How Solana is used"** — concrete-first per the README draft: RPC mint/Token-2022 extension reads, `pausableConfig` authority, funded-taker preflight, decoded unsigned transaction, `simulateTransaction` transfer-hook proof — all without signature or broadcast; keep the "no `/execute`, no `sendTransaction`, no devnet path exists" statement.
- [ ] **Step 3: Setup steps + limitations** — verify the setup steps work from a clean checkout (`git clone` to a temp dir, symlink-free env via documented variables only, `pnpm install && pnpm dev` serves `/`; in-memory queue/backend without Upstash vars — document that behavior); update the Limitations section if the build revealed new honest limits (e.g. Gate C semantics outcome); update the Runbook with the actual gate evidence paths.
- [ ] **Step 4: Verify + commit** — link-check every README anchor; `git commit -m "docs: reconcile provider usage sections with the implemented pipeline"`.

### Task 53: Submission screenshots

**Files:**
- Create: `docs/screens/01-compare-quote-unavailable.png`, `docs/screens/02-funded-taker-preflight.png`, `tests/e2e/capture-screens.ts`

**Interfaces:**
- Consumes: Task 45's fixture-deps Playwright harness. This task captures the two fixture-labelled shots only (① ②) — the **live** success shots (③ ④) are captured in Task 60, after Gate D funds the taker: a live `/receipt` shows `receipt.preflight` and a live `/preview` needs `FUNDED_TAKER_PUBLIC_ADDRESS`, neither of which exists before Task 59.

- [ ] **Step 1: Capture ① and ②** — ① NVDAx/NVDAon comparison including the quote-unavailable state (fixture mode — the unavailable branch is fixture-labelled), ② funded-taker preflight (fixture balances, clearly the real UI, labelled FIXTURE in-frame — never splice failures into apparent successes); 1280×800.
- [ ] **Step 2: Review against the register** — the two shots must look like the product: light-default, inverted chrome, emerald accents on badges/marks only; re-shoot any shot that drifts.
- [ ] **Step 3: Commit** — `git commit -m "docs: submission screenshots (fixture-labelled comparison and preflight)"`.

### Task 54: Brand-mark approval — RECTOR-GATED

**RECTOR-GATED:** Approve the brand mark from Task 51 (or request changes, once). Nothing that derives from the mark — favicon set, og-image, README badge — may start before this approval.

**Files:**
- Modify: `public/brand/*.svg` only if RECTOR requests changes

- [ ] **Step 1: Present** — the report + the rendered contact sheet from Task 51 go to RECTOR with the three variants and the glyph direction.
- [ ] **Step 2: Apply changes or freeze** — one revision round maximum inside this task; the approved mark is then frozen: `git commit -m "chore: approved brand mark"` (or a no-op confirmation recorded in the ledger if unchanged).

### Task 55: Favicon set, OG image, README badge

**Files:**
- Create: `src/app/favicon.ico`, `src/app/icon.svg`, `src/app/apple-icon.png`, `src/app/manifest.ts` (192/512 maskable icons), `public/favicon.svg`, `public/brand/og-source.svg`, `public/brand/og-image.png`, `public/brand/readme-badge.svg`, `scripts/render-og.ts`
- Modify: `src/app/layout.tsx` (metadata: icons, `openGraph.images`, `metadataBase` built from `VERCEL_PROJECT_PRODUCTION_URL`/the production domain)

**Interfaces:**
- Consumes: the approved mark (Task 54); Task 51's `scripts/render-brand-check.ts`.

- [ ] **Step 1: Derive the favicon set** — monogram from the approved mark via the standard App Router metadata files (`favicon.ico` 16/32, `icon.svg`, `apple-icon.png` 180) plus `public/favicon.svg` and `manifest.ts` declaring the 192/512 maskable PWA icons (`purpose: "maskable"`); 16px legibility re-checked with the Task 51 render script; PNG/ICO sizes rendered via Playwright screenshots of sized SVG wrappers (the OG pipeline).
- [ ] **Step 2: OG image** — author `public/brand/og-source.svg` (1200×630), render to `og-image.png` via `scripts/render-og.ts` (Playwright screenshot at exact size); verify dimensions (`file public/brand/og-image.png` ⇒ `1200 x 630`).
- [ ] **Step 3: Wire metadata** — `layout.tsx` metadata: title template, description, icons, `openGraph` with the OG image; absolute URLs built from `VERCEL_PROJECT_PRODUCTION_URL` (system-provided; in the env schema since Task 10).
- [ ] **Step 4: Verify + commit** — `pnpm build` green (metadata compiles); the app serves `/favicon.svg` and `/apple-touch-icon.png` equivalents (`curl -sI localhost:3000/favicon.svg` after `pnpm start` ⇒ 200); `git commit -m "feat: favicon set, og image, and readme badge from the approved mark"`.

### Task 56: Batch-boundary — batch 3 close (polish, evidence, brand)

**BATCH-BOUNDARY:** batch 3 close — UI polish, failure-path evidence, brand and submission artifacts. *Controller-run task; implementers never push or deploy.*

**Files:**
- Modify: none in-repo (controller-run verification)

- [ ] **Step 1: Full suite** — `pnpm test && pnpm lint && pnpm typecheck && pnpm build && pnpm exec playwright test` green.
- [ ] **Step 2: Push + preview verification** — `git -C <W> push -u origin feat/stocksense-build`; `vercel inspect` the newest `READY` preview; `vercel curl https://<preview-url>/` still serves the app with the CSP header + nonce.
- [ ] **Step 3: PR + merge + production check** — `gh pr create --repo RECTOR-LABS/stocksense --base main --head feat/stocksense-build --title "stocksense: batch 3 — polish, evidence, brand" --body-file <WS>/pr-body-batch-3.md`; `gh pr merge <n> --repo RECTOR-LABS/stocksense --merge`; `vercel inspect <production-url>` ⇒ `Ready`.
- [ ] **Step 4: Pull** — `git -C <R> pull --ff-only`.

## Phase 5 — Submission decisions and flip

*Purpose: everything the track page grades that remains — the novice test, the two RECTOR decisions, the clean demo run, ratifications, domain, and the flip. Tasks 57–63 complete by 2026-12-14.*

### Task 57: Novice test execution — RECTOR-GATED

**RECTOR-GATED:** Schedule and run the recorded five-person novice test per `docs/testing/novice-test-protocol.md` (Task 50's protocol) — RECTOR supplies the five participants who have never bought a tokenized stock and runs (or joins) the recorded sessions; the lane cannot execute this task without people. The B.4 ask asks RECTOR to pre-schedule the five sessions for the week the UI batch lands.

**Files:**
- Create: `evidence/novice-test/results.md`, `evidence/novice-test/recordings/` (references, not large binaries — store links + hashes)

- [ ] **Step 1: Execute the protocol** — run the five recorded sessions against a deployment reachable by participants (preview URL behind authentication is acceptable for the test; note which URL per session).
- [ ] **Step 2: Score against thresholds** — fill `results.md` from Task 50's template; compute the aggregate table (≥ 4/5 comprehension rows; ≥ 80% unassisted completion; median stock-to-receipt ≤ 3 min; 100% identify issuer + mint + not-a-share; the 360px/color/keyboard checks).
- [ ] **Step 3: Gate ruling** — thresholds met ⇒ commit `git commit -m "docs: five-person novice test results"` and report `DONE`; any threshold missed ⇒ do not edit the app ad hoc: record the failures verbatim in `results.md`, commit, and report `DONE_WITH_CONCERNS` listing the failing thresholds — the controller rules whether a fix round is dispatched (usability fixes) or the finding is parked with RECTOR.

### Task 58: Gate F — region policy decision — RECTOR-GATED

**RECTOR-GATED:** Decide the product region policy (ADR-005 / PRD §12 #2) — options: **`proposed_no_gate`** (preselected; educational comparison + non-broadcast simulation without asking region, issuer terms prominent, no eligibility claim, no acquisition path — record the US-judge implication) or the gating value (unknown/prohibited region disables preview; educational comparison remains). Decision must be recorded approved/rejected before submission (PRD DoD #15). Controller, via `resolveHold`, sets the chosen `REGION_POLICY` value in the secret env and syncs it to Vercel production + preview.

**Files:**
- Create: `evidence/rector-decisions.md` (the decision log consumed by Task 61)
- Modify (only if gating is chosen): `src/lib/config/region.ts` (fills the constant created in Task 26), `src/app/preview/page.tsx`
- Create (only if gating is chosen): `tests/e2e/region.spec.ts`

- [ ] **Step 1: Record the decision** — `evidence/rector-decisions.md` row: decision #2, chosen value, date, basis (no-gate: unsigned + no acquisition path per ADR-011/ADR-005; gating: the region-disabled wiring), and the US-judge implication sentence; `git commit -m "chore: record region policy decision (gate F)"`.
- [ ] **Step 2 (only if RECTOR selects gating): wire the branch** — fill `REGION_PROHIBITED_CODES` from RECTOR's answer; add the self-declared region control on `/preview` (the FE region control that did not exist before this ruling); add `tests/e2e/region.spec.ts` asserting the `region-disabled` state renders for a prohibited declared code while comparison stays available; with `proposed_no_gate` chosen, this step is a no-op and Step 3 asserts the no-gate posture instead.
- [ ] **Step 3: Verify** — if gating: run the region spec; if no-gate: grep the UI for any region input ⇒ zero hits. Report `DONE` with the recorded decision.

### Task 59: Gate D — final funded demo taker + disclosure — RECTOR-GATED

**RECTOR-GATED:** Fund the final demo taker (`FUNDED_TAKER_PUBLIC_ADDRESS`) with USDC ≥ quote input + $1 buffer and SOL for fees/rent **before the Day-7 clean run (≈ 2026-12-08)**, and approve public disclosure of its address. Controller, via `resolveHold`, verifies the env var exists (`grep -c`, never printing) and syncs it to Vercel.

**Files:**
- Create: `scripts/check-taker-balance.ts`, `evidence/taker/balance-log.md`, `docs/runbook-taker-balance.md`

- [ ] **Step 1: Record funding** — from the resolveHold-carried date/amounts (public data), write `evidence/taker/balance-log.md` (funded date + amounts).
- [ ] **Step 2: Balance-monitor runbook** — `docs/runbook-taker-balance.md` + `scripts/check-taker-balance.ts` (reads public balances via RPC, appends to the log; the script is tooling, never product code): the before-every-demo/recording/judging-session check through 22 December; RECTOR performs any top-up.
- [ ] **Step 3: Disclosure record** — `evidence/rector-decisions.md` row for decision #4 (taker chosen, funded, disclosure approved/rejected). Commit `git commit -m "chore: funded taker evidence and balance runbook (gate D)"`.

### Task 60: Clean end-to-end demo run + audits

**Files:**
- Create: `evidence/day-1/clean-run-<date>.json`, `evidence/audits/secret-scan.md`, `evidence/audits/queue-dedup.md`, `evidence/audits/attribution.md`, `docs/demo-shot-list.md`, `docs/screens/03-receipt.png`, `docs/screens/04-unsigned-preview.png`

**Interfaces:**
- Consumes: the full pipeline live; Gate D's funded taker; PRD DoD #11/README Runbook 6.

- [ ] **Step 1: Clean run** — live judge path against production or preview with real env: NVDA → comparison → receipt → preflight (funded taker) → unsigned preview → NVDAon branch; record every hop's verification and the final statement; any live failure is shown as the real failure state (never worked around); PASS criterion: a fresh ten-run block still ≥ **9/10** valid (PRD DoD #11's number — not 9/9) plus the preview run green.
- [ ] **Step 2: Secret scan** — `git log -p | grep -iE` + tooling pass over full history for key-shaped strings (`sk_`, base64-shaped API keys, base58 64-char keypairs); `.env*` untracked check; record the clean result (any hit ⇒ stop and report immediately — leaked keys are disqualifying).
- [ ] **Step 3: Queue/dedup audit** — from a receipt run's logs: production counters read via `vercel integration resource inspect stocksense-upstash --scope rectors-primary-workspace` (Upstash command metrics) or the local queue metrics for the dev run; ≤ 24 normal + ≤ 6 reserve per minute held; dedup keys only on quote-only requests; no taker transaction reused (assert two previews ⇒ two `/order` calls in the logs).
- [ ] **Step 4: Attribution audit** — every provider-derived number in the four screenshots + the live UI carries its `DataSourceBadge`/label per SPEC-UIUX §7; no CoinGecko endorsement implied; app-computed numbers carry the "app-calculated" tag.
- [ ] **Step 4b: Live submission shots ③ and ④** — with the funded taker live: capture ③ the all-in decision receipt and ④ the unsigned preview ending in the closing statement from the running deployment into `docs/screens/` (the Task 53 harness; 1280×800, no fixture labels — this is the real path); commit with the run evidence.
- [ ] **Step 5: Demo shot list** — `docs/demo-shot-list.md`: the ≤ 3-minute storyboard (SPEC-UIUX §11) with the exact URLs/paths, actions, and on-screen evidence per scene for RECTOR's recording (the video itself is RECTOR's — the lane delivers the timed list).
- [ ] **Step 6: Commit** — `git commit -m "chore: clean run evidence and submission audits"`.

### Task 61: Final decision ratifications — RECTOR-GATED

**RECTOR-GATED:** Ratify the remaining PRD §12 decisions, each recorded approved/rejected in `evidence/rector-decisions.md`: #1 concept + judge path; #5 reference-feed arrangement (default: keep Alpaca Basic/IEX for the slice); #6 Jupiter access (default: keyless 30-rpm queue); #7 public-disclosure set (live URL, repo, video, funded-taker address evidence); #8 no expansion beyond `[NVDA, TSLA]` before submission.

**Files:**
- Modify: `evidence/rector-decisions.md`

- [ ] **Step 1: Record each** — one row per decision with date + basis; any "rejected" is recorded, not silently dropped.
- [ ] **Step 2: Cross-check** — DoD #15 sweep: no unresolved decision, placeholder, stub, fabricated fallback, or hidden post-MVP requirement anywhere in the repo (grep for `TODO|FIXME|placeholder|TBD` in `src/`, `scripts/`, `config/` ⇒ zero hits or an explanation row).
- [ ] **Step 3: Commit** — `git commit -m "docs: record rector decision ratifications"`.

### Task 62: Production domain and DNS — RECTOR-GATED

**RECTOR-GATED:** Create the Cloudflare CNAME for `stocksense.rectorspace.com` → the project's Vercel domain target (controller reads the exact target from the project's Domains settings — each project has its own target; never copy another repo's record) and assigns the domain to the Production Branch (`unverified — confirm first` that `vercel alias set` pins to the Production Branch of a git-connected project; prefer the dashboard route when unclear). RECTOR performs the Cloudflare change.

**Files:**
- Create: `evidence/domain/dns-verification.md`

- [ ] **Step 1: Verify** — after the controller's resolveHold confirms the CNAME exists: `dig +short stocksense.rectorspace.com` resolves; `vercel curl https://stocksense.rectorspace.com/` returns the app's HTML behind authentication; record both in the evidence file.
- [ ] **Step 2: Commit** — `git commit -m "docs: production domain dns verification"`.

### Task 63: Submission flip (final batch boundary) — RECTOR-GATED

**RECTOR-GATED:** The explicit go to flip: GitHub repo public (`gh repo edit RECTOR-LABS/stocksense --visibility public --accept-visibility-change-consequences`) and Vercel Authentication off, each immediately before its own command, at the point of risk. *Controller-run task — it is also the lane's final batch boundary: it opens and merges the last PR before the flip.*

**BATCH-BOUNDARY:** final close — submission readiness. *Controller-run.*

**Files:**
- Modify: `README.md` (checklist status column), `evidence/rector-decisions.md`

- [ ] **Step 1: Pre-flip checklist** — Tasks 51–62 all complete and committed; production `Ready`; demo video link exists (RECTOR's recording, ≤ 3 min, explicit "no mainnet execution" statement); screenshots committed; secret scan still clean; the Gate B evidence address is covered by the Gate D disclosure approval (Task 59's decision #4 row) or redacted before the repo goes public.
- [ ] **Step 2: Final PR** — `git -C <W> push -u origin feat/stocksense-build`; `gh pr create --repo RECTOR-LABS/stocksense --base main --head feat/stocksense-build --title "stocksense: submission readiness" --body-file <WS>/pr-body-final.md`; `gh pr merge <n> --repo RECTOR-LABS/stocksense --merge`; `vercel inspect <production-url>` ⇒ `Ready`; `git -C <R> pull --ff-only`.
- [ ] **Step 3: Flip** — on RECTOR's go: repo public; then Vercel Authentication off through the project's Deployment Protection settings (the `vercel curl` Protection Bypass secrets created earlier become inert when protection turns off; note their revocation); `vercel curl https://stocksense.rectorspace.com/` now returns the app unauthenticated.
- [ ] **Step 4: Final verification** — README submission checklist table: every row's status updated to its final value (live URL, public repo, video link, setup steps verified, `.env.example` clean, both provider sections, four screenshots, attribution, eligibility statements incl. the began-1-Dec statement and the Excluded Countries List URL); `git -C <R> add -A && git commit -m "docs: final submission checklist verification" && git -C <R> push origin main`; report `DONE` — the lane is submission-complete.
