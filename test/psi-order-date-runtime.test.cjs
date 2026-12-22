'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createPsiOrderDateRuntime}=require('../integrations/psi-order-date-runtime');
const config={PSI_ORDER_DATE_ENABLED:'1',PSI_ORDER_DATE_SHOP_REFERENCES:JSON.stringify([{country_code:'ID',platform_code:'shopee',shop_code:'fixture-shop',psi_store:'Fixture Main'}])};
const record={country:'ID',brand:'Redragon',record_revision:'rev1',items:[{order_no:'fixture-private-order',sku_code:'RDM724',platform:'shopee',shop_customer:'fixture-shop'}]};
test('route disabled by default and bad mapping fails closed',()=>{
 const mount=()=>assert.fail('unexpected mount');
 assert.equal(createPsiOrderDateRuntime({env:{}}).enabled,false);
 createPsiOrderDateRuntime({env:{}}).mount({post:mount});
 assert.equal(createPsiOrderDateRuntime({env:{...config,PSI_ORDER_DATE_SHOP_REFERENCES:'[]'},readRecord:async()=>record}).enabled,false);
});
test('real HTTP uses authoritative item, existing finance role and revision gate',async t=>{
 const express=require('express');
 let readCount=0,externalCount=0,latest=record,changeAfterRead=false;
 const runtime=createPsiOrderDateRuntime({env:config,readRecord:async id=>{readCount++;if(id!=='RMA-fixture')return null;if(changeAfterRead&&readCount%2===0)return {...latest,record_revision:'rev2'};return latest},makeReader:()=>({readOrderDate:async args=>{
  externalCount++;
  assert.equal(args.order_no,record.items[0].order_no);assert.equal(args.country,'印度尼西亚');assert.equal(args.platform_store,'Fixture Main');
  return {status:'matched',order_date:'2026-12-01',source:'PSI_REST'};
 }})});
 const app=express();app.use(express.json());app.use((req,res,next)=>{
  const actor=req.get('X-Fixture-Actor');
  if(actor){req.currentUserId='fixture';req.currentUserRole=actor==='admin'?'role_admin':'role_staff';req.currentUserPermissions=actor==='finance'?['record_view','resolution_finance_confirm']:actor==='admin'||actor==='staff'?['record_view']:[]}
  next();
 });runtime.mount(app);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port+'/api/records/';
 const post=(actor,body={item_index:0,expected_revision:'rev1'},id='RMA-fixture')=>fetch(base+id+'/original-sale-date',{method:'POST',headers:{'Content-Type':'application/json',...(actor?{'X-Fixture-Actor':actor}:{})},body:JSON.stringify(body)});
 assert.equal((await post(null)).status,401);
 assert.equal((await post('staff')).status,403);
 assert.equal((await post('finance',{item_index:0,expected_revision:'wrong'})).status,409);
 assert.equal((await post('finance',{item_index:0,expected_revision:'rev1',order_no:'injected'})).status,400);
 assert.equal((await post('finance',undefined,'missing')).status,404);
 assert.equal(externalCount,0);
 let r=await post('finance');assert.equal(r.status,200);let body=await r.json();
 assert.equal(body.data.order_date,'2026-12-01');assert.ok(!JSON.stringify(body).includes('fixture-private-order'));
 latest={...record,items:[{...record.items[0],shop_customer:''}]};
 r=await post('admin');assert.equal((await r.json()).data.reason,'SHOP_REQUIRED');assert.equal(externalCount,1);
 latest=record;readCount=0;changeAfterRead=true;r=await post('finance');assert.equal(r.status,409);
});
