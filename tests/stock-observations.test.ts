/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { handleApiRequest } from "../src/routes/api";
import { handleCatalogSeo } from "../src/routes/catalogSeo";
import { publicCacheKey } from "../src/cache/publicResponseCache";
import { storedOfferBonus } from "../src/routes/productStockFilter";

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });
afterEach(() => { vi.useRealTimers(); });

function date(day: number, hour = 16) {
  return Date.UTC(2026, 10, day, hour);
}

function item(key: string, stockCount: number | null, price = 20) {
  return { itemKey: key, rawName: "Codex Plus 成品号 月卡", shopCategory: "Codex", price, stockCount,
    stockStatus: stockCount === 0 ? "low" : "normal", itemUrl: `https://example.test/item/${key}` };
}

async function send(shopId: string, items: ReturnType<typeof item>[], time: number, partial = false) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(time);
  const shopUrl = `https://${shopId}.example.test/`;
  const response = await handleApiRequest(new Request("http://localhost/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-ingest-secret" },
    body: JSON.stringify({ shops: [{ shopId, shopUrl, partial, snapshot: { shopName: shopId, canonicalUrl: shopUrl, items } }] }),
  }), env);
  expect(response.status).toBe(200);
  const result = await response.json<{ failedCount: number; skippedUnchanged: number }>();
  expect(result.failedCount).toBe(0);
  return result;
}

async function stockRow(id: string) {
  return env.DB.prepare("SELECT group_key, updated_at, stock_zero_day, stock_zero_days FROM offers WHERE id = ?")
    .bind(id).first<{ group_key: string; updated_at: string; stock_zero_day: string; stock_zero_days: number }>();
}

async function warnings(query: string) {
  const response = await handleApiRequest(new Request(`http://localhost/api/products?${query}`), env);
  expect(response.status).toBe(200);
  const body = await response.json<{ items: Array<{ offers: Array<{ id: string; longTermOutOfStock?: true; stockWarningDay?: string }> }> }>();
  const offers = body.items.flatMap((group) => group.offers);
  expect(offers.every((offer) => offer.stockWarningDay === undefined)).toBe(true);
  return offers.filter((offer) => offer.longTermOutOfStock).map((offer) => offer.id);
}

it("推荐店铺快速筛选保留转义、旧数据及多家店铺的评分", async () => {
  const cases: Array<[string | null, string[], number]> = [
    ['[{"shopId":"normal"},{"shopId":"other"}]', ["missing"], 0],
    ['[{"shopId":"normal"},{"shopId":"other"}]', ["other", "normal"], 4],
    ['[{"shopId":"normal"}]', ["normal", "other"], 4],
    ['[{"shopId":"\\u4e2d\\u6587"}]', ["中文"], 4],
    ['[{"shopId":"shop\\\"name"}]', ['shop"name'], 4],
    ['[{"shopId":"shop\\\\name"}]', ['shop\\name'], 4],
    ['[{"shopId":"normal","note":"other"}]', ["other"], 0],
    ['[{"shopId":null}]', ["other"], 0],
    ['not-json', ["other"], 0],
    [null, ["other"], 0],
  ];
  for (const [preview, ranked, expected] of cases) {
    const row = await env.DB.prepare(`WITH recommended_shops AS (
      SELECT value AS shop_id, 4.0 / (1.0 + key * 0.1) AS bonus FROM json_each(?)
    ), source AS (SELECT ? AS preview)
    SELECT ${storedOfferBonus("preview")} AS actual,
      COALESCE((SELECT MAX(r.bonus)
        FROM json_each(CASE WHEN json_valid(preview) THEN preview ELSE '[]' END) p
        JOIN recommended_shops r ON r.shop_id = json_extract(p.value, '$.shopId')), 0) AS previous
    FROM source`).bind(JSON.stringify(ranked), preview).first<{ actual: number; previous: number }>();
    expect(row).toEqual({ actual: expected, previous: expected });
  }
});

it("连续三个北京时间日期才标记，未变快照也计数，标签只作用于缺货报价且补货即移除", async () => {
  const shop = "steady-stock";
  const zero = item("same", 0);
  await send(shop, [zero], date(1));
  const initial = await stockRow(`${shop}:same`);
  await send("other-stock", [item("same", 8, 30)], date(1));
  await send(shop, [zero], date(1, 20));
  expect(await stockRow(`${shop}:same`)).toMatchObject({ stock_zero_days: 1, stock_zero_day: "2026-11-02" });
  await send(shop, [zero], date(2));
  const key = initial!.group_key;
  expect(await warnings(`offerKey=${encodeURIComponent(key)}`)).toEqual([]);
  const third = await send(shop, [zero], date(3));
  expect(third.skippedUnchanged).toBe(1);
  expect(await stockRow(`${shop}:same`)).toMatchObject({ stock_zero_days: 3, updated_at: initial!.updated_at });
  // A preview built while the threshold was seven days carried no warning field.
  await env.DB.prepare(`UPDATE product_groups SET offers_preview_json = json_remove(offers_preview_json, '$[0].stockWarningDay')
    WHERE group_key = ?`).bind(key).run();
  expect(await warnings(`offerKey=${encodeURIComponent(key)}`)).toEqual([`${shop}:same`]);
  expect(await warnings("q=Codex&pageSize=50")).toContain(`${shop}:same`);
  const seo = await handleCatalogSeo(new URL(`http://localhost/catalog/products/${encodeURIComponent(key)}/`), env);
  expect(await seo.text()).toContain("连续 3 天缺货，购买前请核实");
  await send(shop, [item("same", 1)], date(3, 20));
  expect(await stockRow(`${shop}:same`)).toMatchObject({ stock_zero_days: 0, stock_zero_day: null });
  expect(await warnings(`offerKey=${encodeURIComponent(key)}`)).toEqual([]);
  await send(shop, [zero], date(3, 21));
  expect(await stockRow(`${shop}:same`)).toMatchObject({ stock_zero_days: 1 });
});

it("缺采和未知库存不计入；部分同步不把保留的旧商品算作新观察", async () => {
  const shop = "partial-stock";
  const zero = item("first", 0);
  const other = item("second", 2);
  await send(shop, [zero, other], date(1));
  await send(shop, [other], date(2), true);
  expect(await stockRow(`${shop}:first`)).toMatchObject({ stock_zero_day: "2026-11-02", stock_zero_days: 1 });
  await send(shop, [zero], date(3), true);
  expect(await stockRow(`${shop}:first`)).toMatchObject({ stock_zero_days: 1 });
  await send(shop, [zero], date(4), true);
  expect(await stockRow(`${shop}:first`)).toMatchObject({ stock_zero_days: 2 });
  await send(shop, [item("first", null)], date(5), true);
  expect(await stockRow(`${shop}:first`)).toMatchObject({ stock_zero_day: null, stock_zero_days: 0 });
  for (let day = 6; day <= 8; day++) await send(shop, [zero], date(day), true);
  const observed = await stockRow(`${shop}:first`);
  expect(observed).toMatchObject({ stock_zero_days: 3 });
  const query = `offerKey=${encodeURIComponent(observed!.group_key)}`;
  await send(shop, [other], date(9), true);
  expect(await warnings(query)).toContain(`${shop}:first`);
  await send(shop, [other], date(10), true);
  expect(await warnings(query)).not.toContain(`${shop}:first`);
});

it("按报价最近一次实际同步筛选，重算商品组、价格、分面和分页，并与展开结果一致", async () => {
  const now = date(20, 12);
  const oneDay = 24 * 60 * 60 * 1000;
  const quote = (key: string, stock: number | null, price: number) => ({
    ...item(key, stock, price), rawName: "Gemini Ultra 独享成品号 季卡", shopCategory: "Gemini",
  });
  const oldZero = quote("old", 0, 18);
  const unknown = quote("unknown", null, 28);
  const atCutoff = quote("boundary", 0, 2);
  const recentZeros = Array.from({ length: 13 }, (_, index) => quote(`zero-${index}`, 0, 3 + index));
  const alternative = { ...quote("alternative", 4, 10), rawName: "Gemini Pro 成品号 季卡" };
  const onlyZero = { ...quote("empty", 0, 5), rawName: "Gemini Ultra 成品号 年卡" };
  await send("stockfilter-partial", [oldZero, unknown], now - oneDay - 1, true);
  await send("stockfilter-boundary", [atCutoff], now - oneDay);
  await send("stockfilter-partial", [...recentZeros, alternative, onlyZero], now, true);
  await send("stockfilter-available", [quote("in-stock", 5, 35)], now);
  const key = (await stockRow("stockfilter-partial:old"))!.group_key;
  const alternativeKey = (await stockRow("stockfilter-partial:alternative"))!.group_key;

  const root = "http://localhost/api/products";
  const filter = "hideRecentOutOfStock=1";
  async function products(query: string, endpoint = root) {
    const response = await handleApiRequest(new Request(`${endpoint}?${query}`), env);
    expect(response.status).toBe(200);
    return response.json<{
      items: Array<{ id: string; minPrice: number; medianPrice: number; maxPrice: number; offerCount: number;
        shopCount: number; shopId: string; offersTruncated: boolean; offers: Array<{ id: string }> }>;
      total: number; offerTotal: number; totalPages: number;
      appliedFilters: { hideRecentOutOfStock: boolean };
      facets: { prices: Record<string, number> };
    }>();
  }

  const query = "q=stockfilter&sort=price-asc&pageSize=1";
  const unfiltered = await products(query);
  expect(unfiltered.total).toBe(3);
  expect(unfiltered.items[0]).toMatchObject({ id: key, minPrice: 2, offersTruncated: true });
  const first = await products(`${query}&${filter}`);
  expect(first).toMatchObject({
    total: 2, totalPages: 2, offerTotal: 4, appliedFilters: { hideRecentOutOfStock: true },
    facets: { prices: { "under-10": 0, "10-50": 2 } },
    items: [{ id: alternativeKey, minPrice: 10 }],
  });
  const second = await products(`${query}&${filter}&page=2`);
  const retained = ["stockfilter-partial:old", "stockfilter-partial:unknown", "stockfilter-available:in-stock"];
  expect(second.items[0]).toMatchObject({
    id: key, minPrice: 18, medianPrice: 28, maxPrice: 35, offerCount: 3, shopCount: 2,
    shopId: "stockfilter-partial", offersTruncated: false,
  });
  expect(second.items[0].offers.map(offer => offer.id)).toEqual(retained);
  const cachedEndpoint = "https://stock-observations.example/api/products";
  expect(await products(`${query}&${filter}`, cachedEndpoint)).toEqual(first);
  expect(await products(`${query}&${filter}&page=2`, cachedEndpoint)).toEqual(second);
  expect((await products(`q=stockfilter&maxPrice=17&${filter}`)).items.map(group => group.id)).toEqual([alternativeKey]);
  expect((await products(`q=stockfilter-boundary&${filter}`)).total).toBe(0);
  expect((await products(`q=stockfilter-boundary&sort=price-asc&${filter}`, cachedEndpoint)).total).toBe(0);
  const shopAndProductSearch = `q=stockfilter-available%20Ultra&sort=price-asc&${filter}`;
  const shopMatch = await products(shopAndProductSearch, cachedEndpoint);
  expect(shopMatch).toEqual(await products(shopAndProductSearch));
  expect(shopMatch).toMatchObject({ total: 1, items: [{ id: key, minPrice: 18, offerCount: 3 }] });

  const expanded = `offerKey=${encodeURIComponent(key)}`;
  expect((await products(`${expanded}&${filter}`)).items[0].offers.map(offer => offer.id)).toEqual(retained);
  expect((await products(expanded)).items[0].offers).toHaveLength(17);

  // A carried-forward zero-stock quote may predate per-offer timestamps entirely.
  await env.DB.prepare("UPDATE offers SET last_observed_at = NULL WHERE id = ?").bind("stockfilter-partial:old").run();
  expect((await products(`${expanded}&${filter}`)).items[0].offers.map(offer => offer.id)).toEqual(retained);
  const lastSyncFilter = "hideLastSyncOutOfStock=1";
  const filteredLastSync = await products(`${query}&${lastSyncFilter}&page=2`);
  expect(filteredLastSync).toMatchObject({
    total: 2, offerTotal: 3, appliedFilters: { hideLastSyncOutOfStock: true },
    items: [{ id: key, minPrice: 28, medianPrice: 31.5, offerCount: 2 }],
  });
  expect(await products(`${query}&${lastSyncFilter}&page=2`, cachedEndpoint)).toEqual(filteredLastSync);
  const onlyNotZero = ["stockfilter-partial:unknown", "stockfilter-available:in-stock"];
  expect(filteredLastSync.items[0].offers.map(offer => offer.id)).toEqual(onlyNotZero);
  for (const flags of [lastSyncFilter, `${filter}&${lastSyncFilter}`]) {
    expect((await products(`${expanded}&${flags}`)).items[0].offers.map(offer => offer.id)).toEqual(onlyNotZero);
  }

  for (const scope of [query, expanded]) {
    const cacheUrl = (params: string) => publicCacheKey(new Request(`${root}?${params}`)).url;
    expect(cacheUrl(`${scope}&${filter}`)).not.toBe(cacheUrl(scope));
    expect(cacheUrl(`${scope}&${lastSyncFilter}`)).not.toBe(cacheUrl(`${scope}&${filter}`));
  }

  await env.DB.prepare("INSERT INTO shop_rank_settings(shop_id, favorite_count) VALUES (?, 5)").bind("stockfilter-available").run();
  const homepageQuery = `${filter}&pageSize=6`;
  const homepage = await products(homepageQuery, cachedEndpoint);
  expect(homepage).toEqual(await products(homepageQuery));
  expect(homepage.items.find(item => item.id === key)?.minPrice).toBe(18);

  // 跨过推荐缓存时间窗后，非首页分支的店铺排名分会计入排序表达式并引用 offers_preview_json。
  vi.setSystemTime(now + 65_000);
  const recommendedQuery = `${filter}&group=Gemini&pageSize=6`;
  const recommended = await products(recommendedQuery, cachedEndpoint);
  expect(recommended).toEqual(await products(recommendedQuery));
  expect(recommended.total).toBeGreaterThan(0);
  expect(recommended.items).toHaveLength(2);
  const recommendedSearch = `${recommendedQuery}&q=Gemini%20季卡`;
  expect(await products(recommendedSearch, cachedEndpoint)).toEqual(await products(recommendedSearch));

  vi.setSystemTime(now + 95_000);
  const nextWindow = await products(homepageQuery, cachedEndpoint);
  expect(nextWindow).toEqual(await products(homepageQuery));
  const returned = nextWindow.items.find(item => item.id === key);
  expect(returned?.minPrice).toBe(2);
  expect(returned?.offers[0].id).toBe("stockfilter-boundary:boundary");
});

it("库存搜索的推荐排序只考虑前 12 个可见报价", async () => {
  const now = date(25);
  const ranked = "stock-rank-promoted";
  const ordinary = "stock-rank-ordinary";
  const quote = (period: string, key: string, stock: number, price: number) => ({
    ...item(key, stock, price), rawName: `Codex Plus 排序回归测试 成品号 ${period}`,
  });
  await send(ordinary, [
    quote("月卡", "month-zero", 0, 1), quote("季卡", "quarter-zero", 0, 1),
    ...Array.from({ length: 11 }, (_, i) => quote("月卡", `month-${i}`, 1, 20 + i)),
    ...Array.from({ length: 12 }, (_, i) => quote("季卡", `quarter-${i}`, 1, 10 + i)),
  ], now);
  await send(ranked, [quote("月卡", "month-ranked", 1, 40), quote("季卡", "quarter-ranked", 1, 40)], now);
  await env.DB.prepare("INSERT INTO shop_rank_settings(shop_id, favorite_count) VALUES (?, 10)").bind(ranked).run();
  const month = (await stockRow(`${ranked}:month-ranked`))!.group_key;
  const quarter = (await stockRow(`${ranked}:quarter-ranked`))!.group_key;

  const url = new URL("/api/products", "https://stock-rank-preview.example");
  url.search = new URLSearchParams({ q: "排序回归测试", hideRecentOutOfStock: "1" }).toString();
  const read = async () => {
    const response = await handleApiRequest(new Request(url), env);
    expect(response.status).toBe(200);
    return response.json<{ items: Array<{ id: string; offers: Array<{ shopId: string }> }> }>();
  };
  const recommended = await read();
  expect(recommended.items.map(group => group.id)).toEqual([month, quarter]);
  expect(recommended.items[0].offers[11].shopId).toBe(ranked);
  expect(recommended.items[1].offers).toHaveLength(12);
  expect(recommended.items[1].offers.every(offer => offer.shopId === ordinary)).toBe(true);
  url.searchParams.set("sort", "price-asc");
  expect((await read()).items.map(group => group.id)).toEqual([quarter, month]);
});

it("同步展示保留隐藏数量的明确库存档位，未知库存不再被误认为充足", async () => {
  const { readShopApiStock } = await import("../public/stock-observation.mjs");
  const shopId = "stock-bands";
  const counts = [0, 3, 12, 40, null] as const;
  const items = counts.map((stock_count, index) => ({
    ...item(`band-${index}`, stock_count, index + 1),
    rawName: "Codex Plus 成品号 库存档位测试 月卡",
    ...readShopApiStock({ stock_count, show_stock_type: index === 1 ? 1 : 0 }),
  }));
  await send(shopId, items, date(24), true);
  await send(shopId, [items[0]], date(25), true);
  const group = (await stockRow(`${shopId}:band-0`))!.group_key;
  const expected = ["out", "low", "normal", "sufficient", "unknown"].map((stockBand, index) => ({
    id: `${shopId}:band-${index}`, stockBand, stockCount: index <= 1 ? counts[index] : null,
    stockStatus: ["low", "low", "normal", "sufficient", "sufficient"][index],
  }));

  for (const query of [`offerKey=${encodeURIComponent(group)}`, "q=库存档位测试"]) {
    const response = await handleApiRequest(new Request(`http://localhost/api/products?${query}`), env);
    const data = await response.json<{ items: Array<{ id: string; offers: unknown[] }> }>();
    expect(data.items.find(entry => entry.id === group)?.offers).toMatchObject(expected);
  }
  const seo = await handleCatalogSeo(new URL(`http://localhost/catalog/products/${encodeURIComponent(group)}/`), env);
  const html = await seo.text();
  for (const text of ["缺货", "库存少量", "库存一般", "库存充足", "未记录"]) {
    expect(html).toContain(`<td>${text}</td>`);
  }
});

it("预览店铺索引随插入、重复报价、换店、无效旧数据和删除同步", async () => {
  const id = "preview-index";
  await send(id, [item("first", 1), item("second", 2)].map(quote => ({ ...quote, rawName: "Codex Plus 预览索引测试 月卡" })), date(25));
  const key = (await stockRow(id + ":first"))!.group_key;
  const read = async () => (await env.DB.prepare(
    "SELECT shop_id FROM product_preview_shops WHERE group_key = ? ORDER BY shop_id",
  ).bind(key).all<{ shop_id: string }>()).results.map(row => row.shop_id);
  const replace = (preview: string) => env.DB.prepare(
    "UPDATE product_groups SET offers_preview_json = ? WHERE group_key = ?",
  ).bind(preview, key).run();

  expect(await read()).toEqual([id]);
  await replace('[{"shopId":"preview-index"},{"shopId":"\\u4e2d"},{"shopId":"preview-index"}]');
  expect(await read()).toEqual([id, "中"]);
  await replace('[{"shopId":"中"},{"shopId":null}]');
  expect(await read()).toEqual(["中"]);
  await replace("not-json");
  expect(await read()).toEqual([]);
  await replace('[{"shopId":"last"}]');
  await env.DB.prepare("DELETE FROM product_groups WHERE group_key = ?").bind(key).run();
  expect(await read()).toEqual([]);
});

it("大组写入保留完整统计，预览只取前 12 条，同价沿用原始插入顺序", async () => {
  const shop = "large-preview";
  const quotes = Array.from({ length: 32 }, (_, i) => ({
    ...item(String(40 - i), 3, i < 14 ? 1 : i + 0.01), rawName: "Codex Plus 大组中位数测试 月卡",
  }));
  await send(shop, quotes, date(25));
  const key = (await stockRow(shop + ":40"))!.group_key;
  const group = await env.DB.prepare(
    "SELECT offer_count, shop_count, min_price, median_price, max_price, offers_preview_json FROM product_groups WHERE group_key = ?",
  ).bind(key).first<{ offers_preview_json: string }>();
  expect(group).toMatchObject({ offer_count: 32, shop_count: 1, min_price: 1, median_price: 15.51, max_price: 31.01 });
  expect(JSON.parse(group!.offers_preview_json).map((offer: { id: string }) => offer.id))
    .toEqual(quotes.slice(0, 12).map(quote => shop + ":" + quote.itemKey));
});
