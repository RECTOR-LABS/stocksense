import { describe, expect, it } from "vitest";

import { boundedBackoffFetch, ProviderUnavailableError, redactUrl } from "./http";

describe("redactUrl", () => {
  it("strips the query string (RPC keys live there)", () => {
    expect(redactUrl("https://rpc.helius.xyz/?api-key=supersecret")).toBe(
      "https://rpc.helius.xyz/",
    );
  });

  it("strips userinfo credentials", () => {
    expect(redactUrl("https://user:pass@rpc.example.com/v1")).toBe("https://rpc.example.com/v1");
  });

  it("keeps origin + pathname for endpoint diagnosis", () => {
    expect(redactUrl("https://api.xstocks.fi/api/v2/public/assets/NVDAx/multiplier?x=1")).toBe(
      "https://api.xstocks.fi/api/v2/public/assets/NVDAx/multiplier",
    );
  });

  it("falls back to cutting at ? or @ for unparseable URLs", () => {
    expect(redactUrl("not a url?api-key=secret")).toBe("not a url");
    expect(redactUrl("no-scheme://key@host/path")).toBe("no-scheme://");
  });
});

describe("boundedBackoffFetch error url redaction", () => {
  it("attaches origin+pathname (no query key) to the thrown error", async () => {
    let calls = 0;
    try {
      await boundedBackoffFetch(
        "https://rpc.example.com/?api-key=topsecret",
        {},
        {
          attempts: 1,
          fetchImpl: (async () => {
            calls += 1;
            return new Response("nope", { status: 403 });
          }) as typeof fetch,
        },
      );
      throw new Error("expected a ProviderUnavailableError");
    } catch (err) {
      expect(calls).toBe(1);
      if (!(err instanceof ProviderUnavailableError)) throw new Error("expected ProviderUnavailableError");
      expect(err.url).toBe("https://rpc.example.com/");
      expect(JSON.stringify(err)).not.toContain("topsecret");
    }
  });
});
