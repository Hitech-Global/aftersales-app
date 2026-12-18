'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {verifyPsiRest}=require('../integrations/psi-rest-verification');
const sample={sku_code:'SKU',brand:'Brand',country:'Country',warehouse:'Warehouse',category:'Mouse',as_of_date:'2026-11-13',start:'2026-11-01',end:'2026-11-30',total_qty:5};
const env={PSI_REST_VERIFY_ON_STARTUP:'1',PSI_CATALOG_ENABLED:'1',PSI_CATALOG_TRANSPORT:'rest',PSI_REST_VERIFY_SAMPLE:JSON.stringify(sample)};
const {sku_code,brand,country,warehouse,as_of_date,start,end}=sample;
const payload=data=>({structuredContent:{data}});
const fixture=async({name})=>{
 if(name==='get_sku_detail')return payload({id:'master-id',sku_code,brand,category:'Mouse'});
 if(name==='get_applicable_wac')return payload({sku_code,brand,country,warehouse,as_of_date,status:'matched',reason:null,basis:'confirmed_exact_location_effective_period',cost:{sku_code,brand,country,warehouse,wac_history_id:'wac-id',new_avg_cost:'123.4500',local_currency:'IDR',confirmed_at:'2026-11-13',effective_start_date:'2026-11-13',effective_end_date:null,effective_end_exclusive:null}});
 return payload({sku_code,brand,country,start,end,tab:'total',basis:'valid_order_quantity_order_date',total_qty:5});
};
test('off by default; invalid configuration never reads data',async()=>{const makeCaller=()=>{throw Error('unexpected call')};assert.deepEqual(await verifyPsiRest({env:{},makeCaller}),[]);const r=await verifyPsiRest({env:{...env,PSI_REST_VERIFY_SAMPLE:'{}'},makeCaller,audit:()=>{}});assert.equal(r[0].status,'invalid')});
test('verifies three operations and logs only status metadata',async()=>{const logs=[];const r=await verifyPsiRest({env,makeCaller:()=>fixture,audit:x=>logs.push(x)});assert.deepEqual(r.map(x=>x.status),['verified','verified','verified']);assert.deepEqual(r,logs);assert.ok(logs.every(x=>Object.keys(x).sort().join(',')==='duration_ms,operation,status'));assert.ok(!JSON.stringify(logs).includes('123.4500'))});
test('query failures and mismatched sales are not marked verified',async()=>{const r=await verifyPsiRest({env,makeCaller:()=>async q=>{if(q.name==='get_sku_detail')throw Error('private');if(q.name==='get_sales_summary')return payload({total_qty:5});return fixture(q)},audit:()=>{}});assert.deepEqual(r.map(x=>x.status),['unavailable','verified','mismatch'])});
