import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { describe, expect, it } from "vitest";

import { SessionPill } from "@/components/session/session-pill";
import type { Session, SessionState } from "@/lib/contracts/session";

function sessionFor(state: SessionState): Session {
  return {
    state,
    session_open: "2026-12-02T14:30:00.000Z",
    session_close: "2026-12-02T21:00:00.000Z",
    regular_open: "2026-12-02T14:30:00.000Z",
    regular_close: "2026-12-02T21:00:00.000Z",
  };
}

const STATE_LABELS: Array<[SessionState, string]> = [
  ["PRE_MARKET", "Pre-market"],
  ["REGULAR", "Regular session"],
  ["AFTER_HOURS", "After hours"],
  ["CLOSED", "Market closed"],
];

describe("SessionPill states", () => {
  for (const [state, label] of STATE_LABELS) {
    it(`renders ${state} with text and an icon — never color alone`, () => {
      const { container } = render(<SessionPill session={sessionFor(state)} />);

      const pill = container.querySelector('[data-slot="session-pill"]');
      expect(pill).toHaveAttribute("data-state", state);
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(pill?.querySelector("svg")).not.toBeNull();
    });
  }

  it("prints the session window in America/New_York with tabular figures", () => {
    // 16:30Z / 21:00Z on a December day are 11:30 AM / 4:00 PM ET (UTC−5).
    const session: Session = {
      ...sessionFor("REGULAR"),
      session_open: "2026-12-02T16:30:00.000Z",
      session_close: "2026-12-02T21:00:00.000Z",
    };
    render(<SessionPill session={session} />);

    const times = screen.getByText("11:30 AM to 4:00 PM ET");
    expect(times).toHaveClass("tabular-nums");
  });
});

describe("SessionPill accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(<SessionPill session={sessionFor("AFTER_HOURS")} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
