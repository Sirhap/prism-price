/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });

interface ShopListBody {
  total: number;
  appliedBrands: string[];
  facets: { brands: Record<string, number> };
  shops: Array<{ id: string }>;
}

async function listShops(query: string): Promise<ShopListBody> {
  const response = await SELF.fetch(`http://localhost/api/shops?page=1&pageSize=20&${query}`);
  expect(response.status).toBe(200);
  return await response.json() as ShopListBody;
}

it("店铺列表支持品牌多选筛选、计数与非法值容错", async () => {
  const entries: Array<[string, string]> = [
    ["brand-chatgpt", '[{"group":"ChatGPT","count":3,"items":[]},{"group":"Claude","count":1,"items":[]}]'],
    ["brand-claude", '[{"group":"Claude","count":2,"items":[]}]'],
    ["brand-empty", "[]"],
    ["brand-broken", "not json"],
    ["brand-zero", '[{"group":"ChatGPT","count":0,"items":[]}]'],
  ];
  for (const [id, summary] of entries) {
    await env.DB.prepare("INSERT INTO shops (id,shop_name,shop_url,canonical_url,adapter_type,system_type,next_sync_at,updated_at,product_count,product_summary_json) VALUES (?,?,?,?,?,'unknown',?,?,?,?)")
      .bind(id, id, `https://example.com/shop/${id}`, `https://example.com/shop/${id}`, "push_ingest", "2026-01-01", "2026-01-01", summary === "[]" ? 0 : 1, summary).run();
  }

  const all = await listShops("q=brand-");
  expect(all.appliedBrands).toEqual([]);
  expect(all.facets.brands.ChatGPT).toBe(1);
  expect(all.facets.brands.Claude).toBe(2);

  const single = await listShops("q=brand-&brands=ChatGPT");
  expect(single.appliedBrands).toEqual(["ChatGPT"]);
  expect(single.total).toBe(1);
  expect(single.shops.map((shop) => shop.id)).toEqual(["brand-chatgpt"]);

  const multi = await listShops("q=brand-&brands=Claude,ChatGPT");
  expect(multi.appliedBrands).toEqual(["ChatGPT", "Claude"]);
  expect(multi.total).toBe(2);
  expect(multi.shops.map((shop) => shop.id).sort()).toEqual(["brand-chatgpt", "brand-claude"]);

  const repeated = await listShops("q=brand-&brands=Claude&brand=ChatGPT");
  expect(repeated.appliedBrands).toEqual(["ChatGPT", "Claude"]);
  expect(repeated.total).toBe(2);

  const invalid = await listShops("q=brand-&brands=%E4%B8%8D%E5%AD%98%E5%9C%A8%E7%9A%84%E5%93%81%E7%89%8C");
  expect(invalid.appliedBrands).toEqual([]);
  expect(invalid.total).toBe(all.total);

  const none = await listShops("q=brand-&brands=Gemini");
  expect(none.total).toBe(0);
  expect(none.shops).toEqual([]);
});
