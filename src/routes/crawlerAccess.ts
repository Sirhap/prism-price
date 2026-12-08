import { isLocalizedHtmlPath } from '../i18n/locale';
import { canCacheQuery } from '../cache/queryCache';
import { responseStore } from '../cache/responseStore';

const SCRIPT_AGENT = /^(?:curl|wget|python-requests|python-urllib|go-http-client|scrapy|httpx|aiohttp)(?:[\s/]|$)/i;
const SEARCH_INDEX_AGENTS = new Set([
  'googlebot', 'googlebot-image', 'googlebot-video', 'googlebot-news', 'google-inspectiontool',
  'bingbot', 'baiduspider', 'baiduspider-render', 'baiduspider-image', 'baiduspider-video',
  'yisouspider', 'applebot', 'duckduckbot', 'slurp', 'yandexbot',
]);

const LOCAL_BLOCKLIST_TTL_MS = 30_000;
let useLocalBlocklist = false;
let blocklistRevision = 0;
let localBlocklist: { ips: Set<string>; expiresAt: number } | undefined;

/** A single self-hosted worker can share plain IP data across requests. */
export function enableLocalCrawlerBlocklist(): void {
  useLocalBlocklist = true;
}

async function isBlockedIp(db: D1Database, ip: string): Promise<boolean> {
  if (!useLocalBlocklist) {
    return !!await db.prepare('SELECT 1 FROM crawler_blocked_ips WHERE ip = ?').bind(ip).first();
  }
  const now = Date.now();
  if (localBlocklist && now < localBlocklist.expiresAt) return localBlocklist.ips.has(ip);
  const revision = blocklistRevision;
  const { results } = await db.prepare('SELECT ip FROM crawler_blocked_ips').all<{ ip: string }>();
  const ips = new Set(results.map(row => row.ip));
  // A refresh started before an admin change must never republish the old list.
  if (revision === blocklistRevision) localBlocklist = { ips, expiresAt: now + LOCAL_BLOCKLIST_TTL_MS };
  return ips.has(ip);
}

export function normalizeCrawlerIp(value: string): string {
  const ip = value.trim();
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    return ip.split('.').every(part => String(Number(part)) === part && Number(part) <= 255) ? ip : '';
  }
  if (!ip.includes(':') || !/^[0-9a-f:.]{2,45}$/i.test(ip)) return '';
  try {
    return new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  } catch {
    return '';
  }
}

export function isCrawlerAgent(userAgent: string): boolean {
  return SCRIPT_AGENT.test(userAgent) ||
    /bot|spider|crawl|scraper|slurp|headless|lighthouse|chatgpt-user|google-extended|google-inspectiontool|googleother|meta-externalagent|perplexity-user/i.test(userAgent);
}

/** Search indexing requires an exact product token and no conflicting crawler or automation token. */
function isSearchIndexAgent(userAgent: string): boolean {
  let searchAgent = false;
  for (const [, product] of userAgent.matchAll(/(?:^|[;(\s])([a-z][a-z\d_.-]*)(?=\/|[;)\s]|$)/gi)) {
    if (SEARCH_INDEX_AGENTS.has(product.toLowerCase())) searchAgent = true;
    else if (isCrawlerAgent(product)) return false;
  }
  return searchAgent;
}

function isIndexablePath(path: string): boolean {
  return isLocalizedHtmlPath(path) || path === '/catalog' || path.startsWith('/catalog/') ||
    /^\/sitemap(?:-shops|-products)?\.xml$/.test(path);
}

function isOtherPublicContent(path: string): boolean {
  return path === '/go/open-store' || path === '/robots.txt' ||
    /^\/llms(?:-full)?\.txt$/.test(path) ||
    /^\/api\/(?:products|shops(?:\/.*)?|sponsors(?:\/.*)?|visit|locale|public-settings|shop-favorite|ai)$/.test(path);
}

/** Keep the first blocked request per IP in each node's one-minute window. */
async function shouldLogBlockedRequest(url: URL, ip: string): Promise<boolean> {
  if (!ip || !canCacheQuery(url)) return true;
  const key = new URL('/__prism_crawler_log__/v1', url.origin);
  key.searchParams.set('ip', ip);
  const request = new Request(key);
  const store = responseStore();
  try {
    if (await store.match(request)) return false;
    await store.put(request, new Response(null, { headers: { 'Cache-Control': 'public, max-age=60' } }));
  } catch (error) {
    console.warn('crawler_log_cache_unavailable', error);
  }
  return true;
}

/** 只拦公开内容，命中规则时再验证可使用同步豁免的请求。客户端 IP 必须由可信入口提供。 */
export async function checkCrawlerAccess(
  request: Request,
  path: string,
  db: D1Database,
  ctx: ExecutionContext,
  verifySyncRead?: () => Promise<boolean>,
): Promise<Response | null> {
  const indexable = isIndexablePath(path);
  if (!indexable && !isOtherPublicContent(path)) return null;
  const ip = normalizeCrawlerIp(request.headers.get('CF-Connecting-IP') || '');
  const userAgent = (request.headers.get('User-Agent') || '').trim();
  const agent = userAgent.slice(0, 300);
  const isCrawler = isCrawlerAgent(userAgent);
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  let blocked = isCrawler && path !== '/robots.txt' && !(isRead && indexable && isSearchIndexAgent(userAgent));
  if (!blocked && ip) {
    try {
      blocked = await isBlockedIp(db, ip);
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('no such table'))) {
        console.warn('crawler_blocklist_unavailable', error);
      }
    }
  }

  if (blocked && verifySyncRead && await verifySyncRead()) return null;

  if (blocked || isCrawler) {
    const now = Date.now();
    const day = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
    const logAccess = async () => {
      if (blocked && !await shouldLogBlockedRequest(new URL(request.url), ip)) return;
      await db.prepare(`INSERT INTO crawler_access_logs(day, visited_at, ip, request_path, method, user_agent, blocked)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(day, new Date(now).toISOString(), ip, path.slice(0, 300), request.method, agent, Number(blocked)).run();
    };
    ctx.waitUntil(logAccess().catch((error: unknown) => {
      if (!(error instanceof Error && error.message.includes('no such table'))) console.warn('crawler_access_log_failed', error);
    }));
  }

  return blocked ? new Response(request.method === 'HEAD' ? null : 'Internal Server Error', {
    status: 500,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
  }) : null;
}

type CrawlerAccessLog = { id: number; visitedAt: string; ip: string; path: string; method: string; userAgent: string; blocked: number; isBlocked: number };

export async function readCrawlerAccess(db: D1Database, from: string, to: string) {
  try {
    const [logs, blocklist] = await Promise.all([
      db.prepare(`SELECT logs.id, logs.visited_at AS visitedAt, logs.ip, logs.request_path AS path,
                  logs.method, logs.user_agent AS userAgent, logs.blocked, blocks.ip IS NOT NULL AS isBlocked
                  FROM crawler_access_logs AS logs LEFT JOIN crawler_blocked_ips AS blocks ON blocks.ip = logs.ip
                  WHERE logs.day BETWEEN ? AND ? ORDER BY logs.day DESC, logs.visited_at DESC, logs.id DESC LIMIT 50`)
        .bind(from, to).all<CrawlerAccessLog>(),
      db.prepare('SELECT ip, blocked_at AS blockedAt FROM crawler_blocked_ips ORDER BY blocked_at DESC, ip')
        .all<{ ip: string; blockedAt: string }>(),
    ]);
    return { available: true, logs: logs.results, blocklist: blocklist.results };
  } catch (error) {
    if (error instanceof Error && error.message.includes('no such table')) return { available: false, logs: [], blocklist: [] };
    throw error;
  }
}

export async function setCrawlerBlock(db: D1Database, ip: string, blocked: boolean) {
  if (blocked) {
    await db.prepare('INSERT OR IGNORE INTO crawler_blocked_ips(ip, blocked_at) VALUES (?, ?)').bind(ip, new Date().toISOString()).run();
  } else {
    await db.prepare('DELETE FROM crawler_blocked_ips WHERE ip = ?').bind(ip).run();
  }
  blocklistRevision += 1;
  localBlocklist = undefined;
}
