-- Read hidden-offer candidates without loading wide offer rows from SQLite.
CREATE INDEX IF NOT EXISTS idx_offers_zero_stock_cover
  ON offers(stock_count, shop_id, last_observed_at, group_key, id)
  WHERE stock_count = 0;
DROP INDEX IF EXISTS idx_offers_zero_stock;
