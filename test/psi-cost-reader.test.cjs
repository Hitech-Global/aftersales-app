'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createPsiCostReader}=require('../integrations/psi-cost-reader');
const {createPsiMcpCaller}=require('../integrations/psi-mcp-caller');
const key={sku_code:'RDM724',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi'};
const row={...key,wac_history_id:'w1',new_avg_cost:'123.2500',local_currency:'IDR',confirmed_at:'2026-12-01T00:00:00Z',last_inbound_date:'2026-11-30',effective_end_date:''};
const result=(items)=>({structuredContent:{data:{items,has_more:false,next_offset:null}}});
test('cost evidence preserves exact decimal and source ID, never auto-selects a financial cost',async()=>{
 const reader=createPsiCostReader({callTool:async req=>{
  assert.equal(req.name,'get_confirmed_wac_history');assert.deepEqual(req.arguments,{...key,limit:20,offset:0});return result([row]);
 }});
 const out=await reader.readCandidates(key);
 assert.equal(out.status,'review_required');assert.equal(out.source,'PSI_MCP');
 assert.equal(out.candidates[0].new_avg_cost,'123.2500');assert.equal(out.candidates[0].wac_history_id,'w1');
 assert.equal(out.candidates[0].status,'candidate');assert.ok(Object.isFrozen(out.candidates[0]));
 assert.ok(!('total_cost' in out)&&!('selected_cost' in out));
});
test('missing, incomplete or rejected PSI results do not become a fallback cost',async()=>{
 const read=async v=>createPsiCostReader({callTool:async()=>v}).readCandidates(key);
 assert.equal((await read(result([]))).status,'missing');
 const out=await read(result([{...row,new_avg_cost:null,local_currency:'',confirmed_at:''}]));
 assert.equal(out.candidates[0].status,'incomplete');assert.equal(out.candidates[0].new_avg_cost,null);
 assert.equal((await read(result([{...row,new_avg_cost:'0'}]))).candidates[0].new_avg_cost,'0');
 await assert.rejects(read({isError:true}),{code:'PSI_COST_QUERY_REJECTED'});
 await assert.rejects(read({content:[{type:'text',text:'cost 1'}]}),{code:'PSI_INVALID_RESPONSE'});
 await assert.rejects(createPsiCostReader({callTool:async()=>{throw Error('secret')}}).readCandidates(key),{code:'PSI_UNAVAILABLE',message:'PSI_UNAVAILABLE'});
});
test('rejects cross-location, duplicate or cross-SKU evidence',async()=>{
 for(const rows of [[{...row,warehouse:'Medan'}],[{...row,sku_code:'OTHER'}],[{...row,brand:'Netac'}],[row,row]]){
  const reader=createPsiCostReader({callTool:async()=>result(rows)});
  await assert.rejects(reader.readCandidates(key),{code:'PSI_INVALID_RESPONSE'});
 }
});
test('requires trusted HTTPS configuration except explicit loopback test mode',()=>{
 const token='psi_v1.credential_12345678.'+'a'.repeat(43);
 for(const endpoint of ['http://example.test/mcp','https://user:password@example.test/mcp','https://example.test/mcp?token=x']){
  assert.throws(()=>createPsiMcpCaller({endpoint,token}),/INVALID_CONFIG/);
 }
 assert.throws(()=>createPsiMcpCaller({endpoint:'https://example.test/mcp',token:'x'}),/INVALID_CONFIG/);
});
test('aftersales reader talks to real PSI MCP server in isolated checkout',{skip:!process.env.PSI_TEST_ROOT},async t=>{
 const path=require('node:path'),{once}=require('node:events'),express=require('express');
 const root=process.env.PSI_TEST_ROOT;
 const {createMcpRouter}=require(path.join(root,'integrations/mcp-router'));
 const {createServiceAuthenticator,hashToken}=require(path.join(root,'integrations/service-auth'));
 const {createStockCostService}=require(path.join(root,'integrations/stock-cost-service'));
 const {createApplicableWacService}=require(path.join(root,'integrations/applicable-wac-service'));
 const {createCatalogService}=require(path.join(root,'integrations/catalog-service'));
 const {createSalesService}=require(path.join(root,'integrations/sales-service'));
 const id='credential_12345678',token='psi_v1.'+id+'.'+'a'.repeat(43);
 let record={credential_id:id,client_id:'aftersales',token_hash:hashToken(token),active:true,revoked_at:null,expires_at_ms:Date.now()+60000,scopes:['wac:read'],brands:['Redragon'],locations:[{country:key.country,warehouse:key.warehouse}]};
 const read=async(sql,params)=>sql.includes('FROM wac_history')?[{...row,id:row.wac_history_id,version_no:1}]:[];
 const app=express(),http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>http.close(resolve)));await once(http,'listening');
 const host='127.0.0.1:'+http.address().port;
 app.use('/mcp',createMcpRouter({express,authenticate:createServiceAuthenticator({lookup:async k=>k===id?record:null}),allowedHosts:[host],services:{catalog:createCatalogService({read}),stockCost:createStockCostService({read}),applicableWac:createApplicableWacService({read}),sales:createSalesService({read})}}));
 const reader=createPsiCostReader({callTool:createPsiMcpCaller({endpoint:'http://'+host+'/mcp',token,allowLoopback:true})});
 const out=await reader.readCandidates(key);assert.equal(out.candidates[0].new_avg_cost,'123.2500');
 const dated=await reader.readApplicable({...key,as_of_date:'2026-12-10'});assert.equal(dated.status,'matched');assert.equal(dated.cost.wac_history_id,'w1');assert.equal(dated.cost.new_avg_cost,'123.2500');
 const missing=await reader.readApplicable({...key,as_of_date:'2026-11-01'});assert.equal(missing.status,'missing');assert.equal(missing.cost,null);
 await assert.rejects(reader.readApplicable({...key,warehouse:'Medan',as_of_date:'2026-12-10'}),{code:'PSI_COST_QUERY_REJECTED'});
 await assert.rejects(reader.readCandidates({...key,warehouse:'Medan'}),{code:'PSI_COST_QUERY_REJECTED'});
 record={...record,active:false,revoked_at:Date.now()};
 await assert.rejects(reader.readCandidates(key),{code:'PSI_UNAVAILABLE'});
});

const datedKey={...key,as_of_date:'2026-12-10'};
const matched={...datedKey,basis:'confirmed_exact_location_effective_period',status:'matched',reason:null,cost:{...row,effective_start_date:'2026-12-01',effective_end_date:'2026-12-10',effective_end_exclusive:null}};
const datedResult=data=>({structuredContent:{data}});
test('dated WAC reader preserves source and exact decimal and verifies period and request identity',async()=>{
 const reader=createPsiCostReader({callTool:async req=>{assert.deepEqual(req,{name:'get_applicable_wac',arguments:datedKey});return datedResult(matched)}});
 const r=await reader.readApplicable(datedKey);assert.equal(r.status,'matched');assert.equal(r.cost.new_avg_cost,'123.2500');assert.equal(r.cost.wac_history_id,'w1');assert.ok(Object.isFrozen(r.cost));assert.ok(!('total_loss' in r));
 for(const changed of [{...matched,as_of_date:'2026-12-11'},{...matched,cost:{...matched.cost,warehouse:'Medan'}},{...matched,cost:{...matched.cost,effective_end_date:'2026-12-09'}},{...matched,cost:{...matched.cost,effective_start_date:'2026-12-11'}},{...matched,cost:{...matched.cost,local_currency:''}},{...matched,cost:{...matched.cost,new_avg_cost:0}},{...matched,cost:{...matched.cost,effective_end_date:null,effective_end_exclusive:'2026-12-10'}}]){
  await assert.rejects(createPsiCostReader({callTool:async()=>datedResult(changed)}).readApplicable(datedKey),{code:'PSI_INVALID_RESPONSE'});
 }
 await assert.rejects(reader.readApplicable({...datedKey,as_of_date:'2026-02-30'}),{code:'PSI_INVALID_INPUT'});
});
test('dated WAC missing and review states never become zero or a guessed fallback',async()=>{
 for(const [status,reason] of [['missing','NO_APPLICABLE_RECORD'],['review_required','OVERLAPPING_RECORDS'],['review_required','INCOMPLETE_COST']]){
  const r=await createPsiCostReader({callTool:async()=>datedResult({...matched,status,reason,cost:null})}).readApplicable(datedKey);assert.equal(r.status,status);assert.equal(r.cost,null);
 }
 await assert.rejects(createPsiCostReader({callTool:async()=>datedResult({...matched,status:'missing',reason:'NO_APPLICABLE_RECORD'})}).readApplicable(datedKey),{code:'PSI_INVALID_RESPONSE'});
 await assert.rejects(createPsiCostReader({callTool:async()=>{throw Error('internal secret')}}).readApplicable(datedKey),{code:'PSI_UNAVAILABLE',message:'PSI_UNAVAILABLE'});
});
