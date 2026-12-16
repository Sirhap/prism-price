/** Offline mixed-release regression: an old host lazily loads the current phone adapter. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

const origin = "http://127.0.0.1:9219";
const publicDir = resolve(__dirname, "../public");
const contentTypes = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
const results = { page: 1, total: 1, totalPages: 1 };
const products = { ...results, visibleTotal: 1, catalogGroups: { ChatGPT: 1 },
  items: [{ id: "mixed-product", name: "Mixed release product", group: "ChatGPT", category: "gpt",
    shopName: "Fixture store", shopCount: 1, offerCount: 1, minPrice: 10, maxPrice: 10, medianPrice: 10, offers: [] }] };
const shops = { ...results, totalAll: 1, shops: [{ id: "mixed-shop", shopName: "Mixed release store", productCount: 1 }] };

async function exercise(browser, mode, legacy) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, locale: "zh-CN" });
  try {
    await context.addInitScript(() => localStorage.setItem("ldxp_kun_hidden", "1"));
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const { pathname } = url;
      requests.push(pathname);
      if (pathname === "/api/products") return route.fulfill({ json: products });
      if (pathname === "/api/shops") return route.fulfill({ json: shops });
      if (pathname.startsWith("/api/")) return route.fulfill({ json: { enabled: false, ads: [] } });

      const file = resolve(publicDir, "." + (pathname === "/" ? "/index.html" : pathname));
      if (!file.startsWith(publicDir + sep)) return route.abort();
      let body;
      try { body = readFileSync(file); } catch { return route.fulfill({ status: 404 }); }
      // Model the older host contract without requiring a historical commit or frozen bundles.
      // Leave the phone.js response unmodified: it first loads after the resize.
      if (legacy && pathname === "/app.js") {
        body = body.toString().replace(/\bensureVisibleListPresentation\b/g, "fixtureNewHostHelper");
      } else if (legacy && pathname === "/") {
        body = body.toString().replace(/\/(app|phone)\.js\?v=[\w.-]+/g, "/$1.js?v=old-release-fixture");
      }
      return route.fulfill({ body, contentType: contentTypes[extname(file)] });
    });

    await page.goto(origin + "/?mode=" + mode, { waitUntil: "domcontentloaded" });
    const item = page.locator("#" + mode + "List [data-" + mode + "-key]");
    const card = page.locator("#" + mode + "List .ph-card");
    await item.first().waitFor({ timeout: 8_000 });
    assert.equal(await page.evaluate(() => typeof ensureVisibleListPresentation), legacy ? "undefined" : "function");
    assert.equal(requests.filter(path => path === "/phone.js").length, 0);

    for (const width of [390, 1280, 390]) {
      await page.setViewportSize({ width, height: 850 });
      await card.first().waitFor({ state: width < 760 ? "visible" : "detached", timeout: 8_000 });
      assert.equal(await item.count(), 1);
    }
    assert.equal(requests.filter(path => path === "/api/" + (mode === "shop" ? "shops" : "products")).length, 1);
    assert.equal(requests.filter(path => path === "/phone.js").length, 1);
    assert.deepEqual(errors, []);
    console.log("Phone release compatibility:", legacy ? "old host" : "current host", mode, "passed");
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    for (const mode of ["product", "shop"]) {
      for (const legacy of [true, false]) await exercise(browser, mode, legacy);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
