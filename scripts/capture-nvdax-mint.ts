/**
 * One-shot evidence capture (Task 7 Step 3): fetch the NVDAx mint account
 * with `getAccountInfo(… jsonParsed)` from the configured mainnet RPC and
 * write the sanitized parsed account to `fixtures/solana/nvdax-mint.json`
 * (the recorded fixture Task 16's parser tests consume).
 *
 * The mint address comes from the committed Gate A evidence — the newest
 * `evidence/day-1/gate-a-*.json`'s live identity block (the verified
 * xStocks-variant mint), never a hard-coded constant. Step 3 is gated on
 * SOLANA_RPC_URL and the identity PASS, not on the route-coverage hold
 * (RECTOR ruling 2026-12-05). Everything recorded is
 * public onchain data (mint/extensions/authorities); the sanitizer below
 * fails closed on anything outside that shape, and the RPC URL is never
 * printed or recorded. Read-only: no signing, no transaction, no broadcast
 * (no-signing invariant, SPEC-BE §2.2).
 */
import { readdirSync, readFileSync, writeFile } from "node:fs";
import { join } from "node:path";

import { Connection, PublicKey } from "@solana/web3.js";

const DAY1_DIR = join("evidence", "day-1");
const FIXTURE_PATH = join("fixtures", "solana", "nvdax-mint.json");

const SPL_TOKEN_PROGRAMS: Record<string, true> = {
  // SPL Token (classic)
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: true,
  // SPL Token-2022 (xStocks variants mint under it; extensions carry the
  // transfer hook and metadata the fixture records)
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: true,
};

/** Mint-account parsed shape this script records (jsonParsed, type "mint"). */
interface ParsedMintAccount {
  executable: boolean;
  owner: string;
  lamports: number;
  space?: number;
  data: {
    program: string;
    parsed: { type: string; info: Record<string, unknown> };
  };
}

interface GateAEvidenceFile {
  mode?: string;
  identity?: {
    ok?: boolean;
    assets?: Array<{ symbol?: string; mint?: string }>;
  };
}

function fail(message: string): never {
  console.error(`capture-nvdax-mint: ${message}`);
  process.exit(1);
}

/** Newest committed day-1 Gate A file (gate-a-<date>.json); fails closed if none. */
function newestGateAEvidencePath(): string {
  let entries: string[];
  try {
    entries = readdirSync(DAY1_DIR);
  } catch {
    fail(`gate A evidence directory missing at ${DAY1_DIR} — run \`pnpm gate:a\` first`);
  }
  const candidates = entries
    .filter((name) => name.startsWith("gate-a-") && name.endsWith(".json"))
    .sort();
  const newest = candidates[candidates.length - 1];
  if (newest === undefined) {
    fail(`no gate-a-*.json evidence in ${DAY1_DIR} — run \`pnpm gate:a\` first`);
  }
  return join(DAY1_DIR, newest);
}

function loadGateAMint(): string {
  const path = newestGateAEvidencePath();
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    fail(`gate A evidence missing at ${path} — run \`pnpm gate:a\` first`);
  }
  const evidence = JSON.parse(raw) as GateAEvidenceFile;
  if (evidence.mode !== "live") {
    fail(`gate A evidence at ${path} is not a live run (mode ${String(evidence.mode)})`);
  }
  if (evidence.identity?.ok !== true) {
    fail(`gate A evidence at ${path} failed check (1) identity — resolve it before capture`);
  }
  const mint = evidence.identity.assets?.find((asset) => asset.symbol === "NVDA")?.mint;
  if (typeof mint !== "string" || mint.length === 0) {
    fail(`gate A evidence at ${path} carries no NVDAx mint — resolve identity before capture`);
  }
  return mint;
}

/**
 * Fail-closed sanitizer: key material must never reach the fixture. Rejects
 * secret-shaped key names outright, caps every string at 64 chars (only the
 * TokenMetadata text fields uri/name/symbol may run to 256 — public
 * off-chain metadata pointers), and allows base58-length strings —
 * the authority/address/program identifier space — only under keys whose
 * name marks them as public identifiers. Anything else aborts the capture.
 */
const FORBIDDEN_KEY_RE = /priv|secret|seed|mnemon|keypair|entropy/i;
const BASE58_KEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// Case-insensitive on purpose: onchain parsed shapes vary key casing
// (metadataAddress, updateAuthority) while naming the same public-id space;
// forbidden key names are already rejected by FORBIDDEN_KEY_RE above.
const PUBLIC_ID_KEY_RE = /(^|_)mint$|address$|authorit(y|ies)$|programId$|^owner$|^delegate$/i;

function assertPublicMintData(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertPublicMintData(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_KEY_RE.test(key)) {
        fail(`sanitizer: forbidden key name "${key}" at ${path} — not mint/extensions/authorities data`);
      }
      assertPublicMintData(child, `${path}.${key}`);
    }
    return;
  }
  if (typeof value === "string") {
    const key = path.split(".").pop() ?? "";
    // TokenMetadata extension text fields (uri/name/symbol) are public
    // off-chain metadata pointers, capped by the program well below this
    // bound; every other field stays at the original strict 64-char ceiling.
    const maxLen = /^(uri|name|symbol)$/i.test(key) ? 256 : 64;
    if (value.length >= maxLen) {
      fail(`sanitizer: unexpected long string (${value.length} chars) at ${path} (ceiling ${maxLen})`);
    }
    if (BASE58_KEY_RE.test(value) && !PUBLIC_ID_KEY_RE.test(key)) {
      fail(`sanitizer: base58-length string under non-identifier key at ${key} at ${path} — extend the public-id allowlist only after verifying it is a public onchain identifier`);
    }
  }
}

async function main(): Promise<void> {
  try {
    // `.env` is a symlink into secret storage; values are never printed.
    process.loadEnvFile();
  } catch {
    // env-file-if-exists; the RPC URL check below fails with the name only.
  }
  const rpcUrl = process.env.SOLANA_RPC_URL;
  if (rpcUrl === undefined || rpcUrl.length === 0) {
    fail("SOLANA_RPC_URL is not set — Task 7 Step 1 preflight failed; capture cannot run");
  }
  const mint = loadGateAMint();
  let mintKey: PublicKey;
  try {
    mintKey = new PublicKey(mint);
  } catch {
    fail(`gate A evidence mint is not a valid pubkey (length ${mint.length})`);
  }

  const connection = new Connection(rpcUrl, "confirmed");
  // The getAccountInfo RPC call with encoding jsonParsed, via web3.js's
  // parsed-account variant (the brief's `getAccountInfo(… jsonParsed)`).
  const accountInfo = (await connection.getParsedAccountInfo(mintKey, "confirmed")).value;
  if (accountInfo === null) {
    fail(`mint account ${mint} not found on mainnet-beta`);
  }
  if (!(accountInfo.owner.toBase58() in SPL_TOKEN_PROGRAMS)) {
    fail(`mint account owner ${accountInfo.owner.toBase58()} is not an SPL token program`);
  }
  const data = accountInfo.data;
  if (
    Buffer.isBuffer(data) ||
    typeof data !== "object" ||
    typeof data.program !== "string" ||
    data.parsed === null ||
    typeof data.parsed !== "object" ||
    data.parsed.type !== "mint"
  ) {
    fail("jsonParsed response did not parse as a mint account (no data.parsed.type === \"mint\")");
  }
  const parsed = data.parsed as { type: "mint"; info: Record<string, unknown> };
  const recorded: { capturedAt: string; cluster: "mainnet-beta"; address: string; account: ParsedMintAccount } = {
    capturedAt: new Date().toISOString(),
    cluster: "mainnet-beta",
    address: mint,
    account: {
      executable: accountInfo.executable,
      owner: accountInfo.owner.toBase58(),
      lamports: accountInfo.lamports,
      ...(Number.isFinite(data.space) ? { space: data.space } : {}),
      data: {
        program: data.program,
        parsed,
      },
    },
  };
  assertPublicMintData(recorded.account, "account");

  writeFile(FIXTURE_PATH, `${JSON.stringify(recorded, null, 2)}\n`, "utf8", () => {
    const extensions = Array.isArray(parsed.info.extensions)
      ? (parsed.info.extensions as Array<{ extension?: string }>).map(
          (entry) => entry.extension ?? "(unnamed)",
        )
      : [];
    console.log(
      `captured mint fixture: ${FIXTURE_PATH} — program ${recorded.account.owner}, decimals ${String(parsed.info.decimals)}, extensions: ${extensions.join(", ") || "none"}`,
    );
  });
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
