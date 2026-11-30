# Contributing to PRISM Parity (棱镜比价)

Thank you for helping improve **PRISM Parity**!

## Development Workflow

1. Use **Node.js 22+** and install dependencies with `npm ci`.
2. Initialize local D1 migrations: `npm run db:migrate:local`.
3. Start the local dev server: `npm run dev`.

## Updating Brand Classification Rules

- Edit [`src/config/brand-rules.json`](src/config/brand-rules.json) rather than hardcoding branches inside ETL cleaners.
- Follow all constraints documented in [`BRAND-RULES.md`](BRAND-RULES.md) (unique IDs, valid regex without stateful `g`/`y` flags, and minimal regression fixtures for ambiguous titles).
- `src/config/brand-rules.json` is part of the sync contract. After editing it, copy it to [ldxp-sync-kit](https://github.com/Sirhap/ldxp-sync-kit) and refresh both `contract/sync-contract.json` files, otherwise `npm run verify:contract` fails.

## Where Sync Code Lives

- Collection, sharding, rate limiting, checkpoints, and the `/api/ingest` client live **only** in [ldxp-sync-kit](https://github.com/Sirhap/ldxp-sync-kit). Do not add those scripts back here.
- This repository keeps the receiving side (`src/routes/api.ts`, `src/collector/`) plus the few runtime files both sides share, listed in [`contract/sync-contract.json`](contract/sync-contract.json).
- Shared behaviour (snapshot hash, placeholder filtering, storefront description/Telegram normalization, 16688 keys, snapshot limits) is pinned by [`contract/fixtures.json`](contract/fixtures.json); each repository asserts its own implementation against it, so never copy the other side's implementation into a test.

## Required Checks Before Opening a Pull Request

Run all checks locally and ensure zero failures:

```bash
npm run typecheck
npm test
npm run test:node
npm run verify:contract
```

For UI or bilingual (`zh` / `en`) text changes, update [`public/i18n.js`](public/i18n.js) and [`src/i18n/locale.ts`](src/i18n/locale.ts) consistently and verify mobile responsiveness (`375px` viewport).

## Boundaries

- Do not commit `.dev.vars`, `.wrangler/`, `*.sqlite` databases, or production credentials.
- Do not add scrapers targeting authenticated or private endpoints; storefront adapters must only inspect publicly accessible pages with SSRF protection (`assertSafePublicUrl`).
