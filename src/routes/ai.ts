import { ADMIN_SYSTEM_PROMPT, runAgentWithOutcome, type AgentProductPreview } from "../ai/agent";
import { hideTelegramContacts } from "../collector/shopPresentation";
import { hasCatalogTermAlternatives, queryOffers } from "../ai/catalog";
import { reviewCatalogEvidence, reviewTitleNeedle } from "../ai/catalogReview";
import { classifyIntent, describeFilters, exactBudget, hasForeignBudget, EMPTY_FILTERS, type AiIntent, type IntentFilters } from "../ai/intent";
import { matchKnowledge, QUICK_QUESTIONS, type KnowledgeSnippet } from "../ai/knowledge";
import { callChatModel, getLlmConfigFingerprint, readLlmConfig, type LlmConfig, type LlmMessage } from "../ai/llm";
import { normalizeProductQuery, type AppliedProductFilters } from "./search";
import { handleGetShops } from "./api";

/** 单 IP 每日体验次数上限 */
const DAILY_LIMIT = 30;
/** 静态知识或规则结果的缓存有效期（24 小时） */
const STATIC_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_QUESTION_LENGTH = 200;

export interface AiAssistantPayload {
  type: "compare" | "answer" | "mixed" | "hint";
  intent: AiIntent;
  message: string;
  filters?: AppliedProductFilters;
  apiUrl?: string;
  items?: AgentProductPreview[];
  total?: number;
  sources?: Array<{ title: string; url: string }>;
  suggestions?: string[];
  catalogReview?: { status: "reviewed" | "unverified"; indexed: number; sampled: number; matched?: number };
  meta: { source: "rule" | "model"; cached: boolean };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** 优先取 Cloudflare 回源头；自托管时由 OpenResty 透传。 */
function clientIp(request: Request): string {
  const forwarded = request.headers.get("X-Forwarded-For") || "";
  return (
    request.headers.get("CF-Connecting-IP")
    || request.headers.get("X-Real-IP")
    || forwarded.split(",")[0].trim()
    || "unknown"
  );
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * 按 IP 做每日计数。表不存在或查询失败时放行，避免因迁移未应用阻断页面功能。
 */
async function checkRateLimit(env: Env, ip: string): Promise<{ allowed: boolean; remaining: number }> {
  try {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const expiresAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
    const bucket = `${await sha256Hex(ip)}:${day}`;
    const row = await env.DB.prepare(
      `INSERT INTO ai_rate_limit (bucket, hits, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1
       RETURNING hits`,
    ).bind(bucket, expiresAt).first<{ hits: number }>();
    const hits = Number(row?.hits ?? 1);
    return { allowed: hits <= DAILY_LIMIT, remaining: Math.max(0, DAILY_LIMIT - hits) };
  } catch {
    return { allowed: true, remaining: DAILY_LIMIT };
  }
}

async function readCache(env: Env, key: string): Promise<AiAssistantPayload | null> {
  try {
    const row = await env.DB.prepare(
      "SELECT response_json FROM ai_cache WHERE cache_key = ? AND expires_at > ?",
    ).bind(key, new Date().toISOString()).first<{ response_json: string }>();
    if (!row?.response_json) return null;
    return JSON.parse(row.response_json) as AiAssistantPayload;
  } catch {
    return null;
  }
}

async function writeCache(env: Env, key: string, payload: AiAssistantPayload, ttlMs: number): Promise<void> {
  try {
    const now = new Date();
    await env.DB.prepare(
      `INSERT INTO ai_cache (cache_key, intent, response_json, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         intent = excluded.intent,
         response_json = excluded.response_json,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
    ).bind(
      key,
      payload.intent,
      JSON.stringify(payload),
      now.toISOString(),
      new Date(now.getTime() + ttlMs).toISOString(),
    ).run();
  } catch {
    // 缓存失败不影响正常返回
  }
}

/** 用现有 normalizeProductQuery 校验规则层抽出的参数，非法值自动回退。 */
function normalizeFilters(raw: IntentFilters): AppliedProductFilters {
  const params = new URLSearchParams();
  if (raw.q) params.set("q", raw.q);
  if (raw.group && raw.group !== "all") params.set("group", raw.group);
  if (raw.type && raw.type !== "all") params.set("type", raw.type);
  if (raw.plan && raw.plan !== "all") params.set("plan", raw.plan);
  if (raw.duration && raw.duration !== "all") params.set("duration", raw.duration);
  if (raw.price && raw.price !== "all") params.set("price", raw.price);
  if (raw.sort) params.set("sort", raw.sort);
  return normalizeProductQuery(params).appliedFilters;
}

function buildProductsApiUrl(filters: AppliedProductFilters, hideOutOfStock: boolean, budget: ReturnType<typeof exactBudget>): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.group !== "all") params.set("group", filters.group);
  if (filters.type !== "all") params.set("type", filters.type);
  if (filters.plan !== "all") params.set("plan", filters.plan);
  if (filters.duration !== "all") params.set("duration", filters.duration);
  if (filters.price !== "all") params.set("price", filters.price);
  if (budget.min_price !== undefined) params.set("minPrice", String(budget.min_price));
  if (budget.max_price !== undefined) params.set("maxPrice", String(budget.max_price));
  params.set("sort", filters.sort);
  if (hideOutOfStock) params.set("hideRecentOutOfStock", "1");
  params.set("page", "1");
  params.set("pageSize", "6");
  return `/api/products?${params.toString()}`;
}

function sourcesOf(snippets: KnowledgeSnippet[]): Array<{ title: string; url: string }> {
  const seen = new Set<string>();
  return snippets
    .filter((snippet) => {
      if (seen.has(snippet.url)) return false;
      seen.add(snippet.url);
      return true;
    })
    .map((snippet) => ({ title: snippet.title, url: snippet.url }));
}

function guideMessage(snippets: KnowledgeSnippet[]): string {
  return snippets.map((snippet) => snippet.answer).join("\n\n");
}

function buildModelMessages(question: string, snippets: KnowledgeSnippet[]): LlmMessage[] {
  const context = snippets.length > 0
    ? snippets.map((snippet) => `- ${snippet.title}（${snippet.url}）：${snippet.answer}`).join("\n")
    : "- 暂无命中资料，请只回答站点使用相关问题，不编造价格、库存、店铺名或对接码。";
  return [
    {
      role: "system",
      content: "你是棱镜比价（PRISM）的导购助手。只依据给定资料回答，严禁编造价格、库存、店铺名或对接码。使用与用户相同的语言（默认简体中文），简洁，260 字以内；涉及价格时提醒以店铺页面为准。",
    },
    { role: "user", content: `资料：\n${context}\n\n用户问题：${question}` },
  ];
}

interface BuiltPayload {
  payload: AiAssistantPayload;
  cacheTtlMs: number | null;
}

function resolveAgentIntent(classificationIntent: AiIntent, hasItems: boolean, hasSources: boolean): AiIntent {
  if (hasItems) {
    return classificationIntent === "guide" || classificationIntent === "mixed" ? "mixed" : "compare";
  }
  if (classificationIntent === "chat" && !hasSources) return "chat";
  return "guide";
}

/** Coerce only explicit directory queries; usage/help questions remain guide requests. */
async function findIntegrationCodeShops(env: Env, question: string, group: string): Promise<AiAssistantPayload | null> {
  const text = question.normalize("NFKC").toLowerCase();
  if (!/(?:对接码|分销码|integration codes?)/.test(text) ||
      !/(?:哪家|哪些|找(?:一下|一找|带|有)|列出|推荐|有没有|哪里有|\b(?:find|which|show)\b)/.test(text) ||
      /怎么用|怎么(?:填|绑定|设置)|如何(?:使用|填|绑定|设置)|\bhow (?:to|do)\b/.test(text)) return null;
  const systems = [
    ["ldxp", /联动|链动|ldxp/], ["catfk", /云猫|catfk/], ["16688", /16688/],
    ["dujiaoka", /独角数卡/], ["acg-faka", /二次元发卡/],
  ] as const;
  const matches = systems.filter(([, pattern]) => pattern.test(text));
  if (matches.length > 1) {
    return { type: "hint", intent: "guide", message: "请先指定一个卡网平台，或不指定平台，我再查公开对接码。",
      meta: { source: "rule", cached: false } };
  }
  const params = new URLSearchParams({ hasIntegrationCode: "1", page: "1", pageSize: "6" });
  if (group !== "all") params.set("brands", group);
  if (matches.length) params.set("systemType", matches[0][0]);
  const apiUrl = `/api/shops?${params}`;
  try {
    const response = await handleGetShops(new URL(apiUrl, "https://parity.sirhao.top"), env);
    if (!response.ok) throw new Error("directory query failed");
    const data = await response.json<{ shops: { shopName: string }[]; total: number }>();
    const names = data.shops.slice(0, 4).map(row => hideTelegramContacts(row.shopName)).filter(Boolean);
    const subject = group === "all" ? "" : `主营 ${group}、`;
    return { type: "answer", intent: "guide", total: data.total, ...(data.total > 0 ? { apiUrl } : {}),
      message: data.total > 0
        ? `找到 ${data.total} 家${subject}公开了对接码的店铺${names.length ? `，如：${names.join("、")}` : ""}。打开店铺列表查看公开码。`
        : `目录里没有${subject}公开对接码且符合条件的店铺。没有把未公开的码当成可用。`,
      meta: { source: "rule", cached: false } };
  } catch {
    return { type: "hint", intent: "guide", message: "暂时无法读取公开对接码目录，请稍后再试。",
      meta: { source: "rule", cached: false } };
  }
}

async function buildPayload(
  env: Env,
  question: string,
  classification: ReturnType<typeof classifyIntent>,
  config: LlmConfig | null,
): Promise<BuiltPayload> {
  const shops = await findIntegrationCodeShops(env, question, classification.filters.group);
  if (shops) return { payload: shops, cacheTtlMs: null };
  let plainModelFallbackAllowed = false;

  const titleReview = Boolean(classification.readyAccountOnly &&
    (classification.intent === "compare" || classification.intent === "mixed"));
  const direct = titleReview || (classification.intent === "compare" && classification.strict);
  if (config && !direct) {
    const agentOutcome = await runAgentWithOutcome(env, question, config, { maxRounds: 4, toolTimeoutMs: 11000, summaryTimeoutMs: 9000 });
    const needsData = classification.intent === "compare" || classification.intent === "mixed";
    const needsOffers = /报价|价格|比价|最便宜|最低价|有货|现货|库存|缺货|price|cheapest|in stock/i.test(question);
    const result = agentOutcome.result;
    const grounded = needsOffers ? Boolean(result?.items?.length) : result?.queriedCatalog;
    // An empty tool call is not evidence that a differently tokenized catalog lookup is empty.
    const emptyOfferLookup = needsData && result?.queriedOffers && !result.items?.length;
    if (result && !emptyOfferLookup && (!needsData || grounded)) {
      const agent = result;
      const hasItems = Boolean(agent.items?.length);
      return {
        payload: {
          type: hasItems ? "compare" : "answer",
          intent: resolveAgentIntent(classification.intent, hasItems, Boolean(agent.sources?.length)),
          message: agent.message,
          items: agent.items,
          total: agent.total,
          apiUrl: agent.apiUrl,
          sources: agent.sources,
          meta: { source: "model", cached: false },
        },
        cacheTtlMs: agent.queriedCatalog ? null : STATIC_CACHE_TTL_MS,
      };
    }
    plainModelFallbackAllowed = agentOutcome.fallbackReason === "unsupported_tools";
  }

  const { intent } = classification;
  const filters = normalizeFilters(classification.filters);
  const { stock, region, readyAccountOnly } = classification;
  const ruleTtl = config ? null : STATIC_CACHE_TTL_MS;
  const snippets = matchKnowledge(question);

  if (intent === "compare" || intent === "mixed") {
    const guide = intent === "mixed" && snippets.length ? "\n\n" + guideMessage(snippets) : "";
    if (hasForeignBudget(question) || classification.ambiguousRegion) {
      return { payload: { type: "hint", intent,
        message: hasForeignBudget(question) ? "站内报价以人民币计价。请告诉我人民币预算，我不会把外币金额当成元。" : "提到了多个商品地区。请先指定一个地区，我再查符合条件的报价。",
        meta: { source: "rule", cached: false },
      }, cacheTtlMs: null };
    }
    const budget = exactBudget(question);
    if (budget.min_price !== undefined && budget.max_price !== undefined && budget.min_price > budget.max_price) {
      return { payload: { type: "hint", intent, message: "最低预算高于最高预算，请确认价格范围后重试。",
        meta: { source: "rule", cached: false } }, cacheTtlMs: null };
    }
    const hasBudget = budget.min_price !== undefined || budget.max_price !== undefined;
    if (hasBudget) filters.price = "all";
    try {
      // 只有唯一匹配到完整店名时才限定店铺，避免将相似名称误归到一家店。
      const names = await env.DB.prepare(`SELECT DISTINCT shop_name FROM shops
        WHERE length(trim(shop_name)) >= 2 AND instr(lower(?), lower(shop_name)) > 0
        ORDER BY length(shop_name) DESC LIMIT 2`).bind(question).all<{ shop_name: string }>();
      const shop = names.results[0]?.shop_name;
      const shopName = shop && (names.results.length === 1 || shop.includes(names.results[1].shop_name)) ? shop : undefined;
      if (shopName && filters.q) {
        filters.q = filters.q.replaceAll(shopName.normalize("NFKC").toLowerCase(), " ").trim().replace(/\s+/g, " ");
      }
      const apiUrl = (stock === "recent" || stock === "any") && !shopName && !region && !readyAccountOnly && !hasCatalogTermAlternatives(filters.q)
        ? buildProductsApiUrl(filters, stock === "recent", budget) : undefined;
      const result = await queryOffers(env.DB, {
        ...filters, ...budget, shop_name: shopName, stock, region, ready_account_only: readyAccountOnly,
      }, Date.now(), titleReview && config ? { review: true, titleNeedle: reviewTitleNeedle(question, filters.plan) } : undefined);
      const { items, total } = result;
      const criteria = [
        hideTelegramContacts(shopName), describeFilters(filters),
        budget.min_price != null ? `≥${budget.min_price}元` : "",
        budget.max_price != null ? `≤${budget.max_price}元` : "",
        ({ available: "已标明有货", unknown: "库存未知", out: "明确缺货", any: "包含缺货" } as Record<string, string>)[stock],
        region ? `地区 ${region.toUpperCase()}` : "",
      ].filter(Boolean).join(" · ");
      if (titleReview && total > 0) {
        const verified = config ? await reviewCatalogEvidence(env, config, question, result, filters.duration) : null;
        if (verified !== null) {
          const checked = verified.sampled;
          const complete = checked === total;
          const scope = complete ? `目录初筛 ${total} 组，均做了标题核验` : `目录初筛 ${total} 组，抽查了 ${checked} 组标题`;
          const durationWarning = filters.sort === "price-asc" && verified.items.length > 1 && filters.duration === "all"
            ? "按人民币标价排列；未标周期和不同周期不能直接比价。" : "";
          return {
            payload: {
              type: intent, intent, filters, total: verified.items.length, items: verified.items.slice(0, 24),
              message: (verified.items.length
                ? `${scope}，其中 ${verified.items.length} 组从标题看符合「${criteria}」。${durationWarning}实际价格、权益和库存以店铺为准。`
                : `${scope}，没有核验到完全匹配「${criteria}」的标题。${complete ? "" : "未检查的候选不算无货。"}`) + guide,
              catalogReview: { status: "reviewed", indexed: total, sampled: checked, matched: verified.items.length },
              sources: intent === "mixed" ? sourcesOf(snippets) : undefined,
              meta: { source: "model", cached: false },
            }, cacheTtlMs: null,
          };
        }
        return {
          payload: {
            type: intent, intent, filters,
            items: items.slice(0, 10).map((item, i) => ({
              ...item, name: result.evidence?.[i]?.rawTitle || item.name,
              group: undefined, type: undefined, plan: undefined, duration: "",
            })),
            total,
            message: `目录按「${criteria}」初筛有 ${total} 组。当前未能逐条核验标题，以下只是候选，不能确认品牌、已开通状态或实际权益。实际价格与库存以店铺为准。` + guide,
            catalogReview: { status: "unverified", indexed: total, sampled: 0 },
            sources: intent === "mixed" ? sourcesOf(snippets) : undefined,
            meta: { source: "rule", cached: false },
          }, cacheTtlMs: null,
        };
      }
      const notes = [
        filters.sort === "price-asc" && filters.duration === "all" &&
          new Set(items.map(item => item.duration)).size > 1 ? "按人民币标价排序，周期不同，价格不宜直接比较。" : "",
      ].filter(Boolean).join("");
      const message = total
        ? `按「${criteria}」查到 ${total} 组报价。${notes}实际价格与库存以店铺页面为准。`
        : `目录里没有完全匹配「${criteria}」的报价。没有替你放宽条件。`;
      return {
        payload: {
          type: intent, intent, filters, message: message + guide, items, total,
          apiUrl,
          sources: intent === "mixed" ? sourcesOf(snippets) : undefined,
          meta: { source: "rule", cached: false },
        },
        cacheTtlMs: null,
      };
    } catch (error) {
      console.warn("[ai] catalog lookup failed", error instanceof Error ? error.name : "unknown");
      return {
        payload: {
          type: "hint", intent, message: "暂时无法核对报价，请稍后重试。" + guide,
          meta: { source: "rule", cached: false },
        },
        cacheTtlMs: null,
      };
    }
  }

  if (intent === "guide") {
    if (snippets.length > 0) {
      return {
        payload: {
          type: "answer",
          intent,
          message: guideMessage(snippets),
          sources: sourcesOf(snippets),
          meta: { source: "rule", cached: false },
        },
        cacheTtlMs: ruleTtl,
      };
    }
    if (config && plainModelFallbackAllowed) {
      const answer = await callChatModel(env, buildModelMessages(question, snippets), 1200, 20000, config);
      if (answer) {
        return {
          payload: { type: "answer", intent, message: answer, sources: [], meta: { source: "model", cached: false } },
          cacheTtlMs: STATIC_CACHE_TTL_MS,
        };
      }
    }
    return {
      payload: {
        type: "hint",
        intent,
        message: "这个问题我暂时没有找到明确说明。可以换个说法，或直接查看使用指南。",
        suggestions: [...QUICK_QUESTIONS],
        meta: { source: "rule", cached: false },
      },
      cacheTtlMs: ruleTtl,
    };
  }

  if (config && plainModelFallbackAllowed) {
    const answer = await callChatModel(env, buildModelMessages(question, snippets), 1200, 20000, config);
    if (answer) {
      return {
        payload: { type: "answer", intent: "chat", message: answer, sources: [], meta: { source: "model", cached: false } },
        cacheTtlMs: STATIC_CACHE_TTL_MS,
      };
    }
  }

  // chat：没有明确意图，给更具体的问法示例
  return {
    payload: {
      type: "hint",
      intent: "chat",
      message: "这个问题我暂时没有把握。你可以试试问「便宜的 Claude 月付」「哪家店有 Claude 对接码」「开店怎么对接货源」。",
      suggestions: [...QUICK_QUESTIONS],
      meta: { source: "rule", cached: false },
    },
    cacheTtlMs: ruleTtl,
  };
}

/**
 * POST /api/ai：悬浮助手统一入口。
 */
export async function handleAiRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method Not Allowed" }, 405);
  }

  let body: { question?: unknown } | null = null;
  try {
    body = await request.json() as { question?: unknown };
  } catch {
    return jsonResponse({ error: "请求体必须是 JSON" }, 400);
  }

  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) return jsonResponse({ error: "请输入问题" }, 400);
  if (question.length > MAX_QUESTION_LENGTH) {
    return jsonResponse({ error: `问题请控制在 ${MAX_QUESTION_LENGTH} 个字符以内` }, 400);
  }

  const config = await readLlmConfig(env, env.DB);
  const normalizedQuestion = question.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
  const cacheKey = await sha256Hex(`catalog-v4\0${getLlmConfigFingerprint(config)}\0${normalizedQuestion}`);
  const cached = await readCache(env, cacheKey);
  if (cached) {
    return jsonResponse({ ...cached, meta: { ...cached.meta, cached: true } });
  }

  const limit = await checkRateLimit(env, clientIp(request));
  if (!limit.allowed) {
    return jsonResponse({ error: "今日体验次数已用完，可稍后再试" }, 429);
  }

  const classification = classifyIntent(question);
  const { payload, cacheTtlMs } = await buildPayload(env, question, classification, config);
  if (cacheTtlMs !== null) {
    await writeCache(env, cacheKey, payload, cacheTtlMs);
  }
  return jsonResponse(payload);
}

/**
 * POST /api/control/ai：管理后台 AI 助手（在 admin.ts 完成登录校验后调用）。
 * 不限速、不缓存，放开话题范围、轮次、篇幅与超时，尽可能发挥模型能力。
 */
export async function handleAdminAiRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method Not Allowed" }, 405);
  }

  let body: { question?: unknown } | null = null;
  try {
    body = await request.json() as { question?: unknown };
  } catch {
    return jsonResponse({ error: "请求体必须是 JSON" }, 400);
  }

  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) return jsonResponse({ error: "请输入问题" }, 400);
  if (question.length > 4000) return jsonResponse({ error: "问题请控制在 4000 个字符以内" }, 400);

  const config = await readLlmConfig(env, env.DB);
  if (!config) {
    return jsonResponse({ error: "尚未配置 AI 模型，请先在「系统设置 → AI 助手模型」填写接口地址、模型名称与 API Key。" }, 503);
  }

  const outcome = await runAgentWithOutcome(env, question, config, {
    systemPrompt: ADMIN_SYSTEM_PROMPT,
    toolMaxTokens: 4096,
    toolTimeoutMs: 60000,
    summaryMaxTokens: 2048,
    summaryTimeoutMs: 45000,
  });

  if (!outcome.result) {
    const message = outcome.fallbackReason === "unsupported_tools"
      ? "当前模型不支持工具调用，无法完成站内检索。可在系统设置中更换支持 Function Calling 的模型。"
      : "模型调用失败，请稍后再试。";
    return jsonResponse({ error: message }, 502);
  }

  const agent = outcome.result;
  return jsonResponse({
    message: agent.message,
    items: agent.items,
    total: agent.total,
    apiUrl: agent.apiUrl,
    sources: agent.sources,
    meta: { source: "model", cached: false },
  });
}

export { EMPTY_FILTERS };
