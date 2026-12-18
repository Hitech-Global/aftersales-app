'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createPsiCatalogRuntime}=require('../integrations/psi-catalog-runtime');
function setup(){
 let count=0,fail=false,category='Mouse',route,guard;
 const router={use(fn){if(!guard)guard=fn},all(_path,fn){route=fn}};
 const runtime=createPsiCatalogRuntime({express:{Router:()=>router},env:{PSI_CATALOG_ENABLED:'1',PSI_CATALOG_TRANSPORT:'rest'},makeCaller:()=>async ({arguments:a})=>{
 count++; if(fail)throw Error('unavailable');
 return {structuredContent:{data:{sku_code:a.sku_code,brand:a.brand,id:'id',category}}};
 }});
 assert.equal(runtime.enabled,true);
 async function request(sku='RDM724',brand='Redragon',permissions=['product_view']){
 const req={method:'GET',params:{sku_code:sku},query:{brand},currentUserId:'user',currentUserPermissions:permissions};
 const res={code:200,set(){},status(n){this.code=n;return this},json(body){this.body=body;return this}};
 let pending; await guard(req,res,()=>{pending=route(req,res)}); await pending; return res;
 }
 return {request,count:()=>count,fail:v=>fail=v,category:v=>category=v};
}
test('validated matches are reused and brand and SKU isolated',async()=>{
 const h=setup();assert.equal((await h.request()).body.data.category,'Mouse');
 await h.request();assert.equal(h.count(),1);
 await h.request('RDM725');await h.request('RDM724','Other');assert.equal(h.count(),3);
});
test('permission check precedes cached result',async()=>{
 const h=setup();await h.request();assert.equal((await h.request('RDM724','Redragon',[])).code,403);assert.equal(h.count(),1);
});
test('failures and missing categories are not cached',async()=>{
 const h=setup();h.fail(true);assert.equal((await h.request()).code,503);
 h.fail(false);h.category(null);await h.request();await h.request();assert.equal(h.count(),3);
 h.category('Mouse');await h.request();await h.request();assert.equal(h.count(),4);
});
test('concurrent identical requests share lookup',async()=>{
 const h=setup();await Promise.all([h.request(),h.request(),h.request()]);assert.equal(h.count(),1);
});
test('expired entries refresh',async()=>{
 const h=setup();const original=Date.now;let now=original();
 try{Date.now=()=>now;await h.request();now+=60001;h.category('Keyboard');assert.equal((await h.request()).body.data.category,'Keyboard');assert.equal(h.count(),2)}finally{Date.now=original}
});
