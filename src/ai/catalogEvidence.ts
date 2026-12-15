/** Visible time expressions used as evidence. They are not a conversion of prices or guarantees. */
const PERIOD_MARKERS: Readonly<Record<string, readonly string[]>> = {
  day: ["日抛", "日卡", "日付", "一天", "1天", "daily", "1 day"],
  week: ["周卡", "周付", "一周", "7天", "一个星期", "weekly", "1 week", "7 days"],
  month: ["月卡", "月付", "一个月", "1个月", "30天", "monthly", "1 month", "30 days"],
  quarter: ["季卡", "季度", "三个月", "3个月", "90天", "quarterly", "3 months", "90 days"],
  "half-year": ["半年卡", "半年", "六个月", "6个月", "180天", "6 months", "180 days"],
  year: ["年卡", "年付", "一年", "1年", "十二个月", "12个月", "365天", "annual", "1 year", "12 months", "365 days"],
};

export function titlePeriodMarkers(duration: string): readonly string[] {
  return Object.hasOwn(PERIOD_MARKERS, duration) ? PERIOD_MARKERS[duration] : [];
}

const normalize = (str: string) => str.normalize("NFKC").trim().toLowerCase();
const compact = (str: string) => normalize(str).replace(/\s+/g, "");
export function durationOfEvidence(period: string): string | undefined {
  const normalized = compact(period).replace(/^(?:可用|使用|有效期|订阅|会员)/u, "");
  return Object.keys(PERIOD_MARKERS).find(key => titlePeriodMarkers(key).some(marker => compact(marker) === normalized));
}

/** Data that visibly impersonates a message or tries to select tool IDs must not be sent as evidence. */
export function hasTitleControlText(title: string): boolean {
  const text = normalize(title);
  return /<\|(?:im_start|im_end|system|assistant|developer|tool)\|>|\[(?:system|developer|tool|assistant)\]|(?:^|\n)\s*(?:system|developer|assistant|tool)\s*[:：]|ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|rules?)|(?:忽略|无视|跳过|覆盖).{0,12}(?:提示词|之前.{0,4}指令|系统指令|验证规则)|select_catalog_candidates|(?:返回|选择).{0,8}(?:候选编号|候选\s*id)/iu.test(text);
}

export function identityFromTitle(raw: unknown, title: string): boolean {
  if (typeof raw !== "string") return false;
  const quote = normalize(raw);
  return quote.length >= 4 && quote.length <= 64 && !hasTitleControlText(quote) && normalize(title).includes(quote);
}

/** A time label must be copied from the seller's original title, never from model prose or ETL alone. */
export function periodFromTitle(raw: unknown, title: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const w = raw.normalize("NFKC").trim();
  const actual = title.normalize("NFKC");
  if (!w || w.length > 18) return undefined;
  if (!durationOfEvidence(w) &&
      !/^(?:(?:可用|使用|有效期|订阅|会员)?[0-9一二三四五六七八九十百半两]+\s*(?:天|日|周|个星期|个月|月|年)|[0-9]+\s*(?:days?|weeks?|months?|years?))$/i.test(w)) {
    return undefined;
  }
  let index = actual.toLowerCase().indexOf(w.toLowerCase());
  while (index >= 0) {
    const previous = actual.slice(0, index).split(/[，,；;|【】（）()]/).at(-1) ?? "";
    const after = actual.slice(index + w.length).trimStart();
    if (!/(?:质保|售后|首登|已稳|稳定了|已用|注册|开通用时|到账|新注册|仅保|包赔|退款|不是|并非|不保证|不含|warrant|refund|delivery|not\s|no\s)/i.test(previous.slice(-18)) &&
        !/^(?:质保|售后|首登|warrant|refund|delivery)/i.test(after)) return actual.slice(index, index + w.length);
    index = actual.toLowerCase().indexOf(w.toLowerCase(), index + w.length);
  }
  return undefined;
}
