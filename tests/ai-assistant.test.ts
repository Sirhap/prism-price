/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, SELF, env, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runAgentWithOutcome } from "../src/ai/agent";
import { classifyIntent } from "../src/ai/intent";
import { matchKnowledge, QUICK_QUESTIONS } from "../src/ai/knowledge";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("意图规则分类", () => {
  it("识别品牌、时长与低价排序", () => {
    const result = classifyIntent("便宜的 Claude 月付");
    expect(result.intent).toBe("compare");
    expect(result.filters.group).toBe("Claude");
    expect(result.filters.duration).toBe("month");
    expect(result.filters.sort).toBe("price-asc");
  });

  it("识别品牌与最便宜诉求", () => {
    const result = classifyIntent("ChatGPT 哪家最便宜");
    expect(result.intent).toBe("compare");
    expect(result.filters.group).toBe("ChatGPT");
    expect(result.filters.sort).toBe("price-asc");
  });

  it("识别价格区间", () => {
    const result = classifyIntent("10元以内的 Claude");
    expect(result.intent).toBe("compare");
    expect(result.filters.price).toBe("under-10");
  });

  it("识别指南类问题", () => {
    expect(classifyIntent("对接码怎么用").intent).toBe("guide");
    expect(classifyIntent("怎么开店").intent).toBe("guide");
    expect(classifyIntent("开店要多少钱").intent).toBe("guide");
  });

  it("识别新增分类、商品类型与边界", () => {
    const kimi = classifyIntent("便宜的 Kimi 月付");
    expect(kimi.intent).toBe("compare");
    expect(kimi.filters.group).toBe("Kimi");
    expect(kimi.filters.duration).toBe("month");

    const bundle = classifyIntent("xAI组合会员 多少钱");
    expect(bundle.intent).toBe("compare");
    expect(bundle.filters.group).toBe("组合会员");

    const ready = classifyIntent("ChatGPT 成品号");
    expect(ready.filters.group).toBe("ChatGPT");
    expect(ready.filters.type).toBe("ready");

    const pro50 = classifyIntent("ChatGPT pro50 套餐");
    expect(pro50.filters.plan).toBe("all");

    const fallbackQ = classifyIntent("便宜的 Notion");
    expect(fallbackQ.intent).toBe("compare");
    expect(fallbackQ.filters.group).toBe("all");
    expect(fallbackQ.filters.q).toBe("notion");
  });

  it("无明确意图时归为 chat", () => {
    expect(classifyIntent("你好").intent).toBe("chat");
  });
});

describe("知识库召回", () => {
  it("按关键词召回对接码说明", () => {
    const snippets = matchKnowledge("对接码怎么用");
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets[0].id).toBe("integration-code");
  });

  it("支持英文关键词与新增站点说明", () => {
    expect(matchKnowledge("How to open a store")[0]?.id).toBe("open-store");
    expect(matchKnowledge("为什么触发人机验证")[0]?.id).toBe("verification");
    expect(matchKnowledge("怎么联系反馈")[0]?.id).toBe("contact");
  });

  it("无命中时返回空数组", () => {
    expect(matchKnowledge("完全无关的问题")).toHaveLength(0);
  });

  it("快捷问题非空", () => {
    expect(QUICK_QUESTIONS.length).toBeGreaterThan(0);
  });
});

function ask(question: string, init: RequestInit = {}) {
  return SELF.fetch("http://localhost/api/ai", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({ question }),
    ...init,
  });
}

describe("店铺简介与店铺档案工具", () => {
  it("search_shops 带出简介，get_shop_detail 按 id 返回完整档案", async () => {
    const shopId = `ai-desc-${Date.now()}`;
    const description = "主营 ChatGPT 成品号与代充，对接码：abc123";
    await env.DB.prepare(
      "INSERT INTO shops (id, shop_name, shop_url, canonical_url, adapter_type, next_sync_at, updated_at, description) VALUES (?,?,?,?,?,?,?,?)",
    ).bind(shopId, "简介测试店", `https://example.com/${shopId}`, `https://example.com/${shopId}`, "manual", "2026-01-01", "2026-01-01", description).run();

    await env.DB.prepare(
      "UPDATE admin_settings SET ai_api_base = ?, ai_api_key = ?, ai_model = ? WHERE id = 1",
    ).bind("https://mock-llm.example/v1", "sk-test", "mock-chat").run();

    try {
      const requestBodies: string[] = [];
      let step = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (!url.startsWith("https://mock-llm.example/")) {
          throw new Error(`Unexpected external fetch: ${url}`);
        }
        requestBodies.push(String(init?.body ?? ""));
        step += 1;
        if (step === 1) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  type: "function",
                  function: { name: "search_shops", arguments: JSON.stringify({ q: "简介测试店" }) },
                }],
              },
            }],
          });
        }
        if (step === 2) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  type: "function",
                  function: { name: "get_shop_detail", arguments: JSON.stringify({ shop_id: shopId }) },
                }],
              },
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: "这家店主营 ChatGPT 成品号与代充。" } }],
        });
      });

      const outcome = await runAgentWithOutcome(env, "简介测试店的店铺简介是什么");
      expect(outcome.result?.message).toContain("ChatGPT");
      // 第 2 次请求回填了 search_shops 结果，第 3 次回填了 get_shop_detail 结果。
      expect(requestBodies[1]).toContain(shopId);
      expect(requestBodies[1]).toContain(description);
      expect(requestBodies[2]).toContain(description);
      expect(requestBodies[2]).toContain("对接码");
    } finally {
      await env.DB.prepare("DELETE FROM shops WHERE id = ?").bind(shopId).run();
      await env.DB.prepare(
        "UPDATE admin_settings SET ai_api_base = NULL, ai_api_key = NULL, ai_model = NULL WHERE id = 1",
      ).run();
    }
  });
});

describe("POST /api/ai", () => {
  it("比价意图返回筛选参数与实时 API 地址", async () => {
    const response = await ask("便宜的 Claude 月付");
    expect(response.status).toBe(200);
    const payload = await response.json() as {
      type: string;
      apiUrl: string;
      filters: { group: string; duration: string; sort: string };
    };
    expect(payload.type).toBe("compare");
    expect(payload.filters.group).toBe("Claude");
    expect(payload.filters.duration).toBe("month");
    expect(payload.apiUrl).toContain("group=Claude");
    expect(payload.apiUrl).toContain("duration=month");
    expect(payload.apiUrl).toContain("hideRecentOutOfStock=1");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("指南意图返回带来源的回答", async () => {
    const response = await ask("对接码怎么用");
    expect(response.status).toBe(200);
    const payload = await response.json() as { type: string; message: string; sources: Array<{ url: string }> };
    expect(payload.type).toBe("answer");
    expect(payload.message.length).toBeGreaterThan(10);
    expect(payload.sources.length).toBeGreaterThan(0);
    expect(payload.sources[0].url).toContain("/guide/");
  });

  it("未知问题返回快捷问题引导", async () => {
    const response = await ask("今天天气怎么样");
    expect(response.status).toBe(200);
    const payload = await response.json() as { type: string; suggestions: string[] };
    expect(payload.type).toBe("hint");
    expect(payload.suggestions.length).toBeGreaterThan(0);
  });

  it("重复的指南问题各走一次模型，不读取也不覆盖历史缓存", async () => {
    const question = "怎么开店？";
    const base = "https://realtime-model.example/v1";
    const model = "test-realtime";
    await env.DB.prepare("UPDATE admin_settings SET ai_api_base=?, ai_api_key=?, ai_model=? WHERE id=1")
      .bind(base, "fixture-only", model).run();
    const oldResponse = JSON.stringify({ type: "answer", intent: "guide", message: "旧缓存内容",
      meta: { source: "model", cached: false } });
    const keys = [];
    for (const version of ["catalog-v4", "catalog-v5"]) {
      const content = version + "\0" + model + "@" + base + "\0" + question.normalize("NFKC").toLowerCase();
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
      const key = Array.from(new Uint8Array(digest), c => c.toString(16).padStart(2, "0")).join("");
      keys.push(key);
      await env.DB.prepare("INSERT INTO ai_cache (cache_key,intent,response_json,created_at,expires_at) VALUES (?,?,?,?,?)")
        .bind(key, "guide", oldResponse, "2026-01-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z").run();
    }

    let replies = 0;
    const modelFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      expect(String(url)).toBe(base + "/chat/completions");
      const body = JSON.parse(String(init?.body));
      expect(body.messages[1].content).toContain("开店");
      return Response.json({ choices: [{ message: { content: `实时说明 ${++replies}` } }] });
    });
    try {
      for (const index of [1, 2]) {
        const response = await ask(question);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(await response.json()).toMatchObject({ message: `实时说明 ${index}`, meta: { source: "model", cached: false } });
      }
      expect(modelFetch).toHaveBeenCalledTimes(2);
      for (const key of keys) {
        expect(await env.DB.prepare("SELECT response_json FROM ai_cache WHERE cache_key=?").bind(key).first())
          .toEqual({ response_json: oldResponse });
      }
      expect(await env.DB.prepare("SELECT count(*) AS count FROM ai_cache").first()).toEqual({ count: keys.length });
    } finally {
      for (const key of keys) await env.DB.prepare("DELETE FROM ai_cache WHERE cache_key=?").bind(key).run();
      await env.DB.prepare("UPDATE admin_settings SET ai_api_base=NULL, ai_api_key=NULL, ai_model=NULL WHERE id=1").run();
    }
  });

  it("拒绝空问题与超长问题", async () => {
    expect((await ask("")).status).toBe(400);
    expect((await ask("a".repeat(201))).status).toBe(400);
  });

  it("拒绝非 POST 请求", async () => {
    const response = await SELF.fetch("http://localhost/api/ai", {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    expect(response.status).toBe(405);
  });

  it("配置模型后现场回答，支持店铺入口返回与轮次上限总结", async () => {
    const question = `怎么开店与管理档案？（测试-${Date.now()}）`;
    const firstRule = await (await ask(question)).json() as { meta: { source: string; cached: boolean } };
    expect(firstRule.meta.source).toBe("rule");

    await env.DB.prepare(
      "UPDATE admin_settings SET ai_api_base = ?, ai_api_key = ?, ai_model = ? WHERE id = 1",
    ).bind("https://mock-llm.example/v1", "sk-test", "mock-chat").run();

    try {
      let step = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (!url.startsWith("https://mock-llm.example/")) {
          throw new Error(`Unexpected external fetch: ${url}`);
        }
        step += 1;
        if (step <= 3) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  type: "function",
                  function: { name: "search_shops", arguments: JSON.stringify({ has_integration_code: true }) },
                }],
              },
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: "已为你找到支持对接码的收录店铺，可点击下方查看列表。" } }],
        });
      });

      const outcome = await runAgentWithOutcome(env, "哪家店有对接码");
      expect(outcome.result).not.toBeNull();
      expect(outcome.result?.apiUrl).toContain("/api/shops?");
      expect(outcome.result?.apiUrl).toContain("hasIntegrationCode=1");
      expect(outcome.result?.message).toContain("支持对接码");
      expect(step).toBe(4);

      const second = await (await ask(question)).json() as { meta: { source: string; cached: boolean } };
      expect(second.meta.source).toBe("model");
      expect(second.meta.cached).toBe(false);
    } finally {
      await env.DB.prepare(
        "UPDATE admin_settings SET ai_api_base = NULL, ai_api_key = NULL, ai_model = NULL WHERE id = 1",
      ).run();
    }
  });
});
