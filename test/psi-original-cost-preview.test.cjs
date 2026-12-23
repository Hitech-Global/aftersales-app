'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createOriginalCostRuntime,createOriginalCostPreview,multiplyDecimal,canPreview}=require('../integrations/psi-original-cost-preview');
const {createOrderIdentity}=require('../integrations/psi-order-identity');
const {createPsiCostReader}=require('../integrations/psi-cost-reader');
const refs=[{country_code:'ID',platform_code:'shopee',shop_code:'s',psi_store:'PSI S'},{country_code:'MY',platform_code:'shopee',shop_code:'m',psi_store:'PSI M'},{country_code:'TH',platform_code:'tiktok',shop_code:'t',psi_store:'PSI T'}];
const record={country:'ID',brand:'Netac',record_revision:'r1',items:[{sku_code:'SKU',order_no:'ORD',platform:'shopee',shop_customer:'s',quantity:3,return_warehouse:'Wrong',aftersales_date:'2026-12-23'}]};
const env={PSI_ORIGINAL_COST_ENABLED:'1',PSI_ORDER_DATE_ENABLED:'1',PSI_ORDER_DATE_SHOP_REFERENCES:JSON.stringify(refs),PSI_ORDER_DATE_TOKEN:'date',PSI_ORIGINAL_COST_TOKEN:'wac',PSI_ORDER_DATE_REST_ENDPOINT:'https://date.test/api/integrations/v1',PSI_ORIGINAL_COST_REST_ENDPOINT:'https://cost.test/api/integrations/v1'};
const locations={印度尼西亚:'IDR',马来西亚:'MYR',泰国:'THB'};
const fixture=({date={status:'matched',order_date:'2026-09-01'},costStatus='matched',reason=null,mutate=x=>x}={})=>{
 const calls=[];
 const dateReader={readOrderDate:async args=>{calls.push(['date',args]);return date}};
 const costReader=createPsiCostReader({source:'PSI_REST',callTool:async req=>{
  calls.push(['cost',req]);const a=req.arguments;
  return {structuredContent:{data:mutate({...a,basis:'confirmed_exact_location_effective_period',status:costStatus,reason,cost:costStatus==='matched'?{...a,wac_history_id:'w1',new_avg_cost:'123.2500',local_currency:locations[a.country],confirmed_at:'2026-08-01 12:00:00',effective_start_date:'2026-08-01',effective_end_date:null,effective_end_exclusive:null}:null})}};
 }});
 const preview=createOriginalCostPreview({identity:createOrderIdentity({references:refs}),dateReader,costReader});
 return {calls,dateReader,costReader,preview};
};
test('confirmed warehouse per country and original sales day; original cost is decimal-exact and not net loss',async()=>{
 const f=fixture();
 for(const [country,platform,shop,countryName,warehouse,currency] of [['ID','shopee','s','印度尼西亚','Bekasi Warehouse','IDR'],['MY','shopee','m','马来西亚','至速仓','MYR'],['TH','tiktok','t','泰国','至速仓','THB']]){
  const out=await f.preview({...record,country},{...record.items[0],platform,shop_customer:shop});
  assert.equal(out.status,'matched');assert.equal(out.order_date,'2026-09-01');assert.equal(out.warehouse,warehouse);
  assert.deepEqual(out.cost,{unit_wac:'123.2500',subtotal:'369.7500',currency,wac_history_id:'w1',effective_start_date:'2026-08-01',effective_end_date:null,effective_end_exclusive:null});
  assert.equal(f.calls.at(-1)[1].arguments.country,countryName);assert.equal(f.calls.at(-1)[1].arguments.as_of_date,'2026-09-01');
  assert.ok(!('order_no' in out)&&!('net_loss' in out));
 }
});
test('missing or ambiguous order date, missing identifiers, unsupported countries and invalid quantity never query WAC',async()=>{
 for(const [date,reason] of [[{status:'missing'},'ORDER_DATE_MISSING'],[{status:'ambiguous'},'ORDER_DATE_AMBIGUOUS'],[{status:'unavailable'},'ORDER_DATE_UNAVAILABLE'],[{status:'matched',order_date:'2026-02-30'},'ORDER_DATE_REVIEW']]){
  const f=fixture({date});const out=await f.preview(record,record.items[0]);assert.equal(out.reason,reason);assert.equal(out.cost,null);assert.equal(f.calls.length,1);
 }
 const f=fixture();
 for(const [r,i,reason] of [[{...record,country:'SG'},record.items[0],'COUNTRY_MAPPING_REQUIRED'],[record,{...record.items[0],quantity:0},'QUANTITY_REQUIRED'],[record,{...record.items[0],shop_customer:'other'},'SHOP_MAPPING_REQUIRED'],[record,{...record.items[0],order_no:''},'ORDER_IDENTITY_REQUIRED']]){
  const out=await f.preview(r,i);assert.equal(out.reason,reason);assert.equal(out.cost,null);
 }
 assert.equal(f.calls.length,0);
});
test('WAC missing, conflicting periods, currency mismatch and malformed or cross-location response fail closed',async()=>{
 for(const [opts,expected] of [[{costStatus:'missing',reason:'NO_APPLICABLE_RECORD'},'NO_APPLICABLE_RECORD'],[{costStatus:'review_required',reason:'OVERLAPPING_RECORDS'},'OVERLAPPING_RECORDS'],[{mutate:r=>({...r,cost:{...r.cost,local_currency:'USD'}})},'CURRENCY_REVIEW'],[{mutate:r=>({...r,cost:{...r.cost,warehouse:'wrong'}})},'WAC_UNAVAILABLE'],[{mutate:r=>({...r,cost:{...r.cost,effective_start_date:'2026-10-01'}})},'WAC_UNAVAILABLE']]){
  const f=fixture(opts);const out=await f.preview(record,record.items[0]);assert.equal(out.reason,expected);assert.equal(out.cost,null);assert.equal(out.order_date,'2026-09-01');
 }
});
test('decimal subtotal has no float rounding or overflow and quantity must be positive integer',()=>{
 assert.equal(multiplyDecimal('0.123456789012345678',999999999),'123456788.888888888987654322');
 assert.equal(multiplyDecimal('999999999999999999999999.99',3),'2999999999999999999999999.97');
 assert.equal(multiplyDecimal('0',3),'0');assert.throws(()=>multiplyDecimal('1.1',1.5));assert.throws(()=>multiplyDecimal('1e3',3));
});
function harness({readRecord=async()=>record,config=env,fixtureOpts}={}){
 const f=fixture(fixtureOpts);let handler;
 const runtime=createOriginalCostRuntime({env:config,readRecord,makeDateReader:()=>f.dateReader,makeRestCaller:()=>async()=>{},makeCostReader:()=>f.costReader});
 runtime.mount({post(path,fn){assert.equal(path,'/api/records/:id/original-cost-preview');handler=fn}});
 async function request({role='role_finance',permissions=['record_view','resolution_finance_confirm'],user='finance',body={item_index:0,expected_revision:'r1'}}={}){
  let status=200,result;const headers={};const res={set(k,v){headers[k]=v;return this},status(n){status=n;return this},json(v){result=v;return this}};
  await handler({params:{id:'case1'},currentUserId:user,currentUserRole:role,currentUserPermissions:permissions,body},res);
  return {status,result,headers};
 }
 return {runtime,request,f};
}
test('feature opt-in and isolated credentials; finance capability follows record-view plus finance role',()=>{
 for(const config of [{...env,PSI_ORIGINAL_COST_ENABLED:'0'},{...env,PSI_ORDER_DATE_ENABLED:'0'},{...env,PSI_ORIGINAL_COST_TOKEN:'date'},{...env,PSI_CATALOG_MCP_TOKEN:'wac'},{...env,PSI_ORDER_DATE_SHOP_REFERENCES:'[]'}])assert.equal(harness({config}).runtime.enabled,false);
 assert.equal(canPreview('role_admin',['record_view']),true);assert.equal(canPreview('role_finance',['resolution_finance_confirm']),false);
});
test('legacy TEXT permissions decode exactly, malformed and partial matches fail closed',async()=>{
 const h=harness();
 for(const [role,permissions] of [['role_admin','["record_view"]'],['role_finance','["record_view","resolution_finance_confirm"]']]){
  assert.equal(h.runtime.capability(role,permissions),true);
  const out=await h.request({role,permissions});assert.equal(out.status,200);assert.equal(out.result.data.cost.subtotal,'369.7500');
 }
 for(const permissions of ['record_view','"record_view"','["record_view_extra"]','{"record_view":true}','["record_view",null]','["resolution_finance_confirm"]',null]){
  assert.equal(h.runtime.capability('role_admin',permissions),false);
  assert.equal((await h.request({role:'role_admin',permissions})).status,403);
 }
 assert.equal((await h.request({role:'role_finance',permissions:'["record_view","resolution_finance_confirm_extra"]'})).status,403);
});
test('route rejects unauthorized, forged inputs, stale case and out-of-range item; no remote lookup',async()=>{
 const h=harness();
 for(const [req,status] of [[{user:null},401],[{permissions:['record_view']},403],[{permissions:['resolution_finance_confirm']},403],[{body:{item_index:0,expected_revision:'r1',warehouse:'evil'}},400],[{body:{item_index:0,expected_revision:'old'}},409],[{body:{item_index:10,expected_revision:'r1'}},404]])assert.equal((await h.request(req)).status,status);
 assert.equal(h.f.calls.length,0);
 const ok=await h.request();assert.equal(ok.status,200);assert.equal(ok.result.data.cost.subtotal,'369.7500');assert.equal(ok.headers['Cache-Control'],'private, no-store');
});
test('record revision rechecked after remote lookups; no stale financial value returned',async()=>{
 let count=0;const h=harness({readRecord:async()=>++count===1?record:{...record,record_revision:'r2'}});
 const out=await h.request();assert.equal(out.status,409);assert.ok(!out.result.data);
});
test('real Express HTTP route has authentication and trusted record identity',{skip:!process.env.PSI_REAL_HTTP},async t=>{
 const express=require('express'),{once}=require('node:events');
 const f=fixture(),app=express();app.use(express.json());app.use((req,res,next)=>{if(req.get('x-test-finance')==='yes'){req.currentUserId='fin';req.currentUserRole='role_finance';req.currentUserPermissions=['record_view','resolution_finance_confirm']}next()});
 createOriginalCostRuntime({env,readRecord:async()=>record,makeDateReader:()=>f.dateReader,makeRestCaller:()=>async()=>{},makeCostReader:()=>f.costReader}).mount(app);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/api/records/case1/original-cost-preview',body=JSON.stringify({item_index:0,expected_revision:'r1'});
 const denied=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body});assert.equal(denied.status,401);
 const ok=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-test-finance':'yes'},body});assert.equal(ok.status,200);assert.equal((await ok.json()).data.cost.unit_wac,'123.2500');
});
test('real HTTP date and WAC REST transport uses two distinct tokens, precise date and location',async t=>{
 const http=require('node:http'),{once}=require('node:events');
 const {createPsiOrderDateReader}=require('../integrations/psi-order-date-reader'),{createPsiRestCaller}=require('../integrations/psi-rest-caller');
 const dateToken='psi_v1.date_credential_123.'+'d'.repeat(43),wacToken='psi_v1.wac_credential_1234.'+'w'.repeat(43);
 const requests=[];
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1');let body='';for await(const part of req)body+=part;
   requests.push({path:url.pathname,auth:req.headers.authorization,query:Object.fromEntries(url.searchParams),body:body?JSON.parse(body):null});
   let data;
   if(req.method==='POST'&&url.pathname.endsWith('/sales/order-date')){
    assert.equal(req.headers.authorization,'Bearer '+dateToken);assert.equal(JSON.parse(body).order_no,'ORD');
    data={status:'matched',order_date:'2026-09-01',basis:'original_order_date'};
   }else{
    assert.equal(req.headers.authorization,'Bearer '+wacToken);assert.equal(url.pathname,'/api/integrations/v1/wac/applicable/SKU');
    const args={...Object.fromEntries(url.searchParams),sku_code:'SKU'};
    data={...args,basis:'confirmed_exact_location_effective_period',status:'matched',reason:null,cost:{...args,wac_history_id:'w1',new_avg_cost:'12.34',local_currency:'IDR',confirmed_at:'2026-08-01 12:00:00',effective_start_date:'2026-08-01',effective_end_date:null,effective_end_exclusive:null}};
   }
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data}));
  }catch(_){res.statusCode=500;res.end('{}')}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const endpoint='http://127.0.0.1:'+server.address().port+'/api/integrations/v1';
 const f=createOriginalCostPreview({identity:createOrderIdentity({references:refs}),dateReader:createPsiOrderDateReader({endpoint,token:dateToken,allowLoopback:true}),costReader:createPsiCostReader({source:'PSI_REST',callTool:createPsiRestCaller({endpoint,token:wacToken,allowLoopback:true})})});
 const out=await f(record,record.items[0]);assert.equal(out.status,'matched');assert.equal(out.cost.subtotal,'37.02');
 assert.equal(requests.length,2);assert.equal(requests[0].query.order_no,undefined);assert.equal(requests[1].query.as_of_date,'2026-09-01');assert.equal(requests[1].query.warehouse,'Bekasi Warehouse');assert.equal(requests[1].query.country,'印度尼西亚');assert.equal(requests[1].query.order_no,undefined);
});
