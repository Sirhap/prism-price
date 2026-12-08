-- 顶部轮播只展示标题和链接：清除历史轮播投稿留下的图片数据。
DELETE FROM sponsor_image_parts
  WHERE sponsor_id IN (SELECT id FROM sponsor_ads WHERE placement = 'carousel');
UPDATE sponsor_ads
  SET image_type = NULL, image_key = NULL, image = NULL
  WHERE placement = 'carousel' AND (image_type IS NOT NULL OR image_key IS NOT NULL OR image IS NOT NULL);
