-- Keep the sorted preview authoritative. A shop may have more quotes outside
-- the preview, and prices tied at the boundary must follow the stored order.
CREATE TABLE IF NOT EXISTS product_preview_shops (
  group_key TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  PRIMARY KEY (group_key, shop_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_preview_shop_groups ON product_preview_shops(shop_id, group_key);

INSERT OR IGNORE INTO product_preview_shops(group_key, shop_id)
SELECT p.group_key, j.value ->> '$.shopId'
FROM product_groups p, json_each(CASE WHEN json_valid(p.offers_preview_json) THEN p.offers_preview_json ELSE '[]' END) j
WHERE j.type = 'object' AND j.value ->> '$.shopId' IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS preview_shops_insert AFTER INSERT ON product_groups BEGIN
  DELETE FROM product_preview_shops WHERE group_key = NEW.group_key;
  INSERT INTO product_preview_shops(group_key, shop_id)
  SELECT DISTINCT NEW.group_key, CAST(j.value ->> '$.shopId' AS TEXT)
  FROM json_each(CASE WHEN json_valid(NEW.offers_preview_json) THEN NEW.offers_preview_json ELSE '[]' END) j
  WHERE j.type = 'object' AND j.value ->> '$.shopId' IS NOT NULL;
END;
CREATE TRIGGER IF NOT EXISTS preview_shops_update AFTER UPDATE OF offers_preview_json, group_key ON product_groups
WHEN OLD.offers_preview_json IS NOT NEW.offers_preview_json OR OLD.group_key IS NOT NEW.group_key BEGIN
  DELETE FROM product_preview_shops WHERE group_key = OLD.group_key AND (
    OLD.group_key IS NOT NEW.group_key OR shop_id NOT IN (
      SELECT j.value ->> '$.shopId'
      FROM json_each(CASE WHEN json_valid(NEW.offers_preview_json) THEN NEW.offers_preview_json ELSE '[]' END) j
      WHERE j.type = 'object' AND j.value ->> '$.shopId' IS NOT NULL
    )
  );
  INSERT INTO product_preview_shops(group_key, shop_id)
  SELECT DISTINCT NEW.group_key, CAST(j.value ->> '$.shopId' AS TEXT)
  FROM json_each(CASE WHEN json_valid(NEW.offers_preview_json) THEN NEW.offers_preview_json ELSE '[]' END) j
  WHERE j.type = 'object' AND j.value ->> '$.shopId' IS NOT NULL
  ON CONFLICT(group_key, shop_id) DO NOTHING;
END;
CREATE TRIGGER IF NOT EXISTS preview_shops_delete AFTER DELETE ON product_groups BEGIN
  DELETE FROM product_preview_shops WHERE group_key = OLD.group_key;
END;

-- Keep scans for stock ranking off the wide product and quote records.
CREATE INDEX IF NOT EXISTS idx_pg_stock_catalog ON product_groups(
  group_key, shop_count, min_price, offer_count, brand_group, attr_sms, attr_type,
  attr_plan, attr_duration, updated_at, display_name, shop_category, lead_shop_name
);
CREATE INDEX IF NOT EXISTS idx_offers_stock_order ON offers(group_key, price, id, shop_id, stock_count);
CREATE INDEX IF NOT EXISTS idx_offers_hidden_groups ON offers(group_key) WHERE stock_count = 0;
