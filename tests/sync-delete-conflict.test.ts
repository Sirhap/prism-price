/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {applyD1Migrations,createExecutionContext,env} from "cloudflare:test";
import {beforeAll,it,expect} from "vitest";
import worker from "../src/index";
import {deleteShopById} from "../src/collector/scheduler";
beforeAll(async()=>{await applyD1Migrations(env.DB,env.TEST_MIGRATIONS);});
const header={"content-type":"application/json",authorization:"Bearer test-ingest-secret"};
const shopId="review-delete-race",shopUrl=`https://${shopId}.example/`;
function push(price:number) {
 return worker.fetch(new Request("http://localhost/api/ingest",{method:"POST",headers:header,body:JSON.stringify({shopId,shopUrl,snapshot:{shopName:shopId,canonicalUrl:shopUrl,items:[{itemKey:"k",rawName:"Codex 月卡",price,stockCount:8,itemUrl:shopUrl+"k"}]}})}),env,createExecutionContext());
}
it("differentiates a raced deletion from a missing shop",async()=>{
 expect((await push(30)).status).toBe(200);
 let pause!:(v?:void)=>void,resume!:(v?:void)=>void;
 const arrived=new Promise<void>(r=>{pause=r}),resumed=new Promise<void>(r=>{resume=r});
 const deletion=new WeakSet<D1PreparedStatement>();
 const db=new Proxy(env.DB,{get(t,k){
  if(k==="prepare")return (sql:string)=>{
   const stmt=t.prepare(sql);
   if(!sql.includes("DELETE FROM shops WHERE id = ?"))return stmt;
   return new Proxy(stmt,{get(p,field){
    if(field==="bind")return(...v:unknown[])=>{const bound=p.bind(...v); deletion.add(bound);return bound;};
    const x=Reflect.get(p,field);return typeof x==="function"?x.bind(p):x;
   }});
  };
  if(k==="batch") return async(stmts:D1PreparedStatement[])=>{if(stmts.some(s=>deletion.has(s))){pause();await resumed;}return t.batch(stmts);};
  const v=Reflect.get(t,k);return typeof v==="function"?v.bind(t):v;
 }});
 const removing=deleteShopById(db,shopId);
 await Promise.race([arrived,removing.then(()=>{throw new Error("deletion did not reach its transaction");})]);
 try{expect((await push(41)).status).toBe(200);}finally{resume();}
 await expect(removing).resolves.toEqual({deleted:false,conflict:true});
 expect(await env.DB.prepare("SELECT price FROM offers WHERE id=?").bind(shopId+":k").first("price")).toBe(41);
 await expect(deleteShopById(env.DB,shopId)).resolves.toEqual({deleted:true});
 await expect(deleteShopById(env.DB,shopId)).resolves.toEqual({deleted:false});
},15000);
