import { cachedQuery } from "../cache/queryCache";
import { normalizeSubmittedShopUrl } from "../collector/submittedShopUrl";
import { MARKET16688_HOSTS } from "../shared/market16688.mjs";
import { activeSponsorLinks } from "./sponsors";
import { STOCK_CATALOG_WINDOW_SECONDS, stockCatalogWindowStart, type StockFilter } from "./productStockFilter";

const hosts = [["wzyp.cn", "pay.ldxp.cn"], ["catfk.com", "www.catfk.com"], MARKET16688_HOSTS];

/** Match URLs locally. Never fetch an advertiser's link or match a whole marketplace by host. */
function linkVariants(links: string[]): string[] {
  const variants = new Set<string>();
  for (const link of links) {
    if (!URL.canParse(link)) continue;
    const url = new URL(link);
    const shop = normalizeSubmittedShopUrl(link);
    variants.add(link);
    if (url.hash.startsWith("#/")) continue;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key)) url.searchParams.delete(key);
    }
    const aliases = hosts.find(group => group.includes(url.hostname));
    if (shop && (aliases || !url.search)) variants.add(shop);
    for (const host of aliases ?? [url.hostname]) {
      url.hostname = host;
      variants.add(url.href);
      if (!url.search) {
        const base = url.href.replace(/\/$/, "");
        variants.add(base);
        variants.add(base + "/");
      }
    }
  }
  return [...variants];
}

interface SponsoredOffer {
  id: string;
  name: string;
  shopId: string;
  shopUrl: string;
  stockCount: number | null;
  stockStatus: string;
  shopName: string;
  itemUrl: string;
  price: number;
}

export interface SponsorOrder {
  prefix: string;
  params: string[];
  key: string;
  offers: Map<string, SponsoredOffer>;
}

/** Rank visible offers before pagination. A direct product link wins over a storefront link. */
export async function sponsorOrder(
  db: D1Database, url: URL, version: string, stock: StockFilter | null, now: number,
): Promise<SponsorOrder | undefined> {
  const window = stockCatalogWindowStart(now);
  const mode = !stock ? "all" : stock.params.length ? "recent" : "last";
  const key = `sponsored:${version}:${window}:${mode}`;
  const rows = await cachedQuery(url, key, async () => {
    const links = linkVariants(await activeSponsorLinks(db, now));
    if (!links.length) return [];
    const visible = stock ? `AND (${stock.hiddenOfferClause}) IS NOT TRUE` : "";
    const { results } = await db.prepare(`WITH links AS (SELECT value FROM json_each(?)),
      sponsored_shops AS (SELECT id FROM shops WHERE canonical_url IN links OR shop_url IN links)
      SELECT group_key, direct, id, name, shopId, shopUrl, shopName, itemUrl, price, stockCount, stockStatus
      FROM (
        SELECT o.group_key, o.item_url IN links AS direct, o.id, o.raw_name AS name,
          o.shop_id AS shopId, s.shop_url AS shopUrl, s.shop_name AS shopName,
          o.stock_count AS stockCount, o.stock_status AS stockStatus, o.item_url AS itemUrl, o.price,
          ROW_NUMBER() OVER (
            PARTITION BY o.group_key ORDER BY (o.item_url IN links) DESC, o.price, o.id
          ) AS position
        FROM offers o JOIN shops s ON s.id = o.shop_id
        WHERE (o.item_url IN links OR o.shop_id IN sponsored_shops) ${visible}
      ) WHERE position = 1`).bind(JSON.stringify(links), ...(stock?.params ?? []))
      .all<SponsoredOffer & { group_key: string; direct: number }>();
    return results;
  }, STOCK_CATALOG_WINDOW_SECONDS);
  if (!rows.length) return;
  const offers = new Map<string, SponsoredOffer>();
  const direct: string[] = [];
  for (const { group_key, direct: isDirect, ...offer } of rows) {
    offers.set(group_key, offer);
    if (isDirect) direct.push(group_key);
  }
  const params = direct.length ? [JSON.stringify(direct)] : [];
  if (direct.length < offers.size) params.push(JSON.stringify([...offers.keys()]));
  return { key, offers, params, prefix: "group_key IN (SELECT value FROM json_each(?)) DESC, ".repeat(params.length) };
}
