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

const BASE_HASH = "98b8f62c86abc4f1c0938d6ca64b78e0eb82e69824e579c1f363f29076936361";

describe("商品快照摘要", () => {
  it("归一化版本为 13", () => {
    expect(SNAPSHOT_NORMALIZATION_VERSION).toBe(13);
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
      .toBe("e8cbad95072e38bc4b85f1345376479e8058a94227d63948474440d30e76fb5b");
    expect(await computeSnapshotHash({ ...snapshot, canonicalUrl: "https://new.example/" }))
      .toBe("c3c91d1a785fe8bcb3a25f73e427fe66eae2d1dfcb668ad37754728a6556f096");
    expect(await computeSnapshotHash({ ...snapshot, salesVisible: false }))
      .toBe("02f62cea79f7fa789a5214ac4f05a6aa230969ed1e73608ab6b5119aa773bf0a");
    expect(await computeSnapshotHash({ ...snapshot, depositVisible: true }))
      .toBe("54eaff13e9bfe84842100f4d010cf7d6d23b3d3391efe21209c2cb6e7dda2089");
    expect(await computeSnapshotHash({
      ...snapshot,
      items: snapshot.items.map((item, index) => (index === 0 ? { ...item, itemUrl: "https://new.example/item" } : item)),
    })).toBe("e96b98379669875032a470fe14c87d71087bf19303f6bdd8b1a8040b8c18885e");
  });
});
