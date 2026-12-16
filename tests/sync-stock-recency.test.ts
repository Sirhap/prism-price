/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {applyD1Migrations,env} from "cloudflare:test";
import {beforeAll,it,expect} from "vitest";
import {upsertAdminShops} from "../src/collector/scheduler";
import {persistShopSnapshot} from "../src/collector/etl/hashAndDiff";
import {handleApiRequest} from "../src/routes/api";
import {observeD1} from "../src/observability/d1Metrics";
import type {RawShopSnapshot,ShopRecord} from "../src/types";

beforeAll(async()=>{await applyD1Migrations(env.DB,env.TEST_MIGRATIONS);});
const day=86400000, current=Date.now();
const day1=new Date(current-2*day).toISOString(), day2=new Date(current-day).toISOString(), day3=new Date(current).toISOString();
function snapshot(id: string,stockCount:number,price=10):RawShopSnapshot {
  const canonicalUrl=`https://${id}.example/`;
  return {shopName:id,canonicalUrl,telegram:"",shopSellCount:null,salesVisible:false,depositVisible:false,depositMoney:null,items:[{itemKey:"k", rawName:`RecencyCanary Codex Pro ${id} 月卡`,shopCategory:"开发", price, stockCount,stockStatus:stockCount?"normal":"low",itemUrl:canonicalUrl+"k"}]};
}
async function save(id:string,s:RawShopSnapshot,t:string,db=env.DB) {
  const row=(await db.prepare("SELECT * FROM shops WHERE id=?").bind(id).first<ShopRecord>())!;
  return persistShopSnapshot(db,row,s,t);
}
async function register(id:string,s:RawShopSnapshot) {
  return upsertAdminShops(env.DB,[{id,shopUrl:s.canonicalUrl,shopName:s.shopName}]);
}
it("records both the long-stock warning and recently updated ordering",async()=>{
  const alpha="recency-alpha", beta="recency-beta";
  const out=snapshot(alpha,0), inStock=snapshot(beta,8);
  await register(alpha,out); await register(beta,inStock);
  await save(alpha,out,day1); await save(alpha,out,day2);
  await save(beta,inStock,day2);
  const readPreview=()=>env.DB.prepare("SELECT offers_preview_json,updated_at FROM product_groups WHERE lead_shop_id=?")
    .bind(alpha).first<{offers_preview_json:string;updated_at:string}>();
  const before=await readPreview();
  expect(before?.updated_at).toBe(day1);
  const meter=observeD1(env.DB,true);
  await expect(save(alpha,out,day3,meter.db)).resolves.toMatchObject({status:"unchanged"});
  expect(await readPreview()).toEqual({offers_preview_json:before?.offers_preview_json,updated_at:day3});
  const touched=meter.cost.statements.find(statement=>statement.sql.startsWith("UPDATE product_groups SET updated_at"));
  expect(touched?.rowsWritten).toBeGreaterThan(0);
  expect(touched?.rowsWritten).toBeLessThanOrEqual(5);
  const laterSameDay=new Date(Date.parse(day3)+1).toISOString();
  await save(alpha,out,laterSameDay);
  expect((await readPreview())?.updated_at).toBe(day3);
  const res=await handleApiRequest(new Request("http://localhost/api/products?q=recencycanary&sort=updated-desc&facets=0&page=1&pageSize=6"),env);
  const body=await res.json<{items:{updatedAt:string,offers:{shopId:string,longTermOutOfStock?:boolean}[]}[]}>();
  const result=body.items.map(row=>({name:row.offers[0].shopId,updatedAt:row.updatedAt,warning:row.offers[0].longTermOutOfStock??false}));
  expect(result).toEqual([
    {name:alpha,updatedAt:day3,warning:true},
    {name:beta,updatedAt:day2,warning:false},
  ]);
});
