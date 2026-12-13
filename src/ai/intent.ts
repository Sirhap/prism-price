import { PRODUCT_GROUPS, type ProductGroup } from "../types";

/** AI 助手可识别的意图类型 */
export type AiIntent = "compare" | "guide" | "mixed" | "chat";

/** 规则层抽出的原始筛选候选，后续统一交给 normalizeProductQuery 校验 */
export interface IntentFilters {
  group: string;
  type: string;
  plan: string;
  duration: string;
  price: string;
  sort: string;
  q: string;
}

export interface IntentClassification {
  intent: AiIntent;
  filters: IntentFilters;
  /** 命中的规则信号，便于调试与前端提示 */
  signals: string[];
}

export const EMPTY_FILTERS: IntentFilters = {
  group: "all",
  type: "all",
  plan: "all",
  duration: "all",
  price: "all",
  sort: "",
  q: "",
};

/**
 * 品牌/分类别名映射。键为小写别名，值为 PRODUCT_GROUPS 中的规范分组。
 * 匹配时按别名长度降序，避免「gpt」抢先于「gpt-4」这类长词。
 */
const BRAND_ALIAS_LIST: ReadonlyArray<readonly [string, ProductGroup]> = [
  ["chatgpt", "ChatGPT"], ["chat gpt", "ChatGPT"], ["gpt-4", "ChatGPT"], ["gpt4", "ChatGPT"],
  ["gpt", "ChatGPT"], ["openai", "ChatGPT"], ["奥特曼", "ChatGPT"],
  ["codex", "Codex"],
  ["claude", "Claude"], ["克劳德", "Claude"], ["anthropic", "Claude"], ["sonnet", "Claude"], ["opus", "Claude"], ["haiku", "Claude"],
  ["gemini", "Gemini"], ["双子星", "Gemini"], ["bard", "Gemini"],
  ["grok", "Grok"],
  ["cursor", "Cursor"],
  ["kiro", "Kiro"],
  ["antigravity", "Antigravity"],
  ["deepseek", "DeepSeek"], ["深度求索", "DeepSeek"],
  ["kimi", "Kimi"], ["月之暗面", "Kimi"], ["moonshot", "Kimi"],
  ["muse", "Muse"],
  ["智谱", "智谱"], ["glm", "智谱"], ["chatglm", "智谱"],
  ["augment", "Augment"],
  ["perplexity", "Perplexity"],
  ["千问", "千问"], ["qwen", "千问"], ["通义", "千问"],
  ["minimax", "MiniMax"],
  ["sora", "AI视频"], ["runway", "AI视频"], ["pika", "AI视频"], ["视频生成", "AI视频"],
  ["midjourney", "AI绘图"], ["绘图", "AI绘图"], ["画图", "AI绘图"], ["stable diffusion", "AI绘图"],
  ["suno", "AI音乐"], ["音乐生成", "AI音乐"],
  ["ai创作", "AI创作"], ["ai 创作", "AI创作"],
  ["api中转", "中转"], ["中转", "中转"],
  ["虚拟卡", "虚拟卡"],
  ["代理ip", "代理IP"], ["ip代理", "代理IP"], ["机场", "代理IP"], ["代理", "代理IP"],
  ["邮箱账号", "邮箱账号"], ["gmail", "邮箱账号"], ["outlook", "邮箱账号"],
  ["平台账号", "平台账号"],
  ["短信接码", "接码服务"], ["接码平台", "接码服务"], ["接码服务", "接码服务"],
  ["云手机", "云手机"],
  ["软件工具", "软件工具"],
  ["数字素材", "数字素材"],
  ["工具教程", "工具教程"],
  ["手机卡", "手机卡"], ["流量卡", "手机卡"],
  ["游戏商品", "游戏商品"], ["点卡", "游戏商品"],
  ["netflix", "影音会员"], ["奈飞", "影音会员"], ["spotify", "影音会员"], ["影音", "影音会员"],
  ["telegram会员", "社交会员"], ["tg会员", "社交会员"], ["社交会员", "社交会员"],
  ["网盘", "网盘服务"], ["百度网盘", "网盘服务"],
  ["生活优惠", "生活优惠"], ["优惠券", "生活优惠"],
  ["xai组合会员", "组合会员"], ["xai 组合会员", "组合会员"], ["组合会员", "组合会员"], ["xai组合", "组合会员"], ["grok组合", "组合会员"],
];
const BRAND_ALIASES: ReadonlyArray<readonly [string, ProductGroup]> = [...BRAND_ALIAS_LIST]
  .sort((a, b) => b[0].length - a[0].length);

/** 商品类型别名 → PRODUCT_TYPE_OPTIONS */
const TYPE_ALIAS_LIST: ReadonlyArray<readonly [string, string]> = [
  ["成品账号", "ready"], ["成品号", "ready"], ["独享账号", "ready"], ["独享号", "ready"], ["现号", "ready"],
  ["代充", "recharge"], ["充值", "recharge"], ["兑换码", "recharge"], ["卡密", "recharge"], ["cdk", "recharge"],
  ["api中转", "api"], ["中转api", "api"], ["中转站", "api"], ["api", "api"],
  ["短信接码", "sms-service"], ["接码服务", "sms-service"], ["接码", "sms-service"],
  ["工具教程", "tutorial"], ["教程", "tutorial"],
];
const TYPE_ALIASES: ReadonlyArray<readonly [string, string]> = [...TYPE_ALIAS_LIST]
  .sort((a, b) => b[0].length - a[0].length);

/** 套餐别名 → PRODUCT_PLAN_OPTIONS */
const PLAN_ALIAS_LIST: ReadonlyArray<readonly [string, string]> = [
  ["pro20", "pro20"], ["pro5", "pro5"],
  ["plus", "plus"], ["加号", "plus"],
  ["professional", "pro"], ["pro", "pro"],
  ["ultra", "ultra"],
  ["team", "team"], ["团队", "team"], ["business", "team"],
  ["免费", "free"], ["free", "free"],
];
const PLAN_ALIASES: ReadonlyArray<readonly [string, string]> = [...PLAN_ALIAS_LIST]
  .sort((a, b) => b[0].length - a[0].length);

/** 时长别名 → PRODUCT_DURATION_OPTIONS */
const DURATION_ALIAS_LIST: ReadonlyArray<readonly [string, string]> = [
  ["half-year", "half-year"], ["半年", "half-year"], ["6个月", "half-year"],
  ["quarter", "quarter"], ["季度", "quarter"], ["3个月", "quarter"],
  ["month", "month"], ["月付", "month"], ["包月", "month"], ["月度", "month"],
  ["week", "week"], ["周付", "week"], ["星期", "week"],
  ["day", "day"], ["日付", "day"], ["包天", "day"],
  ["year", "year"], ["年付", "year"], ["包年", "year"], ["年度", "year"],
];
const DURATION_ALIASES: ReadonlyArray<readonly [string, string]> = [...DURATION_ALIAS_LIST]
  .sort((a, b) => b[0].length - a[0].length);

/** 站点指南类意图的触发词 */
const GUIDE_KEYWORDS = [
  "开店", "入驻", "开铺", "对接码", "分销码", "货源", "收录", "提交店铺", "添加店铺",
  "赞助", "推广", "授权码", "投放", "怎么用", "如何", "教程", "规则", "安全吗", "靠谱吗",
] as const;

/** 比价类意图的触发词（品牌与套餐会单独识别） */
const COMPARE_KEYWORDS = [
  "比价", "报价", "价格", "多少钱", "哪家", "哪个店", "最便宜", "便宜", "低价", "性价比",
  "优惠", "库存", "有货", "缺货", "对比", "买", "月付", "年付", "套餐",
] as const;

const PRICE_LOW_PATTERN = /便宜|最低价|最便宜|低价|性价比|省钱/;
const PRICE_BAND_UNDER = /(\d+|十)\s*(?:元|块)?\s*(?:以内|以下|内)/;
const PRICE_BAND_ABOVE = /(\d+|五百)\s*(?:元|块)?\s*(?:以上|起)/;
const PRICE_RANGE_PATTERN = /(\d+)\s*(?:-|~|到|至)\s*(\d+)\s*(?:元|块)?/;

function normalizeText(raw: string): string {
  return raw.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasEnglishWord(text: string, word: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(word)}([^a-z0-9]|$)`).test(text);
}

function matchAlias<T>(text: string, aliases: ReadonlyArray<readonly [string, T]>): T | null {
  for (const [alias, value] of aliases) {
    if (/^[a-z0-9-]+$/.test(alias) ? hasEnglishWord(text, alias) : text.includes(alias)) {
      return value;
    }
  }
  return null;
}

function bandByValue(amount: number): string {
  if (amount < 10) return "under-10";
  if (amount < 50) return "10-50";
  if (amount < 150) return "50-150";
  if (amount < 500) return "150-500";
  return "500-plus";
}

function detectPriceBand(text: string): string {
  const under = PRICE_BAND_UNDER.exec(text);
  if (under) {
    const cap = under[1] === "十" ? 10 : Number(under[1]);
    if (Number.isFinite(cap) && cap <= 10) return "under-10";
  }
  const above = PRICE_BAND_ABOVE.exec(text);
  if (above) {
    const floor = above[1] === "五百" ? 500 : Number(above[1]);
    if (Number.isFinite(floor) && floor >= 500) return "500-plus";
  }
  const range = PRICE_RANGE_PATTERN.exec(text);
  if (!range) return "all";
  const low = Number(range[1]);
  const high = Number(range[2]);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return "all";
  if (high <= 10) return "under-10";
  return bandByValue((low + high) / 2);
}

/** 规则模式保留明确的元价边界，避免把 18.5 元以内扩大为整档价格。 */
export function exactBudget(question: string): { min_price?: number; max_price?: number } {
  const text = normalizeText(question);
  const range = /(\d+(?:\.\d+)?)\s*(?:元|块)?\s*[-~至到]\s*(\d+(?:\.\d+)?)\s*(?:元|块)/.exec(text);
  if (range) return { min_price: Number(range[1]), max_price: Number(range[2]) };
  const upper = /(\d+(?:\.\d+)?)\s*(?:元|块)\s*(?:以内|以下|内)/.exec(text)
    ?? /(?:不超过|最多|预算|上限)\s*[¥￥]?\s*(\d+(?:\.\d+)?)/.exec(text);
  const lower = /(\d+(?:\.\d+)?)\s*(?:元|块)\s*(?:以上|起)/.exec(text);
  return { ...(upper && { max_price: Number(upper[1]) }), ...(lower && { min_price: Number(lower[1]) }) };
}

function extractFallbackQuery(text: string): string {
  let cleaned = text;
  for (const keyword of [...COMPARE_KEYWORDS, "请问", "帮我", "推荐", "一下", "哪个", "哪里", "哪里买", "有卖", "的", "吗"]) {
    cleaned = cleaned.split(keyword).join(" ");
  }
  cleaned = cleaned.replace(/[？?！!。，,、]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length >= 2 && cleaned.length <= 40 ? cleaned : "";
}

/**
 * 规则前置的意图分类：在未配置模型或降级时识别结构化筛选与指南意图。
 */
export function classifyIntent(question: string): IntentClassification {
  const text = normalizeText(question);
  const signals: string[] = [];

  const group = matchAlias(text, BRAND_ALIASES);
  const type = matchAlias(text, TYPE_ALIASES);
  const plan = matchAlias(text, PLAN_ALIASES);
  const duration = matchAlias(text, DURATION_ALIASES);
  const price = detectPriceBand(text);

  if (group) signals.push(`brand:${group}`);
  if (type) signals.push(`type:${type}`);
  if (plan) signals.push(`plan:${plan}`);
  if (duration) signals.push(`duration:${duration}`);
  if (price !== "all") signals.push(`price:${price}`);

  const guideHits = GUIDE_KEYWORDS.filter((keyword) => text.includes(keyword));
  const compareHits = COMPARE_KEYWORDS.filter((keyword) => text.includes(keyword));
  const hasBudget = Object.keys(exactBudget(text)).length > 0;
  const hasPriceWord = PRICE_LOW_PATTERN.test(text) || compareHits.length > 0 || hasBudget;
  const hasCompareSignal = Boolean(group) || Boolean(type) || Boolean(plan) || Boolean(duration) || price !== "all" || hasPriceWord;

  signals.push(...guideHits.map((keyword) => `guide:${keyword}`));

  let intent: AiIntent;
  if (guideHits.length > 0 && hasCompareSignal) {
    // 有明确品牌/价格条件时按混合处理，否则「开店要多少钱」这类仍归为指南。
    intent = group || price !== "all" ? "mixed" : "guide";
  } else if (guideHits.length > 0) {
    intent = "guide";
  } else if (hasCompareSignal) {
    intent = "compare";
  } else {
    intent = "chat";
  }

  const shouldExtractQ = !hasBudget && !group && !type && !plan && !duration && price === "all" && intent === "compare";
  const filters: IntentFilters = {
    ...EMPTY_FILTERS,
    group: group ?? "all",
    type: type ?? "all",
    plan: plan ?? "all",
    duration: duration ?? "all",
    price,
    sort: PRICE_LOW_PATTERN.test(text) ? "price-asc" : "",
    q: shouldExtractQ ? extractFallbackQuery(text) : "",
  };

  return { intent, filters, signals };
}

/**
 * 把已校验的筛选参数翻译成一句中文说明，供前端气泡展示。
 */
export function describeFilters(filters: IntentFilters): string {
  const parts: string[] = [];
  if (filters.group !== "all") parts.push(filters.group);
  if (filters.type !== "all") parts.push(filters.type === "recharge" ? "充值/卡密" : filters.type);
  if (filters.plan !== "all") parts.push(filters.plan.toUpperCase());
  const durationLabels: Record<string, string> = {
    day: "按天", week: "按周", month: "按月", quarter: "按季度", "half-year": "半年", year: "按年",
  };
  if (filters.duration !== "all") parts.push(durationLabels[filters.duration] ?? filters.duration);
  const priceLabels: Record<string, string> = {
    "under-10": "10 元以内", "10-50": "10–50 元", "50-150": "50–150 元", "150-500": "150–500 元", "500-plus": "500 元以上",
  };
  if (filters.price !== "all") parts.push(priceLabels[filters.price] ?? filters.price);
  if (filters.sort === "price-asc") parts.push("价格从低到高");
  if (filters.q) parts.push(`关键词「${filters.q}」`);
  return parts.length > 0 ? parts.join(" · ") : "全部商品";
}

/** 供测试与复用：判断文本是否只包含指南意图 */
export function isGuideQuestion(question: string): boolean {
  const text = normalizeText(question);
  return GUIDE_KEYWORDS.some((keyword) => text.includes(keyword));
}

export const AI_KNOWN_GROUPS: readonly string[] = PRODUCT_GROUPS;
