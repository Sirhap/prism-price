/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { CatalogInputError, queryOffers } from "../src/ai/catalog";
import { handleAiRequest } from "../src/routes/ai";
import { runAgentWithOutcome } from "../src/ai/agent";

declare global {
  namespace Cloudflare {
    interface Env { TEST_MIGRATIONS: D1Migration[] }
  }
}

const now = Date.now();
const fresh = new Date(now - 60000).toISOString();
const old = new Date(now - 3 * 86400000).toISOString();
const config = { apiKey: "test-only", model: "mock", baseUrl: "https://mock.invalid" };
const ask = (question: string) => handleAiRequest(new Request("http://localhost/api/ai", {
  method: "POST", body: JSON.stringify({ question }),
}), env);

function offer(id: string, shop: string, price: number, count: number | null, group = "same", status = "sufficient") {
  return env.DB.prepare(`INSERT INTO offers (id,shop_id,group_key,raw_name,clean_name,brand_group,
    attr_type,attr_plan,attr_duration,price,stock_count,stock_status,item_url,last_observed_at,updated_at)
    VALUES (?,?,?,'测试套餐 原始限定词','测试套餐','Claude','cdk','pro','month',?,?,?,?,?,?)`)
    .bind(id, shop, group, price, count, status, 'https://example.test/' + id, old, old);
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const shops = ["甲店", "乙店", "闭店", "旧店"].map(name =>
    env.DB.prepare(`INSERT INTO shops (id,shop_name,shop_url,canonical_url,next_sync_at,updated_at,last_full_sync_at,
      last_closed_at,description,last_error,shop_sell_count,deposit_money)
      VALUES (?,?,?,?,?,?,?,?, 'Telegram: secret_contact', 'internal-error', 73913, 49234)`)
      .bind(name, name, 'https://example.test/' + name, 'https://example.test/' + name, fresh, fresh,
        name === "旧店" ? old : fresh, name === "闭店" ? fresh : null));
  await env.DB.batch([
    ...shops,
    offer("cheap", "甲店", 9, 1), offer("wanted", "乙店", 18.5, 23456),
    offer("empty", "乙店", 2, 0), offer("unknown", "乙店", 3, null),
    offer("closed", "闭店", 1, 2), offer("stale", "旧店", 5, null, "same", "reported_sufficient"),
    ...Array.from({ length: 12 }, (_, i) => offer("other" + i, "甲店", 20 + i, 7, "other" + i)),
  ]);
});
afterEach(() => { vi.restoreAllMocks(); });

it("同款先过滤店铺、库存和实际单价，价格与链接属于同一报价，无需商品聚合表", async () => {
  const result = await queryOffers(env.DB, {
    group: "Claude", q: "原始限定词", type: "recharge", shop_id: "乙店", stock: "available",
    min_price: 18.5, max_price: 18.5, synced_within_hours: 1,
  }, now);
  expect(result.items).toEqual([expect.objectContaining({
    name: "测试套餐", minPrice: 18.5, shopName: "乙店", shopCount: 1, itemUrl: "https://example.test/wanted",
    stockStatus: "sufficient", lastSyncedAt: fresh,
  })]);
  expect(result.content).not.toMatch(/23456|stock_count|secret_contact|internal-error/);
  const byName = await queryOffers(env.DB, { q: "乙店", stock: "available" });
  expect(byName.items[0].minPrice).toBe(18.5);
});

it("库存未知、明确缺货、近期补货、关店分开处理", async () => {
  const search = (stock: string) => queryOffers(env.DB, { shop_name: "乙店", stock });
  expect((await search("unknown")).items[0].minPrice).toBe(3);
  expect((await search("out")).items[0].stockStatus).toBe("out");
  expect((await search("recent")).items[0].minPrice).toBe(3);
  expect((await search("available")).items[0].minPrice).toBe(18.5);
  expect((await queryOffers(env.DB, { shop_id: "闭店", stock: "any" })).total).toBe(0);
  expect((await queryOffers(env.DB, { shop_id: "旧店", stock: "available" })).total).toBe(1);
  expect((await queryOffers(env.DB, { shop_id: "旧店", synced_within_hours: 24 })).total).toBe(0);
});

it("统计覆盖全部匹配报价，翻页不影响总数和不同店铺的最低价", async () => {
  const args = { stock: "available", synced_within_hours: 24 };
  const overall = await queryOffers(env.DB, { ...args, group_by: "overall" });
  expect(JSON.parse(overall.content).items[0]).toMatchObject({
    offerCount: 14, productCount: 13, shopCount: 2, minPrice: 9, maxPrice: 31, avgPrice: 23.82,
  });
  const grouped = await queryOffers(env.DB, { ...args, group_by: "shop" });
  expect(grouped.items.map(i => i.minPrice)).toEqual([9, 18.5]);
  const page = await queryOffers(env.DB, { ...args, page: 2, sort: "price-asc" });
  expect(page.total).toBe(13);
  expect(page.items.map(i => i.minPrice)).toEqual([29, 30, 31]);
});

it("过滤值按字面匹配，拒绝任意 SQL、列名及无效参数", async () => {
  expect((await queryOffers(env.DB, { shop_id: "' OR 1=1 --" })).total).toBe(0);
  for (const args of [{ sql: "select * from admin_settings" }, { group_by: "__proto__" }, { max_price: -1 }, { group: "not-a-group" }]) {
    await expect(queryOffers(env.DB, args)).rejects.toBeInstanceOf(CatalogInputError);
  }
});

it("模型工具读取店铺和逐条明细，隐藏联系方式、销量和内部报错", async () => {
  const replies: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const last = body.messages.at(-1);
    if (last.role === "tool") replies.push(last.content);
    const calls = [
      ["search_shops", { q: "乙店", only_in_stock: true }],
      ["get_shop_detail", { shop_id: "乙店" }],
      ["search_products", { shop_id: "乙店", stock: "available", group_by: "offer" }],
    ];
    const call = calls[replies.length];
    return Response.json({ choices: [{ message: call ? {
      tool_calls: [{ type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }],
    } : { content: "乙店报价 18.50 元" } }] });
  });
  const { result } = await runAgentWithOutcome(env, "乙店 Claude 有货吗？", config);
  expect(result?.items?.[0].minPrice).toBe(18.5);
  expect(JSON.parse(replies[0]).shops[0].name).toBe("乙店");
  expect(JSON.parse(replies[1])).toMatchObject({ sales: null, deposit: null });
  expect(replies.join(" ")).not.toMatch(/23456|73913|49234|secret_contact|internal-error/);
});

it("无模型时直接查库，报价更新后同一个问题不会返回旧价格", async () => {
  const question = "Claude 月付有货哪家最便宜";
  const first = await (await ask(question)).json<{ items: { minPrice: number }[] }>();
  expect(first.items[0].minPrice).toBe(5);
  await env.DB.prepare("UPDATE offers SET price=25 WHERE id='stale'").run();
  const second = await (await ask(question)).json<{ items: { minPrice: number }[]; meta: { cached: boolean } }>();
  expect(second.items[0].minPrice).toBe(9);
  expect(second.meta.cached).toBe(false);
});

it("规则模式识别指定店和小数预算，不让同款低价覆盖指定店的报价", async () => {
  const included = await (await ask("乙店 Claude 月付有货，18.5元以内")).json<{ items: { minPrice: number }[] }>();
  expect(included.items[0].minPrice).toBe(18.5);
  const excluded = await (await ask("乙店 Claude 月付有货，预算18.49元")).json<{ items: unknown[] }>();
  expect(excluded.items).toEqual([]);
});

it("模型没有查数据就回答比价时，使用查询结果替代未核实的数字", async () => {
  const runtime = { ...env, DB: env.DB, AI_API_BASE: config.baseUrl, AI_API_KEY: config.apiKey, AI_MODEL: config.model };
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ choices: [{ message: { content: "最低 0.01 元" } }] }));
  const response = await handleAiRequest(new Request("http://localhost/api/ai", {
    method: "POST", body: JSON.stringify({ question: "乙店 Claude 有货多少钱" }),
  }), runtime);
  const result = await response.json<{ message: string; items: { minPrice: number }[] }>();
  expect(result.message).not.toContain("0.01");
  expect(result.items[0].minPrice).toBe(18.5);
});

it("重复商品问题重新调用模型核验，严格取当前店铺和价格", async () => {
  const runtime = { ...env, DB: env.DB, AI_API_BASE: config.baseUrl, AI_API_KEY: config.apiKey, AI_MODEL: config.model };
  const observed: number[] = [];
  const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const question = JSON.parse(body.messages.at(-1).content);
    expect(body.tools[0].function.name).toBe("select_catalog_candidates");
    expect(question.candidates).toHaveLength(1);
    const candidate = question.candidates[0];
    observed.push(candidate.priceCny);
    return Response.json({ choices: [{ message: {
      tool_calls: [{ type: "function", function: {
        name: "select_catalog_candidates",
        arguments: JSON.stringify({ matches: [{ id: candidate.id, selectionEvidence: candidate.rawTitle }] }),
      } }],
    } }] });
  });
  const search = async () => {
    const response = await handleAiRequest(new Request("http://localhost/api/ai", {
      method: "POST", body: JSON.stringify({ question: "乙店 Claude 有货最低价" }),
    }), runtime);
    return response.json<{ message: string; items: { minPrice: number }[]; meta: { source: string; cached: boolean } }>();
  };
  try {
    expect((await search()).items[0].minPrice).toBe(18.5);
    await env.DB.prepare("UPDATE offers SET price=32.5 WHERE id='wanted'").run();
    const latest = await search();
    expect(latest.meta).toEqual({ source: "model", cached: false });
    expect(latest.items[0].minPrice).toBe(32.5);
    expect(observed).toEqual([18.5, 32.5]);
    expect(mock).toHaveBeenCalledTimes(2);
  } finally {
    await env.DB.prepare("UPDATE offers SET price=18.5 WHERE id='wanted'").run();
  }
});
