import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const BASE58_KEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REDACTED = "[REDACTED]";
const DEFAULT_EVIDENCE_DIR = join("evidence", "day-1");

// The bounded-backoff transport is owned by product code in
// `src/lib/providers/http.ts`; the gate lib re-exports it under its
// historical `GateHttpError` name so existing gate scripts and tests hold.
export {
  boundedBackoffFetch,
  ProviderUnavailableError as GateHttpError,
  type BackoffOptions,
} from "../../src/lib/providers/http";

export interface WriteEvidenceOptions {
  /** Directory to write into; defaults to `evidence/day-1` relative to the process CWD. */
  dir?: string;
}

/** Writes pretty JSON under `<dir>/<name>-<YYYY-MM-DD>.json` (UTC date) and returns the path. */
export async function writeEvidence(
  name: string,
  data: unknown,
  opts: WriteEvidenceOptions = {},
): Promise<string> {
  const date = new Date().toISOString().slice(0, 10);
  const path = join(opts.dir ?? DEFAULT_EVIDENCE_DIR, `${name}-${date}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return path;
}

/**
 * Deep-clones `obj`, replacing every string that looks like a base58 keypair
 * material (32-44 chars of the base58 alphabet) with `[REDACTED]`. Values under
 * keys named `mint`, `pool`, `ammKey`, or matching `*PUBLIC_ADDRESS*` are
 * public data and stay as-is.
 */
export function redact<T>(obj: T): T {
  return redactValue(obj, false) as T;
}

function redactValue(value: unknown, isPublic: boolean): unknown {
  if (typeof value === "string") {
    if (isPublic) return value;
    return BASE58_KEY_RE.test(value) ? REDACTED : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, false));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactValue(child, isPublicKeyName(key));
    }
    return out;
  }
  return value;
}

function isPublicKeyName(key: string): boolean {
  if (key === "mint" || key === "pool" || key === "ammKey") return true;
  return key
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase()
    .includes("publicaddress");
}

const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Wall-clock UTC and America/New_York timestamps for gate checkpoints. */
export function checkpointNow(): { nowUtc: string; nowEt: string } {
  const now = new Date();
  return { nowUtc: now.toISOString(), nowEt: newYorkTimestamp(now) };
}

function newYorkTimestamp(date: Date): string {
  const parts = new Map(
    ET_PARTS.formatToParts(date).map((part): [string, string] => [part.type, part.value]),
  );
  const get = (type: string): string => parts.get(type) ?? "";
  const wallUtc = Date.UTC(
    Number(get("year")),
    Number(get("month")) - 1,
    Number(get("day")),
    Number(get("hour")) % 24,
    Number(get("minute")),
    Number(get("second")),
  );
  const offsetMinutes = Math.round((wallUtc - date.getTime()) / 60000);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return (
    `${get("year")}-${get("month")}-${get("day")}T` +
    `${get("hour")}:${get("minute")}:${get("second")}${sign}${hh}:${mm}`
  );
}
