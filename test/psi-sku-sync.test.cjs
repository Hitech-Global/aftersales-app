'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {BRANDS,makeReader,snapshot,plan,reconcile,createSync}=require('../integrations/psi-sku-sync');
const raw=(id,brand='Joypeer',sku='X')=>({id,brand,sku_code:sku,model:'M',barcode:'123',category:'Mouse',product_name:''});
const row=(id,sku='X',brand='Joypeer')=>({id,sku_code:sku,brand,model:'M',ean_code:'123',category:'Mouse',product_name:''});
const empty=()=>({items:[],has_more:false,next_cursor:null});
test('snapshot reads each scoped brand and traverses a keyset',async()=>{
 let calls=[];const data=Array.from({length:100},(_,i)=>raw(String(i+100),'Joypeer','X'+i));
 const r=await snapshot(async(b,after)=>{calls.push([b,after]);return b!=='Joypeer'?empty():!after?{items:data,has_more:true,next_cursor:'199'}:{items:[raw('200','Joypeer','Y')],has_more:false,next_cursor:null}});
 assert.equal(r.length,101);assert.deepEqual(calls.map(c=>c[0]),['BOYA','Joypeer','Joypeer','Netac','Redragon']);
});
test('reject mismatched brand, repeated cursor, partial page with more and malformed id',async()=>{
 for(const value of [
 {items:[raw('1','Netac')],has_more:false,next_cursor:null},
 {items:[raw('1','BOYA'),raw('1','BOYA')],has_more:false,next_cursor:null},
 {items:[raw('1','BOYA')],has_more:true,next_cursor:'1'},
 {items:[raw({},'BOYA')],has_more:false,next_cursor:null}
 ])await assert.rejects(()=>snapshot(async()=>value));
});
test('identity and history preservation; do not fabricate country or status for matched products',()=>{
 const local={...row('old'),brand:'JOYPEER',product_name:'local name',model:'old',country:'ID',price:99,status:'disabled'};
 const p=plan([row('remote'),row('new','Y')],[local,{...row('only','Z'),country:'TH'}]);
 assert.equal(p.update.length,1);assert.equal(p.update[0].id,'old');assert.equal(p.update[0].product_name,'local name');
 assert.equal(p.update[0].model,'M');assert.equal(p.update[0].brand,'Joypeer');assert.equal(p.update[0].country,undefined);assert.equal(p.update[0].status,undefined);assert.equal(p.update[0].price,undefined);
 assert.equal(p.create.length,1);assert.equal(p.local_only,1);
});
test('case-only, duplicate source, cross-brand, duplicate local conflict untouched',()=>{
 const p=plan([row('1','A'),row('2','a'),row('3','B'),row('4','C'),row('5','D')],[row('l1','b'),row('l2','C','BOYA'),row('l3','D'),row('l4','d')]);
 assert.equal(p.conflicts.length,4);assert.equal(p.update.length,0);assert.equal(p.create.length,0);
});
test('unchanged rows do not write on next sync',()=>{const p=plan([row('a')],[row('b')]);assert.equal(p.unchanged,1);assert.equal(p.update.length,0)});
function fakePool(existing=[],fail=false){
 const calls=[];let released=false;return {calls,get released(){return released},connect:async()=>({query:async(sql,args)=>{
 calls.push([sql,args]);if(sql.startsWith('SELECT id'))return {rows:existing};
 if(fail&&sql.startsWith('INSERT'))throw Error('fail');return {rows:[]};
 },release(){released=true}})};
}
test('preview never mutates local DB; apply inserts only missing fields and commits',async()=>{
 let p=fakePool();const preview=await reconcile(p,[row('remote')],'preview');
 assert.equal(preview.added,1);assert.equal(p.calls.some(([q])=>/^(INSERT|UPDATE|LOCK)/.test(q)),false);assert.equal(p.released,true);
 p=fakePool();await reconcile(p,[row('remote')],'apply');
 assert.ok(p.calls.some(([q])=>q.startsWith('LOCK TABLE products')));
 assert.ok(p.calls.some(([q])=>q.includes("ean_code,'','active',0")));assert.equal(p.calls.at(-1)[0],'COMMIT');
});
test('write error rolls back, releases client',async()=>{
 const p=fakePool([],true);await assert.rejects(()=>reconcile(p,[row('remote')],'apply'));assert.equal(p.calls.at(-1)[0],'ROLLBACK');assert.equal(p.released,true);
});
test('incomplete remote data never reaches pool; concurrent invocation coalesces',async()=>{
 let calls=0,poolCalls=0;const r=createSync({env:{PSI_SKU_SYNC_MODE:'apply'},getPool:()=>{poolCalls++;return fakePool()},read:async()=>{calls++;throw Error('network')},logger:{info(){},warn(){}}});
 const a=r.run(),b=r.run();assert.equal(a,b);await a;assert.equal(calls,1);assert.equal(poolCalls,0);assert.equal(r.status().error,'SYNC_UNAVAILABLE');assert.equal(r.status().running,false);
});
test('disabled by default and invalid config; transport cannot redirect',async()=>{
 assert.equal(createSync({env:{},getPool(){}}).enabled,false);
 assert.equal(createSync({env:{PSI_SKU_SYNC_MODE:'apply'},getPool(){}}).enabled,false);
 let observed;const read=makeReader({endpoint:'https://example.test/api/integrations/v1',token:'psi_v1.'+'a'.repeat(16)+'.'+'b'.repeat(43),fetchImpl:async(u,o)=>{observed={u,o};return {ok:true,json:async()=>({data:empty()})}}});
 await read('Joypeer','a');assert.equal(observed.u.pathname,'/api/integrations/v1/catalog/snapshot');assert.equal(observed.o.redirect,'error');assert.equal(observed.u.searchParams.get('brand'),'Joypeer');
});
