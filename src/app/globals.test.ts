/**
 * Design-token contract (Task 29; SPEC-UIUX §12 register).
 *
 * `src/app/globals.css` is the single home of the visual language: the
 * neutral three-tier semantic axis (bg / content / border), status and
 * brand pairs, and the chart ramp, pinned as OKLCH literals in both
 * themes; the shadcn base tokens map onto that axis with inverted
 * black/white chrome (`--primary` is ink on paper, never the brand
 * hue) and `--accent` stays a neutral hover surface. Contrast is
 * computed from the parsed OKLCH values with the WCAG 2.x relative
 * luminance (linear sRGB, out-of-gamut channels clamped to [0, 1],
 * the sRGB display model), so a palette edit that breaks AA fails CI.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** name → [light, dark] pinned literals from the Task 29 token table. */
const SEMANTIC_TOKENS = {
  "--bg-default": ["oklch(1 0 0)", "oklch(0.145 0 0)"],
  "--bg-subtle": ["oklch(0.985 0 0)", "oklch(0.175 0 0)"],
  "--bg-muted": ["oklch(0.97 0 0)", "oklch(0.205 0 0)"],
  "--bg-emphasis": ["oklch(0.145 0 0)", "oklch(0.985 0 0)"],
  "--bg-inverted": ["oklch(0.145 0 0)", "oklch(0.985 0 0)"],
  "--border-muted": ["oklch(0.955 0 0)", "oklch(0.22 0 0)"],
  "--border-subtle": ["oklch(0.93 0 0)", "oklch(0.25 0 0)"],
  "--border-default": ["oklch(0.65 0 0)", "oklch(0.49 0 0)"],
  "--border-emphasis": ["oklch(0.62 0 0)", "oklch(0.55 0 0)"],
  "--border-inverted": ["oklch(0.80 0 0)", "oklch(0.30 0 0)"],
  "--content-muted": ["oklch(0.70 0 0)", "oklch(0.45 0 0)"],
  "--content-subtle": ["oklch(0.55 0 0)", "oklch(0.60 0 0)"],
  "--content-default": ["oklch(0.26 0 0)", "oklch(0.85 0 0)"],
  "--content-emphasis": ["oklch(0.145 0 0)", "oklch(0.97 0 0)"],
  "--content-inverted": ["oklch(0.985 0 0)", "oklch(0.145 0 0)"],
  "--success-emphasis": ["oklch(0.508 0.118 165.612)", "oklch(0.72 0.12 165)"],
  "--success-subtle": ["oklch(0.96 0.03 170)", "oklch(0.25 0.03 170)"],
  "--warning-emphasis": ["oklch(0.53 0.13 75)", "oklch(0.75 0.12 80)"],
  "--warning-subtle": ["oklch(0.96 0.05 85)", "oklch(0.25 0.05 85)"],
  "--attention-emphasis": ["oklch(0.52 0.14 250)", "oklch(0.70 0.12 250)"],
  "--attention-subtle": ["oklch(0.95 0.04 250)", "oklch(0.24 0.04 250)"],
  "--destructive-emphasis": ["oklch(0.52 0.20 25)", "oklch(0.70 0.17 25)"],
  "--destructive-subtle": ["oklch(0.96 0.04 25)", "oklch(0.25 0.04 25)"],
  "--brand-text": ["oklch(0.508 0.118 165.612)", "oklch(0.72 0.12 165)"],
  "--brand-strong": ["oklch(0.596 0.145 163.225)", "oklch(0.66 0.13 164)"],
  "--brand-subtle": ["oklch(0.95 0.04 170)", "oklch(0.28 0.05 170)"],
  "--chart-1": ["oklch(0.55 0.14 165)", "oklch(0.67 0.14 165)"],
  "--chart-2": ["oklch(0.62 0.11 195)", "oklch(0.74 0.11 195)"],
  "--chart-3": ["oklch(0.55 0.13 250)", "oklch(0.67 0.13 250)"],
  "--chart-4": ["oklch(0.68 0.13 80)", "oklch(0.80 0.13 80)"],
  "--chart-5": ["oklch(0.55 0 0)", "oklch(0.67 0 0)"],
} as const satisfies Record<string, readonly [string, string]>;

/** The exact shadcn base-token mappings (inverted chrome; neutral accent). */
const SHADCN_MAPPINGS: Readonly<Record<string, string>> = {
  "--background": "var(--bg-default)",
  "--foreground": "var(--content-emphasis)",
  "--card": "var(--bg-muted)",
  "--card-foreground": "var(--content-emphasis)",
  "--popover": "var(--bg-default)",
  "--popover-foreground": "var(--content-emphasis)",
  "--primary": "var(--content-emphasis)",
  "--primary-foreground": "var(--bg-default)",
  "--secondary": "var(--bg-muted)",
  "--secondary-foreground": "var(--content-emphasis)",
  "--muted": "var(--bg-muted)",
  "--muted-foreground": "var(--content-subtle)",
  "--accent": "var(--bg-muted)",
  "--accent-foreground": "var(--content-emphasis)",
  "--destructive": "var(--destructive-emphasis)",
  "--border": "var(--border-default)",
  "--input": "var(--border-default)",
  "--ring": "var(--border-emphasis)",
};

/** Pinned motion tokens: one ease and the named entrance/skeleton loops. */
const MOTION_TOKENS: Readonly<Record<string, string>> = {
  "--ease-out-expo": "cubic-bezier(0.16, 1, 0.3, 1)",
  "--animate-fade-in-blur": "fade-in-blur 0.5s var(--ease-out-expo) both",
  "--animate-scale-in": "scale-in 0.2s var(--ease-out-expo) both",
  "--animate-slide-up-fade": "slide-up-fade 0.4s var(--ease-out-expo) both",
  "--animate-slide-down-fade": "slide-down-fade 0.4s var(--ease-out-expo) both",
  "--animate-slide-left-fade": "slide-left-fade 0.4s var(--ease-out-expo) both",
  "--animate-slide-right-fade": "slide-right-fade 0.4s var(--ease-out-expo) both",
  "--animate-shimmer": "shimmer 1.5s linear infinite",
};

const KEYFRAMES = [
  "fade-in-blur",
  "scale-in",
  "slide-up-fade",
  "slide-down-fade",
  "slide-left-fade",
  "slide-right-fade",
  "shimmer",
] as const;

const SRC_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CSS = readFileSync(
  fileURLToPath(new URL("./globals.css", import.meta.url)),
  "utf8",
);
/** Literal theme blocks live in tokens.css, imported by globals.css. */
const TOKENS_FILE = "./tokens.css";
const TOKENS = readFileSync(
  fileURLToPath(new URL(TOKENS_FILE, import.meta.url)),
  "utf8",
);

/** The body of the first `selector { … }` occurrence, brace-matched. */
function blockOf(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  if (start < 0) return "";
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let end = open; end < source.length; end += 1) {
    if (source[end] === "{") depth += 1;
    else if (source[end] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, end);
    }
  }
  return "";
}

/** Custom-property declarations of a rule body, trimmed, keyed by name. */
function declarations(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of body.matchAll(/(--[A-Za-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1], match[2].trim());
  }
  return map;
}

/** Every file under `root`, recursively, as absolute paths. */
function walk(base: string): string[] {
  if (!existsSync(base)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(base)) {
    const full = join(base, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function readAll(paths: string[]): Array<{ path: string; content: string }> {
  return paths.map((path) => ({ path, content: readFileSync(path, "utf8") }));
}

const SOURCE_FILES = readAll(
  walk(SRC_ROOT).filter((path) => /\.(css|ts|tsx)$/.test(path)),
);

/**
 * `dark:` variants that re-map the semantic axis or arbitrary vars —
 * the `.dark` token block owns theme switching, components never
 * re-theme per color-scheme. Shadcn copy-in internals on the base
 * tokens (`dark:bg-muted/50`) are not semantic overrides.
 */
function semanticDarkOverrides(content: string): string[] {
  const semanticColors = new Set(
    Object.keys(SEMANTIC_TOKENS).map((name) => name.slice(2)),
  );
  const found: string[] = [];
  for (const token of content.split(/\s+/)) {
    if (!token.startsWith("dark:")) continue;
    const utility = token.slice(5).replace(/[[\]'"`]/g, "").split("/")[0];
    if (/var\(--/.test(utility)) {
      found.push(token);
      continue;
    }
    const cut = utility.indexOf("-");
    if (cut <= 0) continue;
    if (semanticColors.has(utility.slice(cut + 1))) found.push(token);
  }
  return found;
}

/**
 * Any `--accent:` declaration whose value is not the neutral hover
 * surface — the brand hue is `--brand-*` and never lands on `--accent`.
 */
function accentWiringOffenders(): string[] {
  const offenders: string[] = [];
  for (const file of SOURCE_FILES) {
    for (const [index, line] of file.content.split("\n").entries()) {
      const match = line.match(/(^|[^\w-])--accent["']?\s*:\s*([^;]+);/);
      if (match && match[2].trim() !== "var(--bg-muted)") {
        offenders.push(`${file.path}:${index + 1}`);
      }
    }
  }
  return offenders;
}

/** OKLCH → OKLab → linear sRGB (Ottosson's reference matrices). */
function linearSrgb(value: string): [number, number, number] {
  const parsed = value.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!parsed) throw new Error(`not an oklch literal: ${value}`);
  const [lightness, chroma, hue] = parsed.slice(1).map(Number);
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** WCAG 2.x relative luminance; out-of-gamut channels clamp to [0, 1]. */
function luminance(value: string): number {
  const [r, g, b] = linearSrgb(value).map((channel) =>
    Math.min(1, Math.max(0, channel)),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground: string, background: string): number {
  const [higher, lower] = [luminance(foreground), luminance(background)].sort(
    (x, y) => y - x,
  );
  return (higher + 0.05) / (lower + 0.05);
}

/** [foreground token, background token, minimum WCAG ratio]. */
const MIN_CONTRAST: ReadonlyArray<readonly [string, string, number]> = [
  ["--content-emphasis", "--bg-default", 4.5],
  ["--content-subtle", "--bg-default", 4.5],
  ["--success-emphasis", "--success-subtle", 4.5],
  ["--destructive-emphasis", "--destructive-subtle", 4.5],
  ["--brand-text", "--brand-subtle", 4.5],
  ["--border-default", "--bg-default", 3],
];

const themeVars = declarations(blockOf(CSS, "@theme inline"));

describe("globals design tokens", () => {
  it("imports the token file", () => {
    expect(CSS).toContain(`@import "${TOKENS_FILE}";`);
  });

  it("carries the Hallmark stamp on its first non-empty line", () => {
    const firstLine = CSS.split("\n").find((line) => line.trim()) ?? "";
    expect(firstLine).toMatch(/^\/\*\s*Hallmark/);
  });

  it("pins every semantic axis token in :root (light)", () => {
    const rootVars = declarations(blockOf(TOKENS, ":root"));
    for (const [name, [light]] of Object.entries(SEMANTIC_TOKENS)) {
      expect(rootVars.get(name), name).toBe(light);
    }
    expect(rootVars.get("--radius"), "--radius").toBe("6px");
  });

  it("pins every semantic axis token in .dark", () => {
    const darkVars = declarations(blockOf(TOKENS, ".dark"));
    for (const [name, [, dark]] of Object.entries(SEMANTIC_TOKENS)) {
      expect(darkVars.get(name), name).toBe(dark);
    }
  });

  it("maps the shadcn base tokens onto the semantic axis", () => {
    const rootVars = declarations(blockOf(TOKENS, ":root"));
    for (const [name, value] of Object.entries(SHADCN_MAPPINGS)) {
      expect(rootVars.get(name), name).toBe(value);
    }
  });

  it("never wires --accent to the brand hue anywhere in src/", () => {
    expect(accentWiringOffenders()).toEqual([]);
  });

  it("has no dark: semantic overrides under src/components/", () => {
    const components = walk(join(SRC_ROOT, "components")).filter((path) =>
      /\.(css|ts|tsx)$/.test(path),
    );
    const offenders = readAll(components).flatMap((file) =>
      semanticDarkOverrides(file.content).map(
        (token) => `${file.path}: ${token}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("exposes the semantic axis and shadcn tokens as Tailwind theme colors", () => {
    for (const name of [
      ...Object.keys(SEMANTIC_TOKENS),
      ...Object.keys(SHADCN_MAPPINGS),
    ]) {
      expect(themeVars.get(`--color-${name.slice(2)}`), `--color-${name.slice(2)}`).toBe(
        `var(${name})`,
      );
    }
  });

  it("wires the Inter UI face and the display accent", () => {
    expect(themeVars.get("--font-sans")).toBe("var(--font-inter)");
    expect(themeVars.get("--font-display")).toBe("var(--font-display)");
    expect(CSS).toMatch(/font-family:\s*var\(--font-inter\)/);
    const layout = readFileSync(
      fileURLToPath(new URL("./layout.tsx", import.meta.url)),
      "utf8",
    );
    expect(layout).toContain("Bricolage_Grotesque");
    expect(layout).toContain('"--font-display"');
    expect(layout).toContain('"--font-inter"');
  });

  it("carries the pinned ease and entrance/skeleton motion tokens", () => {
    for (const [name, value] of Object.entries(MOTION_TOKENS)) {
      expect(themeVars.get(name), name).toBe(value);
    }
    for (const name of KEYFRAMES) {
      expect(CSS).toContain(`@keyframes ${name}`);
    }
  });

  it("meets WCAG contrast for the pinned reading pairs in both themes", () => {
    for (const theme of ["light", "dark"] as const) {
      const vars = declarations(
        blockOf(TOKENS, theme === "light" ? ":root" : ".dark"),
      );
      for (const [foreground, background, minimum] of MIN_CONTRAST) {
        const ratio = contrastRatio(
          vars.get(foreground) as string,
          vars.get(background) as string,
        );
        expect(ratio, `${theme} ${foreground} on ${background}`).toBeGreaterThanOrEqual(
          minimum,
        );
      }
    }
  });
});
