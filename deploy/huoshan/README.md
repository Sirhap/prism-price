# 火山服务器部署

正式域名当前由火山服务器提供，Cloudflare Worker/D1 为保留副本；`wrangler.jsonc` 的空域名路由是有意设置。对外发布需更新服务器 release，不能只执行 Wrangler 上传。`entry.ts` 提供受独立密钥保护的同步入口，
`worker.mjs` 是 esbuild 打包产物。`server.mjs` 使用固定版本的 Miniflare/workerd，
提供 HTMLRewriter、D1、Cache API 和静态资源兼容环境，不运行 Wrangler 开发服务器。
Miniflare 是 Cloudflare 的开发/测试工具，本部署是自托管兼容方案，没有 Cloudflare 托管 D1 的高可用和 Time Travel 保证。

- 安装目录：`/opt/ldxp-cf-demo/current`，实际版本以 `readlink -f /opt/ldxp-cf-demo/current` 为准，源码放在 `releases/` 独立目录。
- 数据：`/var/lib/ldxp-cf-demo/d1`。火山部署禁用 Miniflare 的磁盘 Cache API，应用查询和响应共用进程内缓存，最多 512 项、约 24 MiB。重启后按请求预热。旧版本遗留的 `/var/lib/ldxp-cf-demo/cache` 可以在新版确认运行后单独安排清理。
- 密钥与服务器配置：`/etc/ldxp-cf-demo.env`，仅 root 可读，由 systemd 注入；不要把密钥放到网站静态目录。
- 正式域名：`https://parity.sirhao.top`，由 Cloudflare 代理到服务器 OpenResty，再转发至本机 8787。
- OpenResty 配置：`/opt/1panel/www/conf.d/parity.conf`；Origin CA 证书位于 `/opt/1panel/www/sites/parity/ssl`，私钥权限 0600，证书有效至 2041-11-08。
- OpenResty 对本站 `/api/products` 合计允许 4 个并发请求，超过返回 429。配置文件由 OpenResty 在 `http` 块内加载。发布时先保留旧配置并用运行中的 OpenResty 执行 `nginx -t`，再重载并检查首页、商品和店铺接口。需要回滚时恢复旧配置，检查语法后重载。
- 可选的商品查询人机验证使用托管 Turnstile。为正式域名配置组件，并通过服务环境提供 `TURNSTILE_SITE_KEY` 和 `TURNSTILE_SECRET_KEY` 后启用。单一访客 IP 在 10 秒内第 13 次公开商品查询开始收到验证要求；通过后浏览器获发 10 分钟通行 Cookie。现有 Cloudflare 限速和 OpenResty 并发限制继续执行。该功能依赖可信的 `CF-Connecting-IP`，启用前确认站点源站保留 Cloudflare 回源校验。同步 API 和鉴权的完整目录保持原有访问方式。
- `wrangler.jsonc` 已移除该域名路由，避免以后部署旧 Worker 时重新抢占正式域名。
- `ldxp-cf-demo.service`：开机启动，异常自动重启，以独立 `ldxp` 用户运行。
- `ldxp-sync.timer`：默认停用，不自动采集商品和店铺。运行层 `AUTO_SYNC_ENABLED=false` 再作一层保护。
- `POST /api/ingest` 保留管理员 Bearer 密钥推送接口；采集与推送不在本仓库，统一由 [ldxp-sync-kit](https://github.com/Sirhap/ldxp-sync-kit) 在采集机上执行，自动采集关闭不影响接收推送。
- 数据库不会定时备份，常规发布也不会创建数据库快照。

发布包与验证文件仍使用 `/opt/ldxp-cf-demo/backups/<版本名>/` 目录。
Cloudflare Worker 和数据库保留；正式域名已脱离旧 Worker，服务由火山服务器提供。两端数据库从迁移快照后独立写入，不自动双向同步。

## 维护

```sh
systemctl status ldxp-cf-demo
journalctl -u ldxp-cf-demo -n 80
systemctl list-timers 'ldxp-*'
```

旧安装升级时，如果曾安装每日备份任务，请在切换版本前运行一次以下命令，移除旧版 systemd 单元。

```sh
systemctl disable --now ldxp-backup.timer
rm -f /etc/systemd/system/ldxp-backup.timer /etc/systemd/system/ldxp-backup.service
systemctl daemon-reload
```

## 发布

项目根目录安装开发依赖后，使用以下命令构建并验证指定的 Git 提交。默认使用 `HEAD`。

```sh
bash deploy/huoshan/deploy.sh --ref HEAD
```

正式发布使用已推送的提交和核对过的线上版本名。将下方的版本名替换为 `current` 指向的目录名。

```sh
ssh huoshan-server 'readlink -f /opt/ldxp-cf-demo/current'
bash deploy/huoshan/deploy.sh --ref HEAD --apply --expect <当前版本目录名>
```

脚本通过 `huoshan-server` 上传并验证发布包，在服务器上锁定发布、核对上一版本、以只读方式执行 SQLite `PRAGMA quick_check(1)`，再切换 `current` 并重启服务。它会验证源站和正式域名的首页、后台静态资源与公共 API。验证失败时自动切回上一应用版本，数据库内容保持不变。

数据库迁移、运行依赖升级及系统配置变更单独执行。同步时间功能需要先备份生产 SQLite，再在事务中应用 `0023_offer_sync_timestamps.sql`。旧报价在下一次成功观察后开始显示同步时间。常规发布复用上一版本的运行依赖，并校验依赖清单一致。共享的 `node_modules` 应放在版本目录外，例如 `/opt/ldxp-cf-demo/shared/node_modules`，各版本通过绝对路径符号链接引用它。

### 自动清理历史发布

只有源站和正式域名都验证通过后，脚本才会清理旧版本。上传、切换和清理共用发布锁。服务器在 `/opt/ldxp-cf-demo/.successful-releases` 中按最近上线顺序记录 3 个版本，包含当前版本和切换前的版本。失败的发布不占回滚名额。首次启用时如果记录不足 3 个，会等后续成功发布补齐记录再清理。

清理范围为 `releases/` 下带有效提交标识的旧版应用目录，以及 `backups/<版本名>/` 中的发布包与验证文件。脚本保留独立的迁移资料、未知文件和存放实际运行依赖的目录。清理失败会输出警告，已验证的新版继续运行。运维人员可在服务器上运行下列命令预览清理范围，两个参数分别为当前和上一版本的目录名。

```sh
python3 /opt/ldxp-cf-demo/current/deploy/huoshan/prune_releases.py <当前版本> <上一版本>
```

### 数据库迁移与维护

切换内存缓存后，用正式域名重复请求同一分页商品或店铺查询，确认 HTTP 200 和第二次请求的 `X-Prism-Cache: HIT`，再检查磁盘可用空间和 `/var/lib/ldxp-cf-demo/cache` 的增长情况。清理旧缓存前确认当前 release 已停用磁盘 Cache API。回滚旧版时 Miniflare 可以重建 Cache API 数据。店铺和报价由 D1 SQLite 读取。

上线商品详情补查前，在线备份并校验 SQLite，再在事务中应用 `0024_offer_classification_details.sql`。该迁移只新建报价分类证据缓存表。商品在后续成功同步时按新规则归类，已有详情判定随报价删除而清理。

上线 7 天打烊观察前，备份生产 SQLite，再应用 `0025_shop_closure_grace.sql`。观察从新版同步首次确认打烊时开始，成功同步或确认恢复营业会重置。部署后更新各机器的同步脚本，再恢复自动同步。

16688 恢复 `www.16688.com.cn` 时，先核对同一店铺编号的新旧记录是否重复，备份并校验生产 SQLite，再在事务中应用 `0030_restore_market16688_com_cn.sql`。迁移保留店铺、商品和聚合组 ID。发布后核对线上店铺、报价及目录链接，再更新各运行同步工具的机器。

上线访客时间筛选及爬虫拦截前，先备份生产 SQLite，再按顺序应用 `0011_visit_logs_day_ip_index.sql` 和 `0012_crawler_access.sql`（按当前库已应用的迁移跳过）。黑名单只信任 `CF-Connecting-IP`，须先确认源站只接受可信 Cloudflare 回源，或由 OpenResty 丢弃直连请求携带的该头部。若配置了公开页面/API 的边缘缓存，也应确认这些请求会到达应用，否则命中缓存的请求既不会拦截也不会被记录。

自动规则在公开页面及公开内容 API 上拦截可识别的爬虫和脚本。`robots.txt` 声明搜索引擎可抓取公开页面和站点地图。应用在这些路径的 GET/HEAD 请求中按完整搜索爬虫 UA 标识放行，该标识不验证客户端身份。公开 API 仍拦截搜索爬虫。拦截返回不可缓存的 500 并保留记录。指定同步读取在密钥通过校验后可以放行。用浏览器或默认 Node.js `fetch` 验证公开页面的正常响应。

同步客户端用现有的 Bearer 密钥读取 `GET /api/shops` 和 `GET /api/shops/:id/products`，校验通过后可跳过访客 UA 规则和 IP 黑名单。带 Bearer 凭据的同步读取响应禁止缓存。同步预览在配置密钥后也使用这一鉴权。

上线赞助推广前先备份 SQLite，再按顺序应用 `0014_sponsor_ads.sql` 至 `0022_sponsors_auto_approve.sql`（已应用的跳过，并在事务中执行重建表的迁移）。后台「赞助推广」总开关默认开启；关闭时隐藏展示和入口、暂停公开投稿，授权记录保留，有效期照常计算。「自动审批」默认关闭，开启仅作用于后续新投稿，轮播满位时新投稿仍进入待审批。授权码可绑定位置或交由投稿人选择，每个码只可投稿一次。管理员可在「赞助推广 → 审批与授权码管理」查看素材和链接，并通过或驳回。待审批的内容仅管理员可见，通过时开始计算有效期，已上线的旧推广沿用原到期时间。顶部轮播最多同时投放 4 张。四个固定位可以接收多条推广，前台同时展示最多 4 条，每次打开页面时从有效内容中随机排列，页面停留期间不自动轮换。固定位赞助图片最大 5 MB，支持原图和裁剪；顶部轮播无需图片。投稿可附 HTTP(S) 跳转链接，带链接的卡片在新标签页打开目标。到期、作废或删除的内容会停止展示。

固定位的展示缩略图由管理员在「赞助推广 → 赞助详情 → 生成展示缩略图」明确发起。浏览器从同站读取原图，在本机生成 480×360、最多 96 KiB 的静态 WebP，只把更小的变体写回；后台仍可查看和下载原图。未生成的旧图在固定位进入视口且页面空闲后才加载原图；手机和不展示固定位的视图不会请求这些素材。更换原图会清掉旧缩略图，须重新生成。已到期、驳回、作废、关闭推广或未审批的图片均不对外提供。

启用前在已校验备份后应用 [0038_sponsor_image_previews.sql](../../migrations/0038_sponsor_image_previews.sql)，再在管理后台逐条生成。发布不会自动迁移或重编码现有广告；无迁移时站点仍可按上述方式展示原图、后台会提示未启用、且隐藏生成按钮。回滚代码时保留新增表与清理触发器即可，原图和投放状态不受影响。

## 回滚

代码回滚时将 `current` 指回上一个 release 后重启服务。切回旧版应用不会恢复历史数据。若需从另存的快照恢复数据库，先停采集 timer 和应用，避免覆盖运行中的 SQLite 文件。

当前维护策略：自动采集和自动推送定时任务均禁用。页面不展示后台同步异常或原始 HTML 错误，记录仍保留在数据库及日志中。后续如要启用自动采集，应由维护人员显式修改 AUTO_SYNC_ENABLED 并确认对应 timer，而不是为排查页面问题自动运行全量采集。

## 库存查询性能验证

在已安装项目及自托管依赖的电脑上，可用包含 0036、尚未执行 0037 的离线 SQLite 快照比较两版商品接口。脚本在临时目录分别启动两个本地服务，快照以只读方式打开。每个请求使用不同的测试域名，检查应用缓存未命中，比较返回内容、顺序和计数。结果包含完整响应耗时、Node 与子进程的 RSS 采样峰值和 D1 读取行数。测试不经过公网和 OpenResty，操作系统可能复用文件缓存。若库存时间跨过 24 小时边界，核对差异时需要考虑两次运行的截止时间。

```bash
python3 scripts/benchmark-stock.py /path/to/0036-snapshot.sqlite --base 4349f40 --concurrency 4 --requests 40
```

自托管发布脚本不会自动执行 [0037_stock_read_indexes.sql](../../migrations/0037_stock_read_indexes.sql)。启用索引前，避开同步写入，备份并校验数据库，确认 `PRAGMA foreign_key_check(offers)` 无结果，在同一事务中执行迁移。迁移从商品预览回填店铺映射，后续通过触发器增量维护。提交前核对映射与预览中去重后的店铺 ID 一致。索引增加磁盘占用和同步写入量。未迁移时程序仍可使用原有库存查询。应用回滚时可保留新增表、索引和触发器。
