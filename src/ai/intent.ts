import { NON_PLAN_GROUPS } from "../routes/search";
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
  stock: "recent" | "available" | "out" | "unknown" | "any";
  region?: string;
  ambiguousRegion?: boolean;
  readyAccountOnly?: boolean;
  /** Deterministic lookup can enforce clear specifications before a model can drop them. */
  strict: boolean;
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
  ["chatgpt", "ChatGPT"], ["chat gpt", "ChatGPT"], ["gpt-4", "ChatGPT"], ["gpt4", "ChatGPT"], ["gpt-4o", "ChatGPT"], ["gpt4o", "ChatGPT"], ["gpt-5", "ChatGPT"], ["gpt5", "ChatGPT"],
  ["gpt", "ChatGPT"], ["openai", "ChatGPT"], ["奥特曼", "ChatGPT"], ["恰特gpt", "ChatGPT"], ["chatgtp", "ChatGPT"], ["chatgptt", "ChatGPT"],
  ["codex", "Codex"],
  ["claude", "Claude"], ["calude", "Claude"], ["cluade", "Claude"], ["克劳德", "Claude"], ["克洛德", "Claude"], ["anthropic", "Claude"], ["sonnet", "Claude"], ["opus", "Claude"], ["haiku", "Claude"],
  ["gemini", "Gemini"], ["gemnii", "Gemini"], ["双子星", "Gemini"], ["谷歌ai", "Gemini"], ["google ai", "Gemini"], ["bard", "Gemini"],
  ["grok", "Grok"], ["supergrok", "Grok"],
  ["cursor", "Cursor"], ["cusror", "Cursor"],
  ["kiro", "Kiro"],
  ["antigravity", "Antigravity"], ["anti gravity", "Antigravity"], ["反重力", "Antigravity"],
  ["deepseek", "DeepSeek"], ["deep seek", "DeepSeek"], ["深度求索", "DeepSeek"],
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
  ["短信接码", "接码服务"], ["接马", "接码服务"], ["接码平台", "接码服务"], ["接码服务", "接码服务"],
  ["云手机", "云手机"],
  ["软件工具", "软件工具"],
  ["数字素材", "数字素材"],
  ["工具教程", "工具教程"],
  ["手机卡", "手机卡"], ["流量卡", "手机卡"],
  ["游戏商品", "游戏商品"], ["点卡", "游戏商品"],
  ["netflix", "影音会员"], ["奈飞", "影音会员"], ["网飞", "影音会员"], ["spotify", "影音会员"], ["影音", "影音会员"],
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
  ["pro20", "pro20"], ["pro 20", "pro20"], ["pro5", "pro5"], ["pro 5", "pro5"],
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
  ["half-year", "half-year"], ["半年", "half-year"], ["6个月", "half-year"], ["六个月", "half-year"], ["180天", "half-year"],
  ["quarter", "quarter"], ["季度", "quarter"], ["季卡", "quarter"], ["3个月", "quarter"], ["三个月", "quarter"], ["90天", "quarter"],
  ["month", "month"], ["monthly", "month"], ["月付", "month"], ["包月", "month"], ["月卡", "month"], ["30天", "month"], ["1个月", "month"], ["一个月", "month"], ["月度", "month"],
  ["week", "week"], ["weekly", "week"], ["周付", "week"], ["周卡", "week"], ["7天", "week"],
  ["day", "day"], ["daily", "day"], ["日付", "day"], ["日卡", "day"], ["日抛", "day"], ["包天", "day"],
  ["year", "year"], ["yearly", "year"], ["annual", "year"], ["年付", "year"], ["包年", "year"], ["年卡", "year"], ["12个月", "year"], ["年度", "year"],
];
const DURATION_ALIASES: ReadonlyArray<readonly [string, string]> = [...DURATION_ALIAS_LIST]
  .sort((a, b) => b[0].length - a[0].length);

/** 站点指南类意图的触发词 */
const GUIDE_KEYWORDS = [
  "开店", "入驻", "开铺", "对接码", "分销码", "货源", "收录", "提交店铺", "添加店铺",
  "赞助", "推广", "授权码", "投放", "怎么用", "规则", "安全吗", "靠谱吗",
] as const;

/** 比价类意图的触发词（品牌与套餐会单独识别） */
const COMPARE_KEYWORDS = [
  "比价", "报价", "价格", "多少钱", "哪家", "哪个店", "最便宜", "便宜", "低价", "性价比",
  "优惠", "库存", "有货", "缺货", "对比", "买", "月付", "年付", "套餐",
] as const;

const PRICE_LOW_PATTERN = /便宜|最低价|低价|性价比|省钱|\b(?:cheapest|lowest price)\b/;
const PRICE_BAND_UNDER = /(\d+|十)\s*(?:元|块)?\s*(?:以内|以下|内)/;
const PRICE_BAND_ABOVE = /(\d+|五百)\s*(?:元|块)?\s*(?:以上|起)/;
const PRICE_RANGE_PATTERN = /(\d+)\s*(?:-|~|到|至)\s*(\d+)\s*(?:元|块)?/;

function normalizeText(raw: string): string {
  return raw.normalize("NFKC").toLowerCase()
    .replace(/[‐‑–—]/g, "-")
    .replace(/\b(chatgpt|chatgtp|claude|calude|gemini|cursor)(?=(?:plus|pro|code|max|ultra)\b)/g, "$1 ")
    .replace(/\s+/g, " ").trim();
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

const DIGIT = "零一二三四五六七八九";
const AMOUNT = "(\\d+(?:\\.\\d+)?|[零一二两三四五六七八九十百千]{1,7})";
const CNY = "(?:元|块(?:钱)?|人民币|cny|rmb)";
const RANGE = new RegExp(`[¥]?\\s*${AMOUNT}\\s*(?:${CNY})?\\s*[-~至到]\\s*[¥]?\\s*${AMOUNT}\\s*${CNY}`, "i");
const UPPER = new RegExp(`(?:[¥]\\s*)?${AMOUNT}\\s*(?:${CNY})?\\s*(?:以内|以下|内)|(?:不超过|最多|预算|上限|under\\b|at most\\b|budget\\b)\\s*[¥]?\\s*${AMOUNT}\\s*(?:${CNY})?`, "i");
const LOWER = new RegExp(`${AMOUNT}\\s*${CNY}\\s*(?:以上|起)|(?:至少|at least\\b)\\s*[¥]?\\s*${AMOUNT}\\s*(?:${CNY})?`, "i");

function amount(value?: string): number | undefined {
  if (!value) return undefined;
  if (/^\d/.test(value)) return Number(value);
  if (!/[十百千]/.test(value)) {
    return value.length === 1 ? DIGIT.indexOf(value === "两" ? "二" : value) : undefined;
  }
  let total = 0, current = 0, previous = Infinity;
  for (const ch of value) {
    const multiplier = ({ 十: 10, 百: 100, 千: 1000 } as Record<string, number>)[ch];
    if (!multiplier) current = DIGIT.indexOf(ch === "两" ? "二" : ch);
    else {
      if (multiplier >= previous) return undefined;
      total += (current || 1) * multiplier;
      previous = multiplier;
      current = 0;
    }
  }
  return total + current;
}

/** 价格未标币种时按站内 CNY，不把明确的外币预算误作人民币。 */
export const hasForeignBudget = (text: string) => /(?:[$€£]\s*\d|\d(?:[\d.]*)(?:\s*)(?:美元|刀|港币|日元|欧元|英镑|usd\b|hkd\b|jpy\b|eur\b|gbp\b))/.test(normalizeText(text));

export function exactBudget(question: string): { min_price?: number; max_price?: number } {
  if (hasForeignBudget(question)) return {};
  const text = normalizeText(question);
  const range = RANGE.exec(text);
  if (range) return { min_price: amount(range[1]), max_price: amount(range[2]) };
  const upper = UPPER.exec(text), lower = LOWER.exec(text);
  const max = amount(upper?.[1] || upper?.[2]);
  const min = amount(lower?.[1] || lower?.[2]);
  return { ...(max !== undefined && { max_price: max }), ...(min !== undefined && { min_price: min }) };
}

const STOCK_ANY = /包含缺货|含缺货|全部报价|缺货也(?:看|行)|不筛库存|include out.of.stock/i;
const STOCK_ONLY_OUT = /(?:只看|只查|仅看|筛选)缺货|哪些缺货|only out.of.stock/i;
const STOCK_UNKNOWN = /(?:只看|仅看)?库存(?:未知|不明)|unknown stock/i;
const STOCK_AVAILABLE = /有货|现货|库存充足|不(?:要|看|含|包括)缺货|排除缺货|in.stock|available now/i;

function detectStock(text: string): IntentClassification["stock"] {
  if (STOCK_ONLY_OUT.test(text)) return "out";
  if (STOCK_UNKNOWN.test(text)) return "unknown";
  if (STOCK_AVAILABLE.test(text) && /不(?:要|看|含|包括)缺货|排除缺货/.test(text)) return "available";
  if (STOCK_ANY.test(text)) return "any";
  return STOCK_AVAILABLE.test(text) ? "available" : "recent";
}

const DELIVERED_REGION: ReadonlyArray<readonly [RegExp, string]> = [
  [/美区|美国区|美国版|\bus region\b/, "us"], [/日区|日本区|日本版|\bjp region\b/, "jp"],
  [/港区|香港区|港版|\bhk region\b/, "hk"], [/台区|台湾区|台版/, "tw"],
  [/英区|英国区|英版/, "uk"], [/土区|土耳其区/, "tr"], [/菲区|菲律宾区/, "ph"],
];
const SPEC_TERMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:claude\s+)?code\b|克劳德代码/, "code"],
  [/\bsonnet\b/, "sonnet"], [/\bopus\b/, "opus"], [/\bhaiku\b/, "haiku"],
  [/\bmax\b/, "max"], [/\bsuper\s*grok\b/, "supergrok"],
  [/\bgpt[ -]?4o\b/, "gpt-4o"], [/\bgpt[ -]?4\b/, "gpt-4"],
  [/\bgpt[ -]?5\b/, "gpt-5"], [/\bplus\s*\+/, "plus+"],
  [/独享|独立帐号|独立账号|\bdedicated account\b/, "独享"],
  [/拼车|车位|合租|共享账号|共享帐号/, "拼车"], [/学生认证|学生验证|\bstudent verification\b/, "学生认证"],
  [/\bnetflix\b|奈飞|网飞/, "netflix"], [/\bspotify\b/, "spotify"],
  [/\bgmail\b|谷歌邮箱/, "gmail"], [/\boutlook\b/, "outlook"],
  [/\bmidjourney\b/, "midjourney"], [/\bsuno\b/, "suno"], [/\bsora\b/, "sora"],
  [/\bnotion\b/, "notion"], [/\bcanva\b/, "canva"], [/\boffice\s*365\b/, "office365"],
];

function extractFallbackQuery(text: string): string {
  let cleaned = text.replace(RANGE, " ").replace(UPPER, " ").replace(LOWER, " ");
  for (const re of [STOCK_ANY, STOCK_ONLY_OUT, STOCK_UNKNOWN, STOCK_AVAILABLE]) cleaned = cleaned.replace(re, " ");
  for (const [alias] of [...TYPE_ALIASES, ...PLAN_ALIASES, ...DURATION_ALIASES]) {
    const pattern = /^[a-z0-9 -]+$/.test(alias) ? `\\b${escapeRegExp(alias)}\\b` : escapeRegExp(alias);
    cleaned = cleaned.replace(new RegExp(pattern, "g"), " ");
  }
  cleaned = cleaned
    .replace(/哪家(?:店)?|有哪些有卖|哪里买|有卖|有没有|帮我(?:找找|查查)?|请问|推荐|一下|多少钱|找一下|查一下|给我|看看|最便宜|什么价格|(?<![a-z])最低价/g, " ")
    .replace(/\b(?:show me|find|price|cheapest|lowest|for|with|some|how much|please|where to buy)\b/g, " ");
  for (const keyword of COMPARE_KEYWORDS) cleaned = cleaned.split(keyword).join(" ");
  return cleaned.replace(/[？?!！。，,、：:；;]+/g, " ").replace(/(?:^|\s)[的了么吗呢](?=\s|$)|[吗呢]$/g, "")
    .replace(/\s+/g, " ").trim().split(" ").slice(0, 6).join(" ").slice(0, 100);
}
/**
 * 规则前置的意图分类：在未配置模型或降级时识别结构化筛选与指南意图。
 */
export function classifyIntent(question: string): IntentClassification {
  const text = normalizeText(question);
  const signals: string[] = [];

  const crossBrand = matchAlias(text, BRAND_ALIASES.filter(([, g]) => g !== "中转"));
  const group = /中转/.test(text) ? "中转" : crossBrand || matchAlias(text, BRAND_ALIASES);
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
  const regionMatches = DELIVERED_REGION.filter(([pattern]) => pattern.test(text)).map(([, code]) => code);
  const region = regionMatches.length === 1 ? regionMatches[0] : undefined;
  const stock = detectStock(text);
  const compareHits = COMPARE_KEYWORDS.filter((keyword) => text.includes(keyword));
  const hasBudget = Object.keys(exactBudget(text)).length > 0;
  const hasPriceWord = PRICE_LOW_PATTERN.test(text) || compareHits.length > 0 || hasBudget;
  const spec = new Set(SPEC_TERMS.filter(([pattern, term]) => pattern.test(text) &&
    (!["code", "max"].includes(term) || group === "Claude")).map(([, term]) => term));
  if (group === "中转" && crossBrand) spec.add(crossBrand.toLowerCase());
  const hasCompareSignal = Boolean(group) || Boolean(type) || Boolean(plan) || Boolean(duration) ||
    price !== "all" || hasPriceWord || spec.size > 0 || stock !== "recent";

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

  if (group && (NON_PLAN_GROUPS.has(group) || type === "api") && plan && plan !== "free") spec.add(plan);
  // Keep a literal subject even when a budget or delivery filter was recognized.
  const fallback = !group && intent === "compare" ? extractFallbackQuery(text) : "";
  const q = spec.size ? [...spec].slice(0, 6).join(" ") : fallback;
  const filters: IntentFilters = {
    ...EMPTY_FILTERS,
    group: group ?? "all",
    type: type ?? "all",
    plan: plan ?? "all",
    duration: duration ?? "all",
    price,
    sort: PRICE_LOW_PATTERN.test(text) ? "price-asc" : "",
    q,
  };

  const aliasCorrection = /\b(?:chatgtp|chatgptt|cluade|calude|gemnii|cusror)\b|反重力|谷歌ai/.test(text);
  const readyAccountOnly = type === "ready" &&
    /成品(?:号|账号|帐号)|独享(?:号|账号)|现号/.test(text) && !spec.has("拼车");
  return { intent, filters, signals, region, stock, readyAccountOnly, ambiguousRegion: regionMatches.length > 1,
    strict: Boolean(q || region || hasBudget || aliasCorrection || regionMatches.length > 1 ||
      stock !== "recent" || group && (plan || duration || type) || hasForeignBudget(text)),
  };
}

/**
 * 把已校验的筛选参数翻译成一句中文说明，供前端气泡展示。
 */
export function describeFilters(filters: IntentFilters): string {
  const parts: string[] = [];
  if (filters.group !== "all") parts.push(filters.group);
  if (filters.type !== "all") parts.push(
    ({ ready: "成品账号", recharge: "充值/卡密", api: "API 中转", "sms-service": "接码服务", tutorial: "教程" } as Record<string, string>)[filters.type] ?? filters.type,
  );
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
