'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{once}=require('node:events'),express=require('express');
const {createPsiCatalogRuntime}=require('../integrations/psi-catalog-runtime');
test('catalog runtime is off by default and invalid configuration is isolated',()=>{
 assert.equal(createPsiCatalogRuntime({env:{},makeCaller:()=>assert.fail('unexpected caller')}).enabled,false);
 assert.equal(createPsiCatalogRuntime({express,env:{PSI_CATALOG_ENABLED:'1'},makeCaller:()=>{throw Error('fixture')}}).enabled,false);
});
test('catalog runtime uses trusted session permission, projects category only, never queries cost',async t=>{
 const app=express(),calls=[];
 const runtime=createPsiCatalogRuntime({express,env:{PSI_CATALOG_ENABLED:'1'},makeCaller:()=>async req=>{
  calls.push(req);
  return {structuredContent:{data:{id:'sku1',sku_code:req.arguments.sku_code,brand:req.arguments.brand,category:'Gaming Mouse',new_avg_cost:'99',token:'fixture'}}};
 }});
 assert.equal(runtime.enabled,true);
 // Synthetic trusted session middleware, not a client-supplied identity header in production.
 let actor=null;app.use((req,res,next)=>{if(actor){req.currentUserId=actor.id;req.currentUserPermissions=actor.permissions}next()});
 runtime.mount(app);
 const http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>http.close(r)));await once(http,'listening');
 const base='http://127.0.0.1:'+http.address().port+'/api/integrations/psi';
 const url=base+'/catalog/RDM724B?brand=Redragon';
 assert.equal((await fetch(url,{headers:{'X-User-Id':'fake','X-User-Permissions':'product_view'}})).status,401);
 actor={id:'staff',permissions:['record_view']};assert.equal((await fetch(url)).status,403);
 actor={id:'staff',permissions:['product_view']};
 assert.equal((await fetch(url+'&brand=Other')).status,400);
 assert.equal((await fetch(url,{method:'POST'})).status,405);
 assert.equal((await fetch(base+'/wac/RDM724B')).status,404);
 assert.equal(calls.length,0);
 const res=await fetch(url);assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(await res.json(),{data:{sku_code:'RDM724B',brand:'Redragon',category:'Gaming Mouse',source:'PSI_MCP',status:'matched'}});
 assert.deepEqual(calls,[{name:'get_sku_detail',arguments:{sku_code:'RDM724B',brand:'Redragon'}}]);
});

test('REST transport uses explicit endpoint and reports source, with no silent MCP fallback',async t=>{
 const app=express(),calls=[];
 const env={PSI_CATALOG_ENABLED:'1',PSI_CATALOG_TRANSPORT:'rest',PSI_CATALOG_REST_ENDPOINT:'https://psi.test/api/integrations/v1',PSI_CATALOG_MCP_ENDPOINT:'https://unused.test/mcp',PSI_CATALOG_MCP_TOKEN:'fixture'};
 const runtime=createPsiCatalogRuntime({express,env,makeCaller:config=>{
  assert.equal(config.endpoint,env.PSI_CATALOG_REST_ENDPOINT);
  return async req=>{calls.push(req);return {structuredContent:{data:{id:'sku1',sku_code:req.arguments.sku_code,brand:req.arguments.brand,category:'Gaming Mouse'}}}};
 }});
 assert.equal(runtime.enabled,true);
 app.use((req,res,next)=>{req.currentUserId='fixture';req.currentUserPermissions=['product_view'];next()});
 runtime.mount(app);const http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>http.close(r)));await once(http,'listening');
 const url='http://127.0.0.1:'+http.address().port+'/api/integrations/psi/catalog/RDM724B?brand=Redragon';
 const response=await fetch(url);assert.equal(response.status,200);assert.equal((await response.json()).data.source,'PSI_REST');assert.equal(calls.length,1);
 assert.equal(createPsiCatalogRuntime({express,env:{...env,PSI_CATALOG_TRANSPORT:'invalid'},makeCaller:()=>assert.fail('unexpected')}).enabled,false);
 assert.equal(createPsiCatalogRuntime({express,env:{...env,PSI_CATALOG_REST_ENDPOINT:''}}).enabled,false);
});
