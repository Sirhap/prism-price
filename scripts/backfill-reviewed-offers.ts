import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { buildProductSummaryJson, prepareProductGroupWrites, reviewedOfferSourceKey } from "../src/collector/etl/hashAndDiff";
import { PRODUCT_GROUPS } from "../src/types";
import type { ProductGroup } from "../src/types";

interface Review {
  id: string;
  rawName: string;
  shopCategory: string;
  groupKey: string;
  brandGroup: ProductGroup;
}

const [databasePath, manifestPath, migrationPath, mode] = process.argv.slice(2);
if (!databasePath || !manifestPath || !migrationPath || !["--dry-run", "--apply"].includes(mode)) {
  throw new Error("Usage: backfill-reviewed-offers DATABASE MANIFEST MIGRATION --dry-run|--apply");
}

const reviews = JSON.parse(readFileSync(manifestPath, "utf8")) as Review[];
if (!Array.isArray(reviews) || reviews.length === 0 ||
    new Set(reviews.map((row) => row.id)).size !== reviews.length ||
    reviews.some((row) => !row.id || !row.groupKey || typeof row.rawName !== "string" ||
      typeof row.shopCategory !== "string" || row.brandGroup === "其它" || !PRODUCT_GROUPS.includes(row.brandGroup))) {
  throw new Error("Invalid reviewed offers manifest");
}

if (!statSync(databasePath).isFile()) throw new Error("Database must be an existing SQLite file");
const sqlite = new DatabaseSync(databasePath);

// The existing product-group writer uses D1 batches. Run the same statements within this SQLite transaction.
const db = {
  prepare(sql: string) {
    const statement = sqlite.prepare(sql);
    return {
      bind(...values: (string | number | null)[]) {
        return () => /^\s*SELECT\b/i.test(sql)
          ? { results: statement.all(...values), meta: { rows_written: 0 } }
          : { results: [], meta: { rows_written: Number(statement.run(...values).changes) } };
      },
    };
  },
  async batch(statements: Array<() => unknown>) {
    return statements.map((execute) => execute());
  },
} as unknown as D1Database;

const now = new Date().toISOString();
const changed: Record<string, number> = {};
const skipped: Record<string, number> = {};
const groups = new Set<string>();
const shops = new Set<string>();
const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };

let transactionOpen = false;
try {
  sqlite.exec("PRAGMA busy_timeout=10000; BEGIN IMMEDIATE;");
  transactionOpen = true;
  const columns = sqlite.prepare("PRAGMA table_info(offers)").all().map((row) => row.name);
  const hasGroup = columns.includes("reviewed_brand_group");
  if (hasGroup !== columns.includes("reviewed_source_key")) throw new Error("Incomplete reviewed classification migration");
  if (!hasGroup) sqlite.exec(readFileSync(migrationPath, "utf8"));

  const readOffer = sqlite.prepare(`SELECT id, shop_id, group_key, raw_name, shop_category, brand_group,
    reviewed_brand_group, reviewed_source_key FROM offers WHERE id = ?`);
  const groupSize = sqlite.prepare("SELECT COUNT(*) AS n FROM offers WHERE group_key = ?");
  const update = sqlite.prepare(`UPDATE offers SET brand_group = ?, reviewed_brand_group = ?, reviewed_source_key = ?,
    attr_type = CASE ? WHEN '中转' THEN 'api' WHEN '组合会员' THEN '' ELSE attr_type END,
    attr_plan = CASE WHEN ? IN ('中转', '组合会员') THEN '' ELSE attr_plan END,
    updated_at = ? WHERE id = ?`);

  for (const review of reviews) {
    const row = readOffer.get(review.id);
    if (!row) { skip("missing"); continue; }
    if (row.raw_name !== review.rawName || row.shop_category !== review.shopCategory) { skip("listingChanged"); continue; }
    if (row.brand_group !== review.brandGroup && (row.brand_group !== "其它" || row.group_key !== review.groupKey)) {
      skip("classificationChanged");
      continue;
    }
    const signature = reviewedOfferSourceKey(review.rawName, review.shopCategory);
    if (row.reviewed_brand_group === review.brandGroup && row.reviewed_source_key === signature) { skip("alreadyReviewed"); continue; }
    const isolatedKey = ":offer:" + JSON.stringify([row.shop_id, review.id.slice(String(row.shop_id).length + 1)]);
    if (!String(row.group_key).endsWith(isolatedKey) || groupSize.get(String(row.group_key))?.n !== 1) { skip("sharedProductGroup"); continue; }

    update.run(review.brandGroup, review.brandGroup, signature, review.brandGroup, review.brandGroup, now, review.id);
    groups.add(String(row.group_key));
    shops.add(String(row.shop_id));
    changed[review.brandGroup] = (changed[review.brandGroup] ?? 0) + 1;
  }

  const readShopProducts = sqlite.prepare(`SELECT brand_group AS brandGroup, clean_name AS cleanName, price,
    item_url AS itemUrl FROM offers WHERE shop_id = ? ORDER BY rowid`);
  const updateShop = sqlite.prepare("UPDATE shops SET product_summary_json = ?, updated_at = ? WHERE id = ?");
  for (const shopId of shops) {
    const products = readShopProducts.all(shopId) as Parameters<typeof buildProductSummaryJson>[0];
    updateShop.run(buildProductSummaryJson(products), now, shopId);
  }
  // Rebuild from the updated offers inside the same SQLite transaction.
  if (groups.size) await db.batch(prepareProductGroupWrites(db, groups, now));

  const invalidGroup = sqlite.prepare(`SELECT 1 FROM offers o LEFT JOIN product_groups g ON g.group_key = o.group_key
    WHERE o.group_key = ? AND (g.group_key IS NULL OR g.brand_group <> o.brand_group OR g.offer_count <> 1)`);
  for (const key of groups) {
    if (invalidGroup.get(key)) throw new Error("Reviewed offer did not match its product group");
  }

  sqlite.exec(mode === "--apply" ? "COMMIT" : "ROLLBACK");
  transactionOpen = false;
  console.log(JSON.stringify({ mode, submitted: reviews.length, changed, skipped, shops: shops.size, groups: groups.size }));
} catch (error) {
  if (transactionOpen) sqlite.exec("ROLLBACK");
  throw error;
} finally {
  sqlite.close();
}
