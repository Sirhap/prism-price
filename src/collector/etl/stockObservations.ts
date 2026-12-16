const DAY_MS = 86_400_000;
const BEIJING_OFFSET_MS = 8 * 3_600_000;
export const STOCK_WARNING_DAYS = 3;

function beijingDay(time: number): string {
  return new Date(time + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

/** A streak stays current overnight, but expires when an entire Beijing day is missed. */
export function isCurrentStockWarning(lastZeroDay: unknown, now = Date.now()): boolean {
  return typeof lastZeroDay === "string" &&
    (lastZeroDay === beijingDay(now) || lastZeroDay === beijingDay(now - DAY_MS));
}

export async function hasStockObservations(db: D1Database): Promise<boolean> {
  return !!await db.prepare("SELECT 1 FROM pragma_table_info('offers') WHERE name = 'stock_zero_days'").first();
}

/** A mature observation moves the update timestamp, not the materialized preview. */
export async function prepareZeroStockObservations(db: D1Database, offerIds: string[], nowIso: string): Promise<D1PreparedStatement[]> {
  if (!offerIds.length || !await hasStockObservations(db)) return [];
  const now = Date.parse(nowIso);
  const today = beijingDay(now);
  const yesterday = beijingDay(now - DAY_MS);
  const ids = JSON.stringify(offerIds);
  return [
    // Detect the fresh streak before updating it. When the group already
    // changed in this same snapshot, its timestamp is already up to date.
    db.prepare(`UPDATE product_groups SET updated_at = ?
      WHERE group_key IN (
        SELECT group_key FROM offers
        WHERE id IN (SELECT value FROM json_each(?)) AND stock_count = 0
          AND stock_zero_day = ? AND stock_zero_days >= ?
      ) AND updated_at IS NOT ?`)
      .bind(nowIso, ids, yesterday, STOCK_WARNING_DAYS - 1, nowIso),
    db.prepare(`UPDATE offers SET
        stock_zero_days = CASE WHEN stock_zero_day = ? THEN MIN(stock_zero_days + 1, ?) ELSE 1 END,
        stock_zero_day = ?
      WHERE id IN (SELECT value FROM json_each(?)) AND stock_count = 0
        AND (stock_zero_day IS NULL OR stock_zero_day < ?)`)
      .bind(yesterday, STOCK_WARNING_DAYS, today, ids, today),
  ];
}

/** Only mature streaks qualify for a public warning. */
export function stockWarningDay(row: { stock_zero_day?: unknown; stock_zero_days?: unknown }): string | undefined {
  return Number(row.stock_zero_days) >= STOCK_WARNING_DAYS && typeof row.stock_zero_day === "string"
    ? row.stock_zero_day : undefined;
}

/** Expose an advisory flag, not internal observation metadata, on a public quote. */
export function stockWarning(offer: { stockWarningDay?: unknown }): { longTermOutOfStock?: true } {
  return isCurrentStockWarning(offer.stockWarningDay) ? { longTermOutOfStock: true } : {};
}
