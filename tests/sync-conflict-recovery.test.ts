/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {applyD1Migrations, env, createExecutionContext} from "cloudflare:test";
import {beforeAll, expect, it} from "vitest";
import worker from "../src/index";

beforeAll(async()=> { await applyD1Migrations(env.DB,env.TEST_MIGRATIONS); });
function entry(id: string, price: number) {
  const url = `https://${id}.example/`;
  return { shopId:id, shopUrl:url, snapshot: {shopName:id,canonicalUrl:url,items:[{itemKey:"k",rawName:`ChatGPT Plus ${id} 月卡`,shopCategory:"",price,stockCount:7,stockStatus:"normal",itemUrl:url+"k"}]} };
}
function push(shops:unknown[], db=env.DB) {
  return worker.fetch(new Request("http://localhost/api/ingest", { method:"POST",headers: {"content-type":"application/json",authorization:"Bearer test-ingest-secret"},body:JSON.stringify({shops}) }), { ...env, DB:db }, createExecutionContext());
}
it.each(["price", "terminal error"])("isolates a concurrent %s in a multi-shop push", async(kind)=>{
  const middle = kind === "price" ? "sync-race-price" : "sync-race-terminal";
  const first = middle + "-first";
  const last = middle + "-last";
  expect((await push([entry(first,10), entry(middle,10), entry(last,10)])).status).toBe(200);
  let pause!:(value?:void)=>void, resume!:(value?:void)=>void;
  const arrived=new Promise<void>(r=>{pause=r}), resumed=new Promise<void>(r=>{resume=r});
  const isMiddleOffer=new WeakSet<D1PreparedStatement>();
  const db=new Proxy(env.DB, {
    get(target, key) {
      if (key==="prepare") return (sql:string)=>{
        const p=target.prepare(sql);
        if(kind === "price" ? !sql.includes("INSERT INTO offers") : !sql.includes("SET consecutive_failures = ?")) return p;
        return new Proxy(p,{get(st,k){
          if(k==="bind") return (...values:unknown[])=>{
            const bound=st.bind(...values);
            if(kind === "price" ? values[0] === middle + ":k" : values.at(-1) === middle) isMiddleOffer.add(bound);
            return bound;
          };
          const v=Reflect.get(st,k);
          return typeof v==="function"?v.bind(st):v;
        }});
      };
      if(key==="batch") return async (stmts:D1PreparedStatement[])=>{
        if(stmts.some(s=>isMiddleOffer.has(s))){ pause(); await resumed; }
        return target.batch(stmts);
      };
      const v=Reflect.get(target,key);
      return typeof v==="function"?v.bind(target):v;
    }
  });
  const conflict = kind === "price"
    ? entry(middle, 22)
    : { shopId: middle, shopUrl: entry(middle, 22).shopUrl, error: "店铺不存在" };
  const mixed=push([entry(first,21),conflict,entry(last,23)],db);
  await Promise.race([arrived,mixed.then(()=>{throw new Error("push did not reach its conflicting transaction");})]);
  try { expect((await push([entry(middle,41)])).status).toBe(200); } finally { resume(); }
  const response=await mixed;
  expect(response.status).toBe(200);
  const result=await response.json<{runId:string;outcomes:unknown[]}>();
  expect(result).toMatchObject({updatedCount:2,failedCount:1,processedCount:3,outcomes:[
    {shopId:first,status:"updated"},
    {shopId:middle,status:"failed",estimatedWrites:0,error:expect.stringContaining("同步期间已更新")},
    {shopId:last,status:"updated"},
  ]});
  const after=(await env.DB.prepare("SELECT shop_id,price FROM offers WHERE shop_id IN (?,?,?) ORDER BY shop_id")
    .bind(first,middle,last).all()).results;
  expect(after).toEqual([{shop_id:middle,price:41},{shop_id:first,price:21},{shop_id:last,price:23}]);
  expect(await env.DB.prepare("SELECT sync_state,consecutive_failures FROM shops WHERE id=?").bind(middle).first())
    .toEqual({sync_state:"ready",consecutive_failures:0});
  const log=await env.DB.prepare("SELECT processed_count,failed_count,details_json FROM sync_runs WHERE id=?")
    .bind(result.runId).first<{processed_count:number;failed_count:number;details_json:string}>();
  expect(log).toMatchObject({processed_count:3,failed_count:1});
  expect(JSON.parse(log!.details_json)).toEqual(result.outcomes);
}, 15000);
