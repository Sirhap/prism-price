import { readProviderStream } from "./providerStream";

/** OpenAI 兼容模型的可选配置；未配置时助手完全走规则层。 */
export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface LlmToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
}

export interface LlmToolResult {
  content: string | null;
  toolCalls: LlmToolCall[];
}

export type LlmFailureReason = "no_config" | "unsupported_tools" | "http_error" | "network_error";

export type LlmToolOutcome =
  | { ok: true; result: LlmToolResult }
  | { ok: false; reason: LlmFailureReason };

type LlmEnv = Env & {
  AI_API_BASE?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
};

/**
 * 读取模型配置：后台 admin_settings 优先，未配置时回退环境变量。
 * 三项齐全才启用，否则返回 null 由调用方降级。
 */
export async function readLlmConfig(env: Env, db?: D1Database): Promise<LlmConfig | null> {
  let baseUrl = "";
  let apiKey = "";
  let model = "";

  if (db) {
    try {
      const row = await db.prepare(
        "SELECT ai_api_base, ai_api_key, ai_model FROM admin_settings WHERE id = 1",
      ).first<{ ai_api_base: string | null; ai_api_key: string | null; ai_model: string | null }>();
      baseUrl = (row?.ai_api_base || "").trim();
      apiKey = (row?.ai_api_key || "").trim();
      model = (row?.ai_model || "").trim();
    } catch {
      // 迁移尚未应用时忽略，继续回退环境变量
    }
  }

  if (!baseUrl && !apiKey && !model) {
    const source = env as LlmEnv;
    baseUrl = (source.AI_API_BASE || "").trim();
    apiKey = (source.AI_API_KEY || "").trim();
    model = (source.AI_MODEL || "").trim();
  }

  if (!baseUrl || !apiKey || !model) return null;
  return { baseUrl, apiKey, model };
}

function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/chat/completions") ? trimmed : `${trimmed}/chat/completions`;
}

interface ChatRequestBody {
  model: string;
  messages: LlmMessage[];
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature: number;
  tools?: LlmToolDefinition[];
  tool_choice?: "auto" | "none";
}

interface ChatResponseBody {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      refusal?: unknown;
      tool_calls?: Array<{
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: unknown };
      }>;
    };
  }>;
}

type PostChatOutcome =
  | { ok: true; payload: ChatResponseBody }
  | { ok: false; reason: Exclude<LlmFailureReason, "no_config"> };

function looksLikeUnsupportedTools(status: number, detail: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /tool|function|tool_choice|not supported|unsupported/i.test(detail)
    && !/max_completion_tokens/i.test(detail);
}

class ProviderRedirectError extends Error {
  constructor(readonly status: number) {
    super("Model provider redirect refused");
  }
}

async function sendChatFetch(config: LlmConfig,
                             body: ChatRequestBody,
                             signal: AbortSignal,
                             stream = false): Promise<Response> {
  signal.throwIfAborted();
  const response = await fetch(chatCompletionsUrl(config.baseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: stream ? "text/event-stream" : "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    // Be explicit: some providers default to SSE even for structured tool calls.
    body: JSON.stringify({ ...body, stream }),
    // Older workerd versions reject "error" before sending the request. Never follow a redirect with the key.
    redirect: "manual",
    signal,
  });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderRedirectError(response.status);
  }
  return response;
}

const MAX_PROVIDER_BYTES = 256 * 1024;

async function providerText(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length")) > MAX_PROVIDER_BYTES) {
    await response.body?.cancel();
    throw new Error("model_response_too_large");
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  let bytes = 0;
  let text = "";
  const decoder = new TextDecoder();
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.length;
      if (bytes > MAX_PROVIDER_BYTES) {
        await reader.cancel();
        throw new Error("model_response_too_large");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function modelRequestLifetime(timeoutMs: number, caller?: AbortSignal) {
  const control = new AbortController();
  const forwarded = () => control.abort();
  caller?.addEventListener("abort", forwarded, { once: true });
  if (caller?.aborted) forwarded();
  const timer = setTimeout(() => control.abort(), timeoutMs);
  return {
    signal: control.signal,
    dispose() {
      clearTimeout(timer);
      caller?.removeEventListener("abort", forwarded);
    },
  };
}

async function postChat(
  config: LlmConfig,
  body: ChatRequestBody,
  timeoutMs: number,
  caller?: AbortSignal,
): Promise<PostChatOutcome> {
  const lifetime = modelRequestLifetime(timeoutMs, caller);
  try {
    let response = await sendChatFetch(config, body, lifetime.signal);
    if (!response.ok) {
      let detail = await providerText(response);
      // 兼容要求 max_completion_tokens 的 OpenAI 新版推理模型
      if (response.status === 400 && body.max_tokens !== undefined && /max_completion_tokens/i.test(detail)) {
        const { max_tokens, ...rest } = body;
        response = await sendChatFetch(config, { ...rest, max_completion_tokens: max_tokens }, lifetime.signal);
        if (response.ok) {
          return { ok: true, payload: JSON.parse(await providerText(response)) as ChatResponseBody };
        }
        detail = await providerText(response);
      }
      console.warn(JSON.stringify({
        event: "ai_llm_http_error",
        status: response.status,
        model: config.model,
      }));
      const reason = body.tools && looksLikeUnsupportedTools(response.status, detail)
        ? "unsupported_tools"
        : "http_error";
      return { ok: false, reason };
    }
    return { ok: true, payload: JSON.parse(await providerText(response)) as ChatResponseBody };
  } catch (error) {
    if (error instanceof ProviderRedirectError) {
      console.warn(JSON.stringify({
        event: "ai_llm_http_error",
        status: error.status,
        model: config.model,
      }));
      return { ok: false, reason: "http_error" };
    }
    console.warn(JSON.stringify({
      event: "ai_llm_request_error",
      model: config.model,
      error: error instanceof Error ? error.name : "unknown",
    }));
    return { ok: false, reason: "network_error" };
  } finally {
    lifetime.dispose();
  }
}

/**
 * 无工具的纯文本调用（规则分支兜底或达到工具轮次上限后的汇总回答）。
 */
export async function callChatModel(
  env: Env,
  messages: LlmMessage[],
  maxTokens = 1200,
  timeoutMs = 20000,
  preloadedConfig?: LlmConfig | null,
  signal?: AbortSignal,
): Promise<string | null> {
  const config = preloadedConfig === undefined ? await readLlmConfig(env, env.DB) : preloadedConfig;
  if (!config) return null;
  const outcome = await postChat(config, {
    model: config.model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.2,
  }, timeoutMs, signal);
  if (!outcome.ok) return null;
  const content = outcome.payload.choices?.[0]?.message?.content;
  return typeof content === "string" && content.trim() ? content.trim() : null;
}

/** One token-streaming request for final prose. An unsupported stream never causes a second provider call. */
export async function streamChatModel(config: LlmConfig,
                                      messages: LlmMessage[],
                                      options: { maxTokens: number; timeoutMs: number; signal?: AbortSignal; delta(text: string): void }): Promise<string | null> {
  const lifetime = modelRequestLifetime(options.timeoutMs, options.signal);
  try {
    const response = await sendChatFetch(config, {
      model: config.model, messages, max_tokens: options.maxTokens, temperature: 0.2,
    }, lifetime.signal, true);
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      console.warn(JSON.stringify({ event: "ai_llm_http_error", status: response.status, model: config.model }));
      return null;
    }
    const type = (response.headers.get("Content-Type") || "").toLowerCase().split(";")[0].trim();
    if (type === "text/event-stream" && response.body) {
      return await readProviderStream(response.body, options.delta, MAX_PROVIDER_BYTES);
    }
    // Some compatible endpoints ignore stream:true and return a normal completion.
    if (type === "application/json") {
      const payload = JSON.parse(await providerText(response)) as ChatResponseBody;
      const choice = payload.choices?.[0];
      if ((choice?.finish_reason && choice.finish_reason !== "stop") ||
          choice?.message?.tool_calls?.length || choice?.message?.refusal) return null;
      const text = choice?.message?.content;
      return typeof text === "string" && text.trim() && text.length <= 8192 ? text.trim() : null;
    }
    void response.body?.cancel().catch(() => {});
    return null;
  } catch (error) {
    if (!options.signal?.aborted) {
      if (error instanceof ProviderRedirectError) {
        console.warn(JSON.stringify({ event: "ai_llm_http_error", status: error.status, model: config.model }));
      } else {
        console.warn(JSON.stringify({ event: "ai_llm_stream_error", model: config.model,
          error: error instanceof Error ? error.name : "unknown" }));
      }
    }
    return null;
  } finally {
    lifetime.dispose();
  }
}

/**
 * 带工具定义的调用并携带失败原因，便于调用方决定是否降级纯文本或直接回退规则。
 */
export async function callChatModelWithToolsOutcome(
  env: Env,
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
  maxTokens = 2000,
  timeoutMs = 30000,
  preloadedConfig?: LlmConfig | null,
  toolChoice: "auto" | "none" = "auto",
  signal?: AbortSignal,
): Promise<LlmToolOutcome> {
  const config = preloadedConfig === undefined ? await readLlmConfig(env, env.DB) : preloadedConfig;
  if (!config) return { ok: false, reason: "no_config" };
  const outcome = await postChat(config, {
    model: config.model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.2,
    ...(tools.length > 0 ? { tools, tool_choice: toolChoice } : {}),
  }, timeoutMs, signal);
  if (!outcome.ok) return outcome;
  const message = outcome.payload.choices?.[0]?.message;
  if (!message) return { ok: false, reason: "http_error" };

  const fallbackPrefix = crypto.randomUUID().slice(0, 8);
  const toolCalls: LlmToolCall[] = Array.isArray(message.tool_calls)
    ? message.tool_calls
      .filter((call) => call?.function?.name)
      .map((call, index) => ({
        id: String(call.id || `call_${fallbackPrefix}_${index}`),
        type: "function",
        function: {
          name: String(call.function?.name),
          arguments: typeof call.function?.arguments === "string"
            ? call.function.arguments
            : JSON.stringify(call.function?.arguments ?? {}),
        },
      }))
    : [];

  const content = typeof message.content === "string" && message.content.trim()
    ? message.content.trim()
    : null;
  return { ok: true, result: { content, toolCalls } };
}

/**
 * 带工具定义的调用：模型可返回 tool_calls，由调用方执行后再回填。
 */
export async function callChatModelWithTools(
  env: Env,
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
  maxTokens = 2000,
  timeoutMs = 30000,
  preloadedConfig?: LlmConfig | null,
): Promise<LlmToolResult | null> {
  const outcome = await callChatModelWithToolsOutcome(env, messages, tools, maxTokens, timeoutMs, preloadedConfig);
  return outcome.ok ? outcome.result : null;
}
