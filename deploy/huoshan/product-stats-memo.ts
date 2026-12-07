import type { ProductStatsData, ProductStatsMemo } from "../../src/routes/productStats";

/**
 * Keep at most two statistics snapshots within an estimated 24 MiB. Requests only read these
 * plain objects; never retain a database handle or an in-flight request promise.
 */
export function createProductStatsMemo(
  maxBytes = 24 * 1024 * 1024,
  now: () => number = Date.now,
  maxEntries = 2,
): ProductStatsMemo {
  const entries = new Map<string, { data: ProductStatsData; expiresAt: number; size: number }>();
  let usedBytes = 0;
  let oversized: { key: string; expiresAt: number } | undefined;

  function remove(key: string): void {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    usedBytes -= entry.size;
  }

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) { remove(key); return undefined; }
      entries.delete(key);
      entries.set(key, entry);
      return entry.data;
    },
    isOversized(key) {
      if (oversized && oversized.expiresAt <= now()) oversized = undefined;
      return oversized?.key === key;
    },
    put(key, data, seconds) {
      // Estimate object and string overhead conservatively without serializing
      // the full result; the limit is an estimate, not a runtime heap limit.
      let size = 2 * key.length + 128;
      const buckets = Array.isArray(data) ? data : data.buckets;
      if (!Array.isArray(data)) {
        for (const groupKey of data.orderedKeys) {
          size += 48 + 2 * groupKey.length;
          if (size > maxBytes) break;
        }
      }
      for (const bucket of buckets) {
        size += 320 + 2 * (bucket.brand_group.length + bucket.normalized_type.length +
          bucket.normalized_plan.length + bucket.attr_duration.length);
        for (const groupKey of bucket.keys) size += 48 + 2 * groupKey.length;
        if (size > maxBytes) break;
      }
      if (!(seconds > 0 && Number.isFinite(seconds)) || maxEntries < 1 || size > maxBytes) {
        oversized = seconds > 0 && Number.isFinite(seconds) && size > maxBytes
        ? { key, expiresAt: now() + seconds * 1000 }
        : undefined;
        return false;
      }
      oversized = undefined;
      remove(key);
      while (entries.size >= maxEntries || usedBytes + size > maxBytes) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        remove(oldest);
      }
      entries.set(key, { data, expiresAt: now() + seconds * 1000, size });
      usedBytes += size;
      return true;
    },
  };
}
