# StockSense — Backend Specification (SPEC-BE)

**Status:** documentation baseline (no implementation authorized by this document alone)
**Version:** 1.0 · **Date:** 2026-12-04
**Design of record:** `~/.local/handoffs/long-tail-hackathon/artifacts/long-tail-spec-stocksense.md`
**Companion documents:** [PRD](PRD.md) · [SPEC-FE](SPEC-FE.md) · [SPEC-UIUX](SPEC-UIUX.md) · [DESIGN-ADR](DESIGN-ADR.md)

---

## 1. Hard external dependencies (blocking, read first)

| Dependency | Owner | Needed by | Funding / content spec | Notes |
|---|---|---|---|---|
| Day-1 funded mainnet smoke-test address (Gate B) | RECTOR | Day 1, before full implementation | Funded public mainnet address, not necessarily the final demo taker; enough USDC and SOL to verify selected self-contained router, NVDAx transferHook simulation, Dflow/OKX behavior, and CoinGecko route coverage | No unfunded fallback is permitted. Any gate failure is stop-and-fix. Do not set `receiver` or a different `payer` unless intentionally disabling Dflow/OKX. |
| Final funded demo taker | RECTOR | Before the Day-7 clean end-to-end run | RECTOR-controlled public mainnet address with enough USDC (≥ `inputUSDC` + $1 design buffer) and SOL (fees + rent) for the $100 judge quote and network costs | Private key never enters the app; no signature or broadcast occurs. Public-address disclosure requires RECTOR approval. |
| Balance monitoring | Builder runbook | Through 22 Dec 2026 (winner announcement; key access ends 31 Dec) | Runbook step re-checking the taker's USDC/SOL balances before every demo, recording, and judging session | The taker is a public account; its funds must remain sufficient through judging. |

Additional RECTOR-owned inputs: CoinGecko Analyst key (claim form by **12 Dec 2026 23:59 UTC**; access ends **31 Dec 2026**), optional Jupiter Free key decision, region-policy decision (ADR-005). None of these are obtainable by the builder alone; absence of the funded addresses is an effective submission blocker, not a degradation.

---

## 2. Logical architecture

```text
Browser UI (no provider secrets)
        |
        v
Server-only provider boundary
  |-- NVDA catalog + issuer terms + region policy
  |-- Reference snapshot + calendar/session adapters
  |-- CoinGecko identity + every-hop route-pool/trade gate
  |-- Onchain pause + enforced transfer-hook gate
  |-- Funded-taker preflight + Day-1 smoke evidence
  |-- Quote/router queue + unsigned preview
  |-- Multiplier dual-source gate
  |-- Receipt composer + provenance store
        |
        |-- CoinGecko RWA/onchain
        |-- Alpaca snapshots/calendar/clock
        |-- xStocks public multiplier/status API
        |-- Ondo identity/terms docs (no API integration)
        |-- Jupiter order (quote / unsigned transaction)
        |-- Solana RPC (read / simulate)
```

### 2.1 Module breakdown

| Module | Responsibility | Key inputs | Outputs |
|---|---|---|---|
| Catalog & identity | Resolve each configured underlying asset's RWA ID (config-driven catalogue, default `[NVDA, TSLA]`), xStocks/NVDAon token variants, issuers, mints from CoinGecko canonical data; reject spoofed or guessed identifiers | `/rwas/list`, `/rwas/issuers/list`, `/rwas/{id}?tokens=true` | `UnderlyingAsset` per asset, `TokenVariant` (xStocks full; Ondo identity-only), `CG_IDENTITY_CONFLICT` on mismatch |
| Reference feed | Fetch NVDA snapshot/quote/calendar/clock from Alpaca; derive session state; select and label `lastClose` source/semantics | Alpaca snapshot, latest quote, calendar, clock | `ReferenceSnapshot` with `lastCloseSource`, `lastCloseSemantics`, `session`, timestamps |
| Route gate | Resolve every Jupiter `routePlan` hop through CoinGecko pools; validate fields and NVDAx-side trade evidence | Jupiter `routePlan`, CoinGecko `pools/{ammKey}`, `pools/{pool}/trades` | per-hop verification records, `RouteHop[]`, exact `CG_*` block reasons |
| Onchain gate | Read NVDAx mint/extensions (`pausableConfig`, `transferHook`, `scaledUiAmountConfig`), authorities, program, decimals; reconcile multiplier | Solana RPC `getAccountInfo(jsonParsed)` | `OnchainPauseEvidence`, `MultiplierEvidence`, `ONCHAIN_PAUSED` / hook diagnostics |
| Quote & preview | Request comparison quotes (no `taker`) and taker transactions (funded taker) with identical router policy; decode and verify; simulate without broadcasting | Jupiter `/order`, Solana `simulateTransaction` | `ExecutableQuote`, `PreviewDiagnostic`, unsigned transaction |
| Funded-taker preflight | Verify public address, USDC ATA/balance (≥ inputUSDC + $1 buffer), SOL for fees/rent, ≤30s freshness | Solana RPC balances | preflight record with actual/required balances, slot, timestamp |
| Multiplier gate | Dual-source xStocks API vs onchain Scaled UI; classify reason; enforce activation pause; exact `network=Solana` contract | xStocks multiplier/current, multiplier/history, status; RPC | `MultiplierEvidence`, pass/block with conflict diagnostic |
| Receipt composer | Deterministic composition of all observations, formulas, provenance, warnings, hashes | all modules | `DecisionReceipt` with content hash, `asOf`/`expiresAt` |
| Provider queue | Single Jupiter queue (30 rpm keyless: 24 normal + 6 preview reserve, ≥2.1s spacing); bounded backoff; dedup | all provider calls | admission/rejection with budget state |

**Invariant:** the server is the only holder of provider credentials. The browser receives receipts, decoded instructions, and provenance — never keys, never transaction-assembly capability beyond what `POST /api/preview` returns.

### 2.2 No-signing invariant (absolute)

No code path calls Jupiter `/execute` or Solana `sendTransaction`. No private key, seed phrase, or signing material is stored, requested, or accepted. The funded taker participates only as a public address in `/order? taker=<pubkey>` and `simulateTransaction` with `sigVerify=false`. Devnet is out of scope entirely. Any future signing hand-off (Phase 1, C5) is a user-wallet hand-off and requires a new RECTOR decision — it is not an implementation shortcut.

**Signing stays a production-phase promotion, deliberately.** Catalogue expansion does not change this boundary: the preview remains unsigned/simulated for every asset, including TSLA. A user-wallet-signed hand-off creates an acquisition path, which collapses ADR-005's legal basis for the no-region-gate decision — xStocks are unavailable in the US/UK/Canada/Australia, Ondo prohibits US persons and other restricted jurisdictions (CoinGecko [Excluded Countries List](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List) governs builder eligibility), and a US judge must be able to run the demo without being handed an acquisition suggestion. Region-gating design work therefore precedes signing in production v1 (ADR-011).

### 2.3 Catalogue scope and the per-asset identical pipeline

The supported asset list is **configuration, not code**: a config-driven catalogue, default `[NVDA, TSLA]`, with the binding judge path pinned to NVDA at the $100 default. Every configured asset runs the **identical pipeline** — canonical CoinGecko identity resolution, multiplier/session gates, every-hop route verification with trade evidence, onchain pause/hook checks, funded-taker preflight, receipt composition — with no per-asset shortcuts. `UNSUPPORTED_ASSET` is **not** a runtime pipeline reason: it applies only to an asset outside the configured catalogue, or to an asset that failed its catalogue-entry gate and therefore was never admitted (§4.1). Once admitted, every runtime gate failure on that asset returns its exact reason — `CG_*`, `ONCHAIN_PAUSED`, `TRANSFER_HOOK_FAILED`, `MULTIPLIER_CONFLICT`, etc. — identical in kind to NVDA's; there is no collapse of runtime failures into unsupported-asset.

The second-issuer comparison is **asset-generic**. For any configured asset, the comparison screen runs the same branch logic as the NVDA judge path: when a verified second issuer exists for the ticker (CoinGecko RWA identity + issuer cross-check + Solana RPC mint verification), the full comparison branch runs (e.g. TSLA on xStocks beside TSLAon on Ondo); otherwise the screen renders the **single-issuer state** — the one verified issuer's full card plus the plain-language statement that no other verified issuer exists for this ticker, so there is nothing to compare (this is a distinct state, not a duplication of the first issuer's card). NVDA at the $100 default remains the mandatory, verbatim judge path and the asset the Day-1 gates prove.

**Day-1-style gate per catalogue entry.** NVDA is proven by Gates A/B/C on Day 1. A new asset enters the catalogue only after running the same gate shape once for that asset — canonical identity resolution, every-hop route coverage, 24-hour trade evidence on the xStocks-variant side, onchain extension reads (`pausableConfig`/`transferHook`/`scaledUiAmountConfig`), and multiplier contract checks against its own issuer fixture — with evidence recorded under `evidence/catalogue/<symbol>/`. An asset that has not passed its gate is not in the config, and a request for it returns an `UNSUPPORTED_ASSET` blocked receipt.

---

## 3. Provider contracts

Each contract states: endpoints, required fields, error semantics, and budget. No external source is treated as available until its account, key, license, and a live response have been checked; unavailable inputs produce an explicit `unknown` state, never a best-effort number.

### 3.1 CoinGecko (RWA + onchain; canonical identity and preview gate)

CoinGecko explicitly notes that RWA `tokenized_market_data` is the **aggregated onchain tokenized market, not the underlying asset's spot market**; it is never used as the NVDA share reference price. RWA ticker `cost_to_move_up_usd`/`cost_to_move_down_usd` describe **2% orderbook movement**, not user-sized impact, and never substitute for a quote.

| Feature | Endpoint (verbatim) | Planned use and limits | Cache / budget |
|---|---|---|---|
| Canonical asset discovery | `GET /rwas/list` (`id`, `symbol`, `name`, `asset_type`) | Resolve every configured asset's RWA ID (default `[NVDA, TSLA]`); filter to the configured catalogue, not every returned asset; not every returned asset has tokens; one call shared across all catalogue assets | daily; 1 call (shared) |
| Canonical issuer discovery | `GET /rwas/issuers/list` (`id`, `name`) | Resolve xStocks and Ondo issuer identity. `xstocks-ecosystem` is documented; Ondo ID must be discovered from the live list; no Ondo API key; one call shared across all catalogue assets | daily; 1 call (shared) |
| Tokenized-market context | `GET /rwas/markets` (`ids`, `issuer`, `sparkline`, `tokenized_market_data`, `last_updated`) | Aggregate tokenized-market context only; not underlying spot, not impact | 30s; 1 call |
| Canonical token variants | `GET /rwas/{id}?tokens=true&tokenized_market_data=true` (`tokens.id`, `symbol`, `platforms.solana`, `issuer_details`) | Select verified NVDAx; record NVDAon identity separately; exclude tokens lacking Solana platform or matching issuer | 30s; 1 call |
| Tokenized ticker context | `GET /rwas/{id}/tickers?depth=true&dex_pair_format=symbol` (`last`, `converted_last.usd`, `bid_ask_spread_percentage`, `cost_to_move_up_usd`, `cost_to_move_down_usd`, `timestamp`, `last_traded_at`, `last_fetch_at`, `is_anomaly`, `is_stale`) | Tokenized-market context only; never underlying reference or exact impact | 15s; 1 call |
| Token/top-pool context | `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools&include_composition=true` (≤50 addresses) | Identity and top-pool context only; never a substitute for resolving every quote hop | 30s; 1 call |
| Every-hop pool verification | `GET /onchain/networks/solana/pools/{ammKey}?include=base_token,quote_token,dex&include_composition=true` | Required for every `routePlan[].swapInfo.ammKey`; validates identity/orientation/dex/fields; does **not** provide per-quote amounts | 30s; 1 call per hop |
| NVDAx-side trade evidence | `GET /onchain/networks/solana/pools/{pool_address}/trades` (`block_timestamp`, `kind`, amounts, prices, `volume_in_usd`, `is_anomalous`) | ≥1 non-anomalous trade within 24h per NVDAx-side pool; exclude anomalies and future timestamps | 10s; 1 call per NVDAx-side pool |
| Token identity/basic security | `GET /onchain/networks/solana/tokens/{address}/info` (`decimals`, `gt_verified`, `mint_authority`, `freeze_authority`, `is_honeypot`) | Cross-check NVDAx/NVDAon metadata; unvetted unless GT Verified; `is_honeypot=unknown` is not a pass | 5 min; ≤2 calls |
| Issuer catalogue cross-check | `GET /rwas/issuers/{id}` (`tokens.id`, `platforms`, `updated_at`) | Cross-check identity/support if needed | daily; ≤2 calls |

**Cold-flow budget (itemized per catalogue asset):** shared catalogue calls (`/rwas/list`, `/rwas/issuers/list`) are fetched once daily and deduplicated across all assets — **2 calls shared, not per asset**. Each asset then adds its own per-asset shape: ~10–14 base calls (identity `tokens=true`, market/ticker/token context, `tokens/{address}/info` ≤2, issuer cross-check ≤2) + one pool call per route hop + one trade call per xStocks-variant-side pool → **12–20 calls per asset per cold flow**; the two-asset default catalogue therefore peaks near **26–42 calls per cold flow** with both assets cold (2 shared + 12–20 + 12–20). Hackathon Analyst allowance: 500,000 calls / 500 RPM through 31 December — the catalogue default `[NVDA, TSLA]` uses under 0.01% of the allowance even with continuous judging. Lower plans reduce identity/catalogue calls without removing the preview gate. Identity data shared across assets (issuer list, ecosystem metadata) is cached under the same dedup keys regardless of which asset requested it.

**Attribution:** "Data provided by CoinGecko" on RWA price/market displays; "On-chain data provided by GeckoTerminal" / "Powered by CoinGecko API" on onchain displays; official linked logo near the data per the [attribution guide](https://brand.coingecko.com/resources/attribution-guide); never imply endorsement.

### 3.2 Alpaca (reference feed; Day-1 Gate C governs semantics)

| Endpoint | Used fields | Limits / semantics |
|---|---|---|
| `GET /v2/stocks/NVDA/snapshot` (or `/v2/stocks/snapshots?symbols=NVDA`) | `latestQuote`, `latestTrade`, `minuteBar`, `dailyBar.c`, `dailyBar.t`, `prevDailyBar.c`, `prevDailyBar.t` | Basic plan is **IEX-only**, not SIP or official consolidated close. Day 1 verifies latest-snapshot availability on Basic and whether `dailyBar.c` at 16:30 ET and PRE_MARKET is a regular-session close or an extended-hours-inclusive last trade; the adapter records `lastCloseSource` (`dailyBar.c` \| `prevDailyBar.c`) and `lastCloseSemantics` accordingly. Never label an extended-inclusive value a regular-session close. |
| `GET /v2/stocks/quotes/latest` | `bp`, `ap`, `bs`, `as`, `t`, condition/exchange | Zero bid/ask is not a current quote. Actual IEX quote hours verified Day 1; never assumed to cover the full calendar session. |
| `GET /v2/calendar` | `date`, regular `open`/`close`, `session_open`, `session_close`, `settlement_date` | Coverage 1970–2029. Never infer holiday from weekday or a frozen price. Unavailable calendar ⇒ session unknown ⇒ preview blocked. |
| `GET /v2/clock` | `is_open`, `timestamp`, `next_open`, `next_close` | Drives `CLOSED` explanation ("next open") when available. |

Paid upgrade (Algo Trader Plus, $99/month) is a RECTOR decision (ADR-004/PRD §12.5); the app must never silently upgrade feeds or costs.

### 3.3 xStocks public API (multiplier + issuer status; SS-20 contract)

| Endpoint | Contract |
|---|---|
| `GET /public/assets/{symbol}/multiplier?network=Solana` | `currentMultiplier`, `newMultiplier`, `activationDateTime`, `reason` (`FeeAccrual`, `Dividend`, `Split`, `ReverseSplit`, `Administrative`). Exact case-sensitive `network=Solana` required. |
| `GET /public/assets/{symbol}/multiplier/history?network=Solana` | `reason`, `multiplier`, `previousMultiplier`, `activationDateTime`; paginated for continuity. Exact `network=Solana` required. |
| `GET /public/system/status/{symbol}` | `isMarketTradingHalted`, `isAtomicTradingHalted`, `allowedOperations`. Takes **no** `network` parameter; used only for issuer primary-market display context. |

**Normative contract tests:** reject lowercase `network=solana`; reject any `network` parameter on the status endpoint. `Administrative` is the documented "other" category; no `Other` enum is invented.

### 3.4 Jupiter Swap API V2 (quotes + unsigned transactions)

| Aspect | Contract |
|---|---|
| Comparison quote | `GET /order` **without** `taker`; returns quote, route, fees; no transaction |
| Preview transaction | `GET /order` **with** `taker=<funded public address>`; returns assembled transaction |
| Router policy | `excludeRouters=jupiterz`; self-contained routers only; identical router set and price policy for comparison and preview |
| Mode assertion | Response `mode="manual"` asserted; `mode` is a response field, never an invented request parameter |
| Route payload | `routePlan[].swapInfo.ammKey`, `inputMint`, `outputMint`, `inAmount`, `outAmount`, `label`, `percent`, `bps`, `usdValue`, `router`, `mode`, `feeBps`, `platformFee`, `priceImpact`, `transaction`, `lastValidBlockHeight`, `errorCode` |
| Error codes | `errorCode=1` insufficient input-token funds; `2` insufficient SOL for gas; `3` below gasless minimum. `transaction: ""` with an `errorCode` is a failure, never a preview |
| Forbidden | `/execute` anywhere; signing; broadcasting; devnet |
| Rate limits | Keyless 0.5 req/s, 30 req/min; Free 1 req/s, 60 req/min (optional, RECTOR-approved). Optional `receiver` or a different `payer` disables Dflow/OKX — not set unless intentionally disabling them |

### 3.5 Solana RPC (read-only verification + simulation)

| Call | Used for |
|---|---|
| `getAccountInfo(mint, jsonParsed)` | NVDAx mint account: decimals, token program, mint/freeze authorities, Token-2022 extensions — `pausableConfig.state.paused`, `transferHook.state.programId`, `scaledUiAmountConfig.state.multiplier` / `newMultiplier` / `newMultiplierEffectiveTimestamp` |
| Token-account reads | Funded-taker USDC ATA status, balances, rent context — no signature requested |
| `simulateTransaction` | `sigVerify=false`, `replaceRecentBlockhash=true`, inner instructions where supported; verifies the selected router handles any enforced NVDAx transferHook; never followed by `/execute` or `sendTransaction` |
| `getBlockHeight` / slot reads | `pausedObservedSlot`, blockhash validity context (`lastValidBlockHeight`) |

**How Solana is used (for README; concrete first):** mainnet read-only verification of the NVDAx mint and Token-2022 extensions; authoritative onchain pause and transfer-hook checks; raw-vs-scaled reconciliation via Scaled UI Amount; funded-taker public-address preflight; unsigned transaction assembly via Jupiter with every hop decoded; `simulateTransaction` proof that the selected router executes the transfer hook — all without any signature or broadcast.

### 3.6 Ondo (documentation only)

NVDAon identity and quote model come from CoinGecko RWA identity plus Ondo's public pricing/eligibility documentation. Indicative price ≠ executable quote (order-specific, ~30s guarantee, proprietary spread); pools may be irrelevant to execution. **No Ondo API key, multiplier call, quote call, or preview.** Default output is the issuer-app link, never a scraped or fabricated quote.

---

## 4. CoinGecko route gate (normative algorithm, §9.10)

Throughout this section and the contracts above, `NVDA`/`NVDAx` name the **judge-path instance** of an asset-generic rule: every admitted catalogue asset substitutes its own underlying symbol, RWA ID, and verified xStocks-variant mint. "NVDAx-side" therefore means "the selected asset's verified xStocks-variant-side"; the endpoints and field requirements are identical for TSLAx and every other admitted asset.

1. Take `routePlan` from a fresh quote. Every hop must expose `swapInfo.ammKey`, `inputMint`, `outputMint`, `inAmount`, `outAmount`, `label`, plus `percent`, `bps`, `usdValue`. Amounts and route shares must be non-negative and internally consistent.
2. Resolve **every hop** through `GET /onchain/networks/solana/pools/{ammKey}?include=base_token,quote_token,dex&include_composition=true` — not merely `top_pools`.
3. Require exact pool address, token-mint identity, base/quote orientation, dex, and hop consistency against the quote's route topology. The pool endpoint does not provide per-quote amounts: validate `inAmount`/`outAmount` from Jupiter's `routePlan` and ensure the pool's orientation is consistent with those mints. A missing or unverifiable required hop → `CG_ROUTE_POOL_MISMATCH`, no preview.
4. Require present and non-negative: `reserve_in_usd`, `volume_usd.h24`, `base_token_price_usd`, `quote_token_price_usd`, `base_token_balance`, `quote_token_balance`, `base_token_liquidity_usd`, `quote_token_liquidity_usd`, `pool_created_at`. Missing → `CG_POOL_FIELD_MISSING`; negative/malformed → `CG_POOL_FIELD_INVALID`; never coerce missing values to zero. A provider-supplied numeric zero reserve/volume → `CG_INSUFFICIENT_LIQUIDITY`.
5. For each NVDAx-side pool (`inputMint` or `outputMint` equals the verified NVDAx mint), require ≥1 **non-anomalous trade within 24 hours** using the trade's `block_timestamp`; exclude anomalous and future-dated trades. None → `CG_STALE_TRADE`, no preview. The 24-hour window is a design assumption, not a provider guarantee. Intermediate hops need pool verification but not an independent NVDAx trade.
6. Day-1 Analyst-key verification must prove route coverage and 24-hour NVDAx-side trade availability. Failure is a stop-and-fix gate — never permission to infer a pool from Jupiter or relax evidence.

### 4.1 Error taxonomy (canonical blocked-reason enum)

This table is the single canonical `BlockedReceipt.reason` enum: §6.1/§6.2 and SPEC-FE §5 map it 1:1, and no other list is authoritative.

| Code | Meaning |
|---|---|
| `CG_ROUTE_POOL_MISMATCH` | Required hop missing or unverifiable via `pools/{ammKey}`; identity/orientation conflict with route topology |
| `CG_POOL_FIELD_MISSING` | Required pool field absent (never coerced to zero) |
| `CG_POOL_FIELD_INVALID` | Required pool field negative or malformed |
| `CG_INSUFFICIENT_LIQUIDITY` | Provider-supplied numeric zero reserve/volume |
| `CG_STALE_TRADE` | No non-anomalous NVDAx-side trade within 24h |
| `CG_IDENTITY_CONFLICT` | RWA/token/issuer/mint mapping conflict between providers or issuer docs |
| `CG_PROVIDER_UNAVAILABLE` | CoinGecko outage/429 after bounded backoff |
| `ONCHAIN_PAUSED` | Onchain `pausableConfig.paused=true` regardless of issuer market flags |
| `TRANSFER_HOOK_FAILED` | Enforced transfer hook rejected in simulation; router/program/error and diagnostic ID preserved |
| `FUNDED_TAKER_INSUFFICIENT` | USDC or SOL shortfall (with Jupiter `errorCode` 1/2 where returned) |
| `SESSION_UNKNOWN` | Calendar/clock unavailable; market state unknown |
| `QUOTE_EXPIRED` / `BLOCKHASH_EXPIRED` | Refresh required; old transaction never reused |
| `SPOOFED_MINT` | Selected token does not match verified issuer asset; official mint/docs displayed |
| `STALE_REFERENCE` | Reference quote beyond TTL or zero bid/ask where a current reference is required |
| `ROUTER_MISMATCH` | Comparison and preview router sets differ, or a JupiterZ/RFQ route was selected |
| `SIMULATION_FAILED` | Simulation error other than a transfer-hook rejection: unexpected program/instruction, or mint/amount mismatch; diagnostic ID preserved |
| `MULTIPLIER_CONFLICT` | Dual-source multiplier disagreement, or non-routine category inside the activation pause; operator-resolvable diagnostic |
| `UNSUPPORTED_ASSET` | Asset/issuer/chain outside the configured catalogue (default `[NVDA, TSLA]`), or an admitted asset whose catalogue-entry gate failed — never a runtime pipeline reason (SPEC-BE §2.3: runtime failures return their exact `CG_*`/`ONCHAIN_*`/`MULTIPLIER_CONFLICT` reason); no similarly named substitute |
| `REGION_DISABLED` | Region-gating selected by RECTOR and region unknown/prohibited (preview disabled; educational comparison remains) |

---

## 5. Data model

### 5.1 Entities (§9.1)

- `UnderlyingAsset`: RWA ID, symbol, name, asset type, exchange, issuer-independent reference metadata — one instance per configured catalogue asset (default `[NVDA, TSLA]`).
- `TokenVariant`: CoinGecko token ID, issuer ID/name, Solana mint, raw symbol/name, decimals, token program, shares multiplier, price basis, issuer-document URLs.
- `ReferenceSnapshot`: `latestQuote`, bid/ask and sizes, mid, `lastClose`, `lastCloseSource` (`dailyBar.c` | `prevDailyBar.c`), `lastCloseSemantics`, bar date/timestamp, `feed=iex`, `session`, observed/fetch times.
- `TokenMarketSnapshot`: tokenized-market price, last trade, pool, depth, reserve, volume, anomaly/stale flags, source timestamps, CoinGecko reason.
- `RouteHop`: `swapInfo.ammKey`, `inputMint`, `outputMint`, `inAmount`, `outAmount`, `label`, `percent`, `bps`, `usdValue`, resolved pool identity, required fields, trade evidence where NVDAx-sided.
- `ExecutableQuote`: side, input/output mint, raw amounts, displayed output, router set, price, route/pools, slippage, fees, funded taker, quote creation/expiry, request ID.
- `IssuerTerms`: redemption route, KYC/whitelist needs, dividend treatment, corporate-action behavior, market hours, transfer/delegate restrictions, eligibility docs, terms version and observation time.
- `OnchainPauseEvidence`: `pausableConfig.paused`, `transferHook.programId`, enforced hook state, authority, observed slot/timestamp, issuer `isMarketTradingHalted`, `isAtomicTradingHalted`, `allowedOperations`.
- `DecisionReceipt`: selected variant, amount, normalized observations, formulas, warnings, session, uncertainty, source hashes, router-set hash, funded-taker preflight, CoinGecko conclusion, generation/expiry time, unsigned-preview reference.
- `PreviewDiagnostic`: decoded instruction summary, expected vs actual mint/amount, router/transferHook result, simulation logs/error, blockhash and last-valid height, timestamp.
- `MultiplierEvidence`: xStocks `currentMultiplier`, `newMultiplier`, `activationDateTime`, `reason`, history `previousMultiplier`, onchain Scaled UI value, source timestamps, pause window, conflict diagnostic.

### 5.2 Price bases and units (§9.2)

Every price/amount object carries `priceBasis` and `amountBasis`; there is no default guess.

| Quantity | Meaning | Unit |
|---|---|---|
| `rawToken` | Onchain settlement amount before display scaling | raw token units; integer base units for transactions |
| `displayToken` | User-facing share-equivalent amount after multiplier | displayed token units |
| `m` | Shares per raw token / issuer display multiplier | dimensionless decimal, not necessarily 1 |
| `P_raw` / `P_display` | Price per raw / displayed token | USD per unit |
| `R` | Underlying NVDA reference price | USD / share |
| `q_display` | User-selected displayed quantity | displayed token units |

```text
displayToken = rawToken * m
P_display    = P_raw / m
rawToken     = displayToken / m
baseUnits    = rawToken * 10^decimals
```

`rawToken × P_raw = displayToken × P_display` must reconcile within explicit decimal rounding. If a provider returns scaled/display prices, the adapter records `priceBasis=display` and **does not divide again**. Provider/RPC/issuer semantic mismatch yields `unknown`, not a best-effort number. Transactions always use raw amounts; users see scaled amounts.

### 5.3 All-in arithmetic and non-additive diagnostics (§9.3)

| Measure | Formula | Interpretation |
|---|---|---|
| Reference value | `referenceValue = outputDisplayToken × R_ask` | Value of NVDA exposure at the fresh reference ask |
| Total cash outlay | `totalCashOutlay = inputUSDC + externallyPaidNetworkFeeUSD` | USDC input plus network cost paid outside that input (SOL fees at contemporaneous verified price) |
| All-in buy premium | `allInBuyPremiumPct = (totalCashOutlay / referenceValue − 1) × 100` | Primary premium; the only total |
| Diagnostic size impact | `(P_exec(q_user) − P_exec(q_min)) / P_exec(q_min) × 100` | Same-side, same-window, independently quoted; already embedded in the route price; **never added again** |
| Diagnostic platform fee | `platformFee.amount`, `feeBps` in native units, converted only with verified price evidence | Itemized for transparency; already embedded; **never added again** |
| Last-close comparison | `(totalCashOutlay / (outputDisplayToken × R_lastClose) − 1) × 100` | Closed-market context only, with `lastCloseSource`, bar date, IEX-only label |
| Estimated round-trip cost | `(USDC_in_buy − USDC_out_sell) / USDC_in_buy × 100` | Optional diagnostic only with fresh buy+sell quotes; not a realized loss |

Reconciled example (known-answer fixture):

```text
referenceValue     = $100.00
inputUSDC          = $101.20
externalNetworkFee = $0.40
totalCashOutlay    = $101.60
allInBuyPremiumPct = (($101.60 / $100.00) - 1) * 100 = +1.60%
```

No screen or receipt sums impact, platform fee, and all-in premium into a second total.

### 5.4 Session state machine (§9.7)

Derived from Alpaca calendar `session_open`/`session_close` and regular `open`/`close` plus current clock, on a scheduled trading date:

| State | Rule |
|---|---|
| `PRE_MARKET` | `session_open <= now < regular open` |
| `REGULAR` | `regular open <= now < regular close` |
| `AFTER_HOURS` | `regular close <= now < session_close` |
| `CLOSED` | Before `session_open`, at/after `session_close`, or any non-trading date (weekends, holidays, early-close periods outside the actual session) |

At 16:30 ET on a regular 09:30–16:00 session with a later `session_close`, the state is `AFTER_HOURS`. An early close moves the boundary to the actual early close, not 16:00. The token's own trading availability is a separate issuer/status check. Session times convert to `America/New_York` for display; UTC retained in the receipt.

### 5.5 Freshness TTLs (§9.5, builder assumptions)

| Session | Reference behavior | Token/quote behavior |
|---|---|---|
| `REGULAR` | `latestQuote` ≤15s old, nonzero bid/ask; `prevDailyBar.c` is context only | Token quote: shorter of provider expiry and 20s; fixed router set |
| `PRE_MARKET` | `dailyBar.c` only with Day-1-verified semantics, else `prevDailyBar.c`; IEX hours verified Day 1 | Same TTL + pre-market warning; token trading status shown separately |
| `AFTER_HOURS` | Same fallback as PRE_MARKET; never official consolidated close | Same TTL + after-hours warning (normal state at 16:30 ET) |
| `CLOSED` | No current reference quote claimed; `dailyBar.c` if bar date/semantics fit the completed trading date, else `prevDailyBar.c`, IEX-only; calendar unavailable ⇒ unknown ⇒ preview blocked | Token quote can be fresh; compared against last-close reference |

Pool/trade evidence uses `block_timestamp` (not cache TTL) for the 24h rule. Token metadata re-read near corporate-action windows. Funded-taker preflight valid ≤30s, repeated before preview. Receipt numbers expire at `expiresAt` (actual quote expiry wins over derived expiry).

### 5.6 Provenance, uncertainty, timestamps (§9.4/§9.6)

All timestamps UTC RFC 3339, source precision retained: `observedAt`, `fetchedAt`, `asOf`, `expiresAt`, `referenceMarketTimestamp`, `lastCloseBarDate`, `session` open/close fields, `termsObservedAt`, `activationDateTime`, `pauseStart`/`pauseEnd`, `routerSetHash`, `routeHopHashes`, `tradeBlockTimestamps`, `fundedPreflightAt`, `CoinGeckoDataAsOf`, `pausedObservedAt`/`pausedObservedSlot`, `hookObservedAt`, `blockHeight`, `lastValidBlockHeight`.

Every computed field records provider/endpoint family, request ID, input/response hashes, formula version, asset/mint/pool identifiers, price basis, timestamps, router-set hash, and a state of `verified`, `degraded`, `unknown`, or `blocked`. There is no numeric "confidence score."

**Receipt integrity:** identical fixtures produce the same normalized receipt hash (excluding generation time). Every number links to input and formula version.

### 5.7 Funded-taker preflight (§9.8)

Verifies: address valid, mainnet, expected taker; correct USDC mint and token account/ATA status incl. rent/creation cost; USDC balance ≥ `inputUSDC` + **$1 design buffer** (not a Jupiter rule); SOL covers estimated signature/priority/rent costs; preflight ≤30s old with actual balance, required balance, slot, timestamp. Failures show actual shortfall, required amount, and Jupiter error code where available — without requesting funds or a signature. Arbitrary unfunded wallets do not satisfy the judge path.

**Queue and dedup:** one Jupiter queue, keyless cap 30 rpm = 24 normal + 6 reserved (preview/retry), ≥2.1s spacing. Optional Free key per RECTOR approval; multiple keys never used to evade limits. **Only quote-only requests may share cache/dedup keys**, and only when input/output mints, amount, side, router-set hash, price policy, and session match. Taker transactions and `requestId` values are never shared across users or reused; the shared funded demo taker is a shared account, not a shared transaction — every preview takes a fresh `/order`.

### 5.8 Multiplier gate and pause authority (§9.9)

- `Dividend` (routine): auto-pass only when API and onchain Scaled UI values agree, history is continuous, and no conflict exists; pending future changes display but do not block outside the pause window.
- `Split`, `ReverseSplit`, `Administrative`, `FeeAccrual`, unrecognized: require dual-source agreement and the defined activation pause; conflict blocks with an operator-resolvable diagnostic (both values, reasons, activation times, source links, hashes).
- **15-minute pause before and after `activationDateTime`** is a conservative design assumption (not an xStocks-issued duration; xStocks documents a brief pause, activation 00:30 UTC the day after ex-date).
- **Pause semantics:** `isMarketTradingHalted` / `isAtomicTradingHalted` / `allowedOperations` are issuer primary-market display context only. Onchain `pausableConfig.paused` and enforced hook state are authoritative: `paused=true` → `ONCHAIN_PAUSED`; enforced hook failure → hook diagnostic; issuer-halt-only outside regular hours with onchain unpaused → warning but valid secondary-market simulation allowed.
- **Observed NVDAx fixture (2026-12-02; evidence, not a permanent assumption):** API returned `isMarketTradingHalted=true`, `isAtomicTradingHalted=false`, `allowedOperations=["Issuance","Redemption","Bridge"]`; RPC returned `pausableConfig.paused=false`, `transferHook.programId=null` at slot `476380770`; `scaledUiAmountConfig.multiplier="1.001701196801074"`, `newMultiplier="1.0028200945446666"`, `newMultiplierEffectiveTimestamp=1796175000`. All values re-read at preview time.

---

## 6. API surface (normative BE↔FE contract)

Domain failures return HTTP 200 with a `BlockedReceipt` — never a 5xx. Transport failures (network, 5xx) are distinct and surface as FE error states.

### 6.1 `GET /api/receipt?asset=NVDA&amountUsd=100&side=buy[&taker=<pubkey>]`

Query: `asset` (must be in the configured catalogue, default `[NVDA, TSLA]`; anything else → blocked unsupported-asset receipt; the binding judge path uses `NVDA`), `amountUsd` (default 100), `side` (`buy`|`sell`; MVP judges `buy`), optional `taker` public key (absent ⇒ quote-only educational result; present ⇒ funded-taker preflight and preview eligibility).

Success — `Receipt`:

```ts
{
  "status": "ok",
  "receiptId": "string",
  "contentHash": "string",
  "variant": {
    "underlying": { "symbol": "NVDA", "rwaId": "string" },
    "issuer": { "id": "string", "name": "string" },
    "mint": "string",
    "rawSymbol": "string",
    "decimals": 0,
    "sharesMultiplier": "string",
    "issuerDocsUrl": "string"
  },
  "amountUsd": 100,
  "session": {
    "state": "REGULAR|PRE_MARKET|AFTER_HOURS|CLOSED",
    "session_open": "RFC3339",
    "session_close": "RFC3339",
    "regular_open": "RFC3339",
    "regular_close": "RFC3339",
    "next_open": "RFC3339?"
  },
  "quote": { /* ExecutableQuote */ },
  "reference": { /* ReferenceSnapshot incl. lastCloseSource, lastCloseSemantics */ },
  "premium": {
    "referenceValue": NumericField,
    "totalCashOutlay": NumericField,
    "allInBuyPremiumPct": NumericField,
    "diagnostics": { "sizeImpactPct": NumericField?, "platformFee": NumericField? },
    "lastCloseComparisonPct": NumericField?
  },
  "routeHops": [ /* RouteHop with per-hop verification */ ],
  "coingecko": { "conclusion": "string", "checks": [VerificationRecord] },
  "onchain": { /* OnchainPauseEvidence */ },
  "multiplier": { /* MultiplierEvidence */ },
  "preflight": { /* funded-taker record when taker supplied */ },
  "risks": [RiskItem],        // at most five novice-relevant groups
  "warnings": [Warning],
  "asOf": "RFC3339",
  "expiresAt": "RFC3339"
}
```

Blocked — `BlockedReceipt`:

```ts
{
  "status": "blocked",
  "reason": "BlockedReason — canonical enum, §4.1 (the only authoritative list)",
  "explanation": "string",      // what failed and why it matters
  "safeNextAction": "string",   // exactly one safe next action
  "detail": { },                // code-specific fields (e.g. ammKey, actual/required balances, newest block_timestamp)
  "asOf": "RFC3339"
}
```

### 6.2 `POST /api/preview {receiptId}`

```ts
{
  "unsignedTx": "base64",
  "decodedInstructions": [DecodedInstruction],
  "simulation": { "ok": true, "logs": ["string"], "diagnosticId": "string" },
  "lastValidBlockHeight": 0,
  "expiresAt": "RFC3339"
}
```

Blocked previews return `BlockedReceipt` (same shape, `reason` from the canonical enum in §4.1). No key material ever crosses this boundary; no `/execute` or `sendTransaction` exists anywhere behind it.

### 6.3 Numeric field envelope (normative)

Every numeric field rendered by the UI is:

```ts
{
  "value": 0,
  "unit": "string",
  "priceBasis": "raw|display|share|usd",
  "amountBasis": "raw|display|share|usd",
  "sourceRef": "string",        // resolvable provenance link
  "asOf": "RFC3339",
  "formulaVersion": "string"
}
```

The UI renders source links from `sourceRef` on every number (SPEC-UIUX §6; SPEC-FE §6).

---

## 7. Fail-closed behavior summary

Fail-closed is the default: any required input that is missing, stale, invalid, conflicting, or unverifiable blocks the affected conclusion with the exact reason — it never invents an answer.

| Condition | Calculation behavior | Preview behavior |
|---|---|---|
| `REGULAR`, fresh reference | Fresh bid/ask; `lastClose` = prior-session context | Allowed when all gates pass |
| `PRE_MARKET`/`AFTER_HOURS` | Day-1-verified `dailyBar.c` semantics or `prevDailyBar.c`; IEX-only labels | Allowed with fresh token data, funded taker, CoinGecko checks, visible session warning |
| `CLOSED`/weekend/holiday/early close | `lastClose` only, labelled IEX-only, bar date shown; no invented current quote | Allowed with fresh token data + warning; calendar unavailable ⇒ `SESSION_UNKNOWN` block |
| Stale reference quote / zero bid-ask | No current premium; offer `lastClose` separately | Block (`STALE_REFERENCE`), or explicit stale-data acknowledgment when current reference not required |
| Issuer primary halted, onchain unpaused | Warning outside regular hours; no pause inference | Allow valid secondary-market simulation |
| Onchain paused / enforced hook rejects | No valid secondary-market conclusion | `ONCHAIN_PAUSED` / hook diagnostic block |
| Multiplier conflict or non-routine category pending | Block (`MULTIPLIER_CONFLICT`) with operator-resolvable diagnostic | Block during activation pause and on conflict |
| Insufficient liquidity / no quote | No impact/premium estimate; no extrapolation from smaller quotes or 2% depth | Block |
| Spoofed mint / metadata mismatch | No comparison for impostor; official mint/docs shown | Block before requesting a taker transaction |
| Route/field/trade gate failures | No verified conclusion; exact `CG_*` reason recorded | Block with that reason |
| Provider outage/429 | Omit dependent calculations; last good update named | Block or queue within budget; no retry storm |
| NVDAon quote unavailable | No premium/impact figure | No preview; issuer-app link |
| Quote/blockhash/preflight expired | Recompute from new inputs | Never reuse the old transaction |
| Wallet absent vs unfunded | Quote-only can remain educational | No taker transaction until funded preflight passes |
| Router mismatch / JupiterZ selected | Recompute both sides with same self-contained set | Block (`ROUTER_MISMATCH`) mismatched preview; requeue |
| Simulation failure | Receipt states the router could not validate the transfer | Block (`SIMULATION_FAILED`, or `TRANSFER_HOOK_FAILED` for hook rejections); no signing or submission path exists |

---

## 8. Day-1 gates as runnable scripts

Each gate is a script with recorded evidence (JSON output committed under `evidence/day-1/`), explicit stop conditions, and a resolution note. Failure stops implementation for correction; no gate authorizes bypass.

**Gate A — Analyst-key route coverage** (`scripts/gate-a-route-coverage`)
- Inputs: CoinGecko Analyst key; live Jupiter `/order` (no taker) for NVDAx $100 buy.
- Checks: (1) canonical identity resolution (`/rwas/list`, `/rwas/issuers/list`, `/rwas/{id}?tokens=true`) yields NVDAx mint + NVDAon identity with no conflicts, and resolves every other default-catalogue asset (TSLA) through the same endpoints; (2) every `routePlan[].swapInfo.ammKey` resolves via `pools/{ammKey}` with matching identity/orientation/dex and all required fields present/non-negative; (3) each NVDAx-side pool has ≥1 non-anomalous trade with `block_timestamp` within 24h. Additional catalogue assets re-run checks (1)–(3) for their own mints under `evidence/catalogue/<symbol>/` (§2.3).
- Stop conditions: any unresolved hop; any missing/invalid field; no qualifying NVDAx-side trade; identity conflict; provider 429 beyond bounded backoff.

**Gate B — Funded mainnet smoke test** (`scripts/gate-b-funded-smoke`)
- Inputs: RECTOR-approved funded mainnet address (public), Jupiter `/order` with `taker`, Solana RPC.
- Checks: preflight passes (USDC ≥ input + $1 buffer; SOL covers fees/rent); `/order` returns a transaction (`mode="manual"`); selected self-contained router simulates NVDAx transferHook via `simulateTransaction` (`sigVerify=false`, `replaceRecentBlockhash=true`); Dflow/OKX behavior matches the documented expectation (no `receiver`/different `payer` set); CoinGecko route coverage confirmed end to end; **no `/execute`, no signature, no broadcast**.
- Stop conditions: funded address absent; any hop unresolvable; any required field missing/invalid; no qualifying trade; insufficient funding; transferHook simulation failure; Dflow/OKX behavior differs from documented expectation. No unfunded fallback proceeds.

**Gate C — Alpaca snapshot semantics and Basic availability** (`scripts/gate-c-alpaca-semantics`)
- Inputs: Alpaca Basic credentials; runs at 16:30 ET and during PRE_MARKET.
- Checks: latest snapshot availability on Basic; determine whether `dailyBar.c` is regular-session close or extended-hours-inclusive last trade at both checkpoints; record actual IEX quote hours; select `lastCloseSource`/`lastCloseSemantics` accordingly.
- Stop conditions: snapshot unavailable on Basic; ambiguous semantics; IEX hours cannot be established. Record feed, plan, field, semantics, and timestamps before implementation.

---

## 9. Test strategy

### 9.1 Known-answer and contract tests (from §15; all must pass)

- All-in arithmetic: $100 reference / $101.20 input / $0.40 fee ⇒ $101.60 outlay, +1.60%; diagnostics never create a second total.
- Raw/scaled: `m=1.05`, raw price $105, raw amount 1, reference $100 ⇒ displayed price $100, displayed amount 1.05, value $105; transaction stays raw.
- Size impact from independently sourced same-side quotes ($25 vs $100); never extrapolated from reserves or 2% depth.
- Session fixtures: 16:30 ET ⇒ `AFTER_HOURS`; PRE_MARKET/REGULAR/AFTER_HOURS/CLOSED/weekend/holiday/early close from calendar; early close moves the boundary; PRE_MARKET uses the AFTER_HOURS `dailyBar.c`/`prevDailyBar.c` fallback.
- Alpaca semantics: no false regular-session-close label; Basic availability asserted per Day-1 evidence.
- xStocks contract: reject lowercase `network=solana`; reject any `network` on status; exact enum set (`Administrative` documented category, no `Other`).
- Pause semantics fixture: issuer-halt-true/onchain-false outside regular hours warns but permits; onchain-true blocks with `ONCHAIN_PAUSED`; enforced hook failure blocks with diagnostic.
- Multiplier: routine Dividend auto-pass on agreement+continuity; non-routine categories require agreement + 15-min pause; conflict blocks with both values, reasons, activation times, links, hashes.
- Funded taker: sufficient ⇒ preflight pass + `/order` + successful simulation without signature; insufficient ⇒ block with actual shortfall and Jupiter error 1/2; no knowingly failing simulation.
- Router policy: identical `excludeRouters=jupiterz` + self-contained set for comparison and preview; `mode="manual"` asserted; JupiterZ never previewable.
- Trade evidence: fresh non-anomalous pass; stale ⇒ `CG_STALE_TRADE`; anomaly-only ⇒ `CG_STALE_TRADE`; intermediate hops need fields but not an NVDAx trade.
- Route/fields: missing hop ⇒ `CG_ROUTE_POOL_MISMATCH`; missing fields ⇒ `CG_POOL_FIELD_MISSING` (no zero coercion); negative ⇒ `CG_POOL_FIELD_INVALID`; numeric zero reserve/volume ⇒ `CG_INSUFFICIENT_LIQUIDITY`; CoinGecko down ⇒ `CG_PROVIDER_UNAVAILABLE`.
- NVDAon: no premium, impact, multiplier call, or preview; identity/terms + issuer-app guidance only.
- Region: proposed no-gate ⇒ comparison + non-broadcast simulation without asking region; alternative ⇒ unknown/prohibited region disables preview; US-judge demo educational/non-broadcast only.
- Scope guards: `SPY` (not in the configured catalogue) ⇒ unsupported state; a non-admitted asset (catalogue-entry gate failed, SPEC-BE §2.3) ⇒ `UNSUPPORTED_ASSET`; an admitted asset's runtime gate failure ⇒ its exact reason (`CG_*`, `ONCHAIN_PAUSED`, `MULTIPLIER_CONFLICT`, …), never `UNSUPPORTED_ASSET`; spoofed mint/changed decimals ⇒ block; unsupported RWA/issuer/chain ⇒ unsupported, no substitute. TSLA (in the default catalogue) exercises the identical pipeline with its own identity, gates, and receipt fixtures.
- Jupiter failure modes: `transaction:""` + `errorCode` ⇒ quote failure shown; expired quote/blockhash ⇒ refresh; provider 401/403/429/500 and RPC timeout ⇒ named input, bounded backoff, then unknown.
- Queue/dedup: ≤24 normal + ≤6 reserved per minute; only quote-only requests share dedup keys; taker transactions never shared or reused.
- Receipt determinism: identical fixtures ⇒ identical normalized hash (excluding generation time).
- Live check: RWA mint = issuer mint = RPC mint; every hop matches CoinGecko identity/orientation; trade freshness matches; no fixture presented as live.

### 9.2 Reliability targets

Ten consecutive live NVDA comparison runs ⇒ ≥9 valid receipts when providers are healthy; 100% correct failure behavior during injected outages; cache TTLs, preflight freshness, and provider limits hold.

### 9.3 Evidence artifacts

JSONL fixture/evidence store in-repo for the slice (signed source manifest per catalogue asset under `evidence/catalogue/<symbol>/`: xStocks-variant/Ondo-variant identity, issuer docs, multiplier history, onchain Scaled UI value, pause/hook observations, verification dates; NVDA additionally carries the Day-1 gate evidence). These manifests are committed at development time and never written at runtime — serverless filesystems are read-only; runtime session/receipt state persists in Upstash Redis with a 24-hour TTL (§11). Production migration: durable queue + evidence store + observability/SLOs on gate availability (C19).

---

## 10. Security, secrets, privacy

- `.env.example` carries placeholder names only (see repo `.env.example`); no real values, private keys, seed phrases, or secret RPC URLs committed; no Ondo API key or devnet setting exists.
- The browser never receives provider secrets. Server logs and error reports redact credentials; diagnostics use rotating salted hashes of public addresses (SS-17).
- Collected data: optional public wallet address; self-declared region only if region-gating is selected. Never seed phrase, private key, KYC document, or trading permission. Receipts contain no secrets and are user-deletable; content-hashed receipts may be stored locally or server-side for 24 hours.
- Non-advisory language enforced at composition time (§13.4 of design SPEC): the receipt never says "buy," "safe," or "recommended."
- Secret scan before every submission-affecting commit (Day-14 gate); leaked keys disqualify per track rules.

---

## 11. Implementation guidance (hackathon-realistic, production-migration-safe)

| Concern | Slice choice | Production migration |
|---|---|---|
| Framework | Next.js 15 (App Router, TypeScript); route handlers as the server-only provider boundary | Same boundary; deployed as stateless serverless functions on Vercel — durable state lives in Upstash + Neon, never the filesystem |
| Validation/contracts | Zod schemas shared FE/BE for `Receipt`/`BlockedReceipt`/`Session`; one schema source of truth drives the API contract and the receipt content hash | Same schemas; versioned |
| Solana | `@solana/web3.js` 1.x (`getAccountInfo` jsonParsed; `simulateTransaction`); plain fetch for Jupiter Swap API V2 | Same |
| Providers | CoinGecko REST + zod (official TS SDK acceptable); Alpaca REST; xStocks public endpoints via fetch | Same + licensed feed (C13) |
| Queue | Shared token bucket in Upstash Redis enforcing the global 24+6/min Jupiter budget (per-instance in-memory buckets cannot enforce a shared budget on serverless; local dev may use the in-memory bucket) | Same limiter on a paid tier/service account (C14) |
| Persistence | Runtime sessions/receipts (24h TTL, content-hashed) in Upstash Redis; the in-repo JSONL files are committed dev-time evidence manifests only (§15) — never runtime writes (serverless filesystems are read-only) | Neon Postgres for receipts/evidence (C19) |
| Testing | Vitest (known-answer + contract tests incl. `network=Solana` case sensitivity and status-endpoint rejects); Playwright scripts recording failure-path evidence for README/video | Continuous CI + observability (C19) |
| UI | React 19 + Tailwind CSS v4 (`@theme inline`, OKLCH tokens) + shadcn/ui (new-york-v4, copy-in) over Radix UI; Recharts via the shadcn chart wrapper + hand-rolled micro-viz; motion, vaul, sonner, cmdk, lucide-react; `next/font`; no client-side provider SDKs (ADR-012, SPEC-FE §1) | Same |
