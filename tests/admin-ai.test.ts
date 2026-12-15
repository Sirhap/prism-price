/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const origin = "http://localhost";
const password = "admin-ai-test-password";
let cookie = "";

async function adminAi(question: string, authenticated = true): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json", origin };
  if (authenticated) headers.cookie = cookie;
  return SELF.fetch(`${origin}/api/control/ai`, {
    method: "POST",
    headers,
    body: JSON.stringify({ question }),
  });
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const salt = new Uint8Array(16).fill(7);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const hash = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 210000 }, key, 256));
  await env.DB.prepare("UPDATE admin_settings SET password_salt = ?, password_hash = ? WHERE id = 1")
    .bind(btoa(String.fromCharCode(...salt)), btoa(String.fromCharCode(...hash))).run();
  const login = await SELF.fetch(`${origin}/api/control/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ password }),
  });
  cookie = login.headers.get("set-cookie")?.split(";")[0] || "";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("管理后台 AI 助手", () => {
  it("需要登录，未登录返回 401", async () => {
    const response = await adminAi("Claude 最便宜", false);
    expect(response.status).toBe(401);
  });

  it("即使要求 SSE，后台也先拒绝未登录或非同源请求，不进入模型", async () => {
    const upstream = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not reach provider"));
    const ask = (requestOrigin: string, session?: string) => SELF.fetch(`${origin}/api/control/ai`, {
      method: "POST",
      headers: { accept: "text/event-stream", "content-type": "application/json", origin: requestOrigin,
        ...(session ? { cookie: session } : {}) },
      body: JSON.stringify({ question: "怎么开店" }),
    });
    const unsigned = await ask(origin);
    expect(unsigned.status).toBe(401);
    expect(unsigned.headers.get("Content-Type")).toContain("application/json");
    const wrongOrigin = await ask("https://test.example", cookie);
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.headers.get("Content-Type")).toContain("application/json");
    expect(upstream).not.toHaveBeenCalled();
  });

  it("未配置模型时返回 503 并提示去系统设置配置", async () => {
    const response = await adminAi("Claude 最便宜");
    expect(response.status).toBe(503);
    const body = await response.json() as { error: string };
    expect(body.error).toContain("AI 模型");
  });

  it("配置模型后放开篇幅与次数限制，可直接回答并返回真实数据链接", async () => {
    await env.DB.prepare(
      "UPDATE admin_settings SET ai_api_base = ?, ai_api_key = ?, ai_model = ? WHERE id = 1",
    ).bind("https://admin-mock-llm.example/v1", "sk-admin-test", "admin-mock-chat").run();

    try {
      let calls = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (!url.startsWith("https://admin-mock-llm.example/")) {
          throw new Error(`Unexpected external fetch: ${url}`);
        }
        calls += 1;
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
      });

      // 公开版单条问题上限 200 字、每日 30 次；管理后台放开到 4000 字且不限速。
      const longQuestion = `请帮我分析 ${"站内数据 ".repeat(40)}`.trim();
      expect(longQuestion.length).toBeGreaterThan(200);

      const first = await adminAi(longQuestion);
      expect(first.status).toBe(200);
      const payload = await first.json() as { apiUrl?: string; meta: { source: string } };
      expect(payload.apiUrl).toContain("/api/shops?");
      expect(payload.apiUrl).toContain("hasIntegrationCode=1");
      expect(payload.meta.source).toBe("model");

      // 连续多次调用不会被限速拦截
      for (let i = 0; i < 3; i += 1) {
        expect((await adminAi("再查一次")).status).toBe(200);
      }
      expect(calls).toBeGreaterThanOrEqual(4);
    } finally {
      await env.DB.prepare(
        "UPDATE admin_settings SET ai_api_base = NULL, ai_api_key = NULL, ai_model = NULL WHERE id = 1",
      ).run();
    }
  });
});
