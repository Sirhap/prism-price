/**
 * Browser smoke test. User agents, storage, and native PWA prompts are mocked.
 * With local Edge and Playwright: node scripts/check-pwa-install.cjs
 * No app is installed, and no production endpoint is contacted.
 */
const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join, resolve, sep } = require("node:path");
const { chromium } = require("playwright");
const origin = "http://127.0.0.1:9193";
const pub = resolve(__dirname, "../public");
const key = "ldxp.install-guide.v1";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ipad = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const androidPhone = "Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const androidTablet = androidPhone.replace("; Pixel 7", "; Pixel Tablet").replace(" Mobile", "");
const desktopUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const primary = "[data-install-action=primary]";

async function setup(browser, options = {}) {
  const { ua = iphone, width = 320, height = 640, touch = 5, platform = "iPhone", standalone = false, denied = false, pref, dark = false, english = false } = options;
  const context = await browser.newContext({ userAgent:ua, viewport:{width,height}, hasTouch:touch>0, locale:english ? "en" : "zh-CN", reducedMotion:"reduce" });
  await context.addInitScript(({ touch, platform, standalone, denied, key, pref, dark, english }) => {
    for (const [name, value] of Object.entries({ maxTouchPoints:touch, platform, standalone })) {
      Object.defineProperty(navigator, name, { configurable:true, get:() => value });
    }
    if (denied) {
      for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(window, name, { get() { throw new DOMException("blocked", "SecurityError"); } });
    } else {
      if (pref && !localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(pref));
      if (dark) localStorage.setItem("ldxp_theme", "dark");
      if (english) localStorage.setItem("ldxp_lang", "en");
    }
    window.installCalls = 0;
    window.mockInstallation = (outcome) => {
      const event = new Event("beforeinstallprompt", { cancelable:true });
      event.prompt = async () => { window.installCalls++; };
      event.userChoice = Promise.resolve({ outcome });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
  }, { touch, platform, standalone, denied, key, pref, dark, english });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json:{ enabled:false, items:[], total:0, page:1 } });
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = join(pub, rel);
    if (!file.startsWith(pub + sep) || !statSync(file, { throwIfNoEntry:false })?.isFile()) return route.fulfill({ status:404 });
    // Test the real homepage's asset wiring rather than changing or injecting scripts.
    return route.fulfill({ path:file, ...(file.endsWith(".mjs") ? { contentType:"text/javascript" } : {}) });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(4500);
  await page.goto(origin + "/");
  return { page, dialog:page.locator("#pwaInstallGuide"), async end() { assert.deepEqual(errors, []); await context.close(); } };
}

const focus = (locator) => locator.evaluate(node => node === document.activeElement);
const preferences = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const manually = async page => {
  await page.locator(".ph-menu").click();
  await page.locator('[data-action="install"]').click();
};

(async () => {
  const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const phone = await setup(browser, { dark:true });
    try {
      const { page, dialog } = phone;
      assert.equal(await dialog.isVisible(), false);
      await page.locator(".ph-ai").click();
      await page.locator("#aiAssistantPanel").waitFor();
      await page.waitForTimeout(1800);
      assert.equal(await dialog.isVisible(), false, "Installation must not cover the open AI panel");
      await page.keyboard.press("Escape");
      await dialog.waitFor();
      assert.equal(await dialog.locator("#pwaInstallTitle").textContent(), "添加到主屏幕");
      assert.equal(await dialog.locator("#pwaInstallTagline").textContent(), "像 App 一样快速访问，使用更方便");
      await dialog.locator(primary).click();
      assert.deepEqual(await dialog.locator("#pwaInstallSteps li").allTextContents(), [
        "点击 Safari 的分享按钮。", "选择「添加到主屏幕」。", "如有「作为网页 App 打开」选项，打开它。", "点击「添加」。",
      ]);
      assert.equal(await dialog.locator("#pwaInstallSteps svg").count(), 4);
      assert.equal(await dialog.getByText("已安装棱镜比价。", { exact:true }).count(), 0);
      assert(await dialog.evaluate(node => node.getBoundingClientRect().width <= innerWidth &&
        [...node.querySelectorAll("button")].filter(b => !b.disabled).every(b => b.getBoundingClientRect().height >= 44)));
      if (process.env.PWA_PREVIEW) await dialog.screenshot({ path:process.env.PWA_PREVIEW });
      await page.keyboard.press("Escape");
      const until = (await preferences(page)).until;
      assert(until > Date.now() + (7 * 86400 - 15) * 1000);
      await page.reload();
      await page.waitForTimeout(1650);
      assert.equal(await dialog.isVisible(), false);
      await manually(page);
      await dialog.locator("[data-install-action=never]").click();
      assert(await focus(page.locator(".ph-menu")));
      assert.equal((await preferences(page)).never, true);
      await page.reload();
      await page.waitForTimeout(1650);
      assert.equal(await dialog.isVisible(), false);
      await manually(page);
      assert(await dialog.isVisible());
      console.log("iPhone: Safari 4 steps, dark drawer, focus restore, AI deferral, cooldown and manual opt-out passed");
    } finally { await phone.end(); }

    const largePad = await setup(browser, { ua:ipad, platform:"MacIntel", width:1180, height:800, english:true });
    try {
      const { page, dialog } = largePad;
      await dialog.waitFor();
      assert.equal(await dialog.locator("#pwaInstallTitle").textContent(), "Add to Home Screen");
      await dialog.locator(primary).click();
      assert.equal(await page.locator("#pwaInstallSteps li").count(), 4);
      await dialog.locator("[data-install-action=close]").click();
      await page.locator("#toolsTab").click();
      await page.locator("[data-install-entry]").click();
      assert(await dialog.isVisible());
      console.log("iPad desktop-mode: expansion, English, and Tools entry passed");
    } finally { await largePad.end(); }

    for (const ua of [iphone + " MicroMessenger/8.0.61", androidPhone + " QQ/9.2.0", androidTablet]) {
      const device = await setup(browser, { ua, platform:/Android/.test(ua) ? "Linux arm" : "iPhone", width:400 });
      try {
        const { page, dialog } = device;
        await dialog.waitFor();
        if (/MicroMessenger|QQ\//.test(ua)) {
          assert.equal(await page.evaluate(() => window.mockInstallation("accepted")), false);
          assert.match(await dialog.locator("#pwaInstallStatus").textContent(), /系统浏览器/);
          await dialog.locator(primary).click();
          assert.match(await dialog.locator("#pwaInstallTutorialTitle").textContent(), /系统浏览器/);
        } else {
          assert.equal(await page.evaluate(() => window.mockInstallation("accepted")), true);
          assert.equal(await dialog.locator(primary).textContent(), "立即安装");
          await dialog.locator(primary).click();
          await page.waitForFunction(() => window.installCalls === 1);
          assert.equal(await dialog.getByText("已安装棱镜比价。", { exact:true }).count(), 0);
          assert.notEqual((await preferences(page)).installed, true);
          await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
          assert.equal(await dialog.locator("#pwaInstallStatus").textContent(), "已安装棱镜比价。");
          assert.equal((await preferences(page)).installed, true);
          await page.reload();
          await page.waitForTimeout(1650);
          assert.equal(await dialog.isVisible(), false);
        }
      } finally { await device.end(); }
    }
    console.log("WeChat/QQ system-browser and Android tablet native paths passed");

    for (const option of [
      { ua:desktopUA, touch:0, platform:"MacIntel", width:1280 },
      { standalone:true },
      { denied:true },
    ]) {
      const disabled = await setup(browser, option);
      try {
        const { page, dialog } = disabled;
        await page.waitForTimeout(1650);
        assert.equal(await dialog.isVisible(), false);
        if (option.denied) {
          await manually(page);
          assert(await dialog.isVisible());
        } else {
          assert.equal(await page.evaluate(() => window.mockInstallation("accepted")), false);
        }
      } finally { await disabled.end(); }
    }
    console.log("Desktop, standalone, and denied storage do not auto-open");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
