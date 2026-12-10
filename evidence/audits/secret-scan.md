# Secret scan — T60 Step 2 (Phase A)

- Date: 2026-12-10 · Scan base: `0a632b2` (origin/main; full history, 122 commits) · Branch `feat/t60a-clean-run-audits`
- Verdict: **CLEAN** — no credentials in history; all scanner hits are public on-chain identifiers or fixtures.

## Passes

1. **`git log -p --all | grep` key-shaped strings**
   - `sk_(proj-|ant-|live|test)?[A-Za-z0-9_-]{20,}` → **0 hits**.
   - `(api[_-]?key|token|secret) = <32+ base64ish>` → only hit: `const SECRET = "EPjFWdd5…"` in `scripts/gates/lib.test.ts:9` — the **USDC mint** (44-char base58 public constant), not a credential.
   - Base58 64-char (Solana keypair seeds) → 4 hits, all `sha256:` test fixture digests in `scripts/gates/lib.test.ts` (len≥64 hex includes base58-class chars). No 64-char base58 private key found.
2. **gitleaks (full git history)** — 112 findings on 9 commits, all triaged:
   - `evidence/**` (103) + `fixtures/providers/**` (5): `ammKey`/`inputMint` values captured from **live Jupiter route plans** — public Solana account keys (Raydium/Orca/Byreal/GoonFi AMMs, USDC mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`). Public by nature.
   - `src/lib/contracts/fixtures.ts` (1): `POOL_AMM_KEY` public fixture constant.
   - `src/lib/contracts/contracts.test.ts`, `scripts/gates/lib.test.ts` (2): public mint/address constants.
   - `docs/PRD.md:81` (1): competitive-landscape table prose (no key present; generic-rule false positive).
3. **trufflehog available but not needed** — gitleaks full-history covered; every hit individually inspected and triaged above.
4. **`.env*` untracked check** — `.env` (symlink to hand-curated secret store) and `.env.local` (Vercel-pull artifact; `grep -c '^UPSTASH_'` ⇒ **0**, G2 vector closed) are **gitignored** (`git check-ignore` verified); only `.env.example` is tracked. `git status` shows no tracked env files. `SDD_FIXTURES` absent from all deployment targets (verified via `vercel env ls`).

No hit disqualifies the run; the scan result is recorded clean.
