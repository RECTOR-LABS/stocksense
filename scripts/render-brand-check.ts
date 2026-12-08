/**
 * Brand SVG verification (Task 51) — audits and rasterizes the SPEC-UIUX
 * §17 primary logo set under `public/brand/`:
 *
 * 1. `compileTokenHexes` parses every `oklch(…)` declaration out of
 *    `src/app/tokens.css` (light `:root` and `.dark` sheets) and compiles it
 *    to sRGB hex with the CSS Color 4 math. The audit then holds the SVGs to
 *    the live token sheet: every color in every asset must resolve to a
 *    token value (§17 "Tokens only"), annotated by a `color:` XML comment
 *    naming the token, whose compiled hex equals the used hex.
 * 2. `auditBrandAssets` checks each SVG is well-formed XML with a valid
 *    viewBox, its file size is sane, and its color→token mapping is complete.
 * 3. `renderBrandContactSheet` rasterizes every variant at 16 px / 24 px /
 *    128 px on light and dark backgrounds into a single contact sheet PNG
 *    (temp output path, printed — nothing is written into the repo), and
 *    pixel-probes the 16 px mark: the accent fill and the knocked-out check
 *    must both survive at the §17 legibility floor.
 *
 * Task 55 (favicon set) reuses the exported helpers for its rasterization
 * steps. Entirely offline — no provider, server, or signing surface is
 * touched. Run: `pnpm tsx scripts/render-brand-check.ts [contact-sheet.png]`
 */

import { readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "@playwright/test";

// ---------------------------------------------------------------------------
// Assets under audit
// ---------------------------------------------------------------------------

export const BRAND_DIR = join("public", "brand");

/** The three §17 variants × their light/dark treatments; the mark keeps the
 * accent across both sheets, so it ships as one file. */
export const BRAND_VARIANTS = [
  { file: "mark.svg", role: "mark alone (accent, both sheets)" },
  { file: "wordmark-light.svg", role: "wordmark, light treatment" },
  { file: "wordmark-dark.svg", role: "wordmark, dark treatment" },
  { file: "lockup-light.svg", role: "horizontal lockup, light treatment" },
  { file: "lockup-dark.svg", role: "horizontal lockup, dark treatment" },
] as const;

const MARK_MAX_BYTES = 8 * 1024;
const OTHER_MAX_BYTES = 16 * 1024;
const MIN_BYTES = 200;
const RASTER_SIZES = [16, 24, 128] as const;

// ---------------------------------------------------------------------------
// Token sheet compilation: tokens.css oklch() -> sRGB hex (CSS Color 4)
// ---------------------------------------------------------------------------

export type CompiledToken = { oklch: string; hex: string };
export type TokenSheet = Map<string, CompiledToken>;

function oklchToHex(l: number, c: number, hDeg: number): string {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const lr = l_ ** 3;
  const mg = m_ ** 3;
  const sb = s_ ** 3;
  const r = 4.0767416621 * lr - 3.3077115913 * mg + 0.2309699292 * sb;
  const g = -1.2684380046 * lr + 2.6097574011 * mg - 0.3413193965 * sb;
  const bl = -0.0041960863 * lr - 0.7034186147 * mg + 1.707614701 * sb;

  const encode = (x: number): number => {
    const v = Math.min(1, Math.max(0, x));
    const e = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(e * 255);
  };
  const rr = encode(r).toString(16).padStart(2, "0");
  const gg = encode(g).toString(16).padStart(2, "0");
  const bb = encode(bl).toString(16).padStart(2, "0");
  return `#${rr}${gg}${bb}`;
}

const OKLCH_VAR = /--([\w-]+):\s*oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/g;

/** Compiles the light (`:root`) and dark (`.dark`) oklch token declarations
 * from tokens.css to hex; keys are annotated as `--name (light)` / `--name
 * (dark)` — the exact form the SVG `color:` comments must name. */
export function compileTokenHexes(tokensCss: string): TokenSheet {
  // the header comment mentions the `.dark` class in prose — split on the
  // actual `.dark {` selector block, not the first occurrence of the string
  const splitMatch = /\.dark\s*\{/.exec(tokensCss);
  if (splitMatch === null) throw new Error("tokens.css: no `.dark` sheet found");
  const splitAt = splitMatch.index;
  const sheets: Array<[string, string]> = [
    ["light", tokensCss.slice(0, splitAt)],
    ["dark", tokensCss.slice(splitAt)],
  ];
  const sheet: TokenSheet = new Map();
  for (const [name, block] of sheets) {
    for (const m of block.matchAll(OKLCH_VAR)) {
      const key = `--${m[1]} (${name})`;
      const oklch = `oklch(${m[2]} ${m[3]} ${m[4]})`;
      sheet.set(key, { oklch, hex: oklchToHex(Number(m[2]), Number(m[3]), Number(m[4])) });
    }
  }
  if (sheet.size === 0) throw new Error("tokens.css: no oklch() declarations parsed");
  return sheet;
}

// ---------------------------------------------------------------------------
// SVG audit: well-formedness, viewBox, sizes, color->token mapping
// ---------------------------------------------------------------------------

export type AssetAudit = {
  file: string;
  bytes: number;
  viewBox: { x: number; y: number; w: number; h: number };
  colors: Array<{ hex: string; token: string }>;
  problems: string[];
};

const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<(\/)?([A-Za-z][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
const COLOR_USE = /(?:fill|stroke)="(#[0-9a-fA-F]{6})"/g;
// XML comments cannot contain `--` (XML spec forbids double hyphens in
// comments), so annotations name tokens without the CSS variable sigil —
// `color: brand-strong (light) | …` — and this pattern normalizes them back
// to the tokens.css key `--brand-strong (light)`.
const COLOR_COMMENT =
  /^color:\s*([\w-]+ \((?:light|dark)\))\s\|\s(oklch\([\d. ]+\))\s\|\s(#[0-9a-fA-F]{6})\s\|\ssrc\/app\/tokens\.css$/;

function parseViewBox(rootTag: string): { x: number; y: number; w: number; h: number } {
  const m = /\bviewBox="([^"]+)"/.exec(rootTag);
  if (m === null) throw new Error("no viewBox attribute on the root <svg>");
  const parts = m[1].trim().split(/\s+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`viewBox not four numbers: "${m[1]}"`);
  }
  const [x, y, w, h] = parts;
  if (w <= 0 || h <= 0) throw new Error(`viewBox has non-positive extent: "${m[1]}"`);
  return { x, y, w, h };
}

/** Minimal well-formedness check (single root, balanced tags) — the SVGs are
 * locally authored, so a structural parse without an XML dependency is
 * sufficient and keeps the script runnable in any offline CI. Returns the
 * root open tag for viewBox parsing. */
function parseXmlRoot(svg: string): string {
  const comments: Array<{ text: string; start: number; end: number }> = [];
  for (const m of svg.matchAll(COMMENT)) {
    comments.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  const stripped = svg.replace(COMMENT, (m0) => " ".repeat(m0.length));
  const stack: string[] = [];
  let rootTag: string | undefined;
  let lastEnd = 0;
  let roots = 0;
  for (const m of stripped.matchAll(TAG)) {
    const between = stripped.slice(lastEnd, m.index);
    if (between.includes("<")) throw new Error("stray `<` outside a tag");
    lastEnd = m.index + m[0].length;
    const [, close, name, attrs] = m;
    if (close !== undefined) {
      const top = stack.pop();
      if (top !== name) {
        throw new Error(`unbalanced tags: </${name}> closes <${top ?? "nothing"}>`);
      }
    } else if (attrs !== undefined && attrs.trimEnd().endsWith("/")) {
      // self-closing: no stack entry
    } else {
      if (stack.length === 0) {
        roots += 1;
        rootTag = `<${name}${attrs}>`;
      }
      stack.push(name);
    }
  }
  if (stripped.slice(lastEnd).includes("<")) throw new Error("stray `<` after the last tag");
  if (stack.length > 0) throw new Error(`unclosed tags: ${stack.join(", ")}`);
  if (roots !== 1) throw new Error(`expected exactly one root element, found ${roots}`);
  if (rootTag === undefined) throw new Error("no root element found");
  return rootTag;
}

export async function auditBrandAssets(sheet: TokenSheet): Promise<AssetAudit[]> {
  const audits: AssetAudit[] = [];
  for (const { file } of BRAND_VARIANTS) {
    const path = join(BRAND_DIR, file);
    const svg = await readFile(path, "utf8");
    const { size } = await stat(path);
    const problems: string[] = [];

    let rootTag: string;
    try {
      rootTag = parseXmlRoot(svg);
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
      rootTag = "";
    }
    let viewBox = { x: 0, y: 0, w: 0, h: 0 };
    if (rootTag !== "") {
      try {
        viewBox = parseViewBox(rootTag);
      } catch (err) {
        problems.push(err instanceof Error ? err.message : String(err));
      }
    }

    if (size < MIN_BYTES) problems.push(`file size ${size}B below the ${MIN_BYTES}B floor`);
    const max = file === "mark.svg" ? MARK_MAX_BYTES : OTHER_MAX_BYTES;
    if (size > max) problems.push(`file size ${size}B above the ${max}B ceiling`);

    // color -> token mapping: every painted hex must sit directly under a
    // `color:` comment naming a tokens.css token whose compiled hex matches.
    const comments = [...svg.matchAll(COMMENT)].map((m) => ({
      text: m[0].replace(/^<!--|-->$/g, "").trim(),
      end: (m.index ?? 0) + m[0].length,
    }));
    const attempted = new Set<string>();
    const colors: Array<{ hex: string; token: string }> = [];
    for (const m of svg.matchAll(COLOR_USE)) {
      const hex = m[1].toLowerCase();
      attempted.add(hex);
      const start = m.index ?? 0;
      const before = svg.slice(0, start);
      const last = comments.filter((c) => c.end <= start).at(-1);
      const between = last === undefined ? "" : before.slice(last.end);
      const cm = last === undefined ? null : COLOR_COMMENT.exec(last.text);
      // the comment annotates the element it precedes: only whitespace or that
      // element's own open tag may sit between comment end and the color use
      const annotatesOwnElement = /^\s*<[A-Za-z][^>]*$/.test(between);
      if (last === undefined || cm === null || !annotatesOwnElement) {
        problems.push(`color ${hex} has no adjacent "color:" token comment`);
        continue;
      }
      const [, tokenName, oklch, commentHex] = cm;
      const token = `--${tokenName}`;
      const compiled = sheet.get(token);
      if (compiled === undefined) {
        problems.push(`color ${hex} names unknown token ${token}`);
        continue;
      }
      if (compiled.hex !== hex || commentHex.toLowerCase() !== hex) {
        problems.push(
          `color ${hex} disagrees with compiled ${token} = ${compiled.hex} (${oklch})`,
        );
        continue;
      }
      if (compiled.oklch.replace(/\s+/g, " ") !== oklch.replace(/\s+/g, " ")) {
        problems.push(`color ${hex} comment prints ${oklch}, tokens.css says ${compiled.oklch}`);
        continue;
      }
      colors.push({ hex, token });
    }
    // stray hex colors anywhere outside a mapped use (e.g. in a gradient stop)
    for (const m of svg.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
      const hex = m[0].toLowerCase();
      if (!attempted.has(hex)) {
        problems.push(`hex ${hex} appears outside a token-mapped fill/stroke`);
      }
    }
    if (colors.length === 0) problems.push("no token-mapped colors found");
    // every color comment must annotate a painted element (no stale notes)
    for (const c of comments) {
      if (!COLOR_COMMENT.test(c.text)) continue;
      const after = svg.slice(c.end);
      const nextUse = COLOR_USE.exec(after);
      COLOR_USE.lastIndex = 0;
      const nextComment = after.slice(0, nextUse?.index ?? 0).search(COMMENT);
      if (nextUse === null || (nextComment >= 0 && nextComment < (nextUse.index ?? 0))) {
        problems.push(`stale color comment "${c.text.slice(0, 60)}…" annotates nothing`);
      }
    }

    audits.push({ file, bytes: size, viewBox, colors, problems });
  }
  return audits;
}

// ---------------------------------------------------------------------------
// Contact sheet: rasterize at 16/24/128 on light and dark, probe the 16px mark
// ---------------------------------------------------------------------------

export type SheetResult = {
  outPath: string;
  probe: { accentPixels: number; transparentPixels: number };
};

function sheetHtml(sources: Map<string, string>): string {
  const cell = (file: string, size: number, bg: string): string => {
    const aspect = file === "mark.svg" ? 1 : 6.66;
    const w = Math.round(size * aspect);
    return (
      `<td style="padding:12px"><div style="background:${bg};padding:8px;display:inline-block">` +
      `<img data-probe="${file}:${size}:${bg}" src="${sources.get(file)}" width="${w}" height="${size}">` +
      `</div></td>`
    );
  };
  const rows = BRAND_VARIANTS.map(({ file }) => {
    const cells = RASTER_SIZES.map((s) => cell(file, s, "#ffffff") + cell(file, s, "#0a0a0a")).join("");
    return `<tr><td style="font:13px monospace;padding:8px;white-space:nowrap">${file}</td>${cells}</tr>`;
  }).join("");
  const head = RASTER_SIZES.map(
    (s) => `<th colspan="2" style="font:13px monospace;padding:8px">${s}px light / dark</th>`,
  ).join("");
  return (
    "<!doctype html><html><body style='margin:0;background:#fff'><table cellpadding='0'>" +
    `<tr><th></th>${head}</tr>${rows}</table></body></html>`
  );
}

/** Rasterizes the contact sheet and pixel-probes the 16px mark cell. The
 * probe counts accent pixels and fully transparent pixels (the knocked-out
 * check) inside the mark's 16px raster — both must be present for the mark
 * to meet the §17 legibility floor. */
export async function renderBrandContactSheet(outPath?: string): Promise<SheetResult> {
  const sources = new Map<string, string>();
  for (const { file } of BRAND_VARIANTS) {
    const svg = await readFile(join(BRAND_DIR, file), "utf8");
    sources.set(
      file,
      `data:image/svg+xml;charset=utf-8;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
    );
  }

  const out = outPath ?? join(tmpdir(), "stocksense-brand-contact-sheet.png");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.setContent(sheetHtml(sources));
    // viewBox-only SVGs carry no intrinsic size, so Chromium's decode()
    // rejects on them; verify rasterization through the load event and
    // naturalWidth instead.
    const decodeFailures = await page.evaluate(async (names) => {
      const failed: string[] = [];
      // viewBox-only SVGs carry no intrinsic size, so Chromium's decode()
      // rejects on them; verify rasterization through the load event and
      // naturalWidth instead. No named inner helpers here — tsx/esbuild
      // name-injection breaks serialized evaluate() bodies.
      for (const name of names) {
        const img = document.querySelector(`img[data-probe^="${name}:"]`);
        if (img === null) {
          failed.push(`${name}: image element missing`);
          continue;
        }
        const image = img as HTMLImageElement;
        if (!image.complete) {
          const { promise, resolve } = Promise.withResolvers<void>();
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener("error", () => resolve(), { once: true });
          await promise;
        }
        if (image.naturalWidth === 0) failed.push(`${name}: image did not rasterize`);
      }
      return failed;
    }, BRAND_VARIANTS.map((v) => v.file));
    if (decodeFailures.length > 0) {
      throw new Error(`sheet rasterization failed: ${decodeFailures.join("; ")}`);
    }
    const unloaded = await page.evaluate(
      () =>
        [...document.querySelectorAll("img")].filter(
          (img) => (img as HTMLImageElement).naturalWidth === 0,
        ).length,
    );
    if (unloaded > 0) throw new Error(`${unloaded} sheet image(s) failed to rasterize`);

    // aspect preservation: rendered ratio vs viewBox ratio (1.5% tolerance)
    const tokens = compileTokenHexes(await readFile(join("src", "app", "tokens.css"), "utf8"));
    for (const audit of await auditBrandAssets(tokens)) {
      const expected = audit.viewBox.w / audit.viewBox.h;
      const rendered = await page.evaluate(
        ([selector]) => {
          const img = document.querySelector(`img[data-probe^="${selector}"]`);
          if (img === null) return 0;
          const image = img as HTMLImageElement;
          return image.naturalWidth / image.naturalHeight;
        },
        [`${audit.file}:`],
      );
      const deviation = Math.abs(rendered - expected) / expected;
      if (deviation > 0.015) {
        throw new Error(
          `${audit.file}: rendered aspect ${rendered.toFixed(3)} deviates from viewBox ${expected.toFixed(3)}`,
        );
      }
    }

    // 16px mark legibility probe: accent fill and knocked-out check both render
    const probe = await page.evaluate(
      ([selector]) => {
        const img = document.querySelector(`img[data-probe="${selector}"]`);
        if (img === null) throw new Error("16px mark probe image missing");
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext("2d");
        if (ctx === null) throw new Error("no 2d context");
        ctx.clearRect(0, 0, 16, 16);
        ctx.drawImage(img as HTMLImageElement, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let accentPixels = 0;
        let transparentPixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
          if (a < 16) transparentPixels += 1;
          else if (Math.abs(r - 0x00) < 48 && Math.abs(g - 0x99) < 48 && Math.abs(b - 0x66) < 48) {
            accentPixels += 1;
          }
        }
        return { accentPixels, transparentPixels };
      },
      ["mark.svg:16:#ffffff"],
    );
    if (probe.accentPixels < 40) {
      throw new Error(`16px mark: only ${probe.accentPixels} accent pixels rendered`);
    }
    if (probe.transparentPixels < 25) {
      throw new Error(
        `16px mark: knocked-out check filled in (${probe.transparentPixels} transparent pixels)`,
      );
    }

    await page.screenshot({ path: out, fullPage: true });
    return { outPath: out, probe };
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// CLI entry
// ---------------------------------------------------------------------------

export async function main(argv: string[]): Promise<number> {
  const sheet = compileTokenHexes(await readFile(join("src", "app", "tokens.css"), "utf8"));
  let failed = false;
  for (const audit of await auditBrandAssets(sheet)) {
    const status = audit.problems.length === 0 ? "PASS" : "FAIL";
    if (audit.problems.length > 0) failed = true;
    const tokens = audit.colors.map((c) => `${c.hex}=${c.token}`).join(", ");
    console.log(
      `${status} ${audit.file} — ${audit.bytes}B, viewBox 0 0 ${audit.viewBox.w} ${audit.viewBox.h}, ${tokens}`,
    );
    for (const problem of audit.problems) console.log(`     ${problem}`);
  }
  const { outPath, probe } = await renderBrandContactSheet(argv[0]);
  console.log(
    `PASS contact sheet — ${outPath} (16px mark probe: ${probe.accentPixels} accent, ${probe.transparentPixels} knocked-out pixels)`,
  );
  console.log(failed ? "brand check FAIL" : "brand check PASS");
  return failed ? 1 : 0;
}

// CLI entry point; skipped when the module is imported (Task 55 tooling).
if (process.argv[1] !== undefined && process.argv[1].endsWith("render-brand-check.ts")) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
