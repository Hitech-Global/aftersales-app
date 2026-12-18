'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomBytes}=require('node:crypto');
const {createPsiRestCaller}=require('../integrations/psi-rest-caller');
const token='psi_v1.'+randomBytes(18).toString('base64url')+'.'+randomBytes(32).toString('base64url');
const endpoint='https://psi.test/api/integrations/v1';
const sku={name:'get_sku_detail',arguments:{sku_code:'RDM724B',brand:'Redragon'}};
test('identical in-flight SKU lookups coalesce but subsequent requests revalidate',async()=>{
 let count=0;const caller=createPsiRestCaller({endpoint,token,fetchImpl:async(url,init)=>{
 count++;assert.equal(url.pathname,'/api/integrations/v1/skus/RDM724B');assert.equal(url.searchParams.get('brand'),'Redragon');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');await new Promise(r=>setTimeout(r,10));return {ok:true,json:async()=>({data:{category:'mouse'}})};
 }});
 const both=await Promise.all([caller(sku),caller(sku)]);assert.equal(count,1);assert.equal(both[0].structuredContent.data.category,'mouse');await caller(sku);assert.equal(count,2);
});
test('financial reads never coalesce and failures cannot become zero cost',async()=>{
 let count=0;const caller=createPsiRestCaller({endpoint,token,fetchImpl:async()=>{count++;return{ok:false}}});
 const wac={name:'get_applicable_wac',arguments:{sku_code:'RDM724B',brand:'Redragon',country:'ID',warehouse:'Bekasi',as_of_date:'2026-12-18'}};
 const result=await Promise.allSettled([caller(wac),caller(wac)]);assert.equal(count,2);assert.ok(result.every(r=>r.status==='rejected'));
});
test('untrusted operation/path and arbitrary query arguments are rejected locally',async()=>{
 const caller=createPsiRestCaller({endpoint,token,fetchImpl:async()=>{throw Error('unexpected')}});
 await assert.rejects(()=>caller({name:'write_sku',arguments:sku.arguments}),/INVALID_INPUT/);
 await assert.rejects(()=>caller({name:sku.name,arguments:{...sku.arguments,sku_code:'../admin'}}),/INVALID_INPUT/);
 await assert.rejects(()=>caller({name:sku.name,arguments:{...sku.arguments,warehouse:'other'}}),/INVALID_INPUT/);
 assert.throws(()=>createPsiRestCaller({endpoint:'http://psi.test/api/integrations/v1',token}),/INVALID_CONFIG/);
});
