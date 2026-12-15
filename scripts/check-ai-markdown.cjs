/**
 * Browser smoke test using real public/admin entrypoints and mocked responses.
 * With local Edge and Playwright: node scripts/check-ai-markdown.cjs
 */
const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join, resolve, sep } = require("node:path");
const { chromium } = require("playwright");
const origin = "http://127.0.0.1:9192";
const publicDir = resolve(__dirname, "../public");
const fakeAnswer = [
  "### 接入报价示例",
  "",
  "先设置 **公开报价**，然后填写 `price`。",
  "",
  "1. 先开启同步",
  "2. 核对价格",
  "",
  "- 检查库存",
  "- 检查更新时间",
  "",
  "| 商品 | 套餐 | 单价 | 店铺 | 交付 | 库存 | 保修 | 日期 |",
  "| --- | --- | ---: | --- | --- | --- | --- | --- |",
  "| 示例 A | 月付 | ¥100 | 示例店 | 自助 | 有货 | 30 天 | 12月15日 |",
  "",
  "```json",
  '{"example":"long-long-long-long-long-long-long-long-long-long-long-long-line"}',
  "```",
  "",
  '[站点指引](/guide/) [危险链接](javascript:alert%281%29) <img src=x onerror=window.injected=1>',
].join("\n");
const quote = { name: "示例报价", minPrice: 100, type: "ready", shopName: "示例店", shopUrl: "https://example.invalid/" };
const sources = [{ title: "报价来源示例", url: "/guide/" }];

async function check(browser, admin, width, height, dark) {
  const context = await browser.newContext({ locale:"zh-CN", viewport:{width,height}, hasTouch:width <= 760, reducedMotion:"reduce" });
  try {
    let aiRequests = 0;
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (["/api/ai", "/api/control/ai"].includes(url.pathname)) {
        aiRequests++;
        const { question } = route.request().postDataJSON();
        if (question === "模拟失败") return route.fulfill({ status: 400, json:{ error:"**普通错误**" } });
        return route.fulfill({ json:{ message:fakeAnswer, items:[quote], sources, total:1 } });
      }
      if (url.pathname === "/api/control/session") return route.fulfill({ json:{ authenticated:true } });
      if (url.pathname === "/api/control/rank-shops") return route.fulfill({ json:{ shops:[], total:0 } });
      if (url.pathname === "/api/control/settings") return route.fulfill({ json:{ openStoreUrl:"" } });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json:{ enabled:false, items:[], total:0, page:1 } });
      const relative = ({ "/":"index.html", "/admin/":"admin/index.html" })[url.pathname] ?? url.pathname.slice(1);
      const file = join(publicDir, relative);
      if (!file.startsWith(publicDir + sep) || !statSync(file, { throwIfNoEntry:false })?.isFile()) return route.fulfill({ status:404 });
      return route.fulfill({ path:file, ...(file.endsWith(".mjs") ? { contentType:"text/javascript" } : {}) });
    });

    const page = await context.newPage();
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + (admin ? "/admin/" : "/?mode=tools"));
    if (dark) await page.evaluate(() => document.documentElement.dataset.theme = "dark");
    await page.locator(admin ? (width <= 860 ? "#mobileAdminAiToggle" : "#adminAiToggle") : "#toolsView [data-action=ai]").click();
    const panel = page.locator(admin ? "#adminAiPanel" : "#aiAssistantPanel");
    const input = page.locator(admin ? "#adminAiInput" : "#aiInput");
    await input.fill("**用户原文**");
    await input.press("Enter");
    const answer = panel.locator(".ai-markdown");
    await answer.getByRole("heading", { name:"接入报价示例" }).waitFor();
    assert.equal(await panel.locator(admin ? ".admin-ai-user strong" : ".ai-bubble-user strong").count(), 0);
    assert.equal(await answer.locator("strong").innerText(), "公开报价");
    assert.equal(await answer.locator("p code").innerText(), "price");
    assert.equal(await answer.locator("ol li").count(), 2);
    assert.equal(await answer.locator("ul li").count(), 2);
    assert.equal(await answer.locator("table td").count(), 8);
    assert.equal(await answer.locator("pre code").count(), 1);
    assert.equal(await answer.locator("a").count(), 1);
    assert.equal(await answer.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert(await panel.getByText("示例报价").isVisible());
    assert(await panel.getByRole("link", { name:"报价来源示例" }).isVisible());
    assert.equal(await answer.getByText("示例报价", { exact:true }).count(), 0);
    const table = answer.locator(".ai-markdown-table");
    const layout = await table.evaluate((wrap) => {
      const rect = wrap.getBoundingClientRect();
      const messages = wrap.closest("#aiMessages,#adminAiMessages");
      return { fit: rect.left >= 0 && rect.right <= innerWidth && messages.scrollWidth <= messages.clientWidth + 1,
        hasScroll: wrap.scrollWidth > wrap.clientWidth, overflow: getComputedStyle(wrap).overflowX, tabIndex:wrap.tabIndex };
    });
    assert.equal(layout.fit, true);
    assert.equal(layout.tabIndex, 0, "Wide table needs a keyboard-reachable scroll region");
    if (width === 320) {
      assert.equal(layout.hasScroll, true);
      assert.equal(layout.overflow, "auto");
      await table.focus();
      await page.keyboard.press("End");
      // Scrolling the inner table may be performed by trackpad, keyboard, or touch.
      assert(await table.evaluate((node) => {
        node.scrollLeft = node.scrollWidth - node.clientWidth;
        return node.scrollLeft > 0;
      }));
    }
    if (process.env.AI_MARKDOWN_SHOTS) {
      await panel.locator("[role=log]").evaluate((log) => { log.scrollTop = 0; });
      await panel.screenshot({ path: join(process.env.AI_MARKDOWN_SHOTS, `${admin ? "admin" : "public"}-${width}.png`) });
    }
    await input.fill("模拟失败");
    await input.press("Enter");
    await panel.getByText("**普通错误**", { exact:false }).waitFor();
    assert.equal(await panel.locator(".ai-markdown").count(), 1);
    assert.equal(aiRequests, 2);
    assert.deepEqual(errors, []);
    console.log(`${admin ? "Admin" : "Public"} ${width}px ${dark ? "dark" : "light"} Markdown smoke passed`);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || "msedge" });
  try {
    for (const admin of [true, false]) {
      await check(browser, admin, 1280, 850, false);
      await check(browser, admin, 320, 640, true);
    }
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
