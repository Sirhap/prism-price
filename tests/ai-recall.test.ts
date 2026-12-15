/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { classifyIntent, exactBudget } from "../src/ai/intent";
import { queryOffers } from "../src/ai/catalog";
import { handleAiRequest, type AiAssistantPayload } from "../src/routes/ai";

const runtime = { ...env, DB: env.DB, AI_API_BASE: "https://mock.invalid/v1", AI_API_KEY: "test-only", AI_MODEL: "mock" };
const request = (q: string, withModel = false) => handleAiRequest(new Request("http://localhost/api/ai", {
  method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.15" },
  body: JSON.stringify({ question: q }),
}), withModel ? runtime : env).then(res => res.json<AiAssistantPayload>());

const now = new Date().toISOString();
const targets = [
  ["code-us", "梧桐俱乐部", "克劳德 Claude Code Max 独立账号", "Claude", "ready", "", "month", "us", 28, 3],
  ["code-hk", "浮云卡网", "Claude Code Max 独享", "Claude", "ready", "", "month", "hk", 12, 2],
  ["code-out", "梧桐俱乐部", "Claude Code Max 独享", "Claude", "ready", "", "month", "us", 15, 0],
  ["code-unknown", "梧桐俱乐部", "Claude Code Max 独享", "Claude", "ready", "", "month", "us", 1, null],
  ["code-year", "浮云卡网", "Claude Code Max 独享", "Claude", "ready", "", "year", "us", 9, 3],
  ["claude-pro", "梧桐俱乐部", "Claude Pro 拼车", "Claude", "ready", "pro", "month", "us", 8, 10],
  ["relay", "梧桐俱乐部", "Claude API 中转 余额充值", "中转", "api", "", "", "", 19, 8],
  // Redacted title shapes from the real-browser failure. Stored type/plan were ready/plus.
  ["plus-free-eligibility", "梧桐俱乐部", "Plus零元试用资格号（不是成品Plus！！！）", "ChatGPT", "ready", "plus", "", "", 0.5, 4],
  ["plus-random-eligibility", "浮云卡网", "Plus半价域名资格账号，试用1-3个月随机（不是 成 品 Plus）", "ChatGPT", "ready", "plus", "", "", 0.98, 4],
  ["plus-promo-eligibility", "梧桐俱乐部", "一个月 Plus 半价资格号", "ChatGPT", "ready", "plus", "month", "", 1.58, 4],
  ["plus-explicit-not-ready", "梧桐俱乐部", "GPT Plus 折扣月卡（并非 成品 Plus）", "ChatGPT", "ready", "plus", "month", "", 1.59, 4],
  ["plus-not-activated", "梧桐俱乐部", "GPT Plus 折扣月卡（未 开通 Plus）", "ChatGPT", "ready", "plus", "month", "", 1.6, 4],
  ["plus-trial-only", "梧桐俱乐部", "GPT Plus 试用账号", "ChatGPT", "ready", "plus", "month", "", 1.7, 4],
  ["plus-paid-discount", "梧桐俱乐部", "GPT Plus 半价优惠 成品号 已开通 正式月卡（非资格号）", "ChatGPT", "ready", "plus", "month", "", 15, 4],
  ["gpt-plus-shared", "梧桐俱乐部", "GPT Plus 共享席位 拼车月卡", "ChatGPT", "ready", "plus", "month", "", 2, 4],
  ["gpt-plus-code", "梧桐俱乐部", "GPT Plus CDK 充值月卡", "ChatGPT", "cdk", "plus", "month", "", 3, 4],
  ["gpt-plus-api", "梧桐俱乐部", "GPT Plus API 中转", "ChatGPT", "api", "plus", "", "", 4, 4],
  ["gpt-plus-week", "梧桐俱乐部", "GPT Plus 成品号 独享周卡", "ChatGPT", "ready", "plus", "week", "", 12, 4],
  ["gpt-plus-month", "浮云卡网", "GPT Plus 成品号 月卡", "ChatGPT", "ready", "plus", "month", "", 23, 4],
  ["gpt-plus-unmarked", "梧桐俱乐部", "GPT Plus 成品号", "ChatGPT", "ready", "plus", "", "", 26, 4],
  ["gpt4", "梧桐俱乐部", "GPT4月卡", "ChatGPT", "ready", "", "month", "", 20, 4],
  ["gpt4o", "梧桐俱乐部", "GPT4o月卡", "ChatGPT", "ready", "", "month", "", 10, 4],
  ["antigrav", "梧桐俱乐部", "Antigravity Pro 年卡 独享", "Antigravity", "ready", "pro", "year", "", 99, 5],
  ["netflix", "梧桐俱乐部", "奈飞 Netflix 季卡", "影音会员", "ready", "", "quarter", "", 23, 3],
  ["spotify", "梧桐俱乐部", "Spotify 季卡", "影音会员", "ready", "", "quarter", "", 8, 3],
  ["office", "梧桐俱乐部", "微软365 月卡", "软件工具", "ready", "", "month", "", 15, 3],
] as const;

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const shop of ["梧桐俱乐部", "浮云卡网"]) await env.DB.prepare(
    "INSERT INTO shops(id,shop_name,shop_url,canonical_url,next_sync_at,updated_at) VALUES (?,?,?,?,?,?)",
  ).bind(shop, shop, "https://example.test/" + shop, "https://example.test/" + shop, now, now).run();
  await env.DB.prepare("UPDATE shops SET submitted_integration_code='Public_Code', product_count=1, product_summary_json=? WHERE id=?")
    .bind(JSON.stringify([{ group: "Claude", count: 1 }]), "梧桐俱乐部").run();
  await env.DB.batch(targets.map(([id, shop, title, group, type, plan, duration, region, money, stock]) => env.DB.prepare(
    `INSERT INTO offers(id,shop_id,group_key,raw_name,clean_name,brand_group,attr_type,attr_plan,attr_duration,attr_region,
      price,stock_count,stock_status,item_url,last_observed_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(id, shop, id, title, title, group, type, plan, duration, region, money, stock, "sufficient", `https://example.test/p/${id}`, now, now)));
  // A normalized product label may have stripped the negative seller wording.
  await env.DB.prepare("UPDATE offers SET clean_name=? WHERE id=?")
    .bind("GPT Plus 成品号 折扣月卡", "plus-explicit-not-ready").run();
});

afterEach(() => vi.restoreAllMocks());

describe("真实报价词与规格回归", () => {
  it.each([
    ["CluadeCode Max美区月卡独享有货，预算三十元", ["code-us"]],
    ["只看缺货的 Claude Code 美区一个月", ["code-out"]],
    ["Claude Code 美区月卡库存未知", ["code-unknown"]],
    ["Claude API 中转余额 25元以内", ["relay"]],
    ["反重力 Pro 年卡 独享", ["antigrav"]],
    ["网飞 季卡最便宜", ["netflix"]],
    ["Office365 月卡 预算20", ["office"]],
    ["GPT-4月卡", ["gpt4"]],
    ["GPT4o月卡", ["gpt4o"]],
    ["浮云卡网 Claude Code 美区月卡", []],
    ["Claude Code 美区月卡 不要缺货 20块以内", []],
  ] as const)("%s 命中正确报价", async (question, expected) => {
    const result = await request(question);
    expect(result.meta.source).toBe("rule");
    expect(result.items?.map(item => item.itemUrl?.split("/").at(-1))).toEqual(expected);
    expect(result.total).toBe(expected.length);
  });

  it("低价的gpt plus 成品号：按标价返回成品账号并保留各自周期", async () => {
    const text = "低价的gpt plus 成品号";
    expect(classifyIntent(text).filters).toMatchObject({ group: "ChatGPT", plan: "plus", type: "ready", sort: "price-asc" });
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not call model"));
    const p = await request(text, true);
    expect(p.items?.map(({ itemUrl, minPrice, duration }) => [itemUrl?.split("/").at(-1), minPrice, duration])).toEqual([
      ["gpt-plus-week", 12, "week"], ["plus-paid-discount", 15, "month"],
      ["gpt-plus-month", 23, "month"], ["gpt-plus-unmarked", 26, ""],
    ]);
    expect(p.message).toContain("周期不同");
    expect(p.items?.[1].name).not.toContain("独享");
    expect(p.items?.[2].name).not.toContain("独享");
    expect(p.items?.[3].name).not.toContain("独享");
    expect(p.message).toContain("资格号");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("资格号屏蔽只影响明确查 Plus 成品号，不会移除整类目录或折扣成品", async () => {
    const common = { group: "ChatGPT", plan: "plus", type: "ready", sort: "price-asc" };
    const broad = await queryOffers(env.DB, common);
    expect(broad.items[0].minPrice).toBe(0.5);
    const exact = await queryOffers(env.DB, { ...common, ready_account_only: true });
    expect(exact.items.map(item => item.minPrice)).toEqual([12, 15, 23, 26]);
    expect(exact.items[1].name).toContain("半价优惠");
    expect(exact.items[1].name).toContain("已开通");
  });

  it("明确约束不调用模型或悄悄放宽，结果包含可核对的规格和价格", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not call model"));
    const p = await request("Claude Code Max美区月卡独享有货，预算三十元", true);
    expect(p.items).toEqual([expect.objectContaining({ minPrice: 28, type: "ready", duration: "month" })]);
    expect(p.message).toContain("≤30元");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("模型空查询不再掩盖站内产品", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const last = JSON.parse(String(init?.body)).messages.at(-1);
      return Response.json({ choices: [{ message: last.role === "tool" ? { content: "没有" } : {
        tool_calls: [{ type: "function",
          function: { name: "search_products", arguments: JSON.stringify({ q: "不存在的词" }) } }],
      } }] });
    });
    const p = await request("哪家 Claude 最便宜", true);
    expect(p.meta.source).toBe("rule");
    expect(p.items?.length).toBeGreaterThan(0);
    expect(p.items?.some(item => item.group !== "Claude")).toBe(false);
  });

  it("找店铺的公开对接码不会错误返回商品卡，也不调用模型", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not call model"));
    const result = await request("哪家店有 Claude 对接码", true);
    expect(result).toMatchObject({ type: "answer", total: 1, meta: { source: "rule" } });
    expect(result.apiUrl).toContain("/api/shops?");
    expect(result.apiUrl).toContain("brands=Claude");
    expect(result.apiUrl).toContain("hasIntegrationCode=1");
    expect(result.message).toContain("梧桐俱乐部");
    expect(result.items).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("预算语义与冲突不报成无货，非人民币价格不冒充人民币", async () => {
    expect(exactBudget("ChatGPT 月付 18.49元以内")).toEqual({ max_price: 18.49 });
    expect(exactBudget("20–50 元")).toEqual({ min_price: 20, max_price: 50 });
    expect(exactBudget(" under 30 CNY")).toEqual({ max_price: 30 });
    expect((await request("Claude 50到20元")).message).toContain("确认价格范围");
    expect((await request("GPT 成品账号预算15 USD")).message).toContain("外币");
    expect((await request("Claude 美区港区")).message).toContain("多个商品地区");
    expect(classifyIntent("Claude Code 月卡").filters.q).toBe("code");
  });
});
