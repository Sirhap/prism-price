/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { structuredFeeds, type StructuredFeed } from "../src/config/structuredFeeds";
import { createStructuredFeeds } from "../src/collector/adapters/structuredFeed";
import { ingestPushedSnapshots, runSyncBatch } from "../src/collector/scheduler";
import type { ShopRecord } from "../src/types";

const site = "https://shop.example";
const source = { format: "bigejia.v1" as const, url: site + "/bigejia.json" };
const binding: StructuredFeed = { shopUrls: [site], productBase: site + "/p/", source };
const main = { format: "bigejia.v1", currency: "CNY", items: [
  { id: "one", title: "Claude Pro", price: "33.20", status: "in_stock" },
] };
const request = (path: string, data: object) => SELF.fetch("http://localhost" + path, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost" },
  body: JSON.stringify(data),
});
const submit = (shopUrl = site, shopKind = "self_hosted") =>
  request("/api/shops/submit", { shopUrl, shopKind, format: "bigejia.v1", feedUrl: "https://other.example/forged" });
const read = (b: StructuredFeed) => createStructuredFeeds([b]).fetchSnapshot({
  shop_url: site, canonical_url: site, shop_name: "测试站",
} as ShopRecord, b);
const woo: StructuredFeed = { ...binding, supplement: { format: "woocommerce.store.v1", url: site + "/wp-json/wc/store/v1/products" } };
const google: StructuredFeed = { ...binding, supplement: { format: "google.merchant.tsv", url: site + "/offers.tsv" } };
const product = { id: 25, name: "Gemini Pro", permalink: site + "/p/gemini", is_in_stock: false,
  prices: { price: "1999", currency_code: "CNY", currency_minor_unit: 2, price_range: null } };

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });
// Test-only server config, never supplied by a submission.
const registry = structuredFeeds as StructuredFeed[];
beforeEach(() => { registry.push(binding); });
afterEach(() => { registry.pop(); vi.restoreAllMocks(); });

it("checks the actual host, never probes a submitted URL and blocks general adapters and push overrides", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected fetch"));
  expect((await submit(site, "platform")).status).toBe(400);
  expect((await submit("https://wzyp.cn/shop/test")).status).toBe(400);
  const response = await submit("https://unconfigured.example");
  const data = await response.json() as { shopId: string };
  expect(data).toMatchObject({ shopKind: "self_hosted", feedStatus: "unconfigured" });
  const id = data.shopId;
  expect(await env.DB.prepare("SELECT sync_supported,adapter_type FROM shops WHERE id=?").bind(id).first())
    .toMatchObject({ sync_supported: 0, adapter_type: "manual" });
  await env.DB.prepare("UPDATE shops SET sync_supported=1,adapter_type='json_ld',next_sync_at='2020' WHERE id=?").bind(id).run();
  expect((await runSyncBatch(env, "cron")).outcomes[0].status).toBe("skipped");
  expect((await runSyncBatch(env, "manual", id)).outcomes[0].status).toBe("skipped");
  expect((await request("/api/shops/browser-sync", { shopId: id, items: [{}] })).status).toBe(400);
  expect((await ingestPushedSnapshots(env, [{ shopId: id, shopUrl: "https://wzyp.cn/shop/a", error: "test" }])).failedCount).toBe(1);
  expect(fetcher).not.toHaveBeenCalled();
});

it("validates at submission and again at sync; bad updates leave valid prices untouched", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementationOnce(async () => Response.json(main))
    .mockImplementationOnce(async () => Response.json({ ...main, items: [] }));
  const data = await (await submit()).json() as { shopId: string };
  expect(data).toMatchObject({ feedStatus: "verified", itemCount: 1 });
  expect(fetcher).toHaveBeenCalledWith(source.url, expect.objectContaining({ redirect: "manual" }));
  expect((await submit()).status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const shop = await env.DB.prepare("SELECT * FROM shops WHERE id=?").bind(data.shopId).first();
  expect(shop).toMatchObject({ sync_state: "ready", sync_supported: 1 });
  expect((await runSyncBatch(env, "manual", data.shopId)).failedCount).toBe(1);
  expect(await env.DB.prepare("SELECT price FROM offers WHERE shop_id=?").bind(data.shopId).first("price")).toBe(33.2);
});

it("a version claim alone cannot unlock intake or companion feeds", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ format: "bigejia.v1" }));
  registry[registry.length - 1] = { ...binding, shopUrls: [site + "/bad"] };
  const data = await (await submit(site + "/bad")).json() as { shopId: string };
  expect(data).toMatchObject({ feedStatus: "invalid" });
  expect(await env.DB.prepare("SELECT sync_supported FROM shops WHERE id=?").bind(data.shopId).first("sync_supported")).toBe(0);
  await expect(read(woo)).rejects.toThrow("bigejia.v1");
  await expect(read(google)).rejects.toThrow("bigejia.v1");
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([source.url, source.url, source.url]);
});

it("rejects self-hosted items.v2 alone, cross-origin and insecure feed configurations before fetching", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch");
  await expect(read({ ...binding, source: { format: "items.v2", url: site, shopId: "x", shopCode: "x" } })).rejects.toThrow("bigejia");
  await expect(read({ ...binding, source: { ...source, url: "https://other.example/feed" } })).rejects.toThrow("同源");
  await expect(read({ ...binding, source: { ...source, url: "http://shop.example/feed" } })).rejects.toThrow("HTTPS");
  expect(fetcher).not.toHaveBeenCalled();
});

it("reads simple WooCommerce products with currency minor units, not variable or range parents", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(main))
    .mockResolvedValueOnce(Response.json([product, { ...product, id: 26, type: "variable" },
      { ...product, id: 27, prices: { ...product.prices, price_range: {} } }],
      { headers: { "X-WP-Total": "3", "X-WP-TotalPages": "1" } }));
  const result = await read(woo);
  expect(String(fetcher.mock.calls[1][0])).toContain("per_page=100");
  expect(result.supplementalFormat).toBe("woocommerce.store.v1");
  expect(result.snapshot.items).toHaveLength(2);
  expect(result.snapshot.items[1]).toMatchObject({ itemKey: "25", price: 19.99, stockCount: 0 });
});

it("maps plain Google Merchant TSV by header, retains primary quotes and skips backorders", async () => {
  const rows = ["title\tid\tlink\tavailability\tprice", "Claude Pro\tone\thttps://shop.example/p/one\tin_stock\t1.00 CNY",
    "Gemini\ttwo\thttps://shop.example/p/two\tout_of_stock\t9.99 CNY", "Kimi\tthree\thttps://shop.example/p/three\tbackorder\t10 CNY"];
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(main))
    .mockResolvedValueOnce(new Response(rows.join("\r\n"), { headers: { "Content-Type": "text/tab-separated-values" } }));
  const result = await read(google);
  expect(result.supplementalFormat).toBe("google.merchant.tsv");
  expect(result.snapshot.items.map(item => item.price)).toEqual([33.2, 9.99]);
  expect(result.snapshot.items[1].stockCount).toBe(0);
});

it.each([
  ["foreign currency", { ...product, prices: { ...product.prices, currency_code: "USD" } }],
  ["cross-origin permalink", { ...product, permalink: "https://untrusted.example/a" }],
  ["bad units", { ...product, prices: { ...product.prices, currency_minor_unit: -1 } }],
] as const)("rejects %s instead of writing a partial companion batch", async (_reason, row) => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(main)).mockResolvedValueOnce(Response.json([row]));
  await expect(read(woo)).rejects.toThrow();
});
