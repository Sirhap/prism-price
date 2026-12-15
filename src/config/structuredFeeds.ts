import { MARKET16688_HOSTS } from "../shared/market16688.mjs";

/** Reviewed server-side allowlist. Never populate endpoints from submissions or a remote response. */
export interface SupplementalSource {
  format: "woocommerce.store.v1" | "google.merchant.tsv";
  url: string;
}

export interface BigejiaSource {
  format: "bigejia.v1";
  url: string;
  /** Strip only this exact merchant prefix to preserve the original platform's item key. */
  idPrefix?: string;
}

export interface ItemsSource {
  format: "items.v2";
  url: string;
  shopId: string;
  shopCode: string;
  /** Only a first-page transport outage may switch to a reduced, single-store feed. */
  fallback?: BigejiaSource;
}

export interface StructuredFeed {
  /** First URL is the authoritative storefront; the rest are exact aliases. */
  shopUrls: readonly [string, ...string[]];
  /** Build direct product links locally. A feed cannot redirect traffic to another shop. */
  productBase: string;
  source: ItemsSource | BigejiaSource;
  /** Same-origin optional catalog. Only read after the primary bigejia.v1 has passed. */
  supplement?: SupplementalSource;
  /** Advertise server pulls to the authenticated local-sync client. */
  collectorManaged?: true;
  /** Enable only after the routine collector has proved it uses the server pull. */
  collectorAuthoritative?: true;
}

const itemsUrl = "https://compare.mengzeshop.com/api/items";

export const structuredFeeds: readonly StructuredFeed[] = [
  {
    shopUrls: ["https://wzyp.cn/shop/mengze", "https://pay.ldxp.cn/shop/mengze"],
    productBase: "https://wzyp.cn/item/",
    collectorManaged: true,
    source: {
      format: "items.v2", url: itemsUrl, shopId: "liandong", shopCode: "mengze",
      fallback: {
        format: "bigejia.v1", url: "https://compare.mengzeshop.com/bigejia.json",
        idPrefix: "mengze_wzyp",
      },
    },
  },
  {
    shopUrls: MARKET16688_HOSTS
      .flatMap(host => [`https://${host}/shop/MENGZE`, `https://${host}/shop/S528762`]) as [string, ...string[]],
    productBase: "https://www.16688.com.cn/goods/",
    collectorManaged: true,
    source: { format: "items.v2", url: itemsUrl, shopId: "16688", shopCode: "S528762" },
  },
];

/** Exact aliases only, never a host-wide match or an editable system label. */
export function collectorFeedFor(shopUrl: string) {
  const normalized = shopUrl.replace(/\/+$/, "");
  return structuredFeeds.find(feed => feed.collectorManaged &&
    feed.shopUrls.some(url => url.replace(/\/+$/, "") === normalized));
}
