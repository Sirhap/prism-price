/** Offline admin navigation performance and stale-response regression. Requires Playwright + Edge. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve, extname, sep } = require("node:path");
const { chromium } = require("playwright");
const origin = "http://127.0.0.1:48277";
const publicDir = resolve(process.env.ADMIN_PERF_PUBLIC || resolve(__dirname, "../public"));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const rankPath = "/api/control/rank-shops";
const delayedError = "过时筛选错误";
const visits = {
  insightRange: { from: "2026-12-16", to: "2026-12-16" },
  today: "2026-12-16", todayViews: 27, todayVisitors: 20,
  days: [], recentLogs: [], crawlerAccess: { available: true, logs: [], blocklist: [] },
};

function requestKey(rawUrl) {
  const url = new URL(rawUrl, origin);
  url.searchParams.sort();
  return url.pathname + url.search;
}

function rankingKey(query, filter = "all") {
  const params = new URLSearchParams({ q: query, page: "1", sort: "manual", filter, sync: "all", stock: "all", system: "all" });
  return requestKey(rankPath + "?" + params);
}

function responseGate() {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  return { pending, release, used: false };
}
const sample = n => Array.from({ length: 20 }, (_, i) => ({
  id: `test-${n}-${i}`, shopName: `${n} 示例店 ${i}`, shopUrl: "https://example.invalid/", systemType: "ldxp",
  rank: i + 1, syncState: "ready", productCount: 37, favoriteCount: 5,
  lastSyncedAt: "2026-12-16T00:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z",
  offerStats: { minPrice: 23.5, maxPrice: 51, brandCount: 3, offerCount: 37 }, lastError: i ? "" : "fixture",
}));
function adminPayload(path, q, filter, isWrite) {
  if (path === "/api/control/overview") return { shops: { total: 20 }, visits };
  if (path === "/api/control/visits") return visits;
  if (path === "/api/control/settings") return { openStoreUrl: "", openStoreUrls: {} };
  if (path === rankPath) {
    let label = q || "全部";
    if (q === "late" && filter === "manual-ranked") label = "最新筛选";
    return { shops: sample(label), total: 20, totalPages: 1, summary: { total: 20 } };
  }
  if (path === "/api/control/sponsors" && !isWrite) return { codes: [], placements: [], page: 1, stats: {} };
  return { ok: true };
}

async function setFixture(page, gates, requests, failures, errors) {
  page.on("pageerror", error => errors.push(error.message));
  page.on("requestfailed", request => {
    if (request.url().startsWith(origin + "/api/")) failures.push(requestKey(request.url()));
  });
  await page.route("**/*", async route => {
    const request = route.request();
    const uri = new URL(request.url());
    const path = uri.pathname;
    if (uri.origin !== origin) return route.abort();
    if (path.startsWith("/api/control/")) {
      const method = request.method();
      const key = requestKey(uri);
      const q = uri.searchParams.get("q");
      requests.push({ path, key, method });
      const gate = gates.get(key);
      const held = gate && !gate.used;
      if (held) {
        gate.used = true;
        await gate.pending;
      }
      try {
        // A later intentional retry of the same search is not the obsolete request.
        if (held && [rankingKey("abort"), rankingKey("late")].includes(key)) {
          return await route.fulfill({ status: 500, json: { error: delayedError } });
        }
        return await route.fulfill({ json: adminPayload(path, q, uri.searchParams.get("filter"), method === "POST") });
      } catch (error) {
        if (!request.failure()) throw error;
      }
      return;
    }
    const file = resolve(publicDir + (path === "/admin/" ? "/admin/index.html" : path));
    if (!file.startsWith(publicDir + sep)) return route.abort();
    try { return await route.fulfill({ body: readFileSync(file), contentType: MIME[extname(file)] }); }
    catch { return route.fulfill({ status: 404 }); }
  });
  await page.addInitScript(uncancellableKey => {
    const upstream = window.fetch;
    window.fetch = (input, options) => {
      const url = new URL(input, location.origin);
      url.searchParams.sort();
      // Keep exactly one obsolete request alive to exercise response suppression, not just cancellation.
      if (url.pathname + url.search === uncancellableKey) return upstream(input, { ...options, signal: undefined });
      return upstream(input, options);
    };
    window.observedErrors = [];
    document.addEventListener("DOMContentLoaded", () => {
      const notice = document.querySelector("#notice");
      new MutationObserver(() => {
        if (notice.dataset.error === "true") window.observedErrors.push(notice.textContent);
      }).observe(notice, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-error"] });
    });
  }, rankingKey("late"));
}

function requestMatches(key) {
  return request => requestKey(request.url()) === key;
}

async function exerciseRankReads(page, gates) {
  await page.locator(".rank-filter-trigger").click();
  const rankFilter = page.locator("#rankFilter");
  const searchButton = page.locator('#searchForm button[type="submit"]');
  const rankBusy = '#shopResults[aria-busy="true"]';
  const search = async query => {
    await page.locator("#searchInput").fill(query);
    await searchButton.click();
  };

  const abortedKey = rankingKey("abort");
  const abortStarted = page.waitForRequest(requestMatches(abortedKey));
  await Promise.all([abortStarted, search("abort")]);
  await Promise.all([
    page.waitForEvent("requestfailed", { predicate: requestMatches(abortedKey) }),
    rankFilter.selectOption("manual-ranked"),
  ]);
  gates.get(abortedKey).release();
  await page.getByText("abort 示例店 0", { exact: true }).waitFor();
  await page.locator(rankBusy).waitFor({ state: "hidden" });
  await rankFilter.selectOption("all");
  await page.locator(rankBusy).waitFor({ state: "hidden" });

  const delayedKey = rankingKey("late");
  const delayedStarted = page.waitForRequest(requestMatches(delayedKey));
  await Promise.all([delayedStarted, search("late")]);
  await rankFilter.selectOption("manual-ranked");
  const current = page.getByText("最新筛选 示例店 0", { exact: true });
  await current.waitFor();
  const delayedResponse = page.waitForResponse(response => requestMatches(delayedKey)(response.request()));
  gates.get(delayedKey).release();
  assert.equal((await delayedResponse).status(), 500);
  // The original form remains pending until the deliberately delivered obsolete 500 is processed.
  await page.waitForFunction(() => !document.querySelector('#searchForm button[type="submit"]').disabled);
  assert.equal(await current.count(), 1);

  await search("new");
  await page.getByText("new 示例店 0", { exact: true }).waitFor();
  return page.evaluate(() => window.observedErrors.includes("过时筛选错误"));
}

async function run() {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  const gates = new Map([
    ["/api/control/catalog", responseGate()],
    ["/api/control/sync-runs", responseGate()],
    [rankingKey("abort"), responseGate()],
    [rankingKey("late"), responseGate()],
  ]);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const requests = [], cancelled = [], errors = [];
    const count = path => requests.filter(request => request.path === path).length;
    page.setDefaultTimeout(10_000);
    await setFixture(page, gates, requests, cancelled, errors);
    await page.goto(origin + "/admin/");
    await page.waitForFunction(() => document.querySelector("#metricShops").textContent === "20");
    const defaultRank = count("/api/control/rank-shops");
    const nav = id => page.locator(`.admin-sidebar [data-panel="${id}"]`).click();
    await nav("visits");
    await page.getByText("当前范围：2026-12-16", { exact: true }).waitFor();
    const catalogRequested = page.waitForRequest(requestMatches("/api/control/catalog"));
    await page.locator("#panelTabs [data-panel=catalog]").evaluate(button => {
      window.catalogButton = button;
      button.click();
      button.click();
      button.click();
    });
    await catalogRequested;
    gates.get("/api/control/catalog").release();
    await page.getByText("暂无平台分布数据", { exact: true }).waitFor();
    const catalog = count("/api/control/catalog");
    const tabKept = await page.locator("#panelTabs [data-panel=catalog]").evaluate(button => button === window.catalogButton);

    await nav("ranking");
    await page.locator(".rank-row").first().waitFor();
    const editorBefore = await page.locator(".shop-editor-form").count();
    const listingNodes = await page.locator("#shopResults").evaluate(el => el.querySelectorAll("*").length);
    await page.locator(".shop-edit-trigger").first().click();
    await page.locator(".shop-editor-form").first().waitFor();
    const editorAfter = await page.locator(".shop-editor-form").count();
    await page.getByRole("button", { name: "取消", exact: true }).first().click();
    const ownsFocus = await page.locator(".shop-edit-trigger").first().evaluate(el => el === document.activeElement);

    const syncRequested = page.waitForRequest(requestMatches("/api/control/sync-runs"));
    await page.locator("#panelTabs [data-panel=sync]").evaluate(button => {
      button.click();
      button.click();
      button.click();
    });
    await syncRequested;
    gates.get("/api/control/sync-runs").release();
    await page.getByText("暂无服务端采集批次记录（可使用上方浏览器端同步工具更新商品）", { exact: true }).waitFor();
    const sync = count("/api/control/sync-runs");

    await nav("sponsors");
    await page.locator(".admin-sidebar [data-panel=sponsors]").evaluate(button => { button.click(); button.click(); });
    await page.getByText("没有符合条件的授权码", { exact: true }).waitFor();
    const sponsors = count("/api/control/sponsors");
    const sponsorsRefreshed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/control/sponsors");
    await page.locator("#sponsorRefreshBtn").click();
    await sponsorsRefreshed;
    assert.equal(count("/api/control/sponsors"), sponsors + 1);

    await nav("ranking");
    const oldError = await exerciseRankReads(page, gates);
    const rankBeforeWrite = count(rankPath);
    await page.locator(".shop-edit-trigger").first().click();
    const rankRefreshed = page.waitForResponse(response => requestMatches(rankingKey("new", "manual-ranked"))(response.request()));
    await page.locator(".shop-editor-form button[type=submit]").first().click();
    await rankRefreshed;
    await page.locator('#shopResults[aria-busy="true"]').waitFor({ state: "hidden" });
    const freshAfterWrite = requests.some(request => request.path === "/api/control/shop-details" && request.method === "POST") &&
      count(rankPath) === rankBeforeWrite + 1 && requests.at(-1)?.key === rankingKey("new", "manual-ranked");
    const report = { defaultRank, catalog, tabKept, sync, sponsors, listingNodes, editorBefore, editorAfter, ownsFocus, cancelled: cancelled.length, oldError, freshAfterWrite };
    console.log(JSON.stringify(report));
    if (!process.env.ADMIN_PERF_REPORT_ONLY) {
      assert.equal(defaultRank, 0);
      assert.equal(catalog, 1);
      assert.equal(sync, 1);
      assert.equal(sponsors, 1);
      assert(tabKept && ownsFocus);
      assert.equal(editorBefore, 0);
      assert.equal(editorAfter, 1);
      assert(cancelled.includes(rankingKey("abort")));
      assert(!cancelled.includes(rankingKey("late")));
      assert.equal(oldError, false);
      assert(freshAfterWrite);
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.observedErrors), []);
    }
    await page.close();
  } finally {
    for (const gate of gates.values()) gate.release();
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
