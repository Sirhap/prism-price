import config from "../config/shop-integration-codes.json" with { type: "json" };

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const labels = [...config.labels.map(escapeRegex), ...config.colonLabels.map((label) => `${escapeRegex(label)}(?=\\s*[:：∶=])`)];
// 标签与取值之间允许 emoji、装饰符和括号补充说明，避免"对接🐎：xxx""代理对接码（无广告）："漏识别。
const gap = "(?:[\\p{Extended_Pictographic}\\uFE0F\\u20E3]|️)*(?:\\s*[（(][^\\n）)]{0,20}[）)])?\\s*(?:为|是|為)?\\s*";
const labelPattern = new RegExp(`(?:${labels.join("|")})(?:${gap})[:：∶=]?\\s*`, "gu");
// 无冒号的紧邻内联标签：取值必须紧贴标签（中间不得有空白），避免"经销商对接 API 合作"之类散文被误判。
const inlineLabels = (config.inlineLabels || []).map(escapeRegex);
const inlinePattern = inlineLabels.length
  ? new RegExp(`(?:${inlineLabels.join("|")})(?:[\\p{Extended_Pictographic}\\uFE0F\\u20E3]|️)*(?:\\s*[（(][^\\n）)]{0,20}[）)])?`, "gu")
  : null;
// 独占一行的标签写法：整行只有标签和取值。
const inlineLinePattern = inlineLabels.length
  ? new RegExp(`^\\s*(?:${inlineLabels.join("|")})\\s*[:：∶=]?\\s*(.*?)\\s*$`, "u")
  : null;
// 行内标签 + 行尾唯一取值："代理对接 336699""棱镜实惠店|对接 DC261022DYJ3HCQJ"。
const inlineTailPattern = inlineLabels.length
  ? new RegExp(`(?:${inlineLabels.join("|")})\\s*[:：∶=]?\\s+(.+?)\\s*$`, "gu")
  : null;
const atom = "[A-Za-z0-9][A-Za-z0-9_-]*";
const validCode = new RegExp(`^${atom}(?:[ \\t]+${atom})*$`);
const standalone = new RegExp(`^(${atom}(?:[ \\t]+${atom})*)(?:[ \\t]*)$`);
const token = new RegExp(`^(${atom})(?![A-Za-z0-9_/@.:-])`);
// 码在前、标签在后："m0v2ufi6 分销对接"。取整行的码，标签必须位于行尾。
// 行尾可能是"分销对接""分銷對接"这类标签连写，需要整体匹配。
const prefixCodePattern = inlineLabels.length
  ? new RegExp(`^\\s*(${atom}(?:[ \\t]+${atom})*)\\s+(?:${inlineLabels.join("|")})\\s*$`, "u")
  : null;
// 码在前、标签为连写组合（"m0v2ufi6 分销对接"）。
const prefixCombinedPattern = inlineLabels.length
  ? new RegExp(`^\\s*(${atom})\\s+(?:${inlineLabels.join("|")}){1,2}\\s*$`, "u")
  : null;
const quotes = { '"': '"', "'": "'", "`": "`", "「": "」", "『": "』", "【": "】", "[": "]", "“": "”", "‘": "’" };
const rejected = /^(?:https?|telegram|undefined|null|sk-[A-Za-z0-9_-]+)$/i;

/**
 * 对明确标签后的值进行识别；多词码要求完整独立行或引号，不吞入后续说明。
 * @param {...(string | undefined)} texts 店名、简介等原文
 * @param {{ ownHosts?: string[] }} [options] 店铺所属平台域名，用于排除其它平台的分销码
 */
export function extractIntegrationCodes(...args) {
  const options = args.length && args[args.length - 1] && typeof args[args.length - 1] === "object" && !Array.isArray(args[args.length - 1])
    ? args.pop()
    : {};
  const texts = args;
  const codes = new Set();
  const ownHosts = new Set(options.ownHosts || []);
  for (const text of texts) {
    if (typeof text !== "string") continue;
    // 每段原文独立扫描，禁止前一字段的标签吸收下一字段的内容。
    for (const match of text.matchAll(labelPattern)) {
      const rest = text.slice(match.index + match[0].length);
      const line = rest.split(/\r?\n/, 1)[0];
      let code = "";
      const close = quotes[line[0]];
      if (close) {
        const end = line.indexOf(close, 1);
        if (end > 1) code = line.slice(1, end).trim();
      } else {
        const lineStart = text.lastIndexOf("\n", match.index - 1) + 1;
        const prefix = text.slice(lineStart, match.index).trim();
        // 仅“标签：完整值”行允许未加引号的空格；店名内联标签采用单 token。
        code = (!prefix ? standalone.exec(line)?.[1] : "") || token.exec(line)?.[1] || "";
      }
      if (code.length <= 128 && validCode.test(code) && !rejected.test(code)) codes.add(code);
    }
    // 无冒号的"对接/分销+值"：取值紧贴标签，或标签后紧跟冒号，或独占整行。
    // 三种形态之外一律按散文处理，避免"经销商对接 API 合作"被误判。
    if (inlinePattern) {
      for (const match of text.matchAll(inlinePattern)) {
        const rest = text.slice(match.index + match[0].length);
        const line = rest.split(/\r?\n/, 1)[0];
        let code = "";
        const close = quotes[line[0]];
        if (close) {
          const end = line.indexOf(close, 1);
          if (end > 1) code = line.slice(1, end).trim();
        } else {
          // 紧贴标签的单 token，或标签后紧跟冒号再取值。
          const adjacent = token.exec(line)?.[1] || "";
          const afterColon = /^\s*[:：∶=＝]\s*(.+)$/.exec(line)?.[1]?.trim() || "";
          const colonToken = afterColon ? token.exec(afterColon)?.[1] || "" : "";
          code = adjacent || colonToken;
        }
        if (!code || code.length > 128 || !validCode.test(code) || rejected.test(code)) continue;
        // 同一段文本若在该码附近给出了其他平台的注册地址，说明该码属于其它平台，不计入本店。
        if (belongsToOtherPlatform(text, match.index, code, ownHosts)) continue;
        codes.add(code);
      }
    }
    // 标签独占一行、其后整行只有一个码（"对接9527"/"对接 336699"），按独立行取值。
    if (inlinePattern) {
      for (const line of text.split(/\r?\n/)) {
        const match = inlineLinePattern.exec(line);
        if (!match) continue;
        const code = standalone.exec(match[1].trim())?.[1] || "";
        if (!code || code.length > 128 || !validCode.test(code) || rejected.test(code)) continue;
        if (belongsToOtherPlatform(text, text.indexOf(line), code, ownHosts)) continue;
        codes.add(code);
      }
    }
    // 行内标签 + 行尾唯一取值："代理对接 336699""棱镜实惠店|对接 DC261022DYJ3HCQJ"。
    // 行尾必须整体是一个码，否则"经销商对接 API 合作"这类散文会被误判。
    if (inlineTailPattern) {
      for (const match of text.matchAll(inlineTailPattern)) {
        const tail = match[1].trim();
        const code = standalone.exec(tail)?.[1] || "";
        if (!code || code.length > 128 || !validCode.test(code) || rejected.test(code)) continue;
        if (belongsToOtherPlatform(text, match.index, code, ownHosts)) continue;
        codes.add(code);
      }
    }
    // 码在前、标签在后："m0v2ufi6 分销对接"。
    if (prefixCodePattern) {
      for (const line of text.split(/\r?\n/)) {
        const match = prefixCombinedPattern.exec(line) || prefixCodePattern.exec(line);
        if (!match) continue;
        const code = match[1].trim();
        if (!code || code.length > 128 || !validCode.test(code) || rejected.test(code)) continue;
        if (belongsToOtherPlatform(text, text.indexOf(line), code, ownHosts)) continue;
        codes.add(code);
      }
    }
  }
  return [...codes];
}

/**
 * 判断紧邻标签的码是否归属其它平台。
 * 判据：码所在段落附近出现其它平台的地址，而该码本身没有出现在本店平台的地址里，
 * 说明这是别家平台的邀请码/分销码，不应算作本店的公开码。
 */
function belongsToOtherPlatform(text, labelIndex, code, ownHosts) {
  const lines = text.split(/\r?\n/);
  // 找到标签所在行与后续 3 行，避免跨段落误判。
  let cursor = 0;
  let startLine = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const lineStart = cursor;
    cursor += lines[i].length + 1;
    if (labelIndex >= lineStart && labelIndex < cursor) { startLine = i; break; }
  }
  const window = lines.slice(startLine, startLine + 4).join("\n").split(/\n\s*\n/, 1)[0];
  const urls = window.match(/https?:\/\/[^\s，。、）)]+/g) || [];
  if (!urls.length) return false;
  let hasForeignHost = false;
  let codeInOwnLink = false;
  for (const url of urls) {
    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
    const carries = url.includes(code);
    if (ownHosts.has(host)) {
      if (carries) codeInOwnLink = true;
      continue;
    }
    // 别家平台的地址（含纯域名注册页），只要同段落出现就可能意味着该码属于别家。
    hasForeignHost = true;
  }
  if (!hasForeignHost) return false;
  // 该码出现在本店平台地址里时仍归本店，例如 invite_token 与店铺地址一致的情况。
  return !codeInOwnLink;
}

/** 从店铺地址推导其所属平台域名集合，用于判定码的平台归属。 */
function platformHostsOf(...addresses) {
  const hosts = new Set();
  for (const address of addresses) {
    try {
      const host = new URL(String(address || "").trim()).hostname.toLowerCase();
      if (host) hosts.add(host);
      if (["wzyp.cn", "pay.ldxp.cn"].includes(host)) {
        hosts.add("wzyp.cn");
        hosts.add("pay.ldxp.cn");
      }
    } catch {
      // 地址不可解析时忽略，交由调用方按无平台信息处理。
    }
  }
  return hosts;
}

/** 仅规范化已知平台地址用于匹配；对接码本身绝不转数字或改写大小写。 */
export function normalizeIntegrationShopUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password) return "";
    if (!["wzyp.cn", "pay.ldxp.cn"].includes(url.hostname.toLowerCase())) return "";
    const match = url.pathname.match(/^\/shop\/([A-Za-z0-9_-]+)\/?$/i);
    return match ? `https://wzyp.cn/shop/${match[1].toLowerCase()}` : "";
  } catch {
    return "";
  }
}

const fallbackByUrl = new Map(config.fallbacks.map(({ shopUrl, code }) => [normalizeIntegrationShopUrl(shopUrl), code]));

/** 店名、简介公开标注优先；只有完全没有公开码时才采用用户维护的配置。 */
export function resolveIntegrationCodes(shop) {
  const ownHosts = [...platformHostsOf(shop.canonical_url, shop.shop_url)];
  const publicCodes = extractIntegrationCodes(shop.shop_name, shop.description, { ownHosts });
  if (publicCodes.length) return { codes: publicCodes, source: "public" };
  if (typeof shop.submitted_integration_code === "string" && shop.submitted_integration_code.trim()) return { codes: [shop.submitted_integration_code.trim()], source: "submitted" };
  for (const address of [shop.canonical_url, shop.shop_url]) {
    const fallback = fallbackByUrl.get(normalizeIntegrationShopUrl(address));
    if (fallback) return { codes: [fallback], source: "manual" };
  }
  return { codes: [], source: "none" };
}

/** 与解析器共用标签来源的候选过滤；平台地址候选由同一个解析入口最终验证，兼容查询串、旧域名和大小写。 */
export function integrationCodeCandidateFilter() {
  const needles = [...new Set([...config.labels, ...config.colonLabels, ...(config.inlineLabels || [])])];
  const clauses = needles.flatMap(() => ["INSTR(shop_name, ?) > 0", "INSTR(description, ?) > 0"]);
  clauses.push("TRIM(submitted_integration_code) != ''");
  // 此处只传输 id/名称/简介/地址小字段；宽松平台候选避免 SQL 与 URL 规范化行为不一致。
  for (const column of ["shop_url", "canonical_url"]) {
    clauses.push(`LOWER(${column}) LIKE '%wzyp.cn/shop/%'`, `LOWER(${column}) LIKE '%pay.ldxp.cn/shop/%'`);
  }
  return { sql: `(${clauses.join(" OR ")})`, params: needles.flatMap((label) => [label, label]) };
}
