/**
 * 对有数据的预览站或正式站执行手机浏览器验收。
 * 需 Playwright 和本机 Edge，可通过 BROWSER_CHANNEL 切换到 chrome。
 * node scripts/check-phone.cjs https://parity.sirhao.top/
 * 仅操作临时浏览器中的商品收藏和对比，不提交店铺、不访问交易链接。
 */
const assert = require("node:assert/strict");
const { chromium, devices } = require("playwright");

async function checkLayout(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.locator(".ph-nav").waitFor();
  const problems = await page.evaluate(() => {
    const selectors = ".ph-header,.ph-nav,.ph-sort,.ph-card,.ph-offer,.ph-summary,.ph-sheet,.ph-body,.ph-order,.ph-tags";
    return Array.from(document.querySelectorAll(selectors)).filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width && (box.left < -1 || box.right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 1);
    }).map(node => node.className);
  });
  assert.deepEqual(problems, [], `布局溢出 ${width}×${height} ${problems.join(", ")}`);
}

async function verify(page, url) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const tap = selector => page.locator(selector).first().tap();
  const shot = name => page.screenshot({ path: `output/phone/${name}.png` });
  const action = key => tap(`[data-action="${key}"]`);
  async function query(path, click) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/" + path);
    await click();
    const result = await response;
    assert.equal(result.status(), 200, result.url());
    await page.locator(path === "products" ? '#productView[aria-busy="false"]' : '#shopView[aria-busy="false"]').waitFor();
    return new URL(result.url()).searchParams;
  }

  await page.goto(url);
  await page.locator("#productList .ph-card").first().waitFor();
  await checkLayout(page, 390, 844);
  const strip = page.locator(".ph > #sponsorStrip");
  assert.equal(await strip.count(), 1);
  await shot("home");
  await page.evaluate(() => window.scrollTo({ top: 360, behavior: "instant" }));
  const banner = await strip.boundingBox();
  if (banner) assert.equal(banner.y, 0, "赞助条应固定在顶部");
  const sort = await page.locator(".ph-sort").boundingBox();
  assert(sort.y >= (banner?.height ?? 0), "筛选栏不应被赞助条覆盖");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const pet = page.locator("#kunPet");
  await pet.waitFor();
  const petBox = await pet.boundingBox();
  const firstTab = await page.locator(".ph-nav button").first().boundingBox();
  assert(petBox.x + petBox.width <= firstTab.x, "宠物遮挡底部导航");
  await tap(".ph-menu");
  await shot("menu");
  await action("pet");
  assert(await pet.isHidden());
  await tap(".ph-menu");
  await action("pet");
  assert(await pet.isVisible());
  await tap('[data-brand-key="all"]');
  const logos = await page.locator("#brandRail .brand-logo").evaluateAll(async images => {
    await Promise.all(images.map(image => image.decode()));
    return images.map(image => image.currentSrc);
  });
  assert(logos.length > 0, "品牌列表未显示标志");
  assert.equal(new Set(logos).size, logos.length, "不同品牌不应使用同一标志");
  await shot("brands");
  await action("close");
  await tap(".ph-bottom .ph-quote");
  await page.locator(".ph-offer").first().waitFor();
  assert(await pet.isHidden(), "报价抽屉打开时宠物应避让");
  await shot("offers");
  for (const [width, height] of [[320, 640], [375, 812], [430, 932], [844, 390], [390, 844]]) {
    await checkLayout(page, width, height);
  }
  await action("close");
  await action("filters");
  assert(await page.locator(".ph-order select").isVisible());
  await shot("filters");
  await action("close");

  await tap("[data-fav-product]");
  await tap("[data-compare-product]");
  await action("tools");
  await page.locator("#toolsView").waitFor();
  assert.equal(await page.locator("#toolsView .tool-items .tool-item").count(), 2);
  await shot("tools");
  await tap('#toolsView [data-action="ai"]');
  await page.locator("#aiAssistantPanel").waitFor();
  await tap("#aiAssistantClose");
  assert(await page.locator('#toolsView [data-action="ai"]').evaluate((node) => node === document.activeElement));
  await action("product");
  await action("library");
  assert.equal(await page.innerText("#wbCompareCount"), "1");
  assert.equal(await page.innerText("#wbFavCount"), "1");
  await tap(".modal-close[data-close-workbench]");
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.locator("#productList .product-row").first().waitFor();
  assert(await page.locator("#searchForm").isVisible());
  const toolsButton = page.locator(".mode-tabs #shopTab + #toolsTab");
  assert(await toolsButton.isVisible());
  await page.locator("#productTab").press("End");
  assert(await toolsButton.evaluate((node) => node === document.activeElement));
  await toolsButton.press("Enter");
  const desktopTools = page.getByRole("tabpanel", { name: /工具/ });
  await desktopTools.waitFor();
  assert.equal(await toolsButton.getAttribute("aria-selected"), "true");
  assert.equal(await desktopTools.locator(".tool-item").count(), 2);
  assert(await page.locator("#searchForm").isHidden());
  const frameTool = desktopTools.getByRole("link", { name: /X-Frame-Work/ });
  assert.equal(await frameTool.getAttribute("href"), "https://xframe-work.sirhao.top/");
  assert.equal(await frameTool.getAttribute("target"), "_blank");
  assert.equal(await frameTool.getAttribute("rel"), "noopener noreferrer");
  await desktopTools.getByRole("button", { name: /AI 帮找/ }).click();
  await page.locator("#aiAssistantPanel").waitFor();
  await page.keyboard.press("Escape");
  assert(await desktopTools.getByRole("button", { name: /AI 帮找/ }).evaluate((node) => node === document.activeElement));
  await page.locator("#productTab").click();
  assert(await desktopTools.isHidden());
  assert(await page.locator("#searchForm").isVisible());
  assert.equal(await page.locator(".masthead #sponsorStrip").count(), 1);
  await checkLayout(page, 390, 844);
  assert.equal(await page.innerText(".ph-nav em"), "1");
  assert.equal(await page.locator("[data-fav-product]").first().getAttribute("aria-pressed"), "true");

  await page.fill("#searchInput", "ChatGPT");
  const search = await query("products", () => page.press("#searchInput", "Enter"));
  assert.equal(search.get("q"), "ChatGPT");
  await page.locator(".ph-card").first().waitFor();
  await shot("search");
  if (await page.isVisible("#loadMoreBtn")) {
    const before = await page.locator("#productList .ph-card").count();
    await query("products", () => tap("#loadMoreBtn"));
    assert(await page.locator("#productList .ph-card").count() > before);
  }
  await query("products", () => action("sort"));
  assert.equal(new URL(page.url()).searchParams.get("sort"), "price-asc");
  await query("shops", () => action("shop"));
  await page.locator("#shopList .ph-card").first().waitFor();
  await shot("shops");
  await query("shops", () => action("sort"));
  await query("shops", () => action("stock"));
  const filters = new URL(page.url()).searchParams;
  assert.equal(filters.get("onlyInStock"), "1");
  assert.equal(filters.get("hasIntegrationCode"), "1");
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const page = await browser.newPage({ ...devices["iPhone 13"], locale: "zh-CN" });
    await verify(page, process.argv[2] || "http://localhost:8787/");
    console.log("手机布局及比价流程验收通过，截图已保存至 output/phone/");
  } finally {
    await browser.close();
  }
})();
