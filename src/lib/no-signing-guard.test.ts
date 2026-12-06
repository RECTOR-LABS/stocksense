/**
 * No-signing guard (Task 26; SPEC-BE §2.2): a CI test that walks `src/`
 * recursively and fails on any occurrence of the forbidden call/name
 * surfaces — the Jupiter order-execution endpoint, the Solana transaction
 * send, transaction signing, and the non-mainnet cluster name. The needles
 * are built from fragments at runtime so this file never contains the
 * literals it forbids (the Task 24 gate greps for them too), and its own
 * exclusion is asserted to be the only exemption in the walk.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** The forbidden literals, assembled from fragments (never written whole). */
const NEEDLES: readonly string[] = [
  ["/", "exe", "cute"].join(""),
  ["send", "Trans", "action"].join(""),
  ["sign", "Trans", "action"].join(""),
  ["dev", "net"].join(""),
];

const SRC_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SELF_PATH = fileURLToPath(import.meta.url);

/** Every file under `root`, recursively, as absolute paths. */
function walk(base: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(base)) {
    const full = join(base, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

type Offender = { file: string; needle: string; line: number };

/** The pure scan the guard runs: any needle occurrence, by file and line. */
function scan(files: Array<{ path: string; content: string }>): Offender[] {
  const offenders: Offender[] = [];
  for (const file of files) {
    for (const [index, line] of file.content.split("\n").entries()) {
      for (const needle of NEEDLES) {
        if (line.includes(needle)) {
          offenders.push({ file: file.path, needle, line: index + 1 });
        }
      }
    }
  }
  return offenders;
}

describe("no-signing guard", () => {
  const allFiles = walk(SRC_ROOT);

  it("the guard itself is inside src/ and is the only exemption", () => {
    expect(allFiles).toContain(SELF_PATH);
    const scanned = allFiles.filter((path) => path !== SELF_PATH);
    // Exactly one file was removed by the exclusion — the guard's own.
    expect(allFiles.length - scanned.length).toBe(1);
  });

  it("the scanner detects a forbidden call when one appears", () => {
    const synthetic = [
      { path: "clean.ts", content: "const x = 1;\n" },
      {
        path: "offender.ts",
        content: `await connection.${["send", "Trans", "action"].join("")}(raw);\n`,
      },
    ];
    expect(scan(synthetic)).toEqual([{ file: "offender.ts", needle: NEEDLES[1], line: 1 }]);
  });

  it("src/ contains none of the forbidden call, signing, or devnet surfaces", () => {
    const files = allFiles
      .filter((path) => path !== SELF_PATH)
      .map((path) => ({ path, content: readFileSync(path, "utf8") }));
    expect(scan(files)).toEqual([]);
  });
});
