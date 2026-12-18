'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {once}=require('node:events'),{randomBytes,createHash}=require('node:crypto'),path=require('node:path');
const {createPsiRestCaller}=require('../integrations/psi-rest-caller');
const {createPsiCatalogRuntime}=require('../integrations/psi-catalog-runtime');
const {createPsiCostReader}=require('../integrations/psi-cost-reader');
test('real REST HTTP transport across PSI and aftersales with isolated fixture data',{skip:!process.env.PSI_TEST_ROOT},async t=>{
 const {createWarmRestRuntime}=require(path.join(process.env.PSI_TEST_ROOT,'integrations/warm-rest-runtime'));
 const id=randomBytes(18).toString('base64url'),token='psi_v1.'+id+'.'+randomBytes(32).toString('base64url');
 const key={sku_code:'RDM724B',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi'};
 let active=1,category='Gaming Mouse',amount='123.2500',authReads=0;
 const psi=express(),server=psi.listen(0,'127.0.0.1');await once(server,'listening');
 const host='127.0.0.1:'+server.address().port;
 const runtime=createWarmRestRuntime({express,env:{PSI_WARM_REST_ENABLED:'1',PSI_WARM_REST_HOST:host},verify:async()=>{},makePool:()=>({close:async()=>{},read:async(sql,p)=>{
  if(sql.includes('FROM integration_credentials')){authReads++;return p[0]===id?[{credential_id:id,client_id:'fixture',token_hash:createHash('sha256').update(token).digest('hex'),scopes_json:'["sku:read","wac:read","sales:read"]',brands_json:'["redragon"]',locations_json:'[{"country":"Indonesia","warehouse":"Bekasi"}]',countries_json:'["Indonesia"]',expires_at_ms:Date.now()+60000,revoked_at_ms:active?null:1,active}]:[]}
  if(sql.includes('FROM wac_history')){assert.deepEqual(p,[key.sku_code,key.country,key.warehouse,'redragon']);return [{...key,id:'wac-fixture',new_avg_cost:amount,local_currency:'IDR',confirmed_at:'2026-12-01T00:00:00Z',version_no:1,effective_end_date:''}]}
  if(sql.includes('FROM sales_records')){assert.equal(p[0],key.sku_code);assert.equal(p[1],key.country);return [{total_qty:'12',online_qty:'10',offline_qty:'2'}]}
  if(sql.includes('FROM skus'))return [{id:'fixture-product',...key,category,product_name:'Fixture'}];
  throw Error('unexpected query');
 }})});
 runtime.mount(psi);t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await runtime.close()});
 const endpoint='http://'+host+'/api/integrations/v1';
 const caller=createPsiRestCaller({endpoint,token,allowLoopback:true});
 const rma=express();rma.use((req,_res,next)=>{req.currentUserId='test-staff';req.currentUserPermissions=['product_view'];next()});
 createPsiCatalogRuntime({express,env:{PSI_CATALOG_ENABLED:'1',PSI_CATALOG_TRANSPORT:'rest',PSI_CATALOG_REST_ENDPOINT:endpoint,PSI_CATALOG_MCP_TOKEN:token},makeCaller:opts=>createPsiRestCaller({...opts,allowLoopback:true})}).mount(rma);
 const rmaHttp=rma.listen(0,'127.0.0.1');await once(rmaHttp,'listening');t.after(async()=>{rmaHttp.closeAllConnections();await new Promise(r=>rmaHttp.close(r))});
 const url='http://127.0.0.1:'+rmaHttp.address().port+'/api/integrations/psi/catalog/'+key.sku_code+'?brand=Redragon';
 let response=await fetch(url);assert.equal(response.status,200);assert.deepEqual((await response.json()).data,{sku_code:key.sku_code,brand:'Redragon',category,source:'PSI_REST',status:'matched'});
 category='Updated';response=await fetch(url);assert.equal((await response.json()).data.category,'Updated');
 const reader=createPsiCostReader({callTool:caller});
 const dated={...key,as_of_date:'2026-12-10'};
 const cost=await reader.readApplicable(dated);assert.equal(cost.cost.new_avg_cost,'123.2500');assert.equal(cost.cost.wac_history_id,'wac-fixture');
 amount='124.5000';assert.equal((await reader.readApplicable(dated)).cost.new_avg_cost,amount);
 assert.equal((await reader.readApplicable({...dated,as_of_date:'2026-11-01'})).cost,null);
 await assert.rejects(reader.readApplicable({...dated,warehouse:'Other'}),{code:'PSI_UNAVAILABLE'});
 const sales=(await caller({name:'get_sales_summary',arguments:{sku_code:key.sku_code,brand:key.brand,country:key.country,start:'2026-12-01',end:'2026-12-10'}})).structuredContent.data;
 assert.equal(sales.total_qty,12);assert.equal(sales.online_qty,10);assert.equal(sales.offline_qty,2);
 active=0;assert.equal((await fetch(url)).status,503);await assert.rejects(reader.readApplicable(dated),{code:'PSI_UNAVAILABLE'});assert.ok(authReads>=9);
});
