/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { createStructuredFeeds } from "../src/collector/adapters/structuredFeed";
import { runSyncBatch } from "../src/collector/scheduler";
import type { ShopRecord } from "../src/types";

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });
afterEach(() => { vi.restoreAllMocks(); });

const main = "https://wzyp.cn/shop/mengze";
const branch = "https://www.16688.com.cn/shop/MENGZE";
const url = "https://compare.mengzeshop.com/api/items";
const mainItem = {
  shopId: "liandong", shopCode: "mengze", shopUrl: main, itemId: "abc",
  title: "ChatGPT Plus 月卡", category: "ChatGPT", price: 120.25,
  buyerUrl: "https://wzyp.cn/item/abc", stockCount: 4, stockStatus: "in_stock",
  warranty: "保订阅25天·封号不保", warranty_hours: 600, account_ban_covered: false,
};
const otherItem = {
  ...mainItem, shopId: "16688", shopCode: "S528762", shopUrl: branch, price: "109.99",
  buyerUrl: "https://www.16688.com.cn/goods/abc", stockStatus: "out_of_stock", stockCount: null,
  warranty: "", warranty_hours: 720, account_ban_covered: true,
};
function shop(shop_url: string) {
  return { shop_url, canonical_url: shop_url, shop_name: "原店名", telegram: "", deposit_money: null,
    sales_visible: 0, deposit_visible: 0, shop_sell_count: null } as ShopRecord;
}
function page(items: unknown[], overrides: Record<string, unknown> = {}) {
  return Response.json({ ok: true, schema_version: "2.1", stockMode: "all", data_version: "v1",
    page: 1, pageSize: 100, total: items.length, totalPages: 1, items, ...overrides });
}
function snapshot(shopUrl = main, feeds = createStructuredFeeds()) {
  return feeds.fetchSnapshot(shop(shopUrl), feeds.resolve(shopUrl)!);
}
it("shares pages within a batch, matches the shop triple and keeps platform IDs", async () => {
  const feeds = createStructuredFeeds();
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const target = new URL(String(input));
    expect(target.origin + target.pathname).toBe(url);
    expect(target.searchParams.get("stockMode")).toBe("all");
    expect(target.searchParams.get("pageSize")).toBe("100");
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    const next = Number(target.searchParams.get("page"));
    return page([next === 1 ? mainItem : otherItem], { page: next, total: 2, pageSize: 1, totalPages: 2 });
  });
  const a = await snapshot("https://pay.ldxp.cn/shop/mengze/", feeds);
  const b = await snapshot("https://www.16688.store/shop/S528762", feeds);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(a.snapshot.shopName).toBe("原店名");
  expect(a.snapshot.items).toEqual([expect.objectContaining({
    itemKey: "abc", stockCount: 4, stockStatus: "low", price: 120.25, rawName: "ChatGPT Plus 月卡【保订阅25天·封号不保】",
  })]);
  expect(b.snapshot.items).toEqual([expect.objectContaining({
    itemKey: "abc", stockCount: 0, price: 109.99, rawName: "ChatGPT Plus 月卡【质保30天】",
  })]);
  expect(feeds.resolve("https://wzyp.cn/shop/mengze2")).toBeUndefined();
  expect(feeds.resolve("https://wzyp.cn.example/shop/mengze")).toBeUndefined();
});

it("uses bigejia only for the bound store on transport failure; pins destination and strips prefix", async () => {
  const feeds = createStructuredFeeds();
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async input =>
    String(input).startsWith(url) ? new Response(null, { status: 503 }) :
      Response.json({ format: "bigejia.v1", currency: "CNY", items: [
        { id: "mengze_wzypabc", title: "ChatGPT Plus", status: "in_stock", price: 99, url: "https://untrusted.invalid" },
      ] }));
  const result = await snapshot(main, feeds);
  expect(result.format).toBe("bigejia.v1");
  expect(result.snapshot.items[0]).toMatchObject({ itemKey: "abc", stockCount: null, itemUrl: "https://wzyp.cn/item/abc" });
  await expect(snapshot(branch, feeds)).rejects.toThrow("503");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("a new bigejia store only needs server-side configuration", async () => {
  const feeds = createStructuredFeeds([{ shopUrls: ["https://new.example/shop"], productBase: "https://new.example/item/",
    source: { format: "bigejia.v1", url: "https://new.example/bigejia.json" } }]);
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
    format: "bigejia.v1", currency: "CNY", items: [{ id: "foo", title: "ChatGPT Plus", status: "out_of_stock", price: "10.75" }],
  })).mockResolvedValueOnce(Response.json({ format: "bigejia.v1", currency: "USD", items: [] }));
  expect((await snapshot("https://new.example/shop", feeds)).snapshot.items[0])
    .toMatchObject({ price: 10.75, stockCount: 0, itemUrl: "https://new.example/item/foo" });
  await expect(snapshot("https://new.example/shop", feeds)).rejects.toThrow("bigejia");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ["wrong store code", () => page([{ ...mainItem, shopCode: "other" }])],
  ["wrong destination", () => page([{ ...mainItem, buyerUrl: "https://other.example/item/abc" }])],
  ["bad price", () => page([{ ...mainItem, price: -1 }])],
  ["negative stock", () => page([{ ...mainItem, stockCount: -1 }])],
  ["duplicates", () => page([mainItem, mainItem])],
  ["no matched rows", () => page([otherItem])],
  ["wrong schema", () => page([mainItem], { schema_version: "3" })],
  ["truncated page", () => page([mainItem], { total: 2 })],
  ["redirect", () => new Response(null, { status: 302, headers: { Location: "https://other.example" } })],
  ["too large", () => new Response(null, { headers: { "content-length": "3000000", "content-type": "application/json" } })],
  ["filtered inventory", () => page([mainItem], { stockMode: "available" })],
] as const)("rejects %s without fallback", async (_name, response) => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());
  await expect(snapshot()).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("discards partial pages when the version changes or a later page fails", async () => {
  const options = { total: 2, pageSize: 1, totalPages: 2 };
  const fetcher = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(page([mainItem], options))
    .mockResolvedValueOnce(page([otherItem], { ...options, page: 2, data_version: "v2" }))
    .mockResolvedValueOnce(page([mainItem], options))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(snapshot()).rejects.toThrow("跨页");
  await expect(snapshot()).rejects.toThrow("分页中断");
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it("authenticated dry run reports actual feed, warranty and quantity and does not write shops", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => page([mainItem]));
  const response = await SELF.fetch("https://test/api/admin/shops/probe", { method: "POST",
    headers: { Authorization: "Bearer test-ingest-secret", "Content-Type": "application/json" },
    body: JSON.stringify({ shopUrl: main }) });
  expect(await response.json()).toMatchObject({ dryRun: true, feedFormat: "items.v2", partial: true,
    sampleOffers: [{ stockCount: 4, price: 120.25, attrWarranty: "partial", warrantyText: "保订阅25天·封号不保" }] });
  expect(await env.DB.prepare("SELECT count(*) n FROM shops WHERE shop_url = ?").bind(main).first("n")).toBe(0);
});

it("syncs registered push shops once, leaves other shops alone and preserves unseen offers", async () => {
  for (const [id, target] of [["a", main], ["b", branch], ["c", "https://wzyp.cn/shop/other"]]) {
    await env.DB.prepare(`INSERT INTO shops(id,shop_name,shop_url,canonical_url,adapter_type,sync_supported,next_sync_at,updated_at)
      VALUES (?,?,?,?,'push_ingest',1,'2020','2020')`).bind(id, id, target, target).run();
  }
  const old = { ...mainItem, itemId: "old", buyerUrl: "https://wzyp.cn/item/old", price: 20 };
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => page([mainItem, old, otherItem]));
  const first = await runSyncBatch(env, "cron");
  expect(first).toMatchObject({ processedCount: 2, failedCount: 0, updatedCount: 2 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const oldTime = await env.DB.prepare("SELECT last_observed_at FROM offers WHERE id='a:old'").first("last_observed_at");
  fetcher.mockImplementation(async () => page([{ ...mainItem, price: 77 }, otherItem]));
  const second = await runSyncBatch(env, "manual", "a");
  expect(second.outcomes[0]).toMatchObject({ itemCount: 2, observedCount: 1, feedFormat: "items.v2" });
  expect(await env.DB.prepare("SELECT price FROM offers WHERE id='a:abc'").first("price")).toBe(77);
  expect(await env.DB.prepare("SELECT price FROM offers WHERE id='b:abc'").first("price")).toBe(109.99);
  expect(await env.DB.prepare("SELECT last_observed_at FROM offers WHERE id='a:old'").first("last_observed_at")).toBe(oldTime);
  fetcher.mockImplementation(async () => page([]));
  expect((await runSyncBatch(env, "manual", "a")).failedCount).toBe(1);
  expect(await env.DB.prepare("SELECT count(*) n FROM offers WHERE shop_id='a'").first("n")).toBe(2);
});

it("advertises only configured shops to capable collectors and writes each shop only through its exact authorized target", async () => {
  const request = (value: unknown, secret = "test-ingest-secret") => SELF.fetch("https://test/api/sync", {
    method: "POST", headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => page([mainItem, otherItem]));
  expect((await request({ source: "structured-v1", shopId: "c" })).status).toBe(404);
  expect((await request({ source: "structured-v1", shopId: "a" }, "wrong")).status).toBe(401);
  expect((await request({ source: "structured-v1" })).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
  const legacy = await (await SELF.fetch("https://test/api/shops?fields=sync")).json() as { shops: Record<string, unknown>[] };
  expect(legacy.shops.find(s => s.id === "a")?.collectionMode).toBeUndefined();
  const active = await (await SELF.fetch("https://test/api/shops?fields=sync&collector=structured-v1")).json() as { shops: Record<string, unknown>[] };
  expect(active.shops.filter(s => s.collectionMode).map(s => s.id)).toEqual(["a", "b"]);
  expect(await (await request({ source: "structured-v1", shopId: "a" })).json()).toMatchObject({
    outcomes: [{ shopId: "a", collectorPath: "structured-v1", feedFormat: "items.v2", observedCount: 1 }],
  });
  fetcher.mockImplementation(async () => page([{ ...mainItem, shopId: "bad" }, { ...otherItem, price: 47 }]));
  expect(await (await request({ source: "structured-v1", shopId: "b" })).json()).toMatchObject({ failedCount: 1 });
  expect(await env.DB.prepare("SELECT price FROM offers WHERE id='b:abc'").first("price")).toBe(109.99);
});

it("staged ownership allows old collectors until armed; protected feeds reject stale app/browser writes and collector deletion", async () => {
  const { collectorFeedFor } = await import("../src/config/structuredFeeds");
  const binding = collectorFeedFor(main)!;
  const token = { Authorization: "Bearer test-ingest-secret", "Content-Type": "application/json" };
  const ask = (path: string, data?: object, method = "POST") => SELF.fetch("https://test" + path, {
    method, headers: { ...token, Origin: "https://test" }, ...(data ? { body: JSON.stringify(data) } : {}),
  });
  expect(binding.collectorAuthoritative).toBeUndefined();
  // Receiving a non-terminal legacy report proves compatibility while the old deployment is still active.
  expect(await (await ask("/api/ingest", { shopId: "a", shopUrl: main, error: "old scraper temporarily unavailable" })).json())
    .toMatchObject({ outcomes: [{ error: "old scraper temporarily unavailable" }] });
  try {
    binding.collectorAuthoritative = true;
    const rejected = await ask("/api/ingest", { shops: [
      { shopId: "a", shopUrl: main, error: "已被封禁" },
      { shopId: "different-id", shopUrl: "https://pay.ldxp.cn/shop/mengze", error: "alias" },
      { shopId: "c", shopUrl: "https://wzyp.cn/shop/other", error: "other remains compatible" },
    ] });
    expect(await rejected.json()).toMatchObject({ outcomes: [
      { shopId: "a", error: "该店铺由服务器报价源同步，拒绝旧采集结果" },
      { shopId: "different-id", error: "该店铺由服务器报价源同步，拒绝旧采集结果" },
      { shopId: "c", error: "other remains compatible" },
    ] });
    expect((await ask("/api/shops/browser-sync", { shopId: "a", items: [{}] })).status).toBe(409);
    expect((await ask("/api/admin/shops/a/closure", { shopUrl: main, state: "closed", allowDelete: true })).status).toBe(409);
    expect((await ask("/api/admin/shops/a", undefined, "DELETE")).status).toBe(409);
    expect(await env.DB.prepare("SELECT count(*) n FROM offers WHERE shop_id='a'").first("n")).toBe(2);
    expect(await env.DB.prepare("SELECT id FROM shops WHERE id='different-id'").first()).toBeNull();
  } finally {
    delete binding.collectorAuthoritative;
  }
});
