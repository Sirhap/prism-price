-- 赞助广告曝光与点击统计：按天和匿名访客去重，仅保存随机访客标识，不记录 IP。
CREATE TABLE IF NOT EXISTS sponsor_events (
  sponsor_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('impression', 'click')),
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (sponsor_id, kind, day, visitor)
) WITHOUT ROWID;
