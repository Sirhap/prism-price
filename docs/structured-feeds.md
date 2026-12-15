# 结构化报价源与第三方自建站

## 收录与同步权限

首页「添加收录店铺」新增店铺类型，对应 `POST /api/shops/submit` 的 `shopKind`：`platform`（联动小铺、云猫、16688）或 `self_hosted`（第三方自建站）。旧客户端省略时按规范化域名判定；不匹配的类型返回 400。提交的 `feedUrl`、`format` 等字段不能指定服务器的请求目标。

- 第三方新店先以 `manual` 收录。没有审核配置时返回 `feedStatus: unconfigured`，不向该站点发请求；报价源不满足约定或读取失败时返回 `invalid`，不更新报价；校验通过返回 `verified` 和 `itemCount`，执行首次同步并允许后续轮询。重复提交不再抓取。
- 对这类店铺，定时及手动同步均须重新校验 `bigejia.v1`；浏览器回传、外部推送、通用抓取器均不可替代。站点使用何种商城软件并不改变此要求。保留原有管理员录入的旧适配器和平台店铺行为。
- 无需 D1 迁移。新第三方记录使用 `submitted-third-` 前缀，历史公开提交按 `submitted-` 加非平台域名识别。系统类型标签不是同步授权依据。

## 接入新店

在 [src/config/structuredFeeds.ts](../src/config/structuredFeeds.ts) 的 `structuredFeeds` 中添加审核过的静态配置。示意域名不可直接用于生产：

```ts
{
  shopUrls: ["https://shop.example"],
  productBase: "https://shop.example/p/",
  source: { format: "bigejia.v1", url: "https://shop.example/bigejia.json" },
  // 可选：以下二选一，也可省略。不能取代 bigejia.v1。
  supplement: { format: "woocommerce.store.v1", url: "https://shop.example/wp-json/wc/store/v1/products" },
  // supplement: { format: "google.merchant.tsv", url: "https://shop.example/catalog.tsv" },
}
```

自建站的来源、商品地址及补充源须与登记的店铺同源，使用 HTTPS、默认端口、公开域名，不允许重定向或携带认证凭据。每次响应最多 2 MiB，不跟随源内的链接抓取。报价商品 ID 仅接受字母、数字、下划线和短横线，最长 180 字符。`productBase` 与去除可选 `idPrefix` 后的 ID 拼接为购买地址，请审核其路径。

本项目支持的 `bigejia.v1` 最小输入（按 [商家样例](https://github.com/Sirhap/prism-price/issues/1) 适配，不代表覆盖所有扩展字段）：

```json
{"format":"bigejia.v1","currency":"CNY","items":[
  {"id":"sku_1","title":"示例月卡","price":"19.90","status":"in_stock"}
]}
```

必须有有效商品。正数人民币报价、唯一商品 ID、非空标题及库存枚举均会校验。缺货 `out_of_stock` 明确记为 0；`in_stock` 或 `unknown` 未提供精确数量时保留 null，不能推测库存数量。无明确质保时不使用商品时长推断。

## 可选补充目录

主源通过后才请求补充目录。要求两份目录共用商品 ID，重复 ID 以主源为准；补充目录异常时拒绝整批更新，保留原报价。

- [WooCommerce Store API v1](https://developer.woocommerce.com/docs/apis/store-api/resources-endpoints/products/)：只支持单一明确价格的简单商品。根据 `currency_minor_unit` 转换 CNY 最小货币单位；不把多规格父商品、区间价、延期交付当成即时现货。遵循 `X-WP-Total` / `X-WP-TotalPages`，无分页头时只取第一页，按部分快照处理。
- [Google Merchant 纯文本 TSV](https://support.google.com/merchants/answer/12631822?hl=en)：支持无引号、无内嵌制表符或换行的 UTF-8 表格，表头含 `id/title/link/availability/price`（制表符分隔）。只取标准价，如 `19.90 CNY`；跳过预售与延期交付。不支持 XML 或促销价推断。

## 已收录的平台商户

梦泽的联动主店和 16688 分店共用 `items.v2`（样例协议 `schema_version: "2.1"`）。同批只拉一次完整页序列，依 `shopUrl + shopId + shopCode` 隔离，验证购买地址和分页版本，最多 32 页、每页最多 100 条。仅主店在首请求网络错误或 5xx 时可回退到简版 `bigejia.v1`，不将主店数据用于分店。其他同构平台店复用以下配置：

```ts
{
  shopUrls: ["https://wzyp.cn/shop/example"],
  productBase: "https://wzyp.cn/item/",
  source: { format: "items.v2", url: "https://catalog.example/api/items", shopId: "liandong", shopCode: "example" },
}
```

所有报价源均按部分观察处理，未返回的旧商品不因此删除或刷新观察时间。源更新跨页、商品重复、无匹配商品等情况拒绝本轮写入。报价自带的明确质保信息进入已有清洗和筛选逻辑，不另建质保字段。

## 验证与启用

1. 改配置后部署到目标环境，用现有管理员鉴权调用 `POST /api/admin/shops/probe`，请求体 `{"shopUrl":"https://shop.example"}`。确认返回 `dryRun: true`、预期的 `feedFormat`、可选的 `supplementalFormat` 与样例；未配置的通用试采成功不代表通过自建站协议。
2. 对已收录店铺，管理员可用 `POST /api/sync` 和 `{"shopId":"站内店铺 ID"}` 定向同步。此前以手动模式收录的店铺若需轮询，验证后再用原有 `POST /api/admin/shops` 对同一规范 URL 明确设置 `adapterType: "push_ingest"`。定时任务仍受全局 `AUTO_SYNC_ENABLED` 开关控制，默认关闭。
3. 回归：`npm run typecheck`、`npm test -- tests/structured-feed.test.ts tests/self-hosted-feed.test.ts`。测试使用模拟响应和本地 D1，不访问真实报价源或生产数据库。

## 现有采集器分阶段切换

- 更新 [ldxp-sync-kit](https://github.com/Sirhap/ldxp-sync-kit) 后沿用同一个同步密钥、命令、分片和定时方式。新客户在同步清单请求中带 `collector=structured-v1`。当前仅梦泽主店与 16688 Muse 分店带 `collectionMode: "structured_feed"`；其他店走原路径。
- 这两家店在预览时调用既有只读试采接口；`--apply` 时只提交本店 ID，由目标站读取审核过的结构化报价源，不发送旧快照或复核删除。校验失败不落完成断点、不尝试旧源。
- 先发布识别能力，保留旧采集；在真实采集机确认这两店的最近成功记录包含 `collectorPath: "structured-v1"` 后，才给对应绑定打开 `collectorAuthoritative`。开启后拒绝旧报价、浏览器回传、旧采集器的关店/删除请求；管理员仍能从后台明确下架。关闭该标记可回到迁移前的兼容模式，而不改其他店铺与定时器。
- 欲验证是否仍有旧采集机，按店铺筛选同步记录并对照 `collectorPath`。单次定向验收不能替代真实例行采集机升级。
