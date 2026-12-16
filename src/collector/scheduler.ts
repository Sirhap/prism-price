import { normalizeStoredStockStatus } from "../../public/stock-observation.mjs";
import {
  getShopColumnCapabilities,
  inferShopSystem,
  persistedShopSystem,
  type ShopColumnCapabilities,
  type ShopSystemType,
} from "./shopSystems";
import type { AdapterType, RawOfferItem, RawShopSnapshot, ShopRecord, SyncRunSummary, SyncShopOutcome } from "../types";
import { resolveAdapter } from "./adapters";
import { collectorFeedFor } from "../config/structuredFeeds";
import { isSelfHostedSubmission } from "./submittedShopUrl";
import { createStructuredFeeds } from "./adapters/structuredFeed";
import { market16688Adapter } from "./adapters/market16688Adapter";
import { confirmMissingMarket16688Offers, isMarket16688OfferKey, market16688ShopKey, normalizeMarket16688Url, type Market16688OfferVersion } from "../shared/market16688.mjs";
import { ldxpShopKey, type LdxpOfferVersion } from "../shared/missingOffers.mjs";
import { normalizeDescription } from "./adapters/fetcher";
import { changedRows, commitSnapshot, persistShopSnapshot, prepareClearShopOffers, prepareProductGroupWrites, removeConfirmedLdxpOffers, SnapshotConflict } from "./etl/hashAndDiff";
import { createProductDetailBudget } from "./etl/productDetails";
import { INITIAL_SHOPS } from "./seedShops";

const MARKET16688_SERVER_PAGE_SIZE = 3;
const TERMINAL_ERROR_KEYWORDS = ["已被封禁", "已封禁", "已注销", "店铺链接不存在", "店铺不存在"] as const;

function isTerminalShopError(errorMessage: string): boolean {
  return TERMINAL_ERROR_KEYWORDS.some((keyword) => errorMessage.includes(keyword));
}

/**
 * 首次运行冷启动时写入默认收录的店铺列表
 */
export async function ensureSeedShops(
  db: D1Database,
  knownColumns?: boolean | ShopColumnCapabilities,
): Promise<void> {
  const row = await db.prepare("SELECT 1 AS cnt FROM shops LIMIT 1").first<{ cnt: number }>();
  if (row && row.cnt > 0) {
    return;
  }

  const cols: ShopColumnCapabilities =
    typeof knownColumns === "object" && knownColumns !== null
      ? knownColumns
      : await getShopColumnCapabilities(db);
  const now = new Date().toISOString();
  const stmts = INITIAL_SHOPS.map((seed, index) => {
    const syncState = !seed.syncSupported
      ? "manual"
      : seed.adapterType === "push_ingest"
        ? "pending"
        : "pending";
    const nextSyncAt = new Date(Date.now() - (INITIAL_SHOPS.length - index) * 1000).toISOString();
    const extraCols = [
      ...(cols.systemType ? ["system_type"] : []),
      ...(cols.createdAt ? ["created_at"] : []),
    ];
    const extraSql = extraCols.length ? `, ${extraCols.join(", ")}` : "";
    const extraPlaceholders = extraCols.map(() => ", ?").join("");

    return db
      .prepare(
        `INSERT OR IGNORE INTO shops (
          id, shop_name, shop_url, canonical_url, adapter_type, sync_supported, sync_state,
          next_sync_at, updated_at${extraSql}
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?${extraPlaceholders})`,
      )
      .bind(
        seed.id,
        seed.shopName,
        seed.shopUrl,
        seed.canonicalUrl,
        seed.adapterType,
        seed.syncSupported ? 1 : 0,
        syncState,
        nextSyncAt,
        now,
        ...(cols.systemType ? [persistedShopSystem(inferShopSystem(seed.shopUrl, seed.canonicalUrl))] : []),
        ...(cols.createdAt ? [now] : []),
      );
  });

  await db.batch(stmts);
}

/**
 * 计算指数退避下一次重试时间（15 分钟 -> 1 小时 -> 4 小时 -> 12 小时）
 */
function calculateBackoffMs(failures: number): number {
  const schedule = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000, 12 * 60 * 60_000];
  const index = Math.min(Math.max(0, failures - 1), schedule.length - 1);
  return schedule[index];
}

type StoredOffer = RawOfferItem & Market16688OfferVersion;

async function readStoredOffers(db: D1Database, shopId: string): Promise<StoredOffer[]> {
  const { results } = await db.prepare(
    `SELECT id, updated_at AS updatedAt, raw_name AS rawName, shop_category AS shopCategory,
       price, stock_count AS stockCount, stock_status AS stockStatus, item_url AS itemUrl
     FROM offers WHERE shop_id = ? ORDER BY id`,
  ).bind(shopId).all<Omit<StoredOffer, "itemKey"> & { id: string }>();
  const prefix = `${shopId}:`;
  const previous: StoredOffer[] = [];
  for (const { id, stockStatus, ...offer } of results) {
    if (!id.startsWith(prefix) || id.length === prefix.length) continue;
    previous.push({
      ...offer, itemKey: id.slice(prefix.length),
      stockStatus: normalizeStoredStockStatus(stockStatus),
    });
  }
  return previous;
}

/** Keep unobserved offers unless the detail check refers to the still-current row version. */
function mergePartialOffers(
  snapshot: RawShopSnapshot, previous: StoredOffer[], observed: ReadonlySet<string>,
  confirmed: Market16688OfferVersion[] = [],
): void {
  const missing = new Map(confirmed.map(({ itemKey, updatedAt }) => [itemKey, updatedAt]));
  for (const { updatedAt, ...offer } of previous) {
    if (observed.has(offer.itemKey) || missing.get(offer.itemKey) === updatedAt) continue;
    snapshot.items.push(offer);
  }
}

/**
 * 根据 last_synced_at 计算长期未更新天数
 */
export function computeStaleDays(lastSyncedAt: string | null, fallbackDays = 0): number {
  if (!lastSyncedAt) {
    return fallbackDays;
  }
  const parsed = Date.parse(lastSyncedAt);
  if (!Number.isFinite(parsed)) {
    return fallbackDays;
  }
  return Math.max(0, Math.floor((Date.now() - parsed) / 86_400_000));
}

/**
 * 执行一轮云端切片轮询同步（只允许明确配置了报价源的 push_ingest 门店加入主动轮询）
 */
export async function runSyncBatch(
  env: Env,
  triggerSource: "cron" | "manual",
  targetShopId?: string,
  market16688Cursor?: string,
  collectorOnly = false,
): Promise<SyncRunSummary> {
  const startedAt = Date.now();
  if (collectorOnly && !targetShopId) throw new Error("采集器同步必须指定一家店铺");
  const cols = await getShopColumnCapabilities(env.DB);
  if (!collectorOnly) await ensureSeedShops(env.DB, cols);

  const batchSize = Math.min(Math.max(Number(env.SYNC_BATCH_SIZE) || 3, 1), 10);
  const nowIso = new Date().toISOString();

  const feeds = createStructuredFeeds();
  const shopsQuery = targetShopId
    ? env.DB.prepare("SELECT * FROM shops WHERE id = ? LIMIT 1").bind(targetShopId)
    : env.DB.prepare(
        `SELECT * FROM shops
         WHERE sync_supported = 1
           AND adapter_type != 'manual'
           AND (adapter_type != 'push_ingest' OR rtrim(shop_url, '/') IN (SELECT value FROM json_each(?)))
           AND next_sync_at <= ?
         ORDER BY next_sync_at ASC
         LIMIT ?`,
      ).bind(JSON.stringify(feeds.shopUrls), nowIso, batchSize);

  const { results: dueShops } = await shopsQuery.all<ShopRecord>();
  const targets = dueShops || [];
  const detailBudget = createProductDetailBudget();

  const outcomes: SyncShopOutcome[] = [];
  let skippedUnchanged = 0;
  let updatedCount = 0;
  let failedCount = 0;
  let totalWrites = 0;

  for (const shop of targets) {
    const shopStart = Date.now();
    if (collectorOnly && !collectorFeedFor(shop.shop_url)) continue;
    const is16688 = Boolean(market16688ShopKey(shop.shop_url));
    const binding = feeds.resolve(shop.shop_url);
    const restricted = isSelfHostedSubmission(shop.id, shop.shop_url);
    const blocked = restricted && binding?.source.format !== "bigejia.v1";
    const adapter = targetShopId && is16688 ? market16688Adapter : resolveAdapter(shop.adapter_type);
    if (blocked || (!binding && !adapter)) {
      outcomes.push({
        shopId: shop.id,
        shopName: shop.shop_name,
        adapterType: shop.adapter_type,
        status: "skipped",
        ...(blocked ? { error: "第三方自建站须配置并通过 bigejia.v1 校验" } : {}),
        itemCount: 0,
        estimatedWrites: 0,
        durationMs: Date.now() - shopStart,
      });
      continue;
    }

    try {
      const feed = binding ? await feeds.fetchSnapshot(shop, binding) : undefined;
      const snapshot = feed?.snapshot ?? await adapter!.fetchSnapshot(shop, env);
      const observedItemKeys = feed || is16688 ? new Set(snapshot.items.map((item) => item.itemKey)) : undefined;
      let verification: SyncShopOutcome["market16688Verification"];
      if (feed && observedItemKeys) {
        // Neither a merchant feed nor its reduced fallback proves a missing item was delisted.
        const previous = await readStoredOffers(env.DB, shop.id);
        if (feed.format === "bigejia.v1" && binding?.source.format === "items.v2") {
          const byKey = new Map(previous.map(item => [item.itemKey, item]));
          for (const item of snapshot.items) {
            const old = byKey.get(item.itemKey);
            if (!old) continue;
            item.shopCategory ||= old.shopCategory;
            if (old.rawName.startsWith(item.rawName + "【")) item.rawName = old.rawName;
          }
        }
        mergePartialOffers(snapshot, previous, observedItemKeys);
      } else if (observedItemKeys) {
        const previous = await readStoredOffers(env.DB, shop.id);
        const candidates = previous.filter(offer =>
          isMarket16688OfferKey(offer.itemKey) && !observedItemKeys.has(offer.itemKey) &&
          (!market16688Cursor || offer.itemKey > market16688Cursor),
        ).slice(0, MARKET16688_SERVER_PAGE_SIZE + 1);
        const page = candidates.slice(0, MARKET16688_SERVER_PAGE_SIZE);
        const { confirmed, interrupted } = await confirmMissingMarket16688Offers(page, observedItemKeys, {
          beforeRequest: () => new Promise(resolve => setTimeout(resolve, 1000)),
        });
        verification = {};
        if (interrupted) verification.interrupted = true;
        else if (candidates.length > page.length) verification.nextCursor = page[page.length - 1].itemKey;

        if (!snapshot.items.length && !previous.length && !market16688Cursor) {
          throw new Error("16688 商品列表为空且没有旧报价需要复核");
        }
        const latest = page.length ? await readStoredOffers(env.DB, shop.id) : previous;
        mergePartialOffers(snapshot, latest, observedItemKeys, confirmed);
      }
      const res = await persistShopSnapshot(env.DB, shop, snapshot, new Date().toISOString(), {
        hasDescriptionColumn: cols.description,
        observedItemKeys,
        productDetailBudget: feed ? undefined : detailBudget,
      });

      if (verification?.interrupted) {
        failedCount += 1;
      } else if (res.status === "unchanged") {
        skippedUnchanged += 1;
      } else {
        updatedCount += 1;
      }
      totalWrites += res.estimatedWrites;

      outcomes.push({
        shopId: shop.id,
        shopName: snapshot.shopName,
        adapterType: shop.adapter_type,
        status: verification?.interrupted ? "failed" : res.status,
        itemCount: res.itemCount,
        estimatedWrites: res.estimatedWrites,
        durationMs: Date.now() - shopStart,
        contentHash: res.contentHash.slice(0, 12),
        ...(res.descriptionUpdated ? { descriptionUpdated: true } : {}),
        ...(feed ? { feedFormat: feed.format, supplementalFormat: feed.supplementalFormat, observedCount: observedItemKeys?.size } : {}),
        ...(collectorOnly && feed ? { collectorPath: "structured-v1" as const } : {}),
        ...(verification ? { market16688Verification: verification } : {}),
        ...(verification?.interrupted ? { error: "16688 详情复核中断，未确认的旧报价保留" } : {}),
      });
    } catch (err) {
      failedCount += 1;
      const errMsg = err instanceof Error ? err.message : String(err);
      const nextFailures = (shop.consecutive_failures || 0) + 1;
      const backoffMs = calculateBackoffMs(nextFailures);
      const nextRetry = new Date(Date.now() + backoffMs).toISOString();
      const staleDays = computeStaleDays(shop.last_synced_at, shop.stale_days);

      let writes = 0;
      if (!(err instanceof SnapshotConflict)) {
        try {
          const clear = isTerminalShopError(errMsg) ? await prepareClearShopOffers(env.DB, shop.id, nowIso) : [];
          writes = changedRows(await commitSnapshot(env.DB, shop, [env.DB.prepare(
            `UPDATE shops
             SET consecutive_failures = ?, last_error = ?, next_sync_at = ?, stale_days = ?, sync_state = 'error'
             WHERE id = ?`,
          ).bind(nextFailures, errMsg.slice(0, 300), nextRetry, staleDays, shop.id), ...clear]));
        } catch (writeError) {
          if (!(writeError instanceof SnapshotConflict)) throw writeError;
        }
      }
      totalWrites += writes;
      outcomes.push({
        shopId: shop.id,
        shopName: shop.shop_name,
        adapterType: shop.adapter_type,
        status: "failed",
        itemCount: 0,
        estimatedWrites: writes,
        durationMs: Date.now() - shopStart,
        error: errMsg,
      });
    }
  }

  const runId = crypto.randomUUID();
  const durationMs = Date.now() - startedAt;

  await env.DB.prepare(
    `INSERT INTO sync_runs (
      id, trigger_source, processed_count, skipped_unchanged, updated_count, failed_count,
      estimated_d1_writes, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      runId,
      triggerSource,
      targets.length,
      skippedUnchanged,
      updatedCount,
      failedCount,
      totalWrites + 1,
      JSON.stringify(outcomes),
      nowIso,
    )
    .run();

  const summary: SyncRunSummary = {
    runId,
    triggerSource,
    processedCount: targets.length,
    skippedUnchanged,
    updatedCount,
    failedCount,
    estimatedD1Writes: totalWrites + 1,
    durationMs,
    outcomes,
  };

  console.log(JSON.stringify({ event: "sync_batch_completed", ...summary }));
  return summary;
}

export interface PushedShopEntry {
  /** 发卡系统标签，不改变该店铺的采集适配器。 */
  systemType?: ShopSystemType;
  shopId: string;
  shopUrl: string;
  snapshot?: RawShopSnapshot;
  partial?: boolean;
  confirmedMissingOffers?: Array<Market16688OfferVersion & Partial<Pick<LdxpOfferVersion, "lastSyncedAt">>>;
  error?: string;
}

/**
 * 接收外部采集脚本推送的店铺快照（支持多店小批切片入库 + SHA-256 增量过滤）
 */
export async function ingestPushedSnapshots(
  env: Env,
  entries: PushedShopEntry[],
): Promise<SyncRunSummary> {
  const startedAt = Date.now();
  const cols = await getShopColumnCapabilities(env.DB);
  await ensureSeedShops(env.DB, cols);
  const nowIso = new Date().toISOString();
  const detailBudget = createProductDetailBudget();

  const outcomes: SyncShopOutcome[] = [];
  let skippedUnchanged = 0;
  let updatedCount = 0;
  let failedCount = 0;
  let totalWrites = 0;

  for (const entry of entries) {
    const shopStart = Date.now();
    const shopId = String(entry.shopId || "").trim();
    const shopUrl = String(entry.shopUrl || "").trim();
    if (!shopId || !shopUrl) {
      continue;
    }

    let shop = await env.DB.prepare("SELECT * FROM shops WHERE id = ? LIMIT 1")
      .bind(shopId)
      .first<ShopRecord>();

    const authoritative = [shopUrl, shop?.shop_url, shop?.canonical_url, entry.snapshot?.canonicalUrl]
      .some(url => url && collectorFeedFor(url)?.collectorAuthoritative);
    if (authoritative || isSelfHostedSubmission(shopId, shop?.shop_url ?? shopUrl)) {
      failedCount++;
      outcomes.push({
        shopId, shopName: shop?.shop_name || shopId, adapterType: shop?.adapter_type || "manual",
        status: "failed", itemCount: shop?.product_count || 0, estimatedWrites: 0, durationMs: Date.now() - shopStart,
        error: authoritative ? "该店铺由服务器报价源同步，拒绝旧采集结果" : "第三方自建站仅允许通过已验证的 bigejia.v1 报价源同步",
      });
      continue;
    }
    const missingOffers = entry.confirmedMissingOffers;
    const ldxpIdentity = missingOffers?.length ? ldxpShopKey(shopUrl) : "";
    const marketIdentity = missingOffers?.length ? market16688ShopKey(shopUrl) : "";
    if (missingOffers?.length && (!shop || (ldxpIdentity
      ? ldxpShopKey(shop.shop_url) !== ldxpIdentity
      : !marketIdentity || market16688ShopKey(shop.shop_url) !== marketIdentity))) {
      failedCount += 1;
      outcomes.push({
        shopId, shopName: shop?.shop_name || shopId, adapterType: shop?.adapter_type || "push_ingest",
        status: "failed", itemCount: shop?.product_count || 0, estimatedWrites: 0, durationMs: Date.now() - shopStart,
        error: "店铺编号与已有记录不匹配，未应用商品下架确认",
      });
      continue;
    }

    if (!shop) {
      const initialName = entry.snapshot?.shopName || new URL(shopUrl).hostname;
      const canonical = entry.snapshot?.canonicalUrl || shopUrl;
      const initialDescription = normalizeDescription(entry.snapshot?.description);
      const extraCols = [
        ...(cols.systemType ? ["system_type"] : []),
        ...(cols.description ? ["description"] : []),
        ...(cols.createdAt ? ["created_at"] : []),
      ];
      const extraSql = extraCols.length ? `, ${extraCols.join(", ")}` : "";
      const extraPlaceholders = extraCols.map(() => ", ?").join("");

      await env.DB.prepare(
        `INSERT INTO shops (
          id, shop_name, shop_url, canonical_url, adapter_type, sync_supported, sync_state,
          next_sync_at, updated_at${extraSql}
        ) VALUES (?, ?, ?, ?, 'push_ingest', 1, 'pending', ?, ?${extraPlaceholders})`,
      )
        .bind(
          shopId,
          initialName,
          shopUrl,
          canonical,
          nowIso,
          nowIso,
          ...(cols.systemType ? [persistedShopSystem(entry.systemType ?? inferShopSystem(shopUrl, canonical))] : []),
          ...(cols.description ? [initialDescription] : []),
          ...(cols.createdAt ? [nowIso] : []),
        )
        .run();

      shop = await env.DB.prepare("SELECT * FROM shops WHERE id = ? LIMIT 1")
        .bind(shopId)
        .first<ShopRecord>();
      totalWrites += 1;
    }

    if (!shop) {
      continue;
    }

    if (cols.systemType) {
      const systemType = persistedShopSystem(entry.systemType ?? (shop.system_type === "unknown" ? inferShopSystem(shopUrl, shop.canonical_url) : shop.system_type));
      if (systemType && systemType !== shop.system_type) {
        await env.DB.prepare("UPDATE shops SET system_type = ? WHERE id = ?").bind(systemType, shop.id).run();
        shop.system_type = systemType;
        totalWrites += 1;
      }
    }

    let res: Awaited<ReturnType<typeof persistShopSnapshot>>;
    try {
      if (entry.error) {
        const nextFailures = (shop.consecutive_failures || 0) + 1;
        const staleDays = computeStaleDays(shop.last_synced_at, shop.stale_days);

        const clear = isTerminalShopError(entry.error) ? await prepareClearShopOffers(env.DB, shop.id, nowIso) : [];
        const writes = changedRows(await commitSnapshot(env.DB, shop, [env.DB.prepare(
          `UPDATE shops
           SET consecutive_failures = ?, last_error = ?, stale_days = ?, sync_state = 'error', adapter_type = 'push_ingest'
           WHERE id = ?`,
        ).bind(nextFailures, entry.error.slice(0, 300), staleDays, shop.id), ...clear]));
        failedCount += 1;
        totalWrites += writes;
        outcomes.push({
          shopId: shop.id,
          shopName: shop.shop_name,
          adapterType: "push_ingest",
          status: "failed",
          itemCount: 0,
          estimatedWrites: writes,
          durationMs: Date.now() - shopStart,
          error: entry.error,
        });
        continue;
      }

      if (!entry.snapshot) {
        continue;
      }

      const observedItemKeys = entry.partial ? new Set(entry.snapshot.items.map((item) => item.itemKey)) : undefined;
      if (observedItemKeys && !ldxpIdentity) {
        const previous = await readStoredOffers(env.DB, shop.id);
        mergePartialOffers(entry.snapshot, previous, observedItemKeys, missingOffers);
      }
      res = ldxpIdentity && missingOffers
        ? await removeConfirmedLdxpOffers(env.DB, shop, missingOffers.filter(
          (offer): offer is LdxpOfferVersion => offer.lastSyncedAt !== undefined,
        ), nowIso)
        : await persistShopSnapshot(env.DB, shop, entry.snapshot, nowIso, {
          hasDescriptionColumn: cols.description,
          observedItemKeys,
          productDetailBudget: detailBudget,
        });
    } catch (error) {
      if (!(error instanceof SnapshotConflict)) throw error;
      // Each shop commits independently; don't replay a stale payload or
      // prevent an unrelated shop in the same push from being processed.
      failedCount += 1;
      outcomes.push({
        shopId: shop.id,
        shopName: shop.shop_name,
        adapterType: "push_ingest",
        status: "failed",
        itemCount: shop.product_count,
        estimatedWrites: 0,
        durationMs: Date.now() - shopStart,
        error: error.message,
      });
      continue;
    }
    const activeAdapter = shop.adapter_type === "manual" || shop.adapter_type === "ka123_api"
      ? shop.adapter_type
      : "push_ingest";
    if (!ldxpIdentity && shop.adapter_type !== activeAdapter) {
      await env.DB.prepare("UPDATE shops SET adapter_type = ? WHERE id = ?")
        .bind(activeAdapter, shop.id)
        .run();
      totalWrites += 1;
    }

    if (res.status === "unchanged") {
      skippedUnchanged += 1;
    } else {
      updatedCount += 1;
    }
    totalWrites += res.estimatedWrites;

    outcomes.push({
      shopId: shop.id,
      shopName: entry.snapshot.shopName,
      adapterType: "push_ingest",
      status: res.status,
      itemCount: res.itemCount,
      estimatedWrites: res.estimatedWrites,
      durationMs: Date.now() - shopStart,
      contentHash: res.contentHash.slice(0, 12),
      ...(res.descriptionUpdated ? { descriptionUpdated: true } : {}),
    });
  }

  const runId = crypto.randomUUID();
  const durationMs = Date.now() - startedAt;

  await env.DB.prepare(
    `INSERT INTO sync_runs (
      id, trigger_source, processed_count, skipped_unchanged, updated_count, failed_count,
      estimated_d1_writes, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      runId,
      "push",
      outcomes.length,
      skippedUnchanged,
      updatedCount,
      failedCount,
      totalWrites + 1,
      JSON.stringify(outcomes),
      nowIso,
    )
    .run();

  const summary: SyncRunSummary = {
    runId,
    triggerSource: "push",
    processedCount: outcomes.length,
    skippedUnchanged,
    updatedCount,
    failedCount,
    estimatedD1Writes: totalWrites + 1,
    durationMs,
    outcomes,
  };

  console.log(JSON.stringify({ event: "push_ingest_completed", ...summary }));
  return summary;
}

export interface AdminShopInput {
  id?: string;
  shopName?: string;
  shopUrl: string;
  canonicalUrl?: string;
  adapterType?: AdapterType;
  systemType?: ShopSystemType;
  description?: string;
  telegram?: string;
  shopSellCount?: number | null;
  staleDays?: number;
  lastSyncedAt?: string | null;
  productSummary?: Array<{ name: string; price: number }>;
}

/**
 * 批量注册或更新正式收录店铺配置（仅限管理员接口调用）
 */
export async function upsertAdminShops(
  db: D1Database,
  entries: AdminShopInput[],
): Promise<{ upserted: number }> {
  const cols = await getShopColumnCapabilities(db);
  await ensureSeedShops(db, cols);
  const nowIso = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];

  for (const item of entries) {
    const rawUrl = normalizeMarket16688Url(String(item.shopUrl || "").trim());
    if (!rawUrl) continue;
    const parsed = new URL(rawUrl);
    const id = String(item.id || `shop-${crypto.randomUUID().slice(0, 8)}`).trim();
    const shopName = String(item.shopName || parsed.hostname).trim();
    const canonicalUrl = normalizeMarket16688Url(String(item.canonicalUrl || rawUrl).trim());
    const adapterType: AdapterType = item.adapterType || "push_ingest";
    const syncSupported = adapterType !== "manual" ? 1 : 0;
    const syncState = adapterType === "manual" ? "manual" : "pending";
    const hasExplicitDescription = typeof item.description === "string";
    const description = hasExplicitDescription ? normalizeDescription(item.description) : "";
    const telegram = String(item.telegram || "").trim();
    const sellCount = typeof item.shopSellCount === "number" && Number.isFinite(item.shopSellCount) ? item.shopSellCount : null;
    const staleDays = typeof item.staleDays === "number" && Number.isFinite(item.staleDays) ? Math.max(0, Math.floor(item.staleDays)) : 0;
    const lastSyncedAt = item.lastSyncedAt ?? null;
    const summaryArr = Array.isArray(item.productSummary) ? item.productSummary.slice(0, 6) : [];
    const summaryJson = JSON.stringify(summaryArr);
    const productCount = summaryArr.length;

    const extraCols = [
      ...(cols.systemType ? ["system_type"] : []),
      ...(cols.description ? ["description"] : []),
      ...(cols.createdAt ? ["created_at"] : []),
    ];
    const extraSql = extraCols.length ? `, ${extraCols.join(", ")}` : "";
    const extraPlaceholders = extraCols.map(() => ", ?").join("");

    // 显式编号复用配置标志：WHERE 与 SET 比较相同的有效值，重复导入不维护索引或更新时间。
    let flag = 17 + extraCols.length;
    const updates: Array<[string, string]> = [
      ["shop_name", `CASE WHEN ?${flag++} = 1 THEN excluded.shop_name ELSE shops.shop_name END`],
      ["shop_url", "excluded.shop_url"],
      ["adapter_type", `CASE WHEN ?${flag++} = 1 THEN excluded.adapter_type ELSE shops.adapter_type END`],
      ...(cols.systemType ? [["system_type", `CASE WHEN ?${flag++} = 1 OR shops.system_type = 'unknown' THEN excluded.system_type ELSE shops.system_type END`] as [string, string]] : []),
      ...(cols.description ? [["description", `CASE WHEN ?${flag++} = 1 THEN excluded.description ELSE shops.description END`] as [string, string]] : []),
      ["telegram", "CASE WHEN excluded.telegram != '' THEN excluded.telegram ELSE shops.telegram END"],
      ["sync_supported", `CASE WHEN ?${flag++} = 1 THEN excluded.sync_supported ELSE shops.sync_supported END`],
      ["stale_days", `CASE WHEN ?${flag++} = 1 AND shops.last_synced_at IS NULL THEN excluded.stale_days ELSE shops.stale_days END`],
      ["shop_sell_count", "CASE WHEN excluded.shop_sell_count IS NOT NULL THEN excluded.shop_sell_count ELSE shops.shop_sell_count END"],
      ["sales_visible", "CASE WHEN excluded.shop_sell_count IS NOT NULL THEN 1 ELSE shops.sales_visible END"],
      ["product_summary_json", "CASE WHEN shops.last_synced_at IS NULL AND excluded.product_count > 0 THEN excluded.product_summary_json ELSE shops.product_summary_json END"],
      ["product_count", "CASE WHEN shops.last_synced_at IS NULL AND excluded.product_count > 0 THEN excluded.product_count ELSE shops.product_count END"],
    ];

    // 注意：created_at 仅在首次 INSERT 时写入，ON CONFLICT DO UPDATE 绝不覆盖既有收录时间
    stmts.push(
      db
        .prepare(
          `INSERT INTO shops (
            id, shop_name, shop_url, canonical_url, adapter_type, telegram, sync_supported, sync_state,
            last_synced_at, stale_days, shop_sell_count, sales_visible, product_count, product_summary_json,
            next_sync_at, updated_at${extraSql}
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${extraPlaceholders})
          ON CONFLICT(canonical_url) DO UPDATE SET
            ${updates.map(([column, value]) => `${column} = ${value}`).join(",\n            ")},
            updated_at = excluded.updated_at
          WHERE ${updates.map(([column, value]) => `shops.${column} IS NOT (${value})`).join(" OR ")}`,
        )
        .bind(
          id,
          shopName,
          rawUrl,
          canonicalUrl,
          adapterType,
          telegram,
          syncSupported,
          syncState,
          lastSyncedAt,
          staleDays,
          sellCount,
          sellCount !== null ? 1 : 0,
          productCount,
          summaryJson,
          nowIso,
          nowIso,
          ...(cols.systemType ? [persistedShopSystem(item.systemType ?? inferShopSystem(rawUrl, canonicalUrl))] : []),
          ...(cols.description ? [description] : []),
          ...(cols.createdAt ? [nowIso] : []),
          item.shopName === undefined ? 0 : 1,
          item.adapterType === undefined ? 0 : 1,
          ...(cols.systemType ? [item.systemType === undefined ? 0 : 1] : []),
          ...(cols.description ? [hasExplicitDescription ? 1 : 0] : []),
          item.adapterType === undefined ? 0 : 1,
          item.staleDays === undefined ? 0 : 1,
        ),
    );
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }
  return { upserted: stmts.length };
}

/**
 * 管理员下架店铺：级联删除在售报价并自动重算受影响的同款比价组
 */
export async function deleteShopById(
  db: D1Database, shopId: string, closure?: { shopUrl: string; closedSince: string },
): Promise<{ deleted: true; conflict?: never } | { deleted: false; conflict?: true }> {
  const shopMatch = closure ? "id = ? AND shop_url = ? AND closed_since_at = ?" : "id = ?";
  const shopParams = closure ? [shopId, closure.shopUrl, closure.closedSince] : [shopId];
  const existing = await db.prepare(`SELECT * FROM shops WHERE ${shopMatch}`).bind(...shopParams).first<ShopRecord>();
  if (!existing) return { deleted: false };

  const { results: affected } = await db.prepare("SELECT DISTINCT group_key FROM offers WHERE shop_id = ?")
    .bind(shopId).all<{ group_key: string }>();
  const affectedKeys = affected.map(row => row.group_key);

  // Recheck the closure in the deletion transaction in case another collector saw the store reopen.
  const childGuard = closure ? ` AND EXISTS (SELECT 1 FROM shops WHERE ${shopMatch})` : "";
  const childParams = closure ? [shopId, ...shopParams] : [shopId];
  try {
    const [, , , deleted] = await commitSnapshot(db, existing, [
      db.prepare(`DELETE FROM offers WHERE shop_id = ?${childGuard}`).bind(...childParams),
      db.prepare(`DELETE FROM shop_daily_snapshots WHERE shop_id = ?${childGuard}`).bind(...childParams),
      db.prepare(`DELETE FROM shops WHERE ${shopMatch}`).bind(...shopParams),
      ...prepareProductGroupWrites(db, affectedKeys, new Date().toISOString()),
    ]);
    return deleted.meta.changes ? { deleted: true } : { deleted: false };
  } catch (error) {
    if (error instanceof SnapshotConflict) return { deleted: false, conflict: true };
    throw error;
  }
}
