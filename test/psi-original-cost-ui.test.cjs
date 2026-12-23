'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mount,money,classify}=require('../assets/psi-original-cost-preview');
const fixture={source:'PSI_REST',basis:'original_order_date_wac',record_revision:'r1',item_index:0,status:'matched',reason:null,warehouse:'Bekasi Warehouse',order_date:'2026-09-01',quantity:2,cost:{unit_wac:'123.2500',subtotal:'246.5000',currency:'IDR'}};
test('display preserves exact decimal and separates missing cost from zero',()=>{
 assert.equal(money('12345678901.123456789012345678','IDR'),'IDR 12,345,678,901.123456789012345678');
 assert.equal(money('0.00','IDR'),'IDR 0');assert.equal(money(null,'IDR'),'—');
});
test('rejects mismatched item/revision and false matched cost',()=>{
 assert.equal(classify(fixture,0,'r1').status,'matched');
 assert.equal(classify(fixture,1,'r1').cost,null);
 assert.equal(classify(fixture,0,'r2').cost,null);
 assert.equal(classify({...fixture,cost:{...fixture.cost,subtotal:246.5}},0,'r1').cost,null);
 assert.equal(classify({...fixture,status:'review_required',reason:'NO_APPLICABLE_RECORD',cost:null},0,'r1').reason,'NO_APPLICABLE_RECORD');
});
function fakeDom(){
 class El{constructor(tag){this.tag=tag;this.children=[];this.events={};this.dataset={};this.isConnected=true;this.textContent='';}append(...children){this.children.push(...children)}replaceChildren(...children){this.children=children}setAttribute(){}addEventListener(k,fn){this.events[k]=fn}}
 return {host:new El('host'),doc:{createElement:tag=>new El(tag)}};
}
test('collapsed read-only section makes no requests; on expand queries bounded items with trusted revision',async()=>{
 const {host,doc}=fakeDom();const calls=[];
 const panel=mount(host,{doc,record:{id:'case1',record_revision:'r1',items:[{sku_code:'SKU1'},{sku_code:'SKU2'}]},headers:()=>({'X-CSRF-Token':'test'}),translate:x=>x,fetchImpl:async(url,opts)=>{const b=JSON.parse(opts.body);calls.push({url,b});return {ok:true,json:async()=>({data:{...fixture,item_index:b.item_index}})}}});
 assert.equal(calls.length,0);panel.open=true;panel.events.toggle();await new Promise(r=>setTimeout(r,5));assert.equal(calls.length,2);
 for(const c of calls){assert.equal(c.url,'/api/records/case1/original-cost-preview');assert.deepEqual(Object.keys(c.b).sort(),['expected_revision','item_index']);assert.equal(c.b.expected_revision,'r1')}
 assert.equal(panel.children[1].children[1].children[0].children[1].children[0].children[4].textContent,'IDR 123.25');
});
test('stale response clears all displayed amounts and halts remaining requests',async()=>{
 const {host,doc}=fakeDom();let count=0;
 const panel=mount(host,{doc,record:{id:'case1',record_revision:'r1',items:Array.from({length:5},()=>({sku_code:'SKU'}))},headers:()=>({}),translate:x=>x,fetchImpl:async()=>{count++;return {status:409,ok:false}}});
 panel.open=true;panel.events.toggle();await new Promise(r=>setTimeout(r,5));assert.ok(count<=2);
 const rows=panel.children[1].children[1].children[0].children[1].children;
 assert.ok(rows.every(r=>r.children[4].textContent==='—'));
});
