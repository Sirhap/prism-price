# 棱镜比价（PRISM Parity）：AI 订阅与数字商品比价

[在线比价](https://parity.sirhao.top/) · [English](README.md) · [本地运行与测试](#本地运行与测试) · [自托管部署](deploy/huoshan/README.md) · [公开接口](#常用公开接口与直达筛选参数)

**棱镜比价**是开源的 AI 订阅比价工具和卡网店铺目录。它按套餐档位、时长和交付方式整理各家店铺的公开报价，方便比较同款商品的价格和库存。例如，找月付订阅时，可以把月卡和 API 充值额度区分开。

## 比套餐、查店铺、接入报价

- **比较同款报价**：进入 [ChatGPT](https://parity.sirhao.top/catalog/brands/ChatGPT/)、[Claude](https://parity.sirhao.top/catalog/brands/Claude/)、[Gemini](https://parity.sirhao.top/catalog/brands/Gemini/) 或 [Codex](https://parity.sirhao.top/catalog/brands/Codex/) 目录，选定套餐后对比不同店铺的报价。
- **查找店铺**：浏览[收录店铺](https://parity.sirhao.top/catalog/shops/)，或在[店铺对接码目录](https://parity.sirhao.top/catalog/integration-codes/)查找商家公开的分销码。收录不代表平台背书。
- **自己部署**：项目使用 TypeScript，可部署到 Cloudflare Workers + D1，也可用 [SQLite 和 workerd 自托管](deploy/huoshan/README.md)。第三方自建站接入前，请查看[结构化报价源说明](docs/structured-feeds.md)中的 `bigejia.v1` 校验要求。

报价来自公开店铺的同步快照，实际价格、库存和售后条款请在原店核实。本站不销售商品、不代购，也不经手货款。

---

## 在线入口与机器可读资源

| 资源 | 地址 | 用途说明 |
| :--- | :--- | :--- |
| **实时比价首页** | [`https://parity.sirhao.top/`](https://parity.sirhao.top/) | 找商品比价 / 看收录店铺双模式工作台，支持中英双语与手机端适配 |
| **导航百科与 FAQ** | [`https://parity.sirhao.top/about/`](https://parity.sirhao.top/about/) | 热门 AI 品牌比价入口、对接码说明与常见问题汇总 |
| **AI 订阅比价指南** | [`https://parity.sirhao.top/guide/ai-pricing/`](https://parity.sirhao.top/guide/ai-pricing/) | ChatGPT、Codex、Claude、Gemini 等成品号/代充/中转对比参考 |
| **店铺对接码专题** | [`https://parity.sirhao.top/catalog/integration-codes/`](https://parity.sirhao.top/catalog/integration-codes/) | 汇总已识别公开对接码（分销码）的卡网店铺并支持一键复制 |
| **开店三步图解** | [`https://parity.sirhao.top/open-store-guide/`](https://parity.sirhao.top/open-store-guide/) | 联动小铺注册开店、复制对接码到关联货源的图文指引 |
| **商品与店铺目录** | [`https://parity.sirhao.top/catalog/`](https://parity.sirhao.top/catalog/) | 可直接浏览的品牌、商品组与店铺 HTML 目录 |
| **LLMs 核心索引** | [`https://parity.sirhao.top/llms.txt`](https://parity.sirhao.top/llms.txt) | 用 Markdown 介绍公开页面与目录入口 |
| **LLMs 扩展快照** | [`https://parity.sirhao.top/llms-full.txt`](https://parity.sirhao.top/llms-full.txt) | 包含脱敏实时统计、热门品牌报价与精选对接码店铺快照 |
| **XML Sitemap** | [`https://parity.sirhao.top/sitemap.xml`](https://parity.sirhao.top/sitemap.xml) | 分片站点地图（`sitemap-shops.xml`、`sitemap-products.xml`） |

---

## 实际网页截图

| 英文双语首页（IP 自动切换 / 实时聚合工作台） | 同款多店比价明细（展开多店横向对比与官网参考价） |
| :---: | :---: |
| <img src="docs/images/desktop-home-en.png" alt="棱镜比价英文版桌面端首页，展示 AI 订阅检索、品牌品类雷达侧栏与全站统计指标" /> | <img src="docs/images/desktop-home-zh.png" alt="棱镜比价中文版 ChatGPT 比价视图，展开 103 家同款店铺报价明细、当前最低价与官网参考价对比" /> |
| **看收录店铺与对接码筛选** | **手机端响应式适配（`390px` 视口）** |
| <img src="docs/images/desktop-shops-codes.png" alt="棱镜比价收录店铺列表，展示一键复制店铺对接码、卡网系统标识与在售分类统计" /> | <img src="docs/images/mobile-home-zh.png" width="240" alt="棱镜比价手机端响应式布局，展示双行防溢出顶栏、双模式切换、检索框与 3 列紧凑统计卡" /> |

---

## 核心能力与技术亮点

- **同款规格归一化与多店聚合（`product_groups`）**：通过可配置正则规则（[`src/config/brand-rules.json`](src/config/brand-rules.json)）清洗商品名称与店铺分类，拆分品牌、商品形态（成品账号 / 代充兑换码 / API 中转 / 接码服务）、套餐档位、时长、质保、是否接码与地区属性，实现跨店横向比价。
- **公开店铺收录与对接码自动识别**：自动识别店铺系统（联动小铺 `ldxp`、云猫寄售 `catfk`、16688 交易平台 `16688`、独角数卡 `dujiaoka`、二次元发卡 `acg-faka`），并在保护隐私前提下提取规范标注的店铺对接码（分销码）。
- **中英文双语国际化（`zh` / `en`）与手机端响应式适配**：服务端依据 `?lang=`、`Cookie`、`CF-IPCountry` 与 `Accept-Language` 自动切换中英文界面与页面元数据（[`src/i18n/locale.ts`](src/i18n/locale.ts)、[`public/i18n.js`](public/i18n.js)），并对 `375px` 移动端做了双行顶栏、紧凑指标卡与卡片流适配。
- **原生 SEO 与 GEO（生成式引擎优化）能力**：内置 `Schema.org` 结构化数据（`Offer`、`AggregateOffer`、`HowTo`、`FAQPage`、`BreadcrumbList`）、动态分片 Sitemap、`/llms.txt`、`/llms-full.txt` 与隐私脱敏过滤（自动隐藏 Telegram 等私人联系方式）。
- **双运行时部署架构**：原生支持 **Cloudflare Workers + D1**，亦可在独立 Linux 服务器使用 [`deploy/huoshan/`](deploy/huoshan/README.md) 中的固定版 Miniflare / `workerd` + 本地持久化 SQLite + systemd + 在线备份运行。自动采集默认关闭（`AUTO_SYNC_ENABLED=false`），支持管理员通过鉴权接口推送店铺快照。

---

## 收录商品范围与支持卡网系统

### 商品与品牌分类

- **AI 对话与编程订阅**：`ChatGPT`（Plus / Pro / Team / Go）、`Codex`、`Claude`（Pro / Max 5x / Max 20x / Claude Code）、`Gemini`（AI Pro / AI Ultra）、`Cursor`、`Kiro`、`Grok`、`DeepSeek`、`Antigravity`、`Augment`、`Perplexity`、`Muse`、`智谱`（GLM）、`千问`、`MiniMax`
- **API 中转与基础设施**：`中转`（One API / New API 等接口额度兑换）、`虚拟卡`、`代理IP`、`邮箱账号`、`接码服务`、`云手机`
- **数字内容与工具会员**：`AI视频`、`AI绘图`、`AI音乐`、`AI创作`、`软件工具`、`数字素材`、`工具教程`、`手机卡`、`游戏商品`、`影音会员`、`社交会员`、`网盘服务`、`生活优惠`

### 支持的卡网系统

| 系统名称 | 内部标识 | 收录与特性说明 |
| :--- | :--- | :--- |
| **联动小铺** | `ldxp` | 支持公开店铺页与标准商品接口（`wzyp.cn` / `pay.ldxp.cn`），自动提取店铺对接码 |
| **云猫寄售** | `catfk` | 支持标准化寄售店铺快照采集与商品归一化入库 |
| **16688交易平台** | `16688` | 支持平台店铺网页解析，适合源头货源与多品类数字商品商家 |
| **独角数卡** | `dujiaoka` | 支持独立域名开源发卡站公开地址提交与结构化解析 |
| **二次元发卡** | `acg-faka` | 支持公开站点地址提交并纳入店铺与商品索引 |

第三方自建站可以先收录，须配置并通过 `bigejia.v1` 校验才同步。参见[结构化报价源与第三方自建站](docs/structured-feeds.md)，含同结构商家接入示例、可选 WooCommerce / Google Merchant TSV 补充目录及只读试采步骤。

---

## 系统架构图

```mermaid
flowchart LR
  S["公开卡网店铺<br/>(联动小铺 / 云猫 / 16688 / 独角数卡)"] --> C["采集适配与本地同步<br/>(src/collector + ldxp-sync-kit)"]
  C --> E["清洗归一化与品牌规则<br/>(src/config/brand-rules.json)"]
  E --> D[("Cloudflare D1 /<br/>自托管 SQLite")]
  D --> W["TypeScript Worker<br/>(src/index.ts)"]
  W --> API["公开接口<br/>(/api/products, /api/shops)"]
  W --> SEO["SEO 与 GEO 引擎<br/>(/catalog/*, /sitemap*, /llms*.txt)"]
  W --> UI["双语响应式前端<br/>(public/index.html, i18n.js, styles.css)"]
```

---

## 安装到手机桌面或电脑（PWA）

- **iPhone / iPad：** 用 Safari 打开棱镜比价，点「分享」→「添加到主屏幕」；如出现「作为网页 App 打开」，保持开启。[Apple 操作说明](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/ios)
- **Android：** 若页面出现浏览器原生安装按钮，可直接点；否则在 Chrome 或 Edge 菜单里找「安装应用」或「添加到主屏幕」。如果在应用内置浏览器中看不到入口，先用系统浏览器打开同一页。
- **电脑：** Chrome / Edge 用地址栏安装图标或浏览器菜单；macOS Sonoma 或更新版本的 Safari 用「文件 → 添加到程序坞」。[Apple 操作说明](https://support.apple.com/zh-cn/104996)

支持的浏览器安装后会在独立窗口打开公开比价首页。本站不注册 Service Worker，不提供离线搜索、报价或 AI；使用仍需联网。站内安装提示只在移动端出现，不会未经操作就自动安装。[Chrome 安装条件](https://web.dev/articles/install-criteria) · [Edge 安装说明](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/)

手机上可从「更多 → 添加到主屏幕」或「工具」重新打开指引。「稍后提醒」会暂停自动提醒七天；「不再提醒」只关闭当前浏览器的自动提醒，不移除手动入口。偏好保存在当前设备。

本地验收：`node scripts/check-pwa-install.cjs`（需 Playwright 和 Edge）模拟手机环境与浏览器原生提示，不会实际安装。发布前可用 iOS 和 Android 真机确认系统安装和独立窗口启动。

## 本地运行与测试

需要 **Node.js 22** 或更高版本：

```bash
npm ci
npm run db:migrate:local
npm run dev
```

- 部署到 Cloudflare 前，请在 [`wrangler.jsonc`](wrangler.jsonc) 填写你自己的 D1 数据库 ID。
- 本地调试受保护写接口需要在项目根目录 `.dev.vars` 配置 `INGEST_SECRET`（切勿提交真实密钥或数据库文件）。
- 自托管服务器构建与发布流程见 [`deploy/huoshan/README.md`](deploy/huoshan/README.md)。

### 自动化检查

```bash
npm test             # Vitest + Cloudflare Workers Pool 测试套件
npm run test:node    # 前端资源与管理后台的 Node 校验脚本
npm run typecheck    # TypeScript 类型检查
```

执行 `npm ci` 后，可用 `npm run test:browser:navigation` 离线验证前后台导航。默认使用本机 Microsoft Edge；执行 `BROWSER_CHANNEL=chrome npm run test:browser:navigation` 可使用本机 Google Chrome。

---

## 常用公开接口与直达筛选参数

- **公开只读接口**：
  - `GET /api/products` 可检索聚合商品组。公开分页最多展示 300 个匹配结果，`visibleTotal` 为可浏览数量。完整分页需传 `full=1` 并使用同步密钥进行 Bearer 鉴权。
  - `GET /api/shops`：按卡网系统、在售状态与是否含对接码筛选已收录店铺
  - `GET /api/shops/:id` 返回单店脱敏档案。完整报价清单 `GET /api/shops/:id/products` 需通过 Bearer 同步密钥鉴权。
  - `GET /api/locale`：返回当前识别的站点语言（`zh` / `en`）
- **常用前台检索直达链接**：
  - [比较 ChatGPT 报价](https://parity.sirhao.top/?group=ChatGPT)
  - [筛选有公开对接码的店铺](https://parity.sirhao.top/?mode=shop&hasIntegrationCode=1)
  - [仅看联动小铺店铺](https://parity.sirhao.top/?mode=shop&systemType=ldxp)

---

## 仓库目录结构

- [`src/`](src/)：Worker 入口、API 路由、地区语言识别、采集清洗、品牌规则与 SEO/GEO 生成器
- [`public/`](public/)：前端页面（`index.html`、`app.js`、`i18n.js`、`styles.css`）、`/about/`、`/guide/*`、`/open-store-guide/` 与 `robots.txt`
- [`migrations/`](migrations/)：D1 / SQLite 数据库迁移脚本
- [`tests/`](tests/)：Vitest Workers 单元测试与 Node 集成检查脚本
- [`deploy/huoshan/`](deploy/huoshan/README.md)：火山服务器自托管 Miniflare/`workerd`、systemd 服务与在线备份脚本
- [`src/shared/`](src/shared/)：接收推送需要的运行时辅助（16688 平台键、LDXP 报价版本、快照上限）
- **同步工具**：采集与增量推送统一在 [github.com/Sirhap/ldxp-sync-kit](https://github.com/Sirhap/ldxp-sync-kit) 维护；本仓库只通过 `POST /api/ingest` 接收推送
- [`BRAND-RULES.md`](BRAND-RULES.md)：商品分类规则与维护说明
- [`INTEGRATION-CODES.md`](INTEGRATION-CODES.md)：店铺对接码提取与展示规范

---

## 常见问题（FAQ）

**1. 棱镜比价与源站卡网有什么关系？**  
棱镜比价仅聚合公开店铺页面的商品标题、参考价格与库存状态，不代表任何商家背书，也不代收货款。

**2. 为什么部分商家能在搜索结果看到「对接码」？**  
联动小铺等平台支持货源分销对接码；系统会在公开店铺简介中识别合规标注的对接码并脱敏展示，方便商家与分销者快速对接。

**3. 网站如何决定默认显示中文还是英文？**  
优先读取 URL 参数 `?lang=` 与用户切换 Cookie，其次依据 `CF-IPCountry`（`CN`、`HK`、`MO`、`TW` 默认简体中文，其余地区默认英文）与 `Accept-Language`。

---

## 安全与开源协议

- 安全规范与隐私边界见 [`SECURITY.md`](SECURITY.md)，贡献说明见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。
- 开源协议：[MIT License](LICENSE)
