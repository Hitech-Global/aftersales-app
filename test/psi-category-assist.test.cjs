'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../assets/psi-category-assist.js');
function fixture(){
 let state={session:'u:1',brand:'Redragon',sku:'A',category:''},visible=true,notes=[],requests=[],jobs=new Map(),n=0;
 const assist=create({read:()=>visible?{...state}:null,write:v=>{state.category=v},status:s=>notes.push(s),setTimer:f=>{jobs.set(++n,f);return n},clearTimer:i=>jobs.delete(i),lookup:args=>new Promise((resolve,reject)=>requests.push({...args,resolve,reject}))});
 const run=()=>{const f=[...jobs.values()];jobs.clear();return f.map(fn=>fn())};
 const match=(r,category)=>r.resolve({status:'matched',source:'PSI_REST',sku_code:r.sku,brand:r.brand,category});
 assist.start();return {assist,state,notes,requests,run,match,hide:()=>{visible=false}};
}
test('debounces identity changes and accepts only current matching result',async()=>{
 const f=fixture();f.assist.change();f.state.sku='B';f.assist.change();const [p]=f.run();
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].sku,'B');
 f.match(f.requests[0],'Mouse');await p;assert.equal(f.state.category,'Mouse');
 f.state.sku='C';f.assist.change();assert.equal(f.state.category,'');const [q]=f.run();f.match(f.requests[1],'Keyboard');await q;assert.equal(f.state.category,'Keyboard');
});
test('old requests, manual edits and close cannot overwrite input',async()=>{
 const f=fixture();f.assist.change();const [a]=f.run();f.state.sku='B';f.assist.change();assert.equal(f.requests[0].signal.aborted,true);
 const [b]=f.run();f.match(f.requests[0],'Old');await a;assert.equal(f.state.category,'');
 f.state.category='Manual';f.assist.manual();f.match(f.requests[1],'Wrong');await b;assert.equal(f.state.category,'Manual');
 f.state.sku='C';f.assist.change();assert.equal(f.run().length,0);assert.equal(f.state.category,'Manual');
 f.state.category='';f.assist.change();const [c]=f.run();f.assist.stop();f.match(f.requests[2],'Closed');await c;assert.equal(f.state.category,'');
});
test('account changes, wrong SKU, and failed lookup never fill a category',async()=>{
 const f=fixture();f.assist.change();const [a]=f.run();f.state.session='u:2';f.match(f.requests[0],'Wrong account');await a;assert.equal(f.state.category,'');
 f.assist.change();const [b]=f.run();f.requests[1].resolve({status:'matched',source:'PSI_REST',brand:'Redragon',sku_code:'OTHER',category:'Wrong SKU'});await b;assert.equal(f.state.category,'');assert.equal(f.notes.at(-1),'manual');
 f.assist.change();const [c]=f.run();f.requests[2].reject(Error('network'));await c;assert.equal(f.notes.at(-1),'manual');
});
test('existing or manually entered category is never replaced or cleared',async()=>{
 const f=fixture();f.state.category='Existing';f.assist.change();assert.equal(f.run().length,0);
 f.state.sku='NEW';f.assist.change();assert.equal(f.state.category,'Existing');assert.equal(f.run().length,0);
});
