-- Display-only WebP variants. Keep original chunks and old-code rollback compatible.
CREATE TABLE IF NOT EXISTS sponsor_image_previews (
  sponsor_id TEXT PRIMARY KEY REFERENCES sponsor_ads(id) ON DELETE CASCADE,
  source_version TEXT NOT NULL,
  content BLOB NOT NULL CHECK (length(content) BETWEEN 30 AND 98304)
);

CREATE TRIGGER IF NOT EXISTS sponsor_preview_after_image_change
AFTER UPDATE OF image_key, image_type, image, placement, revoked_at ON sponsor_ads
WHEN NEW.image_key IS NOT OLD.image_key
  OR NEW.image_type IS NOT OLD.image_type
  OR NEW.image IS NOT OLD.image
  OR NEW.placement = 'carousel'
  OR NEW.revoked_at IS NOT NULL
BEGIN
  DELETE FROM sponsor_image_previews WHERE sponsor_id = NEW.id;
END;
