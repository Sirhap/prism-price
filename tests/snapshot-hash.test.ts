import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_NORMALIZATION_VERSION,
  computeSnapshotHash,
} from "../src/collector/etl/hashAndDiff";
import type { RawShopSnapshot } from "../src/types";

/**
 * 服务端自己的快照摘要基线。同步工具（ldxp-sync-kit）维护的哈希若与这里不一致，
 * 会把未变化的店铺判成变更并整店重推，所以这里的期望值不能随意改。
 */
const snapshot: RawShopSnapshot = {
  shopName: "跨端摘要测试",
  canonicalUrl: "https://example.com/",
  telegram: "@test_hash",
  shopSellCount: 42,
  salesVisible: true,
  depositVisible: false,
  depositMoney: null,
  items: [
    { itemKey: "b", rawName: "Codex 成品号", shopCategory: "AI", price: 10.5, stockCount: null, stockStatus: "normal", itemUrl: "https://example.com/b" },
    { itemKey: "a", rawName: "AI创作 即梦 10亿token 成品号", shopCategory: "AI", price: 5, stockCount: 3, stockStatus: "low", itemUrl: "https://example.com/a" },
  ],
};

const BASE_HASH = "837aa8fc5b4e682820a01fb3458b3a27cf5868145a1e4ccf4f70ce6ad36b65cb";

describe("商品快照摘要", () => {
  it("归一化版本为 12", () => {
    expect(SNAPSHOT_NORMALIZATION_VERSION).toBe(12);
  });

  it("基线快照摘要稳定，商品顺序不影响结果", async () => {
    expect(await computeSnapshotHash(snapshot)).toBe(BASE_HASH);
    expect(await computeSnapshotHash({ ...snapshot, items: [...snapshot.items].reverse() })).toBe(BASE_HASH);
  });

  it("店铺简介变化不触发整店重写", async () => {
    for (const description of ["", "新店简介\r\n支持自助售后", "另一段完全不同的长简介\n客服 24 小时在线"]) {
      expect(await computeSnapshotHash({ ...snapshot, description })).toBe(BASE_HASH);
    }
  });

  it("空店、店铺链接、展示开关与商品链接变化会改变摘要", async () => {
    expect(await computeSnapshotHash({ ...snapshot, items: [] }))
      .toBe("2029c99669fe88e065a32b636e56b41ffeda4f3faefa13157b1fefde6d363754");
    expect(await computeSnapshotHash({ ...snapshot, canonicalUrl: "https://new.example/" }))
      .toBe("915791b604f04813359eac6d855ba071e1b358c626dd6af1f073a8c35f733888");
    expect(await computeSnapshotHash({ ...snapshot, salesVisible: false }))
      .toBe("ddafc0b10c63156b7d38929567f5d1953e855449c2b14503b71923e5b477e2ae");
    expect(await computeSnapshotHash({ ...snapshot, depositVisible: true }))
      .toBe("fadbf0f098d79d35d2ad39f957b061289d832a93c2539510279fbd5d590759e4");
    expect(await computeSnapshotHash({
      ...snapshot,
      items: snapshot.items.map((item, index) => (index === 0 ? { ...item, itemUrl: "https://new.example/item" } : item)),
    })).toBe("35ac326dc2cae43c9d68351f1a7c74425584d9afe50446ce31b2059192462fe5");
  });
});
