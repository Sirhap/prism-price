import { handleCatalogSeo } from "./routes/catalogSeo";
import {
  handleLlmsFullTxt,
  handleLlmsTxt,
  handleShardedSitemapXml,
  handleSitemapXml,
} from "./routes/seoAssets";
import { withPublicResponseCache, isDailyD1Limit, quotaUnavailable } from "./cache/publicResponseCache";
import { observeD1Invocation } from "./observability/d1Metrics";
import { assistantStreamCompletion } from "./ai/assistantStream";
import { runSyncBatch } from "./collector/scheduler";
import { handleApiRequest, isSyncCatalogRead, rejectProductListRequest, verifyAdminSecret } from "./routes/api";
import { handleAdminRoute } from "./routes/admin";
import { checkCrawlerAccess } from "./routes/crawlerAccess";
import { checkProductVerification, type ProductVerificationEnv } from "./routes/productVerification";
import { handleSponsorPublic } from "./routes/sponsors";
import { handleAiRequest } from "./routes/ai";
import { applyHtmlLocale, handleLocaleApi, isLocalizedHtmlPath, resolveRequestLocale } from "./i18n/locale";

const HOME_ASSET_PRELOADS = [
  '</styles.css?v=frontload-1>; rel=preload; as=style',
  '</i18n.js?v=tools-workbench-1>; rel=preload; as=script',
  '</select-picker.js?v=20261119-dropdowns>; rel=preload; as=script',
  '</app.js?v=sponsor-order-1>; rel=preload; as=script',
].join(", ");

/** Only preload list requests that match the exact default URL built by app.js. */
function homePreloads(url: URL): string {
  for (const key of url.searchParams.keys()) {
    if (key !== "lang" && key !== "mode" && !key.startsWith("utm_")) return HOME_ASSET_PRELOADS;
  }
  const mode = url.searchParams.get("mode");
  if (mode === "tools") return HOME_ASSET_PRELOADS;
  const data = mode === "shop"
    ? "/api/shops?page=1&pageSize=6"
    : "/api/products?hideRecentOutOfStock=1&sort=relevance&page=1&pageSize=6";
  return `${HOME_ASSET_PRELOADS}, <${data}>; rel=preload; as=fetch; crossorigin=anonymous`;
}

const router = {
  /** Worker-handled routes only; other static assets are served by Cloudflare Static Assets. */
  async fetch(request: Request, env: Env & ProductVerificationEnv, ctx: ExecutionContext, url: URL): Promise<Response> {
    try {
      const productListRejection = rejectProductListRequest(request, url);
      if (productListRejection) return productListRejection;
      // The full catalog route below independently enforces Bearer authentication.
      const verification = await checkProductVerification(request, url, env, true);
      if (verification) return verification;
      const syncReadWithCredentials = isSyncCatalogRead(request, url) && /^Bearer\s+\S/i.test(request.headers.get("Authorization") || "");
      const crawlerResponse = await checkCrawlerAccess(request, url.pathname, env.DB, ctx,
        syncReadWithCredentials ? async () => (await verifyAdminSecret(request, env)).ok : undefined);
      if (crawlerResponse) return crawlerResponse;
      if (url.pathname === '/go/open-store') return (await handleAdminRoute(request, env)) ?? new Response('Not found', {status:404});
      if (url.pathname === '/admin') return Response.redirect(new URL('/admin/', url).href, 302);
      if (url.pathname.startsWith('/admin/')) {
        const response = await env.ASSETS.fetch(request);
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        headers.set('X-Robots-Tag', 'noindex, nofollow');
        return new Response(response.body, {status:response.status,headers});
      }
      if (url.pathname === "/catalog" || url.pathname.startsWith("/catalog/")) {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
        return await withPublicResponseCache(request, () => handleCatalogSeo(url, env));
      }
      if (url.pathname === "/sitemap.xml") {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
        return await withPublicResponseCache(request, () => handleSitemapXml(url, env));
      }
      if (url.pathname === "/sitemap-shops.xml") {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
        return await withPublicResponseCache(request, () => handleShardedSitemapXml("shops", url, env));
      }
      if (url.pathname === "/sitemap-products.xml") {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
        return await withPublicResponseCache(request, () => handleShardedSitemapXml("products", url, env));
      }
      if (url.pathname === "/llms.txt") {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
        return await withPublicResponseCache(request, async () => handleLlmsTxt());
      }
      if (url.pathname === "/llms-full.txt") {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
        return await withPublicResponseCache(request, () => handleLlmsFullTxt(url, env));
      }
      if (url.pathname === "/api/locale") {
        return await handleLocaleApi(request);
      }
      if (url.pathname === "/api/sponsors" || url.pathname.startsWith("/api/sponsors/")) {
        return (await handleSponsorPublic(request, env.DB)) ?? new Response(null, { status: 404 });
      }
      if (url.pathname === "/api/ai") {
        return await handleAiRequest(request, env);
      }
      if (url.pathname.startsWith("/api/")) {
        return await withPublicResponseCache(request, async () => {
          const response = await handleApiRequest(request, env);
          if (!syncReadWithCredentials) return response;
          const headers = new Headers(response.headers);
          headers.set("Cache-Control", "private, no-store");
          return new Response(response.body, { status: response.status, headers });
        });
      }
      const assetResponse = await env.ASSETS.fetch(request);
      if ((request.method === "GET" || request.method === "HEAD") && isLocalizedHtmlPath(url.pathname)) {
        const resolved = await resolveRequestLocale(request, { lookupPublicIp: false });
        const preload = url.pathname === "/" && request.method === "GET" ? homePreloads(url) : undefined;
        return applyHtmlLocale(assetResponse, url.pathname, resolved, preload);
      }
      return assetResponse;
    } catch (error) {
      if (isDailyD1Limit(error)) return quotaUnavailable();
      const message = error instanceof Error ? error.message : "Internal server error";
      console.error(
        JSON.stringify({
          event: "unhandled_http_error",
          method: request.method,
          path: url.pathname,
          error: message,
        }),
      );
      return Response.json({ error: message }, { status: 500 });
    }
  },
};

export default {
  async fetch(request: Request, env: Env & ProductVerificationEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const observed = observeD1Invocation(env.DB, ctx, { kind: "http", path: url.pathname });
    const response = await router.fetch(request, { ...env, DB: observed.db }, observed.ctx, url);
    observed.finish(response.status, response.headers.get("X-Prism-Cache"), assistantStreamCompletion(response));
    if (!url.pathname.startsWith("/api/") && !response.headers.has("X-D1-Queries")) return response;
    // Browser diagnostics are a response-time snapshot. Background tasks and SSE are counted in logs.
    const headers = new Headers(response.headers);
    const partial = observed.cost.failedCalls > 0 || observed.cost.unmetered > 0;
    headers.set("X-D1-Rows-Read", partial ? "unknown" : String(observed.cost.rowsRead));
    headers.set("X-D1-Queries", partial ? "unknown" : String(observed.cost.queries));
    headers.set("X-D1-Accounting-Scope", "before-response");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },

  /**
   * 自动采集默认关闭，仅在维护人员显式启用后执行定时任务。
   */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (String(env.AUTO_SYNC_ENABLED).toLowerCase() !== "true") {
      console.log(JSON.stringify({ event: "automatic_sync_disabled" }));
      return;
    }
    console.log(
      JSON.stringify({
        event: "cron_triggered",
        cron: controller.cron,
        scheduledTime: new Date(controller.scheduledTime).toISOString(),
      }),
    );
    const observed = observeD1Invocation(env.DB, ctx, { kind: "scheduled" });
    observed.ctx.waitUntil(runSyncBatch({ ...env, DB: observed.db }, "cron"));
    observed.finish();
  },
} satisfies ExportedHandler<Env>;
