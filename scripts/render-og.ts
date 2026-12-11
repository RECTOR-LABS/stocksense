/* Task 55 derive pipeline: rasterize the approved brand mark into the favicon
   set (PNG/ICO via Playwright screenshots of sized SVG wrappers), the OG image
   (1200×630), and re-check 16px mark legibility (same probe as Task 51's
   render-brand-check). Run with `pnpm tsx scripts/render-og.ts`. */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";

const BRAND_DIR = join("public", "brand");
const MARK = join(BRAND_DIR, "mark.svg");

/** PNG chunk wrapper: an ICO file whose images are embedded PNGs (Vista+). */
function packIco(entries: Array<{ size: number; png: Buffer }>): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);
  const parts: Buffer[] = [header];
  const directory = entries.map(() => Buffer.alloc(16));
  parts.push(...directory);
  let offset = 6 + 16 * entries.length;
  entries.forEach(({ size, png }, i) => {
    const entry = directory[i];
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 = 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
    entry.writeUInt8(0, 2); // palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    parts.push(png);
    offset += png.length;
  });
  return Buffer.concat(parts);
}

/** Screenshot an SVG at an exact pixel size via a sized <img> wrapper. */
async function renderSvgToPng(
  page: Page,
  svg: Buffer | string,
  size: { width: number; height: number },
): Promise<Buffer> {
  const data = `data:image/svg+xml;charset=utf-8;base64,${Buffer.from(svg).toString("base64")}`;
  await page.setContent(
    `<!doctype html><style>*{margin:0}</style><img src="${data}" width="${size.width}" height="${size.height}">`,
  );
  const img = page.locator("img");
  await img.waitFor();
  const screenshot = await page.locator("img").screenshot();
  return screenshot;
}

/**
 * Re-encode a PNG as RGBA via a canvas: Playwright screenshots omit the alpha
 * channel (RGB), and Turbopack's dev ICO decoder rejects non-RGBA embedded
 * PNGs ("The PNG is not in RGBA format!") — which 500s routes in `next dev`
 * (the production build decodes them fine).
 */
async function toRgbaPng(page: Page, png: Buffer, size: number): Promise<Buffer> {
  const data = `data:image/png;base64,${png.toString("base64")}`;
  const url = await page.evaluate(
    async ([src, w, h]) => {
      const img = new Image();
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("icon decode failed"));
      img.src = src as string;
      await promise;
      const canvas = document.createElement("canvas");
      canvas.width = w as number;
      canvas.height = h as number;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return canvas.toDataURL("image/png");
    },
    [data, size, size],
  );
  return Buffer.from(String(url).split(",")[1]!, "base64");
}

async function main(): Promise<void> {
  const mark = await readFile(MARK);
  const iconSvg = await readFile(join("src", "app", "icon.svg"));
  const ogSource = await readFile(join(BRAND_DIR, "og-source.svg"));

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 1,
    });

    // favicon.ico: 16/32 from the mark
    const ico16 = await renderSvgToPng(page, mark, { width: 16, height: 16 });
    const ico32 = await renderSvgToPng(page, mark, { width: 32, height: 32 });
    await writeFile(join("src", "app", "favicon.ico"), packIco([
      { size: 16, png: await toRgbaPng(page, ico16, 16) },
      { size: 32, png: await toRgbaPng(page, ico32, 32) },
    ]));

    // apple-icon.png 180 (App Router file convention; route serves /apple-icon.png)
    await writeFile(
      join("src", "app", "apple-icon.png"),
      await renderSvgToPng(page, iconSvg, { width: 180, height: 180 }),
    );

    // PWA maskable icons 192/512 (icon.svg is the full-bleed mark; maskable
    // safe zone: the mark sits in the 32-unit viewBox center, so it survives
    // the circular mask without padding at these sizes).
    await writeFile(
      join("public", "pwa-icon-192.png"),
      await renderSvgToPng(page, iconSvg, { width: 192, height: 192 }),
    );
    await writeFile(
      join("public", "pwa-icon-512.png"),
      await renderSvgToPng(page, iconSvg, { width: 512, height: 512 }),
    );

    // OG image 1200×630
    await writeFile(
      join(BRAND_DIR, "og-image.png"),
      await renderSvgToPng(page, ogSource, { width: 1200, height: 630 }),
    );

    // 16px legibility probe (accent fill + knocked-out check), same thresholds
    // as render-brand-check.ts.
    await page.setContent(
      `<!doctype html><img src="${`data:image/svg+xml;charset=utf-8;base64,${mark.toString("base64")}`}" width="16" height="16">`,
    );
    const probe = await page.evaluate(async () => {
      const img = document.querySelector("img") as HTMLImageElement;
      if (!img.complete) {
        const { promise, resolve } = Promise.withResolvers<void>();
        img.addEventListener("load", () => resolve(), { once: true });
        img.addEventListener("error", () => resolve(), { once: true });
        await promise;
      }
      const canvas = document.createElement("canvas");
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext("2d");
      if (ctx === null) throw new Error("no 2d context");
      ctx.drawImage(img, 0, 0, 16, 16);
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
    });
    if (probe.accentPixels < 40 || probe.transparentPixels < 25) {
      throw new Error(`16px mark legibility failed: ${JSON.stringify(probe)}`);
    }
    console.log(`render-og: ok (16px probe ${JSON.stringify(probe)})`);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith("render-og.ts")) {
  main()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
