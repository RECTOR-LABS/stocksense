/**
 * Canonical JSON serialization (Task 25; SPEC-BE §6.1 content-hash basis):
 * object keys recursively sorted, whitespace-free, value-faithful. It mirrors
 * JSON.stringify's semantics except that key order is canonical (sorted) and
 * the values JSON would silently corrupt — an undefined root, NaN/Infinity,
 * bigint, functions, symbols — throw instead of hashing as `null` or
 * disappearing: a receipt number must never hash dishonestly.
 */

export function canonicalJson(value: unknown): string {
  return serialize(value, "value");
}

function serialize(value: unknown, where: string): string {
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) {
        throw new RangeError(`${where}: not a finite number: ${String(value)}`);
      }
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "object":
      break;
    case "undefined":
      throw new TypeError(`${where}: undefined is not JSON-serializable`);
    case "bigint":
      throw new TypeError(`${where}: bigint is not JSON-serializable`);
    default:
      throw new TypeError(`${where}: ${typeof value} is not JSON-serializable`);
  }
  if (value === null) return "null";
  if (Array.isArray(value)) {
    return `[${value.map((item, i) => serialize(item, `${where}[${i}]`)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([key, v]) => `${JSON.stringify(key)}:${serialize(v, `${where}.${key}`)}`)
    .join(",")}}`;
}
