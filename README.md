# PRISM Parity (棱镜比价): AI subscription price comparison

[Compare prices](https://parity.sirhao.top/) · [简体中文](README.zh-CN.md) · [Quick start](#quick-start-local-development) · [Self-hosting](deploy/huoshan/README.md) · [Public API](#public-api)

**PRISM Parity** is an open-source price comparison engine and store directory for AI subscriptions, developer tools and digital goods. It groups public listings by plan, duration and delivery method so you can compare prices and stock across stores without mixing, for example, a monthly subscription with an API credit pack.

**棱镜比价**提供 AI 订阅比价、数字商品检索和卡网店铺导航。可按套餐比较多店报价、筛选有货商品，或查询店铺公开的对接码。[查看中文使用与部署说明](README.zh-CN.md)

## Compare plans and find stores

- **Compare subscriptions.** Start with [ChatGPT](https://parity.sirhao.top/catalog/brands/ChatGPT/), [Claude](https://parity.sirhao.top/catalog/brands/Claude/), [Gemini](https://parity.sirhao.top/catalog/brands/Gemini/) or [Codex](https://parity.sirhao.top/catalog/brands/Codex/). Open a product group to compare offers for the same plan.
- **Find a supplier.** Browse the [store directory](https://parity.sirhao.top/catalog/shops/) or look up [public integration codes](https://parity.sirhao.top/catalog/integration-codes/). A listing is not an endorsement.
- **Run your own instance.** Use TypeScript with Cloudflare Workers and D1, or [self-host with SQLite and workerd](deploy/huoshan/README.md). To connect a third-party storefront, see the [structured feed guide](docs/structured-feeds.md) for the required `bigejia.v1` checks.

Prices and availability reflect public snapshots. Check the source store for current stock, terms and warranty. PRISM does not sell products, process payments or hold funds.

---

## Live site and machine-readable resources

| Resource | URL | Purpose |
| :--- | :--- | :--- |
| **Live App (zh/en)** | [`https://parity.sirhao.top/`](https://parity.sirhao.top/) | Search prices and stores in English or Chinese on desktop and mobile |
| **Knowledge Hub** | [`https://parity.sirhao.top/about/`](https://parity.sirhao.top/about/) | Platform overview, brand entries, integration code usage, and FAQs |
| **AI Pricing Guide** | [`https://parity.sirhao.top/guide/ai-pricing/`](https://parity.sirhao.top/guide/ai-pricing/) | Multi-store comparison guide for ChatGPT, Codex, Claude & Gemini |
| **Integration Codes** | [`https://parity.sirhao.top/catalog/integration-codes/`](https://parity.sirhao.top/catalog/integration-codes/) | Directory of stores with publicly disclosed supplier/distribution integration codes |
| **HTML catalogs** | [`https://parity.sirhao.top/catalog/`](https://parity.sirhao.top/catalog/) | Crawl-friendly HTML directories for brands, product groups, and stores |
| **LLMs Core Index** | [`https://parity.sirhao.top/llms.txt`](https://parity.sirhao.top/llms.txt) | Concise Markdown guide to public routes and catalog pages |
| **LLMs Full Snapshot** | [`https://parity.sirhao.top/llms-full.txt`](https://parity.sirhao.top/llms-full.txt) | Extended Markdown index with sanitized live pricing & store snapshots |
| **XML Sitemaps** | [`https://parity.sirhao.top/sitemap.xml`](https://parity.sirhao.top/sitemap.xml) | Sharded sitemaps (`sitemap-shops.xml`, `sitemap-products.xml`) |

---

## Screenshots

| Bilingual Search Workbench (English) | Multi-Store Price Comparison (ChatGPT) |
| :---: | :---: |
| <img src="docs/images/desktop-home-en.png" alt="PRISM Parity English homepage showing AI subscription search, brand radar sidebar, and live index stats" /> | <img src="docs/images/desktop-home-zh.png" alt="PRISM Parity Chinese comparison view expanding 103 ChatGPT Plus store quotes side by side with official price reference" /> |
| **Store Directory & Integration Codes** | **Mobile Responsive View (`390px`)** |
| <img src="docs/images/desktop-shops-codes.png" alt="PRISM Parity store directory filtered by public integration codes, system type badges, and product counts" /> | <img src="docs/images/mobile-home-zh.png" width="240" alt="PRISM Parity mobile responsive layout showing two-row masthead, mode switch, search box, and compact 3-column metrics" /> |

---

## Core Capabilities

- **Normalized Multi-Store Price Aggregation (`product_groups`)**: Parses raw product titles and categories via configurable regex rule sets ([`src/config/brand-rules.json`](src/config/brand-rules.json)), splitting brand, form factor (ready account / top-up & redeem code / API relay / SMS verification), tier (`Plus`, `Pro`, `Team`, `Max 5x`, `Max 20x`, `Ultra`), duration, warranty, and region into comparable SKUs.
- **Public Store Directory & Integration Code Extraction**: Automatically detects storefront software (`ldxp`, `catfk`, `16688`, `dujiaoka`, `acg-faka`) and extracts public distribution/supplier integration codes (`对接码` / `分销码`) for resellers and store operators.
- **Bilingual i18n (`zh` / `en`) & Mobile-First UI**: Automatic locale detection via `CF-IPCountry`, `Accept-Language`, cookie, or `?lang=zh|en` query parameter ([`src/i18n/locale.ts`](src/i18n/locale.ts), [`public/i18n.js`](public/i18n.js)), paired with responsive `375px+` mobile cards and drawers.
- **Search & AI Retrieval Optimization (SEO + GEO)**:
  - Server-rendered semantic HTML catalogs (`/catalog/brands/:group/`, `/catalog/products/:key/`, `/catalog/shops/:id/`) with `Schema.org` JSON-LD (`Offer`, `AggregateOffer`, `Product`, `HowTo`, `FAQPage`, `BreadcrumbList`).
  - Standard `/llms.txt` and live `/llms-full.txt` endpoints, plus repository-level [`llms.txt`](llms.txt) for developer and LLM crawlers.
  - Strict privacy sanitization (`hideTelegramContacts`) across public APIs, HTML pages, and LLM indexes.
- **Dual Runtime Deployment**:
  - **Edge Native**: TypeScript on **Cloudflare Workers** + **Workers Static Assets** + **Cloudflare D1** SQLite.
  - **Self-Hosted**: Pre-bundled **Miniflare / workerd** runtime in [`deploy/huoshan/`](deploy/huoshan/README.md) with local persistent SQLite, systemd services, automated online backups, and Nginx/OpenResty reverse proxy support.

---

## Supported Categories & Store Systems

### Product & Brand Coverage

| Domain | Tracked Brands & Keywords |
| :--- | :--- |
| **AI Chat & Coding** | `ChatGPT` (`Plus` / `Pro` / `Team` / `Go`), `Codex` (`CLI` / `Cloud`), `Claude` (`Pro` / `Max 5x` / `Max 20x` / `Code`), `Gemini` (`AI Pro` / `AI Ultra`), `Cursor`, `Kiro`, `Grok` (`SuperGrok`), `DeepSeek`, `Antigravity`, `Augment`, `Perplexity`, `Muse`, `Zhipu (智谱 GLM)`, `Qwen (千问)`, `MiniMax` |
| **AI API & Infra** | `API Relays (中转额度 / One API / New API)`, `Virtual Cards (虚拟卡)`, `Residential & Proxy IPs (代理IP)`, `Email Accounts (邮箱账号)`, `SMS Verification (接码服务)` |
| **Digital Media & Utilities** | `AI Video / Image / Music / Creation`, `Cloud Drives (网盘服务)`, `Media Memberships (影音会员)`, `Software Tools`, `Gaming`, `SIM & Data Cards`, `Tutorials & Digital Assets` |

### Supported Storefront Adapters

| Platform | Key | Collection & Integration Mechanism |
| :--- | :--- | :--- |
| **LDXP (联动小铺)** | `ldxp` | Public store pages & API (`wzyp.cn` / `pay.ldxp.cn`), integration code extraction |
| **Yunmao (云猫寄售)** | `catfk` | Standardized digital consignment storefront snapshot adapter |
| **16688 Platform (16688交易平台)** | `16688` | HTML storefront parser for multi-category wholesale/retail stores |
| **Dujiaoka (独角数卡)** | `dujiaoka` | Open-source self-hosted digital card shop integration via public URL / structured data |
| **ACG-Faka (二次元发卡)** | `acg-faka` | Self-hosted digital storefront index via public URL submission |

---

## Architecture Overview

```mermaid
flowchart LR
  S["Public Storefronts<br/>(LDXP / CatFK / 16688 / Dujiaoka)"] --> C["Adapters & Local Sync<br/>(src/collector + ldxp-sync-kit)"]
  C --> E["ETL Cleaner & Brand Rules<br/>(src/config/brand-rules.json)"]
  E --> D[("Cloudflare D1 /<br/>Self-Hosted SQLite")]
  D --> W["TypeScript Worker<br/>(src/index.ts)"]
  W --> API["JSON APIs<br/>(/api/products, /api/shops)"]
  W --> SEO["SEO & GEO Engine<br/>(/catalog/*, /sitemap*, /llms*.txt)"]
  W --> UI["Bilingual Static Assets<br/>(public/index.html, i18n.js, styles.css)"]
```

---

## Install as a progressive web app (PWA)

- **iPhone and iPad:** Open PRISM in Safari, tap Share, then **Add to Home Screen**. If the system offers **Open as Web App**, keep it on. [Apple's instructions](https://support.apple.com/guide/iphone/iphea86e5236/ios)
- **Android:** Use the site's install button if the browser offers a native prompt. Otherwise open Chrome or Edge's menu and look for **Install app** or **Add to Home screen**. An in-app browser may require opening the same page in your system browser first.
- **Desktop:** In Chrome or Edge, use the address bar's install icon or the browser menu. Safari on macOS Sonoma or later uses **File → Add to Dock**. [Apple's instructions](https://support.apple.com/104996)

The installed app opens the public PRISM homepage in a standalone window where the browser supports it. Installation does not require a service worker on supported current browsers. PRISM does not register one or provide offline search, quotes or AI; browsing still needs a connection. The site-level prompt is mobile-only and never installs the app without an action from you. [Chrome install criteria](https://web.dev/articles/install-criteria) · [Edge install guidance](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/)

On mobile, reopen the guide from **More → Add to Home Screen** or **Tools**. **Remind me later** snoozes automatic reminders for seven days. **Don't remind me again** turns them off for that browser without removing the manual entry. These preferences are stored on the device.

Local verification: `node scripts/check-pwa-install.cjs` (Playwright and Edge required) simulates mobile environments and the native prompt; it does not install the app. Before releasing, verify the actual system install and standalone launch on physical iOS and Android devices.

## Quick Start (Local Development)

Requires **Node.js 22+**.

```bash
npm ci
npm run db:migrate:local
npm run dev
```

- **Cloudflare Deployment**: Configure your own D1 `database_id` in [`wrangler.jsonc`](wrangler.jsonc) before running `npm run deploy`.
- **Authenticated Local Endpoints**: Add `INGEST_SECRET` (and admin credentials if testing `/admin/`) in a local `.dev.vars` file. Never commit secrets or `.sqlite` databases.
- **Self-Hosted Deployment**: See [`deploy/huoshan/README.md`](deploy/huoshan/README.md) for `esbuild` bundling (`deploy/huoshan/entry.ts` -> `worker.mjs`) and `workerd` systemd deployment.

### Tests & Verification

```bash
npm test             # Vitest + Cloudflare Workers pool suite
npm run test:node    # Node checks for public assets and admin UI
npm run typecheck    # TypeScript strict check (tsc --noEmit)
```

For offline navigation checks, run `npm run test:browser:navigation` after `npm ci`. It uses local Microsoft Edge by default; `BROWSER_CHANNEL=chrome npm run test:browser:navigation` uses a local Google Chrome installation.

---

## Public API

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/products` | `GET` | Search and compare product groups. Public pagination exposes up to 300 matching groups, reported as `visibleTotal`. Full pagination requires `full=1` and the sync key as a Bearer token. |
| `/api/shops` | `GET` | Public store directory filterable by system type (`ldxp`, `catfk`, etc.), stock status, and integration codes |
| `/api/shops/:id` | `GET` | Public store profile (sanitized description, metadata) |
| `/api/shops/:id/products` | `GET` | Full store quotes for synchronization; requires the Bearer sync key. |
| `/api/locale` | `GET` | Resolves active locale (`zh` / `en`) from query, cookie, `CF-IPCountry`, and `Accept-Language` |
| `/llms.txt` & `/llms-full.txt` | `GET` | Machine-readable Markdown summaries for AI search engines and agents |
| `/sitemap.xml` | `GET` | Dynamic XML sitemap index referencing sharded product and store sitemaps |

> **Try these filters on the live site**:
> - [Compare ChatGPT offers](https://parity.sirhao.top/?group=ChatGPT)
> - [Stores with public integration codes](https://parity.sirhao.top/?mode=shop&hasIntegrationCode=1)
> - [LDXP stores only](https://parity.sirhao.top/?mode=shop&systemType=ldxp)

---

## Project Structure

- [`src/`](src/) — Worker entrypoint, API handlers, HTML localization middleware, ETL cleaner, collectors, and SEO/GEO generators.
- [`public/`](public/) — Responsive web app (`index.html`, `app.js`, `i18n.js`, `styles.css`), guide pages (`/about/`, `/guide/*`, `/open-store-guide/`), and `robots.txt`.
- [`migrations/`](migrations/) — Cloudflare D1 / SQLite schema migrations.
- [`tests/`](tests/) — Vitest Workers-pool tests (`i18n`, search, collector, SEO, APIs) and Node check scripts.
- [`deploy/huoshan/`](deploy/huoshan/README.md) — Self-hosted Miniflare/`workerd` runner, systemd units, Nginx config, and online SQLite backup scripts.
- [`src/shared/`](src/shared/) — Runtime helpers the ingest endpoint needs (16688 platform keys, LDXP offer versions, snapshot limits).
- **Sync tooling** — Collection and incremental push are maintained in [github.com/Sirhap/ldxp-sync-kit](https://github.com/Sirhap/ldxp-sync-kit); this repository only receives pushes through `POST /api/ingest`.
- [`BRAND-RULES.md`](BRAND-RULES.md) — Specification for brand & category regex rules in `src/config/brand-rules.json`.
- [`INTEGRATION-CODES.md`](INTEGRATION-CODES.md) — Rules for extracting and displaying store integration/distribution codes.

---

## FAQ (Frequently Asked Questions)

### What is PRISM Parity (棱镜比价)?
PRISM Parity is an open-source information aggregation and price comparison platform for AI subscriptions (ChatGPT, Codex, Claude, Gemini, Cursor, DeepSeek, Grok), API relays, and digital goods sold on public card-store websites.

### Does PRISM Parity sell accounts or process payments?
No. It strictly collects publicly visible catalog snapshots for side-by-side price discovery and store navigation. Users click through to the original store to confirm real-time stock, delivery method, and warranty policies.

### What is a store integration code (店铺对接码 / 分销码)?
On platforms like LDXP (联动小铺), merchants publish supplier/distribution codes so resellers can link upstream inventory into their own storefronts. PRISM Parity parses sanitized public store descriptions to surface and filter valid codes.

### How does the bilingual (`zh` / `en`) localization work?
The Worker inspects `?lang=`, the `ldxp_locale` cookie, `CF-IPCountry` (defaulting `CN`, `HK`, `MO`, `TW` to `zh` and other regions to `en`), and `Accept-Language` to serve localized `<html lang>`, metadata, and client-side dictionaries in [`public/i18n.js`](public/i18n.js).

### Can I self-host without Cloudflare Workers?
Yes. Automated scraping is disabled by default (`AUTO_SYNC_ENABLED=false`), and [`deploy/huoshan/`](deploy/huoshan/README.md) provides a complete self-hosted runtime powered by Node.js, Miniflare/workerd, and local D1 SQLite.

---

## Security, Privacy & License

- See [`SECURITY.md`](SECURITY.md) for secret management, privacy sanitization (`hideTelegramContacts`), and vulnerability reporting.
- See [`CONTRIBUTING.md`](CONTRIBUTING.md) for rule editing and test requirements.
- Licensed under the [MIT License](LICENSE).
