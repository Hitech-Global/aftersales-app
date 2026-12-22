'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createOrderIdentity}=require('../integrations/psi-order-identity');
const references=[{country_code:'ID',platform_code:'shopee',shop_code:'fixture_shop',psi_store:'Fixture Main'},{country_code:'MY',platform_code:'shopee',shop_code:'fixture_shop',psi_store:'Fixture MY'}];
const record={country:'ID',brand:'Redragon',aftersales_date:'2026-12-20'};
const item={order_no:'fixture01',sku_code:'RDM724',platform:'shopee',shop_customer:'fixture_shop'};
test('maps canonical production country and exact configured shop',()=>{
 const ctx=createOrderIdentity({references});
 assert.deepEqual(ctx.resolve(record,item),{status:'ready',args:{order_no:'fixture01',sku_code:'RDM724',brand:'Redragon',country:'印度尼西亚',platform:'Shopee',platform_store:'Fixture Main'}});
 assert.equal(ctx.resolve({...record,country:'MY'},item).args.platform_store,'Fixture MY');
});
test('never infers shop from country or brand or uses return date',()=>{
 const ctx=createOrderIdentity({references});
 assert.equal(ctx.resolve(record,{...item,shop_customer:''}).reason,'SHOP_REQUIRED');
 assert.equal(ctx.resolve(record,{...item,shop_customer:'unknown'}).reason,'SHOP_MAPPING_REQUIRED');
 assert.equal(ctx.resolve({...record,brand:''},item).reason,'ORDER_IDENTITY_REQUIRED');
 assert.equal(ctx.resolve(record,{...item,platform:'offline'}).reason,'COUNTRY_PLATFORM_REQUIRED');
 assert.equal(ctx.resolve(record,{...item,order_no:''}).reason,'ORDER_IDENTITY_REQUIRED');
});
test('duplicate shop mapping is rejected rather than first-wins',()=>{
 assert.throws(()=>createOrderIdentity({references:[...references,{...references[0],psi_store:'Other'}]}),/Duplicate/);
});
