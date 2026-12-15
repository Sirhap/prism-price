/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { env } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import { callChatModel, callChatModelWithToolsOutcome, type LlmToolDefinition } from "../src/ai/llm";

const config = {
  baseUrl: "https://model.example.test/v1",
  apiKey: "fixture-only",
  model: "fixture-model",
};
const messages = [{ role: "user", content: "Compare catalogue candidates" }] as const;
const tool: LlmToolDefinition = {
  type: "function",
  function: {
    name: "select_items",
    description: "Select the matching catalogue IDs",
    parameters: { type: "object", properties: { ids: { type: "array", items: { type: "integer" } } } },
  },
};
const completion = {
  choices: [{ message: { content: null, tool_calls: [{
    id: "fixture-call",
    type: "function",
    function: { name: "select_items", arguments: '{"ids":[7]}' },
  }] } }],
};

afterEach(() => vi.restoreAllMocks());

it("requests JSON tool calls from an endpoint that streams by default", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.stream !== false || new Headers(init?.headers).get("accept") !== "application/json") {
      return new Response('data: {"choices":[{"delta":{}}]}\n\ndata: [DONE]\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    expect(body).toMatchObject({ model: config.model, tool_choice: "auto", tools: [tool] });
    expect(init?.redirect).toBe("manual");
    return Response.json(completion);
  });
  const outcome = await callChatModelWithToolsOutcome(env, [...messages], [tool], 100, 5000, config);
  expect(outcome).toEqual({
    ok: true,
    result: { content: null, toolCalls: completion.choices[0].message.tool_calls },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps the plain text token-parameter retry non-streaming", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.stream).toBe(false);
    expect(new Headers(init?.headers).get("accept")).toBe("application/json");
    if (body.max_tokens !== undefined) {
      return Response.json({ error: "Use max_completion_tokens" }, { status: 400 });
    }
    expect(body.max_completion_tokens).toBe(100);
    expect(body.tools).toBeUndefined();
    return Response.json({ choices: [{ message: { content: "Ready" } }] });
  });
  await expect(callChatModel(env, [...messages], 100, 5000, config)).resolves.toBe("Ready");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([300, 302, 304, 307, 308])("rejects HTTP %s instead of forwarding the provider credential", async (status) => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe("https://model.example.test/v1/chat/completions");
    expect(init?.redirect).toBe("manual");
    return new Response(null, { status, headers: { Location: "https://redirect.example.test/chat/completions" } });
  });
  const outcome = await callChatModelWithToolsOutcome(env, [...messages], [tool], 100, 5000, config);
  expect(outcome).toEqual({ ok: false, reason: "http_error" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(warning).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    event: "ai_llm_http_error", status, model: config.model,
  }));
});

it("also rejects a redirect on the token-parameter retry", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    expect(init?.redirect).toBe("manual");
    const body = JSON.parse(String(init?.body));
    if (body.max_tokens !== undefined) {
      return Response.json({ error: "Use max_completion_tokens" }, { status: 400 });
    }
    return Response.redirect("https://redirect.example.test/chat/completions", 307);
  });
  const outcome = await callChatModelWithToolsOutcome(env, [...messages], [tool], 100, 5000, config);
  expect(outcome).toEqual({ ok: false, reason: "http_error" });
  expect(fetch).toHaveBeenCalledTimes(2);
});
