'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPsiCaseContext}=require('../integrations/psi-case-context');
const locations=[
 {country_code:'ID',country:'印度尼西亚',warehouse:'Bekasi Warehouse'},
 {country_code:'ID',country:'印度尼西亚',warehouse:'Consignment Warehouse'},
 {country_code:'MY',country:'马来西亚',warehouse:'至速仓'},
 {country_code:'TH',country:'泰国',warehouse:'至速仓'}
];
const input={sku_code:'RDM724B',brand:'Redragon',country_code:'MY',source_warehouse:'至速仓',as_of_date:'2026-12-17'};
function setup(){
 const requests=[];
 const context=createPsiCaseContext({locations,reader:{readApplicable:async x=>{requests.push(x);return {status:'matched',cost:{new_avg_cost:'1.00'}}}},callTool:async q=>{requests.push(q);return {structuredContent:{data:{id:'master1',sku_code:q.arguments.sku_code,brand:q.arguments.brand,category:'Gaming Mouse',product_name:'M724 Black'}}}}});
 return {context,requests};
}
test('country/warehouse pairs are distinct even with the same warehouse label',async()=>{
 const {context,requests}=setup();await context.readCaseCost(input);await context.readCaseCost({...input,country_code:'TH'});
 assert.equal(requests[0].country,'马来西亚');assert.equal(requests[1].country,'泰国');assert.equal(requests[0].warehouse,requests[1].warehouse);
});
test('missing original cost warehouse/date never trigger a lookup, including single-location countries',async()=>{
 const {context,requests}=setup();
 for(const [change,reason] of [[{source_warehouse:undefined,return_warehouse:'至速仓'},'SOURCE_WAREHOUSE_REQUIRED'],[{source_warehouse:'Bekasi Warehouse'},'SOURCE_WAREHOUSE_NOT_AUTHORIZED'],[{country_code:'SG'},'COUNTRY_MAPPING_REQUIRED'],[{as_of_date:'2026-02-30'},'COST_DATE_REQUIRED'],[{as_of_date:undefined,aftersales_date:'2026-12-17'},'COST_DATE_REQUIRED']]){
  const r=await context.readCaseCost({...input,...change});assert.equal(r.reason,reason);assert.equal(r.cost,null);
 }
 assert.deepEqual(requests,[]);
});
test('product category is independent of cost context and uses exact master SKU',async()=>{
 const {context,requests}=setup();const p=await context.readProduct({sku_code:'RDM724B',brand:'Redragon'});
 assert.equal(p.category,'Gaming Mouse');assert.equal(p.master_id,'master1');assert.equal(p.status,'matched');assert.deepEqual(requests,[{name:'get_sku_detail',arguments:{sku_code:'RDM724B',brand:'Redragon'}}]);
 const bad=createPsiCaseContext({locations,reader:{readApplicable:async()=>{}},callTool:async()=>({structuredContent:{data:{id:'x',sku_code:'RDM724W',brand:'Redragon'}}})});
 await assert.rejects(bad.readProduct({sku_code:'RDM724B',brand:'Redragon'}),/PSI_INVALID_RESPONSE/);
});
test('conflicting country references are rejected rather than silently overwritten',()=>{
 const deps={reader:{readApplicable:async()=>{}},callTool:async()=>{}};
 assert.throws(()=>createPsiCaseContext({...deps,locations:[...locations,{country_code:'MY',country:'泰国',warehouse:'Other'}]}),/PSI_CONTEXT_CONFIG/);
});
