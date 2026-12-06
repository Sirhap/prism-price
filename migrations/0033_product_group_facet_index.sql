-- 分面统计按原始维度分组，再用覆盖索引完成扫描，避免对归一化表达式建临时 B-TREE。
CREATE INDEX IF NOT EXISTS idx_pg_facet_raw
  ON product_groups(brand_group, attr_sms, attr_type, attr_plan, attr_duration, min_price, offer_count, group_key);
