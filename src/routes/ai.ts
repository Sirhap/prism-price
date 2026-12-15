import { assistantEventResponse, AssistantStreamError, wantsAssistantStream, type AssistantProgress } from "../ai/assistantStream";
import { ADMIN_SYSTEM_PROMPT, runAgentWithOutcome, type AgentProductPreview } from "../ai/agent";
import { hideTelegramContacts } from "../collector/shopPresentation";
import { hasCatalogTermAlternatives, queryOffers } from "../ai/catalog";
import { reviewCatalogEvidence, reviewTitleNeedle } from "../ai/catalogReview";
import { hasTitleControlText } from "../ai/catalogEvidence";
import { requestsShopDirectory, reviewDirectoryShops } from "../ai/directoryReview";
import { AI_HISTORY_LIMIT, immediateReply, resolveConversation, signCatalogContext, verifyCatalogContext, type CatalogContext } from "../ai/conversation";
import { classifyIntent, describeFilters, exactBudget, hasForeignBudget, EMPTY_FILTERS, type AiIntent, type IntentFilters } from "../ai/intent";
import { matchKnowledge, QUICK_QUESTIONS, type KnowledgeSnippet } from "../ai/knowledge";
import { callChatModel, readLlmConfig, streamChatModel, type LlmConfig, type LlmMessage } from "../ai/llm";
import { normalizeProductQuery, type AppliedProductFilters } from "./search";
import { handleGetShops } from "./api";

/** 单 IP 每日体验次数上限 */
const DAILY_LIMIT = 30;
const MAX_QUESTION_LENGTH = 200;
const MAX_CONVERSATION_BODY = 16 * 1024;
const MAX_ADMIN_AI_BODY = 48 * 1024;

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
  /** Signed public-catalog constraints kept only in the caller's current conversation. */
  context?: string | null;
  catalogReview?: { status: "reviewed" | "unverified"; indexed: number; sampled: number; matched?: number };
  /** Legacy clients may inspect cached; AI answers are always generated for this request. */
  meta: { source: "rule" | "model"; cached: false };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Vary": "Accept" },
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
  resolvedShopName?: string;
}

function resolveAgentIntent(classificationIntent: AiIntent, hasItems: boolean, hasSources: boolean): AiIntent {
  if (hasItems) {
    return classificationIntent === "guide" || classificationIntent === "mixed" ? "mixed" : "compare";
  }
  if (classificationIntent === "chat" && !hasSources) return "chat";
  return "guide";
}

/** Actual shop listings are read fresh; usage/help questions remain guide requests. */
async function findDirectoryShops(env: Env,
                                        question: string,
                                        group: string,
                                        config: LlmConfig | null,
                                        progress?: AssistantProgress): Promise<AiAssistantPayload | null> {
  const text = question.normalize("NFKC").toLowerCase();
  const publicCodesOnly = /(?:对接码|分销码|integration codes?)/.test(text) &&
      /(?:哪家|哪些|找(?:一下|一找|带|有)|列出|推荐|有没有|哪里有|\b(?:find|which|show)\b)/.test(text) &&
      !/怎么用|怎么(?:填|绑定|设置)|如何(?:使用|填|绑定|设置)|\bhow (?:to|do)\b/.test(text);
  if (!publicCodesOnly && !requestsShopDirectory(question)) return null;
  const systems = [
    ["ldxp", /联动|链动|ldxp/], ["catfk", /云猫|catfk/], ["16688", /16688/],
    ["dujiaoka", /独角数卡/], ["acg-faka", /二次元发卡/],
  ] as const;
  const matches = systems.filter(([, pattern]) => pattern.test(text));
  if (matches.length > 1) {
    return { type: "hint", intent: "guide", message: "请先指定一个平台，或者不限定平台，我再查店铺目录。",
      meta: { source: "rule", cached: false } };
  }
  const params = new URLSearchParams({ page: "1", pageSize: "6" });
  if (publicCodesOnly) params.set("hasIntegrationCode", "1");
  if (group !== "all") params.set("brands", group);
  if (matches.length) params.set("systemType", matches[0][0]);
  const apiUrl = `/api/shops?${params}`;
  try {
    progress?.signal.throwIfAborted();
    progress?.phase("catalog");
    const response = await handleGetShops(new URL(apiUrl, "https://parity.sirhao.top"), env, true);
    if (!response.ok) throw new Error("directory query failed");
    const data = await response.json<{ shops: { shopName: string }[]; total: number }>();
    const candidates = data.shops.map(row => hideTelegramContacts(row.shopName))
      .filter(name => name && !hasTitleControlText(name));
    const reviewed = config ? await reviewDirectoryShops(env, config, question, candidates, data.total, publicCodesOnly, progress) : null;
    const names = reviewed ?? candidates.slice(0, 4);
    const status = config && reviewed === null ? "模型暂时未能筛选，以下是本站目录查询结果。" : "";
    const subject = group === "all" ? "" : `主营 ${group}的`;
    const scope = publicCodesOnly ? "公开对接码的" : "";
    const action = publicCodesOnly ? "打开店铺列表查看公开码。" : "打开店铺列表查看完整目录。";
    return { type: "answer", intent: "guide", total: data.total, ...(data.total > 0 ? { apiUrl } : {}),
      message: status + (data.total > 0
        ? `找到 ${data.total} 家${scope}${subject}店铺${names.length ? `，如：${names.join("、")}` : ""}。${action}`
        : `本站目录没有找到符合这些条件的${scope}${subject}店铺。`),
      meta: { source: reviewed === null ? "rule" : "model", cached: false } };
  } catch {
    return { type: "hint", intent: "guide", message: "暂时无法读取本站店铺目录，请稍后再试。",
      meta: { source: "rule", cached: false } };
  }
}

/** Match only a unique full public shop name; do not infer one from model text. */
async function findExplicitShop(env: Env, question: string): Promise<string | undefined> {
  try {
    const { results } = await env.DB.prepare(`SELECT DISTINCT shop_name FROM shops
      WHERE length(trim(shop_name)) >= 2 AND instr(lower(?), lower(shop_name)) > 0
      ORDER BY length(shop_name) DESC LIMIT 2`).bind(question).all<{ shop_name: string }>();
    const name = results[0]?.shop_name;
    return name && (results.length === 1 || name.includes(results[1].shop_name)) ? name : undefined;
  } catch {
    return undefined;
  }
}

async function buildPayload(
  env: Env,
  question: string,
  classification: ReturnType<typeof classifyIntent>,
  config: LlmConfig | null,
  continuation?: { constraints: CatalogContext; budget: ReturnType<typeof exactBudget> },
  progress?: AssistantProgress,
): Promise<BuiltPayload> {
  const shops = await findDirectoryShops(env, question, classification.filters.group, config, progress);
  if (shops) return { payload: shops };
  const comparison = classification.intent === "compare" || classification.intent === "mixed";
  const currentShop = comparison ? await findExplicitShop(env, question) : undefined;
  const shopName = currentShop ?? continuation?.constraints.shopName;
  const { intent } = classification;
  const snippets = matchKnowledge(question);
  const guideWithEvidence = intent === "guide" && snippets.length > 0;
  const budget = continuation?.budget ?? exactBudget(question);
  const invalidBudget = budget.min_price !== undefined && budget.max_price !== undefined && budget.min_price > budget.max_price;
  const needsClarification = comparison && (invalidBudget || hasForeignBudget(question) || classification.ambiguousRegion);
  const titleReview = comparison && classification.readyAccountOnly;
  // Keep hard constraints in SQL; let the model validate title evidence without changing those constraints.
  const direct = comparison && (titleReview || classification.strict || Boolean(shopName) ||
    Boolean(classification.region) || classification.stock !== "recent" || Object.keys(budget).length > 0);

  if (config && !direct && !needsClarification && !guideWithEvidence) {
    const agentOutcome = await runAgentWithOutcome(env, question, config, { maxRounds: 4, toolTimeoutMs: 11000, summaryTimeoutMs: 9000, progress });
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
        resolvedShopName: shopName,
      };
    }
  }

  const filters = normalizeFilters(classification.filters);
  const { stock, region, readyAccountOnly } = classification;

  if (intent === "compare" || intent === "mixed") {
    const guide = intent === "mixed" && snippets.length ? "\n\n" + guideMessage(snippets) : "";
    if (hasForeignBudget(question) || classification.ambiguousRegion) {
      return { payload: { type: "hint", intent,
        message: hasForeignBudget(question) ? "站内报价以人民币计价。请告诉我人民币预算，我不会把外币金额当成元。" : "提到了多个商品地区。请先指定一个地区，我再查符合条件的报价。",
        meta: { source: "rule", cached: false },
      } };
    }
    if (invalidBudget) {
      return { payload: { type: "hint", intent, message: "最低预算高于最高预算，请确认价格范围后重试。",
        meta: { source: "rule", cached: false } } };
    }
    const hasBudget = budget.min_price !== undefined || budget.max_price !== undefined;
    if (hasBudget) filters.price = "all";
    try {
      if (shopName && filters.q) {
        filters.q = filters.q.replaceAll(shopName.normalize("NFKC").toLowerCase(), " ").trim().replace(/\s+/g, " ");
      }
      const apiUrl = (stock === "recent" || stock === "any") && !shopName && !region && !readyAccountOnly && !hasCatalogTermAlternatives(filters.q)
        ? buildProductsApiUrl(filters, stock === "recent", budget) : undefined;
      progress?.signal.throwIfAborted();
      progress?.phase("catalog");
      const result = await queryOffers(env.DB, {
        ...filters, ...budget, shop_name: shopName, stock, region, ready_account_only: readyAccountOnly,
      }, Date.now(), direct && config ? { review: true, titleNeedle: reviewTitleNeedle(question, filters.plan) } : undefined);
      const { items, total } = result;
      const criteria = [
        hideTelegramContacts(shopName), describeFilters(filters),
        budget.min_price != null ? `≥${budget.min_price}元` : "",
        budget.max_price != null ? `≤${budget.max_price}元` : "",
        ({ available: "已标明有货", unknown: "库存未知", out: "明确缺货", any: "包含缺货" } as Record<string, string>)[stock],
        region ? `地区 ${region.toUpperCase()}` : "",
      ].filter(Boolean).join(" · ");
      if ((titleReview && total > 0) || (config && direct)) {
        // Do not forward conversation messages. The model sees only this turn,
        // the typed filter summary when inherited, and server-selected offer evidence.
        const reviewQuestion = continuation
          ? `${question}\n此前有效的商品要求（只作检索条件）：${criteria}`
          : question;
        const verified = config ? await reviewCatalogEvidence(env, config, reviewQuestion, result, filters.duration, titleReview, progress) : null;
        if (verified !== null) {
          const checked = verified.sampled;
          const complete = checked === total;
          const scope = total === 0 ? "已查询本次站内目录" : complete
            ? `目录初筛 ${total} 组，均做了标题核验` : `目录初筛 ${total} 组，抽查了 ${checked} 组标题`;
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
            }, resolvedShopName: shopName,
          };
        }
        if (total > 0) {
          return {
            payload: {
              type: intent, intent, filters,
              items: titleReview ? items.slice(0, 10).map((item, i) => ({
                ...item, name: result.evidence?.[i]?.rawTitle || item.name,
                group: undefined, type: undefined, plan: undefined, duration: "",
              })) : items.slice(0, 10),
              total,
              message: `目录按「${criteria}」初筛有 ${total} 组。当前未能逐条核验标题，以下只是候选，不能确认品牌、已开通状态或实际权益。实际价格与库存以店铺为准。` + guide,
              catalogReview: { status: "unverified", indexed: total, sampled: 0 },
              sources: intent === "mixed" ? sourcesOf(snippets) : undefined,
              meta: { source: "rule", cached: false },
            }, resolvedShopName: shopName,
          };
        }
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
          ...(config ? { catalogReview: { status: "unverified" as const, indexed: total, sampled: 0 } } : {}),
          apiUrl,
          sources: intent === "mixed" ? sourcesOf(snippets) : undefined,
          meta: { source: "rule", cached: false },
        },
        resolvedShopName: shopName,
      };
    } catch (error) {
      console.warn("[ai] catalog lookup failed", error instanceof Error ? error.name : "unknown");
      return {
        payload: {
          type: "hint", intent, message: "暂时无法核对报价，请稍后重试。" + guide,
          meta: { source: "rule", cached: false },
        },
      };
    }
  }

  if (intent === "guide") {
    if (snippets.length > 0) {
      const messages = buildModelMessages(question, snippets);
      let answer: string | null = null;
      if (config) {
        progress?.phase("model");
        answer = progress
          ? await streamChatModel(config, messages, { maxTokens: 1200, timeoutMs: 20000,
            signal: progress.signal, delta: progress.delta })
          : await callChatModel(env, messages, 1200, 20000, config);
      }
      return {
        payload: {
          type: "answer",
          intent,
          message: answer || (config ? "模型暂时无法回答。以下是本站现有指南：\n\n" : "") + guideMessage(snippets),
          sources: sourcesOf(snippets),
          meta: { source: answer ? "model" : "rule", cached: false },
        },
      };
    }
    return {
      payload: {
        type: "hint",
        intent,
        message: config ? "这次模型没有给出可核对的说明。可以换个问法，或直接查看使用指南。"
          : "这个问题我暂时没有找到明确说明。可以换个说法，或直接查看使用指南。",
        suggestions: [...QUICK_QUESTIONS],
        meta: { source: "rule", cached: false },
      },
    };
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
  };
}

type PublicAiBody = { question?: unknown; history?: unknown; context?: unknown };

async function readPublicAiBody(request: Request,
                                limit = MAX_CONVERSATION_BODY): Promise<{ body?: PublicAiBody; error?: 400 | 413 }> {
  if (Number(request.headers.get("content-length")) > limit) return { error: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { error: 400 };
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const read = await reader.read();
      if (read.done) break;
      bytes += read.value.length;
      if (bytes > limit) {
        await reader.cancel().catch(() => {});
        return { error: 413 };
      }
      text += decoder.decode(read.value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) return { error: 400 };
    return { body: body as PublicAiBody };
  } catch {
    return { error: 400 };
  } finally {
    reader.releaseLock();
  }
}

function immediateResponse(request: Request, payload: AiAssistantPayload): Response {
  return wantsAssistantStream(request) ? assistantEventResponse(request.signal, async () => payload) : jsonResponse(payload);
}

/** POST /api/ai：用户消息，选带有界用户窗口和服务端签名的目录条件；不接收角色或模型输出。 */
export async function handleAiRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "Method Not Allowed" }, 405);

  const { body, error } = await readPublicAiBody(request);
  if (!body) return jsonResponse({ error: error === 413 ? "对话请求过长" : "请求体必须是 JSON" }, error ?? 400);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return jsonResponse({ error: "请输入问题" }, 400);
  if (question.length > MAX_QUESTION_LENGTH) {
    return jsonResponse({ error: `问题请控制在 ${MAX_QUESTION_LENGTH} 个字符以内` }, 400);
  }

  const reply = immediateReply(question);
  if (reply) return immediateResponse(request, {
    type: reply.hint ? "hint" : "answer", intent: "chat", message: reply.message,
    ...(reply.clear ? { context: null } : {}),
    ...(reply.hint ? { suggestions: [...QUICK_QUESTIONS] } : {}),
    meta: { source: "rule", cached: false },
  });

  const suppliedContext = Object.hasOwn(body, "context");
  const prior = suppliedContext ? await verifyCatalogContext(body.context, env.INGEST_SECRET) : undefined;
  const history = Array.isArray(body.history)
    ? body.history.slice(-AI_HISTORY_LIMIT).filter((item): item is string =>
      typeof item === "string" && item.length > 0 && item.length <= MAX_QUESTION_LENGTH)
    : [];
  const turn = resolveConversation(question, history, prior, !suppliedContext);
  if (turn.kind === "clarify") {
    const expired = suppliedContext && !prior && body.context !== null;
    return immediateResponse(request, {
      type: "hint", intent: "chat",
      message: expired ? "之前的比价条件已失效。再告诉我商品名和你想保留的条件，我重新查。"
        : turn.aboutFilter ? "你想查哪款商品？给我商品名，我就能按你说的价格、库存或周期继续找。"
          : "你是想查商品报价、找店铺，还是问本站怎么用？给我一个商品名或店铺名，我帮你查。",
      suggestions: [...QUICK_QUESTIONS],
      ...(expired ? { context: null } : {}),
      meta: { source: "rule", cached: false },
    });
  }

  const limit = await checkRateLimit(env, clientIp(request));
  if (!limit.allowed) return jsonResponse({ error: "今日体验次数已用完，可稍后再试" }, 429);

  const config = await readLlmConfig(env, env.DB);

  const continuation = turn.kind === "catalog" && turn.retained && turn.context
    ? { constraints: turn.context, budget: turn.budget } : undefined;
  const respond = async (progress?: AssistantProgress) => {
    const { payload, resolvedShopName } = await buildPayload(env, question, turn.classification, config, continuation, progress);
    if ((payload.type === "compare" || payload.type === "mixed") && turn.context) {
      const context = await signCatalogContext({ ...turn.context, shopName: resolvedShopName || turn.context.shopName }, env.INGEST_SECRET);
      if (context) return { ...payload, context };
    }
    const newScope = turn.kind === "site" || (turn.kind === "catalog" && !turn.retained);
    return { ...payload, ...(suppliedContext && newScope ? { context: null } : {}) };
  };
  return wantsAssistantStream(request) ? assistantEventResponse(request.signal, respond) : jsonResponse(await respond());
}

/** Administrator-only entry point; authorization still lives in the admin router. */
export async function handleAdminAiRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "Method Not Allowed" }, 405);
  const { body, error } = await readPublicAiBody(request, MAX_ADMIN_AI_BODY);
  if (!body) return jsonResponse({ error: error === 413 ? "对话请求过长" : "请求体必须是 JSON" }, error ?? 400);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return jsonResponse({ error: "请输入问题" }, 400);
  if (question.length > 4000) return jsonResponse({ error: "问题请控制在 4000 个字符以内" }, 400);

  const config = await readLlmConfig(env, env.DB);
  if (!config) {
    return jsonResponse({ error: "尚未配置 AI 模型，请先在「系统设置 → AI 助手模型」填写接口地址、模型名称与 API Key。" }, 503);
  }

  const respond = async (progress?: AssistantProgress) => {
    // Free-form admin questions with no indication of site data have no tool step.
    if (progress && classifyIntent(question).intent === "chat" &&
        !/站内|本站|后台|报价|目录|店铺|商品|店名|库存|访客|浏览量|销量|同步|收录|价格|指南|工具|数据|统计|报表|订单|catalog|prism|products?|shops?|prices?|stock|sales|visits?|traffic|metrics?|stats?/i.test(question)) {
      progress.phase("model");
      const answer = await streamChatModel(config, [
        { role: "system", content: ADMIN_SYSTEM_PROMPT + "\n当前轮不查询站内数据，不能声称查到了商品、店铺或统计。" },
        { role: "user", content: question },
      ], { maxTokens: 2048, timeoutMs: 45000, signal: progress.signal, delta: progress.delta });
      if (!answer) throw new AssistantStreamError("模型未能完成回答，请稍后手动重试。");
      return { message: answer, meta: { source: "model", cached: false } };
    }

    const outcome = await runAgentWithOutcome(env, question, config, {
      systemPrompt: ADMIN_SYSTEM_PROMPT,
      toolMaxTokens: 4096,
      toolTimeoutMs: 60000,
      summaryMaxTokens: 2048,
      summaryTimeoutMs: 45000,
      progress,
      streamFinal: Boolean(progress),
    });

    if (!outcome.result) {
      const message = outcome.fallbackReason === "unsupported_tools"
        ? "当前模型不支持工具调用，无法完成站内检索。可在系统设置中更换支持 Function Calling 的模型。"
        : "模型调用失败，请稍后再试。";
      throw new AssistantStreamError(message);
    }

    const agent = outcome.result;
    return {
      message: agent.message,
      items: agent.items,
      total: agent.total,
      apiUrl: agent.apiUrl,
      sources: agent.sources,
      meta: { source: progress && outcome.fallbackReason ? "rule" : "model", cached: false },
    };
  };
  if (wantsAssistantStream(request)) return assistantEventResponse(request.signal, respond);
  try {
    return jsonResponse(await respond());
  } catch (failure) {
    return jsonResponse({ error: failure instanceof AssistantStreamError ? failure.message : "模型调用失败，请稍后再试。" }, 502);
  }
}

export { EMPTY_FILTERS };
