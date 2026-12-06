import { fireEvent, render, screen, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { describe, expect, it } from "vitest";

import { PreviewView } from "@/components/preview/preview-view";
import { FIXTURE_OK_NVDA, NVDAX_MINT, USDC_MINT } from "@/lib/contracts/fixtures";
import { COPY_DECK, UI_STRINGS } from "@/lib/copy/deck";

import type { DecodedInstruction } from "@/lib/contracts/entities";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import type { PreviewResponse, PreviewSuccess } from "@/lib/contracts/preview";

const INSTRUCTIONS: DecodedInstruction[] = [
  {
    program: "11111111111111111111111111111111",
    name: "System Transfer",
    mints: [USDC_MINT],
    rawAmounts: ["101200000"],
  },
  {
    program: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    name: "TransferChecked",
    mints: [NVDAX_MINT],
    rawAmounts: ["547198"],
  },
];

const PREVIEW_OK: PreviewSuccess = {
  unsignedTx: "AWDqtes7QEJDAAAA",
  decodedInstructions: INSTRUCTIONS,
  simulation: {
    ok: true,
    logs: ["Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: success"],
    diagnosticId: "sim_01JDY0000000000000000000000",
  },
  lastValidBlockHeight: 312456789,
  expiresAt: "2026-12-02T15:31:12Z",
  routeHops: FIXTURE_OK_NVDA.routeHops,
  slippageBps: 50,
  feeBps: 10,
  platformFee: null,
};

function previewWith(overrides: Partial<PreviewSuccess>): PreviewResponse {
  return { ...PREVIEW_OK, ...overrides };
}

describe("PreviewView transaction summary", () => {
  it("renders the fixed statement exactly once, as the last element of the view", () => {
    const { container } = render(<PreviewView preview={PREVIEW_OK} />);

    const statements = screen.getAllByText(UI_STRINGS.nothingSignedOrSent);
    expect(statements).toHaveLength(1);
    expect(container.firstElementChild?.lastElementChild).toBe(statements[0]);
  });

  it("renders decoded instruction rows with program, name, mints, and raw amounts as strings", () => {
    render(<PreviewView preview={PREVIEW_OK} />);

    expect(screen.getByText("System Transfer")).toBeInTheDocument();
    expect(screen.getByText("TransferChecked")).toBeInTheDocument();
    expect(screen.getByText(USDC_MINT)).toBeInTheDocument();
    expect(screen.getByText(NVDAX_MINT)).toBeInTheDocument();

    const amount = screen.getByText("101200000");
    expect(amount).toBeInTheDocument();
    expect(amount.closest("td")).toHaveClass("font-mono", "tabular-nums");
    expect(screen.getByText("547198")).toBeInTheDocument();
  });

  it("renders slippage, fees, and blockhash expiry from the response", () => {
    render(<PreviewView preview={previewWith({ feeBps: null })} />);

    expect(screen.getByText("50")).toBeInTheDocument();
    expect(screen.getByText("312456789")).toBeInTheDocument();
    expect(screen.getByText("2026-12-02T15:31:12Z")).toBeInTheDocument();
    expect(screen.getByText(UI_STRINGS.preview.feeUnavailable)).toBeInTheDocument();
  });

  it("renders route hops with their resolved pool identities", () => {
    const { container } = render(<PreviewView preview={PREVIEW_OK} />);

    expect(screen.getByText("NVDAx → USDC · meteora-dlmm")).toBeInTheDocument();

    // Radix unmounts closed accordion content; open the hop to read its pool.
    fireEvent.click(screen.getByText("NVDAx → USDC · meteora-dlmm"));
    expect(
      within(container).getByText(FIXTURE_OK_NVDA.routeHops[0].ammKey),
    ).toBeInTheDocument();
  });

  it("renders the simulation result with logs, and the diagnostic id when the simulation did not pass", () => {
    const diagnosticId = "sim_01JDYFAILED0000000000000000";
    render(
      <PreviewView
        preview={
          previewWith({
            simulation: {
              ok: false,
              logs: ["Program log: Error: insufficient funds"],
              diagnosticId,
            },
          })
        }
      />,
    );

    expect(screen.getByText(UI_STRINGS.preview.simulationFailed)).toBeInTheDocument();
    expect(screen.getByText(diagnosticId)).toBeInTheDocument();
    expect(
      screen.getByText("Program log: Error: insufficient funds"),
    ).toBeInTheDocument();
  });
});

describe("PreviewView blocked branch", () => {
  const blocked: BlockedReceipt = {
    status: "blocked",
    reason: "FUNDED_TAKER_INSUFFICIENT",
    explanation: COPY_DECK.FUNDED_TAKER_INSUFFICIENT.whatFailed,
    safeNextAction: COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction,
    detail: {},
    asOf: "2026-12-02T15:30:12Z",
  };

  it("renders the blocked receipt view and never the fixed statement", () => {
    render(<PreviewView preview={blocked} ctx={{ variant: "NVDAx", ticker: "NVDA" }} />);

    expect(
      screen.getByRole("button", { name: COPY_DECK.FUNDED_TAKER_INSUFFICIENT.safeNextAction }),
    ).toBeInTheDocument();
    expect(screen.queryByText(UI_STRINGS.nothingSignedOrSent)).not.toBeInTheDocument();
  });
});

describe("PreviewView accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(<PreviewView preview={PREVIEW_OK} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has no axe violations when the simulation did not pass", async () => {
    const { container } = render(
      <PreviewView
        preview={
          previewWith({
            simulation: { ok: false, logs: [], diagnosticId: "sim_01JDYFAILED0000000000000000" },
          })
        }
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
