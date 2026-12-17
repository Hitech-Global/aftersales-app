'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),H=require('../assets/historical-import-20261217');
const actor='james-id';
const flow={id:'historical',name:H.NAME,scope:H.SCOPE,enabled:true,flow_type:'return_approval',nodes:[{permission:'approval_level1',approver_id:actor,backup_approver_id:''}],cc_users:[]};
function batch(){
  let n=0;
  return H.IDS.map(id=>{
    const items=Array.from({length:id.endsWith('-0065')?2:1},()=>{
      const k=n++,country=k<42?'MY':'TH',platform=k<36?'Shopee':'TikTok';
      return {country,platform,sku_code:'SKU'+k,order_no:String(1000+k),quantity:1,return_reason:k<28?'可二次销售':k<66?'硬件故障':'彩盒损坏',fault_description:'历史补录 | 国家='+country+' | Return ID='+String(1000+k)+' | 来源: Sheet1'};
    });
    const country=items[0].country;
    return {id,country,submitter_id:actor,submitter_name:'James_',total_quantity:items.length,status:'draft',current_approval_level:0,approval_history:[],items};
  });
}
test('exact scoped flow and total verified; unrelated flows not affected',()=>{
  const r=H.inspect(batch(),flow,actor);
  assert.equal(r.states.draft,66);assert.equal(r.pcs.draft,67);assert.deepEqual(r.counts,{'MY/Shopee':36,'MY/TikTok':6,'TH/TikTok':25});
  assert.equal(H.scopedFlow({name:'标准售后审批流',scope:'全部售后记录'}),false);
  assert.throws(()=>H.checkFlow({...flow,enabled:false},actor,true),/HISTORICAL_FLOW_INVALID/);
  assert.throws(()=>H.checkFlow(flow,'wrong',true),/APPROVER_INVALID/);
  assert.throws(()=>H.checkFlow({...flow,cc_users:['x']},actor,true),/APPROVER_INVALID/);
});
test('reject wrong country, author, unrelated ID, duplicate, count or changed classification',()=>{
  assert.throws(()=>H.inspect(batch().slice(1),flow,actor),/RECORD_COUNT/);
  for(const [field,value] of [['id','RMA-20261217-0067'],['country','ID'],['submitter_id','other']])assert.throws(()=>H.checkRecord({...batch()[0],[field]:value},actor),/SCOPE_INVALID/);
  let r=batch();r[0].items[0].return_reason='硬件故障';assert.throws(()=>H.inspect(r,flow,actor),/TOTALS_MISMATCH/);
  r=batch();r[1].items[0]={...r[0].items[0]};assert.throws(()=>H.inspect(r,flow,actor),/DUPLICATE_ITEM/);
  r=batch();r[0].items[0].quantity=2;assert.throws(()=>H.inspect(r,flow,actor),/ITEM_INVALID/);
});
test('resumable, only real designated approval counts; correct legacy statuses required',()=>{
  const r=batch(),a=r[0];
  Object.assign(a,{approval_flow_id:flow.id,approver_level1_id:actor,current_approval_level:1,status:'待一级审批'});
  assert.equal(H.inspect(r,flow,actor).states.pending,1);
  Object.assign(a,{status:'审批通过',current_approval_level:0,approval_history:[{level:1,action:'approve',operator_id:actor}]});
  Object.assign(a.items[0],{process_type:'erp',process_progress:'completed',process_status:'已处理',process_completed_date:'2026-12-17'});
  assert.equal(H.inspect(r,flow,actor).states.approved,1);
  a.approval_history[0].operator_id='another';assert.throws(()=>H.inspect(r,flow,actor),/STATUS_INVALID/);
  a.approval_history[0].operator_id=actor;a.items[0].process_progress='pending';assert.throws(()=>H.inspect(r,flow,actor),/FINAL_STATE_INVALID/);
});

test('production dictionary codes are counted without rewriting stored platforms',()=>{const rows=batch();for(const r of rows)for(const i of r.items)i.platform=i.platform.toLowerCase();const before=JSON.stringify(rows);assert.equal(H.inspect(rows,flow,actor).pcs.draft,67);assert.equal(JSON.stringify(rows),before);});
