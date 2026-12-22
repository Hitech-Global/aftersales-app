'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createPsiOrderDateReader}=require('../integrations/psi-order-date-reader');
const args={order_no:'fixture-1',sku_code:'RDM724',brand:'Redragon',country:'Indonesia',platform:'Shopee',platform_store:'Main'};
const config={endpoint:'https://example.invalid/api/integrations/v1',token:'psi_v1.'+'x'.repeat(16)+'.'+'y'.repeat(43)};
const reader=fetchImpl=>createPsiOrderDateReader({...config,fetchImpl});
const response=data=>({ok:true,json:async()=>({data})});
test('sends order reference in POST body not URL; returns confirmed date evidence only',async()=>{
 const r=reader(async(url,opts)=>{
  assert.equal(url.href,config.endpoint+'/sales/order-date');
  assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');
  assert.deepEqual(JSON.parse(opts.body),args);
  return response({status:'matched',order_date:'2026-12-01',basis:'original_order_date'});
 });
 assert.deepEqual(await r.readOrderDate(args),{status:'matched',order_date:'2026-12-01',source:'PSI_REST'});
});
test('incomplete identity is review without network call',async()=>{
 const r=reader(async()=>assert.fail('unexpected network'));
 for(const k of Object.keys(args))assert.equal((await r.readOrderDate({...args,[k]:''})).status,'review');
});
test('missing or ambiguous does not create estimated date',async()=>{
 for(const status of ['missing','ambiguous']){
  const r=reader(async()=>response({status,order_date:null,basis:'original_order_date'}));
  assert.deepEqual(await r.readOrderDate(args),{status,order_date:null,source:'PSI_REST'});
 }
});
test('malformed response and basis fail closed',async()=>{
 for(const data of [{status:'matched',order_date:'2026-02-30',basis:'original_order_date'},{status:'matched',order_date:'2026-12-01'},{status:'missing',order_date:'2026-12-01',basis:'original_order_date'}])assert.equal((await reader(async()=>response(data)).readOrderDate(args)).status,'review');
});
test('network or denied request is unavailable rather than missing',async()=>{
 for(const f of [async()=>({ok:false}),async()=>{throw Error('network')}])assert.equal((await reader(f).readOrderDate(args)).status,'unavailable');
});
