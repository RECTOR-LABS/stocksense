import type { Stage } from "@/lib/state/shell-store";

export type Viewport = "mobile" | "desktop";

export interface GridTemplate {
  areas: string;
  columns: string;
  rows: string;
}

/**
 * The pinned composition table (SPEC-FE §1.4, Task 32): one literal
 * grid-template entry per stage × viewport. The shell morphs between
 * entries — sections are never re-mounted.
 */
export const GRID_CONFIG: Record<Stage, Record<Viewport, GridTemplate>> = {
  loading: {
    desktop: { areas: '"header" "skeleton"', columns: "1fr", rows: "auto 1fr" },
    mobile: { areas: '"header" "skeleton"', columns: "1fr", rows: "auto 1fr" },
  },
  selecting_asset: {
    desktop: {
      areas: '"header header" "switcher explain"',
      columns: "1fr 1fr",
      rows: "auto 1fr",
    },
    mobile: {
      areas: '"header" "switcher" "explain"',
      columns: "1fr",
      rows: "auto auto 1fr",
    },
  },
  analyzing: {
    desktop: { areas: '"header header" "ref form"', columns: "3fr 2fr", rows: "auto 1fr" },
    mobile: { areas: '"header" "ref" "form"', columns: "1fr", rows: "auto auto 1fr" },
  },
  receipt: {
    desktop: {
      areas: '"header header" "hero evidence"',
      columns: "5fr 4fr",
      rows: "auto 1fr",
    },
    mobile: {
      areas: '"header" "hero" "evidence"',
      columns: "1fr",
      rows: "auto auto 1fr",
    },
  },
  preview: {
    desktop: { areas: '"header header" "tx integrity"', columns: "3fr 2fr", rows: "auto 1fr" },
    mobile: { areas: '"header" "tx" "integrity"', columns: "1fr", rows: "auto auto 1fr" },
  },
};
