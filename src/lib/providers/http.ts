/**
 * Shared bounded-backoff transport for provider clients and the day-1 gate
 * scripts. Retries 429, 5xx, and network failures up to `attempts` total
 * calls with exponential backoff (`baseMs * 2^(n-1)`); every other non-2xx —
 * 401/403 included — fails immediately. Response bodies ride on the error
 * verbatim; API keys never appear in error messages or logs.
 */

export interface BackoffOptions {
  /** Total attempts (first call included); default 3. */
  attempts?: number;
  /** Base delay in ms; attempt n sleeps `baseMs * 2^(n-1)`; default 2000. */
  baseMs?: number;
  /** Fetch implementation; defaults to the ambient `fetch`. */
  fetchImpl?: typeof fetch;
}

/**
 * Strips query string and userinfo from a request URL before it is attached
 * to an error (RPC provider keys live in the query; plan.md classes the RPC
 * URL as a credential that is never printed). Endpoint diagnosis only needs
 * origin + pathname.
 */
export function redactUrl(url: string | URL): string {
  const text = String(url);
  const fallback = (): string => {
    // Unparseable (or fabricated-origin): drop anything from the first `?` or
    // `@` on; for an `@` cut, the credentials sit BEFORE it, so trim back to
    // the scheme.
    const q = text.indexOf("?");
    const at = text.indexOf("@");
    const cut = Math.min(...[q, at].filter((i) => i !== -1).concat(text.length));
    if (cut === at) {
      const schemeEnd = text.indexOf("://");
      return schemeEnd === -1 ? "" : text.slice(0, schemeEnd + 3);
    }
    return text.slice(0, cut);
  };
  try {
    const parsed = new URL(text);
    // `new URL` tolerates unknown schemes but yields origin "null" there;
    // fall back to the text cut so no fabricated value is exposed.
    return parsed.origin === "null" ? fallback() : `${parsed.origin}${parsed.pathname}`;
  } catch {
    return fallback();
  }
}

/**
 * Error thrown once an HTTP failure survives the retry cap, or immediately
 * on a non-retryable status. `status` 0 (no HTTP exchange happened, e.g. a
 * client refused to call without credentials) carries an explicit message.
 */
export class ProviderUnavailableError extends Error {
  readonly status: number;
  readonly body: string;
  /** Request URL when the failure came from `boundedBackoffFetch`, if known. */
  readonly url?: string;

  constructor(status: number, body: string, message?: string, url?: string) {
    super(message ?? `HTTP ${status}`);
    this.name = "ProviderUnavailableError";
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

export async function boundedBackoffFetch(
  url: string | URL,
  init?: RequestInit,
  opts: BackoffOptions = {},
): Promise<Response> {
  const attempts = opts.attempts ?? 3;
  const baseMs = opts.baseMs ?? 2000;
  const doFetch = opts.fetchImpl ?? fetch;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let res: Response | undefined;
    try {
      res = await doFetch(url, init);
    } catch (err) {
      lastError = err;
    }
    if (res?.ok) return res;
    if (res) {
      const body = await res.text();
      const retryable = res.status === 429 || res.status >= 500;
      const redacted = redactUrl(url);
      if (!retryable) throw new ProviderUnavailableError(res.status, body, undefined, redacted);
      lastError = new ProviderUnavailableError(res.status, body, undefined, redacted);
    }
    if (attempt === attempts) break;
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, baseMs * 2 ** (attempt - 1));
    await promise;
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
