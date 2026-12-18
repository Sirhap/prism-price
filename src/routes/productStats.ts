import type { SponsorOrder } from "./sponsoredProducts";
import { PRODUCT_GROUPS } from "../types";
import {
  PRODUCT_DURATION_OPTIONS, PRODUCT_PLAN_OPTIONS, PRODUCT_PLAN_SET, PRODUCT_PRICE_OPTIONS,
  PRODUCT_TYPE_OPTIONS, PUBLIC_PRODUCT_RESULT_LIMIT, type NormalizedProductQuery,
} from "./search";
import { stockHomepageGroupsSql, previewRanking, type StockFilter } from "./productStockFilter";
import { cachedQuery, canCacheQuery } from "../cache/queryCache";

export const TYPE_SQL_EXPR = "CASE WHEN attr_sms = 'service' THEN 'sms-service' WHEN attr_type = 'cdk' THEN 'recharge' ELSE attr_type END";
export const PLAN_SQL_EXPR = "CASE WHEN attr_plan = 'business' THEN 'team' WHEN attr_plan IN ('free', 'plus', 'pro', 'ultra', 'team', 'pro5', 'pro20') THEN attr_plan ELSE '' END";
const types = new Set<string>(PRODUCT_TYPE_OPTIONS);
const durations = new Set<string>(PRODUCT_DURATION_OPTIONS);

export interface ProductStatBucket {
  brand_group: string;
  normalized_type: string;
  normalized_plan: string;
  attr_duration: string;
  min_price: number;
  groups: number;
  offers: number;
  keys: string[];
}

export interface StockProductCatalog {
  buckets: ProductStatBucket[];
  orderedKeys: string[];
}

export type ProductStatsData = ProductStatBucket[] | StockProductCatalog;

/** Self-hosted memo stores plain data only, never D1 handles or request-scoped promises. */
export interface ProductStatsMemo {
  get(key: string): ProductStatsData | undefined;
  isOversized(key: string): boolean;
  put(key: string, data: ProductStatsData, seconds: number): boolean;
}

let localProductStatsMemo: ProductStatsMemo | undefined;

export function configureLocalProductStatsMemo(memo: ProductStatsMemo): void {
  localProductStatsMemo = memo;
}

/** Share the read-only statistics across local requests without repeatedly parsing their JSON. */
export async function cachedProductStats<T extends ProductStatsData>(
  url: URL, key: string, load: () => Promise<T>, seconds = 300, preserveSerializedCache = false,
): Promise<T> {
  if (!localProductStatsMemo || !canCacheQuery(url)) return cachedQuery(url, key, load, seconds);
  const memoKey = JSON.stringify([url.origin, key]);
  // Each cache key family has a single result type.
  const hit = localProductStatsMemo.get(memoKey) as T | undefined;
  if (hit) return hit;
  if (localProductStatsMemo.isOversized(memoKey)) return cachedQuery(url, key, load, seconds);
  // Search scopes retain the serialized cache for cases where another search
  // evicts their parsed value. Do not extend the lifetime of an existing hit.
  const start = Date.now();
  let loaded = false;
  const data = preserveSerializedCache
    ? await cachedQuery(url, key, () => { loaded = true; return load(); }, seconds)
    : await load();
  if (preserveSerializedCache && !loaded) return data;
  const remainingSeconds = seconds - (Date.now() - start) / 1000;
  if (localProductStatsMemo.put(memoKey, data, remainingSeconds)) return data;
  // Oversized values retain the existing serialized-cache behavior.
  return preserveSerializedCache ? data : cachedQuery(url, key, () => Promise.resolve(data), seconds);
}

interface AggregatedProductRow {
  brand_group: string;
  attr_sms: string;
  attr_type: string;
  attr_plan: string;
  attr_duration: string;
  min_price: number;
  groups: number;
  offers: number;
  keys_json: string;
}

interface ProductScopeRow extends Omit<ProductStatBucket, "groups" | "offers" | "keys"> {
  offer_count: number;
  group_key: string;
}

// The aggregate scope stays minimal so GROUP BY can use the covering facet index.
const AGGREGATE_SCOPE_COLUMNS = `brand_group, attr_sms, attr_type, attr_plan,
  attr_duration, min_price, offer_count, group_key`;

// The ordered stock scope also carries search-scoring and recommendation columns used by orderSql.
const ORDERED_SCOPE_COLUMNS = `brand_group, display_name, shop_category, lead_shop_name,
  (${TYPE_SQL_EXPR}) AS normalized_type,
  (${PLAN_SQL_EXPR}) AS normalized_plan,
  attr_duration, min_price, offer_count, shop_count, updated_at, recommendation_bonus, group_key`;

// Grouping by raw columns avoids a temporary B-tree; JS merges the few equivalent raw
// buckets (cdk/recharge, business/team, sms-service) into the public facet buckets.
const BUCKET_AGGREGATE = `SELECT brand_group, attr_sms, attr_type, attr_plan, attr_duration, min_price,
  COUNT(*) AS groups, COALESCE(SUM(offer_count), 0) AS offers,
  json_group_array(group_key) AS keys_json
  FROM scope
  GROUP BY brand_group, attr_sms, attr_type, attr_plan, attr_duration, min_price`;

function productScopeSql(
  source: string, searchWhere: string, stockGroupsSql?: string, columns = AGGREGATE_SCOPE_COLUMNS,
): string {
  const prefix = stockGroupsSql ? `${stockGroupsSql},` : "WITH";
  return `${prefix} scope AS (
    SELECT ${columns} FROM ${source} ${searchWhere}
  )`;
}

/** 在 SQLite 端按规格/精确价格聚合，避免把全部分组行拉进 JS 后再合并。 */
export async function loadProductBuckets(
  db: D1Database, searchWhere: string, params: Array<string | number>, stockFilter?: { groupsSql: string; params: string[] },
): Promise<ProductStatBucket[]> {
  const source = stockFilter ? "stock_filtered_groups" : "product_groups";
  const { results } = await db.prepare(`${productScopeSql(source, searchWhere, stockFilter?.groupsSql)} ${BUCKET_AGGREGATE}`)
    .bind(...(stockFilter?.params ?? []), ...params).all<AggregatedProductRow>();
  return fromAggregatedRows(results);
}

/** Use the already search-filtered stock scope to build facet buckets and ordered keys. */
export async function loadStockProductCatalog(
  db: D1Database, stockGroupsSql: string, orderSql: string, params: Array<string | number>,
): Promise<StockProductCatalog> {
  const { results } = await db.prepare(`${productScopeSql("stock_filtered_groups", "", stockGroupsSql, ORDERED_SCOPE_COLUMNS)}
    SELECT group_key, brand_group, normalized_type, normalized_plan, attr_duration, min_price, offer_count
    FROM scope ${orderSql}`).bind(...params).all<ProductScopeRow>();
  return { buckets: toProductBuckets(results), orderedKeys: results.map(row => row.group_key) };
}

/** For public stock lists without keywords, keep all facet counts but return at most the public page window. */
export async function loadPublicStockWindow(
  db: D1Database, stock: StockFilter,
  recommendedShops: string[], query: NormalizedProductQuery,
  filters: readonly { key: string; clause: string; params: Array<string | number> }[],
  sponsor?: SponsorOrder,
): Promise<ReturnType<typeof summarizeProducts>> {
  const { sort } = query.appliedFilters;
  const dimensions = [
    ["brand_group", PRODUCT_GROUPS, "group"],
    ["normalized_type", PRODUCT_TYPE_OPTIONS, "type"],
    ["normalized_plan", PRODUCT_PLAN_OPTIONS, "plan"],
    ["attr_duration", PRODUCT_DURATION_OPTIONS, "duration"],
    ["price_band", PRODUCT_PRICE_OPTIONS, "price"],
  ] as const;
  // A facet ignores its own filter. Evaluate each constraint once per group,
  // then reuse its boolean column in all counters for the other dimensions.
  const flags = filters.map((filter, i) => `, (${filter.clause}) AS ok${i}`).join("");
  const matches = (except?: string) => filters.flatMap((filter, i) =>
    filter.key === except ? [] : [`ok${i}`]).join(" AND ");
  const totals = filters.length ? ` FILTER (WHERE ${matches()})` : "";
  const selected = filters.map(filter => `(${filter.clause})`).join(" AND ");
  const params = filters.flatMap(filter => filter.params);
  const counters = dimensions.flatMap(([column, values, key], dimension) =>
    values.map((value, index) => ({ value, alias: `c${dimension}_${index}`, column, condition: matches(key) })));
  const countsSql = counters.map(({ column, alias, condition }) =>
    `COUNT(*) FILTER (WHERE ${condition ? condition + " AND " : ""}${column} = ?) AS ${alias}`).join(", ");
  const recommendsShops = recommendedShops.length > 0;
  const ordering = sort === "price-asc" ? "min_price ASC, shop_count DESC, group_key ASC"
    : sort === "updated-desc" ? "updated_at DESC, min_price ASC, group_key ASC"
    : (recommendsShops ? "(10.0 * shop_count / (shop_count + 10.0) + recommendation_bonus) DESC, " : "") +
    "shop_count DESC, min_price ASC, group_key ASC";
  const ranking = previewRanking(recommendsShops, stock.indexed);
  const updated = sort === "updated-desc" ? ", p.updated_at" : "";
  const splitRanking = recommendsShops && stock.indexed && sort === "relevance";
  const unaffectedBonus = recommendsShops ? `, ${splitRanking ? "0" : ranking.bonus} AS recommendation_bonus` : "";
  const affectedBonus = recommendsShops ? `, COALESCE(${ranking.live}, 0) AS recommendation_bonus` : "";
  const selectedAnd = selected ? `AND ${selected}` : "";
  // With zero recommendation bonus, popularity is monotonic in shop_count.
  // Read just the ordered public window; only the groups with a nonzero score need a rerank.
  const prefix = sponsor?.prefix ?? "";
  const sponsorParams = sponsor?.params ?? [];
  const unchangedOrder = splitRanking ? "shop_count DESC, min_price ASC, group_key ASC" : ordering;
  const unscoredOnly = splitRanking ? "AND p.group_key NOT IN (SELECT scored_key FROM preview_scores)" : "";
  const scored = splitRanking ? `
          UNION ALL
          SELECT p.group_key, p.shop_count, p.min_price, scores.score AS recommendation_bonus
          FROM preview_scores scores CROSS JOIN product_groups p ON p.group_key = scores.scored_key
          WHERE p.group_key NOT IN (SELECT group_key FROM affected_groups) ${selectedAnd}` : "";
  // Only the leading public window from unscored unchanged groups can compete for a final slot.
  const row = await db.prepare(`${stockHomepageGroupsSql(stock, recommendsShops)},
    scope AS NOT MATERIALIZED (
      SELECT brand_group, (${TYPE_SQL_EXPR}) AS normalized_type,
        (${PLAN_SQL_EXPR}) AS normalized_plan, attr_duration, offer_count,
        CASE WHEN min_price < 10 THEN 'under-10' WHEN min_price < 50 THEN '10-50'
          WHEN min_price < 150 THEN '50-150' WHEN min_price < 500 THEN '150-500' ELSE '500-plus' END AS price_band${flags}
      FROM stock_home_groups
    )
    SELECT COUNT(*)${totals} AS total, COALESCE(SUM(offer_count)${totals}, 0) AS offerTotal, ${countsSql},
      (SELECT json_group_array(group_key) FROM (
        SELECT group_key FROM (
          SELECT * FROM (
            SELECT p.group_key, p.shop_count, p.min_price${updated}${unaffectedBonus}
            FROM product_groups p ${splitRanking ? "" : ranking.join} WHERE p.group_key NOT IN (SELECT group_key FROM affected_groups)
            ${unscoredOnly} ${selectedAnd}
            ORDER BY ${prefix}${unchangedOrder} LIMIT ?
          )
          ${scored}
          UNION ALL
          SELECT a.group_key, a.shop_count, a.min_price${updated}${affectedBonus}
          FROM available_groups a CROSS JOIN product_groups p ON p.group_key = a.group_key
          ${selected ? `WHERE ${selected.replace(/\bmin_price\b/g, "a.min_price")}` : ""}
        ) ORDER BY ${prefix}${ordering} LIMIT ?
      )) AS orderedKeys
    FROM scope`).bind(...stock.params, ...(recommendsShops ? [JSON.stringify(recommendedShops)] : []),
      ...params, ...counters.map(counter => counter.value), ...params, ...sponsorParams, PUBLIC_PRODUCT_RESULT_LIMIT,
      ...(splitRanking ? params : []), ...params, ...sponsorParams, PUBLIC_PRODUCT_RESULT_LIMIT)
    .first<Record<string, number | string>>();
  const readCounts = (dimension: number, includeZeros = false): Record<string, number> =>
    Object.fromEntries(dimensions[dimension][1].flatMap((value, index) => {
      const count = Number(row?.[`c${dimension}_${index}`] ?? 0);
      return includeZeros || count > 0 ? [[value, count]] : [];
    }));
  return {
    total: Number(row?.total ?? 0),
    offerTotal: Number(row?.offerTotal ?? 0),
    groupKeys: JSON.parse(String(row?.orderedKeys ?? "[]")),
    facets: {
      groups: readCounts(0, true),
      options: { type: readCounts(1), plan: query.allowsPlan ? readCounts(2) : {}, duration: query.allowsDuration ? readCounts(3) : {} },
      prices: readCounts(4, true),
    },
  };
}

function fromAggregatedRows(results: AggregatedProductRow[]): ProductStatBucket[] {
  const buckets = new Map<string, ProductStatBucket>();
  for (const row of results ?? []) {
    const normalizedType = row.attr_sms === "service"
      ? "sms-service"
      : row.attr_type === "cdk" ? "recharge" : row.attr_type;
    const normalizedPlan = row.attr_plan === "business"
      ? "team"
      : PRODUCT_PLAN_SET.has(row.attr_plan) ? row.attr_plan : "";
    const key = JSON.stringify([row.brand_group, normalizedType, normalizedPlan, row.attr_duration, Number(row.min_price)]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        brand_group: row.brand_group,
        normalized_type: normalizedType,
        normalized_plan: normalizedPlan,
        attr_duration: row.attr_duration,
        min_price: Number(row.min_price),
        groups: 0,
        offers: 0,
        keys: [],
      };
      buckets.set(key, bucket);
    }
    bucket.groups += Number(row.groups);
    bucket.offers += Number(row.offers);
    bucket.keys.push(...(JSON.parse(String(row.keys_json ?? "[]")) as string[]));
  }
  return [...buckets.values()];
}

function toProductBuckets(results: ProductScopeRow[]): ProductStatBucket[] {
  const buckets = new Map<string, ProductStatBucket>();
  for (const row of results) {
    const key = JSON.stringify([row.brand_group, row.normalized_type, row.normalized_plan, row.attr_duration, row.min_price]);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { brand_group: row.brand_group, normalized_type: row.normalized_type, normalized_plan: row.normalized_plan,
        attr_duration: row.attr_duration, min_price: row.min_price, groups: 0, offers: 0, keys: [] };
      buckets.set(key, bucket);
    }
    bucket.groups += 1;
    bucket.offers += Number(row.offer_count);
    bucket.keys.push(row.group_key);
  }
  return [...buckets.values()];
}

function priceBand(value: number): string {
  if (value < 10) return "under-10";
  if (value < 50) return "10-50";
  if (value < 150) return "50-150";
  if (value < 500) return "150-500";
  return "500-plus";
}

/** 从同一份桶数据计算替换本维度后的计数；精确价格保证自定义上下限不被区间近似。 */
export function summarizeProducts(
  buckets: readonly ProductStatBucket[], query: NormalizedProductQuery, groupKeyLimit = Infinity,
) {
  const { group, type, plan, duration, price } = query.appliedFilters;
  const { minPrice, maxPrice } = query.appliedPriceRange;
  const groups: Record<string, number> = Object.fromEntries(PRODUCT_GROUPS.map((name) => [name, 0]));
  const options: Record<"type" | "plan" | "duration", Record<string, number>> = { type: {}, plan: {}, duration: {} };
  const prices: Record<string, number> = { "under-10": 0, "10-50": 0, "50-150": 0, "150-500": 0, "500-plus": 0 };
  let total = 0;
  let offerTotal = 0;
  const groupKeys: string[] = [];
  const add = (target: Record<string, number>, key: string, count: number) => { target[key] = (target[key] || 0) + count; };
  for (const bucket of buckets) {
    const count = Number(bucket.groups);
    const band = priceBand(Number(bucket.min_price));
    const matchGroup = group === "all" || group === bucket.brand_group;
    const matchType = type === "all" || type === bucket.normalized_type;
    const matchPlan = plan === "all" || plan === bucket.normalized_plan;
    const matchDuration = duration === "all" || duration === bucket.attr_duration;
    const matchPrice = minPrice !== null || maxPrice !== null
      ? (minPrice === null || bucket.min_price >= minPrice) && (maxPrice === null || bucket.min_price <= maxPrice)
      : price === "all" || price === band;
    if (matchType && matchPlan && matchDuration && matchPrice && bucket.brand_group in groups) add(groups, bucket.brand_group, count);
    if (matchGroup && matchPlan && matchDuration && matchPrice && types.has(bucket.normalized_type)) add(options.type, bucket.normalized_type, count);
    if (query.allowsPlan && matchGroup && matchType && matchDuration && matchPrice && PRODUCT_PLAN_SET.has(bucket.normalized_plan)) add(options.plan, bucket.normalized_plan, count);
    if (query.allowsDuration && matchGroup && matchType && matchPlan && matchPrice && durations.has(bucket.attr_duration)) add(options.duration, bucket.attr_duration, count);
    if (matchGroup && matchType && matchPlan && matchDuration) add(prices, band, count);
    if (matchGroup && matchType && matchPlan && matchDuration && matchPrice) {
      total += count;
      offerTotal += Number(bucket.offers);
      for (const key of bucket.keys) {
        if (groupKeys.length >= groupKeyLimit) break;
        groupKeys.push(key);
      }
    }
  }
  return { total, offerTotal, groupKeys, facets: { groups, options, prices } };
}

export function catalogGroups(buckets: readonly Pick<ProductStatBucket, "brand_group" | "groups">[]): Record<string, number> {
  const groups: Record<string, number> = Object.fromEntries(PRODUCT_GROUPS.map((name) => [name, 0]));
  for (const bucket of buckets) if (bucket.brand_group in groups) groups[bucket.brand_group] += Number(bucket.groups);
  return groups;
}

/** Return only brand counts when the request's product scope cannot supply the catalog baseline. */
export async function loadCatalogGroupCounts(db: D1Database): Promise<Record<string, number>> {
  const { results } = await db.prepare("SELECT brand_group, COUNT(*) AS groups FROM product_groups GROUP BY brand_group")
    .all<Pick<ProductStatBucket, "brand_group" | "groups">>();
  return catalogGroups(results);
}
