/** Offline browser regression for admin session rotation and a concurrent shop change. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve, extname, sep } = require("node:path");
const { chromium } = require("playwright");

const origin = "http://127.0.0.1:48278";
const publicDir = resolve(process.env.ADMIN_PERF_PUBLIC || resolve(__dirname, "../public"));
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const date = "2026-12-16";
const visitData = ip => ({
  today: date, insightRange: { from: date, to: date }, sampleTotal: 1,
  recentLogs: [{ ip, visitedAt: date }],
});
const shop = { id: "mock-delete", shopName: "并发更新的示例店", shopUrl: "https://example.invalid/", productCount: 1 };

async function run() {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 920 } });
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let visits = 0, rankReads = 0, deletes = 0, deleted = false, signedIn = true, confirmations = 0;
    const pendingVisits = new Map();
    let releaseOldRank;
    const rankingData = deleted => ({ shops: deleted ? [] : [shop], total: deleted ? 0 : 1, totalPages: 1 });
    page.on("dialog", dialog => {
      confirmations++;
      dialog.accept();
    });
    await page.addInitScript(() => {
      const original = window.fetch;
      let visits = 0, rankReads = 0;
      window.oldVisitsAborted = false;
      window.oldVisitsBodyRead = false;
      window.oldRankAborted = false;
      window.fetch = (input, options) => {
        if (typeof input === "string" && input.startsWith("/api/control/visits") && ++visits === 2) {
          // Still resolve the obsolete reply after cancellation, to exercise the render guard.
          options.signal?.addEventListener("abort", () => { window.oldVisitsAborted = true; });
          return original(input, { ...options, signal: undefined }).then(response => {
            const json = response.json.bind(response);
            response.json = async () => {
              const data = await json();
              window.oldVisitsBodyRead = true;
              return data;
            };
            return response;
          });
        }
        if (typeof input === "string" && input.startsWith("/api/control/rank-shops") && ++rankReads === 2) {
          options.signal?.addEventListener("abort", () => { window.oldRankAborted = true; });
          return original(input, { ...options, signal: undefined });
        }
        return original(input, options);
      };
    });
    await page.route("**/*", async route => {
      const uri = new URL(route.request().url());
      const path = uri.pathname;
      if (uri.origin !== origin) return route.abort();
      if (path.startsWith("/api/control/")) {
        let json = { ok: true };
        if (path.endsWith("/password")) signedIn = false;
        if (path.endsWith("/login")) signedIn = true;
        if (!signedIn && !path.endsWith("/password")) return route.fulfill({ status: 401, json: { error: "请登录" } });
        if (path.endsWith("/overview")) json = { shops: { total: 20 }, visits: {} };
        if (path.endsWith("/settings")) json = { openStoreUrl: "", openStoreUrls: {} };
        if (path.endsWith("/visits")) {
          const request = ++visits;
          if (request === 2 || request === 3) {
            return await new Promise(resolve => pendingVisits.set(request, async data => {
              await route.fulfill({ json: data });
              resolve();
            }));
          }
          json = visitData(request === 1 ? "192.0.2.11" : "192.0.2.44");
        }
        if (path.endsWith("/rank-shops")) {
          json = rankingData(deleted);
          if (++rankReads === 2) {
            return await new Promise(resolve => { releaseOldRank = async () => {
              await route.fulfill({ json });
              resolve();
            }; });
          }
        }
        if (path.endsWith("/delete-shop") && ++deletes === 1) {
          return route.fulfill({ status: 409, json: { code: "SHOP_CHANGED_RETRY", error: "店铺数据刚刚发生变化，未删除。请稍后重试。" } });
        }
        if (path.endsWith("/delete-shop")) deleted = true;
        return route.fulfill({ json });
      }
      const file = resolve(publicDir + (path === "/admin/" ? "/admin/index.html" : path));
      if (!file.startsWith(publicDir + sep)) return route.abort();
      try { return await route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] }); }
      catch { return route.fulfill({ status: 404 }); }
    });
    const waitUntil = async (predicate, message) => {
      for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.fail(message);
    };
    const sidebar = id => page.locator(`.admin-sidebar [data-panel="${id}"]`);
    const logs = page.locator("#visitRecentLogs");
    const fillForm = async (id, fields) => {
      const form = page.locator(id);
      for (const [name, value] of Object.entries(fields)) await form.locator(`[name="${name}"]`).fill(value);
      await form.locator('button[type="submit"]').click();
    };

    await page.goto(origin + "/admin/");
    await page.waitForFunction(() => document.querySelector("#metricShops").textContent === "20");
    await sidebar("visits").click();
    await logs.getByText("192.0.2.11").waitFor();
    await page.locator("#visitRange").selectOption("custom");
    await page.locator('#visitRangeForm [name="from"]').fill("2026-12-15");
    await page.locator("#refreshVisits").click();
    await waitUntil(() => pendingVisits.has(2), "旧会话访客请求没有启动");
    await sidebar("settings").click();
    await page.locator("#panelTabs [data-panel=security]").click();
    await fillForm("#passwordForm", { oldPassword: "fixture-password-1", newPassword: "fixture-password-2" });
    await page.locator("#loginForm").waitFor();
    await fillForm("#loginForm", { password: "fixture-password-2" });
    await sidebar("visits").click();
    await waitUntil(() => pendingVisits.has(3), "旧会话请求还在阻塞新会话访客请求");
    assert.equal(await logs.getByText("192.0.2.11").count(), 0, "旧会话已显示的访问记录还在 DOM");
    assert.equal(await page.evaluate(() => window.oldVisitsAborted), true);
    assert.equal(await page.locator("#visitRange").inputValue(), "30d", "旧会话的日期筛选仍生效");
    await pendingVisits.get(2)(visitData("192.0.2.22"));
    await page.waitForFunction(() => window.oldVisitsBodyRead);
    assert.equal(await page.locator("#visitRangeForm").getAttribute("aria-busy"), "true");
    assert.equal(await logs.getByText("192.0.2.22").count(), 0, "晚到的旧会话访问记录被渲染");
    assert.equal(await page.locator("#refreshVisits").isDisabled(), true, "旧请求清除了新会话的加载态");
    assert.doesNotMatch(await page.locator("#notice").textContent(), /访客数据已刷新/);
    await pendingVisits.get(3)(visitData("192.0.2.33"));
    await logs.getByText("192.0.2.33").waitFor();
    await sidebar("visits").click();
    assert.equal(visits, 3, "同一会话内重复点击再次发请求");
    assert.equal(await sidebar("visits").evaluate(el => el === document.activeElement), true);
    await page.locator("#refreshVisits").click();
    await logs.getByText("192.0.2.44").waitFor();
    await page.getByText("当前范围访客数据已刷新", { exact: true }).waitFor();

    await sidebar("ranking").click();
    await page.locator(".shop-edit-trigger").first().click();
    await page.getByRole("button", { name: "删除店铺", exact: true }).click();
    await page.getByText("店铺数据刚刚发生变化，未删除。请稍后重试。", { exact: true }).waitFor();
    assert.equal(deletes, 1, "冲突后不应自动重试删除");
    await page.getByText(shop.shopName, { exact: true }).waitFor();
    const retryDelete = page.getByRole("button", { name: "重试删除", exact: true });
    assert.equal(await retryDelete.evaluate(el => el === document.activeElement), true);
    // Start a same-filter read before the explicit write; the response still represents the old shop.
    const rankSearch = page.locator('#searchForm button[type="submit"]');
    await rankSearch.click();
    await waitUntil(() => !!releaseOldRank, "删除前旧的同条件店铺读取没有启动");
    await retryDelete.click();
    await waitUntil(() => rankReads === 3, "删除成功后错误地复用删除前的同条件读取");
    await page.getByText("没有找到符合条件的店铺，试试调整筛选项或关键词", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.oldRankAborted), true);
    await releaseOldRank();
    await page.waitForFunction(() => !document.querySelector('#searchForm button[type="submit"]').disabled);
    assert.equal(await page.getByText(shop.shopName, { exact: true }).count(), 0, "旧店铺响应把已删除的店铺重新渲染了");
    assert.equal(deletes, 2);
    assert.equal(confirmations, 2);
    assert.deepEqual(errors, []);
    console.log("admin session rotation + explicit deletion retry passed");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
