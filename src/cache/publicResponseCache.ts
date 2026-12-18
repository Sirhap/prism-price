import { normalizeProductQuery, normalizeShopBrands, normalizeShopSort, positiveInteger, productListPagination, PUBLIC_PRODUCT_RESULT_LIMIT, SHOP_PRODUCTS_PATH } from "../routes/search";
import { stockCatalogWindowStart, STOCK_CATALOG_WINDOW_SECONDS } from "../routes/productStockFilter";
import { normalizeShopSystem } from "../collector/shopSystems";
import { responseStore, type ResponseStore } from "./responseStore";

export const PUBLIC_FRESH_SECONDS = 600;
export const PUBLIC_RETAIN_SECONDS = 86400;
const FILTERED_RESULTS_FRESH_SECONDS = 30;
const PREFIX = "/__prism_public_cache__/v2";

const SITEMAP_PATHS = new Set(["/sitemap.xml", "/sitemap-shops.xml", "/sitemap-products.xml"]);
const LLMS_PATHS = new Set(["/llms.txt", "/llms-full.txt"]);

export function isPublicCacheRequest(request: Request): boolean {
  const url = new URL(request.url);
  if (request.method !== "GET" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      SHOP_PRODUCTS_PATH.test(url.pathname)) return false;
  // Product reads only consume credentials in full mode. Public product data is identical for every caller.
  if (url.pathname === "/api/products") return url.searchParams.get("full") !== "1";
  return !request.headers.has("Authorization") && url.searchParams.get("fields")?.trim() !== "sync" &&
    (url.pathname === "/catalog" || url.pathname.startsWith("/catalog/") || SITEMAP_PATHS.has(url.pathname) || LLMS_PATHS.has(url.pathname) ||
      (url.pathname === "/api/shops" && url.searchParams.has("page")) ||
      /^\/api\/shops\/[^/]+$/.test(url.pathname));
}

function isCatalogCursorListPath(pathname: string): boolean {
  return (
    pathname === "/catalog/shops/" ||
    pathname === "/catalog/products/" ||
    pathname === "/catalog/integration-codes/" ||
    pathname === "/catalog/integration-codes" ||
    /^\/catalog\/brands\/[^/]+\/$/.test(pathname)
  );
}

/** 只纳入会改变公开结果的参数；忽略随机追踪参数，并统一旧别名、默认值与分页边界。 */
export function publicCacheKey(request: Request): Request {
  const url = new URL(request.url);
  const key = new URL(PREFIX + url.pathname, url.origin);
  const source = url.searchParams;
  if (isCatalogCursorListPath(url.pathname)) {
    key.searchParams.set("after", source.get("after") || "");
    if (source.has("page")) key.searchParams.set("page", source.get("page") || "");
  } else if (url.pathname === "/sitemap-shops.xml" || url.pathname === "/sitemap-products.xml") {
    key.searchParams.set("page", String(positiveInteger(source.get("page"), 1, 100)));
  } else if (url.pathname === "/api/products") {
    const offerKey = (source.get("offerKey") || "").trim();
    if (offerKey) {
      key.searchParams.set("offerKey", offerKey);
      for (const filter of ["hideRecentOutOfStock", "hideLastSyncOutOfStock"]) {
        if (source.get(filter) === "1") key.searchParams.set(filter, "1");
      }
    } else {
      const normalized = normalizeProductQuery(source);
      const { page, pageSize } = productListPagination(source);
      for (const [name, value] of Object.entries(normalized.appliedFilters)) key.searchParams.set(name, String(value));
      for (const [name, value] of Object.entries(normalized.appliedPriceRange)) if (value !== null) key.searchParams.set(name, String(value));
      key.searchParams.set("page", String(page));
      key.searchParams.set("pageSize", String(pageSize));
      key.searchParams.set("resultLimit", String(PUBLIC_PRODUCT_RESULT_LIMIT));
      key.searchParams.set("facets", source.get("facets") === "0" ? "0" : "1");
    }
  } else if (url.pathname === "/api/shops") {
    const flag = (name: string) => ["1", "true", "yes"].includes((source.get(name) || "").trim().toLowerCase());
    key.searchParams.set("q", (source.get("q") || "").trim());
    key.searchParams.set("systemType", normalizeShopSystem(source.get("systemType")) || "all");
    key.searchParams.set("sort", normalizeShopSort(source.get("sort")));
    key.searchParams.set("onlyInStock", flag("onlyInStock") || flag("hasProducts") ? "1" : "0");
    for (const name of ["hasIntegrationCode", "hasDescription"]) key.searchParams.set(name, flag(name) ? "1" : "0");
    key.searchParams.set("brands", normalizeShopBrands(source).join(","));
    if (source.has("page")) {
      key.searchParams.set("page", String(positiveInteger(source.get("page"), 1, 1_000_000)));
      key.searchParams.set("pageSize", String(positiveInteger(source.get("pageSize"), 36, 100)));
    }
  }
  key.searchParams.sort();
  return new Request(key, { method: "GET" });
}

export function isDailyD1Limit(error: unknown): boolean {
  return /D1.*(?:exceeded.*daily.*(?:read|write).*limit|daily.*(?:read|write).*limit.*exceeded)/i.test(String(error));
}

function nextReset(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
}

export function quotaUnavailable(now = Date.now(), noDatabaseAttempt = false): Response {
  return Response.json({ error: "今日数据访问额度已用完，请稍后再试。", code: "D1_DAILY_LIMIT" }, {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": String(Math.max(1, Math.ceil((nextReset(now) - now) / 1000))), "X-D1-Rows-Read": noDatabaseAttempt ? "0" : "unknown" },
  });
}

function cachedResponse(response: Response, maxAge: number, stale = false, originAttempted = false): Response {
  const headers = new Headers(response.headers);
  headers.delete("X-Prism-Stored-At");
  headers.set("X-Prism-Cache", stale ? "STALE" : "HIT");
  headers.set("X-D1-Rows-Read", originAttempted ? "unknown" : "0");
  headers.set("X-D1-Queries", originAttempted ? "unknown" : "0");
  headers.set("Cache-Control", stale ? "no-store" : `public, max-age=${maxAge}`);
  if (stale) headers.set("X-Data-Stale", "1");
  return new Response(response.body, { status: response.status, headers });
}

/**
 * 公开结果新鲜10分钟（分页店铺列表、赞助排序和库存筛选30秒）、成功副本最长保留24小时。限额触发后在当前节点熔断至UTC零点；
 * 有匹配副本则回退，没有副本返回明确503，不把其它搜索结果冒充当前结果。
 * Cache API按节点缓存且可能被淘汰，不是持久备份。
 */
export async function withPublicResponseCache(
  request: Request,
  load: () => Promise<Response>,
  store: ResponseStore = responseStore(),
  now: () => number = Date.now,
): Promise<Response> {
  if (!isPublicCacheRequest(request)) return load();
  const key = publicCacheKey(request);
  const url = new URL(request.url);
  const time = now();
  const stockFiltered = url.pathname === "/api/products" &&
    ["hideRecentOutOfStock", "hideLastSyncOutOfStock"].some(filter => url.searchParams.get(filter) === "1");
  const rankedProducts = url.pathname === "/api/products" && new URL(key.url).searchParams.get("sort") === "relevance";
  const useShortCache = url.pathname === "/api/shops" || stockFiltered || rankedProducts;
  const freshSeconds = useShortCache ? FILTERED_RESULTS_FRESH_SECONDS : PUBLIC_FRESH_SECONDS;
  // List statistics and their responses must expire within the same stock window.
  const stockWindow = (stockFiltered || rankedProducts) && !url.searchParams.get("offerKey")?.trim() ? stockCatalogWindowStart(time) : undefined;
  const browserMaxAge = stockWindow === undefined ? Math.min(60, freshSeconds)
    : Math.floor((stockWindow + STOCK_CATALOG_WINDOW_SECONDS * 1000 - time) / 1000);
  const blockUrl = new URL(PREFIX + "/quota/" + new Date(time).toISOString().slice(0, 10), request.url);
  const blockKey = new Request(blockUrl);
  const match = async (target: Request) => {
    try { return await store.match(target); }
    catch { return undefined; }
  };
  const put = async (target: Request, value: Response) => {
    try { await store.put(target, value); }
    catch (error) { console.warn(JSON.stringify({ event: "public_cache_write_failed", error: String(error) })); }
  };
  let saved = await match(key);
  const storedAt = saved ? Number(saved.headers.get("X-Prism-Stored-At")) : NaN;
  const age = time - storedAt;
  if (!Number.isFinite(age) || age < 0 || age > PUBLIC_RETAIN_SECONDS * 1000) saved = undefined;
  if (saved && age <= freshSeconds * 1000 && (stockWindow === undefined || storedAt >= stockWindow)) {
    return cachedResponse(saved, Math.min(browserMaxAge, freshSeconds - Math.floor(age / 1000)));
  }
  if (await match(blockKey)) return saved ? cachedResponse(saved, 0, true) : quotaUnavailable(time, true);

  try {
    const response = await load();
    if (response.status >= 500 && saved) return cachedResponse(saved, 0, true, true);
    const publicResponse = response.ok && response.headers.get("Cache-Control")?.startsWith("public,") && !response.headers.has("Set-Cookie");
    if (publicResponse) {
      const stored = response.clone();
      const headers = new Headers(stored.headers);
      headers.set("Cache-Control", `public, max-age=${PUBLIC_RETAIN_SECONDS}`);
      headers.set("X-Prism-Stored-At", String(time));
      headers.delete("X-Prism-Cache");
      headers.delete("X-Data-Stale");
      await put(key, new Response(stored.body, { status: stored.status, headers }));
    }
    const headers = new Headers(response.headers);
    headers.set("X-Prism-Cache", publicResponse ? "MISS" : "BYPASS");
    if (publicResponse) headers.set("Cache-Control", `public, max-age=${browserMaxAge}`);
    else if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    if (isDailyD1Limit(error)) {
      await put(blockKey, new Response("quota", { headers: { "Cache-Control": `public, max-age=${Math.max(1, Math.ceil((nextReset(time) - time) / 1000))}` } }));
      console.warn(JSON.stringify({ event: "d1_daily_limit_circuit_open", path: new URL(request.url).pathname }));
      return saved ? cachedResponse(saved, 0, true, true) : quotaUnavailable(time);
    }
    if (saved) {
      console.warn(JSON.stringify({ event: "public_stale_on_origin_error", path: new URL(request.url).pathname }));
      return cachedResponse(saved, 0, true, true);
    }
    throw error;
  }
}
