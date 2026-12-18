const phoneLayout = matchMedia("(max-width: 760px), (pointer: coarse) and (max-width: 1024px) and (max-height: 540px)");

/**
 * 主分类顺序（与服务端 PRODUCT_GROUPS 对齐）
 */
const BRAND_GROUP_ORDER = [
  "ChatGPT",
  "Codex",
  "Claude",
  "Gemini",
  "Grok",
  "Cursor",
  "Kiro",
  "Antigravity",
  "DeepSeek",
  "Kimi",
  "Muse",
  "智谱",
  "Augment",
  "Perplexity",
  "千问",
  "MiniMax",
  "AI视频",
  "AI绘图",
  "AI音乐",
  "AI创作",
  "中转",
  "虚拟卡",
  "代理IP",
  "邮箱账号",
  "平台账号",
  "接码服务",
  "云手机",
  "软件工具",
  "数字素材",
  "工具教程",
  "手机卡",
  "游戏商品",
  "影音会员",
  "社交会员",
  "网盘服务",
  "生活优惠",
  "组合会员",
  "其它",
];

const GROUP_DISPLAY_NAMES = {
  AI创作: "AI 视频 / 创作",
  中转: "中转额度",
  代理IP: "代理 / IP",
  工具教程: "工具与教程",
  组合会员: "xAI组合会员",
};

function isEn() {
  return window.PrismI18n ? window.PrismI18n.isEn() : document.documentElement.lang === "en";
}

function L(zh, en) {
  return isEn() ? en : zh;
}

const GROUP_DISPLAY_NAMES_EN = {
  智谱: "Zhipu AI",
  千问: "Qwen",
  AI视频: "AI Video",
  AI绘图: "AI Image",
  AI音乐: "AI Music",
  AI创作: "AI Video / Creative",
  中转: "API Relay",
  虚拟卡: "Virtual Cards",
  代理IP: "Proxy / IP",
  邮箱账号: "Email Accounts",
  平台账号: "Platform Accounts",
  影音会员: "Streaming",
  社交会员: "Social Media",
  网盘服务: "Cloud Drive",
  手机卡: "SIM Cards",
  接码服务: "SMS Verification",
  云手机: "Cloud Phones",
  游戏商品: "Gaming",
  生活优惠: "Lifestyle Deals",
  软件工具: "Software & Tools",
  数字素材: "Digital Assets",
  工具教程: "Tools & Guides",
  组合会员: "xAI Membership Bundles",
  其它: "Others",
};

const GROUP_CANONICAL_MAP = new Map([
  ...BRAND_GROUP_ORDER.map((group) => [group.toLowerCase(), group]),
  ...Object.entries(GROUP_DISPLAY_NAMES_EN).map(([group, enLabel]) => [enLabel.toLowerCase(), group]),
  ["ai 视频 / 创作", "AI创作"],
  ["ai视频/创作", "AI创作"],
  ["中转额度", "中转"],
  ["代理 / ip", "代理IP"],
  ["代理/ip", "代理IP"],
  ["工具与教程", "工具教程"],
  ["xai组合会员", "组合会员"],
  ["membership bundles", "组合会员"],
]);

/** 不存在订阅套餐概念的品牌分组 */
const NON_PLAN_GROUPS = new Set(["Muse", "AI视频", "AI绘图", "AI音乐", "手机卡", "游戏商品", "影音会员", "社交会员", "网盘服务", "生活优惠", "AI创作", "DeepSeek", "中转", "虚拟卡", "代理IP", "邮箱账号", "平台账号", "接码服务", "云手机", "软件工具", "数字素材", "工具教程", "组合会员"]);

/** 不存在套餐周期概念的品牌分组 */
const NON_DURATION_GROUPS = new Set(["手机卡", "游戏商品", "生活优惠", "虚拟卡", "邮箱账号", "平台账号", "中转", "数字素材", "工具教程"]);

/**
 * 规范化店铺品牌多选值：兼容逗号分隔与数组，非法值丢弃，按目录顺序去重。
 */
function normalizeShopBrandList(values) {
  const picked = new Set();
  for (const raw of Array.isArray(values) ? values : [values]) {
    for (const part of String(raw ?? "").split(",")) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.toLowerCase() === "all") continue;
      const canonical = GROUP_CANONICAL_MAP.get(trimmed.toLowerCase());
      if (canonical) picked.add(canonical);
    }
  }
  return BRAND_GROUP_ORDER.filter((group) => picked.has(group));
}

/** 保留的商品筛选维度（已移除低覆盖/失真维度及“未标注”选项） */
const FILTER_DIMENSIONS = [
  {
    key: "type",
    shortLabel: "商品类型",
    options: [
      { value: "ready", label: "成品账号" },
      { value: "recharge", label: "代充 / 兑换码" },
      { value: "api", label: "API / 中转" },
      { value: "sms-service", label: "接码服务" },
      { value: "tutorial", label: "教程" },
    ],
  },
  {
    key: "plan",
    shortLabel: "套餐",
    options: [
      { value: "free", label: "Free 普号" },
      { value: "plus", label: "Plus" },
      { value: "pro", label: "Pro" },
      { value: "ultra", label: "Ultra" },
      { value: "team", label: "Team / Business" },
      { value: "pro5", label: "Pro / Max 5x" },
      { value: "pro20", label: "Pro / Max 20x" },
    ],
  },
  {
    key: "duration",
    shortLabel: "时长",
    options: [
      { value: "day", label: "日卡" },
      { value: "week", label: "周卡" },
      { value: "month", label: "月卡" },
      { value: "quarter", label: "季卡" },
      { value: "half-year", label: "半年" },
      { value: "year", label: "年卡" },
    ],
  },
];

const FILTER_SHORT_LABELS_EN = {
  type: "Type",
  plan: "Plan",
  duration: "Duration",
};

function formatFilterShortLabel(key, fallback = "") {
  if (isEn() && FILTER_SHORT_LABELS_EN[key]) return FILTER_SHORT_LABELS_EN[key];
  return fallback || FILTER_DIMENSIONS.find((d) => d.key === key)?.shortLabel || key;
}

const PRICE_OPTIONS = [
  { value: "under-10", label: "10 元以下" },
  { value: "10-50", label: "10 - 50 元" },
  { value: "50-150", label: "50 - 150 元" },
  { value: "150-500", label: "150 - 500 元" },
  { value: "500-plus", label: "500 元及以上" },
];

const PRICE_LABELS_EN = {
  "under-10": "Under ¥10",
  "10-50": "¥10 – ¥50",
  "50-150": "¥50 – ¥150",
  "150-500": "¥150 – ¥500",
  "500-plus": "¥500+",
};

const SORT_OPTIONS = new Set(["relevance", "price-asc", "updated-desc"]);
const SHOP_SORT_OPTIONS = new Set(["default", "products-desc", "sales-desc", "updated-desc"]);
const TYPE_OPTION_SET = new Set(FILTER_DIMENSIONS[0].options.map((opt) => opt.value));
const PLAN_OPTION_SET = new Set(FILTER_DIMENSIONS[1].options.map((opt) => opt.value));
const DURATION_OPTION_SET = new Set(FILTER_DIMENSIONS[2].options.map((opt) => opt.value));
const PRICE_OPTION_SET = new Set(PRICE_OPTIONS.map((opt) => opt.value));

/** 首屏与后续加载使用相同的小批量，避免长列表集中渲染。 */
const LIST_PAGE_SIZE = 6;

const HOT_PRODUCT_QUERIES = ["ChatGPT", "Plus", "Pro", "Claude", "Codex", "Gemini", "API", "接码"];
const HOT_SHOP_QUERIES = ["联动小铺", "源头", "对接码", "独角", "API"];

const HOT_QUERY_LABELS_EN = {
  接码: "SMS",
  联动小铺: "LDXP",
  源头: "Direct",
  对接码: "Sync Code",
  独角: "Dujiao",
};

const SHOP_SYSTEM_EN = {
  ldxp: "LDXP",
  catfk: "CatFK",
  16688: "16688 Platform",
  "acg-faka": "ACG Faka",
  dujiaoka: "Dujiaoka",
  other: "Other",
  unknown: "Third-party (Unknown)",
};

const SHOP_SYSTEM_LABEL_EN = {
  联动小铺: "LDXP",
  "联动小铺 店铺": "LDXP Store",
  云猫寄售: "CatFK",
  "16688交易平台": "16688 Platform",
  二次元发卡: "ACG Faka",
  独角数卡: "Dujiaoka",
  其它: "Other",
  待识别: "Unknown",
  "第三方自建站（待确认）": "Third-party (Unknown)",
};

const AVATAR_GRADIENTS = [
  "linear-gradient(135deg, #4f46e5, #7c3aed)",
  "linear-gradient(135deg, #0284c7, #06b6d4)",
  "linear-gradient(135deg, #7c3aed, #db2777)",
  "linear-gradient(135deg, #d97706, #f59e0b)",
  "linear-gradient(135deg, #2563eb, #4f46e5)",
  "linear-gradient(135deg, #0d9488, #06b6d4)",
];

const STORAGE_KEYS = {
  theme: "ldxp_theme",
  favorites: "ldxp_favorites_v1",
  compare: "ldxp_compare_v1",
  viewMode: "ldxp_view_mode_v1",
};

/** 分类和品牌的主题色，同时用于商品卡与筛选标签。 */
const GROUP_VISUAL_META = {
  all: { color: "#4f46e5", bg: "rgba(79, 70, 229, 0.12)" },
  ChatGPT: { color: "#0d9488", bg: "rgba(13, 148, 136, 0.13)" },
  Codex: { color: "#6366f1", bg: "rgba(99, 102, 241, 0.13)" },
  Claude: { color: "#d97706", bg: "rgba(217, 119, 6, 0.13)" },
  Gemini: { color: "#2563eb", bg: "rgba(37, 99, 235, 0.13)" },
  Grok: { color: "#475569", bg: "rgba(71, 85, 105, 0.14)" },
  Cursor: { color: "#7c3aed", bg: "rgba(124, 58, 237, 0.13)" },
  Kiro: { color: "#9333ea", bg: "rgba(147, 51, 234, 0.13)" },
  Antigravity: { color: "#0891b2", bg: "rgba(8, 145, 178, 0.13)" },
  DeepSeek: { color: "#0284c7", bg: "rgba(2, 132, 199, 0.13)" },
  Augment: { color: "#4f46e5", bg: "rgba(79, 70, 229, 0.13)" },
  Perplexity: { color: "#0d9488", bg: "rgba(13, 148, 136, 0.13)" },
  智谱: { color: "#0f766e", bg: "rgba(15, 118, 110, 0.13)" },
  影音会员: { color: "#c026d3", bg: "rgba(192, 38, 211, 0.13)" },
  社交会员: { color: "#c026d3", bg: "rgba(192, 38, 211, 0.13)" },
  网盘服务: { color: "#0284c7", bg: "rgba(2, 132, 199, 0.13)" },
  生活优惠: { color: "#ea580c", bg: "rgba(234, 88, 12, 0.13)" },
  Kimi: { color: "#2563eb", bg: "rgba(37, 99, 235, 0.13)" },
  组合会员: { color: "#475569", bg: "rgba(71, 85, 105, 0.14)" },
  Muse: { color: "#7c3aed", bg: "rgba(124, 58, 237, 0.13)" },
  千问: { color: "#2563eb", bg: "rgba(37, 99, 235, 0.13)" },
  MiniMax: { color: "#ea580c", bg: "rgba(234, 88, 12, 0.13)" },
  AI视频: { color: "#db2777", bg: "rgba(219, 39, 119, 0.13)" },
  AI绘图: { color: "#9333ea", bg: "rgba(147, 51, 234, 0.13)" },
  AI音乐: { color: "#e11d48", bg: "rgba(225, 29, 72, 0.13)" },
  手机卡: { color: "#0369a1", bg: "rgba(3, 105, 161, 0.13)" },
  游戏商品: { color: "#b45309", bg: "rgba(180, 83, 9, 0.13)" },
  AI创作: { color: "#db2777", bg: "rgba(219, 39, 119, 0.13)" },
  中转: { color: "#0369a1", bg: "rgba(3, 105, 161, 0.13)" },
  虚拟卡: { color: "#b45309", bg: "rgba(180, 83, 9, 0.13)" },
  代理IP: { color: "#059669", bg: "rgba(5, 150, 105, 0.13)" },
  邮箱账号: { color: "#ea580c", bg: "rgba(234, 88, 12, 0.13)" },
  平台账号: { color: "#4f46e5", bg: "rgba(79, 70, 229, 0.13)" },
  接码服务: { color: "#0f766e", bg: "rgba(15, 118, 110, 0.13)" },
  云手机: { color: "#0369a1", bg: "rgba(3, 105, 161, 0.13)" },
  软件工具: { color: "#0f766e", bg: "rgba(15, 118, 110, 0.13)" },
  数字素材: { color: "#9333ea", bg: "rgba(147, 51, 234, 0.13)" },
  工具教程: { color: "#0f766e", bg: "rgba(15, 118, 110, 0.13)" },
  其它: { color: "#64748b", bg: "rgba(100, 116, 139, 0.13)" },
};

// 文件名只从本地白名单选取。图标来源和许可见 public/brands/NOTICE.txt。
const BRAND_LOGOS = new Map([
  ["ChatGPT", "openai"],
  ["Codex", "codex"],
  ["Claude", "claude"],
  ["Gemini", "gemini"],
  ["Grok", "grok"],
  ["Cursor", "cursor"],
  ["Kiro", "kiro"],
  ["Antigravity", "antigravity"],
  ["DeepSeek", "deepseek"],
  ["Kimi", "kimi"],
  ["Muse", "muse"],
  ["智谱", "zhipu"],
  ["Augment", "augment"],
  ["Perplexity", "perplexity"],
  ["千问", "qwen"],
  ["MiniMax", "minimax"],
  ["组合会员", "xai"],
]);

/** 品牌图标旁始终有可读名称，避免读屏重复朗读。 */
function brandLogoHtml(groupKey) {
  const file = BRAND_LOGOS.get(groupKey);
  return file ? `<img class="brand-logo" src="/brands/${file}.svg" width="16" height="16" alt="" decoding="async">` : "";
}

const GROUP_ICONS = {
  all: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z"/></svg>',
  AI视频: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM16 10l6-4v12l-6-4"/></svg>',
  AI绘图: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 5-6 4 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0"/></svg>',
  AI音乐: '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13M9 9l12-2M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 16a3 3 0 1 1-6 0 3 3 0 1 1 6 0"/></svg>',
  AI创作: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 9l5 3-5 3V9z"/></svg>',
  中转: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="12" cy="18" r="3"/><path d="M8.5 7.5L10.5 15.5M15.5 7.5L13.5 15.5M9 6h6"/></svg>',
  虚拟卡: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>',
  代理IP: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>',
  邮箱账号: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22,6 12,13 2,6"/></svg>',
  平台账号: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  工具教程: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
  其它: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
};

function getGroupIconHtml(groupKey) {
  const aliases = { 社交会员: "影音会员", 接码服务: "手机卡", 云手机: "手机卡", 软件工具: "工具教程", 数字素材: "AI创作", 手机卡: "虚拟卡", 游戏商品: "其它" };
  const key = Object.hasOwn(GROUP_ICONS, groupKey) ? groupKey : aliases[groupKey];
  return brandLogoHtml(groupKey) || GROUP_ICONS[key] || GROUP_ICONS["其它"];
}

function getGroupBrandStyle(groupKey) {
  const meta = Object.hasOwn(GROUP_VISUAL_META, groupKey) ? GROUP_VISUAL_META[groupKey] : GROUP_VISUAL_META["其它"];
  return `--brand-color:${meta.color};--brand-bg:${meta.bg};--card-brand-color:${meta.color};`;
}

/** 主流 AI 服务官网参考订阅定价（按站内统一参考汇率 1 USD ≈ ¥7.15 粗算，仅作成本参考） */
const OFFICIAL_REFERENCE_PRICES = {
  ChatGPT: {
    headline: "ChatGPT 官网参考价",
    plans: {
      free: "Free 可免费注册（有使用限额）",
      plus: "Plus $20/月（折合约 ¥143）",
      pro: "Pro $200/月（折合约 ¥1,430）",
      team: "Team/Business $25–30/座/月",
    },
    defaultSummary: "Plus $20/月（约 ¥143）· Team $25–30/座/月 · Pro $200/月（约 ¥1,430）",
  },
  Codex: {
    headline: "Codex 官网参考价",
    plans: {
      plus: "随 ChatGPT Plus $20/月 附带",
      pro: "随 ChatGPT Pro $200/月 附带高额度",
    },
    defaultSummary: "包含于 ChatGPT Plus ($20/月) / Pro ($200/月) 订阅内",
  },
  Claude: {
    headline: "Claude 官网参考价",
    plans: {
      free: "Free 可免费注册（有额度限制）",
      pro: "Pro $20/月（折合约 ¥143）",
      pro5: "Max 5x $100/月（折合约 ¥715）",
      pro20: "Max 20x $200/月（折合约 ¥1,430）",
      team: "Team $25–30/座/月",
    },
    defaultSummary: "Pro $20/月（约 ¥143）· Max 5x $100/月 · Max 20x $200/月",
  },
  Gemini: {
    headline: "Google AI / Gemini 官网参考价",
    plans: {
      pro: "Google AI Pro $19.99/月（折合约 ¥143）",
      ultra: "Google AI Ultra $249.99/月（折合约 ¥1,787）",
    },
    defaultSummary: "AI Pro $19.99/月（约 ¥143）· AI Ultra $249.99/月（约 ¥1,787）",
  },
  Cursor: {
    headline: "Cursor 官网参考价",
    plans: {
      free: "Hobby 可免费试用（有限额度）",
      pro: "Pro $20/月（折合约 ¥143）",
      ultra: "Ultra $200/月（折合约 ¥1,430）",
      team: "Teams $40/座/月",
    },
    defaultSummary: "Pro $20/月（约 ¥143）· Pro+ $60/月 · Ultra $200/月",
  },
  Grok: {
    headline: "Grok / xAI 官网参考价",
    plans: {},
    defaultSummary: "SuperGrok $30/月（折合约 ¥215）",
  },
};

const OFFICIAL_REFERENCE_PRICES_EN = {
  ChatGPT: {
    headline: "ChatGPT Official Reference",
    plans: {
      free: "Free tier (usage limits apply)",
      plus: "Plus $20/mo (~¥143)",
      pro: "Pro $200/mo (~¥1,430)",
      team: "Team/Business $25–30/seat/mo",
    },
    defaultSummary: "Plus $20/mo (~¥143) · Team $25–30/seat/mo · Pro $200/mo (~¥1,430)",
  },
  Codex: {
    headline: "Codex Official Reference",
    plans: {
      plus: "Included with ChatGPT Plus ($20/mo)",
      pro: "Higher quota with ChatGPT Pro ($200/mo)",
    },
    defaultSummary: "Included in ChatGPT Plus ($20/mo) / Pro ($200/mo)",
  },
  Claude: {
    headline: "Claude Official Reference",
    plans: {
      free: "Free tier (usage limits apply)",
      pro: "Pro $20/mo (~¥143)",
      pro5: "Max 5x $100/mo (~¥715)",
      pro20: "Max 20x $200/mo (~¥1,430)",
      team: "Team $25–30/seat/mo",
    },
    defaultSummary: "Pro $20/mo (~¥143) · Max 5x $100/mo · Max 20x $200/mo",
  },
  Gemini: {
    headline: "Google AI / Gemini Official Reference",
    plans: {
      pro: "Google AI Pro $19.99/mo (~¥143)",
      ultra: "Google AI Ultra $249.99/mo (~¥1,787)",
    },
    defaultSummary: "AI Pro $19.99/mo (~¥143) · AI Ultra $249.99/mo (~¥1,787)",
  },
  Cursor: {
    headline: "Cursor Official Reference",
    plans: {
      free: "Hobby free trial (limited quota)",
      pro: "Pro $20/mo (~¥143)",
      ultra: "Ultra $200/mo (~¥1,430)",
      team: "Teams $40/seat/mo",
    },
    defaultSummary: "Pro $20/mo (~¥143) · Pro+ $60/mo · Ultra $200/mo",
  },
  Grok: {
    headline: "Grok / xAI Official Reference",
    plans: {},
    defaultSummary: "SuperGrok $30/mo (~¥215)",
  },
};

/** 各操作触发零结果自愈时允许清理的下游维度（从最下游排到最上游） */
const DOWNSTREAM_CLEAN_SCOPES = {
  q: ["price", "duration", "plan", "type", "group"],
  group: ["price", "duration", "plan", "type"],
  type: ["price", "duration", "plan"],
  plan: ["price", "duration"],
  duration: ["price"],
};

/** 卡片徽章独立展示字典（与筛选维度配置彻底解耦） */
const CARD_BADGE_LABELS = {
  type: {
    ready: "成品账号",
    recharge: "代充 / 兑换码",
    cdk: "代充 / 兑换码",
    api: "API / 中转",
    "sms-service": "接码服务",
    tutorial: "教程",
  },
  plan: {
    free: "Free 普号",
    plus: "Plus",
    pro: "Pro",
    ultra: "Ultra",
    team: "Team / Business",
    business: "Team / Business",
    pro5: "Pro / Max 5x",
    pro20: "Pro / Max 20x",
  },
  duration: {
    day: "日卡",
    week: "周卡",
    month: "月卡",
    quarter: "季卡",
    "half-year": "半年",
    year: "年卡",
  },
  sms: {
    done: "已接码",
    pending: "未接码",
  },
  region: {
    us: "美区",
    jp: "日区",
    hk: "港区",
    tw: "台区",
    uk: "英区",
    tr: "土区",
    ph: "菲区",
    random: "随机地区",
  },
};

const CARD_BADGE_LABELS_EN = {
  type: {
    ready: "Ready Account",
    recharge: "Top-up / Redeem",
    cdk: "Top-up / Redeem",
    api: "API / Relay",
    "sms-service": "SMS Verification",
    tutorial: "Tutorial",
  },
  plan: {
    free: "Free Tier",
    plus: "Plus",
    pro: "Pro",
    ultra: "Ultra",
    team: "Team / Business",
    business: "Team / Business",
    pro5: "Pro / Max 5x",
    pro20: "Pro / Max 20x",
  },
  duration: {
    day: "1 Day",
    week: "1 Week",
    month: "1 Month",
    quarter: "Quarter",
    "half-year": "6 Months",
    year: "1 Year",
  },
  sms: {
    done: "SMS Verified",
    pending: "No SMS",
  },
  region: {
    us: "US",
    jp: "JP",
    hk: "HK",
    tw: "TW",
    uk: "UK",
    tr: "TR",
    ph: "PH",
    random: "Random Region",
  },
};

function formatBadgeLabel(kind, value) {
  if (!value) return "";
  if (isEn()) return CARD_BADGE_LABELS_EN[kind]?.[value] || CARD_BADGE_LABELS[kind]?.[value] || "";
  return CARD_BADGE_LABELS[kind]?.[value] || "";
}

const DIM_OPTION_LABEL_MAP = buildOptionLabelMap();

const SHOP_RISK_NOTICE_TEXT =
  "本站仅做公开店铺信息收录，不参与交易，也不对店铺商品、售后和风险负责。使用前请自行甄别。";

const SHOP_RISK_NOTICE_TEXT_EN =
  "We only index public store listings. We do not facilitate transactions and assume no liability for products, support, or risks. Please verify carefully before purchasing.";

const SHOP_SORT_LABELS = {
  default: "综合推荐",
  "products-desc": "收录商品最多",
  "sales-desc": "参考销量优先",
  "updated-desc": "最近更新优先",
};

const SHOP_SORT_LABELS_EN = {
  default: "Recommended",
  "products-desc": "Most items",
  "sales-desc": "Top sales",
  "updated-desc": "Recently updated",
};

const state = {
  mode: "product",
  q: "",
  searchDraft: "",
  group: "all",
  type: "all",
  plan: "all",
  duration: "all",
  price: "all",
  minPrice: "",
  maxPrice: "",
  hideRecentOutOfStock: true,
  hideLastSyncOutOfStock: false,
  sort: "relevance",
  page: 1,
  shopPage: 1,
  shopSystemType: "all",
  shopSort: "default",
  shopOnlyInStock: false,
  shopHasIntegrationCode: false,
  shopBrands: [],
  shopBrandFacets: {},
  shopSystemLabels: {},
  shopSystemFacets: {},
  shopTotal: 0,
  shopTotalAll: 0,
  shopTotalPages: 1,
  moreFiltersOpen: false,
  filterNotice: "",
  initialClearedLabels: [],
  catalogGroupCounts: null,
  catalogBaselineDirty: false,
  baselineController: null,
  expandedGroupKeys: new Set(),
  fullOffersCache: new Map(),
  loadingOfferKeys: new Set(),
  productsData: null,
  allItems: [],
  shopsData: [],
  requestSeq: 0,
  shopRequestSeq: 0,
  facetCache: new Map(),
  productController: null,
  shopController: null,
  productLoading: false,
  shopLoading: false,
  profileController: null,
  profileTrigger: null,
  workbenchTrigger: null,
  workbenchTab: "compare",
  favorites: loadFavoritesFromStorage(),
  compareItems: loadCompareFromStorage(),
  viewMode: loadViewModeFromStorage(),
};

const els = {
  workspaceSection: document.querySelector("#workspaceSection"),
  toolsView: document.querySelector("#toolsView"),
  brandRail: document.querySelector("#brandRail"),
  viewLayoutSwitch: document.querySelector("#viewLayoutSwitch"),
  viewListBtn: document.querySelector("#viewListBtn"),
  viewGridBtn: document.querySelector("#viewGridBtn"),
  resultStatus: document.querySelector("#resultStatus"),
  requestMessage: document.querySelector("#requestMessage"),
  activeFilters: document.querySelector("#activeFilters"),
  shopControlsWrap: document.querySelector("#shopControlsWrap"),
  shopSystemSelect: document.querySelector("#shopSystemSelect"),
  shopBrandPicker: document.querySelector("#shopBrandPicker"),
  shopBrandTrigger: document.querySelector("#shopBrandTrigger"),
  shopBrandTriggerText: document.querySelector("#shopBrandTriggerText"),
  shopBrandMenu: document.querySelector("#shopBrandMenu"),
  shopBrandOptions: document.querySelector("#shopBrandOptions"),
  shopBrandClearBtn: document.querySelector("#shopBrandClearBtn"),
  shopSortSelect: document.querySelector("#shopSortSelect"),
  shopOnlyInStockInput: document.querySelector("#shopOnlyInStockInput"),
  shopHasIntegrationCodeInput: document.querySelector("#shopHasIntegrationCodeInput"),
  shopResetFiltersBtn: document.querySelector("#shopResetFiltersBtn"),
  shopCount: document.querySelector("#shopCount"),
  groupCount: document.querySelector("#groupCount"),
  offerCount: document.querySelector("#offerCount"),
  tabProductCount: document.querySelector("#tabProductCount"),
  tabShopCount: document.querySelector("#tabShopCount"),
  searchInput: document.querySelector("#searchInput"),
  clearSearchBtn: document.querySelector("#clearSearchBtn"),
  hotQueries: document.querySelector("#hotQueries"),
  sortSelect: document.querySelector("#sortSelect"),
  productControlsWrap: document.querySelector("#productControlsWrap"),
  customPriceWrap: document.querySelector(".custom-price-range"),
  customMinPrice: document.querySelector("#customMinPrice"),
  customMaxPrice: document.querySelector("#customMaxPrice"),
  applyCustomPriceBtn: document.querySelector("#applyCustomPriceBtn"),
  hideRecentOutOfStockInput: document.querySelector("#hideRecentOutOfStockInput"),
  hideLastSyncOutOfStockInput: document.querySelector("#hideLastSyncOutOfStockInput"),
  resetFiltersBtn: document.querySelector("#resetFiltersBtn"),
  shareFiltersBtn: document.querySelector("#shareFiltersBtn"),
  primaryFilters: document.querySelector("#primaryFilters"),
  moreFiltersPanel: document.querySelector("#moreFiltersPanel"),
  filterNoticeBar: document.querySelector("#filterNoticeBar"),
  brandChips: document.querySelector("#brandChips"),
  brandFoldValue: document.querySelector("#brandFoldValue"),
  filterFoldValue: document.querySelector("#filterFoldValue"),
  productView: document.querySelector("#productView"),
  shopView: document.querySelector("#shopView"),
  productList: document.querySelector("#productList"),
  loadMoreWrap: document.querySelector("#loadMoreWrap"),
  loadMoreBtn: document.querySelector("#loadMoreBtn"),
  productEmpty: document.querySelector("#productEmpty"),
  shopList: document.querySelector("#shopList"),
  shopLoadMoreWrap: document.querySelector("#shopLoadMoreWrap"),
  shopLoadMoreBtn: document.querySelector("#shopLoadMoreBtn"),
  shopEmpty: document.querySelector("#shopEmpty"),
  profileModal: document.querySelector("#profileModal"),
  profileBody: document.querySelector("#profileBody"),
  officialPriceAnchor: document.querySelector("#officialPriceAnchor"),
  themeToggleBtn: document.querySelector("#themeToggleBtn"),
  workbenchBtn: document.querySelector("#workbenchBtn"),
  workbenchBadge: document.querySelector("#workbenchBadge"),
  workbenchModal: document.querySelector("#workbenchModal"),
  workbenchBody: document.querySelector("#workbenchBody"),
  compareBar: document.querySelector("#compareBar"),
  compareDockItems: document.querySelector("#compareDockItems"),
  openCompareModalBtn: document.querySelector("#openCompareModalBtn"),
  clearCompareBtn: document.querySelector("#clearCompareBtn"),
  backToTopBtn: document.querySelector("#backToTopBtn"),
  toastStack: document.querySelector("#toastStack"),
};

function buildOptionLabelMap() {
  const map = {};
  for (const dim of FILTER_DIMENSIONS) {
    map[dim.key] = {};
    for (const opt of dim.options) {
      map[dim.key][opt.value] = opt.label;
    }
  }
  return map;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    // 忽略非法链接
  }
  return "";
}

function formatPrice(val) {
  if (val === null || val === undefined || val === "") return L("未公开报价", "Price not listed");
  const num = Number(val);
  return Number.isFinite(num) ? `¥${num.toFixed(2)}` : L("未公开报价", "Price not listed");
}

/**
 * 将 ISO 时间格式化为含年份的完整时间格式 YYYY-MM-DD HH:mm
 */
function formatFullDateTime(iso, emptyText = L("未记录", "Not recorded")) {
  if (!iso) return emptyText;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatSyncTime(iso) {
  const date = typeof iso === "string" ? new Date(iso) : null;
  if (!date || !Number.isFinite(date.getTime())) return L("未记录", "Not recorded");
  return `${formatFullDateTime(iso)}:${String(date.getSeconds()).padStart(2, "0")}`;
}

function renderSyncTime(iso, label = L("最近同步", "Last synced")) {
  const time = typeof iso === "string" && Number.isFinite(Date.parse(iso))
    ? `<time datetime="${escapeHtml(iso)}">${escapeHtml(formatSyncTime(iso))}</time>`
    : escapeHtml(formatSyncTime(null));
  return `<span class="sync-time">${escapeHtml(label)} ${time}</span>`;
}

function formatGroupLabel(groupKey) {
  if (isEn()) return GROUP_DISPLAY_NAMES_EN[groupKey] || groupKey;
  return GROUP_DISPLAY_NAMES[groupKey] || groupKey;
}

function formatAdapterBadge(adapterType) {
  if (adapterType === "push_ingest") return L("推送收录", "Push Ingest");
  if (adapterType === "manual") return L("人工收录", "Manual");
  return L("接口收录", "API Sync");
}

function formatStockObservation(stockBand) {
  const labels = {
    out: L("缺货", "Out of stock"),
    low: L("库存少量", "Limited stock"),
    normal: L("库存一般", "Moderate stock"),
    sufficient: L("库存充足", "Plenty in stock"),
  };
  return labels[stockBand] || L("库存未记录", "Stock not recorded");
}

function renderOfferObservation(offer, showSync = true) {
  return `<div class="offer-observation">
    ${showSync ? renderSyncTime(offer?.lastSyncedAt, L("上传同步时间", "Uploaded and synced")) : ""}
    <span class="offer-stock-reference"><strong>${escapeHtml(formatStockObservation(offer?.stockBand))}</strong></span>
  </div>`;
}

function normalizeGroupValue(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed.toLowerCase() === "all") return "all";
  return GROUP_CANONICAL_MAP.get(trimmed.toLowerCase()) || "all";
}

/**
 * 解析自定义价格文本输入（有效非负有限数返回字符串，非法返空串）
 */
function sanitizeCustomPriceInput(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num >= 1_000_000) return "";
  const rounded = Math.round(num * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function hasCustomPriceFilter() {
  return state.minPrice !== "" || state.maxPrice !== "";
}

function formatCustomPriceSummary() {
  if (state.minPrice !== "" && state.maxPrice !== "") {
    return `¥${state.minPrice} - ¥${state.maxPrice}`;
  }
  if (state.minPrice !== "") {
    return `≥ ¥${state.minPrice}`;
  }
  if (state.maxPrice !== "") {
    return `≤ ¥${state.maxPrice}`;
  }
  return "";
}

function formatFilterOptionLabel(key, value, fallbackLabel = "") {
  if (key === "price") {
    return (isEn() && PRICE_LABELS_EN[value]) || fallbackLabel || PRICE_OPTIONS.find((opt) => opt.value === value)?.label || value;
  }
  return formatBadgeLabel(key, value) || fallbackLabel || DIM_OPTION_LABEL_MAP[key]?.[value] || value;
}

function filterValueLabel(key, value) {
  if (key === "group") return formatGroupLabel(value);
  if (key === "price") {
    return (isEn() && PRICE_LABELS_EN[value]) || PRICE_OPTIONS.find((opt) => opt.value === value)?.label || value;
  }
  if (isEn()) return formatBadgeLabel(key, value) || DIM_OPTION_LABEL_MAP[key]?.[value] || value;
  return DIM_OPTION_LABEL_MAP[key]?.[value] || value;
}

function describeClearedFilter(key, value) {
  if (key === "group") {
    const groupLabel = formatGroupLabel(value);
    return L(`品牌（${groupLabel}）`, `Brand (${groupLabel})`);
  }
  if (key === "price") {
    const valText = value === "custom" ? formatCustomPriceSummary() : filterValueLabel("price", value);
    return L(`价格（${valText}）`, `Price (${valText})`);
  }
  if (key === "shopSystemType") {
    const sysText = formatShopSystemLabel(state.shopSystemLabels[value] || value, value);
    return L(`卡网系统（${sysText}）`, `Platform (${sysText})`);
  }
  const dim = FILTER_DIMENSIONS.find((item) => item.key === key);
  const label = filterValueLabel(key, value);
  return dim ? L(`${dim.shortLabel}（${label}）`, `${formatFilterShortLabel(dim.key, dim.shortLabel)} (${label})`) : label;
}

/**
 * 声明式上下文规则校验器：清理当前品牌或商品类型下不适用的套餐/时长条件
 */
function enforceProductContextConstraints() {
  const cleared = [];
  const allowsPlan = !NON_PLAN_GROUPS.has(state.group) && state.type !== "sms-service" && state.type !== "api";
  const allowsDuration = !NON_DURATION_GROUPS.has(state.group);

  if (!allowsPlan && state.plan !== "all") {
    cleared.push(describeClearedFilter("plan", state.plan));
    state.plan = "all";
  }
  if (!allowsDuration && state.duration !== "all") {
    cleared.push(describeClearedFilter("duration", state.duration));
    state.duration = "all";
  }
  return cleared;
}

/** 计算当前已选条件在首次加载或历史回退时允许自动清理的下游层级 */
function resolveInitialCleanScope() {
  if (state.q.trim()) return "q";
  if (state.group !== "all") return "group";
  if (state.type !== "all") return "type";
  if (state.plan !== "all") return "plan";
  if (state.duration !== "all") return "duration";
  return "none";
}

function setFilterNotice(message) {
  state.filterNotice = message || "";
  renderFilterNotice();
}

function renderFilterNotice() {
  if (!state.filterNotice) {
    els.filterNoticeBar.hidden = true;
    els.filterNoticeBar.innerHTML = "";
    return;
  }
  els.filterNoticeBar.hidden = false;
  els.filterNoticeBar.innerHTML = `<span>${escapeHtml(state.filterNotice)}</span><button type="button" class="filter-notice-close" aria-label="${escapeHtml(L("关闭提示", "Dismiss notice"))}">×</button>`;
}

/** 显示全局右上角轻提示（最多保留 2 条，避免遮挡操作区） */
function showToast(message) {
  if (!els.toastStack || !message) return;
  while (els.toastStack.children.length >= 2) {
    els.toastStack.firstElementChild?.remove();
  }
  const item = document.createElement("div");
  item.className = "toast-item";
  item.textContent = message;
  els.toastStack.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 2400);
}

/** 兼容旧版收藏及短缓存中的系统显示名称。 */
function formatShopSystemLabel(label, systemKey = "") {
  if (isEn()) {
    if (systemKey && SHOP_SYSTEM_EN[systemKey]) return SHOP_SYSTEM_EN[systemKey];
    if (label && SHOP_SYSTEM_LABEL_EN[label]) return SHOP_SYSTEM_LABEL_EN[label];
  }
  if (systemKey === "unknown" || label === "第三方自建站（待确认）") return L("第三方自建站", "Third-party storefront");
  return label || L("第三方自建站", "Third-party storefront");
}

/** 旧版收藏仍可能含联系信息，展示时同样隐藏。 */
function hideSavedTelegram(text = "") {
  const hiddenTag = L("[联系方式已隐藏]", "[Contact hidden]");
  return String(text).replace(/(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/[^\s<>"'，。；）)]+/gi, hiddenTag)
    .replace(/(?<![\w.])@[A-Za-z0-9_]{4,32}\b/g, hiddenTag);
}

/** 对接码直接复制原始字符串，不附带标签或店名。 */
function renderIntegrationCodes(codes) {
  return (Array.isArray(codes) ? codes : []).map((code) =>
    `<button type="button" class="copy-inline-btn integration-code" aria-label="${escapeHtml(L("复制对接码 ", "Copy integration code "))}${escapeHtml(code)}" data-copy-text="${escapeHtml(code)}" data-copy-label="对接码" data-copy-label-i18n="integrationCode" title="${escapeHtml(L("点击复制对接码", "Click to copy integration code"))}">${escapeHtml(L("对接码", "Code"))} <code>${escapeHtml(code)}</code> ⧉</button>`).join(" ");
}

/** 复制文本并给出反馈 */
async function copyTextWithFeedback(text, label = "") {
  const tr = typeof L === "function" ? L : (zh) => zh;
  const labelText = label || tr("内容", "content");
  const content = String(text || "").trim();
  if (!content) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(content);
    } else {
      const textarea = document.createElement("textarea");
      textarea.value = content;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      if (!copied) throw new Error("Copy rejected");
    }
    showToast(tr(`已复制${labelText}`, `Copied ${labelText}`));
    if (labelText === "对接码" || labelText === "integration code") {
      document.dispatchEvent(new CustomEvent("integration-code-copied"));
    }
  } catch {
    showToast(tr(`复制${labelText}失败，请手动复制`, `Failed to copy ${labelText}; please copy manually`));
  }
}

/** 生成与店铺名称绑定的确定性渐变头像 */
function shopAvatarGradient(shopName) {
  const text = String(shopName || "店");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

function shopInitialChar(shopName) {
  const trimmed = String(shopName || "").trim();
  if (!trimmed) return L("店", "S");
  return trimmed.slice(0, 1).toUpperCase();
}

/* ==================== 主题、收藏夹与对比持久化 ==================== */
function loadFavoritesFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.favorites);
    if (!raw) return { products: [], shops: [] };
    const parsed = JSON.parse(raw);
    return {
      products: Array.isArray(parsed?.products) ? parsed.products : [],
      shops: Array.isArray(parsed?.shops) ? parsed.shops : [],
    };
  } catch {
    return { products: [], shops: [] };
  }
}

function saveFavoritesToStorage() {
  try {
    localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(state.favorites));
  } catch {
    // 忽略无痕模式或配额异常
  }
}

function loadCompareFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.compare);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 4) : [];
  } catch {
    return [];
  }
}

function saveCompareToStorage() {
  try {
    localStorage.setItem(STORAGE_KEYS.compare, JSON.stringify(state.compareItems));
  } catch {
    // 忽略无痕模式或配额异常
  }
}

function isProductFavorited(id) {
  return state.favorites.products.some((item) => item.id === id);
}

function isShopFavorited(id) {
  return state.favorites.shops.some((item) => item.id === id);
}

function isProductCompared(id) {
  return state.compareItems.some((item) => item.id === id);
}

function compactProductRecord(item) {
  return {
    id: item.id,
    name: item.name,
    group: item.group,
    attributes: item.attributes || {},
    warrantyText: item.warrantyText || "",
    minPrice: item.minPrice,
    medianPrice: item.medianPrice,
    maxPrice: item.maxPrice,
    shopCount: item.shopCount,
    offerCount: item.offerCount,
    shopName: item.shopName,
    itemUrl: item.itemUrl,
    updatedAt: item.updatedAt,
  };
}

function toggleProductFavorite(productId) {
  const existingIdx = state.favorites.products.findIndex((p) => p.id === productId);
  if (existingIdx >= 0) {
    state.favorites.products.splice(existingIdx, 1);
    showToast(L("已取消收藏商品", "Removed from saved items"));
  } else {
    const found = state.allItems.find((p) => p.id === productId);
    if (!found) return;
    state.favorites.products.unshift(compactProductRecord(found));
    if (state.favorites.products.length > 60) state.favorites.products.length = 60;
    showToast(L("已收藏该商品", "Item saved"));
  }
  saveFavoritesToStorage();
  if (isProductFavorited(productId)) document.dispatchEvent(new Event("kun-favorite"));
  renderWorkbenchIndicators();
  renderProductGroup(productId);
  if (!els.workbenchModal.hidden) renderWorkbenchBody();
}

function syncShopFavoriteButton(shopId, saved) {
  const button = els.shopList.querySelector(`[data-fav-shop="${CSS.escape(shopId)}"]`);
  if (!button) return;
  button.setAttribute("aria-pressed", String(saved));
  if (button.classList.contains("ph-star")) {
    button.setAttribute("aria-label", saved ? L("取消收藏", "Unsave") : L("收藏", "Save"));
  } else {
    button.classList.toggle("is-active", saved);
    button.textContent = saved ? "★" : "☆";
  }
}

function toggleShopFavorite(shopObj) {
  if (!shopObj?.id) return;
  const existingIdx = state.favorites.shops.findIndex((s) => s.id === shopObj.id);
  if (existingIdx >= 0) {
    state.favorites.shops.splice(existingIdx, 1);
    showToast(L("已取消收藏店铺", "Removed from saved stores"));
  } else {
    state.favorites.shops.unshift({
      id: shopObj.id,
      shopName: shopObj.shopName,
      systemTypeLabel: shopObj.systemTypeLabel || "待识别",
      productCount: Number(shopObj.productCount || 0),
      integrationCodes: shopObj.integrationCodes || [],
    });
    if (state.favorites.shops.length > 60) {
      const removed = state.favorites.shops.splice(60);
      for (const item of removed) {
        syncShopFavorite(item.id, false);
        syncShopFavoriteButton(item.id, false);
      }
    }
    showToast(L(`已收藏店铺：${shopObj.shopName}`, `Saved store: ${shopObj.shopName}`));
  }
  saveFavoritesToStorage();
  const saved = isShopFavorited(shopObj.id);
  syncShopFavorite(shopObj.id, saved);
  if (saved) document.dispatchEvent(new Event("kun-favorite"));
  renderWorkbenchIndicators();
  syncShopFavoriteButton(shopObj.id, saved);
  if (!els.workbenchModal.hidden) renderWorkbenchBody();
}

let favoriteRecordingEnabled = false;
let configuredOpenStoreTypes = new Set(['ldxp']);
const favoriteUpdates = new Map();
async function refreshPublicSettings() {
  try {
    const response = await fetch('/api/public-settings', {cache:'no-store'});
    if (!response.ok) return;
    const config = await response.json();
    favoriteRecordingEnabled = config.favoritesEnabled === true;
    configuredOpenStoreTypes = new Set(config.openStoreTypes || ['ldxp']);
    const submit = document.querySelector('#submitShopBtn');
    if (submit) {
      submit.disabled = !config.submissionsEnabled;
      submit.title = config.submissionsEnabled
        ? L("添加收录店铺", "Submit a store")
        : L("暂不接受新店提交", "Store submissions temporarily closed");
    }
  } catch { /* Local favorites remain available while the service is unavailable. */ }
}
function syncShopFavorite(shopId, favorite) {
  let clientId;
  try {
    clientId = localStorage.getItem('ldxp_favorite_client');
    if (!/^[a-f0-9]{32}$/.test(clientId || '')) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      clientId = Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('');
      localStorage.setItem('ldxp_favorite_client', clientId);
    }
  } catch { return; }
  const previous = favoriteUpdates.get(shopId) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    await refreshPublicSettings();
    if (!favoriteRecordingEnabled) return;
    return fetch('/api/shop-favorite', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,shopId,favorite})});
  });
  favoriteUpdates.set(shopId, next);
  next.catch(() => {}).finally(() => { if (favoriteUpdates.get(shopId) === next) favoriteUpdates.delete(shopId); });
}
refreshPublicSettings();

function toggleProductCompare(productId) {
  const existingIdx = state.compareItems.findIndex((p) => p.id === productId);
  if (existingIdx >= 0) {
    state.compareItems.splice(existingIdx, 1);
    showToast(L("已移出对比清单", "Removed from compare list"));
  } else {
    if (state.compareItems.length >= 4) {
      showToast(L("最多支持同时对比 4 款商品，请先清理 1 项", "Compare supports up to 4 items; remove one first"));
      return;
    }
    const found = state.allItems.find((p) => p.id === productId) || state.favorites.products.find((p) => p.id === productId);
    if (!found) return;
    state.compareItems.push(compactProductRecord(found));
    showToast(L("已加入同台对比", "Added to compare list"));
  }
  saveCompareToStorage();
  renderWorkbenchIndicators();
  renderProductGroup(productId);
  if (!els.workbenchModal.hidden) renderWorkbenchBody();
}

function renderWorkbenchIndicators() {
  window.prismPhone?.sync();
  const compareCount = state.compareItems.length;
  const favCount = state.favorites.products.length + state.favorites.shops.length;
  const totalCount = compareCount + favCount;

  if (els.workbenchBadge) {
    els.workbenchBadge.hidden = totalCount === 0;
    els.workbenchBadge.textContent = String(totalCount);
  }
  // 切换语言会替换包含计数的 HTML，不能缓存旧节点。
  document.getElementById("wbCompareCount").textContent = String(compareCount);
  document.getElementById("wbFavCount").textContent = String(favCount);

  if (els.compareBar) {
    els.compareBar.hidden = compareCount === 0;
    document.getElementById("compareDockCount").textContent = String(compareCount);
    els.compareDockItems.textContent = state.compareItems.map((item) => item.name).join(" · ");
  }
}

function applyTheme(theme) {
  const isDark = theme === "dark";
  if (isDark) {
    document.documentElement.dataset.theme = "dark";
  } else {
    delete document.documentElement.dataset.theme;
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#090b14" : "#4f46e5");
  try {
    localStorage.setItem(STORAGE_KEYS.theme, isDark ? "dark" : "light");
  } catch {
    // 忽略
  }
}

function toggleTheme() {
  const currentDark = document.documentElement.dataset.theme === "dark";
  const next = currentDark ? "light" : "dark";
  applyTheme(next);
  showToast(
    next === "dark"
      ? L("已切换深色黑曜石模式", "Switched to dark theme")
      : L("已切换浅色极光模式", "Switched to light theme"),
  );
}

function loadViewModeFromStorage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.viewMode);
    if (saved === "grid" || saved === "list") return saved;
  } catch {
    // 忽略
  }
  return "list";
}

function applyViewMode(viewMode) {
  const isGrid = viewMode === "grid";
  state.viewMode = isGrid ? "grid" : "list";
  els.productList?.classList.toggle("is-grid-view", isGrid);
  if (els.viewListBtn) {
    els.viewListBtn.classList.toggle("is-active", !isGrid);
    els.viewListBtn.setAttribute("aria-pressed", !isGrid ? "true" : "false");
  }
  if (els.viewGridBtn) {
    els.viewGridBtn.classList.toggle("is-active", isGrid);
    els.viewGridBtn.setAttribute("aria-pressed", isGrid ? "true" : "false");
  }
}

function setViewMode(viewMode) {
  applyViewMode(viewMode);
  try {
    localStorage.setItem(STORAGE_KEYS.viewMode, state.viewMode);
  } catch {
    // 忽略
  }
}

/* ==================== URL 状态读取与同步 ==================== */
function readStateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get("mode");
  els.toolsView.hidden = mode !== "tools";
  state.mode = mode === "shop" ? "shop" : "product";
  state.hideRecentOutOfStock = params.get("hideRecentOutOfStock") !== "0";
  state.hideLastSyncOutOfStock = params.get("hideLastSyncOutOfStock") === "1";
  state.q = (params.get("q") || "").trim();
  state.searchDraft = state.q;

  const rawGroup = params.get("group");
  state.group = normalizeGroupValue(rawGroup);

  const rawType = (params.get("type") || "").trim().toLowerCase();
  const rawSms = (params.get("sms") || "").trim().toLowerCase();
  let nextType = rawType === "cdk" ? "recharge" : rawType;
  if (!TYPE_OPTION_SET.has(nextType)) nextType = "all";
  if (nextType === "all" && rawSms === "service") nextType = "sms-service";
  state.type = nextType;

  const rawPlan = (params.get("plan") || "").trim().toLowerCase();
  const mappedPlan = rawPlan === "business" ? "team" : rawPlan;
  state.plan = PLAN_OPTION_SET.has(mappedPlan) ? mappedPlan : "all";

  const rawDuration = (params.get("duration") || "").trim().toLowerCase();
  state.duration = DURATION_OPTION_SET.has(rawDuration) ? rawDuration : "all";

  let minPrice = sanitizeCustomPriceInput(params.get("minPrice"));
  let maxPrice = sanitizeCustomPriceInput(params.get("maxPrice"));
  if (minPrice !== "" && maxPrice !== "" && Number(minPrice) > Number(maxPrice)) {
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }
  state.minPrice = minPrice;
  state.maxPrice = maxPrice;

  const rawPrice = (params.get("price") || "").trim().toLowerCase();
  state.price = !hasCustomPriceFilter() && PRICE_OPTION_SET.has(rawPrice) ? rawPrice : "all";

  const rawSort = (params.get("sort") || "").trim().toLowerCase();
  const mappedSort = rawSort === "shop-desc" ? "relevance" : rawSort;
  state.sort = SORT_OPTIONS.has(mappedSort) ? mappedSort : "relevance";
  state.shopSort = "default";

  state.shopSystemType = (params.get("systemType") || "").trim() || "all";
  const isFlagOn = (key) => ["1", "true", "yes"].includes((params.get(key) || "").trim().toLowerCase());
  state.shopOnlyInStock = isFlagOn("onlyInStock") || isFlagOn("hasProducts");
  state.shopHasIntegrationCode = isFlagOn("hasIntegrationCode");
  state.shopBrands = normalizeShopBrandList([...params.getAll("brands"), ...params.getAll("brand")]);

  const clearedByContext = enforceProductContextConstraints();
  const discardedParams = [];
  if (rawGroup && rawGroup.trim().toLowerCase() !== "all" && state.group === "all") {
    discardedParams.push(L(`品牌（${rawGroup}）`, `Brand (${rawGroup})`));
  }
  if (rawType && rawType !== "all" && rawType !== "cdk" && state.type === "all") {
    discardedParams.push(L(`商品类型（${rawType}）`, `Type (${rawType})`));
  }
  if (rawPlan && rawPlan !== "all" && rawPlan !== "business" && state.plan === "all") {
    discardedParams.push(L(`套餐（${rawPlan}）`, `Plan (${rawPlan})`));
  }
  if (rawDuration && rawDuration !== "all" && state.duration === "all") {
    discardedParams.push(L(`时长（${rawDuration}）`, `Duration (${rawDuration})`));
  }
  if (rawPrice && rawPrice !== "all" && !hasCustomPriceFilter() && state.price === "all") {
    discardedParams.push(L(`价格（${rawPrice}）`, `Price (${rawPrice})`));
  }
  for (const deprecatedKey of ["warranty", "region"]) {
    const val = (params.get(deprecatedKey) || "").trim();
    if (val && val !== "all") discardedParams.push(`${deprecatedKey}=${val}`);
  }
  if (rawSms && rawSms !== "all" && (rawSms !== "service" || (rawType && rawType !== "all" && rawType !== "sms-service"))) {
    discardedParams.push(`sms=${rawSms}`);
  }

  const allCleared = [...new Set([...clearedByContext, ...discardedParams])];
  state.initialClearedLabels = state.mode === "product" ? allCleared : [];
  state.filterNotice =
    state.mode === "product" && allCleared.length > 0
      ? L(
          `已自动忽略或清除无效/冲突的筛选条件：${allCleared.join("、")}`,
          `Ignored/cleared invalid or conflicting filters: ${allCleared.join(", ")}`,
        )
      : "";
}

function getDefaultDocumentTitle() {
  return isEn()
    ? "PRISM Parity | AI Subscriptions & Digital Store Price Comparison"
    : "棱镜比价 - 卡网商品比价与店铺收录导航";
}

/**
 * 根据当前筛选状态同步浏览器标签页标题，提升用户检索感知与页面可分享性。
 */
function syncDocumentTitle() {
  if (typeof document === "undefined") return;
  if (!els.toolsView.hidden) {
    document.title = L("工具 · 棱镜比价", "Tools · PRISM Parity");
    return;
  }
  const parts = [];
  if (state.q && state.q.trim()) parts.push(state.q.trim());
  if (state.mode === "shop") {
    if (state.shopHasIntegrationCode) parts.push(L("支持店铺对接码", "Integration Code"));
    if (state.shopBrands.length) {
      const names = state.shopBrands.slice(0, 3).map(formatGroupLabel).join("、");
      parts.push(state.shopBrands.length > 3 ? `${names} +${state.shopBrands.length - 3}` : names);
    }
    if (state.shopSystemType && state.shopSystemType !== "all") {
      parts.push(formatShopSystemLabel(state.shopSystemLabels[state.shopSystemType] || state.shopSystemType, state.shopSystemType));
    }
    if (!parts.length) {
      document.title = getDefaultDocumentTitle();
      return;
    }
    document.title = `${parts.join(" · ")} - ${L("卡网店铺收录 · 棱镜比价", "Stores · PRISM Parity")}`;
    return;
  }
  if (state.group && state.group !== "all") parts.push(formatGroupLabel(state.group));
  if (state.type && state.type !== "all") parts.push(formatBadgeLabel("type", state.type) || state.type);
  if (!parts.length) {
    document.title = getDefaultDocumentTitle();
    return;
  }
  document.title = `${parts.join(" · ")} - ${L("卡网多店比价 · 棱镜比价", "Price Comparison · PRISM Parity")}`;
}

/**
 * 视图参数隔离：找商品与看店铺模式下仅往 URL 同步当前模式参数，互不污染
 */
function syncStateToUrl() {
  const params = new URLSearchParams();
  if (state.mode === "shop") {
    params.set("mode", "shop");
    if (state.q.trim()) params.set("q", state.q.trim());
    if (state.shopSystemType !== "all") params.set("systemType", state.shopSystemType);
    if (state.shopSort !== "default") params.set("sort", state.shopSort);
    if (state.shopOnlyInStock) params.set("onlyInStock", "1");
    if (state.shopHasIntegrationCode) params.set("hasIntegrationCode", "1");
    if (state.shopBrands.length) params.set("brands", state.shopBrands.join(","));
  } else {
    if (state.q.trim()) params.set("q", state.q.trim());
    if (state.group !== "all") params.set("group", state.group);
    if (state.type !== "all") params.set("type", state.type);
    if (state.plan !== "all") params.set("plan", state.plan);
    if (state.duration !== "all") params.set("duration", state.duration);
    if (hasCustomPriceFilter()) {
      if (state.minPrice !== "") params.set("minPrice", state.minPrice);
      if (state.maxPrice !== "") params.set("maxPrice", state.maxPrice);
    } else if (state.price !== "all") {
      params.set("price", state.price);
    }
    if (!state.hideRecentOutOfStock) params.set("hideRecentOutOfStock", "0");
    if (state.hideLastSyncOutOfStock) params.set("hideLastSyncOutOfStock", "1");
    if (state.sort !== "relevance") params.set("sort", state.sort);
  }

  const queryString = els.toolsView.hidden ? params.toString() : "mode=tools";
  const nextUrl = queryString ? `${window.location.pathname}?${queryString}` : window.location.pathname;
  window.history.replaceState(null, "", nextUrl);
  syncDocumentTitle();
}

function syncSearchInputHelpers() {
  const val = els.searchInput.value.trim();
  if (els.clearSearchBtn) {
    els.clearSearchBtn.hidden = val.length === 0;
  }
  renderHotQueries();
}

let hotQueryMarkupKey;
function renderHotQueries() {
  if (!els.hotQueries) return;
  const list = state.mode === "shop" ? HOT_SHOP_QUERIES : HOT_PRODUCT_QUERIES;
  const query = state.searchDraft.trim().toLowerCase();
  const activeQuery = list.some(word => word.toLowerCase() === query) ? query : "";
  const key = JSON.stringify([state.mode, isEn(), activeQuery]);
  if (key === hotQueryMarkupKey) return;
  hotQueryMarkupKey = key;
  els.hotQueries.innerHTML =
    `<span class="hot-queries-label">${escapeHtml(L("热门搜：", "Trending: "))}</span>` +
    list
      .map((word) => {
        const isActive = activeQuery === word.toLowerCase();
        const label = (isEn() && HOT_QUERY_LABELS_EN[word]) || word;
        return `<button type="button" class="hot-query-chip${isActive ? " is-active" : ""}" data-hot-query="${escapeHtml(word)}">${escapeHtml(label)}</button>`;
      })
      .join("");
}

function syncControlsFromState() {
  if (document.activeElement !== els.searchInput) els.searchInput.value = state.searchDraft;
  els.sortSelect.value = state.sort;
  if (els.customMinPrice && document.activeElement !== els.customMinPrice) els.customMinPrice.value = state.minPrice;
  if (els.customMaxPrice && document.activeElement !== els.customMaxPrice) els.customMaxPrice.value = state.maxPrice;
  if (els.customPriceWrap) els.customPriceWrap.classList.toggle("is-active", hasCustomPriceFilter());

  els.hideRecentOutOfStockInput.checked = state.hideRecentOutOfStock;
  els.hideLastSyncOutOfStockInput.checked = state.hideLastSyncOutOfStock;
  const hasProductFilters =
    state.hideRecentOutOfStock ||
    state.hideLastSyncOutOfStock ||
    state.type !== "all" ||
    state.plan !== "all" ||
    state.duration !== "all" ||
    state.price !== "all" ||
    hasCustomPriceFilter() ||
    state.group !== "all" ||
    Boolean(state.q.trim());
  els.resetFiltersBtn.hidden = !hasProductFilters;

  els.shopOnlyInStockInput.checked = state.shopOnlyInStock;
  syncShopSystemSelection();
  renderShopBrandOptions();
  if (els.shopHasIntegrationCodeInput) els.shopHasIntegrationCodeInput.checked = state.shopHasIntegrationCode;
  if (els.shopSortSelect) els.shopSortSelect.value = state.shopSort;

  const hasShopFilters =
    state.shopSystemType !== "all" ||
    state.shopSort !== "default" ||
    state.shopOnlyInStock ||
    state.shopHasIntegrationCode ||
    state.shopBrands.length > 0 ||
    Boolean(state.q.trim());
  els.shopResetFiltersBtn.hidden = !hasShopFilters;

  syncSearchInputHelpers();
  window.prismPhone?.sync();
  renderFilterNotice();
  renderActiveFilters();
  window.prismSelectPicker?.sync();
}

// Only the live DOM snapshots are reused on tab navigation; searches never
// use a new client-side response cache.
const TAB_REUSE_MS = 15_000;
const renderedResults = { product: null, shop: null };
// Last successful contents stay on screen after a failed search. Keep their
// query identity even when they are no longer eligible for navigation reuse.
const displayedListQueries = { product: null, shop: null };
const listPresentation = { product: null, shop: null };
const listFlights = { product: null, shop: null };

function listQuery(mode) {
  const params = mode === "shop" ? buildShopApiParams(1) : buildProductApiParams(false, 1);
  return params.toString();
}

function finishList(mode,
                    append,
                    data) {
  if (!append) displayedListQueries[mode] = listQuery(mode);
  if (data._stale) renderedResults[mode] = null;
  else if (!append) renderedResults[mode] = { query: displayedListQueries[mode], at: Date.now() };
}

function listHasMore(mode) {
  if (displayedListQueries[mode] !== listQuery(mode)) return false;
  if (mode === "shop") {
    return state.shopPage < state.shopTotalPages && state.shopsData.length > 0 && state.shopsData.length < state.shopTotal;
  }
  const total = Number(state.productsData?.visibleTotal ?? state.productsData?.total ?? 0);
  const totalPages = Number(state.productsData?.totalPages ?? 1);
  return state.page < totalPages && state.allItems.length > 0 && state.allItems.length < total;
}

function syncListPagination(mode) {
  const shop = mode === "shop";
  const wrap = shop ? els.shopLoadMoreWrap : els.loadMoreWrap;
  const button = shop ? els.shopLoadMoreBtn : els.loadMoreBtn;
  const loading = shop ? state.shopLoading : state.productLoading;
  wrap.hidden = !listHasMore(mode);
  button.disabled = loading || wrap.hidden;
  if (wrap.hidden) return;
  let label;
  if (loading) {
    label = L("加载中...", "Loading...");
  } else if (shop) {
    const count = state.shopsData.length;
    label = L(`显示更多店铺（已展示 ${count} / ${state.shopTotal} 家）`, `Show more stores (${count} / ${state.shopTotal})`);
  } else {
    const count = state.allItems.length;
    const total = Number(state.productsData?.visibleTotal ?? state.productsData?.total ?? 0);
    label = L(`显示更多商品（已展示 ${count} / ${total} 组）`, `Show more (${count} / ${total} items)`);
  }
  if (button.textContent !== label) button.textContent = label;
}

function currentListPresentation() {
  return (window.prismPhone ? "phone:" : "desktop:") + document.documentElement.lang;
}

function ensureVisibleListPresentation() {
  if (!els.toolsView.hidden || !listPresentation[state.mode] ||
      listPresentation[state.mode] === currentListPresentation()) return;
  if (state.mode === "shop") renderShops();
  else renderProducts();
}

function canReuseList(mode) {
  const result = renderedResults[mode];
  const age = result ? Date.now() - result.at : Infinity;
  return age >= 0 && age < TAB_REUSE_MS && result.query === listQuery(mode) &&
    (mode !== "product" || !state.catalogBaselineDirty);
}

function runList(mode, key, run) {
  const active = listFlights[mode];
  if (active?.key === key) return active.promise;
  const flight = { key, promise: null };
  listFlights[mode] = flight;
  flight.promise = run().finally(() => { if (listFlights[mode] === flight) listFlights[mode] = null; });
  return flight.promise;
}

function cancelPendingLists() {
  listFlights.product = listFlights.shop = null;
  ++state.requestSeq;
  ++state.shopRequestSeq;
  state.productController?.abort();
  state.shopController?.abort();
  state.productLoading = false;
  state.shopLoading = false;
  els.productView.setAttribute("aria-busy", "false");
  els.shopView.setAttribute("aria-busy", "false");
}

// 工具不是一种查询，保留上次的检索模式、筛选条件和已加载的列表。
function displayHomeView(showTools) {
  els.toolsView.hidden = !showTools;
  els.workspaceSection.hidden = showTools;
  document.querySelector(".spotlight-command-box").hidden = showTools;
  document.querySelector(".topbar-metrics").hidden = showTools;
  const current = showTools ? "tools" : state.mode;
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    const active = btn.dataset.mode === current;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
    btn.tabIndex = active ? 0 : -1;
  });
  window.prismPhone?.sync();
}

function switchMode(mode, showTools = false) {
  cancelPendingLists();
  state.mode = mode === "shop" ? "shop" : "product";
  displayHomeView(showTools);
  const isProduct = state.mode === "product";
  els.searchInput.placeholder = isProduct
    ? L(
        "搜索 ChatGPT Plus、Claude Pro、Codex、美区，或输入店铺名称…",
        "Search ChatGPT Plus, Claude Pro, Codex, or store name…",
      )
    : L(
        "搜索店铺、类别或网址…",
        "Search shops or URLs…",
      );
  els.sortSelect.hidden = !isProduct;
  els.activeFilters.hidden = false;
  els.requestMessage.hidden = true;
  updateResultStatus();
  els.productView.hidden = !isProduct;
  els.shopView.hidden = isProduct;
  els.shopControlsWrap.hidden = isProduct;
  els.productControlsWrap.hidden = !isProduct;
  els.brandChips.hidden = !isProduct;
  els.workspaceSection?.classList.toggle("is-shop-mode", !isProduct);
  if (els.brandRail) els.brandRail.hidden = !isProduct;
  if (els.viewLayoutSwitch) els.viewLayoutSwitch.hidden = !isProduct;
  if (!isProduct) {
    els.moreFiltersPanel.hidden = true;
    renderShopSystemControls();
    renderShopBrandOptions();
    syncControlsFromState();
  } else {
    renderFilterControls();
    renderOfficialPriceAnchor();
  }
  renderHotQueries();
  syncStateToUrl();
}

function getFacetCount(facets, key, value) {
  if (!facets || !value || value === "all") return 0;
  if (key === "group") return Number(facets.groups?.[value] || 0);
  if (key === "price") return Number(facets.prices?.[value] || 0);
  return Number(facets.options?.[key]?.[value] || 0);
}

function hasFacetAlternative(facets, key) {
  if (!facets) return false;
  const bucket = key === "group" ? facets.groups : key === "price" ? facets.prices : facets.options?.[key];
  return Object.values(bucket || {}).some((count) => Number(count) > 0);
}

/**
 * 在首次以窄条件进入页面或刷新后，静默更新全目录品牌分布基线，避免其它品牌芯片“蒸发”
 */
async function ensureCatalogGroupBaseline(force = false) {
  if ((!force && state.catalogGroupCounts && !state.catalogBaselineDirty) || state.baselineController) return;
  const controller = new AbortController();
  state.baselineController = controller;
  try {
    const res = await fetch("/api/products?pageSize=1", {
      signal: controller.signal,
      cache: force ? "reload" : "default",
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.facets?.groups) {
      state.catalogGroupCounts = { ...data.facets.groups };
      state.catalogBaselineDirty = false;
      if (state.mode === "product") {
        renderBrandChips();
      }
    }
  } catch {
    // 基线仅用于防止窄条件品牌蒸发，失败时静默降级
  } finally {
    if (state.baselineController === controller) {
      state.baselineController = null;
    }
  }
}

function appendProductStockFilters(params) {
  if (state.hideRecentOutOfStock) params.set("hideRecentOutOfStock", "1");
  if (state.hideLastSyncOutOfStock) params.set("hideLastSyncOutOfStock", "1");
}

function buildProductApiParams(reuseFacets = false, page = state.page) {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q.trim());
  if (state.group !== "all") params.set("group", state.group);
  if (state.type !== "all") params.set("type", state.type);
  if (state.plan !== "all") params.set("plan", state.plan);
  if (state.duration !== "all") params.set("duration", state.duration);
  if (hasCustomPriceFilter()) {
    if (state.minPrice !== "") params.set("minPrice", state.minPrice);
    if (state.maxPrice !== "") params.set("maxPrice", state.maxPrice);
  } else if (state.price !== "all") {
    params.set("price", state.price);
  }
  appendProductStockFilters(params);
  params.set("sort", state.sort);
  params.set("page", String(page));
  params.set("pageSize", String(LIST_PAGE_SIZE));
  if (reuseFacets) params.set("facets", "0");
  return params;
}

function currentFacetScopeKey() {
  return JSON.stringify([
    state.q.trim(),
    state.group,
    ...FILTER_DIMENSIONS.map((dim) => state[dim.key]),
    state.price,
    state.minPrice,
    state.maxPrice,
    state.hideRecentOutOfStock,
    state.hideLastSyncOutOfStock,
  ]);
}

function applyAppliedFilters(data) {
  if (!data?.appliedFilters) return;
  const previousQuery = state.q;
  state.q = data.appliedFilters.q ?? state.q;
  if (state.searchDraft.trim() === previousQuery) state.searchDraft = state.q;
  state.group = data.appliedFilters.group || "all";
  state.type = data.appliedFilters.type || "all";
  state.plan = data.appliedFilters.plan || "all";
  state.duration = data.appliedFilters.duration || "all";
  state.price = data.appliedFilters.price || "all";
  state.hideRecentOutOfStock = data.appliedFilters.hideRecentOutOfStock === true;
  state.hideLastSyncOutOfStock = data.appliedFilters.hideLastSyncOutOfStock === true;
  state.sort = SORT_OPTIONS.has(data.appliedFilters.sort) ? data.appliedFilters.sort : "relevance";
  if (data.appliedPriceRange) {
    const { minPrice, maxPrice } = data.appliedPriceRange;
    state.minPrice = minPrice !== null && minPrice !== undefined ? String(minPrice) : "";
    state.maxPrice = maxPrice !== null && maxPrice !== undefined ? String(maxPrice) : "";
  }
}

/** 统一识别查询受限与缓存副本，避免客户端自动反复重试。 */
async function readPublicJson(response) {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new Error(`HTTP ${response.status}`);
    error.code = payload?.code || "";
    throw error;
  }
  const data = await response.json();
  if (data && typeof data === "object") data._stale = response.headers.get("X-Data-Stale") === "1";
  return data;
}

async function fetchProductSnapshot(signal, reuseFacets = false, page = 1) {
  const params = buildProductApiParams(reuseFacets, page);
  const res = await fetchPublicProducts(`/api/products?${params.toString()}`, {
    signal,
    cache: "default",
  });
  return readPublicJson(res);
}

async function fetchPublicProducts(url, options) {
  const response = await fetch(url, options);
  if (response.headers.get("X-Prism-Verification") !== "required") return response;
  const { resumeProductFetch } = await import("/product-verification.mjs");
  return resumeProductFetch(response, () => fetch(url, options), options?.signal);
}

/**
 * 零结果自愈校验器（上游优先保真、下游严格收敛）：
 * 1. 若仅清除最下游 1 个备选值非空的维度即可恢复 > 0，则直接最小改动收敛；
 * 2. 否则先试探清空所有下游条件，若上游自身依然为 0（如错拼搜索词），保留原筛选不误删；
 * 3. 若上游存在商品，则从上游到下游逐层验证恢复兼容的筛选并剔除真正冲突项。
 */
async function reconcileZeroProductResult(initialData, cleanScope, signal, seq) {
  if (cleanScope === "none" || Number(initialData.total || 0) > 0 || !initialData.facets) {
    return { data: initialData, clearedLabels: [] };
  }
  const candidates = DOWNSTREAM_CLEAN_SCOPES[cleanScope] || [];
  const activeCandidates = candidates.filter((key) =>
    key === "price" ? state.price !== "all" || hasCustomPriceFilter() : state[key] !== "all",
  );
  if (activeCandidates.length === 0) {
    return { data: initialData, clearedLabels: [] };
  }

  // 快速路径：最下游是价格（预设或自定义）或存在备选分面，尝试直接清空最下游 1 个维度
  const lowestKey = activeCandidates[0];
  if (lowestKey === "price" || hasFacetAlternative(initialData.facets, lowestKey)) {
    const clearedLabels = [
      lowestKey === "price" && hasCustomPriceFilter()
        ? describeClearedFilter("price", "custom")
        : describeClearedFilter(lowestKey, state[lowestKey]),
    ];
    if (lowestKey === "price") {
      state.price = "all";
      state.minPrice = "";
      state.maxPrice = "";
    } else {
      state[lowestKey] = "all";
    }
    clearedLabels.push(...enforceProductContextConstraints());
    const nextData = await fetchProductSnapshot(signal);
    if (seq !== state.requestSeq) return null;
    if (Number(nextData.total || 0) > 0) {
      applyAppliedFilters(nextData);
      return { data: nextData, clearedLabels };
    }
  }

  // 探针路径：暂存当前下游条件并仅保留上游，确认上游条件自身是否真的有结果
  const savedValues = Object.fromEntries(activeCandidates.map((key) => [key, state[key]]));
  const savedCustomMin = state.minPrice;
  const savedCustomMax = state.maxPrice;
  for (const key of activeCandidates) {
    if (key === "price") {
      state.price = "all";
      state.minPrice = "";
      state.maxPrice = "";
    } else {
      state[key] = "all";
    }
  }
  const baseData = await fetchProductSnapshot(signal);
  if (seq !== state.requestSeq) return null;

  if (Number(baseData.total || 0) === 0) {
    for (const [key, value] of Object.entries(savedValues)) {
      state[key] = value;
    }
    state.minPrice = savedCustomMin;
    state.maxPrice = savedCustomMax;
    return { data: initialData, clearedLabels: [] };
  }

  applyAppliedFilters(baseData);
  let bestData = baseData;
  const clearedLabels = [];
  const upstreamToDownstream = [...activeCandidates].reverse();

  for (const key of upstreamToDownstream) {
    if (key === "price") {
      const hadCustom = savedCustomMin !== "" || savedCustomMax !== "";
      const candidateVal = savedValues.price;
      if (hadCustom) {
        state.minPrice = savedCustomMin;
        state.maxPrice = savedCustomMax;
        const tryData = await fetchProductSnapshot(signal);
        if (seq !== state.requestSeq) return null;
        if (Number(tryData.total || 0) > 0) {
          bestData = tryData;
          applyAppliedFilters(tryData);
        } else {
          clearedLabels.push(
            L(
              `价格（${savedCustomMin || "0"} - ${savedCustomMax || "∞"}）`,
              `Price (${savedCustomMin || "0"} - ${savedCustomMax || "∞"})`,
            ),
          );
          state.minPrice = "";
          state.maxPrice = "";
        }
        continue;
      }
      if (getFacetCount(bestData.facets, "price", candidateVal) <= 0) {
        clearedLabels.push(describeClearedFilter("price", candidateVal));
        continue;
      }
      state.price = candidateVal;
      const tryData = await fetchProductSnapshot(signal);
      if (seq !== state.requestSeq) return null;
      if (Number(tryData.total || 0) > 0) {
        bestData = tryData;
        applyAppliedFilters(tryData);
      } else {
        state.price = "all";
        clearedLabels.push(describeClearedFilter("price", candidateVal));
      }
      continue;
    }

    const candidateVal = savedValues[key];
    const allowsPlan = !NON_PLAN_GROUPS.has(state.group) && state.type !== "sms-service" && state.type !== "api";
    const allowsDuration = !NON_DURATION_GROUPS.has(state.group);
    if ((key === "plan" && !allowsPlan) || (key === "duration" && !allowsDuration)) {
      clearedLabels.push(describeClearedFilter(key, candidateVal));
      continue;
    }
    if (getFacetCount(bestData.facets, key, candidateVal) <= 0) {
      clearedLabels.push(describeClearedFilter(key, candidateVal));
      continue;
    }
    state[key] = candidateVal;
    const tryData = await fetchProductSnapshot(signal);
    if (seq !== state.requestSeq) return null;
    if (Number(tryData.total || 0) > 0) {
      bestData = tryData;
      applyAppliedFilters(tryData);
    } else {
      state[key] = "all";
      clearedLabels.push(describeClearedFilter(key, candidateVal));
    }
  }

  return { data: bestData, clearedLabels };
}

function renderSkeletonList(target, isGrid = false, count = 5) {
  if (!target) return;
  const html = Array.from({ length: count }, () => '<div class="skeleton-card" aria-hidden="true"></div>').join("");
  if (isGrid) {
    target.innerHTML = html;
  } else {
    target.innerHTML = `<div class="skeleton-list">${html}</div>`;
  }
}

function fetchProducts(append = false, reuseStats = false, options = {}) {
  if (append && (state.productLoading || !listHasMore("product"))) return;
  const page = append ? state.page + 1 : 1;
  const key = JSON.stringify([listQuery("product"), page, append, reuseStats, options.cleanScope || "none",
    Boolean(options.preserveNotice), options.carriedClearedLabels || []]);
  return runList("product", key, () => loadProducts(page, append, reuseStats, options));
}

async function loadProducts(page, append, reuseStats, options) {
  if (!append) renderedResults.product = null;
  const cleanScope = options.cleanScope || "none";
  const allowAutoClean = !append && !reuseStats && cleanScope !== "none";
  const carriedClearedLabels = Array.isArray(options.carriedClearedLabels)
    ? [...options.carriedClearedLabels]
    : [];

  const seq = ++state.requestSeq;
  state.productController?.abort();
  state.productController = new AbortController();
  const signal = state.productController.signal;
  state.productLoading = true;
  els.productView.setAttribute("aria-busy", "true");
  els.requestMessage.hidden = true;
  updateResultStatus();
  if (!append && state.allItems.length === 0) {
    listPresentation.product = null;
    els.productEmpty.hidden = true;
    renderSkeletonList(els.productList, false, 5);
  }

  const initialFacetScope = currentFacetScopeKey();
  const cachedFacets = state.facetCache.get(initialFacetScope);
  const reuseFacets = (append || reuseStats) && cachedFacets && Date.now() - cachedFacets.at < 30_000;

  try {
    let data = await fetchProductSnapshot(signal, reuseFacets, page);
    if (seq !== state.requestSeq) return;

    if (reuseFacets) {
      data.facets = cachedFacets.value;
    }
    applyAppliedFilters(data);
    // A server-normalized filter change also needs a first page of its own.
    if (append && displayedListQueries.product !== listQuery("product")) {
      syncControlsFromState();
      syncStateToUrl();
      return fetchProducts(false, false, options);
    }

    let reconciledCleared = [];
    if (!data._stale && allowAutoClean && Number(data.total || 0) === 0 && data.facets) {
      const result = await reconcileZeroProductResult(data, cleanScope, signal, seq);
      if (!result || seq !== state.requestSeq) return;
      data = result.data;
      reconciledCleared = result.clearedLabels;
    }

    if (data.facets) {
      const finalFacetScope = currentFacetScopeKey();
      if (state.facetCache.size >= 20) state.facetCache.delete(state.facetCache.keys().next().value);
      state.facetCache.set(finalFacetScope, { at: Date.now(), value: data.facets });
    }

    const isUnfilteredCatalog =
      !state.q.trim() &&
      state.type === "all" &&
      state.plan === "all" &&
      state.duration === "all" &&
      state.price === "all" &&
      !state.hideRecentOutOfStock &&
      !state.hideLastSyncOutOfStock &&
      !hasCustomPriceFilter();
    if (data.catalogGroups) {
      state.catalogGroupCounts = { ...data.catalogGroups };
      state.catalogBaselineDirty = false;
    } else if (isUnfilteredCatalog && data.facets?.groups) {
      state.catalogGroupCounts = { ...data.facets.groups };
      state.catalogBaselineDirty = false;
    } else if (!data._stale && (!state.catalogGroupCounts || state.catalogBaselineDirty)) {
      ensureCatalogGroupBaseline(state.catalogBaselineDirty);
    }

    const combinedCleared = [...new Set([...carriedClearedLabels, ...reconciledCleared])];
    if (reconciledCleared.length > 0) {
      setFilterNotice(
        L(
          `已自动清除当前条件下不适用的筛选：${combinedCleared.join("、")}`,
          `Auto-cleared incompatible filters: ${combinedCleared.join(", ")}`,
        ),
      );
    } else if (carriedClearedLabels.length > 0) {
      if (!(options.preserveNotice && state.filterNotice)) {
        setFilterNotice(
          L(
            `已自动清除当前条件下不适用的筛选：${combinedCleared.join("、")}`,
            `Auto-cleared incompatible filters: ${combinedCleared.join(", ")}`,
          ),
        );
      }
    } else if (!options.preserveNotice) {
      setFilterNotice("");
    }

    state.productsData = data;
    state.page = data.page || page;
    if (!append) {
      state.fullOffersCache.clear();
      state.expandedGroupKeys.clear();
    }
    els.shopCount.textContent = String(data.shopCount || 0);
    els.tabShopCount.textContent = String(data.shopCount || 0);
    if (append) {
      const existingIds = new Set(state.allItems.map((i) => i.id));
      for (const item of data.items || []) {
        if (!existingIds.has(item.id)) {
          state.allItems.push(item);
        }
      }
    } else {
      state.allItems = [...(data.items || [])];
    }

    syncStateToUrl();
    renderProductHeaderMetrics();
    renderFilterControls();
    renderBrandChips();
    renderOfficialPriceAnchor();
    renderProducts(append);
    finishList("product", append, data);
    if (data._stale) {
      showRequestError(
        L("当前展示缓存信息，请到店铺核实价格和库存。", "Showing cached data. Verify live price & stock at the store."),
        false,
        true,
      );
    }
  } catch (err) {
    if (err.name === "AbortError" || seq !== state.requestSeq) return;
    renderedResults.product = null;
    if (!append && state.allItems.length === 0) els.productList.innerHTML = "";
    showRequestError(
      err.code === "D1_DAILY_LIMIT"
        ? L(
            "今日数据查询暂时受限，可直接进入店铺核实，稍后再试。",
            "Daily query quota reached. Open the store directly and try again later.",
          )
        : L(
            "商品加载失败，请重试。当前结果可能不是最新的。",
            "Failed to load items. Results may be outdated; please retry.",
          ),
      err.code !== "D1_DAILY_LIMIT",
    );
    console.error("加载商品数据失败:", err);
  } finally {
    if (seq === state.requestSeq) {
      state.productLoading = false;
      els.productView.setAttribute("aria-busy", "false");
      updateResultStatus();
    }
  }
}

function buildShopApiParams(page = state.shopPage) {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(LIST_PAGE_SIZE));
  if (state.shopSystemType !== "all") params.set("systemType", state.shopSystemType);
  if (state.shopSort !== "default") params.set("sort", state.shopSort);
  if (state.shopOnlyInStock) params.set("onlyInStock", "1");
  if (state.shopHasIntegrationCode) params.set("hasIntegrationCode", "1");
  if (state.shopBrands.length) params.set("brands", state.shopBrands.join(","));
  if (state.q.trim()) {
    params.set("q", state.q.trim());
  }
  return params;
}

function fetchShops(append = false, options = {}) {
  if (append && (state.shopLoading || !listHasMore("shop"))) return;
  const page = append ? state.shopPage + 1 : 1;
  const params = buildShopApiParams(page).toString();
  const key = JSON.stringify([params, append, Boolean(options.allowAutoClean), Boolean(options.preserveNotice)]);
  return runList("shop", key, () => loadShops(params, page, append, options));
}

async function loadShops(params, page, append, options) {
  if (!append) renderedResults.shop = null;
  const autoClean = !append && Boolean(options.allowAutoClean);
  const seq = ++state.shopRequestSeq;
  state.shopController?.abort();
  state.shopController = new AbortController();
  state.shopLoading = true;
  els.shopView.setAttribute("aria-busy", "true");
  els.requestMessage.hidden = true;
  updateResultStatus();
  if (!append && state.shopsData.length === 0) {
    listPresentation.shop = null;
    els.shopEmpty.hidden = true;
    renderSkeletonList(els.shopList, true, 6);
  }
  const requestedSystemType = state.shopSystemType;

  try {
    const res = await fetch(`/api/shops?${params}`, {
      signal: state.shopController.signal,
      cache: "default",
    });
    const data = await readPublicJson(res);
    if (seq !== state.shopRequestSeq) return;

    state.shopSystemLabels = Object.fromEntries(Object.entries(data.systemTypes || {}).map(([key, label]) => [key, label]));
    state.shopSystemFacets = data.facets?.systemTypes || {};
    state.shopSystemType = data.appliedSystemType || "all";
    state.shopSort = SHOP_SORT_OPTIONS.has(data.appliedSort) ? data.appliedSort : "default";
    state.shopOnlyInStock = Boolean(data.appliedOnlyInStock);
    state.shopHasIntegrationCode = Boolean(data.appliedHasIntegrationCode);
    state.shopBrands = normalizeShopBrandList(Array.isArray(data.appliedBrands) ? data.appliedBrands : state.shopBrands);
    state.shopBrandFacets = data.facets?.brands || {};

    if (requestedSystemType !== "all" && state.shopSystemType === "all") {
      setFilterNotice(
        L(
          `卡网系统参数“${requestedSystemType}”无效，已自动重置为全部系统`,
          `Invalid store platform "${requestedSystemType}"; reset to all systems`,
        ),
      );
    } else if (
      autoClean && !data._stale &&
      Number(data.total ?? 0) === 0 &&
      state.shopSystemType !== "all" &&
      Number(state.shopSystemFacets[state.shopSystemType] || 0) === 0 &&
      Object.values(state.shopSystemFacets).some((cnt) => Number(cnt) > 0)
    ) {
      const clearedLabel = describeClearedFilter("shopSystemType", state.shopSystemType);
      state.shopSystemType = "all";
      setFilterNotice(
        L(
          `已自动清除当前条件下无匹配店铺的筛选：${clearedLabel}`,
          `Auto-cleared store filter with no matches: ${clearedLabel}`,
        ),
      );
      syncControlsFromState();
      syncStateToUrl();
      return fetchShops(false, { allowAutoClean: false, preserveNotice: true });
    } else if (!options.preserveNotice) {
      setFilterNotice("");
    }

    renderShopSystemControls();
    renderShopBrandOptions();
    syncControlsFromState();
    syncStateToUrl();
    if (append && displayedListQueries.shop !== listQuery("shop")) {
      return fetchShops(false, options);
    }
    state.shopPage = data.page || page;
    const incoming = data.shops || [];
    if (append) {
      const existing = new Set(state.shopsData.map((s) => s.id));
      for (const s of incoming) {
        if (!existing.has(s.id)) {
          state.shopsData.push(s);
        }
      }
    } else {
      state.shopsData = [...incoming];
    }

    state.shopTotal = Number(data.total ?? state.shopsData.length);
    state.shopTotalAll = Number(data.totalAll ?? state.shopTotal);
    state.shopTotalPages = Number(data.totalPages ?? 1);

    els.shopCount.textContent = String(state.shopTotalAll);
    els.tabShopCount.textContent = String(state.shopTotalAll);
    renderShops(append);
    finishList("shop", append, data);
    if (data._stale) {
      showRequestError(
        L("当前展示缓存信息，请到店铺核实价格和库存。", "Showing cached data. Verify live price & stock at the store."),
        false,
        true,
      );
    }
  } catch (err) {
    if (err.name === "AbortError" || seq !== state.shopRequestSeq) return;
    renderedResults.shop = null;
    if (!append && state.shopsData.length === 0) els.shopList.innerHTML = "";
    showRequestError(
      err.code === "D1_DAILY_LIMIT"
        ? L(
            "今日数据查询暂时受限，可直接进入店铺核实，稍后再试。",
            "Daily query quota reached. Open the store directly and try again later.",
          )
        : L(
            "店铺加载失败，请重试。当前结果可能不是最新的。",
            "Failed to load stores. Results may be outdated; please retry.",
          ),
      err.code !== "D1_DAILY_LIMIT",
    );
    console.error("加载店铺列表失败:", err);
  } finally {
    if (seq === state.shopRequestSeq) {
      state.shopLoading = false;
      els.shopView.setAttribute("aria-busy", "false");
      updateResultStatus();
    }
  }
}

function fullOffersKey(groupKey) {
  return `${Number(state.hideRecentOutOfStock)}:${Number(state.hideLastSyncOutOfStock)}:${groupKey}`;
}

async function fetchFullOffersForGroup(groupKey) {
  const cacheKey = fullOffersKey(groupKey);
  if (state.loadingOfferKeys.has(cacheKey)) return;
  state.loadingOfferKeys.add(cacheKey);
  renderProductGroup(groupKey);

  try {
    const params = new URLSearchParams({ offerKey: groupKey });
    appendProductStockFilters(params);
    const res = await fetchPublicProducts(`/api/products?${params}`);
    const data = await readPublicJson(res);
    if (data._stale) {
      showRequestError(
        L("当前展示缓存信息，请到店铺核实价格和库存。", "Showing cached data. Verify live price & stock at the store."),
        false,
        true,
      );
    }
    const matched = (data.items || [])[0];
    if (matched && Array.isArray(matched.offers)) {
      if (state.fullOffersCache.size >= 50) state.fullOffersCache.delete(state.fullOffersCache.keys().next().value);
      state.fullOffersCache.set(cacheKey, matched.offers);
    }
  } catch (err) {
    showRequestError(L("完整报价加载失败，可点击展开按钮重试。", "Failed to load full offers. Click expand to retry."));
    console.error("展开完整报价失败:", err);
  } finally {
    state.loadingOfferKeys.delete(cacheKey);
    renderProductGroup(groupKey);
  }
}

function renderProductHeaderMetrics() {
  const data = state.productsData;
  if (!data) return;
  els.groupCount.textContent = String(data.total || 0);
  els.offerCount.textContent = String(data.offerTotal || 0);
  els.tabProductCount.textContent = String(data.total || 0);
}

function regionLabel(type = "") {
  return type === "sms-service"
    ? L("号码地区", "Phone Region")
    : type
      ? L("账号地区", "Account Region")
      : L("账号 / 号码地区", "Account / Number Region");
}

/**
 * 渲染商品维度下拉框（统一隐藏计数为 0 的选项，仅保留全部与当前选中项，且不含“未标注”）
 */
function createDimensionSelectHtml(dim, facetCounts) {
  const current = state[dim.key] || "all";
  const choices = dim.options.filter((opt) => Number(facetCounts[opt.value] || 0) > 0 || current === opt.value);
  const options = [
    `<option value="all"${current === "all" ? " selected" : ""}>${escapeHtml(L("全部", "All"))}</option>`,
    ...choices.map((opt) => {
      const count = Number(facetCounts[opt.value] || 0);
      const optLabel = formatFilterOptionLabel(dim.key, opt.value, opt.label);
      return `<option value="${escapeHtml(opt.value)}"${current === opt.value ? " selected" : ""}>${escapeHtml(optLabel)} (${count})</option>`;
    }),
  ];
  const cls = current !== "all" ? ' class="is-selected"' : "";
  const shortLabel = formatFilterShortLabel(dim.key, dim.shortLabel);
  return `<div class="filter-field"><span>${escapeHtml(shortLabel)}</span><select data-filter-key="${dim.key}"${cls} aria-label="${escapeHtml(shortLabel)}${escapeHtml(L("筛选", " filter"))}">${options.join("")}</select></div>`;
}

/**
 * 渲染价格区间下拉框（统一隐藏计数为 0 的选项，仅保留全部价格与当前选中项）
 */
function createPriceSelectHtml() {
  const prices = state.productsData?.facets?.prices || {};
  const visiblePrices = PRICE_OPTIONS.filter(
    (opt) => Number(prices[opt.value] || 0) > 0 || state.price === opt.value,
  );
  if (visiblePrices.length === 0 && state.price === "all") {
    return "";
  }
  const options = [
    `<option value="all"${state.price === "all" ? " selected" : ""}>${escapeHtml(L("全部价格", "All prices"))}</option>`,
    ...visiblePrices.map((opt) => {
      const count = Number(prices[opt.value] || 0);
      const priceLabel = formatFilterOptionLabel("price", opt.value, opt.label);
      return `<option value="${opt.value}"${state.price === opt.value ? " selected" : ""}>${escapeHtml(priceLabel)} (${count})</option>`;
    }),
  ];
  const cls = state.price !== "all" ? ' class="is-selected"' : "";
  return `<div class="filter-field"><span>${escapeHtml(L("预设价格", "Price Range"))}</span><select data-filter-key="price"${cls} aria-label="${escapeHtml(L("价格筛选", "Price filter"))}" title="${escapeHtml(L("区间含下限、不含上限；500元及以上无上限", "Lower bound inclusive, upper exclusive; ¥500+ has no upper limit"))}">${options.join("")}</select></div>`;
}

const filterMarkup = new WeakMap();
function renderFilterControls() {
  if (state.mode !== "product") return;
  const focusedSelect = document.activeElement?.matches("select[data-filter-key]")
    ? document.activeElement : document.activeElement?.closest(".select-picker")?.querySelector("select[data-filter-key]");
  const focusedKey = focusedSelect?.dataset.filterKey;
  const options = state.productsData?.facets?.options || {};
  const allowsPlan = !NON_PLAN_GROUPS.has(state.group) && state.type !== "sms-service" && state.type !== "api";
  const allowsDuration = !NON_DURATION_GROUPS.has(state.group);
  const primary = [];
  const more = [];

  for (const dim of FILTER_DIMENSIONS) {
    if (dim.key === "plan" && !allowsPlan) continue;
    if (dim.key === "duration" && !allowsDuration) continue;
    const counts = options[dim.key] || {};
    const hasValues = dim.options.some((opt) => Number(counts[opt.value] || 0) > 0);
    if (!hasValues && state[dim.key] === "all") continue;
    const html = createDimensionSelectHtml(dim, counts);
    (dim.key === "type" || dim.key === "plan" ? primary : more).push(html);
  }

  const priceHtml = createPriceSelectHtml();
  if (priceHtml) primary.push(priceHtml);

  // 无更多筛选子项时同步复位 moreFiltersOpen，避免切换品牌时面板突然滞后弹出
  if (more.length === 0) {
    state.moreFiltersOpen = false;
  }

  const focusedContainer = focusedSelect?.closest("#primaryFilters, #moreFiltersPanel");
  let replacedFocus = false;
  for (const [container, html] of [[els.primaryFilters, primary.join("")], [els.moreFiltersPanel, more.join("")]]) {
    if (filterMarkup.get(container) === html) continue;
    container.innerHTML = html;
    filterMarkup.set(container, html);
    replacedFocus ||= focusedContainer === container;
  }
  els.moreFiltersPanel.hidden = !window.prismPhone || more.length === 0;
  syncControlsFromState();
  if (focusedKey && replacedFocus) {
    const select = focusedContainer.querySelector(`select[data-filter-key="${CSS.escape(focusedKey)}"]`);
    (select?.parentElement.querySelector(".select-picker-button") || select)?.focus({ preventScroll: true });
  }
}

function updateResultStatus() {
  syncListPagination(state.mode);
  window.prismPhone?.sync();
  const product = state.mode === "product";
  const totalProducts = state.productsData?.total ?? 0;
  const visibleProducts = state.productsData?.visibleTotal ?? totalProducts;
  const atProductLimit = visibleProducts < totalProducts && state.page >= (state.productsData?.totalPages ?? 1);
  const note = document.querySelector('.results-note');
  if (note) {
    note.textContent = product
      ? L(
          "点击卡片报价可直查商家档案 · 实际价格以店铺页为准",
          "Click any store pill on an offer to view its profile · Verify live prices on the store page",
        )
      : L(
          "排名规则：后台推荐优先，其次按收藏数；零收藏时同步较新的店铺靠前",
          "Ranking: Featured first, then favorites; fresher-synced stores rank higher when tied",
        );
  }
  const loading = product ? state.productLoading : state.shopLoading;
  const submit = document.querySelector('#searchForm .search-submit');
  if (submit) {
    submit.disabled = loading;
    submit.setAttribute('aria-busy', String(loading));
    submit.querySelector('.search-submit-label').textContent = loading
      ? L("正在检索…", "Searching…")
      : L(window.prismPhone ? "搜索" : "立即检索", "Search");
    submit.querySelector('.search-spinner').hidden = !loading;
    submit.querySelector('svg').hidden = loading;
  }
  els.resultStatus.textContent = loading
    ? L("正在查找，请稍候…", "Searching, please wait…")
    : product
      ? atProductLimit
        ? L(`已展示前 ${visibleProducts} 组商品，请用搜索或筛选缩小范围`,
            `Showing the first ${visibleProducts} items. Narrow your search to see more.`)
        : L(`找到 ${totalProducts} 组商品 · 已展示 ${state.allItems.length} 组`,
            `Found ${totalProducts} items · Showing ${state.allItems.length}`)
      : L(
          `找到 ${state.shopTotal} 家店铺 · 已展示 ${state.shopsData.length} 家`,
          `Found ${state.shopTotal} stores · Showing ${state.shopsData.length}`,
        );
}

function showRequestError(message, retryable = true, informational = false) {
  els.requestMessage.hidden = false;
  els.requestMessage.classList.toggle("is-notice", informational);
  els.requestMessage.setAttribute("role", informational ? "status" : "alert");
  document.querySelector("#retryBtn").hidden = !retryable;
  els.requestMessage.querySelector("span").textContent = message;
}

function renderActiveFilters() {
  const tags = [];
  if (state.q.trim()) {
    tags.push(["q", L(`搜索：${state.q.trim()}`, `Search: ${state.q.trim()}`)]);
  }
  if (state.mode === "shop") {
    if (state.shopSystemType !== "all") {
      const sysDisplay = formatShopSystemLabel(
        state.shopSystemLabels[state.shopSystemType] || state.shopSystemType,
        state.shopSystemType,
      );
      tags.push(["shopSystemType", L(`系统：${sysDisplay}`, `System: ${sysDisplay}`)]);
    }
    if (state.shopSort !== "default") {
      const sortDisplay = isEn()
        ? SHOP_SORT_LABELS_EN[state.shopSort] || SHOP_SORT_LABELS[state.shopSort] || state.shopSort
        : SHOP_SORT_LABELS[state.shopSort] || state.shopSort;
      tags.push(["shopSort", L(`排序：${sortDisplay}`, `Sort: ${sortDisplay}`)]);
    }
    if (state.shopOnlyInStock) {
      tags.push(["shopOnlyInStock", L("仅看有收录商品", "With indexed items")]);
    }
    if (state.shopHasIntegrationCode) {
      tags.push(["shopHasIntegrationCode", L("仅看有对接码", "With integration code")]);
    }
    for (const brand of state.shopBrands) {
      tags.push([`shopBrand:${brand}`, L(`品牌：${formatGroupLabel(brand)}`, `Brand: ${formatGroupLabel(brand)}`)]);
    }
  } else {
    if (state.group !== "all") {
      tags.push(["group", formatGroupLabel(state.group)]);
    }
    for (const dim of FILTER_DIMENSIONS) {
      if (state[dim.key] !== "all") {
        tags.push([dim.key, filterValueLabel(dim.key, state[dim.key])]);
      }
    }
    if (hasCustomPriceFilter()) {
      tags.push(["customPrice", L(`自定义价：${formatCustomPriceSummary()}`, `Custom price: ${formatCustomPriceSummary()}`)]);
    } else if (state.price !== "all") {
      tags.push(["price", filterValueLabel("price", state.price)]);
    }
    if (state.hideRecentOutOfStock) {
      tags.push(["hideRecentOutOfStock", L("隐藏近 24 小时缺货报价", "Hide recent out-of-stock offers")]);
    }
    if (state.hideLastSyncOutOfStock) {
      tags.push(["hideLastSyncOutOfStock", L("隐藏上次同步缺货报价", "Hide offers out of stock at last sync")]);
    }
  }
  els.activeFilters.innerHTML = tags
    .map(
      ([key, label]) =>
        `<button class="active-tag" type="button" data-remove-filter="${escapeHtml(key)}" aria-label="${escapeHtml(L("移除", "Remove "))}${escapeHtml(label)}">${escapeHtml(label)} <span aria-hidden="true">×</span></button>`,
    )
    .join("");
  if (els.filterFoldValue) {
    const activeCount = state.mode === "shop" ? 0 : tags.length;
    els.filterFoldValue.textContent = String(activeCount);
    els.filterFoldValue.hidden = activeCount === 0;
  }
}

/**
 * 渲染品牌分组芯片：始终保留全部活跃目录品牌，不因当前窄筛选过滤导致按钮“蒸发”或被禁用锁死
 */
function renderBrandChips() {
  const facets = state.productsData?.facets?.groups || {};
  const baseline = state.catalogGroupCounts;
  const totalAll = Object.values(facets).reduce((sum, n) => sum + Number(n || 0), 0);
  const creativeStart = BRAND_GROUP_ORDER.indexOf("AI视频");
  const infrastructureStart = BRAND_GROUP_ORDER.indexOf("中转");
  const chatAndCoding = BRAND_GROUP_ORDER.slice(0, creativeStart);
  chatAndCoding.splice(chatAndCoding.indexOf("Grok") + 1, 0, "组合会员");
  const sections = [
    [L("AI 对话与编程", "AI Chat & Coding"), chatAndCoding],
    [L("AI 视频与创作", "AI Video & Creative"), BRAND_GROUP_ORDER.slice(creativeStart, infrastructureStart)],
    [L("数字账号与基建", "Digital Accounts & Infra"), BRAND_GROUP_ORDER.slice(infrastructureStart).filter((group) => group !== "组合会员")],
  ];
  const hasNonQueryFilters =
    state.type !== "all" ||
    state.plan !== "all" ||
    state.duration !== "all" ||
    state.price !== "all" ||
    hasCustomPriceFilter();
  const chip = (g, label, count) => {
    const isZeroFiltered = g !== "all" && count === 0 && state.group !== g;
    const titleAttr = isZeroFiltered
      ? hasNonQueryFilters
        ? ` title="${escapeHtml(L("当前筛选条件下暂无匹配，点击将切换品牌并自动清除冲突条件", "No matches with current filters; click to switch brand and clear conflicting filters"))}"`
        : ` title="${escapeHtml(L("当前搜索词下该品牌暂无匹配，点击将切换至此品牌", "No matches for this brand under current search; click to switch"))}"`
      : "";
    return `<button type="button" class="chip ${state.group === g ? "is-active" : ""}${isZeroFiltered ? " is-filtered-zero" : ""}" style="${getGroupBrandStyle(g)}" data-group="${escapeHtml(g)}" aria-pressed="${state.group === g}"${titleAttr}><span class="chip-icon" aria-hidden="true">${getGroupIconHtml(g)}</span><span class="chip-label">${escapeHtml(label)}</span><small>${count}</small></button>`;
  };

  els.brandChips.innerHTML =
    `<div class="brand-section">${chip("all", L("全部品类", "All Categories"), totalAll)}</div>` +
    sections
      .map(([label, groups]) => {
        const visibleGroups = groups.filter((g) => {
          if (state.group === g) return true;
          if (Number(facets[g] || 0) > 0) return true;
          if (baseline) return Number(baseline[g] || 0) > 0;
          return true;
        });
        if (visibleGroups.length === 0) return "";
        return `<div class="brand-section"><span class="brand-section-label">${escapeHtml(label)}</span>${visibleGroups
          .map((g) => chip(g, formatGroupLabel(g), Number(facets[g] || 0)))
          .join("")}</div>`;
      })
      .join("");

  if (els.brandFoldValue) {
    els.brandFoldValue.textContent = state.group === "all" ? L("全部品类", "All Categories") : formatGroupLabel(state.group);
    els.brandFoldValue.hidden = false;
  }
}

/**
 * 独立构建商品卡片属性徽章（与 FILTER_DIMENSIONS 解耦，保留地区、接码状态与原始售后文本）
 */
function buildAttributeBadges(item) {
  const attrs = item.attributes || {};
  const tags = [];

  const typeBadge = attrs.type ? formatBadgeLabel("type", attrs.type) : "";
  if (typeBadge) {
    tags.push(`<span class="badge">${escapeHtml(typeBadge)}</span>`);
  }
  const planBadge = attrs.plan ? formatBadgeLabel("plan", attrs.plan) : "";
  if (planBadge) {
    tags.push(`<span class="badge">${escapeHtml(planBadge)}</span>`);
  }
  const durationBadge = attrs.duration ? formatBadgeLabel("duration", attrs.duration) : "";
  if (durationBadge) {
    tags.push(`<span class="badge">${escapeHtml(durationBadge)}</span>`);
  }
  const smsBadge = attrs.sms ? formatBadgeLabel("sms", attrs.sms) : "";
  if (smsBadge) {
    tags.push(`<span class="badge">${escapeHtml(smsBadge)}</span>`);
  }
  const regionBadge = attrs.region ? formatBadgeLabel("region", attrs.region) : "";
  if (regionBadge) {
    tags.push(`<span class="badge">${escapeHtml(regionLabel(attrs.type))}${escapeHtml(L("：", ": "))}${escapeHtml(regionBadge)}</span>`);
  }
  if (item.warrantyText) {
    tags.push(
      `<span class="badge badge-warranty" title="${escapeHtml(L("标题原始售后条款", "Original warranty terms in listing title"))}">${escapeHtml(L("原文：", "Raw: "))}${escapeHtml(item.warrantyText)}</span>`,
    );
  }
  return tags.join("");
}

/** 仅已验证浏览器跨域的店铺显示用户网络刷新入口。 */
function browserRefreshSupported(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return ['wzyp.cn', 'pay.ldxp.cn', 'catfk.com', 'www.catfk.com'].includes(url.hostname.toLowerCase()) && /^\/shop\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname);
  } catch { return false; }
}

/** Keep cached full lists in price order for users switching back to price sorting. */
function displayOffers(item) {
  const full = state.fullOffersCache.get(fullOffersKey(item.id));
  if (!full) return item.offers || [];
  if (!item.sponsoredOffer) return full;
  const index = full.findIndex(offer => offer.id === item.sponsoredOffer.id);
  return index > 0 ? [full[index], ...full.slice(0, index), ...full.slice(index + 1)] : full;
}

function renderOfferPanel(item) {
  const cacheKey = fullOffersKey(item.id);
  const offers = displayOffers(item);
  const isLoadedFull = state.fullOffersCache.has(cacheKey);
  const isLoading = state.loadingOfferKeys.has(cacheKey);
  const remaining = Math.max(0, Number(item.offerCount || 0) - offers.length);

  const rowsHtml = offers
    .map((offer) => {
      const link = safeUrl(offer.itemUrl);
      const shopLink = safeUrl(offer.shopUrl);
      const isBest = offer.price === item.minPrice && offers.length > 1;
      const shopNameHtml = offer.shopId
        ? `<button type="button" class="offer-shop-btn" data-open-shop="${escapeHtml(offer.shopId)}" title="${escapeHtml(L("点击查看店铺信息与风险提示", "View store profile & risk notice"))}">
             <span>${escapeHtml(offer.shopName)}</span>
             <span class="offer-shop-intro-pill">${escapeHtml(L("店铺信息", "Store Info"))}</span>
           </button>`
        : `<strong>${escapeHtml(offer.shopName)}</strong>`;

      return `
        <div class="offer-row">
          <div class="offer-shop-cell">
            ${shopNameHtml}
            ${item.sponsoredOffer && offer.id === item.sponsoredOffer.id ? `<span class="offer-tag">${L("赞助", "Sponsored")}</span>` : ""}
            ${browserRefreshSupported(shopLink) ? `<button type="button" class="copy-inline-btn" data-browser-refresh="offer" data-shop-id="${escapeHtml(offer.shopId || '')}" data-shop-url="${escapeHtml(shopLink)}" data-item-url="${escapeHtml(link || '')}" title="${escapeHtml(L("使用当前网络读取源站", "Fetch live source via your network"))}">${escapeHtml(L("↻ 刷新参考", "↻ Refresh"))}</button>` : ''}
            ${isBest ? `<span class="offer-tag is-best">${escapeHtml(L("★ 当前最低", "★ Best Price"))}</span>` : ""}
            ${offer.longTermOutOfStock
              ? `<span class="offer-tag" title="${escapeHtml(L("库存以店铺为准，购买前请核实", "Confirm current stock with the store before buying"))}">${escapeHtml(L("连续 3 天缺货", "Out of stock for 3+ days"))}</span>`
              : ""}
            ${renderOfferObservation(offer)}
          </div>
          <div class="offer-price-cell">${formatPrice(offer.price)}</div>
          <div class="offer-action-cell">
            ${
              link
                ? `<a class="offer-action-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(L("前往购买 →", "Buy →"))}</a>`
                : `<span class="offer-hint">${escapeHtml(L("暂无商品直链", "No direct link"))}</span>`
            }
            ${
              shopLink
                ? `<a class="offer-action-link offer-shop-link" href="${escapeHtml(shopLink)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(L("进入店铺核实库存及商品状态", "Open store to verify stock & status"))}">${escapeHtml(L("进入店铺 ↗", "Visit Store ↗"))}</a>`
                : `<span class="offer-hint">${escapeHtml(L("暂无店铺链接", "No store link"))}</span>`
            }
          </div>
        </div>
      `;
    })
    .join("");

  const expandHtml =
    !isLoadedFull && item.offersTruncated && remaining > 0
      ? `<div class="offer-expand-wrap">
           <button type="button" class="btn btn-secondary btn-compact" data-load-offers="${escapeHtml(item.id)}"${isLoading ? " disabled" : ""}>
             ${escapeHtml(
               isLoading
                 ? L("正在加载完整报价...", "Loading full offers...")
                 : L(`展开剩余报价 (${remaining})`, `Show ${remaining} more offers`),
             )}
           </button>
         </div>`
      : "";

  return `<div class="offer-panel">${rowsHtml}${expandHtml}</div>`;
}

function renderSponsoredOffer(item) {
  const offer = item.sponsoredOffer;
  const url = offer && safeUrl(offer.itemUrl);
  if (!url) return "";
  return `<a class="badge badge-brand" href="${escapeHtml(url)}" target="_blank" rel="sponsored noopener noreferrer">${L("赞助", "Sponsored")} · ${escapeHtml(offer.shopName)} ↗</a>`;
}

function renderProductRow(item) {
  if (window.prismPhone) return window.prismPhone.product(item);
  const expanded = state.expandedGroupKeys.has(item.id);
  const isFaved = isProductFavorited(item.id);
  const isCompared = isProductCompared(item.id);
  const leadPrice = item.sponsoredOffer?.price ?? item.minPrice;
  const spreadDiff = Number(item.maxPrice) - Number(leadPrice);
  const savePill =
    item.offerCount > 1 && Number.isFinite(spreadDiff) && spreadDiff >= 1
      ? `<span class="price-save-pill">${escapeHtml(L("立省", "Save"))} ¥${spreadDiff.toFixed(0)}</span>`
      : "";
  const multiShopBadge =
    item.shopCount > 1
      ? `<span class="badge badge-brand">${escapeHtml(L(`${item.shopCount} 家同款比价`, `${item.shopCount} stores compared`))}</span>`
      : `<span class="badge">${escapeHtml(item.shopName)}</span>`;
  const stockBadge = item.offers?.[0]?.longTermOutOfStock
    ? `<span class="badge badge-warn">${escapeHtml(!item.sponsoredOffer && item.offerCount > 1
        ? L("最低价报价连续 3 天缺货", "Lowest offer out of stock for 3+ days")
        : L("连续 3 天缺货", "Out of stock for 3+ days"))}</span>`
    : "";
  const itemLink = safeUrl(item.sponsoredOffer?.itemUrl ?? item.itemUrl);
  const titleHtml = itemLink
    ? `<a class="product-title" href="${escapeHtml(itemLink)}" target="_blank" rel="${item.sponsoredOffer ? "sponsored " : ""}noopener noreferrer">${escapeHtml(item.name)}</a>`
    : `<span class="product-title">${escapeHtml(item.name)}</span>`;
  const brandStyle = getGroupBrandStyle(item.group);

  return `
    <article class="product-row" style="${brandStyle}" data-product-key="${escapeHtml(item.id)}">
      <div class="product-summary">
        <div class="product-main-cell">
          <div>
            <div class="product-badges">
              <span class="badge badge-group-brand" style="${brandStyle}">
                ${getGroupIconHtml(item.group)}
                <span>${escapeHtml(formatGroupLabel(item.group))}</span>
              </span>
              ${renderSponsoredOffer(item)}
              ${multiShopBadge}
              ${stockBadge}
              ${buildAttributeBadges(item)}
            </div>
            ${titleHtml}
          </div>
          <div class="product-meta-actions">
            <button type="button" class="group-toggle" aria-expanded="${expanded}" data-toggle-key="${escapeHtml(item.id)}">
              ${escapeHtml(
                item.offerCount > 1
                  ? L(
                      expanded ? "▾ 收起报价" : `▸ 比价（${item.offerCount} 个报价）`,
                      expanded ? "▾ Hide offers" : `▸ Compare (${item.offerCount} offers)`,
                    )
                  : L(
                      `${expanded ? "▾ 收起明细" : "▸ 查看店铺与库存"}`,
                      `${expanded ? "▾ Hide details" : "▸ Store & stock"}`,
                    ),
              )}
            </button>
            <div class="row-mini-actions">
              <button type="button" class="mini-icon-btn${isFaved ? " is-active" : ""}" data-fav-product="${escapeHtml(item.id)}" aria-pressed="${isFaved}">
                ${escapeHtml(isFaved ? L("★ 已收藏", "★ Saved") : L("☆ 收藏", "☆ Save"))}
              </button>
              <button type="button" class="mini-icon-btn${isCompared ? " is-active" : ""}" data-compare-product="${escapeHtml(item.id)}" aria-pressed="${isCompared}">
                ${escapeHtml(isCompared ? L("✓ 已加对比", "✓ Added") : L("⚖ 对比", "⚖ Compare"))}
              </button>
            </div>
          </div>
        </div>
        <div class="price-ticket">
          <div class="price-col">
            ${formatPrice(leadPrice)}
            ${savePill}
          </div>
          <div class="lead-shop-col">
            ${item.shopName ? `<span class="offer-hint" title="${escapeHtml(item.sponsoredOffer ? L("赞助店铺", "Sponsored store") : L("最低报价店铺", "Lowest price store"))}">${escapeHtml(L("领衔：", "Lead: "))}${escapeHtml(item.shopName)}</span>` : ""}
            ${renderOfferObservation(item.offers?.[0], false)}
          </div>
        </div>
      </div>
      ${expanded ? renderOfferPanel(item) : ""}
    </article>
  `;
}

/** 只更新被展开/操作的商品，保留其余列表节点与滚动位置。 */
function renderProductGroup(key) {
  window.prismPhone?.refreshOffers(key);
  const item = state.allItems.find((entry) => entry.id === key);
  const row = els.productList.querySelector(`[data-product-key="${CSS.escape(key)}"]`);
  if (!item || !row) return;
  const focusedAttr = document.activeElement?.closest("[data-toggle-key],[data-fav-product],[data-compare-product]");
  const refocusSelector = focusedAttr?.hasAttribute("data-toggle-key")
    ? `[data-toggle-key="${CSS.escape(key)}"]`
    : focusedAttr?.hasAttribute("data-fav-product")
      ? `[data-fav-product="${CSS.escape(key)}"]`
      : focusedAttr?.hasAttribute("data-compare-product")
        ? `[data-compare-product="${CSS.escape(key)}"]`
        : "";
  row.outerHTML = renderProductRow(item);
  if (refocusSelector) els.productList.querySelector(refocusSelector)?.focus({ preventScroll: true });
}

/**
 * 渲染主流 AI 品牌的官网公开月费对照提示（辅助识别异常低价与共享拼车）
 */
function renderOfficialPriceAnchor() {
  if (!els.officialPriceAnchor) return;
  const entry = (isEn() && OFFICIAL_REFERENCE_PRICES_EN[state.group]) || OFFICIAL_REFERENCE_PRICES[state.group];
  if (
    state.mode !== "product" ||
    !entry ||
    state.type === "sms-service" ||
    state.type === "api"
  ) {
    els.officialPriceAnchor.hidden = true;
    els.officialPriceAnchor.innerHTML = "";
    return;
  }

  const planHint = state.plan !== "all" ? entry.plans?.[state.plan] : "";
  const summary = planHint || entry.defaultSummary;
  els.officialPriceAnchor.innerHTML = `
    <span class="ref-price-label">${escapeHtml(entry.headline)}</span>
    <span class="ref-price-value">${escapeHtml(summary)}</span>
    <span class="ref-price-note">${escapeHtml(L("按站内参考汇率 1 USD ≈ ¥7.15 粗算；远低于官方直购价多为拼车共享、短期体验或促销渠道，请按需甄别", "Approx. ref rate 1 USD ≈ ¥7.15; prices far below official retail are usually shared seats, short trials, or promos — verify carefully."))}</span>
  `;
  els.officialPriceAnchor.hidden = false;
}

function renderProducts(append = false) {
  const presentation = currentListPresentation();
  append &&= listPresentation.product === presentation;
  listPresentation.product = presentation;
  const items = state.allItems;
  syncListPagination("product");

  if (items.length === 0) {
    els.productList.innerHTML = "";
    els.productEmpty.hidden = false;
    return;
  }

  els.productEmpty.hidden = true;
  if (append) {
    const rendered = new Set(Array.from(els.productList.children, (row) => row.dataset.productKey));
    els.productList.insertAdjacentHTML("beforeend", items.filter((item) => !rendered.has(item.id)).map(renderProductRow).join(""));
  } else {
    els.productList.innerHTML = items.map(renderProductRow).join("");
  }
}

/** 访客仅展示商品记录，不展示后台采集状态。 */
function buildShopStatusBadge(shop) {
  if (Number(shop.productCount || 0) > 0) {
    return `<span class="badge badge-success">${escapeHtml(L(`商品 ${Number(shop.productCount)} 件`, `${Number(shop.productCount)} items`))}</span>`;
  }
  return `<span class="badge">${escapeHtml(L("暂无商品记录", "No items"))}</span>`;
}

function hasValidCount(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

function formatShopSellSummary(shop) {
  if (hasValidCount(shop.shopSellCount)) {
    return L(`参考总销量 ${Number(shop.shopSellCount)}`, `Ref. sales ${Number(shop.shopSellCount)}`);
  }
  return L("源站未公开总销量", "Total sales unlisted");
}

function formatSalesTrendText(shop) {
  const trend = shop.salesTrend;
  if (trend) {
    if (trend.status === "init") {
      return L(`${trend.currentCount}（首日观测，待连续对比）`, `${trend.currentCount} (Day 1 baseline)`);
    }
    if (trend.status === "growing") {
      return `${trend.firstCount} → ${trend.currentCount}（+${trend.change}）`;
    }
    if (trend.status === "flat") {
      return `${trend.firstCount} → ${trend.currentCount}（0）`;
    }
    return `${trend.firstCount} → ${trend.currentCount}（${trend.change}）`;
  }
  if (hasValidCount(shop.shopSellCount)) {
    return L(
      `参考总销量 ${Number(shop.shopSellCount)}（暂无连续趋势）`,
      `Ref. sales ${Number(shop.shopSellCount)} (no streak yet)`,
    );
  }
  return L("源站未公开销量", "Sales unlisted");
}

/** 渲染店铺系统下拉（统一隐藏计数为 0 的系统项，保留全部系统与当前选中项） */
function renderShopSystemControls() {
  const selected = state.shopSystemType;
  const options = [`<option value="all">${escapeHtml(L("全部系统", "All systems"))}</option>`];
  const entries = Object.entries(state.shopSystemLabels);
  if (entries.length === 0 && selected !== "all") {
    options.push(
      `<option value="${escapeHtml(selected)}" selected>${escapeHtml(formatShopSystemLabel(selected, selected))}</option>`,
    );
  }
  for (const [key, label] of entries) {
    const count = Number(state.shopSystemFacets[key] || 0);
    if (count <= 0 && key !== selected) continue;
    options.push(
      `<option value="${escapeHtml(key)}"${key === selected ? " selected" : ""}>${escapeHtml(formatShopSystemLabel(label, key))} (${count})</option>`,
    );
  }
  els.shopSystemSelect.innerHTML = options.join("");
  syncShopSystemSelection();
  if (els.shopSortSelect) {
    els.shopSortSelect.classList.toggle("is-selected", state.shopSort !== "default");
  }
}

function syncShopSystemSelection() {
  els.shopSystemSelect.value = state.shopSystemType;
  els.shopSystemSelect.classList.toggle("is-selected", state.shopSystemType !== "all");
}

/**
 * 渲染店铺品牌多选面板：只列出有店铺的品牌（保留已选项），并原地同步勾选与计数，避免重建打断键盘焦点。
 */
function renderShopBrandOptions() {
  if (!els.shopBrandOptions) return;
  const selected = new Set(state.shopBrands);
  const facets = state.shopBrandFacets || {};
  const hasFacets = Object.keys(facets).length > 0;
  const groups = BRAND_GROUP_ORDER.filter(
    (group) => selected.has(group) || !hasFacets || Number(facets[group] || 0) > 0,
  );
  const signature = groups.join("\u0000");
  if (els.shopBrandOptions.dataset.signature !== signature) {
    els.shopBrandOptions.dataset.signature = signature;
    els.shopBrandOptions.innerHTML = groups
      .map(
        (group) => `<label class="multi-picker-option">
          <input type="checkbox" value="${escapeHtml(group)}" />
          <span class="multi-picker-option-label">${escapeHtml(formatGroupLabel(group))}</span>
          <small>0</small>
        </label>`,
      )
      .join("");
  }
  for (const input of els.shopBrandOptions.querySelectorAll('input[type="checkbox"]')) {
    const checked = selected.has(input.value);
    input.checked = checked;
    const option = input.closest(".multi-picker-option");
    option?.classList.toggle("is-checked", checked);
    const countEl = option?.querySelector("small");
    if (countEl) countEl.textContent = String(Number(facets[input.value] || 0));
  }
  syncShopBrandSelection();
}

function syncShopBrandSelection() {
  if (!els.shopBrandTriggerText) return;
  const count = state.shopBrands.length;
  els.shopBrandTriggerText.textContent =
    count === 0
      ? L("全部品牌", "All brands")
      : count === 1
        ? formatGroupLabel(state.shopBrands[0])
        : L(`已选 ${count} 个品牌`, `${count} brands`);
  els.shopBrandTrigger?.classList.toggle("is-selected", count > 0);
  if (els.shopBrandClearBtn) els.shopBrandClearBtn.hidden = count === 0;
}

function setShopBrandMenuOpen(open) {
  if (!els.shopBrandMenu || !els.shopBrandTrigger) return;
  els.shopBrandMenu.hidden = !open;
  els.shopBrandTrigger.setAttribute("aria-expanded", String(open));
  els.shopBrandPicker?.classList.toggle("is-open", open);
}

function applyShopBrands(nextBrands) {
  const normalized = normalizeShopBrandList(nextBrands);
  if (normalized.join("\u0000") === state.shopBrands.join("\u0000")) return;
  state.shopBrands = normalized;
  setFilterNotice("");
  syncControlsFromState();
  syncStateToUrl();
  fetchShops(false);
}

function renderMainCategoryBadges(mainCategories, productCount, maxCount = 5) {
  if (!Array.isArray(mainCategories) || mainCategories.length === 0) {
    return Number(productCount || 0) > 0
      ? `<span class='badge'>${escapeHtml(L("暂无主营类别统计", "No category stats yet"))}</span>`
      : `<span class='badge'>${escapeHtml(L("暂无收录商品", "No indexed items"))}</span>`;
  }
  const visible = maxCount > 0 ? mainCategories.slice(0, maxCount) : mainCategories;
  const badges = visible.map((cat) => {
    const catLabel = isEn() ? formatGroupLabel(cat.group) : (cat.label || formatGroupLabel(cat.group));
    return `<span class="badge badge-category" style="${getGroupBrandStyle(cat.group)}">${getGroupIconHtml(cat.group)}<span>${escapeHtml(catLabel)} (${Number(cat.count || 0)})</span></span>`;
  });
  if (maxCount > 0 && mainCategories.length > maxCount) {
    badges.push(`<span class="badge">+${mainCategories.length - maxCount} ${escapeHtml(L("类", "more"))}</span>`);
  }
  return badges.join("");
}

/** 加载更多时只追加新店铺，保留已展示卡片及其焦点。 */
function renderShops(append = false) {
  const presentation = currentListPresentation();
  append &&= listPresentation.shop === presentation;
  listPresentation.shop = presentation;
  const shops = state.shopsData;
  syncListPagination("shop");

  if (shops.length === 0) {
    els.shopList.innerHTML = "";
    els.shopEmpty.hidden = false;
    return;
  }

  els.shopEmpty.hidden = true;
  const renderedIds = append
    ? new Set(Array.from(els.shopList.children, (card) => card.dataset.shopKey))
    : new Set();
  const cardsHtml = shops
    .filter((shop) => !renderedIds.has(shop.id))
    .map((s) => {
      if (window.prismPhone) return window.prismPhone.shop(s);
      const shopLink = safeUrl(s.canonicalUrl) || safeUrl(s.shopUrl);
      const rawUrl = shopLink || s.canonicalUrl || s.shopUrl || "";
      const displayUrl = rawUrl || L("未记录网址", "No URL");
      const depositMoney = Number(s.ldxpProfile?.depositMoney || 0);
      const depositText = depositMoney > 0 ? ` · ${escapeHtml(L("保证金", "Deposit"))} ¥${escapeHtml(depositMoney)}` : "";
      const categoryBadges = renderMainCategoryBadges(s.mainCategories, s.productCount, 5);
      const isFaved = isShopFavorited(s.id);
      const avatarGrad = shopAvatarGradient(s.shopName);

      return `
        <article class="shop-card" data-shop-key="${escapeHtml(s.id)}" style="--shop-accent:${avatarGrad}">
          <div class="shop-card-top">
            <div class="shop-identity">
              <span class="shop-avatar" style="background:${avatarGrad}" aria-hidden="true">${escapeHtml(shopInitialChar(s.shopName))}</span>
              <div class="shop-title-wrap">
                <div class="shop-name-line"><h3>${escapeHtml(hideSavedTelegram(s.shopName))}</h3>${s.manualRecommended ? `<span class="badge badge-system">${escapeHtml(L("后台推荐 · 背后有人 🐔", "Featured · Staff Pick 🐔"))}</span>` : ""}</div>
                <div class="shop-badges">${s.rank ? `<span class="badge">${escapeHtml(L("排名", "Rank"))} #${escapeHtml(s.rank)}</span>` : ""}<span class="badge">★ ${escapeHtml(s.favoriteCount ?? 0)} ${escapeHtml(L("收藏", "favs"))}</span></div>
                ${renderIntegrationCodes(s.integrationCodes)}
                <div class="shop-badges">
                  <span class="badge badge-system" title="${escapeHtml(L("卡网系统类型", "Storefront platform"))}">${escapeHtml(formatShopSystemLabel(s.systemTypeLabel, s.systemType))}</span>
                  <span class="badge">${escapeHtml(formatAdapterBadge(s.adapterType))}</span>
                  ${buildShopStatusBadge(s)}
                </div>
              </div>
            </div>
            <div class="shop-quick-actions">
              ${browserRefreshSupported(shopLink) ? `<button type="button" class="mini-icon-btn" data-browser-refresh="shop" data-shop-id="${escapeHtml(s.id)}" data-shop-url="${escapeHtml(shopLink)}" aria-label="${escapeHtml(L("使用当前网络刷新店铺参考", "Refresh store snapshot from your browser"))}" title="${escapeHtml(L("使用当前网络刷新店铺参考", "Refresh store snapshot from your browser"))}">↻</button>` : ""}
              ${shopLink ? `<a class="mini-icon-btn shop-visit-link" href="${escapeHtml(shopLink)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(L("进入店铺：", "Visit store: "))}${escapeHtml(hideSavedTelegram(s.shopName))}" title="${escapeHtml(L("进入店铺（新标签打开）", "Visit store (new tab)"))}">↗</a>` : ""}
              <button type="button" class="mini-icon-btn${isFaved ? " is-active" : ""}" data-fav-shop="${escapeHtml(s.id)}" aria-pressed="${isFaved}" title="${escapeHtml(L("收藏店铺", "Favorite store"))}">
                ${isFaved ? "★" : "☆"}
              </button>
            </div>
          </div>
          <div class="shop-meta">
            <div class="shop-meta-line">
              <span class="shop-url-text" title="${escapeHtml(displayUrl)}">${escapeHtml(displayUrl)}</span>
              ${
                rawUrl
                  ? `<button type="button" class="copy-inline-btn" data-copy-text="${escapeHtml(displayUrl)}" data-copy-label="店铺网址" data-copy-label-i18n="shopUrl">${escapeHtml(L("复制", "Copy"))}</button>`
                  : ""
              }
            </div>
            <span>${escapeHtml(formatShopSellSummary(s))}${depositText}</span>
            ${renderSyncTime(s.lastSyncedAt)}
          </div>
          <div class="shop-preview-list" aria-label="${escapeHtml(L("主营类别", "Main categories"))}">${categoryBadges}</div>
          <div class="shop-card-actions">
            <button type="button" class="btn btn-secondary" data-open-shop="${escapeHtml(s.id)}">${escapeHtml(L("查看店铺信息 →", "View store info →"))}</button>
          </div>
        </article>
      `;
    })
    .join("");

  if (append) {
    els.shopList.insertAdjacentHTML("beforeend", cardsHtml);
  } else {
    els.shopList.innerHTML = cardsHtml;
  }
}


async function openShopProfile(shopId) {
  state.profileController?.abort();
  const controller = new AbortController();
  state.profileController = controller;
  state.activeProfileShopId = shopId;
  state.profileTrigger = document.activeElement;
  els.profileBody.innerHTML = `<h2 id="profileModalTitle">${escapeHtml(L("正在加载店铺信息…", "Loading store details…"))}</h2>`;
  els.profileModal.hidden = false;
  document.body.style.overflow = "hidden";
  els.profileModal.querySelector(".modal-close").focus();

  try {
    const res = await fetch(`/api/shops/${encodeURIComponent(shopId)}`, { signal: controller.signal });
    const data = await readPublicJson(res);
    if (controller.signal.aborted || state.profileController !== controller) return;
    const s = data.shop;
    const openStore = document.querySelector('#profileModal .profile-open-store');
    if (openStore) { const type = s?.systemType || 'unknown'; openStore.hidden = !configuredOpenStoreTypes.has(type); openStore.href = `/go/open-store?type=${encodeURIComponent(type)}`; }
    if (!s) {
      els.profileBody.innerHTML = `<h2 id="profileModalTitle">${escapeHtml(L("未找到该店铺信息", "Store not found"))}</h2><p>${escapeHtml(L("请关闭后重试。", "Please close and try again."))}</p>`;
      return;
    }

    const sig = s.shopSignals || {};
    const shopLink = safeUrl(s.canonicalUrl || s.shopUrl);
    const rawUrl = shopLink || s.canonicalUrl || s.shopUrl || "";
    const displayUrl = rawUrl || L("未记录网址", "No URL");
    const hasCategories = Array.isArray(s.mainCategories) && s.mainCategories.length > 0;
    const depositMoney = Number(s.ldxpProfile?.depositMoney || 0);

    const observeText =
      Number(sig.observedDays || 0) > 0
        ? L(
            `已采样 ${sig.observedDays} 天（有货 ${sig.activeDayStreak || 0} 天 · 全店无货 ${sig.outOfStockDays || 0} 天）`,
            `Observed ${sig.observedDays}d (in stock ${sig.activeDayStreak || 0}d · out of stock ${sig.outOfStockDays || 0}d)`,
          )
        : L("暂无每日观察记录", "No daily observation records yet");

    const visitControlHtml = shopLink
      ? `<a class="btn btn-primary profile-visit-btn" href="${escapeHtml(shopLink)}" target="_blank" rel="noopener noreferrer">${escapeHtml(L("前往店铺", "Visit Store"))} <span aria-hidden="true">↗</span></a>`
      : `<button type="button" class="btn btn-primary profile-visit-btn" disabled>${escapeHtml(L("前往店铺（暂无有效链接）", "Visit Store (No valid URL)"))}</button>`;

    const copyUrlBtnHtml =
      rawUrl
        ? `<button type="button" class="btn btn-compact" data-copy-text="${escapeHtml(displayUrl)}" data-copy-label="店铺网址" data-copy-label-i18n="shopUrl">${escapeHtml(L("复制网址", "Copy URL"))}</button>`
        : "";

    const notRecordedLabel = L("未记录（早期收录）", "Not recorded (early index)");

    els.profileBody.innerHTML = `
      <div class="profile-header">
        <div class="profile-header-top">
          <span class="shop-avatar" style="background:${shopAvatarGradient(s.shopName)}" aria-hidden="true">${escapeHtml(shopInitialChar(s.shopName))}</span>
          <div>
            <h2 id="profileModalTitle">${escapeHtml(hideSavedTelegram(s.shopName))}</h2>
            ${renderIntegrationCodes(s.integrationCodes)}
            <p class="profile-url-line">${escapeHtml(L("源站地址：", "Source URL: "))}${escapeHtml(displayUrl)}</p>
          </div>
        </div>
        <div class="profile-meta-badges">
          <span class="badge badge-system">${escapeHtml(formatShopSystemLabel(s.systemTypeLabel, s.systemType))}</span>
          <span class="badge">${escapeHtml(formatAdapterBadge(s.adapterType))}</span>
          ${buildShopStatusBadge(s)}
        </div>
      </div>

      ${data._stale ? `<div class="profile-alert-banner is-warn" role="status">${escapeHtml(L("当前展示缓存信息，请到店铺核实价格和库存。", "Showing cached data. Verify live price & stock at the store."))}</div>` : ""}

      <section class="profile-section" aria-label="${escapeHtml(L("主营类别", "Main Categories"))}">
        <h3 class="profile-section-title">${escapeHtml(L("主营类别", "Main Categories"))}</h3>
        ${
          hasCategories
            ? `<div class="profile-categories-list">${renderMainCategoryBadges(s.mainCategories, s.productCount, 0)}</div>`
            : `<p class="profile-empty-note" style="margin:0;font-size:13px;">${escapeHtml(
                Number(s.productCount || 0) > 0
                  ? L("暂无主营类别统计", "No category stats yet")
                  : L("暂无收录商品，暂无法统计主营类别", "No indexed items; cannot compute main categories"),
              )}</p>`
        }
      </section>

      <div class="signal-grid">
        <div class="signal-box">
          <span>${escapeHtml(L("店铺系统", "Store System"))}</span>
          <strong>${escapeHtml(formatShopSystemLabel(s.systemTypeLabel, s.systemType))}</strong>
        </div>
        <div class="signal-box">
          <span>${escapeHtml(L("收录商品", "Indexed Items"))}</span>
          <strong>${escapeHtml(L(`${Number(s.productCount || 0)} 件`, `${Number(s.productCount || 0)} items`))}</strong>
        </div>
        <div class="signal-box">
          <span>${escapeHtml(L("最近同步", "Last synced"))}</span>
          <strong>${escapeHtml(formatSyncTime(s.lastSyncedAt))}</strong>
        </div>
        <div class="signal-box">
          <span>${escapeHtml(L("收录时间", "Indexed At"))}</span>
          <strong>${escapeHtml(s.createdAt ? formatFullDateTime(s.createdAt, notRecordedLabel) : notRecordedLabel)}</strong>
        </div>
        <div class="signal-box">
          <span>${escapeHtml(L("总销量观察趋势", "Sales Trend"))}</span>
          <strong>${escapeHtml(formatSalesTrendText(s))}</strong>
        </div>
        <div class="signal-box">
          <span>${escapeHtml(L("每日观察（30天窗口）", "Daily Watch (30d)"))}</span>
          <strong>${escapeHtml(observeText)}</strong>
        </div>
        ${
          depositMoney > 0
            ? `<div class="signal-box">
                <span>${escapeHtml(L("源站保证金", "Source Deposit"))}</span>
                <strong>¥${escapeHtml(depositMoney)}</strong>
              </div>`
            : ""
        }
      </div>

      <div class="profile-action-box">
        <p class="profile-risk-notice" role="note">${escapeHtml(L(SHOP_RISK_NOTICE_TEXT, SHOP_RISK_NOTICE_TEXT_EN))}</p>
        <div class="profile-visit-row">
          ${visitControlHtml}
          ${copyUrlBtnHtml}
          <span class="profile-visit-hint">${escapeHtml(L("实际选购与下单将在第三方店铺页面完成", "Actual checkout and purchase happen on the third-party storefront"))}</span>
        </div>
      </div>
    `;
  } catch (error) {
    if (error.name !== "AbortError") {
      els.profileBody.innerHTML = error.code === "D1_DAILY_LIMIT"
        ? `<h2 id="profileModalTitle">${escapeHtml(L("店铺信息暂不可用", "Store details temporarily unavailable"))}</h2><p>${escapeHtml(L("今日数据查询暂时受限，可通过店铺卡片右上角直接进店核实。", "Daily query quota reached. Open the storefront via the top-right link on its card."))}</p>`
        : `<h2 id="profileModalTitle">${escapeHtml(L("加载店铺信息失败", "Failed to load store details"))}</h2><p>${escapeHtml(L("请关闭后重试。", "Please close and try again."))}</p>`;
    }
  }
}

function closeShopProfile() {
  state.profileController?.abort();
  state.activeProfileShopId = null;
  els.profileModal.hidden = true;
  if (els.workbenchModal.hidden) {
    document.body.style.overflow = "";
  }
  state.profileTrigger?.focus({ preventScroll: true });
}

/* ==================== 我的收藏与同台比价工作台弹窗 ==================== */
function openWorkbenchModal(defaultTab = "compare") {
  state.workbenchTab = defaultTab === "favorites" ? "favorites" : "compare";
  state.workbenchTrigger = document.activeElement;
  els.workbenchModal.hidden = false;
  document.body.style.overflow = "hidden";
  renderWorkbenchBody();
  els.workbenchModal.querySelector(".modal-close").focus();
}

function closeWorkbenchModal() {
  els.workbenchModal.hidden = true;
  if (els.profileModal.hidden) {
    document.body.style.overflow = "";
  }
  state.workbenchTrigger?.focus({ preventScroll: true });
}

function renderWorkbenchBody() {
  els.workbenchModal.querySelectorAll("[data-wb-tab]").forEach((btn) => {
    const active = btn.dataset.wbTab === state.workbenchTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });

  if (state.workbenchTab === "compare") {
    const list = state.compareItems;
    if (list.length === 0) {
      els.workbenchBody.innerHTML = `<p class="empty-tip">${escapeHtml(
        L(
          "暂无待对比商品。在商品列表点击「⚖ 对比」，即可最多加入 4 款商品进行横向比价。",
          "No items in compare tray. Click \"⚖ Compare\" on any product card to add up to 4 items.",
        ),
      )}</p>`;
      return;
    }

    const validPrices = list.map((i) => Number(i.minPrice)).filter((p) => Number.isFinite(p));
    const bestMin = validPrices.length > 0 ? Math.min(...validPrices) : null;

    const headCells = list
      .map(
        (item) =>
          `<td class="compare-col-head">
             <div>${escapeHtml(item.name)}</div>
             <button type="button" class="mini-icon-btn" style="margin-top:6px" data-wb-remove-compare="${escapeHtml(item.id)}">${escapeHtml(L("移出对比", "Remove"))}</button>
           </td>`,
      )
      .join("");

    const makeRow = (label, fn) =>
      `<tr><th>${escapeHtml(label)}</th>${list.map((item) => `<td>${fn(item)}</td>`).join("")}</tr>`;

    els.workbenchBody.innerHTML = `
      <div class="compare-table-wrap">
        <table class="compare-table">
          <thead>
            <tr><th>${escapeHtml(L("对比维度", "Metric"))}</th>${headCells}</tr>
          </thead>
          <tbody>
            ${makeRow(L("最低报价", "Lowest Price"), (item) => {
              const isBest = bestMin !== null && Number(item.minPrice) === bestMin;
              return `<span class="${isBest ? "compare-best-cell" : ""}">${formatPrice(item.minPrice)}${
                isBest && list.length > 1 ? escapeHtml(L("（本组最低）", " (Lowest)")) : ""
              }</span>`;
            })}
            ${makeRow(L("均价 / 最高", "Median / High"), (item) => `${formatPrice(item.medianPrice)} / ${formatPrice(item.maxPrice)}`)}
            ${makeRow(L("收录店铺数", "Shops & Offers"), (item) =>
              escapeHtml(
                L(
                  `${Number(item.shopCount || 0)} 家（${Number(item.offerCount || 0)} 条报价）`,
                  `${Number(item.shopCount || 0)} shops (${Number(item.offerCount || 0)} offers)`,
                ),
              ),
            )}
            ${makeRow(L("主分类", "Brand / Group"), (item) => escapeHtml(formatGroupLabel(item.group || "其它")))}
            ${makeRow(L("商品类型", "Type"), (item) => escapeHtml(formatBadgeLabel("type", item.attributes?.type) || "—"))}
            ${makeRow(L("套餐 / 时长", "Plan / Duration"), (item) => {
              const p = formatBadgeLabel("plan", item.attributes?.plan) || "—";
              const d = formatBadgeLabel("duration", item.attributes?.duration) || "—";
              return `${escapeHtml(p)} · ${escapeHtml(d)}`;
            })}
            ${makeRow(L("售后原文", "Warranty Note"), (item) => escapeHtml(item.warrantyText || "—"))}
            ${makeRow(L("领衔店铺", "Lead Store"), (item) => escapeHtml(item.shopName || "—"))}
            ${makeRow(L("直达购买", "Direct Link"), (item) => {
              const url = safeUrl(item.itemUrl);
              return url
                ? `<a class="offer-action-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(L("前往查看 ↗", "View Offer ↗"))}</a>`
                : escapeHtml(L("暂无直链", "No direct link"));
            })}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  // 我的收藏 Tab
  const { products, shops } = state.favorites;
  if (products.length === 0 && shops.length === 0) {
    els.workbenchBody.innerHTML = `<p class="empty-tip">${escapeHtml(
      L(
        "暂无收藏内容。在商品或店铺卡片点击「☆ 收藏」，可保存到本地浏览器方便下次直达。",
        "No saved items yet. Click \"☆ Save\" on any product or shop card to bookmark it locally.",
      ),
    )}</p>`;
    return;
  }

  const productCards =
    products.length > 0
      ? `<section class="fav-section">
           <h3>${escapeHtml(L(`已收藏商品 (${products.length})`, `Saved Products (${products.length})`))}</h3>
           <div class="fav-list">
             ${products
               .map((item) => {
                 const link = safeUrl(item.itemUrl);
                 const compared = isProductCompared(item.id);
                 const metaText = L(
                   `${formatGroupLabel(item.group || "")} · 最低 ${formatPrice(item.minPrice)} · ${Number(item.shopCount || 0)} 家店收录`,
                   `${formatGroupLabel(item.group || "")} · From ${formatPrice(item.minPrice)} · ${Number(item.shopCount || 0)} shops`,
                 );
                 return `
                   <article class="fav-item-card">
                     <strong>${escapeHtml(item.name)}</strong>
                     <div class="fav-item-meta">${escapeHtml(metaText)}</div>
                     <div class="fav-item-actions">
                       ${
                         link
                           ? `<a class="offer-action-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(L("前往 ↗", "Visit ↗"))}</a>`
                           : ""
                       }
                       <button type="button" class="mini-icon-btn${compared ? " is-active" : ""}" data-wb-compare-fav="${escapeHtml(item.id)}">${escapeHtml(
                         compared ? L("✓ 已在对比", "✓ Compared") : L("⚖ 加入对比", "⚖ Compare"),
                       )}</button>
                       <button type="button" class="mini-icon-btn" data-wb-remove-fav-product="${escapeHtml(item.id)}">${escapeHtml(L("移除", "Remove"))}</button>
                     </div>
                   </article>
                 `;
               })
               .join("")}
           </div>
         </section>`
      : "";

  const shopCards =
    shops.length > 0
      ? `<section class="fav-section">
           <h3>${escapeHtml(L(`已收藏店铺 (${shops.length})`, `Saved Shops (${shops.length})`))}</h3>
           <div class="fav-list">
             ${shops
               .map(
                 (s) => `
                   <article class="fav-item-card">
                     <strong>${escapeHtml(hideSavedTelegram(s.shopName))}</strong>
                     <div class="fav-item-meta">${escapeHtml(formatShopSystemLabel(s.systemTypeLabel))} · ${escapeHtml(
                       L(`收录 ${Number(s.productCount || 0)} 件`, `${Number(s.productCount || 0)} items`),
                     )}</div>
                     <div class="fav-item-actions">
                       <button type="button" class="btn btn-secondary btn-compact" data-wb-open-shop="${escapeHtml(s.id)}">${escapeHtml(L("店铺信息", "Shop Info"))}</button>
                       <button type="button" class="mini-icon-btn" data-wb-remove-fav-shop="${escapeHtml(s.id)}">${escapeHtml(L("移除", "Remove"))}</button>
                     </div>
                   </article>
                 `,
               )
               .join("")}
           </div>
         </section>`
      : "";

  els.workbenchBody.innerHTML = `${productCards}${shopCards}`;
}

/** 首次进入页面只读取已收录数据；源站采集由受鉴权的管理接口执行。 */
async function loadInitialResults() {
  const carried = [...state.initialClearedLabels];
  state.initialClearedLabels = [];
  await fetchCurrentView({
    preserveNotice: Boolean(state.filterNotice),
    cleanScope: resolveInitialCleanScope(),
    carriedClearedLabels: carried,
    allowAutoClean: true,
  });
}

function fetchCurrentView(options = {}) {
  return state.mode === "shop" ? fetchShops(false, options) : fetchProducts(false, false, options);
}

let composing = false;

/** 仅显式提交才把输入草稿用于查询；同词在途请求不重复提交。 */
function submitSearch() {
  if (composing) return;
  if (phoneLayout.matches) {
    els.searchInput.blur();
    window.prismPhone?.showResults();
  }
  const nextQuery = els.searchInput.value.trim();
  const loading = state.mode === "shop" ? state.shopLoading : state.productLoading;
  if (loading && nextQuery === state.q) return;
  state.q = nextQuery;
  state.searchDraft = nextQuery;
  syncControlsFromState();
  syncStateToUrl();
  fetchCurrentView({ cleanScope: "q", allowAutoClean: true });
}

function applyCustomPriceFilter() {
  let minVal = sanitizeCustomPriceInput(els.customMinPrice.value);
  let maxVal = sanitizeCustomPriceInput(els.customMaxPrice.value);
  if (minVal !== "" && maxVal !== "" && Number(minVal) > Number(maxVal)) {
    [minVal, maxVal] = [maxVal, minVal];
    showToast(L("最低价高于最高价，已自动交换范围", "Min price exceeded max price; swapped automatically"));
  }
  state.minPrice = minVal;
  state.maxPrice = maxVal;
  if (hasCustomPriceFilter()) {
    state.price = "all";
  }
  setFilterNotice("");
  syncControlsFromState();
  syncStateToUrl();
  fetchProducts(false, false, { cleanScope: "none" });
}

function resetProductFilters() {
  state.q = "";
  state.searchDraft = "";
  els.searchInput.value = "";
  state.group = "all";
  state.type = "all";
  state.plan = "all";
  state.duration = "all";
  state.price = "all";
  state.minPrice = "";
  state.maxPrice = "";
  state.hideRecentOutOfStock = false;
  state.hideLastSyncOutOfStock = false;
  state.moreFiltersOpen = false;
  setFilterNotice("");
  syncControlsFromState();
  syncStateToUrl();
  fetchProducts(false);
}

function resetShopFilters() {
  state.q = "";
  state.searchDraft = "";
  els.searchInput.value = "";
  state.shopSystemType = "all";
  state.shopSort = "default";
  state.shopOnlyInStock = false;
  state.shopHasIntegrationCode = false;
  state.shopBrands = [];
  setShopBrandMenuOpen(false);
  setFilterNotice("");
  syncControlsFromState();
  syncStateToUrl();
  fetchShops(false);
}

function trapModalFocus(modalEl, event) {
  if (event.key !== "Tab" || modalEl.hidden) return false;
  const focusables = Array.from(
    modalEl.querySelectorAll(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex="0"]',
    ),
  );
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!modalEl.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
  return true;
}

function selectProductGroup(nextGroup) {
  if (nextGroup === state.group) return;
  state.group = nextGroup;
  const staticCleared = enforceProductContextConstraints();
  if (staticCleared.length > 0) {
    setFilterNotice(
      L(
        `已自动清除当前条件下不适用的筛选：${staticCleared.join("、")}`,
        `Cleared incompatible filters: ${staticCleared.join(", ")}`,
      ),
    );
  } else {
    setFilterNotice("");
  }
  syncControlsFromState();
  syncStateToUrl();
  fetchProducts(false, false, {
    cleanScope: "group",
    carriedClearedLabels: staticCleared,
  });
}

function bindEvents() {
  els.themeToggleBtn?.addEventListener("click", toggleTheme);

  els.workbenchBtn?.addEventListener("click", () => {
    const defaultTab = state.compareItems.length > 0 ? "compare" : "favorites";
    openWorkbenchModal(defaultTab);
  });

  els.openCompareModalBtn?.addEventListener("click", () => openWorkbenchModal("compare"));

  els.clearCompareBtn?.addEventListener("click", () => {
    state.compareItems = [];
    saveCompareToStorage();
    renderWorkbenchIndicators();
    if (state.mode === "product" && state.allItems.length > 0) renderProducts(false);
    showToast(L("已清空对比清单", "Compare tray cleared"));
  });

  els.shareFiltersBtn?.addEventListener("click", () => {
    copyTextWithFeedback(window.location.href, L("当前筛选链接", "current filter link"));
  });

  const tabs = Array.from(document.querySelectorAll(".mode-tab"));
  tabs.forEach((btn, i) => {
    btn.addEventListener("keydown", (event) => {
      const destinations = { ArrowLeft: (i + tabs.length - 1) % tabs.length, ArrowRight: (i + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(destinations, event.key)) return;
      event.preventDefault();
      const destination = tabs[destinations[event.key]];
      tabs.forEach((tab) => { tab.tabIndex = tab === destination ? 0 : -1; });
      destination.focus();
    });
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode;
      const current = els.toolsView.hidden ? state.mode : "tools";
      if (mode === current) return;
      if (mode === "tools") {
        displayHomeView(true);
        syncStateToUrl();
        return;
      }
      if (current === "tools" && mode === state.mode) {
        displayHomeView(false);
        syncStateToUrl();
        ensureVisibleListPresentation();
        const loading = mode === "shop" ? state.shopLoading : state.productLoading;
        if (!loading && !canReuseList(mode)) loadInitialResults();
        return;
      }
      setFilterNotice("");
      switchMode(mode);
      ensureVisibleListPresentation();
      if (!canReuseList(mode)) loadInitialResults();
    });
  });
  tabs[0]?.parentElement.addEventListener("focusout", (event) => {
    if (tabs.includes(event.relatedTarget)) return;
    tabs.forEach((tab) => { tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1; });
  });

  els.searchInput.addEventListener("compositionstart", () => {
    composing = true;
  });
  els.searchInput.addEventListener("compositionend", () => {
    composing = false;
    state.searchDraft = els.searchInput.value;
    syncSearchInputHelpers();
  });
  els.searchInput.addEventListener("input", () => {
    state.searchDraft = els.searchInput.value;
    syncSearchInputHelpers();
  });
  els.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (composing || event.isComposing || event.keyCode === 229)) {
      event.preventDefault();
    }
  });
  els.clearSearchBtn?.addEventListener("click", () => {
    state.searchDraft = "";
    els.searchInput.value = "";
    syncSearchInputHelpers();
    els.searchInput.focus();
  });
  els.hotQueries?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-hot-query]");
    if (!chip) return;
    const word = chip.dataset.hotQuery || "";
    const next = state.searchDraft.trim().toLowerCase() === word.toLowerCase() ? "" : word;
    state.searchDraft = next;
    els.searchInput.value = next;
    syncSearchInputHelpers();
    els.searchInput.focus();
  });

  document.querySelector("#searchForm").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!composing) submitSearch();
  });
  document.querySelector("#retryBtn").addEventListener("click", () => fetchCurrentView());

  els.filterNoticeBar.addEventListener("click", (event) => {
    if (event.target.closest(".filter-notice-close")) {
      setFilterNotice("");
    }
  });

  els.activeFilters.addEventListener("click", (event) => {
    const key = event.target.closest("[data-remove-filter]")?.dataset.removeFilter;
    if (!key) return;
    if (key === "q") {
      state.q = "";
      state.searchDraft = "";
      els.searchInput.value = "";
    } else if (key === "shopOnlyInStock") {
      state.shopOnlyInStock = false;
    } else if (key === "shopHasIntegrationCode") {
      state.shopHasIntegrationCode = false;
    } else if (key === "shopSort") {
      state.shopSort = "default";
    } else if (key === "shopSystemType") {
      state.shopSystemType = "all";
    } else if (key.startsWith("shopBrand:")) {
      const brand = key.slice("shopBrand:".length);
      state.shopBrands = state.shopBrands.filter((item) => item !== brand);
    } else if (key === "hideRecentOutOfStock" || key === "hideLastSyncOutOfStock") {
      state[key] = false;
    } else if (key === "customPrice") {
      state.minPrice = "";
      state.maxPrice = "";
    } else {
      state[key] = "all";
      enforceProductContextConstraints();
    }
    setFilterNotice("");
    syncControlsFromState();
    syncStateToUrl();
    fetchCurrentView();
  });

  els.shopSystemSelect.addEventListener("change", () => {
    state.shopSystemType = els.shopSystemSelect.value;
    setFilterNotice("");
    syncControlsFromState();
    syncStateToUrl();
    fetchShops(false);
  });

  els.shopSortSelect?.addEventListener("change", () => {
    state.shopSort = SHOP_SORT_OPTIONS.has(els.shopSortSelect.value) ? els.shopSortSelect.value : "default";
    setFilterNotice("");
    syncControlsFromState();
    syncStateToUrl();
    fetchShops(false);
  });

  els.shopOnlyInStockInput.addEventListener("change", () => {
    state.shopOnlyInStock = els.shopOnlyInStockInput.checked;
    setFilterNotice("");
    syncControlsFromState();
    syncStateToUrl();
    fetchShops(false, { allowAutoClean: true });
  });

  els.shopHasIntegrationCodeInput?.addEventListener("change", () => {
    state.shopHasIntegrationCode = els.shopHasIntegrationCodeInput.checked;
    setFilterNotice("");
    syncControlsFromState();
    syncStateToUrl();
    fetchShops(false, { allowAutoClean: true });
  });


  els.shopResetFiltersBtn.addEventListener("click", resetShopFilters);

  els.shopBrandTrigger?.addEventListener("click", () => {
    setShopBrandMenuOpen(els.shopBrandMenu.hidden);
  });

  els.shopBrandOptions?.addEventListener("change", (event) => {
    const input = event.target;
    if (!input || input.type !== "checkbox") return;
    const picked = Array.from(els.shopBrandOptions.querySelectorAll('input[type="checkbox"]:checked'), (item) => item.value);
    applyShopBrands(picked);
  });

  els.shopBrandClearBtn?.addEventListener("click", () => applyShopBrands([]));

  document.addEventListener("pointerdown", (event) => {
    if (!els.shopBrandPicker || els.shopBrandMenu.hidden) return;
    if (!els.shopBrandPicker.contains(event.target)) setShopBrandMenuOpen(false);
  });

  els.shopBrandPicker?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || els.shopBrandMenu.hidden) return;
    event.preventDefault();
    setShopBrandMenuOpen(false);
    els.shopBrandTrigger?.focus({ preventScroll: true });
  });

  els.shopBrandTrigger?.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setShopBrandMenuOpen(true);
    els.shopBrandOptions?.querySelector('input[type="checkbox"]:checked, input[type="checkbox"]')?.focus({ preventScroll: true });
  });

  els.sortSelect.addEventListener("change", () => {
    state.sort = SORT_OPTIONS.has(els.sortSelect.value) ? els.sortSelect.value : "relevance";
    syncControlsFromState();
    syncStateToUrl();
    fetchProducts(false, true, { preserveNotice: true });
  });

  function applyStockFilters() {
    state.hideRecentOutOfStock = els.hideRecentOutOfStockInput.checked;
    state.hideLastSyncOutOfStock = els.hideLastSyncOutOfStockInput.checked;
    setFilterNotice("");
    syncControlsFromState();
    syncStateToUrl();
    fetchProducts(false);
  }
  els.hideRecentOutOfStockInput.addEventListener("change", applyStockFilters);
  els.hideLastSyncOutOfStockInput.addEventListener("change", applyStockFilters);

  els.applyCustomPriceBtn?.addEventListener("click", applyCustomPriceFilter);
  [els.customMinPrice, els.customMaxPrice].forEach((input) => {
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        applyCustomPriceFilter();
      }
    });
  });

  const handleFilterChange = (event) => {
    const target = event.target;
    if (!target || target.tagName !== "SELECT") return;
    const key = target.dataset.filterKey;
    if (!key) return;
    state[key] = target.value;
    if (key === "price" && target.value !== "all") {
      state.minPrice = "";
      state.maxPrice = "";
    }
    const staticCleared = enforceProductContextConstraints();
    if (staticCleared.length > 0) {
      setFilterNotice(
        L(
          `已自动清除当前条件下不适用的筛选：${staticCleared.join("、")}`,
          `Cleared incompatible filters: ${staticCleared.join(", ")}`,
        ),
      );
    } else {
      setFilterNotice("");
    }
    syncControlsFromState();
    syncStateToUrl();
    fetchProducts(false, false, {
      cleanScope: key,
      carriedClearedLabels: staticCleared,
    });
  };

  els.primaryFilters.addEventListener("change", handleFilterChange);
  els.moreFiltersPanel.addEventListener("change", handleFilterChange);


  els.resetFiltersBtn.addEventListener("click", resetProductFilters);

  els.brandChips.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-group]");
    if (btn) selectProductGroup(btn.dataset.group || "all");
  });

  els.productList.addEventListener("click", (event) => {
    const toggleBtn = event.target.closest("[data-toggle-key]");
    if (toggleBtn) {
      const key = toggleBtn.dataset.toggleKey;
      if (window.prismPhone) return window.prismPhone.openOffers(key);
      if (state.expandedGroupKeys.has(key)) {
        state.expandedGroupKeys.delete(key);
      } else {
        state.expandedGroupKeys.add(key);
      }
      renderProductGroup(key);
      return;
    }

    const loadMoreOffersBtn = event.target.closest("[data-load-offers]");
    if (loadMoreOffersBtn) {
      const offerKey = loadMoreOffersBtn.dataset.loadOffers;
      if (offerKey) fetchFullOffersForGroup(offerKey);
      return;
    }

    const openShopBtn = event.target.closest("[data-open-shop]");
    if (openShopBtn) {
      openShopProfile(openShopBtn.dataset.openShop);
      return;
    }

    const favBtn = event.target.closest("[data-fav-product]");
    if (favBtn) {
      toggleProductFavorite(favBtn.dataset.favProduct);
      return;
    }

    const compareBtn = event.target.closest("[data-compare-product]");
    if (compareBtn) {
      toggleProductCompare(compareBtn.dataset.compareProduct);
    }
  });

  els.loadMoreBtn.addEventListener("click", () => {
    fetchProducts(true, false, { preserveNotice: true });
  });

  els.shopLoadMoreBtn.addEventListener("click", () => {
    fetchShops(true, { preserveNotice: true });
  });

  els.shopList.addEventListener("click", (event) => {
    const copyBtn = event.target.closest("[data-copy-text]");
    if (copyBtn) {
      const label = copyBtn.dataset.copyLabelI18n === "integrationCode"
        ? L("对接码", "integration code")
        : copyBtn.dataset.copyLabelI18n === "shopUrl"
          ? L("店铺网址", "shop URL")
          : copyBtn.dataset.copyLabel || L("内容", "content");
      copyTextWithFeedback(copyBtn.dataset.copyText, label);
      return;
    }
    const favBtn = event.target.closest("[data-fav-shop]");
    if (favBtn) {
      const shopObj = state.shopsData.find((s) => s.id === favBtn.dataset.favShop);
      if (shopObj) toggleShopFavorite(shopObj);
      return;
    }
    const btn = event.target.closest("[data-open-shop]");
    if (btn) openShopProfile(btn.dataset.openShop);
  });

  els.profileBody.addEventListener("click", (event) => {
    const copyBtn = event.target.closest("[data-copy-text]");
    if (copyBtn) {
      const label = copyBtn.dataset.copyLabelI18n === "integrationCode"
        ? L("对接码", "integration code")
        : copyBtn.dataset.copyLabelI18n === "shopUrl"
          ? L("店铺网址", "shop URL")
          : copyBtn.dataset.copyLabel || L("内容", "content");
      copyTextWithFeedback(copyBtn.dataset.copyText, label);
    }
  });

  document.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", closeShopProfile);
  });

  document.querySelectorAll("[data-close-workbench]").forEach((el) => {
    el.addEventListener("click", closeWorkbenchModal);
  });

  els.workbenchModal?.addEventListener("click", (event) => {
    const tabBtn = event.target.closest("[data-wb-tab]");
    if (tabBtn) {
      state.workbenchTab = tabBtn.dataset.wbTab === "favorites" ? "favorites" : "compare";
      renderWorkbenchBody();
      return;
    }

    const rmCompare = event.target.closest("[data-wb-remove-compare]");
    if (rmCompare) {
      toggleProductCompare(rmCompare.dataset.wbRemoveCompare);
      return;
    }

    const cmpFav = event.target.closest("[data-wb-compare-fav]");
    if (cmpFav) {
      toggleProductCompare(cmpFav.dataset.wbCompareFav);
      return;
    }

    const rmFavProd = event.target.closest("[data-wb-remove-fav-product]");
    if (rmFavProd) {
      toggleProductFavorite(rmFavProd.dataset.wbRemoveFavProduct);
      return;
    }

    const rmFavShop = event.target.closest("[data-wb-remove-fav-shop]");
    if (rmFavShop) {
      const target = state.favorites.shops.find((s) => s.id === rmFavShop.dataset.wbRemoveFavShop);
      if (target) toggleShopFavorite(target);
      return;
    }

    const openShop = event.target.closest("[data-wb-open-shop]");
    if (openShop) {
      closeWorkbenchModal();
      openShopProfile(openShop.dataset.wbOpenShop);
    }
  });

  window.addEventListener(
    "scroll",
    () => {
      if (els.backToTopBtn) {
        els.backToTopBtn.hidden = window.scrollY < 360;
      }
    },
    { passive: true },
  );

  els.backToTopBtn?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  els.viewLayoutSwitch?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-view-mode]");
    if (!btn) return;
    setViewMode(btn.dataset.viewMode);
  });

  document.addEventListener("keydown", (event) => {
    if (!els.profileModal.hidden) {
      if (trapModalFocus(els.profileModal, event)) return;
      if (event.key === "Escape") {
        closeShopProfile();
        return;
      }
    }
    if (!els.workbenchModal.hidden) {
      if (trapModalFocus(els.workbenchModal, event)) return;
      if (event.key === "Escape") {
        closeWorkbenchModal();
        return;
      }
    }
    const tag = document.activeElement?.tagName;
    if (
      event.key === "/" &&
      els.toolsView.hidden &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      tag !== "INPUT" &&
      tag !== "TEXTAREA" &&
      tag !== "SELECT" &&
      !document.activeElement?.isContentEditable
    ) {
      event.preventDefault();
      els.searchInput?.focus();
      els.searchInput?.select();
    }
  });

  window.addEventListener("popstate", () => {
    if (!els.profileModal.hidden) {
      state.profileTrigger = null;
      closeShopProfile();
    }
    if (!els.workbenchModal.hidden) {
      state.workbenchTrigger = null;
      closeWorkbenchModal();
    }
    renderedResults.product = renderedResults.shop = null;
    readStateFromUrl();
    syncControlsFromState();
    switchMode(state.mode, !els.toolsView.hidden);
    if (els.toolsView.hidden) loadInitialResults();
  });
}

readStateFromUrl();
applyViewMode(state.viewMode);
syncControlsFromState();
renderWorkbenchIndicators();
bindEvents();
switchMode(state.mode, !els.toolsView.hidden);
window.prismInitialViewReady = els.toolsView.hidden ? loadInitialResults() : Promise.resolve();

// 彩蛋只响应主动点击或空白处口令，不访问网络、不写存储、不播放声音。
const KUN_EGG_LINES = [
  "🐔 鸡哥上线：练习两年半，比价有一手。",
  "🏀 坤坤运球中：价格可以跳，预算不能超。",
  "🕶️ 小黑子，露出鸡脚了吧！先去店铺核实库存。",
  "👖 背带裤已就位，今天也要理性比价。",
  "🎤 唱、跳、rap、篮球，挑店还得看售后。",
  "🐣 真爱粉与小黑子都能进，钱包由自己守护。",
];
const KUN_EGG_LINES_EN = [
  "🐔 Kun Trainee online: 2.5 years of parity practice.",
  "🏀 Dribbling through deals: prices bounce, stay on budget.",
  "🕶️ Caught ya! Always verify live stock on the seller's page.",
  "👖 Suspenders ready — compare rationally today.",
  "🎤 Singing, dancing, rap & basketball — check warranty before buying.",
  "🐣 Fans & skeptics welcome alike; guard your own wallet.",
];
let kunEggIndex = 0;
let lastKunEggAt = 0;

/** 彩蛋只保留一个短暂动画，并限制连点，避免堆积装饰节点。 */
function triggerKunEgg(secret = false) {
  if (Date.now() - lastKunEggAt < 350) return;
  lastKunEggAt = Date.now();
  const lines = isEn() ? KUN_EGG_LINES_EN : KUN_EGG_LINES;
  showToast(
    secret
      ? L("🏀 IKUN 隐藏练习室已解锁！小黑子也欢迎围观。", "🏀 IKUN secret studio unlocked! Everyone is welcome to watch.")
      : lines[kunEggIndex++ % lines.length],
  );
  const button = document.querySelector("#kunEggBtn");
  button?.classList.remove("kun-bounce");
  if (button) {
    void button.offsetWidth;
    button.classList.add("kun-bounce");
  }
  document.dispatchEvent(new CustomEvent("kun-play", { detail: { secret } }));
}

document.querySelector("#kunEggBtn")?.addEventListener("click", () => triggerKunEgg());
let kunSecretBuffer = "";
let lastKunKeyAt = 0;
document.addEventListener("keydown", (event) => {
  const target = event.target;
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.isComposing ||
      target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || "") ||
      !els.profileModal.hidden || !els.workbenchModal.hidden) {
    kunSecretBuffer = "";
    return;
  }
  if (!/^[a-z]$/i.test(event.key)) {
    kunSecretBuffer = "";
    return;
  }
  if (Date.now() - lastKunKeyAt > 2000) kunSecretBuffer = "";
  lastKunKeyAt = Date.now();
  kunSecretBuffer = (kunSecretBuffer + event.key.toLowerCase()).slice(-4);
  if (kunSecretBuffer === "ikun") {
    triggerKunEgg(true);
    kunSecretBuffer = "";
  }
});


document.querySelector("#tabToolCount").textContent = els.toolsView.querySelectorAll(".tool-item").length;
/** 用户提交店铺：确认地址后由服务端规范化并去重。 */
(() => {
  const dialog = document.querySelector('#submitShopDialog');
  const open = document.querySelector('#submitShopBtn');
  const form = document.querySelector('#submitShopForm');
  const input = document.querySelector('#submitShopUrl');
  const kind = document.querySelector('#submitShopKind');
  const result = document.querySelector('#submitShopResult');
  const integrationCode = document.querySelector('#submitIntegrationCode');
  const next = document.querySelector('#submitShopNext');
  const back = document.querySelector('#confirmShopBack');
  const close = document.querySelector('#closeSubmitShop');
  const preview = document.querySelector('#previewShopNetwork');
  if (!dialog || !open || !form || !input || !kind || !result || !next || !back || !close || !preview) return;
  let confirmedUrl = ''; let submittedShopId = '';
  const reset = () => {
    confirmedUrl = ''; submittedShopId = ''; input.readOnly = false; input.hidden = false;
    back.hidden = true; next.hidden = false; next.textContent = L('确认', 'Submit'); result.textContent = ''; preview.hidden = true;
  };
  open.addEventListener('click', () => { form.reset(); reset(); dialog.showModal(); kind.focus(); });
  close.addEventListener('click', () => dialog.close());
  back.addEventListener('click', () => { reset(); input.focus(); });
  async function syncSubmittedShop() {
    preview.hidden = true; preview.disabled = true;
    result.textContent = L('正在通过你的网络读取源站商品…', 'Reading storefront listings via your browser...');
    try {
      const { syncShopFromBrowser } = await import('/browser-shop-preview.mjs?v=stock-bands');
      const { snapshot, result: saved } = await syncShopFromBrowser(submittedShopId, confirmedUrl);
      renderedResults.product = renderedResults.shop = null;
      result.textContent = L(
        `同步成功：${snapshot.name}，读取 ${snapshot.count} 件，已写入 ${saved.itemCount} 件收录商品。`,
        `Synced: ${snapshot.name}. Read ${snapshot.count} items, saved ${saved.itemCount} indexed products.`,
      );
    } catch (error) {
      result.textContent = L(
        `浏览器读取失败：${error instanceof Error ? error.message : '请稍后重试'}`,
        `Browser fetch failed: ${error instanceof Error ? error.message : 'please retry later'}`,
      );
      const link = document.createElement('a'); link.href = confirmedUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = L('打开源站店铺', 'Open Source Store');
      result.append(' ', link);
      preview.hidden = false;
      preview.textContent = L('重试同步', 'Retry Sync');
    }
    finally { preview.disabled = false; }
  }
  preview.addEventListener('click', syncSubmittedShop);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (next.disabled) return;
    try { const u = new URL(input.value.trim()); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error(); confirmedUrl = u.href; }
    catch { result.textContent = L('请输入有效的店铺网址', 'Please enter a valid shop URL'); return; }
    next.disabled = true; back.disabled = true; result.textContent = L('正在提交…', 'Submitting...');
    try {
      const response = await fetch('/api/shops/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shopUrl: confirmedUrl, shopKind: kind.value, integrationCode: integrationCode?.value.trim() || "" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || L('提交失败', 'Submission failed'));
      submittedShopId = data.shopId || '';
      next.hidden = true; back.hidden = true; preview.hidden = true;
      if (data.existing) { result.textContent = L('该店铺已收录，无需重复添加。', 'This shop is already indexed.'); return; }
      renderedResults.product = renderedResults.shop = null;
      if (state.mode === 'shop') fetchShops(false);
      if (data.shopKind === 'self_hosted') {
        if (data.feedStatus === 'verified') {
          result.textContent = L('已通过 bigejia.v1 校验，已同步 ' + data.itemCount + ' 件商品。', 'bigejia.v1 verified. Products synced: ' + data.itemCount);
        } else if (data.feedStatus === 'invalid') {
          result.textContent = L('已收录。报价源校验未通过，暂不同步商品。', 'Listed. Feed validation failed; no products synced.');
        } else {
          result.textContent = L('已收录，等待站方配置并验证 bigejia.v1 报价源。', 'Listed. Awaiting configuration and verification of a bigejia.v1 feed.');
        }
      } else if (submittedShopId && browserRefreshSupported(confirmedUrl)) {
        await syncSubmittedShop();
      } else if (data.feedStatus === 'configured') {
        result.textContent = L('已收录，等待服务器同步报价。', 'Listed. Awaiting server-side sync.');
      } else {
        result.textContent = L('店铺已收录，暂不支持自动同步。', 'Shop added. Automatic sync is not yet supported for this URL.');
      }
    } catch (error) { result.textContent = error instanceof Error ? error.message : L('提交失败，请稍后重试', 'Submission failed, please retry later'); }
    finally { next.disabled = false; back.disabled = false; }
  });
})();


// 用户网络读取并回传；服务端不因回传缺项删除原有报价。
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-browser-refresh]');
  if (!button || button.disabled) return;
  button.disabled = true;
  const label = button.textContent;
  button.textContent = L('读取中…', 'Loading...');
  try {
    const { syncShopFromBrowser } = await import('/browser-shop-preview.mjs?v=stock-bands');
    const { snapshot, result } = await syncShopFromBrowser(button.dataset.shopId, button.dataset.shopUrl);
    renderedResults.product = renderedResults.shop = null;
    const synced = result?.lastSyncedAt ? formatSyncTime(result.lastSyncedAt) : null;
    const syncNote = synced ? L(` · 最近同步 ${synced}`, ` · Last synced ${synced}`) : "";
    const container = button.closest('.offer-row, .shop-card, .ph-offer, .ph-card');
    if (!container) return;
    let status = container.querySelector('.browser-refresh-result');
    if (!status) { status = document.createElement('p'); status.className = 'browser-refresh-result'; status.setAttribute('role', 'status'); container.appendChild(status); }
    if (button.dataset.browserRefresh === 'offer') {
      const target = button.dataset.itemUrl || '';
      let key = '';
      try { key = decodeURIComponent(new URL(target).pathname.split('/').filter(Boolean).at(-1) || ''); } catch {}
      const item = snapshot.items.find(x => String(x.link || '') === target || (key && String(x.goods_key || '') === key));
      if (!item) status.textContent = L('本次未在源站找到该商品，请进入店铺核实。', 'Item not found on source store; visit the store to verify.');
      else {
        const { readShopApiStock, observedStockBand } = await import('/stock-observation.mjs');
        const { stockCount, stockStatus } = readShopApiStock(item.extend);
        const stockBand = observedStockBand(stockCount, stockStatus);
        const price = Number(item.price);
        const pricePart = Number.isFinite(price) ? `¥${price.toFixed(2)}` : L('价格未提供', 'Price N/A');
        const stockPart = stockBand === 'unknown' ? L('库存以店铺为准', 'Verify stock in store')
          : formatStockObservation(stockBand);
        status.textContent = L(
          `源站参考：${pricePart} · ${stockPart}（已同步）`,
          `Source ref: ${pricePart} · ${stockPart} (synced)`,
        ) + syncNote;
      }
    } else {
      status.textContent = L(
        `源站当前返回 ${snapshot.count} 件商品（已同步，具体库存请进入店铺核实）。`,
        `Source returned ${snapshot.count} items (synced; verify stock on seller site).`,
      ) + syncNote;
    }
  } catch (error) {
    showToast(L(
      `读取源站失败：${error instanceof Error ? error.message : '请稍后再试'}`,
      `Failed to fetch source store: ${error instanceof Error ? error.message : 'please retry'}`,
    ));
  }
  finally { button.disabled = false; button.textContent = button.dataset.browserRefresh === 'offer' ? L('↻ 刷新参考', '↻ Refresh') : label; }
});

// 同一浏览器 30 分钟内只计一次访问，跨北京时间日期仍计入新的一天。
(() => {
  const key='prism_last_visit_v1', now=Date.now(), day=Math.floor((now+8*3600000)/86400000);
  try { const previous=JSON.parse(localStorage.getItem(key) || 'null'); if (previous && previous.day===day && now>=previous.at && now-previous.at<1800000) return; } catch { /* storage unavailable: count normally */ }
  fetch('/api/visit',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:'{}'}).then(response=>{
    if (response.ok) try { localStorage.setItem(key,JSON.stringify({day,at:now})); } catch { /* browsing is unaffected */ }
  }).catch(()=>{});
})();

/** 首页内的开店引导；查看货源后保留当前步骤，方便返回继续。 */
(() => {
  const dialog = document.querySelector('#openStoreGuide');
  const trigger = document.querySelector('[data-open-store-guide]');
  if (!dialog || !trigger) return;
  const pages = [...dialog.querySelectorAll('[data-guide-page]')];
  const tabs = [...dialog.querySelectorAll('[data-guide-step]')];
  const back = dialog.querySelector('[data-guide-back]');
  const next = dialog.querySelector('[data-guide-next]');
  const floating = document.querySelector('#guideFloating');
  const shade = document.querySelector('#guideSpotlightShade');
  let step = 0, lastFocus = null, copiedState = false;
  function hideFloating() {
    floating.hidden = true; shade.hidden = true;
    els.shopControlsWrap.classList.remove('guide-spotlight');
    els.shopList.classList.remove('guide-spotlight');
    document.querySelector('.layout')?.classList.remove('guide-spotlight-parent');
  }
  function reopen(target) {
    hideFloating(); step = target; render(); dialog.showModal(); dialog.querySelector('[data-guide-close]').focus();
  }
  function renderFloatingCopy() {
    if (floating.hidden) return;
    if (copiedState) {
      floating.querySelector('strong').textContent = L('对接码已复制', 'Integration code copied');
      floating.querySelector('p').textContent = L('现在可以继续，在商家后台粘贴对接码。', 'Proceed to paste the code in your merchant dashboard.');
    } else {
      floating.querySelector('strong').textContent = L('已为你筛选有对接码的店铺', 'Filtered shops with integration codes');
      floating.querySelector('p').textContent = L('点击店铺名称旁的对接码复制，完成后继续下一步。', 'Click any code badge next to a shop name to copy, then continue.');
    }
  }
  function render() {
    pages.forEach((page, index) => { page.hidden = index !== step; });
    tabs.forEach((tab, index) => { if (index === step) tab.setAttribute('aria-current','step'); else tab.removeAttribute('aria-current'); });
    dialog.querySelector('#guideStepCount').textContent = `0${step + 1} / 03`;
    back.hidden = step === 0;
    next.textContent = step === pages.length - 1 ? L('完成', 'Done') : L('下一步 →', 'Next →');
    dialog.querySelector('#guideContent').scrollTop = 0;
  }
  trigger.addEventListener('click', event => { event.preventDefault(); hideFloating(); lastFocus = document.activeElement; render(); dialog.showModal(); dialog.querySelector('[data-guide-close]').focus(); });
  dialog.querySelector('[data-guide-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (lastFocus instanceof HTMLElement) lastFocus.focus({preventScroll:true}); });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  tabs.forEach(tab => tab.addEventListener('click', () => { step = Number(tab.dataset.guideStep); render(); }));
  back.addEventListener('click', () => { step = Math.max(0,step - 1); render(); });
  next.addEventListener('click', () => { if (step === pages.length - 1) { dialog.close(); step = 0; } else { step++; render(); } });
  dialog.querySelector('[data-guide-find]').addEventListener('click', () => {
    dialog.close(); state.q = ''; state.searchDraft = ''; els.searchInput.value = '';
    state.shopSystemType = 'all'; state.shopOnlyInStock = false; state.shopHasIntegrationCode = true;
    copiedState = false;
    switchMode('shop'); syncControlsFromState(); syncStateToUrl(); fetchShops(false, { allowAutoClean:true });
    shade.hidden = false; floating.hidden = false;
    renderFloatingCopy();
    document.querySelector('.layout')?.classList.add('guide-spotlight-parent');
    els.shopControlsWrap.classList.add('guide-spotlight'); els.shopList.classList.add('guide-spotlight');
    (window.prismPhone ? els.shopList : els.shopControlsWrap).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',block:'start'});
  });
  floating.querySelector('[data-guide-float-close]').addEventListener('click', hideFloating);
  floating.querySelector('[data-guide-float-back]').addEventListener('click', () => reopen(1));
  floating.querySelector('[data-guide-float-next]').addEventListener('click', () => reopen(2));
  document.addEventListener('integration-code-copied', () => {
    if (floating.hidden) return;
    copiedState = true;
    renderFloatingCopy();
    floating.querySelector('[data-guide-float-next]').focus({preventScroll:true});
  });
  window.addEventListener('prism:langchange', () => {
    render();
    renderFloatingCopy();
  });
})();

window.addEventListener("prism:langchange", () => {
  if (els.searchInput) {
    els.searchInput.placeholder =
      state.mode === "shop"
        ? L("搜索店铺、类别或网址…", "Search shops or URLs…")
        : L("搜索 ChatGPT Plus、Claude Pro、Codex、美区，或输入店铺名称…", "Search ChatGPT Plus, Claude Pro, Codex, US region, or shop name...");
  }
  syncDocumentTitle();
  renderWorkbenchIndicators();
  renderHotQueries();
  syncControlsFromState();
  if (state.mode === "shop") {
    renderShopSystemControls();
    renderShopBrandOptions();
    if (state.shopsData.length > 0 || !els.shopEmpty.hidden) renderShops(false);
  } else {
    renderFilterControls();
    renderBrandChips();
    renderOfficialPriceAnchor();
    if (state.allItems.length > 0 || !els.productEmpty.hidden) renderProducts(false);
  }
  updateResultStatus();
  if (!els.workbenchModal.hidden) renderWorkbenchBody();
  if (!els.profileModal.hidden && state.activeProfileShopId) openShopProfile(state.activeProfileShopId);
  refreshPublicSettings();
});
