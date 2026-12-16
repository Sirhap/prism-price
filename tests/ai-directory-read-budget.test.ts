import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { handleGetShops, readAiShopDirectory } from "../src/routes/api";
import { observeD1 } from "../src/observability/d1Metrics";

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.prepare(`WITH RECURSIVE n(x) AS (
     SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1000
    ) INSERT INTO shops (id, shop_name, shop_url, canonical_url, system_type, product_count,
        description, submitted_integration_code, product_summary_json, last_synced_at, next_sync_at, updated_at)
      SELECT 's-'||x, '店铺 '||x||' @hidden_handle',
        CASE x%2 WHEN 0 THEN 'https://pay.ldxp.cn/shop/ai-' ELSE 'https://example.test/shop/' END||x,
        'https://example.test/shop/'||x,
        'other', 5 + x%7,
        CASE WHEN x%9=0 THEN '对接码：CODE_'||x WHEN x%17=0 THEN '代理对接 API 合作' ELSE '' END,
        CASE WHEN x%7=0 THEN 'SUB_'||x ELSE '' END,
        CASE x%3 WHEN 0 THEN '[{"group":"ChatGPT","count":5}]'
          WHEN 1 THEN '[{"group":"Claude","count":2},{"group":"ChatGPT","count":0}]'
          ELSE 'bad' END,
        CASE WHEN x%5=0 THEN NULL WHEN x%5=1 THEN '2026-12-02' ELSE '2026-12-01' END,
        '2026-12-02', '2026-12-02' FROM n`).run();
  await env.DB.prepare(`INSERT INTO shop_rank_settings(shop_id, manual_rank, favorite_count)
    SELECT id, CASE WHEN id IN ('s-5','s-7','s-66') THEN 2 ELSE NULL END,
      CASE WHEN id='s-66' THEN 5 ELSE 0 END FROM shops WHERE id IN ('s-5','s-7','s-66')`).run();
});

it("AI 店铺证据保持排名、类型、主营、公开对接码的口径，且实时观察变更", async () => {
  const pairs = [
    { brands: [], publicCodesOnly: false },
    { brands: ["ChatGPT"], publicCodesOnly: false },
    { system: "ldxp", brands: [], publicCodesOnly: true },
    { system: "ldxp", brands: ["Claude"], publicCodesOnly: true },
    { system: "16688", brands: ["ChatGPT"], publicCodesOnly: true },
  ];
  const load = async (opts: { system?: string; brands: string[]; publicCodesOnly: boolean }) => {
    const params = new URLSearchParams({ page: "1", pageSize: "6" });
    if (opts.system) params.set("systemType", opts.system);
    if (opts.brands.length) params.set("brands", opts.brands.join(","));
    if (opts.publicCodesOnly) params.set("hasIntegrationCode", "1");
    const old = observeD1(env.DB);
    const oldData = await (await handleGetShops(new URL("http://localhost/api/shops?" + params), { ...env, DB: old.db }, true))
      .json<{ shops: { shopName: string }[]; total: number }>();
    const measured = observeD1(env.DB);
    const result = await readAiShopDirectory(measured.db, opts);
    expect(result).toEqual({ shops: oldData.shops.map(({ shopName }) => ({ shopName })), total: oldData.total });
    expect(result.shops.every(({ shopName }) => !shopName.includes("@hidden_handle"))).toBe(true);
    return { rowRatio: measured.cost.rowsRead / old.cost.rowsRead, old: old.cost.rowsRead, new: measured.cost.rowsRead, result };
  };
  try {
    const cold = await load(pairs[0]);
    expect(cold.rowRatio).toBeLessThan(0.2);
    await env.DB.prepare("UPDATE admin_settings SET manual_rank_enabled=1 WHERE id=1").run();
    const ranked = await load(pairs[0]);
    expect(ranked.rowRatio).toBeLessThan(0.2);
    expect(ranked.result.shops[0]).toEqual({ shopName: "店铺 66 [联系方式已隐藏]" });
    for (const opts of pairs.slice(1)) await load(opts);

    await env.DB.prepare("UPDATE shops SET shop_name=? WHERE id='s-66'").bind("店铺 新名称").run();
    expect((await readAiShopDirectory(env.DB, pairs[0])).shops[0]).toEqual({ shopName: "店铺 新名称" });
    console.log(JSON.stringify({ kind: "ai-directory-budget", default: [cold.old, cold.new], manual: [ranked.old, ranked.new] }));
  } finally {
    await env.DB.prepare("UPDATE admin_settings SET manual_rank_enabled=0 WHERE id=1").run();
  }
});
