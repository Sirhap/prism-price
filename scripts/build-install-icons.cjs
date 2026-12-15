/**
 * Rasterize the existing PRISM install art without changing the favicon.
 * Run locally with Playwright and Edge: node scripts/build-install-icons.cjs
 */
const { readFileSync, mkdirSync } = require("node:fs");
const { resolve } = require("node:path");
const { chromium } = require("playwright");

const publicDir = resolve(__dirname, "../public");
const source = readFileSync(resolve(publicDir, "apple-touch-icon.svg"), "utf8");
const background = '<rect width="180" height="180" rx="42" fill="url(#bg)" />';
if (!source.includes(background)) throw new Error("The Apple install artwork changed; recheck the icon safe zone.");

function artwork(maskable) {
  // Full-bleed backgrounds are masked by the OS. Reserve the central 80%
  // diameter for the actual mark, in its own dedicated maskable image.
  const full = source.replace(background, '<rect width="180" height="180" fill="url(#bg)" />');
  if (!maskable) return full;
  const start = full.indexOf("<circle");
  return full.slice(0, start) + '<g transform="translate(21.6 21.6) scale(.76)">' +
    full.slice(start).replace("</svg>", "</g></svg>");
}

(async () => {
  mkdirSync(resolve(publicDir, "icons"), { recursive: true });
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    for (const [size, file, maskable] of [
      [180, "apple-touch-icon.png", false],
      [192, "icons/prism-192.png", false],
      [512, "icons/prism-512.png", false],
      [512, "icons/prism-maskable-512.png", true],
    ]) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent(`<!doctype html><style>html,body{margin:0;padding:0}svg{display:block;width:${size}px;height:${size}px}</style>${artwork(maskable)}`);
      await page.screenshot({ path: resolve(publicDir, file) });
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
