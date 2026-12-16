/** Offline tab/typing/navigation audit. NAV_BASELINE_REF=030cf73 prints an A/B request & list-mutation count. */
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { extname, join, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

const origin = "http://127.0.0.1:9218";
const publicDir = resolve(__dirname, "../public");
const root = resolve(publicDir, "..");
const products = "/api/products", shops = "/api/shops";
const contentTypes = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
function gate(test) {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { test, promise, release };
}

async function fixture(browser, { ref, width = 1280, held, stale, fail } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 850 }, locale: "zh-CN" });
  await context.addInitScript(() => {
    localStorage.setItem("ldxp_kun_hidden", "1");
    localStorage.setItem("ldxp_kun_phone_hidden", "1");
    Object.defineProperty(navigator, "standalone", { value: true });
    const realNow = Date.now;
    window.navClockOffset = 0;
    Date.now = () => realNow() + window.navClockOffset;
  });
  const requests = [], errors = [];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    requests.push(url);
    if (url.pathname === products || url.pathname === shops) {
      const q = url.searchParams.get("q") || "default";
      const onlyInStock = url.searchParams.get("onlyInStock") === "1";
      const page = Number(url.searchParams.get("page")) || 1;
      const range = Array.from({ length: 20 }, (_, i) => i + (page - 1) * 20);
      if (held?.test(url)) await held.promise;
      if (fail?.(url)) return route.fulfill({ status: 503, json: { code: "temporary" } });
      const headers = stale?.(url) ? { "X-Data-Stale": "1" } : {};
      try {
        if (url.pathname === shops) return await route.fulfill({ headers, json: {
          page, total: 80, totalAll: 80, totalPages: 4, appliedOnlyInStock: onlyInStock,
          shops: range.map(i => ({ id: `shop-${q}-${onlyInStock}-${i}`, shopName: q + " Store " + i, productCount: 2 })),
        } });
        return await route.fulfill({ headers, json: {
          page, total: 80, visibleTotal: 80, totalPages: 4,
          catalogGroups: { ChatGPT: 80 }, facets: { groups: { ChatGPT: 80 }, options: {}, prices: {} },
          items: range.map(i => ({
            id: "item-" + q + "-" + i, name: q + " Mock plan " + i, group: "ChatGPT",
            category: "gpt", shopName: "Mock Store", shopCount: 1, offerCount: 1, minPrice: 10, maxPrice: 10,
            medianPrice: 10, offers: [],
          })),
        } });
      } catch { return; } // A superseded route may be aborted before its mock is released.
    }
    if (url.pathname === "/api/ai") return route.fulfill({ status: 500, body: "Unexpected live AI call" });
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { enabled: false, ads: [] } });
    const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = join(publicDir, pathname);
    if (!file.startsWith(publicDir + sep)) return route.fulfill({ status: 404 });
    let bytes;
    try {
      bytes = ref ? execFileSync("git", ["show", ref + ":public" + pathname], { cwd: root,
        stdio: ["ignore", "pipe", "ignore"], maxBuffer: 2**21 }) : readFileSync(file);
    } catch { return route.fulfill({ status: 404 }); }
    return route.fulfill({ body: bytes, contentType: contentTypes[extname(pathname)] });
  });
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  return { page, context, requests, errors };
}

const count = (f, path, filter = () => true) => f.requests.filter(url => url.pathname === path && filter(url.searchParams)).length;
async function ready(page, mode) {
  await page.locator("#" + mode + 'View[aria-busy="false"]').waitFor();
  await page.locator("#" + mode + "List [data-" + mode + "-key]").first().waitFor();
}
async function nav(page, mode, phone = false) {
  await page.locator(phone ? `.ph-nav [data-action="${mode}"]` : `#${mode}Tab`).click();
  if (mode === "tools") await page.locator("#toolsView").waitFor();
  else await ready(page, mode);
}
async function open(f, path = "/") { await f.page.goto(origin + path, { waitUntil: "domcontentloaded" }); }

async function roundTrip(browser, ref) {
  const f = await fixture(browser, { ref });
  try {
    const { page } = f;
    await open(f);
    await ready(page, "product");
    await page.evaluate(() => {
      window.navMutations = { product: 0, shop: 0 };
      for (const mode of Object.keys(window.navMutations)) {
        new MutationObserver(entries => { window.navMutations[mode] += entries.length; })
          .observe(document.querySelector("#" + mode + "List"), { childList: true });
      }
      document.querySelector("#productList").firstElementChild.dataset.originalNode = "yes";
    });
    for (let i = 0; i < 3; i++) await nav(page, "product");
    for (const tab of ["shop", "product", "shop", "tools", "shop", "product"]) await nav(page, tab);
    const beforeResize = await page.evaluate(() => ({ ...window.navMutations }));
    if (!ref) assert.equal(await page.locator("#productList [data-product-key]").first().getAttribute("data-original-node"), "yes");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".ph-nav").waitFor();
    await page.locator("#productList .ph-card").first().waitFor();
    const afterResize = await page.evaluate(() => ({ ...window.navMutations }));
    const result = {
      productRequests: count(f, products), shopRequests: count(f, shops), listMutations: beforeResize,
      hiddenShopMutationsOnRotation: afterResize.shop - beforeResize.shop,
    };
    assert.deepEqual(f.errors, []);
    if (!ref) {
      assert.deepEqual(result, {
        productRequests: 1, shopRequests: 1, listMutations: { product: 0, shop: 2 },
        hiddenShopMutationsOnRotation: 0,
      });
      await nav(page, "shop", true);
      await page.locator("#shopList .ph-card").first().waitFor();
      assert.equal(count(f, shops), 1, "hidden list remount requested shops again");
      await page.locator(".ph-ai").click();
      await page.locator("#aiInput").waitFor();
      await page.locator("#aiAssistantClose").click();
      await page.locator(".ph-ai").click();
      await page.locator("#aiInput").waitFor();
      for (const file of ["/ai-markdown.js", "/ai-stream.js", "/ai-assistant.js", "/phone.js"]) {
        await page.waitForFunction(path => performance.getEntriesByType("resource").some(r => new URL(r.name).pathname === path), file);
        assert.equal(count(f, file), 1, file);
      }
      assert.equal(count(f, "/api/ai"), 0);
    }
    return result;
  } finally { await f.context.close(); }
}

async function failedPagePagination(browser,
                                    mode,
                                    width) {
  const isShop = mode === "shop";
  const path = isShop ? shops : products;
  const isNewScope = url => url.pathname === path && (isShop
    ? url.searchParams.get("onlyInStock") === "1"
    : url.searchParams.get("q") === "beta");
  let failFirst = true;
  const f = await fixture(browser, { width,
    fail: url => failFirst && isNewScope(url) && url.searchParams.get("page") === "1" });
  try {
    const { page } = f;
    const more = page.locator(isShop ? "#shopLoadMoreBtn" : "#loadMoreBtn");
    const rows = page.locator(`#${mode}List [data-${mode}-key]`);
    const keys = () => rows.evaluateAll((nodes, attr) => nodes.map(node => node.getAttribute(attr)), `data-${mode}-key`);
    const newPages = () => f.requests.filter(isNewScope).map(url => Number(url.searchParams.get("page")));
    await open(f, isShop ? "/?mode=shop" : "/");
    await ready(page, mode);
    if (width <= 760) await page.locator(`.ph-nav [data-action="${mode}"]`).waitFor();
    await more.click();
    await ready(page, mode);
    const previousRows = await keys();
    assert.equal(previousRows.length, 40);

    if (isShop) {
      await page.locator("#shopOnlyInStockInput").evaluate(input => {
        input.checked = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    } else {
      await page.locator("#searchInput").fill("beta");
      await page.locator("#searchInput").press("Enter");
    }
    await page.locator("#retryBtn").waitFor();
    // Dispatch even against a hidden button to check the request guard as well as the UI.
    await more.dispatchEvent("click");
    assert.equal(await page.locator(`#${mode}View`).getAttribute("aria-busy"), "false");
    assert.deepEqual(newPages(), [1]);
    assert.deepEqual(await keys(), previousRows);
    assert.equal(await more.isHidden(), true);

    failFirst = false;
    await page.locator("#retryBtn").click();
    await ready(page, mode);
    const newPrefix = isShop ? "shop-default-true-" : "item-beta-";
    assert.deepEqual(await keys(), Array.from({ length: 20 }, (_, i) => newPrefix + i));
    await more.click();
    await ready(page, mode);
    assert.deepEqual(newPages(), [1, 1, 2]);
    assert.deepEqual(await keys(), Array.from({ length: 40 }, (_, i) => newPrefix + i));
    assert.deepEqual(f.errors, []);
    console.log(`${mode} ${width}px: first page 503 blocks append; retry requests page 1 then page 2, no mixed rows.`);
  } finally { await f.context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    if (process.env.NAV_BASELINE_REF) console.log("Baseline:", await roundTrip(browser, process.env.NAV_BASELINE_REF));
    console.log("Candidate:", await roundTrip(browser));

    const heldAppend = gate(url => url.pathname === products && url.searchParams.get("page") === "2");
    const paging = await fixture(browser, { held: heldAppend });
    try {
      const { page } = paging;
      await open(paging);
      await ready(page, "product");
      const pageTwo = page.waitForRequest(req => new URL(req.url()).searchParams.get("page") === "2");
      await page.locator("#loadMoreBtn").click();
      await pageTwo;
      await nav(page, "shop");
      await nav(page, "product");
      assert.equal(count(paging, products, params => params.get("page") === "1"), 1);
      heldAppend.release();
      await page.locator("#loadMoreBtn").click();
      await ready(page, "product");
      assert.equal(await page.locator("#productList [data-product-key]").count(), 40);
      assert.equal(count(paging, products, params => params.get("page") === "2"), 2);
      assert.equal(count(paging, products, params => params.get("page") === "3"), 0);
      console.log("Cancelled append did not skip a page or recreate existing results.");
    } finally { heldAppend.release(); await paging.context.close(); }

    const heldFilter = gate(url => url.pathname === products && url.searchParams.get("minPrice") === "12");
    const filters = await fixture(browser, { held: heldFilter });
    try {
      const { page } = filters;
      await open(filters);
      await ready(page, "product");
      await page.locator(".hot-query-chip").first().evaluate(node => { node.dataset.typedAgainst = "yes"; });
      await page.locator("#searchInput").fill("plain made-up query");
      assert.equal(await page.locator(".hot-query-chip").first().getAttribute("data-typed-against"), "yes");
      const filterStarted = page.waitForRequest(req => new URL(req.url()).searchParams.get("minPrice") === "12");
      await page.evaluate(() => {
        document.querySelector("#customMinPrice").value = "12";
        document.querySelector("#applyCustomPriceBtn").click();
      });
      await filterStarted;
      await page.evaluate(() => {
        document.querySelector("#applyCustomPriceBtn").click();
        document.querySelector("#applyCustomPriceBtn").click();
      });
      const latest = page.waitForRequest(req => new URL(req.url()).searchParams.get("minPrice") === "14");
      await page.evaluate(() => {
        document.querySelector("#customMinPrice").value = "14";
        document.querySelector("#applyCustomPriceBtn").click();
      });
      await latest;
      await ready(page, "product");
      heldFilter.release();
      assert.equal(count(filters, products, params => params.get("minPrice") === "12" && !params.has("q")), 1);
      assert.match(new URL(page.url()).search, /minPrice=14/);
      await page.locator("#searchInput").press("Enter");
      await ready(page, "product");
      assert(await page.locator("#productList [data-product-key]").first().getAttribute("data-product-key").then(k => k.startsWith("item-plain made-up query")));
      const beforeExplicit = count(filters, products);
      await page.locator("#searchInput").press("Enter");
      await ready(page, "product");
      assert.equal(count(filters, products), beforeExplicit + 1, "explicit search returned old rendered list");
      await nav(page, "shop");
      await page.evaluate(() => { window.navClockOffset = 16_000; });
      const beforeExpiry = count(filters, products);
      await nav(page, "product");
      assert.equal(count(filters, products), beforeExpiry + 1, "expired tab did not refresh");
      console.log("No chip replacement for ordinary typing, exact in-flight filter dedup, latest search wins, explicit re-search and 15s expiry pass.");
    } finally { heldFilter.release(); await filters.context.close(); }

    let heldFirst = true;
    const firstPage = gate(url => url.pathname === products && heldFirst);
    const interrupted = await fixture(browser, { held: firstPage });
    try {
      const { page } = interrupted;
      await open(interrupted);
      await page.locator('#productView[aria-busy="true"]').waitFor();
      await nav(page, "tools");
      await page.locator("#productTab").click();
      await page.locator('#productView[aria-busy="true"]').waitFor();
      assert.equal(count(interrupted, products), 1, "Tools return replaced a valid first-page request");
      await nav(page, "shop");
      heldFirst = false;
      await nav(page, "product");
      assert.equal(count(interrupted, products), 2, "return did not recover the aborted first query");
      firstPage.release();
      await ready(page, "product");
      assert.equal(await page.locator("#productList [data-product-key]").count(), 20);
      console.log("Tools preserves a live request; leaving for the other catalogue aborts and returning recovers.");
    } finally { firstPage.release(); await interrupted.context.close(); }

    let failures = 0;
    const failed = await fixture(browser, { fail: url => url.pathname === products && failures++ === 0 });
    try {
      await open(failed);
      await failed.page.locator("#retryBtn").waitFor();
      await failed.page.locator("#retryBtn").click();
      await ready(failed.page, "product");
      assert.equal(count(failed, products), 2);
      console.log("Explicit retry after an error still performs a new query.");
    } finally { await failed.context.close(); }

    for (const width of [1280, 390]) {
      for (const mode of ["product", "shop"]) await failedPagePagination(browser, mode, width);
    }

    const stale = await fixture(browser, { stale: url => url.pathname === shops });
    try {
      await open(stale);
      await ready(stale.page, "product");
      await nav(stale.page, "shop");
      await nav(stale.page, "tools");
      await nav(stale.page, "shop");
      assert.equal(count(stale, shops), 2);
      console.log("Server-marked stale results were not reused.");
    } finally { await stale.context.close(); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
