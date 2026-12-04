import { SHOP_SYSTEMS } from "../collector/shopSystems";
import { handleGetProducts, handleGetShopIntro, handleGetShops } from "../routes/api";
import {
  PRODUCT_DURATION_OPTIONS,
  PRODUCT_PLAN_OPTIONS,
  PRODUCT_PRICE_OPTIONS,
  PRODUCT_SORT_OPTIONS,
  PRODUCT_TYPE_OPTIONS,
} from "../routes/search";
import { PRODUCT_GROUPS } from "../types";
import { matchKnowledge } from "./knowledge";
import {
  callChatModel,
  callChatModelWithToolsOutcome,
  readLlmConfig,
  type LlmConfig,
  type LlmFailureReason,
  type LlmMessage,
  type LlmToolCall,
  type LlmToolDefinition,
} from "./llm";

export interface AgentProductPreview {
  name: string;
  group?: string;
  minPrice: number;
  shopCount: number;
  shopName?: string;
  itemUrl?: string;
  shopUrl?: string;
}

export interface AgentResult {
  message: string;
  items?: AgentProductPreview[];
  total?: number;
  apiUrl?: string;
  sources?: Array<{ title: string; url: string }>;
}

export interface AgentRunOutcome {
  result: AgentResult | null;
  fallbackReason?: LlmFailureReason;
  config: LlmConfig | null;
}

/** Agent 运行参数，管理后台可放宽轮次、篇幅与超时以放开模型能力。 */
export interface AgentRunOptions {
  systemPrompt?: string;
  maxRounds?: number;
  toolMaxTokens?: number;
  toolTimeoutMs?: number;
  summaryMaxTokens?: number;
  summaryTimeoutMs?: number;
}

/** 兜底上限：只为防止模型无限循环调用工具，正常查询远达不到。 */
const MAX_ROUNDS_FALLBACK = 40;
const INTERNAL_ORIGIN = "http://internal.local";
/** 店铺简介按工具粒度截断，避免长简介挤占模型上下文。 */
const SHOP_DESCRIPTION_LIMIT = 500;
const SHOP_DETAIL_DESCRIPTION_LIMIT = 2000;

const SYSTEM_PROMPT = [
  "你是棱镜比价（PRISM）的导购与站点助手，可调用工具查询真实商品报价、收录店铺与站点指南。",
  "工作规则：",
  "1. 凡涉及价格、库存、商品规格、店铺或对接码，必须先调用工具获取数据，严禁编造价格、店铺名、库存或链接。",
  "2. 查商品优先用结构化参数（group、type、plan、duration、price、sort）；q 仅填未覆盖的具体型号或细分词（如 gpt-4o、claude code），切勿把品牌名或“便宜/月付/有货”重复放进 q（q 会按空格做严格分词 AND 匹配，容易查空）。",
  "3. 若带多条件查询返回 total=0，应立即放宽条件（先清空 q，或去掉 plan/duration）重查一次再下结论。",
  "4. 查店铺或对接码/货源用 search_shops；想看某家店的店铺简介、主营类别、销量与保证金等档案，用 search_shops 返回的 id 调 get_shop_detail；查开店、对接码规则、收录、赞助、验证、售后边界用 get_site_guide。",
  "5. 使用与用户相同的语言回答（默认简体中文，英文提问用英文），控制在 260 字以内；推荐商品时说明最低价、同款店铺数及库存/交付类型（如有），并提醒“实际价格与库存以店铺页面为准”。",
  "6. 资料或工具结果不足时如实说明；与比价或站点完全无关的问题简短回应并引导回比价查询。",
].join("\n");

/** 管理后台助手：面向管理员，放开话题范围与篇幅限制，但仍要求站内数据走工具查询、不得编造。 */
export const ADMIN_SYSTEM_PROMPT = [
  "你是棱镜比价（PRISM）管理后台的智能助手，为站点管理员提供数据分析、内容检索、运营答疑与一般性问答服务。",
  "你可调用工具查询真实商品报价、收录店铺与站点指南，也可就后台运营、数据解读等一般问题直接回答，不必局限于比价话题。",
  "工作规则：",
  "1. 凡涉及价格、库存、商品规格、店铺、对接码等站内数据，必须先调用工具获取真实数据，严禁编造价格、店铺名、库存、销量或链接。",
  "2. 查商品优先用结构化参数（group、type、plan、duration、price、sort）；q 仅填未覆盖的具体型号或细分词（如 gpt-4o、claude code），不要把品牌名或“便宜/月付/有货”重复放进 q。",
  "3. 多条件查询返回 total=0 时，应先放宽条件（清空 q 或去掉 plan/duration）重查一次再下结论。",
  "4. 查店铺或对接码/货源用 search_shops；想看某家店的店铺简介、主营类别、销量与保证金等档案，用 search_shops 返回的 id 调 get_shop_detail；查开店、对接码规则、收录、赞助、验证、售后边界用 get_site_guide。",
  "5. 使用与用户相同的语言回答（默认简体中文），尽量详实、结构清晰、重点突出；涉及价格时提醒“实际价格与库存以店铺页面为准”。",
  "6. 数据或工具结果不足时如实说明，不要臆造；不回答违法、有害或明显恶意诱导的内容。",
].join("\n");

const TOOL_DEFINITIONS: LlmToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_products",
      description: "按关键词、品牌、交付类型、套餐、时长、价格区间搜索商品报价。返回真实最低价、同款店铺数、交付类型与库存状态。",
      parameters: {
        type: "object",
        properties: {
          q: { type: "string", description: "仅填具体型号或细分关键词（如 gpt-4o、claude code、独享）；不要重复填品牌名、套餐或“便宜/月付”" },
          group: {
            type: "string",
            enum: [...PRODUCT_GROUPS],
            description: "品牌或品类分组。其中「组合会员」对应 xAI 组合会员，「中转」对应 API 中转额度，「AI创作」对应 AI 视频/创作",
          },
          type: {
            type: "string",
            enum: [...PRODUCT_TYPE_OPTIONS],
            description: "交付类型：ready=成品账号，recharge=代充/卡密/CDK，api=API中转，sms-service=接码服务，tutorial=工具教程",
          },
          plan: { type: "string", enum: [...PRODUCT_PLAN_OPTIONS], description: "订阅套餐类型（中转、DeepSeek、影音会员等无套餐分组会自动忽略）" },
          duration: { type: "string", enum: [...PRODUCT_DURATION_OPTIONS], description: "订阅周期（中转、虚拟卡、账号类等无周期分组会自动忽略）" },
          price: { type: "string", enum: [...PRODUCT_PRICE_OPTIONS], description: "价格区间（人民币）" },
          hide_recent_out_of_stock: {
            type: "boolean",
            description: "是否隐藏近 24 小时缺货报价，默认 true；仅在用户明确要求包含缺货报价时设为 false",
          },
          sort: { type: "string", enum: [...PRODUCT_SORT_OPTIONS], description: "排序方式，找最便宜用 price-asc，看最新同步用 updated-desc" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_shops",
      description: "搜索收录的卡网店铺。可按关键词、卡网系统、是否有对接码/分销码、是否有在售商品筛选。返回店铺 id、简介、主营类别与对接码。",
      parameters: {
        type: "object",
        properties: {
          q: { type: "string", description: "店铺名称、主营关键词或域名关键词" },
          has_integration_code: { type: "boolean", description: "是否只看有公开对接码/分销码的店铺" },
          only_in_stock: { type: "boolean", description: "是否只看当前有在售商品的店铺" },
          system_type: {
            type: "string",
            enum: Object.keys(SHOP_SYSTEMS),
            description: "卡网系统类型：ldxp=联动小铺，catfk=云猫寄售，16688=16688交易平台，acg-faka=二次元发卡，dujiaoka=独角数卡",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_shop_detail",
      description: "查询单个店铺的完整档案：店铺简介原文、主营类别分布、卡网系统、对接码、在售商品数、销量与保证金、收录时间、最近同步时间与近 30 天销量趋势。shop_id 取自 search_shops 返回的 id。",
      parameters: {
        type: "object",
        properties: {
          shop_id: { type: "string", description: "店铺 id，必须来自 search_shops 的返回结果" },
        },
        required: ["shop_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_site_guide",
      description: "查询棱镜比价站点指南：开店、对接码、提交收录、赞助投放、价格准确性、访问验证、售后边界、支持品牌等。",
      parameters: {
        type: "object",
        properties: {
          topic: { type: "string", description: "要查询的主题关键词或用户原问题" },
        },
        required: ["topic"],
      },
    },
  },
];

function parseArguments(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function stringArg(args: Record<string, unknown>, key: string, maxLength = 120): string {
  const value = args[key];
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

interface ProductSearchItem {
  name?: string;
  group?: string;
  attributes?: {
    type?: string;
    plan?: string;
    duration?: string;
    warranty?: string;
  };
  warrantyText?: string;
  minPrice?: number;
  maxPrice?: number;
  shopCount?: number;
  shopName?: string;
  stockStatus?: string;
  itemUrl?: string;
  shopUrl?: string;
}

async function runProductSearch(env: Env, args: Record<string, unknown>): Promise<ToolExecution> {
  const params = new URLSearchParams();
  const q = stringArg(args, "q");
  if (q) params.set("q", q);
  for (const key of ["group", "type", "plan", "duration", "price", "sort"]) {
    const value = stringArg(args, key, 40);
    if (value) params.set(key, value);
  }
  const hideOutOfStock = args.hide_recent_out_of_stock !== false;
  if (hideOutOfStock) params.set("hideRecentOutOfStock", "1");
  params.set("page", "1");
  params.set("pageSize", "6");

  const response = await handleGetProducts(new URL(`/api/products?${params.toString()}`, INTERNAL_ORIGIN), env, { enableRecommendation: false });
  const data = await response.json() as { items?: ProductSearchItem[]; total?: number };
  const rawItems = data.items || [];
  const total = Number(data.total || 0);

  const items: AgentProductPreview[] = rawItems.slice(0, 4).map((item) => ({
    name: String(item.name || ""),
    group: item.group ? String(item.group) : undefined,
    minPrice: Number(item.minPrice || 0),
    shopCount: Number(item.shopCount || 0),
    shopName: item.shopName ? String(item.shopName) : undefined,
    itemUrl: item.itemUrl ? String(item.itemUrl) : undefined,
    shopUrl: item.shopUrl ? String(item.shopUrl) : undefined,
  }));

  const modelItems = rawItems.slice(0, 6).map((item) => ({
    name: String(item.name || ""),
    group: item.group || undefined,
    type: item.attributes?.type || undefined,
    plan: item.attributes?.plan || undefined,
    duration: item.attributes?.duration || undefined,
    minPrice: Number(item.minPrice || 0),
    maxPrice: item.maxPrice !== undefined ? Number(item.maxPrice) : undefined,
    shopCount: Number(item.shopCount || 0),
    shopName: item.shopName || undefined,
    stockStatus: item.stockStatus || undefined,
    warranty: item.warrantyText || item.attributes?.warranty || undefined,
  }));

  const apiParams = new URLSearchParams(params);
  if (!hideOutOfStock) apiParams.set("hideRecentOutOfStock", "0");

  const content = JSON.stringify({
    total,
    truncated: total > modelItems.length,
    items: modelItems,
    ...(total === 0 ? { hint: "未命中商品，请尝试清空 q 或放宽 plan/duration 后重新查询。" } : {}),
  });
  return { ok: true, content, items, total, apiUrl: `/api/products?${apiParams.toString()}` };
}

interface ShopCategorySummary {
  label?: string;
  count?: number;
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function formatCategories(categories: ShopCategorySummary[] | undefined): string[] {
  return (categories || [])
    .slice(0, 6)
    .map((category) => `${String(category.label || "")}(${Number(category.count || 0)})`);
}

async function runShopSearch(env: Env, args: Record<string, unknown>): Promise<ToolExecution> {
  const params = new URLSearchParams();
  const q = stringArg(args, "q");
  if (q) params.set("q", q);
  if (args.has_integration_code === true) params.set("hasIntegrationCode", "1");
  if (args.only_in_stock === true) params.set("onlyInStock", "1");
  const systemType = stringArg(args, "system_type", 20);
  if (systemType && Object.prototype.hasOwnProperty.call(SHOP_SYSTEMS, systemType)) {
    params.set("systemType", systemType);
  }
  params.set("page", "1");
  params.set("pageSize", "6");

  const response = await handleGetShops(new URL(`/api/shops?${params.toString()}`, INTERNAL_ORIGIN), env);
  const data = await response.json() as {
    shops?: Array<{
      id?: string;
      shopName?: string;
      shopUrl?: string;
      description?: string;
      productCount?: number;
      integrationCodes?: string[];
      systemTypeLabel?: string;
      mainCategories?: ShopCategorySummary[];
    }>;
    total?: number;
  };
  const shops = (data.shops || []).slice(0, 5).map((shop) => ({
    id: String(shop.id || ""),
    name: String(shop.shopName || ""),
    url: String(shop.shopUrl || ""),
    products: Number(shop.productCount || 0),
    system: shop.systemTypeLabel ? String(shop.systemTypeLabel) : "",
    codes: Array.isArray(shop.integrationCodes) ? shop.integrationCodes.slice(0, 5) : [],
    categories: formatCategories(shop.mainCategories),
    description: clip(String(shop.description || "").trim(), SHOP_DESCRIPTION_LIMIT),
  }));
  const total = Number(data.total || shops.length);
  return {
    ok: true,
    content: JSON.stringify({ total, truncated: total > shops.length, shops }),
    total,
    apiUrl: `/api/shops?${params.toString()}`,
  };
}

async function runShopDetail(env: Env, args: Record<string, unknown>): Promise<ToolExecution> {
  const shopId = stringArg(args, "shop_id");
  if (!shopId) {
    return { ok: false, content: "缺少 shop_id，请先用 search_shops 查到店铺 id 再查询档案。" };
  }
  const response = await handleGetShopIntro(shopId, env);
  if (!response.ok) {
    return { ok: false, content: `未找到店铺（${shopId}），请先用 search_shops 确认店铺 id。` };
  }
  const data = await response.json() as {
    shop?: {
      id?: string;
      shopName?: string;
      shopUrl?: string;
      description?: string;
      integrationCodes?: string[];
      mainCategories?: ShopCategorySummary[];
      systemTypeLabel?: string;
      syncSupported?: boolean;
      syncState?: string;
      lastError?: string;
      createdAt?: string | null;
      staleDays?: number;
      lastSyncedAt?: string | null;
      productCount?: number;
      shopSellCount?: number | null;
      ldxpProfile?: { salesVisible?: boolean; depositVisible?: boolean; depositMoney?: number | null };
      salesTrend?: Record<string, unknown> | null;
      shopSignals?: Record<string, unknown>;
    };
  };
  const shop = data.shop;
  if (!shop) {
    return { ok: false, content: `店铺档案为空（${shopId}），请换一家店铺或重新搜索。` };
  }
  const description = String(shop.description || "").trim();
  return {
    ok: true,
    content: JSON.stringify({
      id: String(shop.id || shopId),
      name: String(shop.shopName || ""),
      url: String(shop.shopUrl || ""),
      system: shop.systemTypeLabel ? String(shop.systemTypeLabel) : "",
      description: description ? clip(description, SHOP_DETAIL_DESCRIPTION_LIMIT) : "该店铺没有公开简介。",
      categories: formatCategories(shop.mainCategories),
      codes: Array.isArray(shop.integrationCodes) ? shop.integrationCodes.slice(0, 5) : [],
      products: Number(shop.productCount || 0),
      sales: shop.shopSellCount ?? null,
      deposit: shop.ldxpProfile?.depositVisible ? (shop.ldxpProfile.depositMoney ?? null) : null,
      syncSupported: shop.syncSupported === true,
      syncState: String(shop.syncState || ""),
      lastError: clip(String(shop.lastError || ""), 200),
      createdAt: shop.createdAt ?? null,
      lastSyncedAt: shop.lastSyncedAt ?? null,
      staleDays: Number(shop.staleDays || 0),
      salesTrend: shop.salesTrend ?? null,
      signals: shop.shopSignals ?? null,
    }),
  };
}

function runGuideSearch(question: string, args: Record<string, unknown>): ToolExecution {
  const topic = stringArg(args, "topic", 200) || question;
  let snippets = matchKnowledge(topic, 3);
  if (snippets.length === 0 && topic !== question) {
    snippets = matchKnowledge(question, 3);
  }
  const content = snippets.length > 0
    ? snippets.map((snippet) => `${snippet.title}（${snippet.url}）：${snippet.answer}`).join("\n")
    : "没有找到对应的站点指南条目。请如实说明并建议查看使用指南（/guide/）或关于页面（/about/）。";
  return {
    ok: true,
    content,
    sources: snippets.map((snippet) => ({ title: snippet.title, url: snippet.url })),
  };
}

interface ToolExecution {
  ok: boolean;
  content: string;
  items?: AgentProductPreview[];
  total?: number;
  apiUrl?: string;
  sources?: Array<{ title: string; url: string }>;
}

async function executeTool(env: Env, question: string, call: LlmToolCall): Promise<ToolExecution> {
  const args = parseArguments(call.function.arguments);
  if (!args) {
    return { ok: false, content: "工具参数不是合法 JSON 对象，请修正参数格式后重试。" };
  }
  try {
    if (call.function.name === "search_products") {
      return await runProductSearch(env, args);
    }
    if (call.function.name === "search_shops") {
      return await runShopSearch(env, args);
    }
    if (call.function.name === "get_shop_detail") {
      return await runShopDetail(env, args);
    }
    if (call.function.name === "get_site_guide") {
      return runGuideSearch(question, args);
    }
  } catch {
    return { ok: false, content: "工具执行失败，请基于已有信息回答并说明暂时无法查询。" };
  }
  return { ok: false, content: `未知工具：${call.function.name}` };
}

function mergeSources(
  sourcesMap: Map<string, { title: string; url: string }>,
  incoming?: Array<{ title: string; url: string }>,
): void {
  if (!incoming) return;
  for (const source of incoming) {
    if (!sourcesMap.has(source.url)) sourcesMap.set(source.url, source);
  }
}

/**
 * 工具调用型 Agent：模型自行决定查商品、店铺、店铺档案还是指南，轮次不设上限（仅保留防死循环兜底），并确保输出汇总。
 */
export async function runAgentWithOutcome(
  env: Env,
  question: string,
  preloadedConfig?: LlmConfig | null,
  options: AgentRunOptions = {},
): Promise<AgentRunOutcome> {
  const config = preloadedConfig === undefined ? await readLlmConfig(env, env.DB) : preloadedConfig;
  if (!config) return { result: null, fallbackReason: "no_config", config: null };

  const systemPrompt = options.systemPrompt ?? SYSTEM_PROMPT;
  const maxRounds = Math.max(1, Math.min(MAX_ROUNDS_FALLBACK, options.maxRounds ?? MAX_ROUNDS_FALLBACK));
  const toolMaxTokens = options.toolMaxTokens ?? 2000;
  const toolTimeoutMs = options.toolTimeoutMs ?? 30000;
  const summaryMaxTokens = options.summaryMaxTokens ?? 1200;
  const summaryTimeoutMs = options.summaryTimeoutMs ?? 20000;

  const messages: LlmMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: question },
  ];
  let productItems: AgentProductPreview[] | undefined;
  let productTotal: number | undefined;
  let productApiUrl: string | undefined;
  let shopApiUrl: string | undefined;
  const sourcesMap = new Map<string, { title: string; url: string }>();

  const buildSnapshot = (message: string): AgentResult => {
    const hasItems = Boolean(productItems?.length);
    return {
      message,
      items: hasItems ? productItems : undefined,
      total: hasItems ? productTotal : undefined,
      apiUrl: hasItems ? productApiUrl : (shopApiUrl ?? productApiUrl),
      sources: [...sourcesMap.values()],
    };
  };

  for (let round = 0; round < maxRounds; round += 1) {
    const outcome = await callChatModelWithToolsOutcome(env, messages, TOOL_DEFINITIONS, toolMaxTokens, toolTimeoutMs, config);
    if (!outcome.ok) {
      if (productItems?.length) {
        return {
          result: buildSnapshot("已检索到以下当前报价，更多细节可查看列表或稍后再试。"),
          config,
        };
      }
      return { result: null, fallbackReason: outcome.reason, config };
    }

    const { content, toolCalls } = outcome.result;
    if (toolCalls.length === 0) {
      const message = (content || "").trim();
      if (!message) {
        return productItems?.length
          ? { result: buildSnapshot("已为你查到以下相关报价，实际价格与库存以店铺页面为准。"), config }
          : { result: null, fallbackReason: "http_error", config };
      }
      return { result: buildSnapshot(message), config };
    }

    messages.push({ role: "assistant", content: content ?? "", tool_calls: toolCalls });
    for (const call of toolCalls) {
      const execution = await executeTool(env, question, call);
      if (execution.ok) {
        if (call.function.name === "search_products") {
          productItems = execution.items ?? [];
          productTotal = execution.total ?? 0;
          productApiUrl = execution.apiUrl;
        } else if (call.function.name === "search_shops") {
          shopApiUrl = execution.apiUrl;
        }
        mergeSources(sourcesMap, execution.sources);
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: execution.content });
    }
  }

  // 达到工具调用轮次上限时，再发起一次无工具请求让模型汇总已获取的信息。
  const summary = await callChatModel(
    env,
    [
      ...messages,
      { role: "system", content: "工具查询轮次已达上限，请直接基于已有工具结果简明回答用户问题，不要继续调用工具。" },
    ],
    summaryMaxTokens,
    summaryTimeoutMs,
    config,
  );
  if (summary) {
    return { result: buildSnapshot(summary), config };
  }

  return {
    result: buildSnapshot(
      productItems?.length
        ? "查询步骤较多，先展示目前找到的报价，实际价格与库存以店铺页面为准。"
        : "这个问题我暂时没有查清楚，可以换个说法，或查看站点使用指南。",
    ),
    config,
  };
}

/** 兼容旧调用方的简洁入口。 */
export async function runAgent(env: Env, question: string): Promise<AgentResult | null> {
  const outcome = await runAgentWithOutcome(env, question);
  return outcome.result;
}
