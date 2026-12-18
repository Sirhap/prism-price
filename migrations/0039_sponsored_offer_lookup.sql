-- Resolve active product links without scanning every offer on a catalog cache miss.
CREATE INDEX IF NOT EXISTS idx_offers_item_url ON offers(item_url);
