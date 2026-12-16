/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { handleApiRequest, handleGetProducts } from "../src/routes/api";
import references from "./fixtures/read-budget-reference.json";
import { observeD1 } from "../src/observability/d1Metrics";
import { PUBLIC_PRODUCT_RESULT_LIMIT } from "../src/routes/search";
import { resolveProductStockFilter } from "../src/routes/productStockFilter";

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1000)
    INSERT INTO shops (id,shop_name,shop_url,canonical_url,adapter_type,system_type,next_sync_at,updated_at,product_count)
    SELECT 's-'||x, '基准店铺 '||x, 'https://bench.example/shop/'||x, 'https://bench.example/shop/'||x,
      'manual','other','2026-11-12','2026-11-12',20 FROM n`).run();
  await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<6000)
    INSERT INTO product_groups (group_key,display_name,brand_group,shop_category,attr_type,attr_plan,attr_duration,attr_sms,
      min_price,median_price,max_price,shop_count,offer_count,lead_shop_id,lead_shop_name,lead_shop_url,lead_item_url,stock_status,offers_preview_json,updated_at)
    SELECT 'g-'||x,
      (CASE x%3 WHEN 0 THEN 'Codex' WHEN 1 THEN 'Claude' ELSE 'Gemini' END)||' 基准规格 '||x,
      CASE x%3 WHEN 0 THEN 'Codex' WHEN 1 THEN 'Claude' ELSE 'Gemini' END, 'AI',
      CASE x%4 WHEN 0 THEN 'ready' WHEN 1 THEN 'recharge' WHEN 2 THEN 'api' ELSE 'cdk' END,
      CASE x%5 WHEN 0 THEN 'plus' WHEN 1 THEN 'pro' WHEN 2 THEN 'business' WHEN 3 THEN 'free' ELSE 'advanced' END,
      CASE x%4 WHEN 0 THEN 'month' WHEN 1 THEN 'quarter' WHEN 2 THEN 'year' ELSE '' END,
      CASE WHEN x%11=0 THEN 'service' ELSE '' END,
      1+x%500,6+x%500,11+x%500,1+x%10,1+x%10,'s-'||(1+x%1000),'基准店铺 '||(1+x%1000),
      'https://bench.example/shop/'||(1+x%1000),'https://bench.example/item/'||x,'normal','[]','2026-11-12' FROM n`).run();
  await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<18000)
    INSERT INTO offers (id,shop_id,group_key,raw_name,clean_name,brand_group,price,item_url,updated_at)
    SELECT 'o-'||x,'s-'||(1+x%1000),'g-'||(1+x%6000),'基准商品','基准商品','Codex',10,'https://bench.example/item/'||x,'2026-11-12' FROM n`).run();
});

it("缺货候选查询只读取覆盖索引和店铺表", async () => {
  const stock = await resolveProductStockFilter(env.DB, true);
  expect(stock).not.toBeNull();
  const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${stock!.hiddenOffersSql}`)
    .bind(...stock!.params).all<{ detail: string }>();
  expect(results.some(row => row.detail.includes("USING COVERING INDEX idx_offers_zero_stock_cover"))).toBe(true);
});

it("自托管静态页复用 IP 封禁名单，后台操作立即生效", async () => {
  const { default: worker } = await import("../deploy/huoshan/entry");
  const { setCrawlerBlock } = await import("../src/routes/crawlerAccess");
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const ip = "192.0.2.211";
  const read = async (path: string, clientIp = ip) => {
    const measured = observeD1(env.DB);
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request(`https://self-hosted-crawler.example${path}`, {
      headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": clientIp },
    }), { ...env, DB: measured.db, SERVER_CRON_SECRET: "test" }, ctx);
    await waitOnExecutionContext(ctx);
    return { status: response.status, queries: measured.cost.queries };
  };

  expect(await read("/about/")).toEqual({ status: 200, queries: 1 });
  expect(await read("/robots.txt", "192.0.2.212")).toEqual({ status: 200, queries: 0 });
  await setCrawlerBlock(env.DB, ip, true);
  try {
    expect((await read("/about/")).status).toBe(500);
    expect(await read("/about/", "192.0.2.212")).toEqual({ status: 200, queries: 0 });
  } finally {
    await setCrawlerBlock(env.DB, ip, false);
  }
  expect((await read("/about/")).status).toBe(200);
});

it("6000商品组冷查询扫描预算与原实现对照", async () => {
  const reports: Array<{ query: string; before: number; after: number; ratio: number }> = [];
  for (const reference of references) {
    const query = reference.query;
    const request = new Request(`http://localhost/api/products?${query}`);
    const actual = observeD1(env.DB, true);
    const response = await handleApiRequest(request, { ...env, DB: actual.db });
    expect(response.status).toBe(200);
    const oldBody: Record<string, unknown> = structuredClone(reference.body);
    // 旧基准没有新增分类；该固定数据集不包含这些分类，计数应为 0。
    const oldFacets = oldBody.facets as { groups: Record<string, number> };
    for (const group of ["Kimi", "Muse", "智谱", "Augment", "Perplexity", "千问", "MiniMax", "AI视频", "AI绘图", "AI音乐", "手机卡", "游戏商品", "影音会员", "社交会员", "网盘服务", "生活优惠", "接码服务", "云手机", "软件工具", "数字素材", "组合会员"]) oldFacets.groups[group] = 0;
    const newBody = await response.json() as Record<string, unknown>;
    const visibleTotal = Math.min(Number(oldBody.total), PUBLIC_PRODUCT_RESULT_LIMIT);
    expect(newBody.visibleTotal).toBe(visibleTotal);
    oldBody.totalPages = Math.max(1, Math.ceil(visibleTotal / Number(oldBody.pageSize)));
    for (const key of ["items","total","offerTotal","shopCount","page","pageSize","totalPages","appliedFilters","appliedPriceRange","facets"]) {
      expect(newBody[key], key).toEqual(oldBody[key]);
    }
    reports.push({ query, before:reference.beforeRows, after:actual.cost.rowsRead, ratio:actual.cost.rowsRead/reference.beforeRows });
    console.log(JSON.stringify({kind:"read-budget",query,beforeRows:reference.beforeRows,after:actual.cost}));
  }
  console.log(JSON.stringify({kind:"read-budget-summary",reports}));
  expect(reports[0].after).toBeLessThan(9000);
  expect(reports.every((report) => report.after < report.before * 0.4)).toBe(true);
});

it("缓存命中零读取，商品与店铺翻页只取当前页，Cookie和随机参数不能绕缓存", async () => {
  const { default: worker } = await import('../src/index');
  const { createExecutionContext, waitOnExecutionContext } = await import('cloudflare:test');
  const measurements: Array<{ name:string; rows:number; queries:number }> = [];
  const load = async (name: string, path: string, cookie = false, status = 200) => {
    const observed = observeD1(env.DB);
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request(`https://budget-warm.example${path}`, { headers: cookie ? { Cookie:'theme=dark' } : {} }), {...env,DB:observed.db}, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status,name).toBe(status);
    measurements.push({name,rows:observed.cost.rowsRead,queries:observed.cost.queries});
    expect(observed.cost.rowsWritten,name).toBe(0);
    return {response,cost:observed.cost};
  };
  await load('cold-default','/api/products?page=1&pageSize=12');
  const hit = await load('public-hit-cookie','/api/products?pageSize=12&page=1&random=abc',true);
  expect(hit.cost.rowsRead).toBe(0);
  expect(hit.response.headers.get('X-D1-Rows-Read')).toBe('0');
  const next = await load('page-two','/api/products?page=2&pageSize=12&facets=0');
  expect(next.cost.rowsRead).toBeLessThan(200);
  const narrow = await load('narrow-filter','/api/products?page=1&pageSize=12&group=Codex&type=ready&plan=plus');
  expect(narrow.cost.rowsRead).toBeLessThan(500);
  await load('cold-search','/api/products?page=1&pageSize=12&q=规格%205');
  const searchNext = await load('search-page-two','/api/products?page=2&pageSize=12&q=规格%205&facets=0');
  expect(searchNext.cost.rowsRead).toBeLessThan(200);
  await load('cold-shops','/api/shops?page=1&pageSize=12');
  const shopsNext = await load('shops-page-two','/api/shops?page=2&pageSize=12');
  expect(shopsNext.cost.rowsRead).toBeLessThan(200);
  const empty = await load('out-of-range','/api/products?page=1000000&pageSize=12',false,400);
  expect(empty.cost.queries).toBe(0);
  console.log(JSON.stringify({kind:'warm-read-budget',measurements}));
});

it("自托管入口复用统计且数据库版本变化后更新筛选结果", async () => {
  const { default: worker } = await import("../deploy/huoshan/entry");
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const query = "minPrice=0&maxPrice=20&sort=price-asc&facets=0";
  const read = async (pageSize: number) => {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request(`https://self-hosted-stats.example/api/products?${query}&pageSize=${pageSize}`,
        { headers: { "User-Agent": "Mozilla/5.0" } }),
      { ...env, SERVER_CRON_SECRET: "test" }, ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    return response.json<{ total: number; items: Array<{ id: string }> }>();
  };

  const first = await read(1);
  const second = await read(2);
  expect(second.total).toBe(first.total);
  expect(second.items[0]).toEqual(first.items[0]);

  await env.DB.prepare("UPDATE product_groups SET min_price = 999, updated_at = '2030-01-01' WHERE group_key = 'g-3000'").run();
  try {
    const updated = await read(3);
    expect(updated.total).toBe(first.total - 1);
    const direct = await handleGetProducts(new URL(`http://localhost/api/products?${query}&pageSize=3`), env);
    expect(await direct.json()).toEqual(updated);
  } finally {
    await env.DB.prepare("UPDATE product_groups SET min_price = 1, updated_at = '2026-11-12' WHERE group_key = 'g-3000'").run();
  }
});

it("公开商品只能翻到展示上限，完整分页需要已有同步密钥", async () => {
  const { default: worker } = await import("../src/index");
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const load = async (query: string, headers?: HeadersInit) => {
    const observed = observeD1(env.DB);
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request(`https://budget-product-list.example/api/products?${query}`, { headers }),
      { ...env, DB: observed.db }, ctx);
    await waitOnExecutionContext(ctx);
    return { response, queries: observed.cost.queries };
  };

  const options = "page=7&pageSize=47&sort=price-asc&facets=0";
  const page = await load(options);
  expect(page.response.status).toBe(200);
  const body = await page.response.json<{ items: unknown[]; total: number; totalPages: number; visibleTotal: number }>();
  expect(body).toMatchObject({ total: 6000, totalPages: 7, visibleTotal: PUBLIC_PRODUCT_RESULT_LIMIT });
  expect(body.items).toHaveLength(PUBLIC_PRODUCT_RESULT_LIMIT - 6 * 47);

  const tooFar = await load("page=7&pageSize=50&q=基准&hideRecentOutOfStock=1", { "CF-Connecting-IP": "192.0.2.7" });
  expect(tooFar.response.status).toBe(400);
  expect(tooFar.response.headers.get("Cache-Control")).toBe("no-store");
  expect(await tooFar.response.json()).toMatchObject({ code: "PRODUCT_RESULT_LIMIT", limit: PUBLIC_PRODUCT_RESULT_LIMIT });
  expect(tooFar.queries).toBe(0);

  expect((await load(`${options}&full=1`, { Authorization: "Bearer invalid" })).response.status).toBe(401);
  const authorized = await load(`${options}&full=1`, { Authorization: `Bearer ${env.INGEST_SECRET}`, "User-Agent": "curl/8.1" });
  expect(authorized.response.status).toBe(200);
  expect(authorized.response.headers.get("Cache-Control")).toBe("private, no-store");
  const full = await authorized.response.json<typeof body>();
  expect(full).toMatchObject({ total: 6000, totalPages: 128, visibleTotal: 6000 });
  expect(full.items).toHaveLength(47);
  expect(full.items.slice(0, body.items.length)).toEqual(body.items);
  const missingKey = await load(`${options}&full=1`);
  expect(missingKey.response.status).toBe(401);
  expect(missingKey.queries).toBe(0);

  const detail = await load("offerKey=g-500&page=10000");
  expect(detail.response.status).toBe(200);
  expect(await detail.response.json()).toMatchObject({ items: [{ id: "g-500" }] });
});

it("搜索排序只读取公开窗口，授权完整读取与公开缓存互不影响", async () => {
  const { default: worker } = await import("../src/index");
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const read = async (origin: string, full: boolean) => {
    const observed = observeD1(env.DB, true);
    const ctx = createExecutionContext();
    const query = `q=基准&page=7&pageSize=47&sort=price-asc&facets=0${full ? "&full=1" : ""}`;
    const response = await worker.fetch(new Request(`${origin}/api/products?${query}`, {
      headers: full ? { Authorization: `Bearer ${env.INGEST_SECRET}` } : undefined,
    }), { ...env, DB: observed.db }, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    const body = await response.json<{ items: Array<{ id: string }>; total: number }>();
    const order = observed.cost.statements.find(statement =>
      statement.sql.startsWith("SELECT group_key FROM json_each(?) AS matched"));
    expect(order).toBeDefined();
    return { body, orderBytes: order!.resultBytes };
  };

  for (const [origin, firstFull] of [
    ["https://window-first.example", false], ["https://complete-first.example", true],
  ] as const) {
    const first = await read(origin, firstFull);
    const second = await read(origin, !firstFull);
    const limited = firstFull ? second : first;
    const complete = firstFull ? first : second;
    expect(limited.body.total).toBe(6000);
    expect(limited.body.items).toHaveLength(PUBLIC_PRODUCT_RESULT_LIMIT - 6 * 47);
    expect(complete.body.items).toHaveLength(47);
    expect(complete.body.items.slice(0, limited.body.items.length)).toEqual(limited.body.items);
    expect(complete.orderBytes).toBeGreaterThan(limited.orderBytes * 4);
  }
});

it("整店报价必须通过密钥鉴权，历史共享缓存也不能绕过", async () => {
  const { default: worker } = await import("../src/index");
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const { publicCacheKey } = await import("../src/cache/publicResponseCache");
  const url = "https://budget-shop-quotes.example/api/shops/s-2/products";
  const legacyKey = publicCacheKey(new Request(url));
  await caches.default.put(legacyKey, Response.json({ legacy: true }, {
    headers: { "Cache-Control": "public, max-age=3600", "X-Prism-Stored-At": String(Date.now()) },
  }));
  const read = async (authorization?: string, suffix = "") => {
    const measured = observeD1(env.DB);
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request(url + suffix, {
      headers: authorization ? { Authorization: authorization } : {},
    }), { ...env, DB: measured.db }, ctx);
    await waitOnExecutionContext(ctx);
    return { response, cost: measured.cost };
  };
  const anonymous = await read();
  expect(anonymous.response.status).toBe(401);
  expect(anonymous.response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(anonymous.cost.queries).toBe(0);
  expect((await read(undefined, "?page=1&pageSize=1")).response.status).toBe(401);
  expect((await read("Bearer incorrect")).response.status).toBe(401);

  const sync = await read(`Bearer ${env.INGEST_SECRET}`, "?page=1&pageSize=1");
  expect(sync.response.status).toBe(200);
  expect(sync.response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(sync.response.headers.has("X-Prism-Cache")).toBe(false);
  const body = await sync.response.json<{ shop: { id: string; productItems: unknown[] } }>();
  expect(body.shop.id).toBe("s-2");
  expect(body.shop.productItems).toHaveLength(18);
  expect((await read()).response.status).toBe(401);

  const ctx = createExecutionContext();
  const profile = await worker.fetch(new Request(url.replace(/\/products$/, "")), env, ctx);
  await waitOnExecutionContext(ctx);
  expect(profile.status).toBe(200);
  const publicInfo = await profile.json<{ shop: { id: string; productItems?: unknown[] } }>();
  expect(publicInfo.shop.id).toBe("s-2");
  expect(publicInfo.shop.productItems).toBeUndefined();
});

it("数据版本改变后统计重新加载，不继续复用旧计数", async () => {
  const { default: worker } = await import('../src/index');
  const { createExecutionContext, waitOnExecutionContext } = await import('cloudflare:test');
  const load = async (size: number) => {
    const ctx=createExecutionContext();
    const response=await worker.fetch(new Request(`https://budget-version.example/api/products?page=1&pageSize=${size}&price=under-10`),env,ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    return response.json() as Promise<{total:number;items:Array<{minPrice:number}>}>;
  };
  const before=await load(12);
  await env.DB.prepare("UPDATE product_groups SET min_price=9999, updated_at='2099-01-01' WHERE group_key='g-500'").run();
  const after=await load(13); // 新分页键不复用10分钟完整响应，验证统计版本探测。
  expect(after.total).toBe(before.total-1);
  expect(after.items.every(item=>item.minPrice<10)).toBe(true);
});

it("库存筛选的首屏与翻页有独立读取预算", async () => {
  const { default: worker } = await import("../src/index");
  const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
  const time = Date.parse("2026-11-27T04:20:05Z");
  await env.DB.prepare("UPDATE offers SET stock_count = 0, last_observed_at = ? WHERE id IN (SELECT id FROM offers ORDER BY id LIMIT 180)")
    .bind(new Date(time - 1000).toISOString()).run();
  await env.DB.prepare("UPDATE shops SET last_closed_at = ? WHERE id IN ('s-420', 's-421')")
    .bind(new Date(time - 1000).toISOString()).run();
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  const load = async (page: number, flags: string, host = "budget-stock.example") => {
    const measured = observeD1(env.DB, true);
    const ctx = createExecutionContext();
    const url = new URL("/api/products", "https://" + host);
    url.search = "page=" + page + "&pageSize=6&" + flags;
    const response = await worker.fetch(new Request(url), { ...env, DB: measured.db }, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    expect(measured.cost.rowsWritten).toBe(0);
    const body = await response.json<{ items: Array<{ id: string }>; total: number; catalogGroups?: Record<string, number> }>();
    expect(body.items).toHaveLength(6);
    return { body, rows: measured.cost.rowsRead, bytes: measured.cost.statements.reduce((sum, row) => sum + row.resultBytes, 0) };
  };
  try {
    const baseline = observeD1(env.DB, true);
    const old = await handleGetProducts(new URL("https://budget-stock-baseline.example/api/products?hideRecentOutOfStock=1&pageSize=6"),
      { ...env, DB: baseline.db }, { fullCatalog: true });
    const prior = await old.json<{ total: number; visibleTotal: number; totalPages: number }>();
    const baselineBytes = baseline.cost.statements.reduce((sum, row) => sum + row.resultBytes, 0);
    const cold = await load(1, "hideRecentOutOfStock=1");
    const visibleTotal = Math.min(prior.total, PUBLIC_PRODUCT_RESULT_LIMIT);
    expect(cold.body).toEqual({ ...prior, visibleTotal, totalPages: Math.ceil(visibleTotal / 6) });
    expect(cold.rows).toBeLessThan(baseline.cost.rowsRead);
    expect(cold.bytes).toBeLessThan(baselineBytes * 0.2);
    console.log(JSON.stringify({ kind: "stock-home-budget", beforeRows: baseline.cost.rowsRead, afterRows: cold.rows,
      beforeBytes: baselineBytes, afterBytes: cold.bytes }));
    expect(cold.body.catalogGroups).toMatchObject({ Codex: 2000, Claude: 2000, Gemini: 2000, ChatGPT: 0 });
    const pageTwo = await load(2, "hideRecentOutOfStock=1&facets=0");
    const freshPageTwo = await load(2, "hideRecentOutOfStock=1&facets=0", "localhost");
    expect(pageTwo.body).toEqual(freshPageTwo.body);
    expect(pageTwo.body.items.map((item) => item.id)).not.toEqual(cold.body.items.map((item) => item.id));
    expect(cold.rows).toBeLessThan(45_000);
    expect(pageTwo.rows).toBeLessThan(300);

    // Exercise the same origin so sort modes and stock cutoffs cannot share a wrong page.
    for (const mode of ["hideRecentOutOfStock", "hideLastSyncOutOfStock"]) {
      for (const sort of ["price-asc", "updated-desc", "relevance"]) {
        const flags = `${mode}=1&sort=${sort}`;
        const window = await load(2, flags, "ordered-window.example");
        expect(window.body).toEqual((await load(2, flags, "localhost")).body);
        expect(window.bytes).toBeLessThan(baselineBytes * 0.2);
      }
    }

    const narrowedFlags = "hideRecentOutOfStock=1&group=Codex&maxPrice=250";
    const narrowed = await load(1, narrowedFlags);
    const freshNarrowed = await load(1, narrowedFlags, "localhost");
    expect(narrowed.body).toEqual(freshNarrowed.body);
    expect(narrowed.rows).toBeLessThan(freshNarrowed.rows);
    const narrowedNext = await load(2, narrowedFlags + "&facets=0");
    const freshNarrowedNext = await load(2, narrowedFlags + "&facets=0", "localhost");
    expect(narrowedNext.body).toEqual(freshNarrowedNext.body);
    expect(narrowedNext.rows).toBeLessThan(500);
  } finally {
    clock.mockRestore();
  }
});

it("带库存筛选的精确搜索避免重算无关商品组", async () => {
  const time = Date.parse("2026-11-27T04:20:00Z");
  await env.DB.prepare(`UPDATE offers SET stock_count = 0, last_observed_at = ?
    WHERE CAST(SUBSTR(id, 3) AS INTEGER) <= 4500`).bind(new Date(time - 1000).toISOString()).run();
  const query = new URLSearchParams({ q: "规格 3999", hideRecentOutOfStock: "1", sort: "price-asc" });
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  try {
    const measured = observeD1(env.DB);
    const cached = await handleGetProducts(new URL(`https://budget-stock-search.example/api/products?${query}`),
      { ...env, DB: measured.db });
    const direct = await handleGetProducts(new URL(`http://localhost/api/products?${query}`), env);
    const result = await cached.json();
    expect(result).toEqual(await direct.json());
    expect(result).toMatchObject({ total: 1, items: [{ id: "g-3999", offerCount: 2 }] });
    console.log(JSON.stringify({ kind: "stock-search-budget", rows: measured.cost.rowsRead }));
    expect(measured.cost.rowsRead).toBeLessThan(100_000);
  } finally {
    clock.mockRestore();
  }
});

it("宽关键词和少量缺货一起查询时保持扫描预算", async () => {
  const time = Date.parse("2026-11-27T04:20:00Z");
  await env.DB.batch([
    env.DB.prepare("UPDATE shops SET last_closed_at = NULL WHERE last_closed_at IS NOT NULL"),
    env.DB.prepare("UPDATE offers SET stock_count = NULL, last_observed_at = NULL WHERE stock_count = 0"),
    env.DB.prepare(`UPDATE offers SET stock_count = 0, last_observed_at = ?
      WHERE CAST(SUBSTR(id, 3) AS INTEGER) <= 180`).bind(new Date(time - 1000).toISOString()),
  ]);
  const query = new URLSearchParams({ q: "基准", hideRecentOutOfStock: "1", sort: "updated-desc", pageSize: "6" });
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  try {
    const measured = observeD1(env.DB);
    const cached = await handleGetProducts(new URL(`https://budget-stock-broad.example/api/products?${query}`),
      { ...env, DB: measured.db });
    const direct = await handleGetProducts(new URL(`http://localhost/api/products?${query}`), env);
    const body = await cached.json();
    expect(body).toEqual(await direct.json());
    expect(body).toMatchObject({ total: 6000, visibleTotal: PUBLIC_PRODUCT_RESULT_LIMIT });
    console.log(JSON.stringify({ kind: "stock-broad-budget", rows: measured.cost.rowsRead }));
    expect(measured.cost.rowsRead).toBeLessThan(38_000);
  } finally {
    clock.mockRestore();
  }
});

it("库存推荐窗口与完整排序一致（含影响组和排名店铺之外的分页）", async () => {
  const time = Date.parse("2026-12-16T08:00:05Z");
  // A few ranked shops overlap newly hidden offers, and some quotes were observed before the 24h boundary.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO shop_rank_settings(shop_id, favorite_count)
      SELECT id, 50 FROM shops ORDER BY id LIMIT 15`),
    env.DB.prepare(`UPDATE product_groups SET offers_preview_json = (
      SELECT json_group_array(json_object('id', o.id, 'shopId', o.shop_id, 'price', o.price,
          'shopProductCount', s.product_count) ORDER BY o.price, o.id)
      FROM offers o JOIN shops s ON s.id=o.shop_id WHERE o.group_key=product_groups.group_key
    )`),
    env.DB.prepare(`UPDATE offers SET stock_count=0, last_observed_at=CASE
      WHEN CAST(SUBSTR(id,3) AS INTEGER) % 2=0 THEN ? ELSE ? END
      WHERE CAST(SUBSTR(id,3) AS INTEGER) BETWEEN 1 AND 250`)
      .bind(new Date(time - 10000).toISOString(), new Date(time - 86435000).toISOString()),
    env.DB.prepare("UPDATE shops SET last_closed_at=? WHERE id='s-10'")
      .bind(new Date(time - 20000).toISOString()),
  ]);
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  try {
    const cases = [
      ["hideRecentOutOfStock", "1", ""],
      ["hideLastSyncOutOfStock", "49", ""],
      ["hideRecentOutOfStock", "2", "&group=Codex&minPrice=5&maxPrice=50"],
    ];
    for (const [mode, page, filter] of cases) {
      const path = `/api/products?${mode}=1&sort=relevance&pageSize=6&page=${page}${filter}`;
      const actual = await handleGetProducts(new URL("https://budget-stock-rec.example" + path), env);
      const expected = await handleGetProducts(new URL("https://budget-stock-rec-baseline.example" + path), env, { fullCatalog: true });
      expect(actual.status).toBe(200);
      expect(expected.status).toBe(200);
      const actualBody = await actual.json<{ items: Array<{ id: string }>; total: number }>();
      const all = await expected.json<{ items: Array<{ id: string }>; total: number }>();
      const visibleTotal = Math.min(all.total, PUBLIC_PRODUCT_RESULT_LIMIT);
      expect(actualBody.items).toHaveLength(6);
      expect(actualBody).toEqual({ ...all, visibleTotal, totalPages: Math.ceil(visibleTotal / 6) });
    }
  } finally {
    clock.mockRestore();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM shop_rank_settings WHERE favorite_count = 50"),
      env.DB.prepare("UPDATE product_groups SET offers_preview_json='[]'"),
      env.DB.prepare("UPDATE shops SET last_closed_at=NULL WHERE id='s-10'"),
      env.DB.prepare("UPDATE offers SET stock_count=NULL, last_observed_at=NULL WHERE CAST(SUBSTR(id,3) AS INTEGER) BETWEEN 1 AND 250"),
    ]);
  }
});

it("缺少排序及时间索引的服务器快照仍能低读取翻页", async () => {
  for (const name of ["idx_pg_updated","idx_pg_shop_count","idx_pg_price","idx_pg_brand_price","idx_shops_updated","idx_shops_next_sync"]) {
    await env.DB.prepare(`DROP INDEX IF EXISTS ${name}`).run();
  }
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2026-11-13T00:21:00Z"));
  try {
    const { default: worker }=await import("../src/index");
    const { createExecutionContext,waitOnExecutionContext }=await import("cloudflare:test");
    const measurements=[];
    for (const page of [1,2]) {
      const observed=observeD1(env.DB,true);const ctx=createExecutionContext();
      const response=await worker.fetch(new Request(`https://budget-no-index.example/api/products?page=${page}&pageSize=6&facets=0`),{...env,DB:observed.db},ctx);
      await waitOnExecutionContext(ctx);
      expect(response.status).toBe(200);
      const data=await response.json() as {items:unknown[]};expect(data.items).toHaveLength(6);
      measurements.push({page,rows:observed.cost.rowsRead,queries:observed.cost.queries});
      if(page===2)expect(observed.cost.rowsRead).toBeLessThan(100);
      expect(observed.cost.statements.every(row=>!row.sql.includes("MAX("))).toBe(true);
    }
    console.log(JSON.stringify({kind:"no-index-budget",measurements}));
  } finally { clock.mockRestore(); }
});
