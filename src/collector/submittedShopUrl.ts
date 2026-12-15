import { inferShopSystem } from "./shopSystems";
import { MARKET16688_HOST, MARKET16688_HOSTS } from "../shared/market16688.mjs";

/** Normalize public storefront URLs without fetching the submitted destination. */
export function normalizeSubmittedShopUrl(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 2048) return null;
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const platforms: Record<string, string> = {
    'pay.ldxp.cn': 'wzyp.cn', 'wzyp.cn': 'wzyp.cn',
    'catfk.com': 'catfk.com', 'www.catfk.com': 'catfk.com',
  };
  const canonicalHost = MARKET16688_HOSTS.includes(host) ? MARKET16688_HOST : platforms[host];
  if (!canonicalHost) {
    if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost') || /^[0-9.]+$/.test(host) || host.includes(':')) return null;
    url.hash = '';
    url.search = '';
    return url.href.replace(/\/$/, '');
  }
  const match = url.pathname.match(/^\/shop\/([a-zA-Z0-9_-]{1,100})\/?$/);
  if (!match) return null;
  return `https://${canonicalHost}/shop/${match[1]}`;
}

/** New self-hosted submissions keep this marker even if an admin later changes their adapter.
 * Older public records use the submitted- namespace and are identified by the original URL.
 * Do not infer this restriction from the editable system_type label of legacy admin imports.
 */
export function isSelfHostedSubmission(id: string, shopUrl: string): boolean {
  return id.startsWith("submitted-third-") ||
    (id.startsWith("submitted-") && inferShopSystem(shopUrl) === "unknown");
}
