/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { handleAdminAiRequest, handleAiRequest, type AiAssistantPayload } from "../src/routes/ai";
import { readProviderStream } from "../src/ai/providerStream";
import { assistantEventResponse } from "../src/ai/assistantStream";

const runtime = { ...env, DB: env.DB, AI_API_BASE: "https://model.example.test/v1",
  AI_API_KEY: "fixture-only", AI_MODEL: "fixture-model" };
const encoder = new TextEncoder();
const ask = (question: string, admin = false, accept = "text/event-stream, application/json") =>
  (admin ? handleAdminAiRequest : handleAiRequest)(new Request("https://site.example.test/api/ai", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: accept, "CF-Connecting-IP": "192.0.2.27" },
    body: JSON.stringify({ question }),
  }), runtime);

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO shops(id,shop_name,shop_url,canonical_url,next_sync_at,updated_at) VALUES(?,?,?,?,?,?)")
      .bind("fixture", "流测试店铺", "https://fixture.test", "https://fixture.test", now, now),
    env.DB.prepare(`INSERT INTO offers(id,shop_id,group_key,raw_name,clean_name,brand_group,attr_type,attr_plan,attr_duration,
      price,stock_count,stock_status,item_url,last_observed_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind("offer", "fixture", "offer", "GPT Plus 成品号 月卡", "GPT Plus 成品号 月卡", "ChatGPT",
        "ready", "plus", "month", 9, 2, "sufficient", "https://fixture.test/offer", now, now),
  ]);
});

afterEach(() => vi.restoreAllMocks());

function events(raw: string) {
  return raw.trim().split("\n\n").filter(Boolean).map(frame => {
    const [event, data] = frame.split("\n");
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
  });
}

function chunk(text: string, reasoning = "") {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text, reasoning_content: reasoning }, finish_reason: null }] })}\r\n\r\n`;
}

function finished(text: string) {
  return new Response(chunk(text) + 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

it("public prose exposes a real UTF-8 delta before the provider completes and never forwards reasoning", async () => {
  let supplier!: ReadableStreamDefaultController<Uint8Array>;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    expect(JSON.parse(String(init?.body)).stream).toBe(true);
    expect(new Headers(init?.headers).get("Accept")).toBe("text/event-stream");
    expect(init?.redirect).toBe("manual");
    return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      supplier = controller;
      // Deliver every UTF-8 byte and CRLF boundary separately.
      for (const byte of encoder.encode(chunk("先开始🌿", "不公开的推理"))) supplier.enqueue(Uint8Array.of(byte));
    } }), { headers: { "Content-Type": "text/event-stream" } });
  });
  const response = await ask("怎么开店");
  expect(response.headers.get("Cache-Control")).toBe("no-store, no-transform");
  expect(response.headers.get("X-Accel-Buffering")).toBe("no");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  while (!raw.includes("event: delta")) raw += decoder.decode((await reader.read()).value, { stream: true });
  expect(events(raw)).toEqual([{ event: "phase", data: { phase: "model" } }, { event: "delta", data: { text: "先开始🌿" } }]);
  supplier.enqueue(encoder.encode(chunk("，再配置店铺。") + "data: [DONE]\r\n\r\n"));
  supplier.close();
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    raw += decoder.decode(next.value, { stream: true });
  }
  expect(raw).not.toContain("不公开的推理");
  expect(events(raw).at(-1)).toMatchObject({
    event: "done", data: { message: "先开始🌿，再配置店铺。", sources: [expect.anything()], meta: { source: "model", cached: false } },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("catalog emits live phases and final verified items only, preserving the nonstreaming tool call", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.stream).toBe(false);
    expect(body.tools[0].function.name).toBe("select_catalog_candidates");
    expect(new Headers(init?.headers).get("Accept")).toBe("application/json");
    const [{ id, rawTitle }] = JSON.parse(body.messages[1].content).candidates;
    return Response.json({ choices: [{ message: { content: "禁止提前显示的错误报价 0.01",
      tool_calls: [{ type: "function", function: { name: "select_catalog_candidates",
        arguments: JSON.stringify({ matches: [{ id, selectionEvidence: rawTitle, periodEvidence: "月卡" }] }) } }],
    } }] });
  });
  const raw = await (await ask("低价的gpt plus 成品号")).text();
  expect(raw).not.toContain("禁止提前显示的错误报价 0.01");
  const frames = events(raw);
  expect(frames.map(event => event.event)).toEqual(["phase", "phase", "phase", "done"]);
  const done = frames.at(-1);
  // Numeric substrings in an ISO timestamp are not prices.
  expect(done?.data.message).not.toContain("0.01");
  expect(done).toMatchObject({
    data: { items: [{ minPrice: 9, periodEvidence: "月卡" }], catalogReview: { status: "reviewed", matched: 1 } },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("admin tools stay private and the actual terminal answer streams once", async () => {
  let step = 0;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    step++;
    if (step === 1) {
      expect(body.stream).toBe(false);
      return Response.json({ choices: [{ message: { content: "禁止提前显示的工具计划",
        tool_calls: [{ id: "private-tool", type: "function", function: { name: "get_site_guide",
          arguments: '{"topic":"开店"}' } }],
      } }] });
    }
    expect(body.stream).toBe(true);
    expect(body.tools).toBeUndefined();
    expect(body.messages.some((message: { role: string }) => message.role === "tool")).toBe(true);
    return finished("这是本次管理后台的完整答复。");
  });
  const raw = await (await ask("怎么开店", true)).text();
  expect(events(raw).filter(frame => frame.event === "delta")).toEqual([
    { event: "delta", data: { text: "这是本次管理后台的完整答复。" } },
  ]);
  expect(events(raw).at(-1)).toMatchObject({ event: "done", data: { meta: { source: "model", cached: false } } });
  expect(raw).not.toMatch(/private-tool|禁止提前显示|tool_calls/);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("admin plain prose streams without a planning/model retry; legacy still returns JSON", async () => {
  const calls: boolean[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const { stream } = JSON.parse(String(init?.body));
    calls.push(stream);
    return stream ? finished("实时回答") : Response.json({ choices: [{ message: { content: "常规回答" } }] });
  });
  const raw = await (await ask("请介绍一下你自己", true)).text();
  expect(events(raw).some(frame => frame.event === "delta")).toBe(true);
  const legacy = await ask("请介绍一下你自己", true, "application/json");
  expect(legacy.headers.get("Content-Type")).toContain("application/json");
  expect(await legacy.json<AiAssistantPayload>()).toMatchObject({ message: "常规回答" });
  expect(calls).toEqual([true, false]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("a truncated or blocked stream falls back explicitly without a second model request", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response(chunk("未完成") + 'data: {"choices":[{"delta":{"content":"不得发送"},"finish_reason":"content_filter"}]}\n\n',
      { headers: { "Content-Type": "text/event-stream" } }));
  const raw = await (await ask("怎么开店")).text();
  expect(raw).not.toContain("不得发送");
  const last = events(raw).at(-1);
  expect(last).toMatchObject({ event: "done", data: { meta: { source: "rule", cached: false } } });
  expect(last?.data.message).toContain("模型暂时无法回答");
  expect(last?.data.message).not.toContain("未完成");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("closing the browser stream aborts the provider and does not call it again", async () => {
  let wasAborted = false;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) =>
    new Response(new ReadableStream<Uint8Array>({ start(controller) {
      init?.signal?.addEventListener("abort", () => {
        wasAborted = true;
        controller.error(new Error("test cancellation"));
      }, { once: true });
      controller.enqueue(encoder.encode(chunk("第一段")));
    } }), { headers: { "Content-Type": "text/event-stream" } }));
  const response = await ask("怎么开店");
  const reader = response.body!.getReader();
  let raw = "";
  while (!raw.includes("event: delta")) raw += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  expect(wasAborted).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("immediate replies emit a terminal SSE frame only and validation errors remain JSON", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not fetch"));
  expect(events(await (await ask("你好")).text())).toEqual([
    { event: "done", data: expect.objectContaining({ message: expect.stringContaining("你好") }) },
  ]);
  const invalid = await ask("x".repeat(201));
  expect(invalid.status).toBe(400);
  expect(invalid.headers.get("Content-Type")).toContain("application/json");
  expect(fetch).not.toHaveBeenCalled();
});

it("provider parser rejects incomplete and oversized frames", async () => {
  for (const [raw, max, message] of [[chunk("A"), 10000, "incomplete_provider_stream"],
    ["data: " + "x".repeat(300), 250, "model_response_too_large"]] as const) {
    const response = new Response(raw);
    await expect(readProviderStream(response.body!, () => {}, max)).rejects.toThrow(message);
  }
});


it("provider stop finishes promptly and rejects any post-stop assistant delta", async () => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(chunk("合法正文") +
        'data: {"choices":[{"delta":{"content":"结束。"},"finish_reason":"stop"}]}\n\n' + chunk("不应出现在终稿")));
      // Keep the transport open: an explicit stop, not EOF, must finish the answer.
    },
    cancel() { canceled = true; },
  });
  const deltas: string[] = [];
  await expect(readProviderStream(body, delta => deltas.push(delta), 10000)).resolves.toBe("合法正文结束。");
  expect(deltas).toEqual(["合法正文", "结束。"]);
  expect(canceled).toBe(true);
});

it("request abort ends SSE even if a current database operation has not returned", async () => {
  const client = new AbortController();
  let release!: (value: { message: string }) => void;
  let signal!: AbortSignal;
  const response = assistantEventResponse(client.signal, progress => {
    signal = progress.signal;
    progress.phase("catalog");
    return new Promise(resolve => { release = resolve; });
  });
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: phase");
  client.abort();
  expect(signal.aborted).toBe(true);
  expect((await reader.read()).done).toBe(true);
  release({ message: "不应发送的终稿" });
});
