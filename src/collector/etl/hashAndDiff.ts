import brandRules from "../../config/brand-rules.json";
import type { BrandRule } from "./brandClassifier";
import { PRODUCT_GROUPS, PRODUCT_OFFER_PREVIEW_LIMIT, type ProductGroup } from "../../types";
import type {
  NormalizedOffer,
  RawShopSnapshot,
  ShopRecord,
  StockStatus,
} from "../../types";
import { normalizeDescription } from "../adapters/fetcher";
import { hasShopDescriptionColumn } from "../shopSystems";
import { calculateMedian, isNonSalePlaceholderItem, normalizeOffer } from "./cleaner";
import { prepareProductDetails, type ProductDetailBudget } from "./productDetails";
import type { LdxpOfferVersion } from "../../shared/missingOffers.mjs";
import { market16688ShopKey, normalizeMarket16688Url } from "../../shared/market16688.mjs";
import { offerLastSyncedAt } from "./offerSyncTimes";
import { observeZeroStock, stockWarningDay } from "./stockObservations";

const snapshotBrandRules: readonly BrandRule[] = brandRules;

export const SNAPSHOT_NORMALIZATION_VERSION = 14;

/**
 * 计算店铺快照的 SHA-256 摘要（使用原生 Web Crypto，CPU 耗时极低）
 * 仅对影响展示与比价的关键字段排序哈希，避免因源站字段顺序抖动触发误更新。
 * 注意：故意不将 description 纳入哈希，确保简介变更或回填仅执行单行更新而不触发整店商品重写。
 */
export async function computeSnapshotHash(snapshot: RawShopSnapshot): Promise<string> {
  const canonicalPayload = {
    normalizationVersion: SNAPSHOT_NORMALIZATION_VERSION,
    brandRules: snapshotBrandRules.map(({ group, priority, includeAny = [], includeAll = [], excludeAny = [] }) => ({
      group, priority, includeAny, includeAll, excludeAny,
    })),
    shopName: snapshot.shopName,
    canonicalUrl: snapshot.canonicalUrl,
    salesVisible: snapshot.salesVisible,
    depositVisible: snapshot.depositVisible,
    telegram: snapshot.telegram,
    shopSellCount: snapshot.shopSellCount,
    depositMoney: snapshot.depositMoney,
    items: [...snapshot.items]
      .sort((a, b) => a.itemKey.localeCompare(b.itemKey))
      .map((item) => ({
        k: item.itemKey,
        n: item.rawName,
        c: item.shopCategory,
        p: item.price,
        sc: item.stockCount,
        ss: item.stockStatus,
        u: item.itemUrl,
      })),
  };

  const bytes = new TextEncoder().encode(JSON.stringify(canonicalPayload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function buildProductSummaryJson(offers: Array<Pick<NormalizedOffer, "brandGroup" | "cleanName" | "price" | "itemUrl">>): string {
  const grouped = new Map<
    string,
    { group: string; count: number; items: Array<{ name: string; price: number; itemUrl: string }> }
  >();

  for (const offer of offers) {
    let entry = grouped.get(offer.brandGroup);
    if (!entry) {
      entry = { group: offer.brandGroup, count: 0, items: [] };
      grouped.set(offer.brandGroup, entry);
    }
    entry.count += 1;
    if (entry.items.length < 3) {
      entry.items.push({
        name: offer.cleanName,
        price: offer.price,
        itemUrl: offer.itemUrl,
      });
    }
  }

  return JSON.stringify([...grouped.values()]);
}

export function reviewedOfferSourceKey(rawName: string, shopCategory: string): string {
  return JSON.stringify([rawName, shopCategory]);
}

/** Keep an audited category and its isolated group while the source listing matches the audit. */
function applyReviewedOfferGroup(offer: NormalizedOffer, previous?: Record<string, unknown>): NormalizedOffer {
  const group = previous?.reviewed_brand_group as ProductGroup | undefined;
  if (!group || !PRODUCT_GROUPS.includes(group) || previous?.brand_group !== group ||
      previous?.reviewed_source_key !== reviewedOfferSourceKey(offer.rawName, offer.shopCategory)) return offer;
  return {
    ...offer,
    brandGroup: group,
    groupKey: String(previous.group_key),
    ...(group === "中转" ? { attrType: "api", attrPlan: "" } :
      group === "组合会员" ? { attrType: "", attrPlan: "" } : {}),
  };
}

interface OfferWithShopRow {
  id: string;
  shop_id: string;
  group_key: string;
  clean_name: string;
  brand_group: string;
  shop_category: string;
  attr_type: string;
  attr_plan: string;
  attr_duration: string;
  attr_warranty: string;
  attr_sms: string;
  attr_region: string;
  price: number;
  stock_count: number | null;
  stock_status: StockStatus;
  stock_zero_day?: string | null;
  stock_zero_days?: number;
  item_url: string;
  updated_at: string;
  shop_name: string;
  shop_url: string;
  telegram: string;
  stale_days: number;
  shop_product_count: number;
  middle_prices: string;
  total_offers: number;
  max_price: number;
  distinct_shops: number;
}

/**
 * 按固定语句数分片执行 db.batch，避免超大店铺（如 600+ 商品）单次请求超过 D1 批大小上限
 */
async function executeStatementChunks(
  db: D1Database,
  statements: D1PreparedStatement[],
  chunkSize = 150,
): Promise<number> {
  let rowsWritten = 0;
  for (let i = 0; i < statements.length; i += chunkSize) {
    const results = await db.batch(statements.slice(i, i + chunkSize));
    rowsWritten += results.reduce((total, result) => total + result.meta.rows_written, 0);
  }
  return rowsWritten;
}

/**
 * 重建受影响的同款商品组聚合表；将分片读取合为一次 batch，控制大店重分类的 D1 调用数。
 */
export async function rebuildProductGroups(
  db: D1Database,
  groupKeys: string[],
  nowIso: string,
): Promise<number> {
  return executeStatementChunks(db, await prepareProductGroupWrites(db, groupKeys, nowIso));
}

async function prepareProductGroupWrites(
  db: D1Database,
  groupKeys: string[],
  nowIso: string,
  removal?: { ids: string[]; shopId: string; itemCount: number },
): Promise<D1PreparedStatement[]> {
  if (!groupKeys.length) return [];
  const excludedIds = removal ? JSON.stringify(removal.ids) : null;

  // D1 限制单条 SQL 最多 100 个绑定参数，按每片 80 个 key 分批拉取
  // 只有前 12 条预览需要完整报价。中位数只传回中间两个价格，由 calculateMedian 统一按分取整。
  // 同价按原索引的 rowid 排序，避免新索引按报价 ID 排序后改变预览店铺。
  const groupedRows = new Map<string, OfferWithShopRow[]>();
  const chunkSize = 80;
  const readStatements: D1PreparedStatement[] = [];

  for (let i = 0; i < groupKeys.length; i += chunkSize) {
    const chunk = groupKeys.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    readStatements.push(db
      .prepare(
        `SELECT o.*, s.shop_name, s.shop_url, s.telegram, s.stale_days,
          s.product_count AS shop_product_count, g.total_offers, g.max_price, g.distinct_shops,
          json_extract(g.prices, '$[' || ((g.total_offers - 1) / 2) || ']', '$[' || (g.total_offers / 2) || ']') AS middle_prices
        FROM (
          SELECT group_key, json_group_array(price ORDER BY price) AS prices,
            COUNT(*) AS total_offers, MAX(price) AS max_price, COUNT(DISTINCT shop_id) AS distinct_shops
          FROM offers
          WHERE group_key IN (${placeholders})
          ${excludedIds ? "AND id NOT IN (SELECT value FROM json_each(?))" : ""}
          GROUP BY group_key
        ) g CROSS JOIN offers o ON o.rowid IN (
          SELECT rowid FROM offers WHERE group_key = g.group_key
          ${excludedIds ? "AND id NOT IN (SELECT value FROM json_each(?))" : ""}
          ORDER BY price, rowid LIMIT ${PRODUCT_OFFER_PREVIEW_LIMIT}
        )
        INNER JOIN shops s ON s.id = o.shop_id
        ORDER BY o.price, o.rowid`,
      )
      .bind(...chunk, ...(excludedIds ? [excludedIds, excludedIds] : [])));
  }

  // D1 的 invocation query 配额按 batch 调用计数，而不是其中的语句数。
  // 每条 SELECT 仍最多绑定 80 个 key，保留原有单语句绑定上限与价格排序。
  const readResults = await db.batch<OfferWithShopRow>(readStatements);
  for (const { results } of readResults) {
    for (const row of results || []) {
      let bucket = groupedRows.get(row.group_key);
      if (!bucket) {
        bucket = [];
        groupedRows.set(row.group_key, bucket);
      }
      bucket.push(row);
    }
  }

  const statements: D1PreparedStatement[] = [];

  // 每组 22 个参数，4 组合写不超过 D1 的 100 个绑定参数上限。
  const pending: (string | number)[][] = [];
  function flushGroups() {
    if (!pending.length) return;
    const values = pending.map(row => `(${row.map(() => "?").join(",")})`).join(",");
    statements.push(db.prepare(`INSERT INTO product_groups (
      group_key, display_name, brand_group, shop_category,
      attr_type, attr_plan, attr_duration, attr_warranty, attr_sms, attr_region,
      min_price, median_price, max_price, shop_count, offer_count,
      lead_shop_id, lead_shop_name, lead_shop_url, lead_item_url,
      stock_status, offers_preview_json, updated_at
    ) VALUES ${values}
    ON CONFLICT(group_key) DO UPDATE SET
      display_name = excluded.display_name,
      brand_group = excluded.brand_group,
      shop_category = excluded.shop_category,
      attr_type = excluded.attr_type,
      attr_plan = excluded.attr_plan,
      attr_duration = excluded.attr_duration,
      attr_warranty = excluded.attr_warranty,
      attr_sms = excluded.attr_sms,
      attr_region = excluded.attr_region,
      min_price = excluded.min_price,
      median_price = excluded.median_price,
      max_price = excluded.max_price,
      shop_count = excluded.shop_count,
      offer_count = excluded.offer_count,
      lead_shop_id = excluded.lead_shop_id,
      lead_shop_name = excluded.lead_shop_name,
      lead_shop_url = excluded.lead_shop_url,
      lead_item_url = excluded.lead_item_url,
      stock_status = excluded.stock_status,
      offers_preview_json = excluded.offers_preview_json,
      updated_at = excluded.updated_at`)
      .bind(...pending.flat()));
    pending.length = 0;
  }

  for (const groupKey of groupKeys) {
    const rows = groupedRows.get(groupKey);
    if (!rows || rows.length === 0) {
      statements.push(db.prepare("DELETE FROM product_groups WHERE group_key = ?").bind(groupKey));
      continue;
    }

    const lead = rows[0];
    const medianPrice = calculateMedian(JSON.parse(lead.middle_prices));

    const previewOffers = rows.slice(0, PRODUCT_OFFER_PREVIEW_LIMIT).map((row) => ({
      id: row.id,
      shopId: row.shop_id,
      shopName: row.shop_name,
      shopUrl: row.shop_url,
      telegram: row.telegram,
      price: row.price,
      stockCount: row.stock_count,
      stockStatus: row.stock_status,
      stockWarningDay: stockWarningDay(row),
      itemUrl: row.item_url,
      updatedAt: row.updated_at,
      staleDays: row.stale_days,
      shopProductCount: removal?.shopId === row.shop_id ? removal.itemCount : row.shop_product_count,
    }));

    pending.push([
      groupKey,
      lead.clean_name,
      lead.brand_group,
      lead.shop_category,
      lead.attr_type,
      lead.attr_plan,
      lead.attr_duration,
      lead.attr_warranty,
      lead.attr_sms,
      lead.attr_region,
      lead.price,
      medianPrice,
      lead.max_price,
      lead.distinct_shops,
      lead.total_offers,
      lead.shop_id,
      lead.shop_name,
      lead.shop_url,
      lead.item_url,
      lead.stock_status,
      JSON.stringify(previewOffers),
      nowIso,
    ]);
    if (pending.length === 4) flushGroups();
  }
  flushGroups();

  return statements;
}

/** Remove only the confirmed row versions and rebuild their catalog entries in the same transaction. */
export async function removeConfirmedLdxpOffers(
  db: D1Database, shop: ShopRecord, proofs: LdxpOfferVersion[], nowIso: string,
) {
  const byId = new Map(proofs.map(proof => [`${shop.id}:${proof.itemKey}`, proof]));
  const supportsSyncTime = shop.last_full_sync_at !== undefined;
  const observation = supportsSyncTime ? "last_observed_at" : "NULL";
  const { results: offers } = await db.prepare(`SELECT id, group_key, brand_group AS brandGroup, clean_name AS cleanName,
    price, item_url AS itemUrl, updated_at AS updatedAt, ${observation} AS observedAt
    FROM offers WHERE shop_id = ? ORDER BY price, id`).bind(shop.id).all<
      Pick<NormalizedOffer, "id" | "brandGroup" | "cleanName" | "price" | "itemUrl"> &
      { group_key: string; updatedAt: string; observedAt: string | null }
    >();
  const removed = offers.filter(offer => {
    const proof = byId.get(offer.id);
    return proof?.updatedAt === offer.updatedAt &&
      proof.lastSyncedAt === offerLastSyncedAt(offer.observedAt, shop.last_full_sync_at);
  });
  if (!removed.length) {
    return { status: "unchanged" as const, itemCount: offers.length, estimatedWrites: 0, contentHash: shop.content_hash, descriptionUpdated: false };
  }

  const ids = removed.map(offer => offer.id);
  const idSet = new Set(ids);
  const remaining = offers.filter(offer => !idSet.has(offer.id));
  const groups = [...new Set(removed.map(offer => offer.group_key))];
  const groupWrites = await prepareProductGroupWrites(db, groups, nowIso, { ids, shopId: shop.id, itemCount: remaining.length });
  // Abort the transaction if a concurrent sync changed the shop or a confirmed quote after the read.
  const rowVersions = removed.map(({ id, updatedAt, observedAt }) => ({ id, updatedAt, observedAt }));
  const checkVersion = db.prepare(`SELECT json(CASE WHEN EXISTS (
    SELECT 1 FROM shops WHERE id = ? AND last_synced_at IS ? AND updated_at IS ? AND product_count IS ?
  ) AND NOT EXISTS (
    SELECT 1 FROM json_each(?) proof LEFT JOIN offers o ON o.id = json_extract(proof.value, '$.id')
    WHERE o.updated_at IS NOT json_extract(proof.value, '$.updatedAt')
      OR ${supportsSyncTime ? "o.last_observed_at" : "NULL"} IS NOT json_extract(proof.value, '$.observedAt')
  ) THEN 'null' ELSE 'stale offer confirmation' END)`)
    .bind(shop.id, shop.last_synced_at, shop.updated_at, shop.product_count, JSON.stringify(rowVersions));
  const statements = [
    checkVersion,
    db.prepare("DELETE FROM offers WHERE shop_id = ? AND id IN (SELECT value FROM json_each(?))")
      .bind(shop.id, JSON.stringify(ids)),
    db.prepare("UPDATE shops SET product_count = ?, product_summary_json = ?, content_hash = '', updated_at = ? WHERE id = ?")
      .bind(remaining.length, buildProductSummaryJson(remaining), nowIso, shop.id),
    ...groupWrites,
  ];
  try {
    const writes = await db.batch(statements);
    return {
      status: "updated" as const, itemCount: remaining.length, contentHash: "", descriptionUpdated: false,
      estimatedWrites: writes.reduce((sum, result) => sum + result.meta.rows_written, 0),
    };
  } catch (error) {
    if (/malformed JSON/i.test(String(error))) {
      throw new Error("复核期间店铺或报价已更新，请重新同步后再确认下架", { cause: error });
    }
    throw error;
  }
}

/**
 * 清理已关停、永久封禁或全店清零店铺的历史在售报价，并级联清理或重算受影响同款商品组
 */
export async function clearShopOffers(
  db: D1Database,
  shopId: string,
  nowIso: string,
): Promise<number> {
  const { results: existingOfferGroups } = await db
    .prepare("SELECT DISTINCT group_key FROM offers WHERE shop_id = ?")
    .bind(shopId)
    .all<{ group_key: string }>();

  const affectedKeys = (existingOfferGroups || []).map((row) => row.group_key);
  if (affectedKeys.length === 0) {
    return 0;
  }

  await db.batch([
    db.prepare("DELETE FROM offers WHERE shop_id = ?").bind(shopId),
    db
      .prepare(
        `UPDATE shops
         SET product_count = 0, product_summary_json = '[]', content_hash = '', updated_at = ?
         WHERE id = ?`,
      )
      .bind(nowIso, shopId),
  ]);

  const groupWrites = await rebuildProductGroups(db, affectedKeys, nowIso);
  return 2 + groupWrites;
}

export interface PersistSnapshotOptions {
  /** 调用方已知当前数据库是否存在 shops.description 列时直接传入，避免重复探测 */
  hasDescriptionColumn?: boolean;
  /** Partial snapshots may include carried-forward offers; those are not stock observations. */
  observedItemKeys?: ReadonlySet<string>;
  productDetailBudget?: ProductDetailBudget;
}

/**
 * 持久化单店抓取结果（内含 SHA-256 增量比对，命中未变化时跳过商品表与聚合同款表重写）
 */
export async function persistShopSnapshot(
  db: D1Database,
  shop: ShopRecord,
  snapshot: RawShopSnapshot,
  nowIso: string,
  options?: PersistSnapshotOptions,
): Promise<{
  status: "unchanged" | "updated";
  contentHash: string;
  itemCount: number;
  estimatedWrites: number;
  descriptionUpdated: boolean;
}> {
  if (market16688ShopKey(shop.shop_url)) {
    snapshot = {
      ...snapshot,
      canonicalUrl: normalizeMarket16688Url(snapshot.canonicalUrl),
      items: snapshot.items.map(item => ({ ...item, itemUrl: normalizeMarket16688Url(item.itemUrl) })),
    };
  }
  const newHash = await computeSnapshotHash(snapshot);
  const nextSyncAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  const today = nowIso.slice(0, 10);
  const observedKeys = options?.observedItemKeys;
  const supportsOfferTimes = shop.last_full_sync_at !== undefined;
  const fullSyncAt = supportsOfferTimes && !observedKeys ? nowIso : null;
  const fullSyncSql = fullSyncAt ? "last_full_sync_at = MAX(COALESCE(last_full_sync_at, ''), ?)," : "";
  const partialObservation = supportsOfferTimes && observedKeys?.size
    ? db.prepare(`UPDATE offers SET last_observed_at = ?
        WHERE shop_id = ? AND id IN (SELECT value FROM json_each(?))
          AND (last_observed_at IS NULL OR last_observed_at < ?)`)
      .bind(nowIso, shop.id, JSON.stringify(Array.from(observedKeys, key => `${shop.id}:${key}`)), nowIso)
    : null;
  const zeroStockOfferIds = snapshot.items.filter((item) =>
    item.stockCount === 0 && (!options?.observedItemKeys || options.observedItemKeys.has(item.itemKey)) &&
    !isNonSalePlaceholderItem(item.rawName, item.shopCategory, item.price),
  ).map((item) => `${shop.id}:${item.itemKey}`);

  const hasIncomingDescription = typeof snapshot.description === "string";
  const nextDescription = hasIncomingDescription ? normalizeDescription(snapshot.description) : "";
  const hasDescriptionColumn = !hasIncomingDescription
    ? false
    : options?.hasDescriptionColumn ??
      (typeof shop.description === "string" ? true : await hasShopDescriptionColumn(db));
  const shouldWriteDescription = hasDescriptionColumn && hasIncomingDescription;
  let previousDescription = typeof shop.description === "string" ? shop.description : "";
  if (shouldWriteDescription && typeof shop.description !== "string") {
    const row = await db
      .prepare("SELECT description FROM shops WHERE id = ?")
      .bind(shop.id)
      .first<{ description?: string | null }>();
    previousDescription = typeof row?.description === "string" ? row.description : "";
  }
  const descriptionChanged = shouldWriteDescription && nextDescription !== previousDescription;

  const unchanged = shop.content_hash === newHash;
  const details = options?.productDetailBudget && await prepareProductDetails(db, snapshot.items, {
    budget: options.productDetailBudget, shopId: shop.id, shopUrl: shop.shop_url, nowIso,
    normalizationVersion: SNAPSHOT_NORMALIZATION_VERSION, unchanged, observedKeys,
  });
  if (unchanged && !details?.changed) {
    const observed = await observeZeroStock(db, zeroStockOfferIds, nowIso);
    const stockWrites = observed.writes + await rebuildProductGroups(db, [...new Set(observed.groups)], nowIso);
    const shopUpdate = db.prepare(`UPDATE shops SET ${descriptionChanged ? "description = ?, " : ""}${fullSyncSql}
      last_synced_at = ?, next_sync_at = ?, consecutive_failures = 0, last_error = '', stale_days = 0, sync_state = 'ready'
      ${descriptionChanged ? ", updated_at = ?" : ""} WHERE id = ?`)
      .bind(...(descriptionChanged ? [nextDescription] : []), ...(fullSyncAt ? [fullSyncAt] : []),
        nowIso, nextSyncAt, ...(descriptionChanged ? [nowIso] : []), shop.id);
    let extraWrites = 0;
    const observations = [...(details?.writes ?? []), ...(partialObservation ? [partialObservation] : [])];
    if (observations.length) {
      const results = await db.batch([...observations, shopUpdate]);
      extraWrites = results.slice(0, -1).reduce((sum, result) => sum + result.meta.rows_written, 0);
    } else {
      await shopUpdate.run();
    }

    return {
      status: "unchanged",
      contentHash: newHash,
      itemCount: snapshot.items.length,
      estimatedWrites: 1 + extraWrites + stockWrites,
      descriptionUpdated: descriptionChanged,
    };
  }

  // 发生变化：执行完整清洗与增量替换（入库前兜底剔除测试/补差价等占位条目）
  // 读取已有报价一次，按所有持久字段比较；保留未变化行的 updated_at。
  const { results: existingRows } = await db.prepare("SELECT * FROM offers WHERE shop_id = ?")
    .bind(shop.id).all<Record<string, unknown>>();
  const existing = new Map((existingRows || []).map((row) => [String(row.id), row]));
  const normalizedOffers = snapshot.items
    .filter((item) => !isNonSalePlaceholderItem(item.rawName, item.shopCategory, item.price))
    .map((item) => {
      const offer = normalizeOffer(shop.id, item, nowIso, details?.classifications.get(item.itemKey));
      return applyReviewedOfferGroup(offer, existing.get(offer.id));
    });
  const summaryJson = buildProductSummaryJson(normalizedOffers);
  const columns: Array<[keyof NormalizedOffer, string]> = [
    ["groupKey", "group_key"], ["rawName", "raw_name"], ["cleanName", "clean_name"],
    ["brandGroup", "brand_group"], ["shopCategory", "shop_category"],
    ["attrType", "attr_type"], ["attrPlan", "attr_plan"], ["attrDuration", "attr_duration"],
    ["attrWarranty", "attr_warranty"], ["attrSms", "attr_sms"], ["attrRegion", "attr_region"],
    ["price", "price"], ["stockCount", "stock_count"], ["stockStatus", "stock_status"], ["itemUrl", "item_url"],
  ];
  const changedOffers = normalizedOffers.filter((offer) => {
    const previous = existing.get(offer.id);
    return !previous || columns.some(([key, column]) => offer[key] !== previous[column]);
  });
  const incomingIds = new Set(normalizedOffers.map((offer) => offer.id));
  const removed = (existingRows || []).filter((row) => !incomingIds.has(String(row.id)));
  const affectedGroups = new Set<string>();
  for (const row of removed) affectedGroups.add(String(row.group_key));
  for (const offer of changedOffers) {
    affectedGroups.add(offer.groupKey);
    const previous = existing.get(offer.id);
    if (previous) affectedGroups.add(String(previous.group_key));
  }
  // 聚合预览嵌入店名、网址和商品数，元数据改变时同步刷新相关组。
  if (shop.shop_name !== snapshot.shopName ||
      shop.telegram !== snapshot.telegram || shop.product_count !== normalizedOffers.length || shop.stale_days !== 0) {
    for (const row of existingRows || []) affectedGroups.add(String(row.group_key));
    for (const offer of normalizedOffers) affectedGroups.add(offer.groupKey);
  }

  const pricesSorted = normalizedOffers.map((o) => o.price).sort((a, b) => a - b);
  const shopMinPrice = pricesSorted.length ? pricesSorted[0] : null;
  const shopMedianPrice = pricesSorted.length ? calculateMedian(pricesSorted) : null;

  const batchStmts: D1PreparedStatement[] = removed.map((row) =>
    db.prepare("DELETE FROM offers WHERE id = ? AND shop_id = ?").bind(row.id, shop.id));

  // 每条报价 18 个参数，按原顺序合写，保留重复 ID 的覆盖顺序。
  for (let start = 0; start < changedOffers.length; start += 5) {
    const chunk = changedOffers.slice(start, start + 5);
    const values = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",");
    batchStmts.push(
      db
        .prepare(
          `INSERT INTO offers (
            id, shop_id, group_key, raw_name, clean_name, brand_group, shop_category,
            attr_type, attr_plan, attr_duration, attr_warranty, attr_sms, attr_region,
            price, stock_count, stock_status, item_url, updated_at
          ) VALUES ${values}
          ON CONFLICT(id) DO UPDATE SET
            group_key = excluded.group_key, raw_name = excluded.raw_name, clean_name = excluded.clean_name,
            brand_group = excluded.brand_group, shop_category = excluded.shop_category,
            attr_type = excluded.attr_type, attr_plan = excluded.attr_plan, attr_duration = excluded.attr_duration,
            attr_warranty = excluded.attr_warranty, attr_sms = excluded.attr_sms, attr_region = excluded.attr_region,
            price = excluded.price, stock_count = excluded.stock_count, stock_status = excluded.stock_status,
            item_url = excluded.item_url, updated_at = excluded.updated_at`,
        )
        .bind(...chunk.flatMap(offer => [
          offer.id,
          offer.shopId,
          offer.groupKey,
          offer.rawName,
          offer.cleanName,
          offer.brandGroup,
          offer.shopCategory,
          offer.attrType,
          offer.attrPlan,
          offer.attrDuration,
          offer.attrWarranty,
          offer.attrSms,
          offer.attrRegion,
          offer.price,
          offer.stockCount,
          offer.stockStatus,
          offer.itemUrl,
          offer.updatedAt,
        ])),
    );
  }

  if (details) batchStmts.push(...details.writes);
  if (partialObservation) batchStmts.push(partialObservation);

  // 所有报价写入完成后再更新店铺主记录（绝不覆写 created_at）及当日观察快照
  batchStmts.push(
    db
      .prepare(
        `UPDATE shops SET
          shop_name = ?,
          canonical_url = ?,
          telegram = ?,
          ${shouldWriteDescription ? "description = ?," : ""}
          sync_state = 'ready',
          content_hash = ?,
          last_synced_at = ?,
          ${fullSyncSql}
          next_sync_at = ?,
          consecutive_failures = 0,
          last_error = '',
          stale_days = 0,
          shop_sell_count = ?,
          sales_visible = ?,
          deposit_visible = ?,
          deposit_money = ?,
          product_count = ?,
          product_summary_json = ?,
          updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        snapshot.shopName,
        snapshot.canonicalUrl,
        snapshot.telegram,
        ...(shouldWriteDescription ? [nextDescription] : []),
        newHash,
        nowIso,
        ...(fullSyncAt ? [fullSyncAt] : []),
        nextSyncAt,
        snapshot.shopSellCount,
        snapshot.salesVisible ? 1 : 0,
        snapshot.depositVisible ? 1 : 0,
        snapshot.depositMoney,
        normalizedOffers.length,
        summaryJson,
        nowIso,
        shop.id,
      ),
    db
      .prepare(
        `INSERT INTO shop_daily_snapshots (shop_id, day, product_count, min_price, median_price, total_sales, has_stock)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(shop_id, day) DO UPDATE SET
           product_count = excluded.product_count,
           min_price = excluded.min_price,
           median_price = excluded.median_price,
           total_sales = excluded.total_sales,
           has_stock = excluded.has_stock
         WHERE shop_daily_snapshots.product_count IS NOT excluded.product_count
            OR shop_daily_snapshots.min_price IS NOT excluded.min_price
            OR shop_daily_snapshots.median_price IS NOT excluded.median_price
            OR shop_daily_snapshots.total_sales IS NOT excluded.total_sales
            OR shop_daily_snapshots.has_stock IS NOT excluded.has_stock`,
      )
      .bind(
        shop.id,
        today,
        normalizedOffers.length,
        shopMinPrice,
        shopMedianPrice,
        snapshot.shopSellCount,
        normalizedOffers.some((offer) => offer.stockCount === null || offer.stockCount > 0) ? 1 : 0,
      ),
  );

  const snapshotWrites = await executeStatementChunks(db, batchStmts);
  const observed = await observeZeroStock(db, zeroStockOfferIds, nowIso);
  for (const key of observed.groups) affectedGroups.add(key);

  const groupWrites = await rebuildProductGroups(db, [...affectedGroups], nowIso);

  // 估算写入行数（含索引列维护）
  const estimatedWrites = snapshotWrites + observed.writes + groupWrites;

  return {
    status: "updated",
    contentHash: newHash,
    itemCount: normalizedOffers.length,
    estimatedWrites,
    descriptionUpdated: descriptionChanged,
  };
}
