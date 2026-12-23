'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {calculateRate,createRuntime}=require('../integrations/psi-aftersales-rate');
const filter={start:'2026-11-15',end:'2026-12-22',country:'ID',brand:'redragon'};
const salesRow={country:'印度尼西亚',brand:'redragon',month:'2026-12',sku_code:'A',platform:'shopee',qty:100,first_date:'2026-12-01',last_date:'2026-12-20'};
const sale=(rows)=>({basis:'valid_order_quantity_order_date',start:filter.start,end:filter.end,brands:['redragon'],countries:['印度尼西亚'],rows});
const row={country:'ID',brand:'Redragon',status:'审批通过',date:'2026-12-10',sku_code:'A',quantity:'2',platform:'shopee'};
const products=[{sku_code:'A',brand:'Redragon'},{sku_code:'B',brand:'Redragon'},{sku_code:'C',brand:'Redragon'}];
const result=(rows,returns,platform)=>calculateRate({filter:{...filter,...(platform?{platform}:{})},sales:sale(rows),returns,products});
test('count PCS not cases; zero-return sales included; drafts rejected and out-of-window excluded',()=>{
 const d=result([salesRow,{...salesRow,sku_code:'B',qty:100}],[row,{...row,status:'待一级审批',quantity:1},{...row,status:'已完成',quantity:1},{...row,status:'draft'},{...row,status:'审批拒绝'},{...row,date:'2026-12-23'}]);
 assert.deepEqual(d.summary,{sales:200,returns:4,rate:2});
 assert.deepEqual(d.groups.sku.map(x=>[x.label,x.sales,x.returns,x.rate]),[['A',100,4,4],['B',100,0,0]]);
 assert.equal(d.groups.month[0].rate,null);
});
test('missing denominator never zero; pending included; unknown platform withholds specific ratios',()=>{
 let d=result([salesRow,{...salesRow,sku_code:'B',platform:'unknown',qty:10}],[row,{...row,sku_code:'C',quantity:3}]);assert.equal(d.groups.sku.find(x=>x.label==='C').rate,null);assert.equal(d.diagnostics.unknownSalesPlatform,10);assert.equal(d.groups.platform.find(x=>x.key==='shopee').rate,null);
 d=result([salesRow,{...salesRow,platform:'unknown',qty:10}],[row],'shopee');assert.equal(d.summary.sales,100);assert.equal(d.summary.rate,null);
});
test('legacy empty brand resolves from master; wrong brand, invalid quantity, unknown SKU are not silently counted',()=>{
 const d=result([salesRow],[{...row,brand:''},{...row,brand:'Netac'},{...row,sku_code:'NO'},{...row,quantity:0}]);assert.equal(d.summary.returns,4);assert.equal(d.diagnostics.unmappedReturns,2);assert.equal(d.diagnostics.unattributedReturns,2);assert.equal(d.diagnostics.invalidReturns,1);
});
test('reject malformed, incomplete grant response and duplicate sales rows',()=>{
 for(const s of [{...sale([salesRow]),brands:['netac']},sale([salesRow,salesRow]),sale([{...salesRow,qty:-1}])])assert.throws(()=>calculateRate({filter,sales:s,returns:[],products}));
});
test('authorization and source isolation; actual API response is aggregate only',async()=>{
 const token='psi_v1.rate_credential_1234.'+'a'.repeat(43);
 const env={PSI_RATE_ENABLED:'1',PSI_RATE_REST_ENDPOINT:'https://psi.test/api/integrations/v1',PSI_RATE_TOKEN:token};
 let handler,calls=0;const deps={readReturns:async()=>[row],readProducts:async()=>products,fetchImpl:async(url,opts)=>{calls++;assert.equal(url.pathname,'/api/integrations/v1/sales/rate-quantities');assert.equal(url.searchParams.get('country'),'印度尼西亚');assert.equal(opts.headers.Authorization,'Bearer '+token);return {ok:true,json:async()=>({data:sale([salesRow])})}}};
 assert.equal(createRuntime({...deps,env:{...env,PSI_ORDER_DATE_TOKEN:token}}).enabled,false);
 const rt=createRuntime({env,...deps});assert.equal(rt.enabled,true);rt.mount({get(path,fn){assert.equal(path,'/api/overview/aftersales-rate');handler=fn}});
 async function run(user,permissions,query=filter){let code=200,body;const res={set(){},status(v){code=v;return this},json(v){body=v;return this}};await handler({currentUserId:user,currentUserPermissions:permissions,query},res);return {code,body}}
 assert.equal((await run(null,['record_view'])).code,401);assert.equal((await run('u','["record_view_extra"]')).code,403);assert.equal((await run('u','["record_view"]',{...filter,start:'2020-01-01'})).code,400);assert.equal(calls,0);
 const out=await run('u','["record_view"]');assert.equal(out.code,200);assert.equal(out.body.summary.rate,2);assert.equal(calls,1);
});
