import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { MultiplierEvidenceSchema } from "../contracts/entities";
import { createXstocksClient } from "../providers/xstocks";
import type { XstocksMultiplier, XstocksMultiplierHistoryRow } from "../providers/xstocks";
import {
  evaluateMultiplier,
  type MultiplierGateInput,
  type MultiplierGateResult,
} from "./multiplier";

// ---------------------------------------------------------------------------
// Fixtures: the observed NVDAx values (SPEC-BE §5.8, recorded 2026-12-02).
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-12-02T15:30:08Z");
const IN_FORCE = "1.001701196801074";
const PENDING = "1.0028200945446666";
const PREVIOUS = "1.001601193912877";
const ACTIVATION = Date.parse("2026-12-05T00:30:00Z");
const MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";

function api(overrides: Partial<XstocksMultiplier> = {}): XstocksMultiplier {
  return {
    currentMultiplier: IN_FORCE,
    newMultiplier: null,
    activationDateTime: null,
    reason: "Dividend",
    ...overrides,
  };
}

function historyRows(
  overrides: Partial<XstocksMultiplierHistoryRow>[] = [{}],
): XstocksMultiplierHistoryRow[] {
  return overrides.map((o) => ({
    reason: "Dividend",
    multiplier: IN_FORCE,
    previousMultiplier: PREVIOUS,
    activationDateTime: "2026-11-04T00:30:00Z",
    ...o,
  }));
}

function gateInput(overrides: Partial<MultiplierGateInput> = {}): MultiplierGateInput {
  return {
    xstocks: api(),
    history: historyRows(),
    onchainScaled: IN_FORCE,
    nowMs: NOW,
    symbol: "NVDAx",
    mint: MINT,
    ...overrides,
  };
}

function expectBlocked(
  result: MultiplierGateResult,
): Extract<MultiplierGateResult, { status: "blocked" }> {
  expect(result.status).toBe("blocked");
  if (result.status !== "blocked") throw new Error("expected a blocked result");
  expect(result.blockReason).toBe("MULTIPLIER_CONFLICT");
  return result;
}

describe("evaluateMultiplier", () => {
  it("passes a routine Dividend on in-force agreement with continuous history", () => {
    const result = evaluateMultiplier(gateInput());

    expect(result.status).toBe("pass");
    expect("blockReason" in result).toBe(false);
    expect("diagnostic" in result).toBe(false);
    // Evidence is contract-valid and carries both legs with provenance.
    const evidence = MultiplierEvidenceSchema.parse(result.evidence);
    expect(evidence.api.currentMultiplier).toBe(IN_FORCE);
    expect(evidence.onchain.multiplier).toBe(IN_FORCE);
    expect(evidence.history.continuous).toBe(true);
    expect(evidence.history.previousMultiplier).toBe(PREVIOUS);
    expect(evidence.conflict).toEqual({ hasConflict: false, diagnostic: "" });
    expect(evidence.pauseWindow).toEqual({ startsAt: null, endsAt: null });
    expect(evidence.sources.map((s) => s.provider)).toEqual(["xstocks", "solana_rpc"]);
    expect(evidence.sources[0].endpoint).toContain("network=Solana");
    expect(evidence.sources[0].identifiers.symbol).toBe("NVDAx");
    expect(evidence.sources[1].identifiers.mint).toBe(MINT);
    expect(evidence.hashes.api).toMatch(/^sha256:/);
    expect(evidence.hashes.onchain).toMatch(/^sha256:/);
  });

  it("passes a pending routine Dividend outside the pause window (display, no block)", () => {
    const result = evaluateMultiplier(
      gateInput({
        xstocks: api({
          newMultiplier: PENDING,
          activationDateTime: new Date(NOW + 30 * 60_000).toISOString(),
        }),
      }),
    );

    expect(result.status).toBe("pass");
    expect(result.evidence.api.newMultiplier).toBe(PENDING);
    expect(result.evidence.pauseWindow.startsAt).not.toBeNull();
    expect(result.evidence.conflict.hasConflict).toBe(false);
  });

  it("blocks a pending routine Dividend inside the pause window", () => {
    const activationIso = new Date(NOW + 5 * 60_000).toISOString();
    const result = expectBlocked(
      evaluateMultiplier(
        gateInput({ xstocks: api({ newMultiplier: PENDING, activationDateTime: activationIso }) }),
      ),
    );

    expect(result.diagnostic.activationDateTime).toBe(activationIso);
    expect(result.evidence.conflict.hasConflict).toBe(true);
  });

  it("blocks a Dividend whose newest history row does not reach the in-force value", () => {
    const result = expectBlocked(
      evaluateMultiplier(gateInput({ history: historyRows([{ multiplier: "1.05" }]) })),
    );

    expect(result.evidence.history.continuous).toBe(false);
  });

  it("blocks a Dividend whose history chain is broken between rows", () => {
    const result = expectBlocked(
      evaluateMultiplier(
        gateInput({
          history: historyRows([
            {
              multiplier: IN_FORCE,
              previousMultiplier: "1.049",
              activationDateTime: "2026-11-18T00:30:00Z",
            },
            {
              multiplier: "1.05",
              previousMultiplier: "1.001",
              activationDateTime: "2026-10-15T00:30:00Z",
            },
          ]),
        }),
      ),
    );

    expect(result.evidence.history.continuous).toBe(false);
    expect(result.evidence.history.previousMultiplier).toBe("1.049");
  });

  it("chains history regardless of row order and treats empty history as continuous", () => {
    const newest = {
      multiplier: IN_FORCE,
      previousMultiplier: "1.05",
      activationDateTime: "2026-11-18T00:30:00Z",
    };
    const older = {
      multiplier: "1.05",
      previousMultiplier: "1.049",
      activationDateTime: "2026-10-15T00:30:00Z",
    };

    const shuffled = evaluateMultiplier(gateInput({ history: historyRows([older, newest]) }));
    expect(shuffled.status).toBe("pass");
    expect(shuffled.evidence.history.continuous).toBe(true);
    expect(shuffled.evidence.history.previousMultiplier).toBe("1.05");

    const empty = evaluateMultiplier(gateInput({ history: [] }));
    expect(empty.status).toBe("pass");
    expect(empty.evidence.history.continuous).toBe(true);
    expect(empty.evidence.history.previousMultiplier).toBeNull();
  });

  it("blocks a Split agreeing but 10 minutes before activation", () => {
    const result = expectBlocked(
      evaluateMultiplier(
        gateInput({
          xstocks: api({
            currentMultiplier: "1",
            newMultiplier: "2",
            activationDateTime: new Date(NOW + 10 * 60_000).toISOString(),
            reason: "Split",
          }),
          onchainScaled: "1",
          history: historyRows([{ multiplier: "1", previousMultiplier: "1" }]),
        }),
      ),
    );

    expect(result.diagnostic.reason).toBe("Split");
    expect(result.evidence.pauseWindow.startsAt).not.toBeNull();
  });

  it("passes the same Split 16 minutes after activation", () => {
    const result = evaluateMultiplier(
      gateInput({
        xstocks: api({
          currentMultiplier: "1",
          newMultiplier: "2",
          activationDateTime: new Date(NOW - 16 * 60_000).toISOString(),
          reason: "Split",
        }),
        onchainScaled: "1",
        history: historyRows([{ multiplier: "1", previousMultiplier: "1" }]),
      }),
    );

    expect(result.status).toBe("pass");
  });

  it("blocks at the inclusive pause boundaries (15 minutes before and after)", () => {
    const before = expectBlocked(
      evaluateMultiplier(
        gateInput({
          xstocks: api({
            newMultiplier: "2",
            activationDateTime: new Date(NOW + 15 * 60_000).toISOString(),
            reason: "Split",
          }),
          history: historyRows([{ multiplier: "1", previousMultiplier: "1" }]),
          onchainScaled: "1",
        }),
      ),
    );
    const after = expectBlocked(
      evaluateMultiplier(
        gateInput({
          xstocks: api({
            newMultiplier: "2",
            activationDateTime: new Date(NOW - 15 * 60_000).toISOString(),
            reason: "Split",
          }),
          history: historyRows([{ multiplier: "1", previousMultiplier: "1" }]),
          onchainScaled: "1",
        }),
      ),
    );

    expect(before.evidence.pauseWindow.endsAt).not.toBeNull();
    expect(after.evidence.pauseWindow.endsAt).not.toBeNull();
  });

  it("blocks in-force disagreement with a diagnostic carrying both values, sources and hashes", () => {
    const result = expectBlocked(evaluateMultiplier(gateInput({ onchainScaled: PENDING })));

    expect(result.diagnostic.apiValue).toBe(IN_FORCE);
    expect(result.diagnostic.onchainValue).toBe(PENDING);
    expect(result.diagnostic.sources).toHaveLength(2);
    expect(result.diagnostic.hashes.api).toMatch(/^sha256:/);
    expect(result.diagnostic.hashes.onchain).toMatch(/^sha256:/);
    expect(result.evidence.conflict.hasConflict).toBe(true);
    expect(result.evidence.conflict.diagnostic).toContain(IN_FORCE);
    expect(result.evidence.conflict.diagnostic).toContain(PENDING);
  });

  it("blocks when the on-chain scaled multiplier is unknown", () => {
    const result = expectBlocked(evaluateMultiplier(gateInput({ onchainScaled: null })));

    expect(result.diagnostic.onchainValue).toBeNull();
    expect(result.diagnostic.apiValue).toBe(IN_FORCE);
    expect(result.evidence.onchain.multiplier).toBe("unknown");
    expect(MultiplierEvidenceSchema.parse(result.evidence).onchain.multiplier).toBe("unknown");
  });

  it("blocks when the xStocks record is absent (unknown is not agreement)", () => {
    const result = expectBlocked(evaluateMultiplier(gateInput({ xstocks: null })));

    expect(result.diagnostic.apiValue).toBeNull();
    expect(result.evidence.api.currentMultiplier).toBe("unknown");
    expect(MultiplierEvidenceSchema.parse(result.evidence).sources).toHaveLength(2);
  });

  it("blocks a pending non-routine change whose activation cannot be verified", () => {
    const result = expectBlocked(
      evaluateMultiplier(gateInput({ xstocks: api({ newMultiplier: "2", reason: "Split" }) })),
    );

    expect(result.diagnostic.reason).toBe("Split");
  });

  it("passes a pending unknown-category-free no-event state (null reason, nothing pending)", () => {
    const result = evaluateMultiplier(gateInput({ xstocks: api({ reason: null }) }));

    expect(result.status).toBe("pass");
  });

  it("blocks cross-source pending disagreement even when in-force values agree", () => {
    const result = expectBlocked(
      evaluateMultiplier(
        gateInput({
          xstocks: api({
            newMultiplier: PENDING,
            activationDateTime: new Date(NOW + 30 * 60_000).toISOString(),
          }),
          onchainNewScaled: "1.0099",
        }),
      ),
    );

    expect(result.diagnostic.apiValue).toBe(IN_FORCE);
    expect(result.diagnostic.onchainValue).toBe(IN_FORCE);
    expect(result.evidence.conflict.diagnostic).toContain("1.0099");
  });

  it("accepts equal multipliers written in different decimal notations", () => {
    const trailingZeros = evaluateMultiplier(gateInput({ onchainScaled: `${IN_FORCE}00` }));
    expect(trailingZeros.status).toBe("pass");

    const bareInteger = evaluateMultiplier(
      gateInput({
        xstocks: api({ currentMultiplier: "1", reason: "Split" }),
        onchainScaled: "1.0",
        history: historyRows([{ multiplier: "1", previousMultiplier: "1" }]),
      }),
    );
    expect(bareInteger.status).toBe("pass");
  });

  it("derives the pause window from the on-chain activation when the API reports none", () => {
    const activationSec = Math.floor((NOW + 5 * 60_000) / 1000);
    const result = expectBlocked(
      evaluateMultiplier(
        gateInput({
          xstocks: api({ newMultiplier: PENDING, activationDateTime: null }),
          onchainEffectiveTimestampSec: activationSec,
        }),
      ),
    );

    expect(result.evidence.pauseWindow.startsAt).not.toBeNull();
    expect(result.evidence.onchain.newMultiplierEffectiveAt).not.toBeNull();
  });

  it("records the API activation as the window when both activations exist and differ", () => {
    // Observed fixture: RPC effective timestamp (2026-12-01) differs from the
    // API activation (2026-12-05); the API activation governs the window and
    // the difference is evidence, never a conflict.
    const result = evaluateMultiplier(
      gateInput({
        xstocks: api({
          newMultiplier: PENDING,
          activationDateTime: new Date(ACTIVATION).toISOString(),
        }),
        onchainNewScaled: PENDING,
        onchainEffectiveTimestampSec: 1796175000,
      }),
    );

    expect(result.status).toBe("pass");
    expect(Date.parse(result.evidence.pauseWindow.startsAt ?? "")).toBe(ACTIVATION - 15 * 60_000);
    expect(result.evidence.onchain.newMultiplierEffectiveAt).not.toBeNull();
    expect(result.evidence.onchain.newMultiplier).toBe(PENDING);
  });

  it("records a null observedSlot when the caller supplies no slot, and hashes deterministically", () => {
    const first = evaluateMultiplier(gateInput());
    const second = evaluateMultiplier(gateInput());

    expect(first.evidence.onchain.observedSlot).toBeNull();
    expect(MultiplierEvidenceSchema.parse(first.evidence).onchain.observedSlot).toBeNull();
    expect(first.evidence.hashes).toEqual(second.evidence.hashes);

    const changed = evaluateMultiplier(gateInput({ onchainScaled: "1.0028200945446666" }));
    expect(changed.evidence.hashes.onchain).not.toBe(first.evidence.hashes.onchain);
    expect(changed.evidence.hashes.api).toBe(first.evidence.hashes.api);
  });

  it("marks blocked evidence with a populated conflict diagnostic and schema-valid output", () => {
    const blocked = expectBlocked(evaluateMultiplier(gateInput({ onchainScaled: null })));
    const parsed = MultiplierEvidenceSchema.parse(blocked.evidence);

    expect(parsed.conflict.hasConflict).toBe(true);
    expect(parsed.conflict.diagnostic).not.toBe("");
    expect(parsed.sources.every((s) => s.state === "unknown" || s.state === "verified")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Known answer: the recorded live NVDAx pair (fixtures captured 2026-12-05),
// fed through the real client so the gate is pinned to the normalized shapes
// the judge path will actually hand it (never synthetic rows alone).
// ---------------------------------------------------------------------------

describe("evaluateMultiplier against the recorded live NVDAx pair", () => {
  it("passes the captured fixture pair with continuous history and no pending event", async () => {
    // Fixture-serving fetch stub (same pattern as providers/xstocks.test.ts;
    // the history needle must precede the plain multiplier needle).
    const fetchStub = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url).pathname;
      const file = path.includes("/multiplier/history")
        ? "multiplier-history.json"
        : path.includes("/multiplier")
          ? "multiplier.json"
          : null;
      if (file === null) {
        return new Response(JSON.stringify({ error: `no fixture route for ${path}` }), {
          status: 404,
        });
      }
      return new Response(await readFile(join("fixtures", "providers", "xstocks", file), "utf8"), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createXstocksClient({
      base: "https://xstocks.fixture.test/api/v2",
      fetchImpl: fetchStub as unknown as typeof fetch,
      backoff: { attempts: 1 },
    });

    const [record, history] = await Promise.all([
      client.getMultiplier("NVDAx"),
      client.getMultiplierHistory("NVDAx"),
    ]);

    // The recorded API state is a no-event state: the 0 sentinels map to nulls.
    expect(record).toEqual({
      currentMultiplier: "1.0028200945446666",
      newMultiplier: null,
      activationDateTime: null,
      reason: null,
    });

    const result = evaluateMultiplier(
      gateInput({ xstocks: record, history, onchainScaled: "1.0028200945446666" }),
    );

    expect(result.status).toBe("pass");
    expect(result.evidence.history.continuous).toBe(true);
    expect(result.evidence.history.previousMultiplier).toBe("1.001701196801074");
    expect(result.evidence.api.currentMultiplier).toBe("1.0028200945446666");
    expect(MultiplierEvidenceSchema.parse(result.evidence).history.continuous).toBe(true);
  });
});
