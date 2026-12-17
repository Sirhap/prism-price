/** Offline rendering regression. Optional KUN_ENGINE=webkit for Safari engine coverage. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { extname, join, resolve, sep } = require("node:path");
const { chromium, webkit } = require("playwright");

const origin = "http://127.0.0.1:9107";
const publicDir = resolve(__dirname, "../public");
const mobileArt = "/kun-pet-mobile.png";
const desktopArt = "/kun-pet.webp";
const rearArt = "/kun-pet-mobile-back.svg";
const files = ["/kun-pet.js", "/kun-basketball.mjs", mobileArt];
const phoneKey = "ldxp_kun_phone_hidden";
const desktopKey = "ldxp_kun_hidden";
const wait = () => { let resolve; const promise = new Promise(fn => { resolve = fn; }); return { promise, resolve }; };

async function fixture(browser, { photoGate, failPhoto = false, collapsed = false, width = 320, height = 568, mobile = true, csp = false, dark = false, reducedMotion = "reduce", rearGate } = {}) {
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: "zh-CN", reducedMotion,
  });
  await context.addInitScript(({ key, dark }) => {
    if (dark) localStorage.setItem("ldxp_theme", "dark");
    Object.defineProperty(navigator, "standalone", { value: true });
    if (key) localStorage.setItem(key, "1");
  }, { key: collapsed ? phoneKey : null, dark });
  const requests = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    // WebKit routes local blob reads; they are not outgoing HTTP requests.
    if (url.protocol === "blob:" && url.origin === origin) return route.continue();
    if (url.origin !== origin) return route.abort();
    requests.push(url.pathname);
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { items: [], shops: [], ads: [], total: 0 } });
    if (url.pathname === mobileArt) {
      if (failPhoto) { failPhoto = false; return route.fulfill({ status: 503, body: "temporary failure" }); }
      if (photoGate) { const { started, release } = photoGate; started.resolve(); return release.promise.then(() => file(route, url)); }
    }
    if (url.pathname === rearArt && rearGate) {
      rearGate.started.resolve();
      return rearGate.release.promise.then(() => file(route, url));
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
  const art = page.locator("#kun-mobile-art");
  assert(await art.isVisible(), "mobile idle body must use the standalone raster");
  const svg = page.locator("#kunPet .kun-play svg");
  if (await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    assert(!(await svg.isVisible()), "reduced motion must keep the full standalone image");
  } else {
    await svg.waitFor();
    assert.equal(await svg.locator(".kun-baby").evaluate(node => getComputedStyle(node).animationName), "kun-peek");
  }
  // WebKit can report the element visible before the async raster reaches
  // the compositor. Use the decoded image and a paint turn for both snapshots.
  await art.evaluate(async img => {
    await img.decode();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const rect = await art.boundingBox();
  assert(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= (await state(page)).viewport,
    "sprite extends outside the viewport");
  const pixels = await petPixels(page, rect);
  assert(pixels.first <= .10 && pixels.last >= .88, "clipped silhouette: " + JSON.stringify(pixels));
  assert(pixels.coverage.every(n => n >= .20), "missing pet section: " + JSON.stringify(pixels));
  assert(pixels.color[0] > .08 && pixels.color[1] > .12, "missing gold head/face: " + JSON.stringify(pixels));
}

async function petPixels(page, rect) {
  // Compare to the same navigation background with the pet art switched off.
  // Require a colored head, packed body, and feet near the original silhouette limits.
  const clip = { x: Math.ceil(rect.x), y: Math.ceil(rect.y), width: Math.floor(rect.width) - 1, height: Math.floor(rect.height) - 1 };
  const shown = await page.screenshot({ clip, scale: "css" });
  const bg = await page.screenshot({ clip, scale: "css", style: "#kunPet .kun-play { visibility: hidden !important }" });
  return page.evaluate(async ({ shown, bg }) => {
    async function data(base64) {
      const img = new Image();
      img.src = "data:image/png;base64," + base64;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, img.width, img.height);
    }
    const before = await data(bg);
    const after = await data(shown);
    const { width, height } = after;
    const bands = [0, 0, 0, 0];
    const rows = Array(height).fill(0);
    const buckets = [0, 0, 0, 0];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const [r, g, b] = after.data.subarray(at, at + 3);
      const diff = Math.max(...[r, g, b].map((n, i) => Math.abs(n - before.data[at+i])));
      const band = Math.min(3, Math.floor(y / height * 4));
      if (diff > 46) {
        bands[band]++;
        rows[y]++;
        if (r > 180 && g > 90 && r - b > 70) buckets[band]++;
      }
    }
    return {
      coverage: bands.map(n => n / (width * height / 4)),
      color: buckets.map(n => n / (width * height / 4)),
      first: rows.findIndex(n => n >= 3) / height,
      last: rows.findLastIndex(n => n >= 3) / height,
    };
  }, { shown: shown.toString("base64"), bg: bg.toString("base64") });
}

async function assertMobileShoulderAndDance(page) {
  await dockRight(page);
  const play = page.locator("#kunPet .kun-play");
  await play.tap();
  const shoulder = page.locator('#kunPet[data-hoops="shoulder"]');
  const arm = shoulder.locator("#kun-right-arm");
  await arm.waitFor();
  const start = await arm.getAttribute("d");
  await page.waitForFunction(before => {
    const pet = document.querySelector('#kunPet[data-hoops="shoulder"]');
    return pet && pet.querySelector("#kun-right-arm").getAttribute("d") !== before &&
      Number(pet.querySelector(".kun-accent").getAttribute("opacity")) > .2;
  }, start);
  // Docking on the right should reverse shots only. A mirrored ball would jump sides on reset.
  const [figure, ball] = await Promise.all([play.boundingBox(), shoulder.locator(".kun-ball").boundingBox()]);
  assert(ball.x + ball.width / 2 < figure.x + figure.width / 2, "shoulder pop switched the ball to the other hand");
  // Missing image layers can still leave valid arm paths and the shadow on screen.
  const pixels = await petPixels(page, figure);
  assert(pixels.color[0] + pixels.color[1] > .15 && pixels.coverage[3] > .1,
    "missing head or legs during shoulder pop: " + JSON.stringify(pixels));
  await page.locator("#kunPet:not([data-action]):not([data-hoops]) #kun-mobile-art").waitFor();
  await play.tap();
  await play.tap();
  const dance = page.locator('#kunPet[data-action="dance"] svg');
  await dance.waitFor();
  for (const [part, name] of [[".kun-body", "kun-dance"], [".kun-baby", "kun-hop"]]) {
    assert.equal(await dance.locator(part).evaluate(node => getComputedStyle(node).animationName), name);
  }
}

async function assertMobileShot(page) {
  await page.locator("#kunPet .kun-play").tap();
  // Sample the jump once both the player and the ball have risen, regardless of frame rate.
  await page.waitForFunction(() => {
    const pet = document.querySelector('#kunPet[data-hoops="shot"]');
    if (!pet) return false;
    const box = pet.getBoundingClientRect();
    const rect = selector => pet.querySelector(selector).getBoundingClientRect();
    const board = rect(".kun-hoop rect");
    return board.height > 0 && board.left > box.right && board.right <= innerWidth &&
      rect(".kun-pants").bottom < box.top + box.height * .8 &&
      rect(".kun-shoes").bottom < box.top + box.height * .85 &&
      rect(".kun-ball").bottom < box.top + box.height * .5;
  });
  await page.locator("#kunPet:not([data-action]):not([data-hoops]) #kun-mobile-art").waitFor();
  await assertArtPainted(page);
}

async function dockRight(page) {
  const start = await page.locator("#kunPet .kun-play").boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(page.viewportSize().width - 13, start.y + start.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.locator("#kunPet.is-docked-right").waitFor();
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

async function selectRear(page) {
  const play = page.locator("#kunPet .kun-play");
  await play.click();
  assert.equal(await page.locator("#kunPet").getAttribute("data-action"), "shoulder");
  // This is the next single-click action, not the existing double-tap Easter egg.
  await page.waitForTimeout(385);
  await play.click();
  assert.equal(await page.locator("#kunPet").getAttribute("data-action"), "rear-shoulder");
}

(async () => {
  const browser = process.env.KUN_ENGINE === "webkit"
    ? await webkit.launch() : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const photoGate = { started: wait(), release: wait() };
    const first = await fixture(browser, { photoGate, dark: true });
    try {
      const { page } = first;
      const artRequested = page.waitForRequest(request => new URL(request.url()).pathname === mobileArt);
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
      // Artificially reproduce the missing raster parts while leaving the
      // old SVG vector sliver/shadow available. The mobile pet is independent.
      await page.addStyleTag({ content: '#kunPet use[href="#kun-art"] { display: none !important }' });
      await assertArtPainted(page);
      assert.equal((await state(page)).leftSlot, "62px");
      await assertSwipeFits(page, "down");
      await dockRight(page);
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
      assert(!first.requests.includes(desktopArt), "mobile should never request the SVG source image");
      assert.deepEqual(first.errors, []);
      console.log("Delayed art, mid-load hide/restoration, painted layers, left/right swipe, AI and orientation passed.");
    } finally { photoGate.release.resolve(); await first.context.close(); }

    const hidden = await fixture(browser, { collapsed: true, failPhoto: true, width: 390, height: 844 });
    try {
      const { page } = hidden;
      await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
      await page.locator(".ph-menu").waitFor();
      for (const url of [...files, desktopArt]) assert(!hidden.requests.includes(url), url);
      await page.locator(".ph-menu").click();
      const option = page.locator('.ph-sheet [data-action="pet"]');
      assert.equal(await option.getAttribute("aria-checked"), "false");
      const failure = page.waitForResponse(response => new URL(response.url()).pathname === mobileArt && response.status() === 503);
      await option.click();
      await failure;
      await page.waitForFunction(() => !document.querySelector("#kun-mobile-art").hasAttribute("src"));
      assert.equal(await page.locator("#kunPet").isVisible(), false);
      assert.equal((await state(page)).leftSlot, "0px");
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await page.locator("#kunPet").waitFor();
      await assertArtPainted(page);
      assert.equal(hidden.requests.filter(p => p === mobileArt).length, 2);
      assert.deepEqual(hidden.errors, []);
      console.log("Collapsed pet downloads nothing; failed art leaves no gap and reconnect restores it.");
    } finally { await hidden.context.close(); }

    const restricted = await fixture(browser, { csp: true, width: 390, height: 844, reducedMotion: "no-preference" });
    try {
      await openTools(restricted.page);
      await restricted.page.locator("#kunPet").waitFor();
      await assertArtPainted(restricted.page);
      const src = await restricted.page.locator("#kun-mobile-art").getAttribute("src");
      assert(src?.startsWith(origin + mobileArt), "mobile image must be directly same-origin");
      assert.equal(await restricted.page.locator("#kun-art").getAttribute("href"), null, "desktop-only SVG must not have loaded");
      await restricted.page.addStyleTag({ content: '#kunPet use[href="#kun-art"] { display: none !important }' });
      await assertMobileShoulderAndDance(restricted.page);
      assert.equal(restricted.requests.filter(p => p === mobileArt).length, 1);
      assert(!restricted.requests.includes(desktopArt));
      assert.deepEqual(restricted.errors, []);
      console.log("Strict image CSP: painted shoulder pop, moving arm and double-tap dance with one PNG.");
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
      await page.evaluate(() => document.dispatchEvent(new CustomEvent("kun-play", { detail: { secret: false } })));
      await page.locator('#kunPet[data-renderer="desktop"] svg').waitFor();
      assert(!(await page.locator("#kun-mobile-art").isVisible()), "desktop fallback must preserve original SVG");
      assert(larger.requests.includes(desktopArt), "original desktop asset did not load");
      assert.deepEqual(larger.errors, []);
      console.log("Tablet/desktop and phone keep independent visibility preferences.");
    } finally { await larger.context.close(); }

    for (const mobile of [true, false]) {
      const theatre = await fixture(browser, {
        width: mobile ? 390 : 1280, height: 844, mobile, dark: true, csp: true, reducedMotion: "no-preference",
      });
      try {
        const { page } = theatre;
        await openTools(page);
        await page.locator("#kunPet").waitFor();
        assert(!theatre.requests.includes(rearArt), "rear art downloaded before the user's action");
        await selectRear(page);
        const rear = page.locator(".kun-rear-art");
        const front = page.locator(mobile ? "#kun-mobile-art" : "#kunPet .kun-play svg");
        await rear.waitFor();
        assert(!(await front.isVisible()), "front art stayed visible in the back view");
        assert.equal(await rear.evaluate(img => img.naturalWidth), 176);
        const firstPose = await rear.getAttribute("style");
        await page.waitForFunction(previous => {
          const img = document.querySelector(".kun-rear-art");
          return !!img.style.transform && img.getAttribute("style") !== previous;
        }, firstPose);
        const box = await page.locator("#kunPet").boundingBox();
        const viewport = page.viewportSize();
        assert(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height);
        await rear.waitFor({ state: "hidden" });
        await front.waitFor();
        assert.equal(theatre.requests.filter(url => url === rearArt).length, 1);
        if (mobile) {
          await assertMobileShot(page);
          assert.equal(theatre.requests.filter(p => p === mobileArt).length, 1);
          assert(!theatre.requests.includes(desktopArt));
          console.log("Mobile jump shot: player and ball rise, backboard fits and idle artwork returns.");
        }
        assert.deepEqual(theatre.errors, []);
        console.log(`${mobile ? "Mobile" : "Desktop"}: original shoulder, real rear portrait and motion, then front returns.`);
      } finally { await theatre.context.close(); }
    }

    const rearGate = { started: wait(), release: wait() };
    const interrupted = await fixture(browser, { width: 390, height: 844, rearGate, reducedMotion: "no-preference" });
    try {
      const { page } = interrupted;
      await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
      await page.locator("#kunPet").waitFor();
      await selectRear(page);
      await rearGate.started.promise;
      assert(await page.locator("#kun-mobile-art").isVisible(), "blank during rear download");
      await page.locator(".ph-ai").click();
      await page.locator("#kunPet").waitFor({ state: "hidden" });
      // Rotate with the rear image pending; the obsolete action cannot bring up a back view.
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.locator(".ph-nav").waitFor({ state: "detached" });
      rearGate.release.resolve();
      await page.locator("#aiAssistantClose").click();
      await page.locator('#kunPet[data-renderer="desktop"] svg').waitFor();
      assert(!(await page.locator(".kun-rear-art").isVisible()));
      assert.equal(await page.locator("#kunPet").getAttribute("data-action"), null);
      assert.deepEqual(interrupted.errors, []);
      console.log("A pending rear art load leaves the front intact and cannot replay after AI/rotation.");
    } finally { rearGate.release.resolve(); await interrupted.context.close(); }

    const reduced = await fixture(browser, { width: 390, height: 844 });
    try {
      await openTools(reduced.page);
      await reduced.page.locator("#kunPet").waitFor();
      await selectRear(reduced.page);
      assert(await reduced.page.locator("#kun-mobile-art").isVisible());
      assert(!(await reduced.page.locator(".kun-rear-art").isVisible()));
      assert(!reduced.requests.includes(rearArt), "reduced motion should not download a rear animation");
      console.log("Reduced motion preserves the text-only action and makes no rear-art request.");
    } finally { await reduced.context.close(); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
