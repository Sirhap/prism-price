/**
 * Browser regression for the AI panel. Every request is mocked or served
 * from this checkout, so no site, database, or live model is contacted.
 * With Playwright and Edge installed: node scripts/check-ai-chat.cjs
 */
const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

const origin = "http://127.0.0.1:9191";
const publicDir = resolve(__dirname, "../public");
const mockContext = "server-signed-opaque-example";
const quote = { name: "Claude 月付示例", minPrice: 28, type: "ready", duration: "month", shopUrl: "https://example.invalid/" };

async function check(context, mobile) {
  const requests = [];
  let releaseLate;
  let failures = 0;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/ai") {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (body.question === "模拟慢请求") await new Promise((done) => { releaseLate = done; });
      if (body.question === "模拟失败" && !failures++) return route.fulfill({ status: 503, json: { error: "网关暂不可用" } });
      const replies = {
        "你好": { type: "qa", message: "你好！有什么想比价的？" },
        "找 Claude": { type: "compare", message: "找到了报价", context: mockContext, items: [quote] },
        "月付的呢": { type: "compare", message: "这些是月付报价", items: [quote] },
        "给我写天气预报": { type: "out_of_scope", message: "我只能帮助比价和查询店铺。" },
        "换话题": { type: "qa", message: "已切换", context: null },
        "模拟慢请求": { type: "qa", message: "不要回填上一轮", context: "stale" },
      };
      return route.fulfill({ json: replies[body.question] || { type: "qa", message: `收到：${body.question}` } });
    }
    if (url.pathname.startsWith("/api/")) {
      return route.fulfill({ json: { enabled: false, items: [], total: 0, page: 1, facets: { groups: {}, options: {}, prices: {} } } });
    }
    const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = join(publicDir, relative);
    if (!file.startsWith(publicDir + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ status: 404 });
    return route.fulfill({ path: file, ...(file.endsWith(".mjs") ? { contentType: "text/javascript" } : {}) });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  // Deliberately simulate a transport that resolves after its signal is aborted.
  // The real fetch is abortable, but the UI must also reject stale responses.
  await page.addInitScript(() => {
    const nativeFetch = window.fetch;
    window.fetch = (url, options) => nativeFetch(url,
      options?.body?.includes?.("模拟慢请求") ? { ...options, signal: undefined } : options);
  });
  await page.goto(origin + "/?mode=tools&lang=zh");
  const input = page.locator("#aiInput");
  const log = page.locator("#aiMessages");
  const opener = page.locator('#toolsView [data-action="ai"]');
  const send = page.locator("#aiSend");
  const clear = page.locator("#aiNewChat");
  const submit = async (text) => {
    await input.fill(text);
    await input.press("Enter");
  };
  const answer = async (text) => {
    await log.getByText(text, { exact: false }).last().waitFor();
  };
  const focus = (locator) => locator.evaluate((node) => node === document.activeElement);
  await opener.click();
  assert(await focus(input));

  await submit("你好");
  await answer("有什么想比价的");
  assert.deepEqual(requests[0], { question: "你好" });
  await submit("找 Claude");
  await answer("找到了报价");
  await submit("月付的呢");
  await answer("这些是月付报价");
  assert.deepEqual(requests[2], { question: "月付的呢", history: ["你好", "找 Claude"], context: mockContext });
  assert.equal(await log.getByRole("link", { name: /Claude 月付示例/ }).count(), 2);
  await submit("给我写天气预报");
  await answer("我只能帮助比价");
  await submit("还在吗");
  await answer("收到：还在吗");
  assert.equal(requests.at(-1).context, mockContext, "Omitted context must not discard the previous receipt");

  await page.keyboard.press("Escape");
  assert(await focus(opener));
  await opener.click();
  await answer("这些是月付报价");
  if (mobile) {
    const layout = await page.locator("#aiAssistantPanel").evaluate((panel) => {
      const rect = panel.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 &&
        panel.scrollWidth <= panel.clientWidth + 1 &&
        document.querySelector("#aiInput").getBoundingClientRect().bottom <= innerHeight;
    });
    assert.equal(layout, true, "Conversation and composer must fit a small mobile screen");
  }
  assert.equal(requests.length, 5, "Closing/reopening must not request an automatic follow-up");

  for (let n = 0; n < 19; n++) {
    await submit(`追加预算 ${n}`);
    await answer(`收到：追加预算 ${n}`);
  }
  assert.equal(requests.at(-1).history.length, 16);
  assert.match(requests.at(-1).history[0], /追加预算 2$/);
  assert.equal(await log.locator(".ai-bubble-user").count(), 24);
  assert.equal(await log.getByRole("link", { name: /Claude 月付示例/ }).count(), 2);

  await submit("换话题");
  await answer("已切换");
  await submit("模拟失败");
  await answer("网关暂不可用");
  assert.equal(requests.at(-1).context, undefined);
  assert.equal(requests.at(-1).history, undefined);
  await log.getByRole("button", { name: "重试" }).click();
  await answer("收到：模拟失败");
  assert.equal(await log.locator(".ai-bubble-user").filter({ hasText: "模拟失败" }).count(), 1);

  await submit("模拟慢请求");
  await input.fill("还没提交的草稿");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "还没提交的草稿");
  assert.equal(await send.isDisabled(), true);
  await clear.press("Enter");
  assert(await focus(input));
  assert.equal(await log.locator(".ai-bubble").count(), 1);
  await submit("新的一轮");
  await answer("收到：新的一轮");
  assert.deepEqual(requests.at(-1), { question: "新的一轮" });
  const completed = page.waitForResponse((response) => response.url().endsWith("/api/ai"));
  releaseLate();
  await completed;
  await page.waitForFunction(() => document.querySelector("#aiSend").disabled === false);
  assert.equal(await log.locator(".ai-bubble").count(), 3);
  assert.equal(await log.getByText("不要回填上一轮", { exact: false }).count(), 0);

  await page.reload();
  await opener.click();
  assert.equal(await log.locator(".ai-bubble").count(), 1, "Reload should not restore a stored transcript");
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    for (const mobile of [false, true]) {
      const context = await browser.newContext({
        locale: "zh-CN", viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 840 },
        hasTouch: mobile, reducedMotion: "reduce",
      });
      try {
        await check(context, mobile);
        console.log(`AI chat verified on ${mobile ? "mobile" : "desktop"}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
