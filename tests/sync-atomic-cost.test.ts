/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { persistShopSnapshot } from "../src/collector/etl/hashAndDiff";
import { upsertAdminShops } from "../src/collector/scheduler";
import { observeD1 } from "../src/observability/d1Metrics";
import { handleApiRequest } from "../src/routes/api";
import type { RawShopSnapshot, ShopRecord } from "../src/types";

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });

function fixture(id: string, count: number): RawShopSnapshot {
  const canonicalUrl = `https://${id}.example/`;
  return {
    shopName: id, canonicalUrl, telegram: "", shopSellCount: null,
    salesVisible: false, depositVisible: false, depositMoney: null,
    items: Array.from({ length: count }, (_, i) => ({
      itemKey: String(i), rawName: `${id} 云端开发工具进阶课 ${i}`, shopCategory: "技术",
      price: i + 10, stockCount: 9, stockStatus: "normal", itemUrl: canonicalUrl + i,
    })),
  };
}

async function insertShop(id: string, snapshot: RawShopSnapshot) {
  await upsertAdminShops(env.DB, [{ id, shopName: snapshot.shopName, shopUrl: snapshot.canonicalUrl }]);
  return async () => (await env.DB.prepare("SELECT * FROM shops WHERE id=?").bind(id).first<ShopRecord>())!;
}
const initial = "2026-12-13T01:00:00.000Z";
const nextDay = "2026-12-14T01:00:00.000Z";

it("does not rewrite unaffected groups on offer deletion, while previews still give the current shop product count", async () => {
  const id = "atomic-count";
  const snapshot = fixture(id, 100);
  const shop = await insertShop(id, snapshot);
  await persistShopSnapshot(env.DB, await shop(), snapshot, initial);
  expect(await env.DB.prepare("SELECT COUNT(*) FROM product_groups WHERE updated_at=?").bind(initial).first("COUNT(*)")).toBe(100);

  const observed = observeD1(env.DB);
  await persistShopSnapshot(observed.db, await shop(), { ...snapshot, items: snapshot.items.slice(0, 99) }, nextDay);
  expect(observed.cost.rowsWritten).toBeLessThan(40);
  expect(await env.DB.prepare("SELECT COUNT(*) FROM product_groups WHERE updated_at=?").bind(initial).first("COUNT(*)")).toBe(99);
  const result = await handleApiRequest(new Request("http://localhost/api/products?q=atomic-count&page=1&pageSize=6"), env);
  const body = await result.json<{ items: Array<{ offers: Array<{shopId: string; shopProductCount: number}> }> }>();
  const offers = body.items.flatMap(item => item.offers).filter(offer => offer.shopId === id);
  expect(offers.length).toBeGreaterThan(0);
  expect(offers.every(offer => offer.shopProductCount === 99)).toBe(true);
});

it("rolls back a large snapshot if materialization fails and safely reapplies it after the failing condition is removed", async () => {
  const id = "atomic-retry";
  const snapshot = fixture(id, 751);
  const shop = await insertShop(id, snapshot);
  const saved = await persistShopSnapshot(env.DB, await shop(), snapshot, initial);
  const before = await shop();
  const affected = await env.DB.prepare("SELECT group_key FROM offers WHERE id=?").bind(id + ":0").first("group_key");
  const groupCount = () => env.DB.prepare("SELECT COUNT(*) FROM product_groups WHERE lead_shop_id=?").bind(id).first("COUNT(*)");
  await env.DB.prepare(`CREATE TRIGGER fixture_fail_catalog_delete BEFORE DELETE ON product_groups
    WHEN OLD.group_key = '${String(affected).replaceAll("'", "''")}'
    BEGIN SELECT RAISE(ABORT, 'fixture aggregate failure'); END`).run();
  try {
    await expect(persistShopSnapshot(env.DB, before, { ...snapshot, items: [] }, nextDay))
      .rejects.toThrow("fixture aggregate failure");
    expect(await groupCount()).toBe(751);
    expect((await shop()).content_hash).toBe(saved.contentHash);
    expect(await env.DB.prepare("SELECT COUNT(*) FROM offers WHERE shop_id=?").bind(id).first("COUNT(*)")).toBe(751);
  } finally {
    await env.DB.prepare("DROP TRIGGER fixture_fail_catalog_delete").run();
  }

  const result = await persistShopSnapshot(env.DB, await shop(), { ...snapshot, items: [] }, nextDay);
  expect(result.status).toBe("updated");
  expect(await groupCount()).toBe(0);
  expect(await env.DB.prepare("SELECT COUNT(*) FROM offers WHERE shop_id=?").bind(id).first("COUNT(*)")).toBe(0);
  await expect(persistShopSnapshot(env.DB, await shop(), { ...snapshot, items: [] }, nextDay))
    .resolves.toMatchObject({ status: "unchanged" });
});

it("rejects a simultaneous same-shop diff without clobbering newer content", async () => {
  const id = "atomic-stale";
  const snapshot = fixture(id, 2);
  const shop = await insertShop(id, snapshot);
  await persistShopSnapshot(env.DB, await shop(), snapshot, initial);
  const stale = await shop();
  const newer = structuredClone(snapshot);
  newer.items[0].price = 44;
  const updated = await persistShopSnapshot(env.DB, stale, newer, nextDay);
  await expect(persistShopSnapshot(env.DB, stale, snapshot, nextDay)).rejects.toThrow("同步期间已更新");
  expect((await shop()).content_hash).toBe(updated.contentHash);
  expect(await env.DB.prepare("SELECT price FROM offers WHERE id=?").bind(id + ":0").first("price")).toBe(44);
});

it("avoids unrelated index writes on pure stock and price updates", async () => {
  const id = "atomic-narrow";
  const snapshot = fixture(id, 100);
  const shop = await insertShop(id, snapshot);
  await persistShopSnapshot(env.DB, await shop(), snapshot, initial);

  const stock = observeD1(env.DB, true);
  snapshot.items[10].stockCount = 8;
  await persistShopSnapshot(stock.db, await shop(), snapshot, "2026-12-13T01:01:00.000Z");
  const quantum = stock.cost.statements.find(statement => statement.sql.startsWith("INSERT INTO offers"));
  expect(quantum?.rowsWritten).toBe(2);
  expect(quantum?.sql.split(" DO UPDATE SET ")[1]).not.toContain("price");
  expect(await env.DB.prepare("SELECT price, stock_count FROM offers WHERE id=?").bind(id + ":10").first())
    .toEqual({ price: 20, stock_count: 8 });

  const price = observeD1(env.DB, true);
  snapshot.items[10].price = 21.25;
  await persistShopSnapshot(price.db, await shop(), snapshot, "2026-12-13T01:02:00.000Z");
  const shopWrite = price.cost.statements.find(statement => statement.sql.startsWith("UPDATE shops"));
  expect(shopWrite?.sql).not.toContain("canonical_url");
  expect(shopWrite?.sql).not.toContain("product_count");
  expect(shopWrite?.rowsWritten).toBeLessThanOrEqual(4);
  expect(await env.DB.prepare("SELECT price, stock_count FROM offers WHERE id=?").bind(id + ":10").first())
    .toEqual({ price: 21.25, stock_count: 8 });
});
