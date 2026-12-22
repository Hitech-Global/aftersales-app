
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('index.html','utf8');
const code=source.slice(source.indexOf('const _skuCategoryRequests=new WeakMap();'),source.indexOf('async function resetForm(recordId,current=()=>true)'));
function setup(){
 let permitted=true, calls=0, resolve, deferred=false, data={status:'matched',source:'PSI_REST',sku_code:'RDM724',brand:'Redragon',category:'Mouse'};
 const hint={hidden:true,textContent:'',isConnected:true,removeAttribute(){},setAttribute(){}};
 const input={value:'RDM724',isConnected:true,closest:()=>({querySelector:()=>hint})};
 const user={id:'a',psiCatalogAvailable:true};
 const ctx={renderRowFaultAssist(){},AbortController,AbortSignal,URLSearchParams,WeakMap,encodeURIComponent,getCurrentUser:()=>user,hasPermission:()=>permitted,_formOpenSeq:1,_sessionCacheEpoch:1,document:{getElementById:()=>({classList:{contains:()=>false}})},getProducts:async()=>[{sku_code:'RDM724',status:'active',brand:'Redragon'}],getAuthHeaders:()=>({}),fetch:async()=>{calls++;if(deferred)await new Promise(r=>resolve=r);return {ok:true,json:async()=>({data})}},t:k=>k};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 return {input,hint,ctx,calls:()=>calls,deny:()=>permitted=false,setData:d=>data=d,defer:()=>deferred=true,release:()=>resolve()};
}
test('exact REST category is shown without altering SKU',async()=>{const h=setup();await h.ctx.onSkuChanged(h.input);assert.equal(h.hint.textContent,'Mouse');assert.equal(h.hint.hidden,false);assert.equal(h.input.value,'RDM724')});
test('permission denied never fetches',async()=>{const h=setup();h.deny();await h.ctx.onSkuChanged(h.input);assert.equal(h.calls(),0);assert.equal(h.hint.hidden,true)});
test('wrong identity or source is not presented as a category',async()=>{const h=setup();h.setData({status:'matched',source:'PSI_MCP',sku_code:'RDM724',brand:'Redragon',category:'Mouse'});await h.ctx.onSkuChanged(h.input);assert.equal(h.hint.textContent,'form.psiCategoryUnavailable')});
test('typing a different SKU invalidates in-flight result',async()=>{const h=setup();h.defer();const p=h.ctx.onSkuChanged(h.input);await new Promise(setImmediate);assert.equal(h.calls(),1);h.input.value='RDM725';h.ctx.clearSkuCategoryContext(h.input);h.release();await p;assert.equal(h.hint.hidden,true)});
test('closing or changing session invalidates response',async()=>{const h=setup();h.defer();const p=h.ctx.onSkuChanged(h.input);await new Promise(setImmediate);assert.equal(h.calls(),1);h.ctx._formOpenSeq++;h.ctx.clearSkuCategoryContext(h.input);h.release();await p;assert.equal(h.hint.hidden,true)});


test('timeout or HTTP failure does not alter record input',async()=>{const h=setup();h.ctx.fetch=async()=>{throw Error('timeout')};await h.ctx.onSkuChanged(h.input);assert.equal(h.hint.textContent,'form.psiCategoryUnavailable');assert.equal(h.input.value,'RDM724')});
