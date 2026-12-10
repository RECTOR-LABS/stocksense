# StockSense Reader-First Implementation Plan (Two-Layer Reader)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Conform StockSense to the approved two-layer reader amendment — it is already novice-first, so the lane work is a rules-3–7 conformance check (one amendment falls out), the gated T60-A durable queue swap, and the gated demo video that records it.

**Architecture:** StockSense's amendment is a **conformance check against rules 3–7 only** of `.long-tail-review/2026-12-09-two-layer-reader-design.md`, applying the vocabulary rule (5) where it helps. The conformance verdicts below were verified against the working tree on branch `docs/design-register-plan` @ `bcc3d6a` (read-only audit of `src/components/**`, `src/lib/copy/**`, `src/lib/contracts/blocked.ts`); exactly one rule fails, and it fails in one component. Everything else is verification tests + gated tail tasks. Prioritized stack with an explicit cut line — each priority ends shippable and verified; a half-edited surface never ships.

**Tech Stack:** Next.js 15/16 (App Router), React 19, shadcn/ui (new-york-v4) + Tailwind CSS v4, Radix UI, Vitest + Testing Library + axe, Playwright (demo capture), pnpm.

**Spec:**
- Binding authority: `/Users/rector/local-dev/RECTOR-LABS/.long-tail-review/2026-12-09-two-layer-reader-design.md` (APPROVED 2026-12-09) — its "Per-lane application → stocksense" line scopes this lane to rules 3–7.
- Lane specs: `docs/PRD.md` (§3 triad, §5.1 voice rules), `docs/SPEC-UIUX.md` (§5.1 novice-first line 1, §5 voice/plain-language, §10 novice test, §11 storyboard), `docs/SPEC-FE.md` §6.4 (`BlockedReceiptView`), `design.md` (dub register — **visual language is locked and unchanged**; content is the spec's to change).
- Superseded-spec note: the amendment's "Spec lines this amendment supersedes" list names **claimflow, tracewhy, lpverdict only** — no StockSense spec line is struck. `docs/PRD.md` §2 and `docs/SPEC-UIUX.md` stand as written (novice-first is already their rule). No docs commit is needed for the specs themselves.
- Old plan context: `docs/plans/2026-12-04-stocksense-implementation-plan.md` — phases, boards, gates, and Tasks 57–63 remain of record where not contradicted here; Task 60's verbatim text and the two-phase dispatch live in `~/.local/handoffs/long-tail-hackathon/slate/leg6/stocksense-t60-prep.md` (§1 and §6 of that brief).
- **This plan supersedes the old plan only where it contradicts the reader rules** (none were found: the old plan never places enum codes, hashes, or budgets as visible layer-1 copy on any reading surface).

## Global Constraints

- **Walk freeze (binding until the lpverdict demo take):** `prime-walk` is LIVE for the lpverdict take. NO build/dev/start on the StockSense main checkout while the walk is live — all P0/P1 verification runs in a worktree off the current branch; whole-checkout builds wait for post-take or run in the worktree only. Tests (`pnpm test`) are CPU-local and fine in a worktree.
- **Parked files (do not touch):** `scripts/render-og.ts` and `src/app/favicon.ico` are validated but uncommitted on RECTOR's nod only. No task may commit, modify, `git add`, or revert them. Every commit step names its files explicitly.
- **Do not commit:** no AI attribution, no pushes, no `vercel env pull` into the repo, ever (see G2 below).
- **Honesty doctrine (SPEC-BE §9.3 / PRD):** every failure named in plain words; no softened blocks; `SDD_FIXTURES` never set on any deployment; synthetic fixtures visibly labeled.
- **SPEC-BE untouched:** `SPEC-BE.md` is never superseded; enum order in `src/lib/contracts/blocked.ts` is normative and unchanged.
- **Automated acceptance (from the amendment, required):** every layer-1 sentence pinned to its typed state by a unit test; disclosures keyboard-reachable; a per-front-door test asserting **no enum code string renders in layer-1 visible text** — scope: layer-1 containers' rendered text, excluding `<title>`, tooltips/`aria-label`, and honesty banners; tests covering a retired line are rewritten exactly once, in this plan.
- **Local env guards (T60 prep §4–§5):** repo `.env` stays a symlink to `/Users/rector/Documents/secret/stocksense/.env` (no store credentials); any reappearing `.env.local` must pass `grep -c '^UPSTASH_' .env.local` ⇒ `0` before any local run; `UPSTASH_*` never added to any local env file (local contract is `MemoryKv`).
- **Process hygiene:** local cleanup by PORT/PID only, never `pkill` by name; env values piped from clipboard (`pbpaste` → `vercel env add`), never echoed.
- **Verification commands (from `package.json`):** `pnpm test` (Vitest run), `pnpm lint`, `pnpm typecheck`, `pnpm build`, gates `pnpm gate:a|b|c|result|e`.

## T1 — Conformance verdicts (rules 3–7, checked against tree @ bcc3d6a)

Run as one bounded audit task; the verdict record ships as evidence. Verified findings:

| Rule | Verdict | Evidence |
|---|---|---|
| **3** — machine-coded material moves to layer 2 | **FAIL (one component, value-scoped)** | In `BlockedReceiptView` (`src/components/blocked/blocked-receipt-view.tsx`, the detail `<dl>`), the **machine-identifier VALUES** render visibly at layer 1 alongside human-labeled facts: `detail.ammKey` (the pool key). Per rule 3's second sentence and rule 9, the labeled human facts in the same ledger — "newest trade (UTC)", actual/required balances, "xStocks multiplier"/"onchain multiplier", "previous close (IEX only)" (`deck.ts:125,193-200`, SPEC-FE:227) — **stay at layer 1**: a fact never hides; the hash beside it does. The register of record ratifies this split: `design.md:411` `blocked` row = "verbatim detail fields in a ledger inset … Numbers: verbatim detail only", matching the receipt's "collapsed integrity" pattern (`design.md:405`); nested detail is "an accordion or a ledger inset" (`design.md:206`). Everything else conforms: route-hop pool evidence already collapses behind the detail drawer (`src/components/compare/issuer-card.tsx:100-109`), and `second-issuer-card.tsx` already carries the mono `issuerId`/`docsUrl` lines inside its `DetailSurface` (Radix Dialog/vaul, not rendered until opened). |
| **4** — codes live only in layer 2 | **PASS** | `BLOCKED_REASONS` strings render only as `data-reason`/`data-state` attributes (never visible text); all visible failure copy comes from `COPY_DECK` sentences (`src/lib/copy/blocked-copy.ts`). |
| **5** — reader vocabulary | **PASS** | Deck carries plain labels with glosses: session states read "Pre-market/Regular/After hours/Closed" (`session-pill.tsx`), reference feed reads "Reference data: Alpaca, IEX only" (`deck.ts:162`), raw-vs-scaled carries its plain gloss (SPEC-UIUX §5.1). No internal term is primary content; nothing to change. |
| **6** — status never color-only | **PASS** | `SessionPill` = icon + plain label + time window; `InlineBanner` = icon + text; quote-availability badge = plain text label; every status carries text, never color alone. |
| **7** — telemetry off reading surfaces | **PASS** | No budget/count UI exists on any reading surface (`grep budget|quota` over `src/components`+`src/app` = 0 hits); Jupiter budgets are server-side config only. Nothing to move. |

The single amendment task (rule 3) is P0 Task 1 below. Rules 4–7 get pinned by the acceptance tests so they cannot silently regress.

## Cut Line and Priority Stack

- **P0 — front door:** rule-3 amendment on the blocked reading surface + verdict record + the three acceptance tests (layer-1 sentence pinning, enum-code exclusion, disclosure keyboard reach). Shippable: `/` renders plain-first in every typed state with zero visible machine material.
- **P1 — inner surfaces + embed:** pin the conformant surfaces (compare, receipt, preview, risks) with the same acceptance tests; second-issuer mono lines behind the existing `DetailSurface`. Shippable: all reading surfaces covered by the acceptance suite.
- **P2 — gated:** T60-A durable queue swap (gated on ASK ③), then the demo video via the staged pipeline (gated ③; records the swap live), then blob upload + embed. T57 five-novice test is RECTOR-scheduled and externally gated — referenced, not planned.

---

### Task 1 (P0): Rule-3 amendment — machine-identifier values move behind a collapsed disclosure; labeled human facts stay in the ledger

**Files:**
- Modify: `src/components/blocked/blocked-receipt-view.tsx` (detail `<dl>` block, ~lines 88–104)
- Modify: `src/lib/copy/deck.ts` (add `UI_STRINGS.blockedView.technicalDetail`, e.g. `"Technical detail"`)
- Test: `src/components/blocked/blocked-receipt-view.test.tsx` (rewrite the `:79` "renders detail.ammKey verbatim" test once; the `:39` newest-trade-timestamp test **stays** as a layer-1 test; `:153` "renders no detail list…" stays)
- Create: `evidence/audits/reader-conformance.md`

**Interfaces:**
- Consumes: `BlockedReceipt` (`src/lib/contracts/blocked.ts`), `COPY_DECK` / `UI_STRINGS.blockedView` (`src/lib/copy/*`), existing `detailEntries()` helper (signature unchanged), `design.md` ledger-inset/accordion rules (lines 200–210, 405, 411).
- Produces: `BlockedReceiptView` keeps the visible ledger inset with every labeled human fact (timestamps, balances, multipliers, last close — verbatim values, `deck.ts` labels); **only machine-identifier values** — keys, hashes, address/pool-shaped strings, decided by shape (base58 32–44 char, 32–64 hex, or the deck's `machineDetailKeys` list seeded with `ammKey`) — render inside a collapsed native `<details data-slot="blocked-machine-detail" className="…bg-bg-muted…">` styled as the register's accordion (no dashed borders, no panel-in-panel; summary reads `UI_STRINGS.blockedView.technicalDetail`). The `<dl>` row structure and all props are unchanged.

- [ ] **Step 1: Write the failing tests** — in `blocked-receipt-view.test.tsx`, rewrite `:79` once:
  - `it("keeps machine-identifier detail values inside the closed disclosure and labeled facts in the visible ledger")`: render the CG_ROUTE_POOL_MISMATCH-style receipt with `detail.ammKey` **and** `detail.newestTrade`; closed state: the ammKey value is absent from visible text while the "newest trade (UTC)" row and its value **are** visible; `details[data-slot="blocked-machine-detail"]` opened: the ammKey value appears.
  - `it("keeps the plain copy at layer 1")`: `whatFailed` sentence, `whyItMatters` sentence, and the `safeNextAction` button text are all visible with the details closed.
  - `it("keeps the disclosure keyboard-reachable")`: `details[data-slot="blocked-machine-detail"] summary` is tab-reachable and toggles on Enter/Space (`userEvent.keyboard('{Enter}')` opens it).
- [ ] **Step 2: Run them** — `pnpm test -- src/components/blocked/blocked-receipt-view.test.tsx`. Expected: FAIL (the ammKey value currently renders in the open ledger).
- [ ] **Step 3: Implement** — in `detailEntries()`, route machine-identifier-shaped values (per the shape rule above, seeded `machineDetailKeys`) into a separate entries list rendered inside the collapsed `<details>`; human-labeled entries keep the existing visible `<dl>`. A receipt whose detail carries only machine values renders the disclosure with no visible ledger, and vice versa — neither is coerced into the other's container. Ledger styling follows `design.md:201` (`bg-subtle`-equivalent tokens in use, no border); the collapsed block is the accordion variant of the nested-detail rule.
- [ ] **Step 4: Run the suite** — `pnpm test -- src/components/blocked src/app/a11y-sweep.test.tsx src/app/designed-states.test.tsx`. Expected: PASS (the a11y sweep must stay green — a native details/summary is axe-clean).
- [ ] **Step 5: Front-door enum-code exclusion test** — add to `src/app/designed-states.test.tsx` (the file that renders `/` states): render the `/` blocked state for every `BLOCKED_REASONS` entry (iterate the frozen tuple) with a detail payload, assert the rendered layer-1 container's `textContent` matches none of `BLOCKED_REASONS` — i.e. `expect(BLOCKED_REASONS.some(code => text.includes(code))).toBe(false)`. Scope is exactly the layer-1 containers' rendered text (attributes, tooltips, `aria-label`, `<title>`, and honesty banners are outside it).
- [ ] **Step 6: Run, then verify the whole suite** — `pnpm test`, then `pnpm lint && pnpm typecheck` (in the worktree, per the walk freeze).
- [ ] **Step 7: Write the verdict record** — `evidence/audits/reader-conformance.md`: the T1 table above verbatim, dated, citing `bcc3d6a` and the amendment path.
- [ ] **Step 8: Commit (explicit files only)**

```bash
git add src/components/blocked/blocked-receipt-view.tsx src/components/blocked/blocked-receipt-view.test.tsx src/app/designed-states.test.tsx src/lib/copy/deck.ts evidence/audits/reader-conformance.md
git commit -m "feat(reader): machine detail values behind a technical-detail disclosure (rule 3)"
```

### Task 2 (P1): Pin the conformant inner surfaces

`second-issuer-card.tsx` already conforms — its mono `issuerId`/`docsUrl` spans are children of its existing `DetailSurface` (`second-issuer-card.tsx:71-85`; Radix Dialog/vaul, not rendered until opened), so no move is made. This task only adds the pinning tests the amendment requires.

**Files:**
- Test: `src/components/compare/compare.test.tsx` (add assertions; nothing rewritten — no existing test pins those mono lines, and no production file changes)

**Interfaces:**
- Consumes: the NVDAon identity fixture in `compare.test.tsx`, `UI_STRINGS.compare`, `UI_STRINGS.nvdaonQuoteUnavailable`.
- Produces: typed-state pins for the second-issuer layer-1 card — regression protection only.

- [ ] **Step 1: Write the pinning tests** — in `compare.test.tsx`:
  - `it("keeps issuerId and docsUrl inside the detail surface, not the layer-1 card")`: with the NVDAon identity fixture, the unopened card's visible text contains neither string; both appear after opening the `DetailSurface` trigger. Expected: PASS as written (pins the already-conformant behavior).
  - `it("pins the quote-unavailable sentence to the typed state")`: with the NVDAon identity fixture, the visible sentence equals `UI_STRINGS.nvdaonQuoteUnavailable` and the badge equals `UI_STRINGS.compare.quoteUnavailable` (layer-1 sentence ↔ typed fixture state).
- [ ] **Step 2: Run** — `pnpm test -- src/components/compare/compare.test.tsx`. Expected: PASS both (this is a pin, not a change).
- [ ] **Step 3: Verify the whole suite** — `pnpm test`, `pnpm lint && pnpm typecheck` (in the worktree, per the walk freeze).
- [ ] **Step 4: Commit**

```bash
git add src/components/compare/compare.test.tsx
git commit -m "test(reader): pin second-issuer layer-1 to its typed state"
```

**P0+P1 shippable cut:** if the day runs out after Task 2, the lane ships here — every reading surface is plain-first, pinned by tests, 904/904-style suite green. P2 is additive and gated.

---

### Task 3 (P2, ⛔ GATED ON ASK ③): T60-A durable queue swap — Upstash replaces per-instance MemoryKv

**GATE MARKER: ⛔ ASK ③ — RECTOR installs Upstash via the Vercel dashboard ("Upstash for Redis", Free, connect to project `stocksense`, all three environments) or authorizes `vercel integration add upstash --name stocksense-upstash --billing-plan <free plan id> -e production -e preview -e development`. Do not start any step below until the gate is open. Dispatch brief of record: `~/.local/handoffs/long-tail-hackathon/slate/leg6/stocksense-t60-prep.md` (§5 resolution sequence, §6 two-phase dispatch, G1–G5 guards).**

**Files:** none in-repo (infrastructure + verification only); evidence lands per the prep brief's Phase A/B commit plan.

**Standing rules encoded (binding for every agent on this task):**
- **NO `vercel env pull` into any repo, ever.** If any `.env.local` appears, `grep -c '^UPSTASH_' .env.local` must be `0` before a local run; a nonzero count is a stop-and-fix (G2 vector: `.env.local` overrides `.env`, and a pulled dev-target pair would point local runs at the production queue).
- Upstash pair must be verified **as a pair** on production and preview by name (`vercel env ls production|preview`); if the marketplace injects legacy `KV_REST_API_*` names, alias real values via dashboard copy-button → `pbpaste` → `vercel env add` (never echo, never pull-and-alias — G5).
- Redeploy after env changes (env changes don't reach an existing deployment's functions); confirm production `Ready`, anon 200.
- Local surface: **no `UPSTASH_*` in any local env file** — local contract stays `MemoryKv` (`config.test.ts` asserts absence); Phase A runs against the production/preview deployment.
- `SDD_FIXTURES` absent everywhere; `FUNDED_TAKER_PUBLIC_ADDRESS` waits for T59 (separate gate), never printed in evidence.

- [ ] **Step 1: Precondition check (all must hold — prep brief §6):** `stocksense-upstash` ● Available on `vercel integration list`; `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` present as a pair on production and preview; production redeployed, `Ready`, anon 200; `.env.local` retired or `grep -c '^UPSTASH_' .env.local` ⇒ `0`.
- [ ] **Step 2: Smoke the shared store** — one live NVDA comparison against production; the receipt's shared-queue behavior and session continuity confirm `UpstashKv` was selected (`makeKvStore` pair branch). A failure here is the real failure state — record it, do not work around.
- [ ] **Step 3: Hand to the T60 dispatch** — Phase A of the two-phase brief (ten-run comparison block ≥ 9/10, secret scan, shot list) runs as soon as Step 2 is green; Phase B waits on T59. The queue/dedup audit (prep §1 Step 3) reads `vercel integration resource inspect stocksense-upstash --scope rectors-primary-workspace` and must hold ≤ 24 normal + ≤ 6 reserve per minute, dedup keys quote-only, no taker tx reuse.
- [ ] **Commit:** per the brief's Step 6 (`chore: clean run evidence and submission audits`) — single commit, or interim `chore: phase-a evidence`.

### Task 4 (P2, ⛔ GATED ON ASK ③, after Task 3): Demo video via the staged pipeline, blob upload + embed

**GATE MARKER: ⛔ ASK ③ — records the T60-A queue swap live; also requires Task 3's store live and (for beats 4–6) T59's funded taker per the shot list's own dependency rows.**

**Files:**
- Create: `takes/T1/` outputs (local, gitignored — check `.gitignore`), the final MP4
- Modify: `README.md` (submission checklist item 3 embed/link) and the landing embed slot if RECTOR ratifies one

**Interfaces:**
- Consumes: `.demo-video/` staged pipeline — `record.mjs` (one command: Playwright 1280×800 capture → `tts.sh` → `captions.sh` → `edit.sh`, condition-driven beats, single take cut from `timings.json`), `shot-list.md` (9 beats, storyboard §11), `narration/*.txt`.
- Produces: one ≤ 3-minute MP4 with voice + captions, honoring §11 rules (no spliced failures; attribution badge in frame where numbers are named; explicit "no mainnet execution" statement).

- [ ] **Step 1: Local dry-run** — `node .demo-video/record.mjs --base http://127.0.0.1:3777 --dry` (landing beat only, no recording) to validate selectors. Local dev server starts by PORT only (`pnpm dev -- -p 3777`), after the `grep -c '^UPSTASH_' .env.local` ⇒ `0` guard, and stops by PID. Note: local runs hit `MemoryKv`, so the local dry-run validates the pipeline, not the swap — the real take runs against production/preview `--base`.
- [ ] **Step 2: Record the take** — `node .demo-video/record.mjs --base https://<live-url> --out takes/T1` (full chain: capture → tts → captions → edit). Real failure states stay on camera; a failed live beat is re-taken only per §11's splice rule.
- [ ] **Step 3: Blob upload** — add `@vercel/blob` as a devDependency if not present; upload via a one-off script `scripts/upload-demo-blob.ts` calling `put("demo/stocksense-demo.mp4", stream, { access: "public", addRandomSuffix: false })` with `BLOB_READ_WRITE_TOKEN` read from the environment (never committed); capture the returned URL into `evidence/demo-url.txt`. RECTOR supplies the token at the point of upload.
- [ ] **Step 4: Embed** — update README submission checklist item 3 with the blob URL (and the YouTube/Loom link RECTOR chooses as the public one); if RECTOR ratifies a landing embed, place the player under the dub-register treatment in the entry screen's footer band — content decision, treatment from `design.md`.
- [ ] **Step 5: Verify + commit** — the uploaded URL serves 200 with `video/mp4`; `pnpm lint && pnpm test` green; commit README/evidence changes only.

```bash
git add README.md evidence/demo-url.txt scripts/upload-demo-blob.ts package.json pnpm-lock.yaml
git commit -m "chore(demo): publish the demo video and embed it"
```

### Task 5 (external gate — reference only): T57 five-novice test

**GATED EXTERNALLY: RECTOR-scheduled** (supplies the five participants and the recording; SPEC-UIUX §10 protocol, DoD #12). No task here plans its execution; the acceptance lines it will measure (§10 table: ≥4/5 plain-language interpretation rows) stand as written in SPEC-UIUX. The reader-first changes above only *improve* those rows — no copy was changed that §10 measures.

## Review Focus

- **A blocked state is the front door for a blocked asset** — the rule-3 failure lived there. Test: the per-front-door enum exclusion in `designed-states.test.tsx` over every `BLOCKED_REASONS` entry (Task 1 Step 5).
- **Disclosure must not swallow the next action** — the safe-next-action button stays outside the details; a reader who never opens it still gets exactly one action. Test: Task 1 Step 1's layer-1 pin.
- **Keyboard-only readers** — native `<details>` toggles on Enter/Space and is tab-reachable; the a11y sweep must stay green. Test: Task 1 Step 1's keyboard test + `a11y-sweep.test.tsx`.
- **The env vector G2** — a future pull writes a prod-serving Upstash pair into `.env.local`, silently pointing local runs at the production queue. Test/guard: the `grep -c '^UPSTASH_' .env.local` ⇒ `0` pre-run rule (Global Constraints; Task 3 Step 1).
- **The demo take must show the swap, not a fixture** — `SDD_FIXTURES` stays absent on every deployment; attribution badges in frame wherever a number is narrated. Verified in Task 3's precondition check and the shot list's own attribution rule.
