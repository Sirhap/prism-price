/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { handleGetProducts } from "../src/routes/api";
import { observeD1 } from "../src/observability/d1Metrics";

const time = Date.parse("2026-12-16T08:00:05Z");
const recent = new Date(time - 30_000).toISOString();
const older = new Date(time - 86_430_000).toISOString();

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    ...[
      ["normal", "普通商店", null],
      ["featured", "目标商店 T%_", null],
      ["closed", "目标商店 已关", recent],
    ].map(([id, name, closed]) => env.DB.prepare(`INSERT INTO shops(id,shop_name,shop_url,canonical_url,next_sync_at,updated_at,last_closed_at)
      VALUES (?,?,?,?,?,?,?)`).bind(id,name,"https://fixture.invalid/"+id,"https://fixture.invalid/"+id,recent,recent,closed)),
    ...[
      ["ordinary", "样例 范围", "ChatGPT", 10, 1, 1],
      ["mixed", "样例 混合", "Codex", 4, 2, 2],
      ["hidden", "样例 缺货", "Codex", 2, 1, 1],
      ["closed-item", "样例 关闭", "ChatGPT", 1, 1, 1],
      ["older", "样例 旧观察", "Claude", 55, 1, 1],
      ["shop-match", "另一款", "Codex", 30, 1, 1],
      ["shop-match-lost", "不可命中", "Codex", 6, 2, 2],
    ].map(([key, title, brand, price, shopCount, offerCount]) => env.DB.prepare(`INSERT INTO product_groups
      (group_key,display_name,brand_group,shop_category,attr_type,attr_plan,attr_duration,min_price,median_price,max_price,
       shop_count,offer_count,lead_shop_id,lead_shop_name,lead_shop_url,lead_item_url,stock_status,offers_preview_json,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
        key,title,brand,"比较","ready","plus","month",price,price,price,shopCount,offerCount,"normal","普通商店",
        "https://fixture.invalid/normal","https://fixture.invalid/item/"+key,"normal","[]",recent,
      )),
    ...[
      ["ordinary", "normal", 10, 2, recent],
      ["mixed", "featured", 4, 0, recent], ["mixed", "normal", 24, 1, recent],
      ["hidden", "normal", 2, 0, recent],
      ["closed-item", "closed", 1, null, recent],
      ["older", "normal", 55, 0, older],
      ["shop-match", "featured", 30, 1, recent],
      ["shop-match-lost", "featured", 6, 0, recent], ["shop-match-lost", "normal", 36, 1, recent],
    ].map(([key,shop,price,stock,observed]) => env.DB.prepare(`INSERT INTO offers
      (id,group_key,shop_id,raw_name,clean_name,price,stock_count,last_observed_at,stock_status,item_url,updated_at,brand_group)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
        key+":"+shop,key,shop,"报价","报价",price,stock,observed,"normal","https://fixture.invalid/item/"+key,recent,"Codex",
      )),
    env.DB.prepare("INSERT INTO shop_rank_settings(shop_id,favorite_count) VALUES ('featured',10)"),
  ]);
});

it("关键词可见分支不重叠，保留价格、店名匹配、分面和各排序窗口", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  try {
    const read = async (params: Record<string,string>) => {
      const path = "/api/products?" + new URLSearchParams(params);
      const db = observeD1(env.DB);
      const actual = await handleGetProducts(new URL(path, "https://stock-branches.example"), { ...env, DB: db.db });
      // Full-scope cache uses the same 30-second cutoff, whereas localhost alone uses wall time.
      // Choose test instants whose inventory semantics match both paths.
      const reference = await handleGetProducts(new URL(path, "http://localhost"), env);
      expect(actual.status).toBe(200);
      expect(db.cost.rowsWritten).toBe(0);
      const body = await actual.json<{ items: { id: string; minPrice: number }[]; total: number }>();
      expect(body).toEqual(await reference.json());
      expect(new Set(body.items.map(x => x.id)).size).toBe(body.items.length);
      return body;
    };
    for (const sort of ["relevance", "price-asc", "updated-desc"]) {
      const recent = await read({ q: "样例", sort, hideRecentOutOfStock: "1" });
      expect(recent.total).toBe(3);
      expect(recent.items.map(x => [x.id, x.minPrice]).sort()).toEqual([
        ["mixed",24], ["older",55], ["ordinary",10],
      ]);
      expect((await read({ q: "样例", sort, hideLastSyncOutOfStock: "1" })).total).toBe(2);
      expect((await read({ q: "样例", sort, hideRecentOutOfStock: "1", maxPrice: "15" })).items.map(x => x.id)).toEqual(["ordinary"]);
      expect((await read({ q: "目标商店", sort, hideRecentOutOfStock: "1", facets: "0" })).items.map(x => x.id)).toEqual(["shop-match"]);
      expect((await read({ q: "T%_", sort, hideRecentOutOfStock: "1" })).items.map(x => x.id)).toEqual(["shop-match"]);
      expect((await read({ q: "样例", sort, hideRecentOutOfStock: "1", pageSize: "2", page: "2" })).items).toHaveLength(1);
    }
  } finally {
    clock.mockRestore();
  }
});

it("赞助按商品、店铺、自然结果排序，首页、搜索和翻页只提升可见报价", async ({ onTestFinished }) => {
  const now = time;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  onTestFinished(() => { clock.mockRestore(); });
  await env.DB.batch([
    env.DB.prepare("UPDATE shops SET canonical_url='https://wzyp.cn/shop/demo' WHERE id='featured'"),
    ...[
      ["shop", "https://pay.ldxp.cn/shop/demo/?utm_source=test"],
      ["item", "https://fixture.invalid/item/older"],
      ["duplicate", "https://fixture.invalid/item/older"],
    ].map(([id, link]) => env.DB.prepare(`INSERT INTO sponsor_ads
      (id,code_hash,code_hint,duration,unit,created_at,redeemed_at,expires_at,title,link_url)
      VALUES (?,?,?,1,'days',?,?,?,'推广',?)`).bind(id,id,id,now,now,now+86400000,link)),
  ]);
  const read = async (base: string, params = "") => {
    const response = await handleGetProducts(new URL("/api/products?" + params, base), env);
    const { items } = await response.json<{ items: { id: string; sponsored?: boolean }[] }>();
    return items.map(item => (item.sponsored ? "+" : "") + item.id);
  };
  for (const origin of ["http://localhost", "https://sponsored.example"]) {
    expect((await read(origin))[0]).toBe("+older");
    expect((await read(origin, "q=样例"))[0]).toBe("+older");
    expect((await read(origin, "sort=price-asc"))[0]).toBe("closed-item");
    const home = "hideRecentOutOfStock=1&sort=relevance&page=1&pageSize=6";
    expect((await read(origin, home)).slice(0, 2)).toEqual(["+older", "+shop-match"]);
    expect(await read(origin, home + "&q=样例&group=ChatGPT")).toEqual(["ordinary"]);
    const stock = "hideLastSyncOutOfStock=1";
    expect((await read(origin, stock))[0]).toBe("+shop-match");
    expect(await read(origin, stock + "&q=样例")).toEqual(["ordinary", "mixed"]);
    expect(await read(origin, stock + "&q=另一款")).toEqual(["+shop-match"]);
    expect(await read(origin, stock + "&pageSize=1&page=2")).toEqual(["ordinary"]);
  }
  await env.DB.prepare(`UPDATE offers SET price=32, raw_name='赞助商品原名', stock_count=5,
    item_url='https://fixture.invalid/item/promoted' WHERE id='mixed:featured'`).run();
  await env.DB.prepare(`UPDATE product_groups SET min_price=24, offers_preview_json=?
    WHERE group_key='mixed'`).bind(JSON.stringify([{ id: "mixed:normal", price: 24 }])).run();
  const mixed = await handleGetProducts(new URL("http://localhost/api/products?q=混合"), env);
  expect(await mixed.json()).toMatchObject({ items: [{
    name: "赞助商品原名", shopId: "featured", shopName: "目标商店 T%_", minPrice: 24,
    itemUrl: "https://fixture.invalid/item/promoted", sponsoredOffer: { price: 32 },
    offers: [{ id: "mixed:featured", price: 32, stockCount: 5 }, { id: "mixed:normal", price: 24 }],
  }] });
  await env.DB.prepare("UPDATE sponsor_ads SET review_status='pending' WHERE id <> 'shop'").run();
  expect((await read("http://localhost")).filter(id => id.startsWith("+"))).toHaveLength(3);
  await env.DB.prepare("UPDATE sponsor_ads SET review_status='approved', expires_at=? WHERE id='item'").bind(now).run();
  await env.DB.prepare("UPDATE sponsor_ads SET revoked_at=? WHERE id='shop'").bind(now).run();
  expect((await read("http://localhost")).some(id => id.startsWith("+"))).toBe(false);
  await env.DB.prepare("UPDATE sponsor_ads SET revoked_at=NULL WHERE id='shop'").run();
  await env.DB.prepare("UPDATE admin_settings SET sponsors_enabled=0").run();
  expect((await read("http://localhost")).some(id => id.startsWith("+"))).toBe(false);
});
