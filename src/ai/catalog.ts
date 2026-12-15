import { titlePeriodMarkers } from "./catalogEvidence";
import { observedStockBand } from "../../public/stock-observation.mjs";
import { extractWarrantyText } from "../collector/etl/cleaner";
import { hideTelegramContacts } from "../collector/shopPresentation";
import { PLAN_SQL_EXPR, TYPE_SQL_EXPR } from "../routes/productStats";
import {
  buildPriceRangeFilter, buildProductRelevanceOrder, normalizeProductQuery, parseCustomPriceBound,
  searchTerms, type AppliedProductFilters,
} from "../routes/search";

// 仅这些服务端表达式可以出现在 SQL 中。模型输入全部作为值绑定。
const BUCKETS = {
  product: "o.group_key", offer: "o.id", shop: "o.shop_id", brand: "o.brand_group",
  plan: PLAN_SQL_EXPR, duration: "o.attr_duration", type: TYPE_SQL_EXPR, overall: "'overall'",
} as const;
export const GROUPINGS = Object.keys(BUCKETS);
export const STOCK_FILTERS = ["recent", "available", "out", "unknown", "any"] as const;
type Grouping = keyof typeof BUCKETS;
type StockFilter = (typeof STOCK_FILTERS)[number];

const SYNCED = "NULLIF(MAX(COALESCE(o.last_observed_at,''), COALESCE(s.last_full_sync_at,'')), '')";
export const AVAILABLE_SQL = "(o.stock_count > 0 OR (o.stock_count IS NULL AND o.stock_status IN ('reported_sufficient','normal','low')))";
const PAGE_SIZE = 10;
const REGION_CODES = new Set(["us", "jp", "hk", "tw", "uk", "tr", "ph"]);
/** Exact synonyms for one term; distinct required terms are still intersected. */
const TERMS: Readonly<Record<string, readonly string[]>> = {
  "gpt-4o": ["gpt-4o", "gpt4o", "gpt 4o"],
  "gpt-4": ["gpt-4", "gpt4", "gpt 4"],
  "gpt-5": ["gpt-5", "gpt5", "gpt 5"],
  supergrok: ["supergrok", "super grok", "超级grok", "超级 grok"],
  netflix: ["netflix", "奈飞", "网飞"],
  gmail: ["gmail", "谷歌邮箱"],
  office365: ["office365", "office 365", "microsoft 365", "microsoft365", "微软365"],
  "独享": ["独享", "独立账号", "独立帐号", "dedicated account"],
  "拼车": ["拼车", "车位", "共享账号", "共享帐号", "合租"],
  "学生认证": ["学生认证", "学生验证", "student verification"],
};
export function hasCatalogTermAlternatives(q: string): boolean {
  return searchTerms(q).some(term => Object.hasOwn(TERMS, term));
}

interface OfferQuery {
  filters: AppliedProductFilters;
  grouping: Grouping;
  stock: StockFilter;
  shopId: string;
  shopName: string;
  region: string;
  readyAccountOnly: boolean;
  min: number | null;
  max: number | null;
  hours?: number;
  page: number;
}

export class CatalogInputError extends Error {}

function textArg(value: unknown): string {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > 120) throw new CatalogInputError("筛选词应为 120 字以内的字符串");
  return value.trim();
}

function bound(value: unknown): number | null {
  if (value == null) return null;
  const n = typeof value === "number" ? parseCustomPriceBound(String(value)) : null;
  if (n === null) throw new CatalogInputError("价格应为非负数字，单位为元");
  return n;
}

/** 拒绝无效筛选，避免把未知条件静默解释成全站查询。 */
function parseQuery(args: Record<string, unknown>): OfferQuery {
  const allowed = ["q", "group", "type", "plan", "duration", "price", "sort", "group_by", "stock", "page",
    "shop_id", "shop_name", "region", "ready_account_only", "synced_within_hours", "min_price", "max_price", "hide_recent_out_of_stock"];
  if (Object.keys(args).some(key => !allowed.includes(key))) throw new CatalogInputError("存在不支持的查询字段，请按工具定义重试");
  const grouping = textArg(args.group_by) || "product";
  if (!Object.hasOwn(BUCKETS, grouping)) throw new CatalogInputError("不支持该分组方式");
  if (args.hide_recent_out_of_stock != null && typeof args.hide_recent_out_of_stock !== "boolean") {
    throw new CatalogInputError("缺货筛选应为布尔值");
  }
  const stock = textArg(args.stock) || (args.hide_recent_out_of_stock === false ? "any" : "recent");
  if (!STOCK_FILTERS.some(value => value === stock)) throw new CatalogInputError("库存条件无效");
  const page = args.page ?? 1;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 30) {
    throw new CatalogInputError("页码应为 1 至 30 的整数");
  }
  const hours = args.synced_within_hours;
  if (hours !== undefined && (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > 720)) {
    throw new CatalogInputError("同步时间范围应为 1 至 720 个小时");
  }
  const params = new URLSearchParams();
  const keys = ["group", "type", "plan", "duration", "price", "sort"] as const;
  for (const key of ["q", ...keys]) params.set(key, textArg(args[key]));
  const filters = normalizeProductQuery(params).appliedFilters;
  const terms = filters.q.split(/\s+/);
  if (terms.length > 6 || terms.some(word => word.length > 80)) {
    throw new CatalogInputError("请将关键词精简至 6 个以内，每个不超过 80 字");
  }
  for (const key of keys) {
    const requested = params.get(key);
    if (requested && requested !== "all" && (filters[key] === "all" || (key === "sort" && requested !== filters.sort))) {
      throw new CatalogInputError(`筛选条件 ${key} 无效或与其他条件不兼容，请检查后重试`);
    }
  }
  const min = bound(args.min_price);
  const max = bound(args.max_price);
  if (min !== null && max !== null && min > max) throw new CatalogInputError("最低价不能高于最高价");
  if ((min !== null || max !== null) && filters.price !== "all") throw new CatalogInputError("精确价格与价格分档请只选一种");
  const region = textArg(args.region);
  if (region && !REGION_CODES.has(region)) throw new CatalogInputError("商品地区无效");
  if (args.ready_account_only !== undefined && (typeof args.ready_account_only !== "boolean" ||
      (args.ready_account_only && filters.type !== "ready"))) {
    throw new CatalogInputError("仅查成品账号须选成品账号交付类型");
  }
  return {
    region, readyAccountOnly: args.ready_account_only === true, filters, grouping: grouping as Grouping, stock: stock as StockFilter, page, hours, min, max,
    shopId: textArg(args.shop_id), shopName: textArg(args.shop_name),
  };
}

interface ResultRow {
  raw_title?: string;
  bucket: string;
  total: number;
  offer_count: number;
  shop_count: number;
  product_count: number;
  min_price: number;
  max_price: number;
  avg_price: number;
  display_name: string;
  brand_group: string;
  shop_id: string;
  lead_shop_name: string;
  shop_url: string;
  item_url: string;
  delivery: string;
  plan: string;
  duration: string;
  warranty: string;
  newest: string | null;
  synced_at: string | null;
  stock_count: number | null;
  stock_status: string;
}

/**
 * 先匹配单条报价，再计算各组统计和最低价所在行。价格相同按报价 ID 稳定选择，
 * 避免把其他店的库存、商品链接或套餐附到当前价格。分页只作用于最终分组。
 */
/** Internal only; the model/HTTP user cannot set the pool size or construct SQL. */
export async function queryOffers(db: D1Database, args: Record<string, unknown>, now = Date.now(),
  options?: { review: true; titleNeedle: string }) {
  const query = parseQuery(args);
  const { filters, grouping, stock, shopId, shopName, region, readyAccountOnly, min, max, hours, page } = query;
  const where = ["s.last_closed_at IS NULL"];
  const values: Array<string | number> = [];
  function add(sql: string, ...params: Array<string | number>) {
    where.push(sql);
    values.push(...params);
  }
  if (shopId) add("o.shop_id = ?", shopId);
  if (shopName) add("s.shop_name = ? COLLATE NOCASE", shopName);
  if (region) add("o.attr_region = ?", region);
  if (filters.group !== "all") add("o.brand_group = ?", filters.group);
  if (filters.type !== "all") add(`(${TYPE_SQL_EXPR}) = ?`, filters.type);
  if (readyAccountOnly && !options?.review) {
    // The ready ETL bucket also contains seats. Exclude explicit sharing,
    // but do not equate the absence of a sharing label with exclusivity.
    const title = ["不拼车", "非拼车", "不共享", "非共享", "非合租", "non-shared", "not shared"].reduce(
      (expr, phrase) => `REPLACE(${expr}, '${phrase}', '')`, "LOWER(o.raw_name || ' ' || o.clean_name)",
    );
    const sharedLabels = ["拼车", "车位", "合租", "共享", "共用", "席位", "shared account", "shared seat"];
    add("NOT (" + sharedLabels.map(() => `INSTR(${title}, ?) > 0`).join(" OR ") + ")", ...sharedLabels);
  }
  if (filters.plan !== "all") add(`(${PLAN_SQL_EXPR}) = ?`, filters.plan);
  if (filters.duration !== "all") {
    // Imported duration may be absent even with an explicit seller title, or may
    // describe elapsed time. Review accepts this wider pool, then enforces evidence.
    const markers = options?.review ? titlePeriodMarkers(filters.duration) : [];
    if (markers?.length) {
      add(`(o.attr_duration = ? OR EXISTS (SELECT 1 FROM json_each(?) m WHERE INSTR(LOWER(o.raw_name), m.value) > 0))`,
        filters.duration, JSON.stringify(markers));
    } else add("o.attr_duration = ?", filters.duration);
  }
  if (min !== null) add("o.price >= ?", min);
  if (max !== null) add("o.price <= ?", max);
  const band = buildPriceRangeFilter(filters.price, "o.price");
  if (band.clause) add(band.clause, ...band.params);
  for (const term of searchTerms(filters.q)) {
    const alternatives = Object.hasOwn(TERMS, term) ? TERMS[term] : [term];
    const field = "LOWER(o.clean_name || ' ' || o.raw_name || ' ' || o.shop_category || ' ' || s.shop_name)";
    if (["gpt-4", "gpt-4o", "gpt-5"].includes(term)) {
      // Exact model suffix: gpt-4o is not gpt-4, but “GPT4月卡” is.
      const match = `INSTR(${field}, ?)`;
      const pattern = `(${match} > 0 AND SUBSTR(${field}, ${match} + ?, 1) NOT GLOB '[a-z0-9]')`;
      add("(" + alternatives.map(() => pattern).join(" OR ") + ")", ...alternatives.flatMap(alt => [alt, alt, alt.length]));
    } else {
      add("(" + alternatives.map(() => `INSTR(${field}, ?) > 0`).join(" OR ") + ")", ...alternatives);
    }
  }
  const cutoff = (n: number) => new Date(now - n * 3600000).toISOString();
  if (hours) add(`${SYNCED} >= ?`, cutoff(hours));
  if (stock === "recent") add(`(o.stock_count = 0 AND ${SYNCED} >= ?) IS NOT TRUE`, cutoff(24));
  if (stock === "available") add(AVAILABLE_SQL);
  if (stock === "unknown") add(`o.stock_count IS NULL AND ${AVAILABLE_SQL} IS NOT TRUE`);
  if (stock === "out") add("o.stock_count = 0");

  const relevance = buildProductRelevanceOrder(filters.q);
  const useRelevance = filters.sort === "relevance" && grouping === "product";
  const order = filters.sort === "updated-desc" ? "ORDER BY newest DESC, min_price, bucket"
    : useRelevance ? relevance.orderSql : "ORDER BY min_price, shop_count DESC, bucket";
  const review = options?.review === true;
  const withOriginalTitles = review || readyAccountOnly;
  const needle = options?.titleNeedle.normalize("NFKC").toLowerCase().trim().slice(0, 40) || "";
  // The cheapest window may all be mislabeled. Sample across term, price rank,
  // and a query-derived literal title token without inventing product aliases.
  const selection = review ? `,
    ordered AS (
      SELECT *, ROW_NUMBER() OVER (${order}) AS review_rank,
        COUNT(*) OVER () AS total FROM leads
    ), stratified AS (
      SELECT *, NTILE(10) OVER (ORDER BY review_rank) AS stratum,
        ROW_NUMBER() OVER (PARTITION BY duration ORDER BY review_rank) AS term_rank,
        CASE WHEN ? = '' THEN 0 ELSE INSTR(LOWER(raw_title), ?) END AS literal_hit
      FROM ordered
    ), sampled AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY stratum ORDER BY review_rank) AS stratum_rank,
        ROW_NUMBER() OVER (PARTITION BY literal_hit > 0 ORDER BY review_rank) AS evidence_rank
      FROM stratified
    )
    SELECT * FROM sampled
    WHERE review_rank <= 22 OR (duration != '' AND term_rank <= 3)
      OR (literal_hit > 0 AND evidence_rank <= 12) OR stratum_rank <= 2
    ORDER BY review_rank LIMIT 72
  ` : `SELECT *, COUNT(*) OVER () AS total FROM leads ${order} LIMIT ? OFFSET ?`;
  const { results } = await db.prepare(`
    WITH ranked AS (
      SELECT o.rowid AS rid, o.group_key, o.shop_id, o.price, ${SYNCED} AS synced,
        ${BUCKETS[grouping]} AS bucket,
        ROW_NUMBER() OVER (PARTITION BY ${BUCKETS[grouping]} ORDER BY o.price, o.id) AS pos
      FROM offers o JOIN shops s ON s.id = o.shop_id
      WHERE ${where.join(" AND ")}
    ), stats AS (
      SELECT bucket, COUNT(*) AS offer_count, COUNT(DISTINCT shop_id) AS shop_count,
        COUNT(DISTINCT group_key) AS product_count, MIN(price) AS min_price, MAX(price) AS max_price,
        ROUND(AVG(price), 2) AS avg_price, MAX(synced) AS newest, MAX(CASE WHEN pos=1 THEN rid END) AS lead
      FROM ranked GROUP BY bucket
    ), leads AS (
      SELECT a.*, o.group_key, o.clean_name AS display_name, o.brand_group, o.shop_category,
        ${withOriginalTitles ? "o.raw_name AS raw_title," : ""}
        o.shop_id, s.shop_name AS lead_shop_name, s.shop_url, o.item_url,
        ${TYPE_SQL_EXPR} AS delivery, ${PLAN_SQL_EXPR} AS plan, o.attr_duration AS duration,
        o.attr_warranty AS warranty, ${SYNCED} AS synced_at, o.stock_count, o.stock_status
      FROM stats a JOIN offers o ON o.rowid = a.lead JOIN shops s ON s.id = o.shop_id
    )
    ${selection}
  `).bind(...values, ...(useRelevance ? relevance.params : []),
    ...(review ? [needle, needle] : [PAGE_SIZE, (page - 1) * PAGE_SIZE])).all<ResultRow>();

  const total = results[0]?.total ?? 0;
  if (!results.length && page > 1) throw new CatalogInputError("此页没有结果，请回到前一页");
  const rows = results.map(row => ({
    bucket: grouping === "shop" ? hideTelegramContacts(row.lead_shop_name) :
      grouping === "product" || grouping === "offer" ? undefined : row.bucket || "未标注",
    name: hideTelegramContacts(row.display_name).slice(0, 240), group: row.brand_group,
    shopId: row.shop_id, shopName: hideTelegramContacts(row.lead_shop_name), shopUrl: row.shop_url, itemUrl: row.item_url,
    type: row.delivery, plan: row.plan, duration: row.duration,
    warranty: hideTelegramContacts(extractWarrantyText(row.display_name) || row.warranty).slice(0, 120),
    minPrice: row.min_price, maxPrice: row.max_price, avgPrice: row.avg_price,
    shopCount: row.shop_count, productCount: row.product_count, offerCount: row.offer_count,
    stockStatus: observedStockBand(row.stock_count, row.stock_status), lastSyncedAt: row.synced_at, latestGroupSync: row.newest,
  }));
  const items = rows.map(row => ({
    name: row.name, group: row.group, minPrice: row.minPrice, shopCount: row.shopCount, grouping,
    shopName: row.shopName, shopUrl: row.shopUrl, itemUrl: row.itemUrl, stockStatus: row.stockStatus,
    type: row.type, plan: row.plan, duration: row.duration, warranty: row.warranty,
    lastSyncedAt: row.lastSyncedAt,
  }));
  const content = JSON.stringify({
    grouping, stock, total, page, truncated: page * PAGE_SIZE < total,
    items: rows.map(({ shopUrl, itemUrl, ...row }) => row),
    ...(total === 0 ? { hint: "没有符合全部条件的报价。调整条件重新查询时，请标明差异。" } : {}),
  });
  return { content, items, total, evidence: withOriginalTitles ? results.map((row, i) => ({
    id: i + 1,
    rawTitle: hideTelegramContacts(row.raw_title).replace(/(?:分销码|对接码|联系方式|微信)[：:].*$/u, "").slice(0, 220),
    indexedTitle: rows[i].name.replace(/(?:分销码|对接码|联系方式|微信)[：:].*$/u, "").slice(0, 160),
    indexedType: rows[i].type,
    indexedPlan: rows[i].plan,
    indexedDuration: rows[i].duration,
    priceCny: items[i].minPrice,
    observedStock: items[i].stockStatus,
    observedAt: items[i].lastSyncedAt,
  })) : undefined };
}
