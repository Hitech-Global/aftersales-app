const {test}=require('node:test');
const assert=require('node:assert/strict');
const {getFaultOptions}=require('../fault-taxonomy');
test('mouse options include mouse-specific symptoms, not storage symptoms',()=>{
 const r=getFaultOptions({lookupStatus:'matched',category:' Gaming Mouse '});
 assert.equal(r.group,'mouse'); assert.ok(r.options.includes('double_click')); assert.ok(!r.options.includes('format'));
});
test('storage symptoms do not leak into keyboard options',()=>{
 const r=getFaultOptions({lookupStatus:'matched',category:'Memory Card'});
 assert.ok(r.options.includes('data_loss')); assert.ok(!r.options.includes('key_input'));
});
test('non-matched lookup cannot use even a plausible category',()=>{
 for(const lookupStatus of ['offline','ambiguous','not_found',undefined]){
  const r=getFaultOptions({lookupStatus,category:'Mouse'});
  assert.equal(r.state,'unavailable');assert.equal(r.group,null);assert.ok(r.options.includes('unknown'));assert.ok(!r.options.includes('double_click'));
 }
});
test('unknown or unsafe category remains unmapped',()=>{
 for(const category of ['','toString','__proto__','RDM724','unknown product',null]){
  const r=getFaultOptions({lookupStatus:'matched',category});
  assert.equal(r.state,'unmapped');assert.equal(r.group,null);
 }
});
test('output is isolated across calls',()=>{
 const a=getFaultOptions({lookupStatus:'matched',category:'Keyboard'});a.options.length=0;
 const b=getFaultOptions({lookupStatus:'matched',category:'Keyboard'});assert.ok(b.options.includes('key_input'));assert.equal(new Set(b.options).size,b.options.length);
});
test('empty or omitted category never blocks existing entry',()=>{
 assert.equal(getFaultOptions().state,'unavailable');
 assert.ok(getFaultOptions().options.includes('other'));
});

