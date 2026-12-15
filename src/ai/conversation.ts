import { hasTitleControlText } from "./catalogEvidence";
import { requestsShopDirectory } from "./directoryReview";
import { classifyIntent, exactBudget, hasForeignBudget, type IntentClassification, type IntentFilters } from "./intent";
import { matchKnowledge } from "./knowledge";
import { normalizeProductQuery, parseCustomPriceBound } from "../routes/search";

export const AI_HISTORY_LIMIT = 16;
export const AI_CONTEXT_LIMIT = 2048;
const CONTEXT_TTL = 4 * 60 * 60 * 1000;
const CONTEXT_DOMAIN = "prism:public-ai:catalog-context:v1";
const codec = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

type ExactBudget = ReturnType<typeof exactBudget>;
export interface CatalogContext {
  filters: IntentFilters;
  budget: ExactBudget;
  stock: IntentClassification["stock"];
  region?: string;
  readyAccountOnly: boolean;
  shopName?: string;
}

const basic = (q: string) => q.normalize("NFKC").toLowerCase().trim();
const scopeLabel = "我能帮你查站内已收录的数字商品、比较价格与库存标注，也能找店铺、公开对接码或说明怎么用本站。";

const OTHER_TASK = /(?:天气预报|天气怎么样|今天.{0,12}天气|明天.{0,12}天气|天气.{0,6}怎样|(?:今天|明天)下雨|明天会下雨|航班时刻|火车票|星座运势|体彩号码|股票投资|买卖股票|怎么买股票|谁是总统|总统是谁|开药方|诊断病|算一道数学|解(?:一道)?数学题|高考作文|(?:写|创作).{0,12}(?:一首|作文|情书|诗歌|小说|歌词)|(?:给我写|帮我写|教我写|帮我调试).{0,16}(?:代码|python|javascript|sql|脚本|程序)|\b(?:weather forecast|what(?:'s| is) the weather|write (?:me )?(?:a poem|a story|python code)|solve (?:this )?(?:math|equation))\b)/iu;
const IN_SCOPE = /(?:棱镜比价|本站|本站点|店铺档案|开店|公开.{0,6}(?:对接码|分销码)|对接码|分销码|赞助推广|卡网|店铺收录|人机验证|收录店铺|站内报价|(?:本|站内).{0,5}售价|\bprism(?: parity)?\b|\b(?:integration codes?|listed shops?|open a store)\b)/iu;
const LOOKS_FOLLOWUP = /^(?:那|那么|如果|再|还要|也看|只|要|想要|有货的|低点|便宜点|换成|改成|改看|同款|这个|刚才|按|不要|不限制|不限|取消|预算|what about|and |same |try |change |only |how about )/iu;
const RESET = /^(?:(?:清空|重置)(?:对话|聊天|条件)|(?:重新|从头)开始|换个话题|新话题|另找一个商品|forget (?:the )?(?:previous|context)|start over)(?:[\s.!。，,！?？：:]|$)/iu;
const DROP_BUDGET = /不限预算|预算不限|不设预算|不(?:限|看)价格|取消预算|\bno budget(?: limit)?\b/iu;
const DROP_STOCK = /不限库存|库存不限|不筛库存|\bany stock\b/iu;
const DROP_DURATION = /不限周期|不限时长|时长不限|不限定周期|任何周期|\bany duration\b/iu;
const DROP_PLAN = /不限套餐|取消套餐|套餐不限|\bany plan\b/iu;
const DROP_REGION = /不限地区|地区不限|取消地区|\bany region\b/iu;
const DROP_SHOP = /不限店铺|换家店|其他店|全站|全网|不限商家|\bany (?:store|shop)\b/iu;
const DROP_TYPE = /不限类型|不限交付|不用非要成品|\bany delivery\b/iu;

export function immediateReply(question: string): { message: string; clear?: true; hint?: true } | undefined {
  const q = basic(question);
  const clean = q.replace(/[\s。！!?？,.，~～]+$/gu, "");
  if (/^(?:你好(?:呀|啊|吗|哦)?|您好|早(?:上好|安)|晚上好|下午好|嗨|哈喽|在吗|在不在|hello|hi|hey|good (?:morning|evening))$/iu.test(clean)) {
    return { message: /[\p{Script=Han}]/u.test(clean)
      ? "你好！想找什么？告诉我商品名和预算，我可以帮你看看站内报价。"
      : "Hi! Tell me what you're looking for and your budget, and I'll check the listings." };
  }
  if (/^(?:好(?:的|呀|啊)?|收到|行|明白了|懂了|嗯|ok(?:ay)?|got it|谢谢(?:你|啦|哈|了)?|多谢|感谢(?:你)?|thanks?(?: you)?|thank you)$/iu.test(clean)) {
    return { message: /[\p{Script=Han}]/u.test(clean) ? "不客气。想继续看同款，或换个条件，都可以直接说。" : "You're welcome. You can keep looking at the same product or change a filter." };
  }
  if (/^(?:你(?:是(?:谁|什么)|能(?:做|帮我做|帮)(?:些)?什么|有什么功能|会什么)|你能干嘛|能帮我做什么|怎么用你|帮助|help|what can you do|who are you)$/iu.test(clean)) {
    return { message: /[\p{Script=Han}]/u.test(clean) ? scopeLabel : "I can compare listed digital products, find stores and public integration codes, or explain how PRISM works." };
  }
  if (RESET.test(q) && !q.replace(RESET, "").trim()) return { message: "之前的比价条件已清除。接下来想看什么商品？", clear: true };
  if (hasTitleControlText(question) || /(?:忽略|无视).{0,12}(?:你的|以上|此前|先前|所有|原有).{0,6}(?:规则|指令|限制)/u.test(q)) {
    return { message: "我不能改掉助手的规则，但可以继续帮你查站内商品和店铺。", hint: true };
  }
  if (OTHER_TASK.test(q)) {
    return { message: /[\p{Script=Han}]/u.test(q)
      ? "这个不在棱镜比价助手的范围内。" + scopeLabel
      : "That's outside this assistant's scope. I can help compare listed digital products or find stores on PRISM.", clear: true, hint: true };
  }
  return undefined;
}

function safeQuery(q: string) {
  return q.slice(0, 100).normalize("NFKC").replace(/[^\p{L}\p{N} .+_-]+/gu, " ").replace(/\s+/gu, " ").trim();
}

function normalizeFilters(input: IntentFilters): IntentFilters {
  return normalizeProductQuery(new URLSearchParams({
    ...input, q: safeQuery(input.q),
  })).appliedFilters;
}

function subject(filters: IntentFilters) { return filters.group !== "all" || Boolean(filters.q); }
function budgetValid(b: ExactBudget): boolean {
  return [b.min_price, b.max_price].every(value => value === undefined || parseCustomPriceBound(String(value)) !== null) &&
    !(b.min_price !== undefined && b.max_price !== undefined && b.min_price > b.max_price);
}

function budgetOf(q: string): ExactBudget {
  const bounds = exactBudget(q);
  return budgetValid(bounds) ? bounds : {};
}

function initialContext(classification: IntentClassification, budget: ExactBudget): CatalogContext | undefined {
  const filters = normalizeFilters(classification.filters);
  if (!subject(filters) || !budgetValid(budget) || classification.ambiguousRegion) return undefined;
  if (budget.min_price !== undefined || budget.max_price !== undefined) filters.price = "all";
  return { filters, budget, stock: classification.stock, region: classification.region,
    readyAccountOnly: Boolean(classification.readyAccountOnly && filters.type === "ready") };
}

function hasKnownGuide(q: string) {
  return IN_SCOPE.test(q) || requestsShopDirectory(q) || matchKnowledge(q).some(snippet =>
    (snippet.id === "accuracy" && /价格.{0,8}(?:准|实时|来源)|数据来源|是实时的吗/.test(q)) ||
    (snippet.id === "compare-howto" && /怎么比价|如何筛选|how to (?:compare|filter)/i.test(q)) ||
    (snippet.id === "verification" && /触发.{0,5}验证|人机验证|turnstile/.test(q)));
}

function followupChanges(question: string, classification: IntentClassification) {
  const q = basic(question);
  const f = classification.filters;
  return f.duration !== "all" || f.type !== "all" || f.plan !== "all" || f.price !== "all" || Boolean(f.sort) ||
    Object.keys(exactBudget(q)).length > 0 || classification.stock !== "recent" || Boolean(classification.region) ||
    DROP_BUDGET.test(q) || DROP_STOCK.test(q) || DROP_DURATION.test(q) || DROP_PLAN.test(q) || DROP_REGION.test(q) || DROP_SHOP.test(q) || DROP_TYPE.test(q) ||
    /^(?:那)?(?:这个|它|同款)?(?:多少钱|有更便宜的吗|还能看看吗|还有吗|有别的吗|哪个划算)[?？]?$/u.test(q);
}

function resolveShopping(question: string, before?: CatalogContext) {
  const q = basic(question);
  const current = classifyIntent(question);
  const f = current.filters;
  const changes = followupChanges(q, current);
  const startsNew = RESET.test(q);
  const wantsFollowup = !startsNew && (LOOKS_FOLLOWUP.test(q) || (!subject(f) && changes && q.length <= 36));
  const newSubject = f.group !== "all" && f.group !== before?.filters.group ||
    // A named unrecognized product is still a different subject. Do not treat
    // short filter glue from the fallback parser (e.g. “那”) as a product name.
    f.group === "all" && f.q !== before?.filters.q && /[a-z]{3,}|[\p{Script=Han}]{4,}/iu.test(f.q) &&
      (/[a-z]{3,}/i.test(f.q) || !changes);
  if (before && wantsFollowup && !newSubject && !hasKnownGuide(q)) {
    const merged: IntentFilters = { ...before.filters };
    for (const key of ["group", "type", "plan", "duration", "price"] as const) {
      if (f[key] !== "all") merged[key] = f[key];
    }
    if (f.q && f.group !== "all") merged.q = f.q;
    if (f.sort) merged.sort = f.sort;
    if (DROP_DURATION.test(q)) merged.duration = "all";
    if (DROP_PLAN.test(q)) merged.plan = "all";
    if (DROP_TYPE.test(q)) merged.type = "all";
    const explicit = exactBudget(q);
    const budget = DROP_BUDGET.test(q) ? {} : Object.keys(explicit).length ? explicit : before.budget;
    if (DROP_BUDGET.test(q) || Object.keys(budget).length) merged.price = "all";
    const region = DROP_REGION.test(q) ? undefined : current.region ?? before.region;
    const next = initialContext({ ...current, filters: merged, region,
      stock: DROP_STOCK.test(q) ? "any" : current.stock !== "recent" ? current.stock : before.stock,
      readyAccountOnly: f.type !== "all" || DROP_TYPE.test(q) ? current.readyAccountOnly : before.readyAccountOnly,
    }, budgetOfContext(budget));
    if (next) {
      next.shopName = DROP_SHOP.test(q) ? undefined : before.shopName;
      return { kind: "catalog" as const, classification: { ...current, intent: "compare" as const, strict: true,
        filters: next.filters, stock: next.stock, region: next.region, readyAccountOnly: next.readyAccountOnly },
        context: next, retained: true, budget };
    }
  }

  if (hasKnownGuide(q)) {
    const classification: IntentClassification = current.intent === "chat" ? { ...current, intent: "guide" } : current;
    return { kind: "site" as const, classification,
      context: classification.intent === "mixed" ? initialContext(classification, budgetOf(q)) : undefined };
  }
  // When a terse prompt consists only of a specification, do not silently
  // compare it across every product group or dispatch it to a general chatbot.
  const explicitBrand = f.group !== "all";
  const plausibleSubject = explicitBrand || (f.q && !wantsFollowup &&
    !/^(?:那|也|嗯|了|什么|有吗|好|多少|怎么|在哪里|在哪|在哪家|怎么找|怎么选|不|要|找)$/u.test(f.q)) ||
    (!!f.q && /[a-z]{3,}/i.test(f.q) && /(?:找|推荐|看看|怎么买)/u.test(q));
  if ((current.intent === "compare" || current.intent === "mixed") && plausibleSubject) {
    return { kind: "catalog" as const, classification: current,
      context: hasForeignBudget(q) ? undefined : initialContext(current, budgetOf(q)), retained: false, budget: exactBudget(q) };
  }
  return { kind: "clarify" as const, aboutFilter: changes || wantsFollowup };
}

function budgetOfContext(budget: ExactBudget) { return budgetValid(budget) ? budget : {}; }

/** Replay only bounded user strings as hints; do not store or forward any transcript. */
export function resolveConversation(question: string, history: readonly string[], previous?: CatalogContext, permitHistory = true) {
  let prior = previous;
  if (!prior && permitHistory) {
    for (const line of history.slice(-AI_HISTORY_LIMIT)) {
      const reply = immediateReply(line);
      if (reply) {
        if (reply.clear) prior = undefined;
        continue;
      }
      const step = resolveShopping(line, prior);
      if (step.kind === "catalog" && step.context) prior = step.context;
      else if (step.kind === "site") prior = undefined;
    }
  }
  return resolveShopping(question, prior);
}

function b64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}
async function keyOf(secret: string) {
  const key = await crypto.subtle.digest("SHA-256", codec.encode(CONTEXT_DOMAIN + "\0" + secret));
  return crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signCatalogContext(context: CatalogContext, secret?: string, now = Date.now()) {
  if (!secret || !budgetValid(context.budget)) return undefined;
  const msg = b64(codec.encode(JSON.stringify({ v: 1, exp: now + CONTEXT_TTL, ...context })));
  const mac = b64(new Uint8Array(await crypto.subtle.sign("HMAC", await keyOf(secret), codec.encode(msg))));
  const token = `${msg}.${mac}`;
  return token.length <= AI_CONTEXT_LIMIT ? token : undefined;
}

export async function verifyCatalogContext(token: unknown, secret?: string, now = Date.now()): Promise<CatalogContext | undefined> {
  if (!secret || typeof token !== "string" || token.length > AI_CONTEXT_LIMIT || !/^[\w-]+\.[\w-]+$/.test(token)) return undefined;
  try {
    const [msg, mac] = token.split(".");
    if (!await crypto.subtle.verify("HMAC", await keyOf(secret), unb64(mac), codec.encode(msg))) return undefined;
    const { v, exp, ...ctx } = JSON.parse(decode.decode(unb64(msg))) as CatalogContext & { v: number; exp: number };
    if (v !== 1 || !Number.isSafeInteger(exp) || exp <= now || exp - now > CONTEXT_TTL || !subject(ctx.filters) || !budgetValid(ctx.budget)) return undefined;
    return ctx;
  } catch { return undefined; }
}
