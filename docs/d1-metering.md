# D1 使用量基线

每次实际调用 D1 的 Worker 请求/计划任务会记录一条 `d1_request_cost`，不写数据库。日志包含固定路由标签、状态和行数；不包含请求 URL 查询参数、动态 ID、IP、会话或 SQL。Cloudflare 与自托管的同步计划任务各有独立标签。

- `calls` 是 D1 绑定调用次数；一次 `batch()` 只算一次调用。`queries` 是收到元数据的 SQL 语句数。
- `rowsRead` / `rowsWritten` 累加 D1 `meta`，包含可拿到元数据的前置访问控制、缓存回源、后台任务和 AI SSE。失败查询或不返回元数据的 API 会标记 `complete=false`，此时仅是已测部分；运行时强制终止也可能没有日志。
- HTTP 的 `X-D1-Rows-Read` 和 `X-D1-Queries` 只表示出响应时的状态（`X-D1-Accounting-Scope: before-response`），不表示全生命周期结束；计量不完整时显示 `unknown`。
- Cloudflare Dashboard 的 D1 Row Metrics 才是当日总用量，还包括从命令行和 Dashboard 运行的 SQL。按 UTC 统计可比访问/同步窗口，分别计算读/写降幅；缓存命中或批处理本身不代表全链路零读写。
