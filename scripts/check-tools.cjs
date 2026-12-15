/**
 * Browser smoke test for the real Tools page using local fixture responses.
 * With Playwright and Edge installed: node scripts/check-tools.cjs
 */
const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join, resolve, sep } = require("node:path");
const { chromium } = require("playwright");
const origin = "http://127.0.0.1:9194";
const external = "https://xframe-work.sirhao.top/";
const directory = resolve(__dirname, "../public");

async function verify(browser, width, language, dark) {
  const mobile = width <= 760;
  const context = await browser.newContext({
    viewport: { width, height:mobile ? 844 : 900 },
    locale: language, hasTouch:mobile, reducedMotion:"reduce",
  });
  const externalRequests = [], apiRequests = [];
  try {
    await context.addInitScript(({ language, dark }) => {
      localStorage.setItem("ldxp_lang", language === "en" ? "en" : "zh");
      if (dark) localStorage.setItem("ldxp_theme", "dark");
    }, { language, dark });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === new URL(external).origin) {
        externalRequests.push(url.href);
        return route.fulfill({ contentType:"text/html", body:"External target fixture only" });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/")) {
        apiRequests.push(url.pathname);
        return route.fulfill({ json:{ enabled:false, items:[], total:0, page:1 } });
      }
      const path = join(directory, url.pathname === "/" ? "index.html" : url.pathname.slice(1));
      if (!path.startsWith(directory + sep) || !statSync(path, { throwIfNoEntry:false })?.isFile()) return route.fulfill({ status:404 });
      return route.fulfill({ path, ...(path.endsWith(".mjs") ? { contentType:"text/javascript" } : {}) });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(4500);
    await page.goto(origin + "/?mode=tools");
    const panel = page.locator("#toolsView");
    const workbench = panel.getByRole("link", { name:/X-Frame-Work/ });
    const ai = panel.getByRole("button", { name:language === "en" ? /Ask AI/ : /AI 帮找/ });
    await panel.waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll("#toolsView img")].every(img => img.complete && img.naturalWidth > 0));
    assert.equal(await panel.locator(".tool-item").count(), 2);
    assert.equal(await panel.locator(".tool-flow li").count(), 3);
    assert.match(await panel.locator(".tool-tags").innerText(), /PNG/);
    assert.match(await panel.locator(".tool-tags").innerText(), language === "en" ? /Sprite sheet/ : /精灵图/);
    assert.equal(await workbench.getAttribute("href"), external);
    assert.equal(await workbench.getAttribute("rel"), "noopener noreferrer");
    assert(await panel.evaluate((node) => [...node.querySelectorAll(".tool-item,.tool-copy,.tool-footer,.tool-art")].every(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1)));
    assert((await workbench.boundingBox()).height >= 44);
    assert((await ai.boundingBox()).height >= 44);
    if (process.env.TOOLS_PREVIEW_DIR && language !== "en" && (width === 1280 || width === 390)) {
      await page.screenshot({ path:join(process.env.TOOLS_PREVIEW_DIR, `prism-tools-${width}.png`) });
    }
    await ai.press("Enter");
    await page.locator("#aiInput").waitFor();
    assert(await page.locator("#aiInput").evaluate(node => node === document.activeElement));
    await page.keyboard.press("Escape");
    assert(await ai.evaluate(node => node === document.activeElement));
    assert.equal(externalRequests.length, 0, "External tool should not be contacted before activation");
    assert(!apiRequests.includes("/api/ai"), "Opening the assistant does not send an AI request");
    const [popup] = await Promise.all([context.waitForEvent("page"), workbench.press("Enter")]);
    await popup.waitForLoadState();
    assert.deepEqual(externalRequests, [external]);
    assert(await popup.evaluate(() => opener === null && document.referrer === ""));
    await popup.close();
    if (!mobile) {
      await page.locator("#toolsTab").press("Home");
      assert(await page.locator("#productTab").evaluate(node => node === document.activeElement));
      await page.keyboard.press("Enter");
      assert(await page.locator("#searchForm").isVisible());
    } else {
      await page.locator('.ph-nav [data-action="shop"]').click();
      assert(await page.locator("#shopView").isVisible());
    }
    assert.deepEqual(errors, []);
    console.log(`Tools ${width}px ${language} ${dark ? "dark" : "light"} passed`);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    for (const args of [[1280,"zh-CN",false],[390,"zh-CN",true],[320,"en",true],[1041,"en",false]]) await verify(browser, ...args);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
