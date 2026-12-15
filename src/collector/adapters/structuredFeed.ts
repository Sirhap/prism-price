import type { RawOfferItem, RawShopSnapshot, ShopRecord } from "../../types";
import { structuredFeeds, type StructuredFeed, type BigejiaSource, type SupplementalSource } from "../../config/structuredFeeds";
import { MAX_SNAPSHOT_ITEMS } from "../../shared/syncLimits.mjs";
import { readShopApiStock } from "../../../public/stock-observation.mjs";
import { assertSafePublicUrl, readBoundedSnippet } from "./fetcher";
import { inferShopSystem } from "../shopSystems";
import { isNonSalePlaceholderItem } from "../etl/cleaner";

type Row = Record<string, unknown>;
type Groups = Map<StructuredFeed, RawOfferItem[]>;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 32;
const PAGE_SIZE = 100;
const normalizedUrl = (url: string) => url.replace(/\/+$/, "");
class SourceUnavailable extends Error {}

function valid(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error(`结构化报价源校验失败：${label}`);
}

function object(value: unknown): Row {
  valid(value && typeof value === "object" && !Array.isArray(value), "对象");
  return value as Row;
}

function endpoint(value: string) {
  const url = assertSafePublicUrl(value);
  valid(url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
    /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname), "HTTPS 地址");
  return url;
}

async function getBody(url: URL, signal: AbortSignal, tsv = false) {
  let response: Response;
  try {
    response = await fetch(url.href, {
      method: "GET", redirect: "manual", headers: { Accept: tsv ? "text/tab-separated-values, text/plain" : "application/json" }, signal,
    });
  } catch {
    throw new SourceUnavailable("结构化报价源暂不可用");
  }
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const allowed = tsv ? ["text/tab-separated-values", "text/plain"] : ["application/json"];
  if (response.status !== 200 || !mime || !allowed.includes(mime) ||
      Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    if (response.status >= 500) throw new SourceUnavailable(`结构化报价源 HTTP ${response.status}`);
    throw new Error(`结构化报价源响应无效 HTTP ${response.status}`);
  }
  const text = await readBoundedSnippet(response, MAX_BYTES + 1);
  valid(new TextEncoder().encode(text).length <= MAX_BYTES, "响应过大");
  return { text, headers: response.headers };
}

async function getPage(url: URL, signal: AbortSignal): Promise<Row> {
  const { text } = await getBody(url, signal);
  try { return object(JSON.parse(text)); }
  catch { throw new Error("结构化报价源 JSON 无效"); }
}

/** Use only merchant-supplied terms, not the subscription length or a default warranty. */
function titleWithTerms(row: Row): string {
  valid(typeof row.title === "string" && row.title.trim() && row.title.length <= 1000, "商品名称");
  const title = row.title.trim();
  let terms = typeof row.warranty === "string" ? row.warranty.trim() : "";
  if (/^(待核|未知|未标明|未注明|无)$/u.test(terms)) terms = "";
  const hours = row.warranty_hours;
  if (!terms && typeof hours === "number" && Number.isSafeInteger(hours) && hours > 0 && hours <= 87600) {
    terms = (row.warranty_scope === "subscription" ? "保订阅" : "质保") +
      (hours % 24 === 0 ? `${hours / 24}天` : `${hours}小时`);
  }
  if (row.account_ban_covered === false && !/(?:封号不保|不保封号)/.test(title + terms)) {
    terms = [terms, "封号不保"].filter(Boolean).join("·");
  }
  valid(terms.length <= 120, "质保字段");
  return terms && !title.includes(terms) ? `${title}【${terms}】` : title;
}

function offer(row: Row, binding: StructuredFeed, simple?: BigejiaSource): RawOfferItem {
  const id = simple ? row.id : row.itemId;
  const prefix = simple?.idPrefix ?? "";
  valid(typeof id === "string" && id.startsWith(prefix), "商品标识前缀");
  const itemKey = id.slice(prefix.length);
  valid(/^[a-zA-Z0-9_-]{1,180}$/.test(itemKey), "商品标识");
  const itemUrl = binding.productBase + itemKey;
  valid(endpoint(itemUrl).origin === endpoint(binding.shopUrls[0]).origin, "商品链接域名");
  if (!simple) valid(row.buyerUrl === itemUrl, "购买地址与商品不一致");
  return normalizedOffer(row, itemKey, itemUrl, simple ? row.status : row.stockStatus);
}

function normalizedOffer(row: Row, itemKey: string, itemUrl: string, status: unknown): RawOfferItem {
  valid(row.currency === undefined || row.currency === "CNY", "货币");
  valid(typeof row.price === "number" || typeof row.price === "string" && /^\d+(?:\.\d+)?$/.test(row.price), "单价");
  const price = Number(row.price);
  valid(Number.isFinite(price) && price >= 0.01 && price <= 1e9, "单价");
  valid(status === "in_stock" || status === "out_of_stock" || status === "unknown", "库存状态");
  const count = row.stockCount;
  valid(count == null || typeof count === "number" && Number.isSafeInteger(count) && count >= 0, "库存数量");
  const stock = readShopApiStock({ stock_count: status === "out_of_stock" || row.onSale === false ? 0 : count });
  const shopCategory = typeof row.category === "string" ? row.category.trim().slice(0, 200) : "";
  return { itemKey, itemUrl, price, shopCategory, rawName: titleWithTerms(row), ...stock };
}

function put(items: Map<string, RawOfferItem>, item: RawOfferItem) {
  valid(!items.has(item.itemKey), "重复商品");
  if (!isNonSalePlaceholderItem(item.rawName, item.shopCategory, item.price)) items.set(item.itemKey, item);
}

async function readSimple(binding: StructuredFeed, source: BigejiaSource) {
  if (inferShopSystem(binding.shopUrls[0]) === "unknown") {
    valid(endpoint(source.url).origin === endpoint(binding.shopUrls[0]).origin, "自建站报价源须与店铺同源");
  }
  const body = await getPage(endpoint(source.url), AbortSignal.timeout(10000));
  valid(body.format === source.format && body.currency === "CNY" &&
    Array.isArray(body.items) && body.items.length <= MAX_SNAPSHOT_ITEMS, "bigejia.v1");
  const items = new Map<string, RawOfferItem>();
  for (const row of body.items) put(items, offer(object(row), binding, source));
  valid(items.size, "bigejia.v1 无有效商品");
  return [...items.values()];
}

/** Standard catalogs are additive only. They never authorize a self-hosted shop. */
async function readSupplement(binding: StructuredFeed, source: SupplementalSource): Promise<RawOfferItem[]> {
  const url = endpoint(source.url);
  const origin = endpoint(binding.shopUrls[0]).origin;
  valid(url.origin === origin, "补充源须与店铺同源");
  const items = new Map<string, RawOfferItem>();
  const signal = AbortSignal.timeout(30000);
  const add = (id: string, title: unknown, link: unknown, price: unknown, status: unknown) => {
    valid(/^[a-zA-Z0-9_-]{1,180}$/.test(id), "补充源商品标识");
    valid(typeof link === "string" && link.length <= 2048 && endpoint(link).origin === origin, "补充源商品链接");
    put(items, normalizedOffer({ title, price }, id, link, status));
  };
  if (source.format === "google.merchant.tsv") {
    // Strict plain TSV subset: never split quoted tabs/newlines into additional offers.
    const { text } = await getBody(url, signal, true);
    const lines = text.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
    const keys = lines.shift()!.split("\t");
    valid(keys.length <= 256 && new Set(keys).size === keys.length && ["id", "title", "link", "availability", "price"].every(k => keys.includes(k)) &&
      lines.length <= MAX_SNAPSHOT_ITEMS, "Google Merchant TSV 表头或行数");
    for (const line of lines) {
      const values = line.split("\t");
      valid(values.length === keys.length && !values.some(v => v.startsWith('"')), "Google Merchant TSV 行");
      const value = (key: string) => values[keys.indexOf(key)];
      const price = /^(\d+(?:\.\d{1,2})?) CNY$/.exec(value("price"));
      valid(price, "Google Merchant CNY 价格");
      const status = value("availability").replace(/ /g, "_");
      if (status === "preorder" || status === "backorder") continue;
      add(value("id"), value("title"), value("link"), price[1], status);
    }
  } else {
    url.searchParams.set("per_page", String(PAGE_SIZE));
    url.searchParams.set("orderby", "id");
    url.searchParams.set("order", "asc");
    let pages = 1, total = -1;
    for (let page = 1; page <= pages; page++) {
      url.searchParams.set("page", String(page));
      const { text, headers } = await getBody(url, signal);
      const rows: unknown = JSON.parse(text);
      valid(Array.isArray(rows) && rows.length <= PAGE_SIZE, "WooCommerce 商品列表");
      const count = headers.get("X-WP-Total"), pageCount = headers.get("X-WP-TotalPages");
      if (count !== null || pageCount !== null || page > 1) {
        valid(count && pageCount && /^\d+$/.test(count) && /^\d+$/.test(pageCount), "WooCommerce 分页头");
        if (page === 1) { total = Number(count); pages = Number(pageCount); }
        valid(Number(count) === total && Number(pageCount) === pages && pages <= MAX_PAGES &&
          pages === Math.ceil(total / PAGE_SIZE) && rows.length === Math.min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE),
          "WooCommerce 分页不完整");
      }
      for (const raw of rows) {
        const row = object(raw);
        const prices = object(row.prices);
        if ((row.type !== undefined && row.type !== "simple") || prices.price_range != null ||
          (Array.isArray(row.variations) && row.variations.length) || row.is_on_backorder === true) continue;
        valid(typeof row.id === "number" && Number.isSafeInteger(row.id) && row.id > 0 &&
          typeof row.is_in_stock === "boolean" && prices.currency_code === "CNY" &&
          typeof prices.currency_minor_unit === "number" && Number.isInteger(prices.currency_minor_unit) &&
          prices.currency_minor_unit >= 0 && prices.currency_minor_unit <= 6 &&
          typeof prices.price === "string" && /^\d+$/.test(prices.price) && Number.isSafeInteger(Number(prices.price)),
          "WooCommerce ID、库存或价格");
        add(String(row.id), row.name, row.permalink, Number(prices.price) / 10 ** prices.currency_minor_unit,
          row.is_in_stock ? "in_stock" : "out_of_stock");
      }
    }
  }
  return [...items.values()];
}

/** Parse pages into small normalized records; never cache descriptions, IDs from unbound shops or raw payloads. */
async function readItems(url: string, bindings: readonly StructuredFeed[]): Promise<Groups> {
  const feed = endpoint(url);
  feed.searchParams.set("stockMode", "all");
  feed.searchParams.set("stock", "all");
  feed.searchParams.set("pageSize", String(PAGE_SIZE));
  const groups = new Map(bindings.map(binding => [binding, new Map<string, RawOfferItem>()]));
  const byShop = new Map(bindings.flatMap(binding => binding.shopUrls.map(alias => [normalizedUrl(alias), binding] as const)));
  const signal = AbortSignal.timeout(40000);
  let pages = 1, version = "", size = 0, total = 0;
  for (let page = 1; page <= pages; page++) {
    feed.searchParams.set("page", String(page));
    let data: Row;
    try { data = await getPage(feed, signal); }
    catch (error) {
      if (page > 1) throw new Error("结构化报价源分页中断，未更新");
      throw error;
    }
    valid(data.ok === true && data.schema_version === "2.1" && data.page === page &&
      data.stockMode === "all" && data.compactMode !== true && Array.isArray(data.items) &&
      (data.currency === undefined || data.currency === "CNY"), "items.v2");
    if (page === 1) {
      valid(typeof data.data_version === "string" && data.data_version && Number.isSafeInteger(data.total) &&
        Number.isSafeInteger(data.pageSize) && Number.isSafeInteger(data.totalPages), "分页元数据");
      version = data.data_version;
      total = Number(data.total);
      size = Number(data.pageSize);
      pages = Number(data.totalPages);
      valid(size > 0 && size <= PAGE_SIZE && total > 0 && total <= MAX_SNAPSHOT_ITEMS &&
        pages <= MAX_PAGES && pages === Math.ceil(total / size), "分页上限");
    }
    valid(data.data_version === version && data.total === total && data.pageSize === size && data.totalPages === pages &&
      data.items.length === Math.min(size, total - (page - 1) * size), "跨页版本或条数变化");
    for (const raw of data.items) {
      const row = object(raw);
      const binding = typeof row.shopUrl === "string" && byShop.get(normalizedUrl(row.shopUrl));
      if (!binding) continue;
      const source = binding.source;
      valid(source.format === "items.v2" && row.shopCode === source.shopCode && row.shopId === source.shopId, "门店身份");
      put(groups.get(binding)!, offer(row, binding));
    }
  }
  return new Map([...groups].map(([binding, items]) => [binding, [...items.values()]]));
}

/** One cache per sync batch; never share promises across Worker requests. */
export function createStructuredFeeds(config: readonly StructuredFeed[] = structuredFeeds) {
  const requests = new Map<string, Promise<Groups>>();
  const byShop = new Map<string, StructuredFeed>();
  for (const binding of config) {
    for (const alias of binding.shopUrls) {
      const key = normalizedUrl(alias);
      valid(!byShop.has(key), "门店重复绑定");
      byShop.set(key, binding);
    }
  }
  return {
    shopUrls: [...byShop.keys()],
    resolve(shopUrl: string) { return byShop.get(normalizedUrl(shopUrl)); },
    async fetchSnapshot(shop: ShopRecord, binding: StructuredFeed) {
      valid(byShop.get(normalizedUrl(shop.shop_url)) === binding, "门店不匹配");
      const { source } = binding;
      if (inferShopSystem(shop.shop_url) === "unknown") {
        valid(source.format === "bigejia.v1", "自建站须先验证 bigejia.v1");
        valid(endpoint(shop.shop_url).origin === endpoint(source.url).origin, "自建站报价源须与店铺同源");
      }
      let items: RawOfferItem[] | undefined;
      let supplementalFormat: SupplementalSource["format"] | undefined;
      let format = source.format;
      if (source.format === "bigejia.v1") {
        items = await readSimple(binding, source);
        if (binding.supplement) {
          // A companion catalog cannot override a primary quote or authorize a sync on its own.
          const more = await readSupplement(binding, binding.supplement);
          const ids = new Set(items.map(item => item.itemKey));
          items.push(...more.filter(item => !ids.has(item.itemKey)));
          valid(items.length <= MAX_SNAPSHOT_ITEMS, "合并商品上限");
          supplementalFormat = binding.supplement.format;
        }
      } else {
        let request = requests.get(source.url);
        if (!request) {
          request = readItems(source.url, config.filter(b => b.source.format === "items.v2" && b.source.url === source.url));
          requests.set(source.url, request);
        }
        try { items = (await request).get(binding); }
        catch (error) {
          if (!(error instanceof SourceUnavailable) || !source.fallback) throw error;
          format = source.fallback.format;
          items = await readSimple(binding, source.fallback);
        }
      }
      valid(items?.length, "无有效商品，保留原报价");
      const snapshot: RawShopSnapshot = {
        shopName: shop.shop_name, canonicalUrl: shop.canonical_url || shop.shop_url, telegram: shop.telegram || "",
        shopSellCount: shop.shop_sell_count, salesVisible: !!shop.sales_visible,
        depositVisible: !!shop.deposit_visible, depositMoney: shop.deposit_money, items: [...items],
      };
      return { snapshot, format, supplementalFormat };
    },
  };
}
