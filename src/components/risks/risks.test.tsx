import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";

import { RisksScreen } from "@/components/risks/risk-groups";
import type { BlockedReceipt } from "@/lib/contracts/blocked";
import { FIXTURE_OK_NVDA } from "@/lib/contracts/fixtures";
import type { Receipt } from "@/lib/contracts/receipt";
import { COPY_DECK } from "@/lib/copy/blocked-copy";
import { formatCopy, UI_STRINGS } from "@/lib/copy/deck";
import { markReceiptFlowForTest, resetReceiptFlowForTest } from "@/lib/state/use-receipt";
import { useShellStore } from "@/lib/state/shell-store";

const navState = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push }),
}));

/**
 * Onchain-verified fixture (§8 "Enforced-hook/delegate findings … only when
 * verified onchain"): enforced hook with its program id and retained mint/
 * freeze authorities, plus the warning the composer emits for that state.
 */
const VERIFIED_ONCHAIN: Receipt = {
  ...FIXTURE_OK_NVDA,
  onchain: {
    ...FIXTURE_OK_NVDA.onchain,
    transferHookProgramId: "HookProgramSynthetic11111111111111111111111",
    transferHookState: "enforced",
    mintAuthority: "MintAuthSynthetic111111111111111111111111111111",
    freezeAuthority: "FreezeAuthSynthetic1111111111111111111111111111",
  },
  warnings: [
    ...FIXTURE_OK_NVDA.warnings,
    {
      kind: "enforced_hook_or_delegate",
      message:
        "This token enforces a transfer hook program; every transfer must satisfy the issuer's hook rules.",
    },
  ],
};

/** Issuer-halt fixture: the composer emitted the halt notice (§8, risks + receipt). */
const ISSUER_HALTED: Receipt = {
  ...FIXTURE_OK_NVDA,
  warnings: [
    ...FIXTURE_OK_NVDA.warnings,
    {
      kind: "issuer_halt",
      message:
        "Issuer market trading is halted (isMarketTradingHalted=true); outside regular hours this is a notice only.",
    },
  ],
};

/** Verified findings and the halt notice together: the full-disclosure render. */
const VERIFIED_AND_HALTED: Receipt = {
  ...VERIFIED_ONCHAIN,
  warnings: [
    ...VERIFIED_ONCHAIN.warnings,
    ISSUER_HALTED.warnings[ISSUER_HALTED.warnings.length - 1],
  ],
};

const PROVIDER_DOWN: BlockedReceipt = {
  status: "blocked",
  reason: "CG_PROVIDER_UNAVAILABLE",
  explanation: "A market-data provider is not responding.",
  safeNextAction: "Try again in a few minutes.",
  detail: {},
  asOf: "2026-12-06T00:00:00.000Z",
};

function stubFetch(status: number, body: unknown) {
  const spy = vi.fn<
    (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  >(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

/** The DetailSurface viewport seam (app-shell's stub shape). */
function stubMatchMedia(matches: Record<string, boolean> = {}) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: matches[query] ?? false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

const DESKTOP_QUERY = "(min-width: 48rem)";

beforeEach(() => {
  navState.push.mockClear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  stubMatchMedia({ [DESKTOP_QUERY]: true });
  resetReceiptFlowForTest();
  useShellStore.setState({
    stage: "analyzing",
    selectedAsset: "NVDA",
    amountUsd: 100,
    receiptId: undefined,
    expiresAt: undefined,
    receipt: undefined,
  });
});

/** Arrival-path render: `/compare` already ran the flow, so the hook stays idle. */
function renderOk(receipt: Receipt = FIXTURE_OK_NVDA) {
  stubFetch(200, receipt);
  markReceiptFlowForTest("NVDA", 100);
  useShellStore.getState().setReceipt(receipt);
  return render(<RisksScreen />);
}

function custodyTrigger() {
  return screen.getByRole("button", {
    name: new RegExp(UI_STRINGS.risks.groups.issuer_custody),
  });
}

it("renders exactly the five risk groups with the receipt's substituted deck texts", () => {
  const { container } = renderOk();

  expect(container.querySelectorAll('[data-slot="accordion-item"]')).toHaveLength(5);
  expect(screen.getAllByText(UI_STRINGS.learnMore)).toHaveLength(5);
  for (const risk of FIXTURE_OK_NVDA.risks) {
    expect(screen.getByText(risk.text)).toBeTruthy();
  }
  for (const title of Object.values(UI_STRINGS.risks.groups)) {
    expect(screen.getByText(title)).toBeTruthy();
  }
});

it("renders the delegate/hook findings only when the onchain evidence verifies them", async () => {
  const user = userEvent.setup();
  const { unmount } = renderOk(VERIFIED_ONCHAIN);

  await user.click(custodyTrigger());
  expect(screen.getAllByText(UI_STRINGS.risks.verifiedOnchain).length).toBeGreaterThan(0);
  expect(
    screen.getByText(VERIFIED_ONCHAIN.onchain.transferHookProgramId ?? ""),
  ).toBeTruthy();
  expect(screen.getByText(VERIFIED_ONCHAIN.onchain.mintAuthority ?? "")).toBeTruthy();
  expect(screen.getByText(VERIFIED_ONCHAIN.onchain.freezeAuthority ?? "")).toBeTruthy();
  const hookMessage = VERIFIED_ONCHAIN.warnings.find(
    (warning) => warning.kind === "enforced_hook_or_delegate",
  )?.message;
  expect(screen.getByText(hookMessage ?? "")).toBeTruthy();
  unmount();

  // The clear-issuer fixture verifies neither hook nor delegate findings.
  renderOk(FIXTURE_OK_NVDA);
  await user.click(custodyTrigger());
  expect(screen.queryByText(UI_STRINGS.risks.verifiedOnchain)).toBeNull();
  expect(screen.queryByText(/HookProgramSynthetic/)).toBeNull();
  expect(screen.queryByText(/MintAuthSynthetic/)).toBeNull();
  expect(screen.queryByText(/transfer hook program/)).toBeNull();
});

it("renders the halt-vs-pause warning inline for the issuer-halt fixture", () => {
  renderOk(ISSUER_HALTED);

  const expected = formatCopy(UI_STRINGS.haltVsPauseWarning, { variant: "NVDAx" });
  expect(screen.getByRole("status")).toHaveTextContent(expected);
});

it("keeps the halt warning off a receipt without the issuer-halt notice", () => {
  renderOk();

  expect(screen.queryByRole("status")).toBeNull();
});

it("advances to the receipt route from the Continue to receipt action", async () => {
  const user = userEvent.setup();
  renderOk();

  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.continueToReceipt }),
  );
  expect(navState.push).toHaveBeenCalledWith("/receipt");
});

it("toggles a group disclosure with keyboard focus plus Enter", async () => {
  const user = userEvent.setup();
  renderOk();

  const trigger = custodyTrigger();
  trigger.focus();
  expect(trigger).toHaveFocus();
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText(UI_STRINGS.risks.findings.issuer)).toBeNull();

  await user.keyboard("{Enter}");
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText(UI_STRINGS.risks.findings.issuer)).toBeTruthy();
});

it("is axe-clean on the loaded risks screen", async () => {
  const { container } = renderOk();

  const results = await axe(container);
  expect(results).toHaveNoViolations();
});

it("is axe-clean with verified findings and the halt warning open", async () => {
  const user = userEvent.setup();
  const { container } = renderOk(VERIFIED_AND_HALTED);

  await user.click(custodyTrigger());
  const results = await axe(container);
  expect(results).toHaveNoViolations();
});

it("opens the issuer terms surface from the risks screen with the evidence-manifest link-outs", async () => {
  const user = userEvent.setup();
  renderOk();

  // Reachability (SPEC-FE §2 route 7): the risks surface carries
  // issuer-derived findings, so the terms trigger mounts here too.
  await user.click(
    screen.getByRole("button", { name: UI_STRINGS.reviewIssuerTerms }),
  );
  expect(
    screen.getByRole("dialog", { name: UI_STRINGS.terms.heading }),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.xstocksRestrictions }),
  ).toHaveAttribute("href", "https://xstocks.fi/documents/xstocks-terms-of-service.pdf");
  expect(
    screen.getByRole("link", { name: UI_STRINGS.terms.ondoEligibility }),
  ).toHaveAttribute("href", "https://docs.ondo.finance/ondo-stocks/overview");

  await user.click(screen.getByRole("button", { name: UI_STRINGS.backToFlow }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("renders BlockedReceiptView without risk groups for a blocked receipt", () => {
  stubFetch(200, PROVIDER_DOWN);
  markReceiptFlowForTest("NVDA", 100);
  useShellStore.getState().setReceipt(PROVIDER_DOWN);
  const { container } = render(<RisksScreen />);

  expect(container.querySelectorAll('[data-slot="accordion-item"]')).toHaveLength(0);
  expect(screen.getByText(COPY_DECK.CG_PROVIDER_UNAVAILABLE.whatFailed)).toBeTruthy();
});

it("renders the transport-error state with the one-call Refresh retry and recovers in place", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("network down"))),
  );
  const { container, rerender } = render(<RisksScreen />);

  await waitFor(() =>
    expect(screen.getByRole("button", { name: UI_STRINGS.refresh })).toBeTruthy(),
  );
  // The named transport-error state: generic honest copy, never a domain block.
  const transport = container.querySelector('[data-slot="transport-error"]');
  expect(transport).not.toBeNull();
  expect(transport).toHaveAttribute("data-state", "transport-error");
  expect(screen.getByText(UI_STRINGS.transportError.heading)).toBeTruthy();
  // No queue copy: nothing is being checked right now.
  expect(screen.queryByText(UI_STRINGS.queueSkeleton)).toBeNull();

  // Refresh performs the one sanctioned retry; the screen recovers in place.
  const fetchSpy = stubFetch(200, FIXTURE_OK_NVDA);
  const user = userEvent.setup();
  rerender(<RisksScreen />);
  await user.click(screen.getByRole("button", { name: UI_STRINGS.refresh }));
  await waitFor(() =>
    expect(
      document.querySelectorAll('[data-slot="risk-groups"]').length > 0,
    ).toBeTruthy(),
  );
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});
