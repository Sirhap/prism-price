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

const BASE_HASH = "76617e7765233bc598c64ea88816766f4ec651d433813c020f3442c66c505cdd";

describe("商品快照摘要", () => {
  it("归一化版本为 14", () => {
    expect(SNAPSHOT_NORMALIZATION_VERSION).toBe(14);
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
      .toBe("f978b3d9164019be22536ecba523588f78678634d994ddf94efb71399e42339a");
    expect(await computeSnapshotHash({ ...snapshot, canonicalUrl: "https://new.example/" }))
      .toBe("a5e7c2c20b1023cb51877942bdd71808e7d5cda52a568abd790c140029d4134d");
    expect(await computeSnapshotHash({ ...snapshot, salesVisible: false }))
      .toBe("22176e8e89df18f08db0034ce0a018a73520a630c7918a8aeac3c9ed1026aa53");
    expect(await computeSnapshotHash({ ...snapshot, depositVisible: true }))
      .toBe("f3e085d7550786e592ba494e6fae54268af2ca02e3b3c6974216847898b7a141");
    expect(await computeSnapshotHash({
      ...snapshot,
      items: snapshot.items.map((item, index) => (index === 0 ? { ...item, itemUrl: "https://new.example/item" } : item)),
    })).toBe("6702b1653571c2444c43c0463f0018f8ed940aa5bcefe99fa03bb97e3fbcb032");
  });
});
