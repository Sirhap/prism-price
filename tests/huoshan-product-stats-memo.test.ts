import { describe, expect, it } from "vitest";
import { createMemoryCache } from "../deploy/huoshan/memory-cache";
import { createProductStatsMemo } from "../deploy/huoshan/product-stats-memo";
import { configureLocalResponseStore } from "../src/cache/responseStore";
import { normalizeProductQuery } from "../src/routes/search";
import {
  cachedProductStats, configureLocalProductStatsMemo, summarizeProducts, type ProductStatBucket,
} from "../src/routes/productStats";

const bucket = (key: string, price: number): ProductStatBucket => ({
  brand_group: "Codex", normalized_type: "ready", normalized_plan: "plus", attr_duration: "month",
  min_price: price, groups: 1, offers: 1, keys: [key],
});

describe("自托管商品统计缓存", () => {
  it("限定返回主键数量不改变总数和筛选统计", () => {
    const buckets = Array.from({ length: 700 }, (_, index) => bucket(`g-${index}`, 10));
    const query = normalizeProductQuery(new URLSearchParams("group=Codex"));
    const complete = summarizeProducts(buckets, query);
    const bounded = summarizeProducts(buckets, query, 501);
    expect(bounded.groupKeys).toEqual(complete.groupKeys.slice(0, 501));
    expect({ ...bounded, groupKeys: [] }).toEqual({ ...complete, groupKeys: [] });
  });

  it("复用统计并保持价格筛选结果，版本、域名和过期时间变化后重新读取", async () => {
    let now = 1_000;
    let loads = 0;
    const memo = createProductStatsMemo(16 * 1024, () => now);
    configureLocalProductStatsMemo(memo);
    const url = new URL("https://memo.example/");
    const value = [bucket("cheap", 5), bucket("expensive", 50)];
    const load = async () => { loads += 1; return value; };

    const first = await cachedProductStats(url, "product-stats:v1:", load, 5);
    const second = await cachedProductStats(url, "product-stats:v1:", load, 5);
    expect(second).toBe(first);
    expect(loads).toBe(1);
    const query = normalizeProductQuery(new URLSearchParams("minPrice=10&maxPrice=100"));
    expect(summarizeProducts(second, query).groupKeys).toEqual(["expensive"]);

    await cachedProductStats(url, "product-stats:v2:", load, 5);
    await cachedProductStats(new URL("https://other.example/"), "product-stats:v2:", load, 5);
    expect(loads).toBe(3);
    now += 5_000;
    await cachedProductStats(new URL("https://other.example/"), "product-stats:v2:", load, 5);
    expect(loads).toBe(4);
  });

  it("超出限制时使用原序列化缓存，避免反复读取数据库", async () => {
    let loads = 0;
    configureLocalResponseStore(createMemoryCache(100_000, 10));
    configureLocalProductStatsMemo(createProductStatsMemo(1));
    const url = new URL("https://oversized.example/");
    const value = [bucket("large", 10)];
    const load = async () => { loads += 1; return value; };
    expect(await cachedProductStats(url, "product-stats:v1:", load)).toEqual(value);
    expect(await cachedProductStats(url, "product-stats:v1:", load)).toEqual(value);
    expect(loads).toBe(1);
  });

  it("不同搜索词淘汰解析缓存后仍可命中序列化缓存，且不会延长过期时间", async () => {
    let now = 1_000;
    let loads = 0;
    configureLocalResponseStore(createMemoryCache(100_000, 10, () => now));
    configureLocalProductStatsMemo(createProductStatsMemo(100_000, () => now, 2));
    const url = new URL("https://search-scopes.example/");
    const load = async () => { loads += 1; return [bucket("result", 10)]; };
    for (const key of ["one", "two", "three"]) {
      await cachedProductStats(url, `product-stats:v1:${key}`, load, 5, true);
    }
    expect(loads).toBe(3);
    now += 4_900;
    expect(await cachedProductStats(url, "product-stats:v1:one", load, 5, true)).toEqual([bucket("result", 10)]);
    expect(loads).toBe(3);
    now += 100;
    await cachedProductStats(url, "product-stats:v1:one", load, 5, true);
    expect(loads).toBe(4);
  });

  it("库存目录复用解析后的排序结果，并与普通统计共用两个缓存名额", async () => {
    let now = 1_000;
    configureLocalResponseStore(createMemoryCache(100_000, 10, () => now));
    configureLocalProductStatsMemo(createProductStatsMemo(100_000, () => now, 2));
    const url = new URL("https://stock-memo.example/");
    const stock = { buckets: [bucket("cheap", 5), bucket("expensive", 50)], orderedKeys: ["expensive", "cheap"] };
    let loads = 0;
    const load = async () => { loads += 1; return stock; };
    const readStock = () => cachedProductStats(url, "stock-catalog:v1", load, 30, true);

    const first = await readStock();
    expect(await readStock()).toBe(first);
    await cachedProductStats(url, "product-stats:v1", async () => [bucket("a", 10)]);
    await cachedProductStats(url, "product-stats:v2", async () => [bucket("b", 10)]);
    const fromSerializedCache = await readStock();
    expect(fromSerializedCache).toEqual(first);
    expect(fromSerializedCache).not.toBe(first);
    expect(loads).toBe(1);

    now += 30_000;
    await readStock();
    expect(loads).toBe(2);
  });

  it("不同请求的并发读取不会共享进行中的请求", async () => {
    configureLocalProductStatsMemo(createProductStatsMemo());
    const url = new URL("https://concurrent.example/");
    const pending: Array<(value: ProductStatBucket[]) => void> = [];
    const load = () => new Promise<ProductStatBucket[]>((resolve) => pending.push(resolve));
    const first = cachedProductStats(url, "product-stats:v1:", load);
    const second = cachedProductStats(url, "product-stats:v1:", load);
    expect(pending).toHaveLength(2);
    pending[0]([bucket("first", 1)]);
    pending[1]([bucket("second", 2)]);
    expect((await first)[0].keys).toEqual(["first"]);
    expect((await second)[0].keys).toEqual(["second"]);
  });
});
