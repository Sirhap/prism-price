/**
 * Responsive admin regression using only local simulated data and auth.
 * Requires Playwright and Edge: node scripts/check-admin-mobile.cjs
 * Set ADMIN_MOBILE_SCREENSHOTS to a destination to capture sample screens.
 * Browser requests outside the fixture origin are blocked.
 */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const origin='http://127.0.0.1:48276',root=path.resolve(__dirname,'../public'), timestamp='2026-12-15T05:12:00.000Z';
const panels=['overview','visits','catalog','sync','ranking','sponsors','settings','security'];
const mime={'.html':'text/html;charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
const example='https://example.invalid/';
const fixtureShop={id:'shop-qa-'+('abcdef'.repeat(12)),shopName:'棱镜超长测试店铺示例 '+('ExtendedName'.repeat(5)),shopUrl:example,systemType:'ldxp',syncState:'error',productCount:1234,salesCount:13242,favoriteCount:999,rank:8,manualRank:6,lastSyncedAt:timestamp,createdAt:timestamp,consecutiveFailures:3,staleDays:2,lastError:'TIMEOUT / '+('detail'.repeat(45)),integrationCode:'QA-'+('ZX17'.repeat(22)),offerStats:{minPrice:25.99,maxPrice:1299.99,avgPrice:138.35,offerCount:27,brandCount:5}};
const day='2026-12-15';
const visitor={visitedAt:timestamp,ip:'2001:db8:abcd:5678:0123:9876:1234:45fa',location:'日本 · 东京都',device:'iPhone',os:'iOS',browser:'Safari'};
const stats={today:day,days:[{day,pageViews:173,uniqueVisitors:41}],todayViews:173,todayVisitors:41,sampleTotal:2,uniqueIpCount:1,insightRange:{from:'2026-11-15',to:day},recentLogs:[visitor],geoBreakdown:[{label:'JP · Tokyo',count:1}],browserBreakdown:[{label:'Safari',count:1,uniqueVisitors:1}],crawlerAccess:{available:true,blocklist:[],logs:[{...visitor,method:'GET',path:'/catalog/brands/'+('extended-navigation'.repeat(11)),userAgent:'QA '+('CrawlerX'.repeat(36)),action:'allowed',reason:'mock fixture'}]}};
const sponsor={id:'qa-sponsor',codeHint:'QA123',status:'pending',placement:'carousel',title:'用于版面回归的长赞助标题 '+('S'.repeat(80)),linkUrl:example+('longpath'.repeat(40)),createdAt:timestamp,redeemedAt:timestamp,hasImage:false,duration:7,unit:'days',impressions:1234,clicks:5};
const catalog={totalShops:9,catalog:{groupCount:456,offerCount:3245,minPrice:23.25,avgMinPrice:200.35,brands:[{brand:'ChatGPT',offerCount:23,groupCount:5,minPrice:45}]},systems:[{systemType:'ldxp',label:'联动小铺',shopCount:4,productCount:54}]};
const aiMessage=['### 参考报价','','1. **选套餐**','   - `Plus`月卡','2. 确认库存','','|'+Array.from({length:24},(_,i)=>' 报价条目 '+i+' ').join('|')+'|','|'+Array(24).fill(' --- ').join('|')+'|','|'+Array(24).fill(' 店铺样例 ').join('|')+'|'].join('\n');
async function fixture(browser,width,height=780,auth=true) {
 const page=await browser.newPage({viewport:{width,height},isMobile:width<=1024,hasTouch:width<=1024,reducedMotion:'reduce',locale:'zh-CN',serviceWorkers:'block'});
 const requests=[],errors=[];
 page.setDefaultTimeout(3200);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>d.accept());
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();
   const p=u.pathname;
   if(p.startsWith('/api/')){
     const method=r.request().method(), body=method==='POST'?r.request().postData():null;
     requests.push({p,method,body,q:Object.fromEntries(u.searchParams)});
     if(p==='/api/control/ai'){
       const packets=[['phase',{phase:'model'}],['delta',{text:'### 参考'}],['delta',{text:'报价'}],['done',{message:aiMessage,sources:[{title:'站内说明',url:'/guide/'}],items:[{name:'棱镜示例报价',minPrice:28.5,shopName:'样例店',shopCount:2}]}]];
       return r.fulfill({contentType:'text/event-stream; charset=utf-8',body:packets.map(([kind,obj])=>'event: '+kind+'\ndata: '+JSON.stringify(obj)+'\n\n').join('')});
     }
     let json={ok:true};
     if(p==='/api/control/session'&&!auth)return r.fulfill({status:401,json:{error:'未登录'}});
     if(p==='/api/control/login')auth=true;
     if(p==='/api/control/logout')auth=false;
     if(p==='/api/control/overview')json={visits:stats,shops:{total:9},catalog:catalog.catalog};
     if(p==='/api/control/visits')json=stats;
     if(p==='/api/control/catalog')json=catalog;
     if(p==='/api/control/sync-runs')json={recentSyncs:[{createdAt:timestamp,triggerSource:'cron',processedCount:24,updatedCount:20,failedCount:1,skippedUnchanged:3,estimatedD1Writes:96}]};
     if(p==='/api/control/sync-shops')json={shops:[]};
     if(p==='/api/control/rank-shops')json={shops:[fixtureShop],total:3,page:+u.searchParams.get('page'),totalPages:3};
     if(p==='/api/control/settings')json={favoritesEnabled:true,manualRankEnabled:true,submissionsEnabled:false,openStoreUrl:example,openStoreUrls:{},aiApiBase:example,aiModel:'fixture-model',aiApiKeyConfigured:false,aiReady:false};
     if(p==='/api/control/sponsors')json={enabled:true,autoApproveEnabled:false,stats:{impressions:12900,clicks:503,ads:4},codes:[sponsor],placements:[{placement:'carousel',capacity:3,occupied:1}],page:+(u.searchParams.get('page')||1),hasMore:true};
     return r.fulfill({json});
   }
   const fp=path.join(root,p.endsWith('/')?p+'index.html':p);
   if(!fp.startsWith(root+path.sep)||!fs.statSync(fp,{throwIfNoEntry:false})?.isFile())return r.fulfill({status:404});
   return r.fulfill({path:fp,contentType:mime[path.extname(fp)]});
 });
 await page.goto(origin+'/admin/');
 await page.locator(auth?'#dashboard':'#loginPanel').waitFor();
 return {page,requests,errors};
}
const aiToggle=width=>width<=860?'#mobileAdminAiToggle':'#adminAiToggle';
const navSelector=id=>'.admin-sidebar [data-panel="'+id+'"],#panelTabs [data-panel="'+id+'"]';
const groups={catalog:'visits',sync:'ranking',security:'settings'};
async function jump(p,id){
 if(groups[id]) await p.locator('.admin-sidebar [data-panel="'+groups[id]+'"]').click();
 await p.locator(navSelector(id)).first().click();
 await p.locator('#panel-'+id).waitFor();
}
async function dimensions(p,id){
 return p.evaluate(id=>{
 const max=document.documentElement.clientWidth, panel=document.querySelector('#panel-'+id);
 const container='a,button,input,select,label,.admin-card,.card-head,.settings-layout-grid,.shop-detail-item,.rank-row,.sponsor-record-row';
 const outside=[...document.querySelectorAll('.admin-sidebar '+container.split(',').slice(0,2).join(', .admin-sidebar ')+', #panel-'+id+' '+container.split(',').join(', #panel-'+id+' '))]
 .filter(e=>e.getClientRects().length&&!e.closest('table,.admin-sidebar nav,.sr-only')&&e.getBoundingClientRect().right>max+1)
 .map(e=>[e.id||e.classList[0]||e.tagName,Math.round(e.getBoundingClientRect().right)]).slice(0,10);
 const inner=[...panel.querySelectorAll('div,section,article,form,label,nav')].filter(e=>e.getClientRects().length&&!e.classList.contains('sr-only')&&e.scrollWidth>e.clientWidth+2&&!e.closest('table')).map(e=>[e.id||e.classList[0]||e.tagName,e.clientWidth,e.scrollWidth,getComputedStyle(e).overflowX,e.tabIndex]).slice(0,12);
 return {max,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,section:panel.scrollWidth,outside,inner};
 },id);
}
async function launch(){return chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'});}
const tags=[
 [320,740],[375,812],[430,932],[768,1024],[1440,920]
];
const withFixture=async(browser,w,h,auth,fn)=>{
 const f=await fixture(browser,w,h,auth);
 try{await fn(f.page,f);}finally{await f.page.close();}
};
const shown=async(p,s)=>p.locator(s).first().waitFor({state:'visible'});
const settingsInput=(p,n)=>p.locator('#settingsForm [name="'+n+'"]');
const doClick=async (p,selector)=>await p.locator(selector).first().click();
const req=async(p,url,action)=>{
 const [request]=await Promise.all([
  p.waitForRequest(r=>new URL(r.url()).pathname===url),
  action(),
 ]);
 return request;
};
const noBodyOverflow=async(p,id)=>{
 const d=await dimensions(p,id);
 assert(d.body<=d.max+1&&d.outside.length===0,id+' '+JSON.stringify(d));
};
const navFill=async(p,wide=false)=>{
 const rect=await p.locator('.admin-sidebar').boundingBox();
 assert(wide?rect.width<=250:rect.width>=319,'wrong nav placement '+JSON.stringify(rect));
 const clipped=await p.locator('.admin-sidebar nav [data-panel]').evaluateAll(els=>els.filter(e=>e.getBoundingClientRect().right>innerWidth+1||e.getBoundingClientRect().left<0).length);
 assert.equal(clipped,0);
 const nav=await p.locator('.admin-sidebar nav').evaluate(n=>({
   fixed:getComputedStyle(n).position==='fixed',bottom:n.getBoundingClientRect().bottom,viewport:innerHeight,
   count:n.querySelectorAll('[data-group]').length,
 }));
 assert.equal(nav.count,5);
 assert.equal(nav.fixed,!wide);
 if(!wide) assert(Math.abs(nav.bottom-nav.viewport)<2,'Bottom navigation must align with the viewport edge');
 const order=await p.locator('#panel-overview .metric-grid .metric strong').evaluateAll(items=>items.map(n=>n.id));
 assert.equal(order[0],wide?'metricVisits':'metricSyncHealth');
 if(!wide)assert.equal(order[1],'metricShops');
};
const PANEL_PROBE={
 overview:'#metricVisits',visits:'#visitRecentLogs table',catalog:'#brandBreakdown .breakdown-row',
 sync:'#recentSyncRuns .sync-run-item',ranking:'.rank-row',sponsors:'.sponsor-record-row',
 settings:'#settingsForm',security:'#passwordForm',
};
(async()=>{
 const browser=await launch();let ok=0,fail=0;
 async function run(n,fn){try{await fn();ok++;console.log('PASS',n);}catch(e){fail++;console.log('FAIL',n,e.message.split('\n').slice(0,3).join('\n'));}}
 for(const [w,h] of tags){
  await withFixture(browser,w,h,true,async(p,f)=>{
   await run(w+' group navigation layout and touch target',async()=>{
    await navFill(p,w>=1200);
    if(w<=768) assert((await p.locator('.admin-nav-item').first().boundingBox()).height>=44);
   });
   for(const id of panels) await run(w+' '+id+' populated panel geometry',async()=>{
    await jump(p,id);await shown(p,PANEL_PROBE[id]);
    assert.equal(new URL(p.url()).hash,'#'+id);
    assert.equal(await p.locator('.admin-sidebar nav [aria-current="page"]').count(),1);
    if(id==='visits'){
     await p.locator('#visitRange').selectOption('custom');
     await shown(p,'#visitCustomRange');
     for(const x of ['#visitRecentLogs','#crawlerAccessLogs']){
      const val=await p.locator(x).evaluate(e=>({sw:e.scrollWidth,cw:e.clientWidth,tab:e.tabIndex,label:e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')}));
      if(w<=768){assert(val.sw>=val.cw&&val.tab>=0&&val.label);}
     }
    }
    if(id==='ranking'){
     await shown(p,'.shop-manage-actions a');
     await doClick(p,'.shop-edit-trigger');
     await shown(p,'.shop-editor-form');
    }
    await noBodyOverflow(p,id);
   });
   await run(w+' no uncaught browser JS errors',async()=>assert.deepEqual(f.errors,[]));
  });
 }
 for(const w of [860,861,912,960,1024,1120,1280]) await withFixture(browser,w,840,true,async(p)=>{
  await run(w+' breakpoint: long shop name and integration code keep actions in the viewport',async()=>{
   await jump(p,'ranking');await shown(p,'.shop-manage-actions a');
   await doClick(p,'.shop-edit-trigger');
   await shown(p,'.shop-editor-form');
   await noBodyOverflow(p,'ranking');
  });
 });
 for(const [w,h] of [[320,740],[768,650],[1440,920]]){
  await withFixture(browser,w,h,false,async(p)=>{
   await run(w+' login, validation, auth-only chrome and logout',async()=>{
     const l=p.locator('#loginForm input[name=password]');
     assert((await l.boundingBox()).width<=w);
     if(w<=768) assert(parseFloat(await l.evaluate(e=>getComputedStyle(e).fontSize))>=16);
     await l.fill('fixture-test-only-admin-password');
     await req(p,'/api/control/login',()=>doClick(p,'#loginForm button[type=submit]'));
     await shown(p,'#dashboard');await shown(p,aiToggle(w));
     if(w<=860){
       await doClick(p,'#adminMobileAccount summary');
       const publicLink=p.locator('#adminMobileAccount a');
       await publicLink.waitFor();
       assert.equal(await publicLink.getAttribute('href'),'/');
     }
     await req(p,'/api/control/logout',()=>doClick(p,w<=860?'#adminMobileLogout':'#logout'));await shown(p,'#loginPanel');
     if(w<=860) assert.equal(await p.locator(aiToggle(w)).isVisible(),false);
   });
  });
 }
 await withFixture(browser,320,740,true,async(p,f)=>{
  await run('320 custom date filters and crawler table action',async()=>{
   await jump(p,'visits');await shown(p,'#crawlerAccessLogs table');
   await p.locator('#visitRange').selectOption('custom');
   await p.locator('#visitCustomRange [name=from]').fill('2026-12-10');
   await p.locator('#visitCustomRange [name=to]').fill('2026-12-14');
   const v=await req(p,'/api/control/visits',()=>doClick(p,'#visitRangeForm button[type=submit]'));
   assert.equal(new URL(v.url()).searchParams.get('from'),'2026-12-10');
   const action=p.locator('#crawlerAccessLogs button').first(); await action.scrollIntoViewIfNeeded();
   const r=await req(p,'/api/control/crawler-block',()=>action.click());
   assert.equal(r.postDataJSON().blocked,true); await noBodyOverflow(p,'visits');
  });
  await run('320 shop search, reset, tap source, save and cancel editor',async()=>{
   await jump(p,'ranking');await shown(p,'.shop-edit-trigger');
   await p.locator('#searchInput').fill('测试');
   const search=await req(p,'/api/control/rank-shops',()=>doClick(p,'#searchForm button[type=submit]'));
   assert.equal(new URL(search.url()).searchParams.get('q'),'测试');
   await doClick(p,'.rank-filter-trigger');
   await shown(p,'#rankFilterPanel');
   const reset=await req(p,'/api/control/rank-shops',()=>doClick(p,'#rankResetFilters'));
   await doClick(p,'.rank-filter-trigger');
   assert.equal(new URL(reset.url()).searchParams.get('q'),'');
   await shown(p,'.shop-manage-actions a');assert.equal(await p.locator('.shop-manage-actions a').first().getAttribute('href'),example);
   await doClick(p,'.shop-edit-trigger');
   await p.locator('.shop-editor-form input[type=text]').fill('new-code');
   const save=await req(p,'/api/control/shop-details',()=>doClick(p,'.shop-editor-form button[type=submit]'));
   assert.equal(save.postDataJSON().integrationCode,'new-code');await shown(p,'#notice');
   await doClick(p,'.shop-edit-trigger');
   await p.locator('.shop-editor-form').getByRole('button',{name:'取消'}).first().click();
   assert.equal(await p.locator('.shop-editor').first().isVisible(),false);
  });
  await run('320 tap sponsor details, edit dialog, cancel without spilling',async()=>{
   await jump(p,'sponsors');await shown(p,'.sponsor-record-row');
   await p.getByRole('button',{name:'查看详情'}).first().click();await shown(p,'#sponsorRecordDialog[open]');
   await doClick(p,'#sponsorRecordEdit');const edit=p.locator('#sponsorEditForm [name=title]');await edit.fill('赞助预览');
   assert(await edit.isVisible());
   const data=await p.locator('#sponsorRecordDialog').evaluate(e=>[e.scrollWidth,e.clientWidth,e.getBoundingClientRect().bottom,innerHeight]);
   assert(data[0]<=data[1]+1&&data[2]<=data[3]+1,JSON.stringify(data));
   await doClick(p,'#sponsorEditForm [data-sponsor-close]');
   assert.equal(await p.locator('#sponsorRecordDialog[open]').count(),0);
  });
  await run('320 settings save and security secret then password',async()=>{
   await jump(p,'settings');const open=settingsInput(p,'openStoreUrl');
   await open.fill(example+'new');
   const save=await req(p,'/api/control/settings',()=>doClick(p,'#settingsForm button[type=submit]'));assert.equal(save.postDataJSON().openStoreUrl,example+'new');
   await jump(p,'security');
   await p.locator('#secretForm input[name=secret]').fill('fixture-secret-not-a-real-token-27');
   const secret=await req(p,'/api/control/ingest-secret',()=>doClick(p,'#secretForm button[type=submit]'));assert(secret.postDataJSON().secret.startsWith('fixture'));
   await p.locator('#passwordForm input[name=oldPassword]').fill('fake-previous-qa');
   await p.locator('#passwordForm input[name=newPassword]').fill('fake-new-for-qa');
   await req(p,'/api/control/password',()=>doClick(p,'#passwordForm button[type=submit]'));
   await shown(p,'#loginPanel');
  });
 });
 for(const [w,h] of [[320,740],[740,365],[1024,768],[1440,920]]) await withFixture(browser,w,h,true,async (p)=>{
   await run(w+'×'+h+' AI SSE/Markdown wide table and composer/reset',async()=>{
   await doClick(p,aiToggle(w));
   const input=p.locator('#adminAiInput');await input.fill('**用户文本不解析**');
   const send=p.locator('#adminAiForm button[type=submit]');await send.click();
   await shown(p,'#adminAiMessages .ai-markdown-table table');
   assert.match(await p.locator('#adminAiMessages .admin-ai-user').textContent(),/\*\*用户文本不解析\*\*/);
   await shown(p,'#adminAiMessages .admin-ai-item');
   assert.equal(await p.getByRole('link',{name:'站内说明'}).count(),1);
   const layout=await p.locator('#adminAiPanel').evaluate(e=>{
    const b=e.getBoundingClientRect(),input=document.querySelector('#adminAiInput').getBoundingClientRect();
    const table=document.querySelector('#adminAiMessages .ai-markdown-table');
    return {inView:b.x>=0&&b.right<=innerWidth+1&&b.y>=0&&input.bottom<=innerHeight+1,
            onlyTable:table.scrollWidth>table.clientWidth&&e.scrollWidth<=e.clientWidth+1};
   });
   assert.deepEqual(layout,{inView:true,onlyTable:true});
   await doClick(p,'#adminAiNewChat');assert.equal(await p.locator('#adminAiMessages .admin-ai-bubble').count(),0);
   await p.keyboard.press('Escape');assert.equal(await p.locator('#adminAiPanel').isVisible(),false);
   assert(await p.locator(aiToggle(w)).evaluate(e=>e===document.activeElement));
   });
 });
 await withFixture(browser,390,844,true,async (p)=>{
  await run('rotation, background focus isolation and keyboard-height composer',async()=>{
   const photoDir=process.env.ADMIN_MOBILE_SCREENSHOTS;
   if(photoDir){
    fs.mkdirSync(photoDir,{recursive:true});
    await shown(p,'#syncBreakdown .breakdown-row');
    await p.screenshot({path:path.join(photoDir,'PRISM-admin-mobile-overview.png')});
   }
   await jump(p,'ranking');await shown(p,'.rank-row');
   if(photoDir) await p.screenshot({path:path.join(photoDir,'PRISM-admin-mobile-shops.png')});
   await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
   await jump(p,'settings');
   assert(await p.evaluate(()=>scrollY<3));
   await doClick(p,aiToggle(390));
   assert.equal(await p.locator('#adminAiPanel').getAttribute('aria-modal'),'true');
   assert(await p.locator('#dashboard').evaluate(n=>n.inert));
   await p.setViewportSize({width:844,height:390});
   await p.locator('#adminAiInput').focus();
   await p.evaluate(()=>{
    // Exercise the keyboard-resized visual viewport without an OS keyboard.
    Object.defineProperty(window,'visualViewport',{configurable:true,value:{width:844,height:184,offsetLeft:0,offsetTop:12}});
    dispatchEvent(new Event('resize'));
   });
   await p.waitForFunction(()=>parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--admin-vv-height'))===184);
   const inputBox=await p.locator('#adminAiInput').boundingBox();
   assert(inputBox.y+inputBox.height<=196.5);
   await p.keyboard.press('Escape');
   assert.equal(await p.locator('#dashboard').evaluate(n=>n.inert),false);
   assert(await p.locator(aiToggle(844)).evaluate(n=>n===document.activeElement));
  });
 });
 await browser.close();console.log('FINAL',ok,'passed',fail,'failed');process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(1)});
