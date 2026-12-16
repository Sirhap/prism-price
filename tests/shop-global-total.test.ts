import { applyD1Migrations, createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import worker from "../src/index";
import { observeD1 } from "../src/observability/d1Metrics";

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1000)
    INSERT INTO shops (id,shop_name,shop_url,canonical_url,adapter_type,next_sync_at,updated_at,product_count,
      description,submitted_integration_code,product_summary_json)
    SELECT 'test-'||x, CASE WHEN x%5=0 THEN 'Needle ' ELSE 'Regular ' END || x,
      (CASE x%2 WHEN 0 THEN 'https://catfk.com/shop/' ELSE 'https://example.test/shop/' END)||x,
      (CASE x%2 WHEN 0 THEN 'https://catfk.com/shop/' ELSE 'https://example.test/shop/' END)||x,
      'manual','2026-10-01','2026-10-01',x%3,
      CASE WHEN x%7=0 THEN 'Has a description' ELSE '' END,
      CASE WHEN x%11=0 THEN 'MYCODE'||x ELSE '' END,
      CASE x%4 WHEN 2 THEN '[{"group":"Codex","count":1}]' ELSE '[{"group":"Claude","count":1}]' END
      FROM n`).run();

  await applyD1Migrations(env.LEGACY_DB, env.TEST_MIGRATIONS.slice(0, 1));
  // Simulate a legacy import with unconstrained stored labels. SQL NULL and
  // the text "null" are separate groups even if JS object keys collide.
  await env.LEGACY_DB.prepare("ALTER TABLE shops ADD COLUMN system_type TEXT").run();
  await env.LEGACY_DB.prepare(`INSERT INTO shops(id,shop_name,shop_url,canonical_url,next_sync_at,updated_at,system_type)
    VALUES('a','A','https://legacy.test/a','https://legacy.test/a','2026','2026',NULL),
          ('b','B','https://legacy.test/b','https://legacy.test/b','2026','2026','null'),
          ('c','C','https://legacy.test/c','https://legacy.test/c','2026','2026','custom-other'),
          ('d','D','https://legacy.test/d','https://legacy.test/d','2026','2026','unknown')`).run();
});

type Body = { total: number; totalAll: number; shops: Array<{systemType: string}>; facets: {systemTypes: Record<string, number>} };
const totalSql = /^SELECT COUNT\(\*\) AS total FROM shops$/;
async function get(name: string, query: string, db = env.DB, zone = name) {
  const measured = observeD1(db, true);
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://shop-global-${zone}.example/api/shops${query}`), { ...env, DB: measured.db }, ctx);
  expect(response.status).toBe(200);
  const data = await response.json<Body>();
  await waitOnExecutionContext(ctx);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
  const sha = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,"0")).join("");
  const count = measured.cost.statements.filter(s => totalSql.test(s.sql));
  console.log(JSON.stringify({ kind: "shop-total-bench", case: name,
    read: measured.cost.rowsRead, write: measured.cost.rowsWritten, countReads: count.reduce((n, row) => n + row.rowsRead, 0),
    metadata: { total: data.total, totalAll: data.totalAll, returned: data.shops.length, sha },
  }));
  expect(measured.cost.rowsWritten).toBe(0);
  return { ...data, didCountAgain: Boolean(count.length) };
}

it("reuses the unfiltered system facet while a selected system and brand still restrict the page and total", async () => {
  const plain = await get("all", "?page=1&pageSize=6");
  expect(plain.total).toBe(1000);
  expect(plain.totalAll).toBe(1000);
  expect(plain.didCountAgain).toBe(false);
  const both = await get("system-brand", "?page=1&pageSize=6&systemType=catfk&brands=Codex");
  expect(both.shops).toHaveLength(6);
  expect(both.shops.every(shop => shop.systemType === "catfk")).toBe(true);
  expect(both.total).toBe(250);
  expect(both.totalAll).toBe(1000);
  expect(both.facets.systemTypes.catfk).toBe(500);
  expect(both.didCountAgain).toBe(false);
  const warm = await get("warm-selected", "?page=1&pageSize=6&systemType=catfk", env.DB, "all");
  expect(warm.total).toBe(500);
  expect(warm.totalAll).toBe(1000);
  expect(warm.didCountAgain).toBe(false);
});

it("keeps the independent global count for every base-scope filter", async () => {
  for (const [name, filter] of [
    ["search", "q=Needle"], ["description", "hasDescription=1"],
    ["in-stock", "onlyInStock=1"], ["code", "hasIntegrationCode=1"],
  ]) {
    const row = await get(name, "?page=1&pageSize=6&" + filter);
    expect(row.total).toBeGreaterThan(0);
    expect(row.total).toBeLessThan(1000);
    expect(row.totalAll).toBe(1000);
    expect(row.didCountAgain).toBe(true);
  }
});

it("counts every row on an unknown/NULL/custom legacy schema without summing the JS facet object", async () => {
  const row = await get("legacy", "", env.LEGACY_DB);
  expect(row.total).toBe(4);
  expect(row.totalAll).toBe(4);
  expect(row.facets.systemTypes["custom-other"]).toBe(1);
  expect(row.facets.systemTypes.unknown).toBe(1);
  expect(row.didCountAgain).toBe(false);
});
