/**
 * Cold-start asset and first-use interaction regression. No production or model calls.
 * Node with Playwright + Edge; optional HOME_BASELINE_REF compares a committed revision.
 */
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { statSync, readFileSync } = require("node:fs");
const { join, resolve, sep } = require("node:path");
const { gzipSync } = require("node:zlib");
const { chromium } = require("playwright");
const origin = "http://127.0.0.1:9195";
const pub = resolve(__dirname, "../public");
const root = resolve(pub, "..");
const aiFiles = ["/ai-markdown.js", "/ai-stream.js", "/ai-assistant.js"];
const petFiles = ["/kun-pet.js", "/kun-basketball.mjs", "/kun-pet-mobile.png"];
const external = "xframe-work.sirhao.top";

async function fixture(browser, { ref, width = 1280, petHidden = true, holding, fail } = {}) {
  const context = await browser.newContext({ viewport:{ width, height:850 }, reducedMotion:"reduce", locale:"zh-CN" });
  if (petHidden) await context.addInitScript(() => {
    localStorage.setItem("ldxp_kun_hidden","1");
    localStorage.setItem("ldxp_kun_phone_hidden","1");
  });
  const requests = [], sizes = new Map(), errors = [];
  const latest = { calls:0 };
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    requests.push(url);
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/sponsors") return route.fulfill({ json:{ enabled:true, ads:[] } });
    if (url.pathname === "/api/ai") {
      latest.calls++;
      return route.fulfill({ json:{ message:"测试回复 **已接续**" } });
    }
    if (url.pathname === "/api/shops") return route.fulfill({
      json:{ shops:[{ id:"demo-first", shopName:"示例店铺" }, { id:"demo-second", shopName:"另一家店铺" }], total:2, page:1 },
    });
    if (url.pathname.startsWith("/api/")) {
      if (holding && url.pathname === holding.path) await holding.promise;
      return route.fulfill({ json:{ enabled:false, items:[], total:0, page:1 } });
    }
    if (holding && url.pathname === holding.path) await holding.promise;
    if (fail?.delete(url.pathname)) return route.fulfill({ status:503, body:"mock temporary failure" });
    const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = join(pub, pathname);
    if (!file.startsWith(pub + sep)) return route.fulfill({ status:404 });
    if (!ref && !statSync(file, { throwIfNoEntry:false })?.isFile()) return route.fulfill({ status:404 });
    let bytes;
    try {
      bytes = ref ? execFileSync("git", ["show", ref + ":public" + pathname], { cwd:root, stdio:["ignore","pipe","ignore"], maxBuffer:2**21 }) : readFileSync(file);
    } catch { return route.fulfill({ status:404 }); }
    if (/\.m?js$/.test(pathname)) sizes.set(pathname, [bytes.length, gzipSync(bytes, {level:9}).length]);
    const result = { body:bytes };
    const type = { ".html":"text/html; charset=utf-8", ".js":"text/javascript", ".mjs":"text/javascript", ".svg":"image/svg+xml",
      ".png":"image/png", ".css":"text/css", ".webmanifest":"application/manifest+json", ".webp":"image/webp" }[file.slice(file.lastIndexOf("."))];
    if (type) result.contentType = type;
    return route.fulfill(result);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on("pageerror", error => errors.push(error.message));
  return { context, page, requests, latest, sizes, errors };
}
const paths = f => f.requests.map(url => url.pathname);
const count = (f, path) => paths(f).filter(name => name === path).length;
const totals = f => [...f.sizes.values()].reduce((acc, [raw,gzip]) => [acc[0]+1,acc[1]+raw,acc[2]+gzip], [0,0,0]);
async function tools(f) {
  await f.page.goto(origin + "/?mode=tools", { waitUntil:"domcontentloaded" });
  await f.page.locator("#toolsView").waitFor();
  await f.page.locator(".sponsor-nav").waitFor({ state:"attached" });
}
const gate = path => {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { path, promise, release };
};

(async () => {
  const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const holdAi = gate("/ai-stream.js");
    const f = await fixture(browser, { holding:holdAi });
    try {
      await tools(f);
      await f.page.waitForFunction(() => !!window.PrismHome);
      const cold = totals(f);
      console.log("Current desktop Tools (pet collapsed) JS files, bytes, gzip:", cold);
      if (process.env.HOME_BASELINE_REF) {
        const prior = await fixture(browser, { ref:process.env.HOME_BASELINE_REF });
        try {
          await tools(prior);
          const previous = totals(prior);
          console.log("Baseline JS files, bytes, gzip:", previous);
          console.log("Saved JS files, bytes, gzip:", previous.map((n,i) => n - cold[i]));
        } finally { await prior.context.close(); }
      }
      for (const p of [...aiFiles, ...petFiles, "/kun-pet.webp", "/phone.js", "/sponsor-crop.js", "/api/products", "/api/shops"]) {
        assert.equal(count(f,p),0, p + " requested too early");
      }
      assert(!f.requests.some(url => url.hostname === external));
      const ai = f.page.locator("#toolsView [data-action=ai]");
      await ai.press("Enter");
      const input = f.page.locator("#aiInput");
      assert(await input.evaluate(node => node === document.activeElement));
      await input.fill("这条已取消");
      await input.press("Enter");
      assert.equal(f.latest.calls,0);
      await f.page.keyboard.press("Escape");
      holdAi.release();
      await f.page.waitForFunction(() => typeof window.createPrismPublicAi === "function");
      assert.equal(f.latest.calls,0);
      assert(await ai.evaluate(node => node === document.activeElement));
      await ai.press("Enter");
      assert.equal(await input.inputValue(),"这条已取消");
      await input.fill("这是新问题");
      await input.press("Enter");
      await f.page.locator("#aiMessages .ai-markdown strong").waitFor();
      assert.equal(f.latest.calls,1);
      for (const p of aiFiles) assert.equal(count(f,p),1);
      await f.page.keyboard.press("Escape");
      await f.page.setViewportSize({ width:390,height:844 });
      await f.page.locator(".ph-nav").waitFor();
      await f.page.locator('.ph-nav [data-action=shop]').click();
      const first = f.page.locator('button[data-fav-shop=demo-first]');
      await first.waitFor();
      await f.page.locator('button[data-fav-shop=demo-second]').evaluate(node => { node.dataset.reused = "yes"; });
      await first.press("Enter");
      assert.equal(await first.getAttribute("aria-pressed"),"true");
      assert(await first.evaluate(node => node === document.activeElement));
      assert.equal(await f.page.locator('button[data-fav-shop=demo-second]').getAttribute("data-reused"),"yes");
      await f.page.setViewportSize({ width:1280,height:850 });
      await f.page.locator(".ph-nav").waitFor({ state:"detached" });
      await f.page.setViewportSize({ width:390,height:844 });
      await f.page.locator(".ph-nav").waitFor();
      assert.equal(count(f,"/phone.js"),1);
      await f.page.locator(".ph-menu").click();
      await f.page.locator('.ph-sheet [data-action=pet]').click();
      await f.page.locator("#kunPet").waitFor();
      await f.page.locator("#kun-mobile-art").waitFor();
      assert.equal(count(f, "/kun-pet.webp"), 0);
      for (const p of petFiles) assert.equal(count(f,p),1);
      assert.deepEqual(f.errors,[]);
      console.log("Desktop isolation, first AI click/input, cancellation, rotation, single-card update and explicit pet restore passed");
    } finally {
      holdAi.release();
      await f.context.close();
    }

    const fail = new Set(["/ai-stream.js","/sponsor-crop.js"]);
    const recovery = await fixture(browser, { fail });
    try {
      await tools(recovery);
      const { page:p } = recovery;
      await p.locator("#toolsView [data-action=ai]").click();
      await p.locator("#aiBootStatus").getByText("助手未能加载", { exact:false }).waitFor();
      await p.locator("#aiInput").fill("明确重试");
      await p.locator("#aiInput").press("Enter");
      await p.locator("#aiMessages .ai-markdown strong").waitFor();
      assert.equal(count(recovery,"/ai-stream.js"),2);
      assert.equal(count(recovery,"/ai-assistant.js"),1);
      assert.equal(count(recovery,"/ai-markdown.js"),1);
      assert.equal(recovery.latest.calls,1);
      await p.keyboard.press("Escape");
      await p.locator("#productTab").click();
      await p.locator(".sponsor-nav").click();
      await p.locator('#sponsorForm [value=fixed]').check();
      await p.locator('#sponsorForm input[type=file]').setInputFiles(join(pub,"apple-touch-icon.png"));
      await p.locator("#sponsorResult").getByText("裁剪工具暂未加载", { exact:false }).waitFor();
      assert(await p.locator("#sponsorPreview img").isVisible());
      await p.locator("#sponsorOpenCrop").click();
      await p.locator("#sponsorCropEditor").waitFor();
      await p.locator("#sponsorCropCancel").click();
      assert(await p.locator("#sponsorPreview img").isVisible());
      assert.equal(count(recovery,"/sponsor-crop.js"),2);
      assert.deepEqual(recovery.errors,[]);
      console.log("Manual script retry, original image preservation and actual lazy crop passed");
    } finally { await recovery.context.close(); }

    const waitProducts = gate("/api/products");
    const showcase = await fixture(browser, { petHidden:false, holding:waitProducts });
    try {
      const { page:p } = showcase;
      await p.goto(origin + "/", { waitUntil:"domcontentloaded" });
      assert(await p.locator("#productView[aria-busy=true]").isVisible());
      assert.equal(count(showcase,"/kun-pet.js"),0);
      waitProducts.release();
      await p.locator("#kunPet").waitFor();
      await p.waitForFunction(() => document.querySelector("#kun-art").hasAttribute("href"));
      assert.equal(count(showcase,"/kun-pet.js"),1);
      assert.deepEqual(showcase.errors,[]);
      console.log("Default pet appears after first data render");
    } finally { waitProducts.release(); await showcase.context.close(); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
