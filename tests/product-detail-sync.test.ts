/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { ingestPushedSnapshots } from "../src/collector/scheduler";
import { reviewedOfferSourceKey } from "../src/collector/etl/hashAndDiff";

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });

const details = "本商品提供中转站余额。一张兑换码可调用所有模型。";
const detailResponse = (description: string) => Response.json({ code: 1, data: { description } });

function pushedOffer(shopId: string, host: string, items: Array<[key: string, title: string]>) {
  const shopUrl = `https://${host}/shop/${shopId}`;
  const path = host === "www.16688.com.cn" ? "goods" : "item";
  return {
    shopId,
    shopUrl,
    snapshot: {
      shopName: shopId, canonicalUrl: shopUrl, telegram: "", shopSellCount: null,
      salesVisible: false, depositVisible: false, depositMoney: null,
      items: items.map(([itemKey, rawName]) => ({
        itemKey, rawName, shopCategory: "其它", price: 10, stockCount: 2,
        stockStatus: "low" as const, itemUrl: `https://${host}/${path}/${itemKey}`,
      })),
    },
  };
}

async function labels(shopId: string) {
  const { results } = await env.DB.prepare(
    "SELECT raw_name, brand_group FROM offers WHERE shop_id = ? ORDER BY id",
  ).bind(shopId).all();
  return results.map(row => [row.raw_name, row.brand_group]);
}

it("归类回填与组合会员筛选保留独立报价，来源目录改变后重新判断", async () => {
  const entry = pushedOffer("reviewed-categories", "example.test", [
    ["a", "100刀"], ["b", "Grok / Cursor 三合一订阅"], ["c", "Grok Premium 月卡"],
  ]);
  await ingestPushedSnapshots(env, [entry]);
  const offerId = `${entry.shopId}:a`;
  const groupKey = await env.DB.prepare("SELECT group_key FROM offers WHERE id = ?").bind(offerId).first("group_key");
  await env.DB.prepare(`UPDATE offers SET brand_group='中转', reviewed_brand_group='中转', reviewed_source_key=? WHERE id=?`)
    .bind(reviewedOfferSourceKey("100刀", "其它"), offerId).run();

  entry.snapshot.items[0].price = 18;
  await ingestPushedSnapshots(env, [entry]);
  expect(await env.DB.prepare("SELECT brand_group, group_key, price, attr_type FROM offers WHERE id=?").bind(offerId).first())
    .toMatchObject({ brand_group: "中转", group_key: groupKey, price: 18, attr_type: "api" });
  expect(await env.DB.prepare("SELECT brand_group FROM product_groups WHERE group_key=?").bind(groupKey).first("brand_group"))
    .toBe("中转");

  const response = await SELF.fetch(`http://localhost/api/products?group=${encodeURIComponent("组合会员")}`);
  expect(response.ok).toBe(true);
  const catalog = await response.json<{ total: number; items: Array<{ group: string }> }>();
  expect(catalog.total).toBeGreaterThan(0);
  expect(catalog.items.length).toBeGreaterThan(0);
  expect(catalog.items.every((row) => row.group === "组合会员")).toBe(true);

  entry.snapshot.items[0].shopCategory = "目录已改名";
  await ingestPushedSnapshots(env, [entry]);
  expect(await env.DB.prepare("SELECT brand_group FROM offers WHERE id=?").bind(offerId).first("brand_group"))
    .toBe("其它");
  expect((await labels(entry.shopId)).slice(1)).toEqual([["Grok / Cursor 三合一订阅", "组合会员"], ["Grok Premium 月卡", "Grok"]]);
});

it("按店限量补查，未变快照继续排查未核对的商品，成功后复用分类", async () => {
  const entry = pushedOffer("detail-budget", "pay.ldxp.cn", [
    ["a", "12刀"], ["b", "优惠月卡"], ["c", "独享"], ["d", "Claude Pro 月卡"],
    ["e", "Grok / Cursor 三合一订阅"], ["f", "苹果美区礼品卡"],
  ]);
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => detailResponse(details));
  try {
    const first = await ingestPushedSnapshots(env, [entry]);
    expect(first.updatedCount).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledWith("https://wzyp.cn/shopApi/Shop/goodsInfo",
      expect.objectContaining({ method: "POST", body: '{"goods_key":"a"}', redirect: "error" }));
    expect(await labels(entry.shopId)).toEqual([
      ["12刀", "中转"], ["优惠月卡", "中转"], ["独享", "其它"], ["Claude Pro 月卡", "Claude"],
      ["Grok / Cursor 三合一订阅", "组合会员"], ["苹果美区礼品卡", "其它"],
    ]);
    const second = await ingestPushedSnapshots(env, [entry]);
    expect(second.updatedCount).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect((await labels(entry.shopId))[2]).toEqual(["独享", "中转"]);
    expect((await ingestPushedSnapshots(env, [entry])).skippedUnchanged).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(3);
    const cached = await env.DB.prepare("SELECT classification FROM offer_classification_details WHERE offer_id = ?")
      .bind(entry.shopId + ":a").first<string>("classification");
    expect(cached).toContain('"brandGroup":"中转"');
    expect(cached).not.toContain(details);
  } finally {
    fetcher.mockRestore();
  }
});

it("16688 部分快照只补查本次出现的商品，详情限流时保留历史分类", async () => {
  const entry = pushedOffer("detail-market", "www.16688.com.cn", [["a", "12刀"], ["b", "22刀"]]);
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () => detailResponse(details));
  try {
    await ingestPushedSnapshots(env, [entry]);
    expect(fetcher).toHaveBeenCalledWith("https://www.16688.com.cn/shopApi/goods/detail",
      expect.objectContaining({ body: '{"goods_no":"a"}' }));
    await env.DB.prepare("UPDATE offer_classification_details SET checked_at='2020-01-01' WHERE offer_id IN (?, ?)")
      .bind(entry.shopId + ":a", entry.shopId + ":b").run();
    fetcher.mockReset().mockResolvedValue(new Response(null, { status: 429 }));
    await ingestPushedSnapshots(env, [{ ...entry, partial: true, snapshot: {
      ...entry.snapshot, items: [{ ...entry.snapshot.items[1], stockCount: 0 }],
    } }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: '{"goods_no":"b"}' }));
    expect(await labels(entry.shopId)).toEqual([["12刀", "中转"], ["22刀", "中转"]]);
    expect(await env.DB.prepare("SELECT stock_count FROM offers WHERE id = ?")
      .bind(entry.shopId + ":b").first("stock_count")).toBe(0);
  } finally {
    fetcher.mockRestore();
  }
});

it("CatFK 单件详情超出大小限制时继续处理其他报价，报价删除时清理缓存", async () => {
  const entry = pushedOffer("detail-catfk", "catfk.com", [["a", "12刀"], ["b", "22刀"]]);
  const fetcher = vi.spyOn(globalThis, "fetch")
    .mockImplementationOnce(async () => detailResponse("a".repeat(70_000)))
    .mockImplementationOnce(async () => detailResponse(details));
  try {
    await ingestPushedSnapshots(env, [entry]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledWith("https://catfk.com/shopApi/Shop/goodsInfo",
      expect.objectContaining({ body: '{"goods_key":"b"}' }));
    expect(await labels(entry.shopId)).toEqual([["12刀", "其它"], ["22刀", "中转"]]);
    await ingestPushedSnapshots(env, [{ ...entry, snapshot: { ...entry.snapshot, items: [] } }]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM offer_classification_details WHERE offer_id IN (?, ?)")
      .bind(entry.shopId + ":a", entry.shopId + ":b").first("count")).toBe(0);
  } finally {
    fetcher.mockRestore();
  }
});
