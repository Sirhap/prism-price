-- 0001 里声明的同步索引在部分环境没有真正落库，查询因此退化为全表扫描 + 临时排序：
-- /api/products 单次读 12–32 万行、/sitemap.xml 需要 2 秒以上。全部用 IF NOT EXISTS，可重复执行。
CREATE INDEX IF NOT EXISTS idx_pg_updated ON product_groups(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_shops_updated ON shops(updated_at);

-- 覆盖 ORDER BY shop_count DESC, min_price ASC, group_key ASC，省掉尾部 group_key 的临时 B-TREE。
DROP INDEX IF EXISTS idx_pg_shop_count;
CREATE INDEX IF NOT EXISTS idx_pg_shop_count ON product_groups(shop_count DESC, min_price ASC, group_key ASC);

-- sitemap 分片分别按 shop_count DESC, group_key ASC 和 product_count DESC, id ASC 取数，覆盖索引让排序直接命中索引。
CREATE INDEX IF NOT EXISTS idx_pg_popular_cover ON product_groups(shop_count DESC, group_key ASC, updated_at);
CREATE INDEX IF NOT EXISTS idx_shops_popular_cover ON shops(product_count DESC, id ASC, updated_at);
