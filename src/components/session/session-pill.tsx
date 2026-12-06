import { Moon, Sun, Sunrise, Sunset, type LucideIcon } from "lucide-react";

import type { Session, SessionState } from "@/lib/contracts/session";
import { UI_STRINGS } from "@/lib/copy/deck";

/**
 * Session state pill (SPEC-FE §6.3): state label plus the session window in
 * America/New_York, an icon beside the text — state is never carried by
 * color alone. The session object itself stays in UTC inside the receipt.
 */

const SESSION_ICONS: Record<SessionState, LucideIcon> = {
  PRE_MARKET: Sunrise,
  REGULAR: Sun,
  AFTER_HOURS: Sunset,
  CLOSED: Moon,
};

const ET_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h12",
});

export interface SessionPillProps {
  session: Session;
}

export function SessionPill({ session }: SessionPillProps) {
  const Icon = SESSION_ICONS[session.state];
  const opens = ET_TIME_FORMAT.format(new Date(session.session_open));
  const closes = ET_TIME_FORMAT.format(new Date(session.session_close));

  return (
    <span
      data-slot="session-pill"
      data-state={session.state}
      className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs text-content-subtle"
    >
      <Icon aria-hidden className="size-3" />
      <span>{UI_STRINGS.sessionPill[session.state]}</span>
      <span className="tabular-nums">
        {opens} {UI_STRINGS.sessionPill.rangeSeparator} {closes}{" "}
        {UI_STRINGS.sessionPill.timeZoneSuffix}
      </span>
    </span>
  );
}
