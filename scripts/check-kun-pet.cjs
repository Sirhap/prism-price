/** Offline rendering regression. Optional KUN_ENGINE=webkit for Safari engine coverage. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { extname, join, resolve, sep } = require("node:path");
const { chromium, webkit } = require("playwright");

const origin = "http://127.0.0.1:9107";
const publicDir = resolve(__dirname, "../public");
const files = ["/kun-pet.js", "/kun-basketball.mjs", "/kun-pet.webp"];
const phoneKey = "ldxp_kun_phone_hidden";
const desktopKey = "ldxp_kun_hidden";
const wait = () => { let resolve; const promise = new Promise(fn => { resolve = fn; }); return { promise, resolve }; };

async function fixture(browser, { photoGate, failPhoto = false, collapsed = false, width = 320, height = 568, mobile = true, csp = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: "zh-CN", reducedMotion: "reduce",
  });
  await context.addInitScript(key => {
    Object.defineProperty(navigator, "standalone", { value: true });
    if (key) localStorage.setItem(key, "1");
  }, collapsed ? phoneKey : null);
  const requests = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    // WebKit routes local blob reads; they are not outgoing HTTP requests.
    if (url.protocol === "blob:" && url.origin === origin) return route.continue();
    if (url.origin !== origin) return route.abort();
    requests.push(url.pathname);
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { items: [], shops: [], ads: [], total: 0 } });
    if (url.pathname === "/kun-pet.webp") {
      if (failPhoto) { failPhoto = false; return route.fulfill({ status: 503, body: "temporary failure" }); }
      if (photoGate) { const { started, release } = photoGate; started.resolve(); return release.promise.then(() => file(route, url)); }
    }
    return file(route, url, csp);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  return { context, page, requests, errors };
}

function file(route, url, csp) {
  const path = join(publicDir, url.pathname === "/" ? "/index.html" : url.pathname);
  if (!path.startsWith(publicDir + sep)) return route.fulfill({ status: 404 });
  const contentType = {
    ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml",
    ".css": "text/css", ".webp": "image/webp", ".png": "image/png",
  }[extname(path)];
  const headers = csp && url.pathname === "/" ? { "Content-Security-Policy": "img-src 'self' data:; connect-src 'self'" } : undefined;
  try { return route.fulfill({ body: readFileSync(path), contentType, headers }); }
  catch { return route.fulfill({ status: 404 }); }
}

async function state(page) {
  return page.evaluate(() => {
    const pet = document.querySelector("#kunPet");
    const { left, right, width } = pet.getBoundingClientRect();
    const nav = document.querySelector(".ph-nav");
    const css = nav ? getComputedStyle(nav) : null;
    return { left, right, width, viewport: innerWidth, leftSlot: css?.paddingLeft, rightSlot: css?.paddingRight };
  });
}

async function assertArtPainted(page) {
  const shot = await page.locator("#kunPet .kun-play").screenshot();
  const pixels = await page.evaluate(async src => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, img.width, img.height).data;
    let goldPixels = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i] > 200 && rgba[i+1] > 115 && rgba[i+2] < 125) goldPixels++;
    }
    return goldPixels;
  }, "data:image/png;base64," + shot.toString("base64"));
  assert(pixels > 20, "character was displayed without its colored SVG layers");
}

async function assertSwipeFits(page, direction) {
  await page.evaluate(dir => {
    document.body.style.minHeight = "200vh";
    window.scrollTo(0, dir === "up" ? 0 : 110);
  }, direction);
  await page.waitForFunction(() => document.querySelector("#kunPet").classList.contains("is-scrolling"));
  const { left, right, width, viewport } = await state(page);
  assert(left >= 0 && right <= viewport && width > 25, "part of pet scrolled offscreen");
  await page.waitForFunction(() => !document.querySelector("#kunPet").classList.contains("is-scrolling"));
}

async function openTools(page) { await page.goto(origin + "/?mode=tools", { waitUntil: "domcontentloaded" }); }

(async () => {
  const browser = process.env.KUN_ENGINE === "webkit"
    ? await webkit.launch() : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const photoGate = { started: wait(), release: wait() };
    const first = await fixture(browser, { photoGate });
    try {
      const { page } = first;
      const artRequested = page.waitForRequest(request => new URL(request.url()).pathname === "/kun-pet.webp");
      await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
      await page.locator(".ph-nav").waitFor();
      await artRequested;
      await photoGate.started.promise;
      await page.waitForFunction(() => !!window.prismPetLoaded);
      assert.equal(await page.locator("#kunPet").isVisible(), false, "pet exposed before its artwork");
      assert.equal((await state(page)).leftSlot, "0px", "empty pet claimed nav width");
      // If the user turns it off during a slow load, its later completion does not bring it back.
      await page.locator(".ph-menu").click();
      await page.locator('.ph-sheet [data-action="pet"]').click();
      assert.equal(await page.evaluate(key => localStorage.getItem(key), phoneKey), "1");
      photoGate.release.resolve();
      await page.waitForFunction(() => !!window.prismPetLoaded);
      assert.equal(await page.locator("#kunPet").isVisible(), false);
      await page.locator('.ph-nav [data-action="tools"]').click();
      await page.locator("#toolsView").waitFor();
      assert.equal(await page.locator("#kunPet").isVisible(), false);
      await page.locator('.ph-nav [data-action="product"]').click();
      await page.locator(".ph-menu").click();
      await page.locator('.ph-sheet [data-action="pet"]').click();
      await page.locator("#kunPet").waitFor();
      await assertArtPainted(page);
      assert.equal((await state(page)).leftSlot, "62px");
      await assertSwipeFits(page, "down");
      const start = await page.locator("#kunPet .kun-play").boundingBox();
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(307, start.y + start.height / 2, { steps: 8 });
      await page.mouse.up();
      await page.waitForFunction(() => document.querySelector("#kunPet").classList.contains("is-docked-right"));
      assert.equal((await state(page)).rightSlot, "62px");
      await assertSwipeFits(page, "up");
      await page.locator(".ph-ai").click();
      await page.locator("#kunPet").waitFor({ state: "hidden" });
      await page.locator("#aiAssistantClose").click();
      await page.locator("#kunPet").waitFor();
      await page.setViewportSize({ width: 812, height: 375 });
      await page.locator(".ph-nav").waitFor();
      await page.locator("#kunPet").waitFor();
      await assertSwipeFits(page, "down");
      for (const url of files) assert.equal(first.requests.filter(p => p === url).length, 1, url);
      assert.deepEqual(first.errors, []);
      console.log("Delayed art, mid-load hide/restoration, painted layers, left/right swipe, AI and orientation passed.");
    } finally { photoGate.release.resolve(); await first.context.close(); }

    const hidden = await fixture(browser, { collapsed: true, failPhoto: true, width: 390, height: 844 });
    try {
      const { page } = hidden;
      await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
      await page.locator(".ph-menu").waitFor();
      for (const url of files) assert(!hidden.requests.includes(url), url);
      await page.locator(".ph-menu").click();
      const option = page.locator('.ph-sheet [data-action="pet"]');
      assert.equal(await option.getAttribute("aria-checked"), "false");
      const failure = page.waitForResponse(response => new URL(response.url()).pathname === "/kun-pet.webp" && response.status() === 503);
      await option.click();
      await failure;
      await page.waitForFunction(() => window.prismPetLoaded && performance.getEntriesByName(location.origin + "/kun-pet.webp?v=1").length);
      assert.equal(await page.locator("#kun-art").getAttribute("href"), null);
      assert.equal(await page.locator("#kunPet").isVisible(), false);
      assert.equal((await state(page)).leftSlot, "0px");
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await page.locator("#kunPet").waitFor();
      await assertArtPainted(page);
      assert.equal(hidden.requests.filter(p => p === "/kun-pet.webp").length, 2);
      assert.deepEqual(hidden.errors, []);
      console.log("Collapsed pet downloads nothing; failed art leaves no gap and reconnect restores it.");
    } finally { await hidden.context.close(); }

    const restricted = await fixture(browser, { csp: true, width: 390, height: 844 });
    try {
      await openTools(restricted.page);
      await restricted.page.locator("#kunPet").waitFor();
      await assertArtPainted(restricted.page);
      const src = await restricted.page.locator("#kun-art").getAttribute("href");
      assert(src?.startsWith(origin + "/kun-pet.webp"), "same-origin fallback did not respect img-src");
      assert.deepEqual(restricted.errors, []);
      console.log("Strict image CSP falls back to the same-origin artwork before showing the pet.");
    } finally { await restricted.context.close(); }

    const larger = await fixture(browser, { width: 820, height: 1180 });
    try {
      const { page } = larger;
      await page.addInitScript(key => localStorage.setItem(key, "1"), desktopKey);
      await openTools(page);
      assert.equal(await page.locator(".ph-nav").count(), 0);
      assert.equal(await page.locator("#kunPet").isVisible(), false);
      await page.setViewportSize({ width: 760, height: 1024 });
      await page.locator(".ph-nav").waitFor();
      await page.locator("#kunPet").waitFor();
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.locator(".ph-nav").waitFor({ state: "detached" });
      await page.locator("#kunPet").waitFor({ state: "hidden" });
      assert.deepEqual(larger.errors, []);
      console.log("Tablet/desktop and phone keep independent visibility preferences.");
    } finally { await larger.context.close(); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
