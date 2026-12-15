/**
 * Real local HTTP streaming. The test decides when the server can write the
 * next event, proving that the browser paints real deltas before completion.
 * Requires Playwright and local Edge: node scripts/check-ai-stream.cjs
 */
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { createReadStream, statSync } = require("node:fs");
const { extname, join, resolve, sep } = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { chromium } = require("playwright");
const publicDir = resolve(__dirname, "../public");
const sessions = new Map();
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const table = "\n\n| 商品 | 套餐 | 单价 | 店铺 | 交付 | 库存 | 保修 | 日期 |\n| --- | --- | ---: | --- | --- | --- | --- | --- |\n| 示例 | 月付 | ¥22 | 示例店 | 自助 | 有货 | 30天 | 今日 |";
const event = (name, data) => `event: ${name}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
const json = (res, data, code = 200) => {
  res.writeHead(code, { "Content-Type":"application/json" });
  res.end(JSON.stringify(data));
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/api/ai" || url.pathname === "/api/control/ai") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    const isLegacy = payload.question.endsWith("兼容");
    const sid = `${url.pathname} ${payload.question}`;
    const stream = { payload, closed:false, accept:req.headers.accept };
    sessions.set(sid, stream);
    if (isLegacy) return json(res, { message:"兼容 JSON 回答" });
    res.writeHead(200, { "Content-Type":"text/event-stream; charset=utf-8", "Cache-Control":"no-store" });
    res.flushHeaders();
    res.on("close", () => { stream.closed = true; });
    stream.send = (name, data) => res.write(event(name, data));
    stream.end = () => res.end();
    res.write(": health check\r\n\r\n");
    stream.send("phase", { phase:"model" });
    if (payload.question.endsWith("分片")) {
      // An actual split inside the first CJK character, not split JS strings.
      const bytes = Buffer.from(event("delta", { text:"首段 **真实流**" }));
      const split = bytes.indexOf(Buffer.from("首")) + 1;
      res.write(bytes.subarray(0, split));
      await sleep(35);
      if (stream.closed) return;
      res.write(bytes.subarray(split));
      stream.send("tool_call", { text:"私有工具参数绝不显示" });
    } else if (payload.question.endsWith("中断")) {
      stream.send("delta", { text:"需要保留的部分回答" });
    } else if (payload.question.endsWith("取消")) {
      stream.send("delta", { text:"待取消的回答" });
    } else {
      res.end(event("done", { message:"新回合答复", context:null }));
    }
    return;
  }
  if (url.pathname === "/api/control/session") return json(res, { authenticated:true });
  if (url.pathname === "/api/control/rank-shops") return json(res, { shops:[], total:0 });
  if (url.pathname === "/api/control/settings") return json(res, { openStoreUrl:"" });
  if (url.pathname.startsWith("/api/control/")) return json(res, {});
  if (url.pathname.startsWith("/api/")) return json(res, { enabled:false, items:[], total:0, page:1 });
  const relative = ({ "/":"index.html", "/admin/":"admin/index.html" })[url.pathname] ?? url.pathname.slice(1);
  const file = join(publicDir, relative);
  if (!file.startsWith(publicDir + sep) || !statSync(file, { throwIfNoEntry:false })?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type":mime[extname(file)] || "application/octet-stream" });
  createReadStream(file).pipe(res);
});

async function check(browser, origin, admin, width) {
  const context = await browser.newContext({
    locale:"zh-CN", viewport:{ width, height:740 }, hasTouch:width < 760, reducedMotion:"reduce",
  });
  try {
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.goto(`${origin}${admin ? "/admin/" : "/?mode=tools"}`);
    if (width < 760) await page.evaluate(() => document.documentElement.dataset.theme = "dark");
    await page.locator(admin ? (width <= 860 ? "#mobileAdminAiToggle" : "#adminAiToggle") : "#toolsView [data-action=ai]").click();
    const panel = page.locator(admin ? "#adminAiPanel" : "#aiAssistantPanel");
    const log = panel.getByRole("log");
    const input = panel.locator("input");
    const base = (admin ? "/api/control/ai" : "/api/ai") + " " + width;
    const turn = (x) => sessions.get(base + x);
    const ask = async (x) => { await input.fill(width + x); await input.press("Enter"); };
    const see = (text) => log.getByText(text, { exact:false }).last().waitFor();
    const card = () => log.locator(admin ? ".admin-ai-item" : ".ai-product-card");

    await ask("分片");
    await see("首段");
    const session = turn("分片");
    assert.match(session.accept, /text\/event-stream/);
    assert.equal(session.closed, false, "First CJK text must render before server closes");
    assert.equal(await log.locator(".ai-markdown").count(), 1);
    assert.equal(await log.getByText("私有工具参数绝不显示").count(), 0);
    assert.equal(await card().count(), 0);
    session.send("delta", { text:table });
    await log.locator("table").waitFor();
    const scroll = log.locator(".ai-markdown-table");
    assert.equal(await scroll.count(), 1);
    if (width < 760) {
      assert(await scroll.evaluate(node => node.scrollWidth > node.clientWidth && node.getBoundingClientRect().right <= innerWidth));
    }
    session.send("phase", { phase:"verify" });
    await see("正在核对结果");
    session.send("done", {
      message:"**这是核验后的终稿**" + table,
      items:[{ name:"核验卡片", minPrice:22, shopUrl:"https://example.invalid/" }],
      sources:[
        { title:"核验来源", url:"/guide/" },
        { title:"非同源", url:"//example.invalid/" },
        { title:"反斜杠跳转", url:"/\\example.invalid/" },
        { title:"归一化跨站", url:"/folder/..//example.invalid/" },
      ],
      apiUrl:"//example.invalid/",
      total:1,
      context:"mock-token",
    });
    await see("核验后的终稿");
    assert.equal(await log.getByText("首段", { exact:false }).count(), 0);
    assert.equal(await log.locator(".ai-markdown").count(), 1);
    assert.equal(await card().count(), 1);
    assert.equal(await log.getByRole("link", { name:"核验来源" }).count(), 1);
    assert.equal(await log.getByRole("link", { name:/非同源|反斜杠跳转|归一化跨站|查看完整数据结果/ }).count(), 0);
    assert.equal(await log.locator(".ai-products + .ai-action,.admin-ai-action").count(), 0);
    assert.equal(await log.getByRole("region", { name:/表格/ }).count(), 1);

    await ask("中断");
    await see("需要保留的部分回答");
    turn("中断").send("error", { error:"模拟中断" });
    turn("中断").end();
    await see("回复中断");
    await see("需要保留的部分回答");
    assert.equal(await card().count(), 1);
    assert.equal(await log.getByText(width + "中断", { exact:false }).count(), 1);
    assert.equal(await log.getByRole("button", { name:"重试" }).count(), 1);

    await ask("取消");
    await see("待取消的回答");
    const cancelled = turn("取消");
    assert.equal(cancelled.closed, false);
    await panel.getByRole("button", { name:"新对话" }).click();
    for (let i=0; i<60 && !cancelled.closed; i++) await sleep(20);
    assert.equal(cancelled.closed, true, "New chat must cancel the HTTP response body");
    assert.equal(await log.getByText("待取消的回答", { exact:false }).count(), 0);
    assert(await input.evaluate(node => node === document.activeElement));
    // Deliberately attempt to finish the old turn after disconnect.
    cancelled.send("done", { message:"旧请求迟到结果" });
    cancelled.end();
    await ask("新问题");
    await see("新回合答复");
    assert.equal(await log.getByText("旧请求迟到结果").count(), 0);
    assert.equal(turn("新问题").payload.context, undefined);
    assert.equal(turn("新问题").payload.history, undefined);

    await ask("兼容");
    await see("兼容 JSON 回答");
    assert.equal(await log.getByText("新回合答复", { exact:false }).count(), 1);
    assert.deepEqual(errors, []);
    console.log(`${admin ? "Admin" : "Public"} ${width}px streaming passed`);
  } finally {
    await context.close();
  }
}

(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  try {
    const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || "msedge" });
    try {
      for (const admin of [false, true]) {
        for (const width of [1280, 320]) await check(browser, origin, admin, width);
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
})().catch(err => { console.error(err); process.exitCode=1; });
