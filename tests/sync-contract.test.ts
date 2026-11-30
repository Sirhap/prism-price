import { describe, expect, it } from "vitest";
import fixtures from "../contract/fixtures.json";
import { extractTelegramFromSources, extractTelegramHandle, normalizeDescription } from "../src/collector/adapters/fetcher";
import {
  SNAPSHOT_NORMALIZATION_VERSION,
  computeSnapshotHash,
} from "../src/collector/etl/hashAndDiff";
import { isNonSalePlaceholderItem } from "../src/collector/etl/cleaner";
import type { RawShopSnapshot } from "../src/types";

/**
 * 服务端与 ldxp-sync-kit 各自实现同一套摘要、占位过滤与联系方式提取。
 * 契约以 contract/fixtures.json 为唯一来源，同步工具侧有对应测试；
 * 这里只断言服务端实现与 fixtures 一致，不再复制同步脚本。
 */

describe("服务端与同步工具的跨端契约", () => {
  it("归一化版本与契约清单一致", () => {
    expect(SNAPSHOT_NORMALIZATION_VERSION).toBe(fixtures.normalizationVersion);
  });

  it("商品快照摘要与契约 fixtures 中的本地结果一致", async () => {
    const expected = new Map(fixtures.snapshotHashes.map((entry) => [entry.name, entry.sha256]));
    for (const entry of fixtures.snapshotHashes) {
      const snapshot = entry.snapshot as unknown as RawShopSnapshot;
      const actual = await computeSnapshotHash(snapshot);
      expect(actual, `摘要不一致: ${entry.name}`).toBe(entry.sha256);
      if (entry.equals) {
        expect(entry.sha256, `${entry.name} 应等于 ${entry.equals}`).toBe(expected.get(entry.equals));
      }
    }
  });

  it("占位商品过滤与契约 fixtures 一致", () => {
    for (const entry of fixtures.placeholderItems) {
      expect(
        isNonSalePlaceholderItem(entry.rawName, entry.shopCategory, entry.price),
        `占位判定不一致: ${entry.rawName}`,
      ).toBe(entry.blocked);
    }
  });

  it("店铺简介规范化与契约 fixtures 一致", () => {
    for (const entry of fixtures.descriptions) {
      expect(normalizeDescription(entry.description)).toBe(entry.normalized);
    }
  });

  it("Telegram 提取与契约 fixtures 一致", () => {
    for (const entry of fixtures.telegramHandles) {
      expect(extractTelegramHandle(entry.telegramSource)).toBe(entry.telegram);
    }
  });

  it("多字段 Telegram 提取顺序与契约 fixtures 一致", () => {
    for (const entry of fixtures.telegramSourceLists) {
      expect(extractTelegramFromSources(...entry.sources)).toBe(entry.telegram);
    }
  });
});
