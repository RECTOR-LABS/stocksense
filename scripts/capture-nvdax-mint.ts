/**
 * One-shot evidence capture (Task 7 Step 3): fetch the NVDAx mint account
 * with `getAccountInfo(… jsonParsed)` from the configured mainnet RPC and
 * write the sanitized parsed account to `fixtures/solana/nvdax-mint.json`
 * (the recorded fixture Task 16's parser tests consume).
 *
 * The mint address comes from the committed Gate A evidence (the verified
 * xStocks-variant mint), never a hard-coded constant. Everything recorded is
 * public onchain data (mint/extensions/authorities); the sanitizer below
 * fails closed on anything outside that shape, and the RPC URL is never
 * printed or recorded. Read-only: no signing, no transaction, no broadcast
 * (no-signing invariant, SPEC-BE §2.2).
 */
import { readFileSync, writeFile } from "node:fs";
import { join } from "node:path";

import { Connection, PublicKey } from "@solana/web3.js";

const GATE_A_EVIDENCE = join("evidence", "catalogue", "nvda", "gate-a.json");
const FIXTURE_PATH = join("fixtures", "solana", "nvdax-mint.json");

const SPL_TOKEN_PROGRAMS: Record<string, true> = {
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: true,
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnGqXCp9MyzJ: true,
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
  mint?: string;
  rwaId?: string;
  mode?: string;
}

function fail(message: string): never {
  console.error(`capture-nvdax-mint: ${message}`);
  process.exit(1);
}

function loadGateAMint(): string {
  let raw: string;
  try {
    raw = readFileSync(GATE_A_EVIDENCE, "utf8");
  } catch {
    fail(`gate A evidence missing at ${GATE_A_EVIDENCE} — run \`pnpm gate:a\` first`);
  }
  const evidence = JSON.parse(raw) as GateAEvidenceFile;
  if (evidence.mode !== "live") {
    fail(`gate A evidence at ${GATE_A_EVIDENCE} is not a live run (mode ${String(evidence.mode)})`);
  }
  if (typeof evidence.mint !== "string" || evidence.mint.length === 0) {
    fail("gate A evidence carries no NVDAx mint — resolve identity before capture");
  }
  return evidence.mint;
}

/**
 * Fail-closed sanitizer: key material must never reach the fixture. Rejects
 * secret-shaped key names outright, refuses any long string (no field of a
 * jsonParsed mint account is ≥64 chars), and allows base58-length strings —
 * the authority/address/program identifier space — only under keys whose
 * name marks them as public identifiers. Anything else aborts the capture.
 */
const FORBIDDEN_KEY_RE = /priv|secret|seed|mnemon|keypair|entropy/i;
const BASE58_KEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PUBLIC_ID_KEY_RE = /(^|_)mint$|address$|authorit(y|ies)$|programId$|^owner$|^delegate$/;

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
    if (value.length >= 64) {
      fail(`sanitizer: unexpected long string (${value.length} chars) at ${path}`);
    }
    if (BASE58_KEY_RE.test(value) && !PUBLIC_ID_KEY_RE.test(path.split(".").pop() ?? "")) {
      fail(`sanitizer: base58-length string under non-identifier key at ${path} — extend the public-id allowlist only after verifying it is a public onchain identifier`);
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
