'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {buildUpgrade,advanceUpgrade,minor}=require('../warranty-upgrade');
const now='2026-12-16T08:00:00.000Z';
const operator={id:'operator',edit:true,finance:false},finance={id:'finance',edit:false,finance:true};
const data={original_unit_price:'653400',replacement_unit_price:'996900',customer_confirmation:'ORDER-001: customer accepted',original_disposition:'returned'};
function item(type='warranty_upgrade_topup',country='ID',input=data,qty=1){
  const i={sku_code:'G831',quantity:qty,process_progress:'pending'};
  i.resolution={type,status:'approved',execution_status:'not_started',upgrade:buildUpgrade(type,input,i,country,'G821')};
  return i;
}
const collect={amount:'343500',reference:'TX-001',received_date:'2026-12-15'};
const complete={outbound_reference:'BS-OUT-001',outbound_date:'2026-12-15',original_disposition:'returned',original_reference:'RETURN-001'};
const code=(fn,c)=>assert.throws(fn,e=>e.code===c);
test('ID example: due equals 343500, original SKU and exact quantity retained',()=>{const u=item().resolution.upgrade;assert.equal(u.due_minor,343500);assert.equal(u.original_unit_minor,653400);assert.equal(u.replacement_sku,'G821');assert.equal(u.currency,'IDR');assert.equal(u.quantity,1);});
test('quantity multiplier, free upgrade, country-specific minor units',()=>{assert.equal(item(undefined,'ID',data,3).resolution.upgrade.due_minor,1030500);assert.equal(item('warranty_upgrade').resolution.upgrade.due_minor,0);for(const country of ['MY','TH','SG']){const u=item(undefined,country,{...data,original_unit_price:'10.10',replacement_unit_price:'15.75'},2).resolution.upgrade;assert.equal(u.due_minor,1130);assert.equal(u.decimals,2);}});
test('invalid precision, negative, exponential, unsafe and blank amounts are rejected',()=>{for(const x of ['1.1','-1','1e4','9007199254740992','','NaN','1.00'])code(()=>minor(x,0),'UPGRADE_INVALID_AMOUNT');assert.equal(minor('10.01',2),1001);code(()=>minor('10.001',2),'UPGRADE_INVALID_AMOUNT');});
test('invalid prices, same SKU, quantity, country, confirmation and disposition rejected',()=>{code(()=>item(undefined,'ID',{...data,replacement_unit_price:'653400'}),'UPGRADE_PRICE_NOT_HIGHER');code(()=>buildUpgrade('warranty_upgrade_topup',data,{sku_code:'G831',quantity:1},'ID','g831'),'UPGRADE_SAME_SKU');code(()=>item(undefined,'ID',data,0),'UPGRADE_INVALID_QUANTITY');code(()=>item(undefined,'XX'),'UPGRADE_INVALID_COUNTRY');code(()=>item(undefined,'ID',{...data,customer_confirmation:''}),'UPGRADE_REQUIRED_FIELD');code(()=>item(undefined,'ID',{...data,original_disposition:''}),'UPGRADE_DISPOSITION_REQUIRED');});
test('cannot complete before payment, cannot collect without finance permission or exact amount',()=>{const i=item();code(()=>advanceUpgrade(i,'complete',complete,operator,now),'UPGRADE_PAYMENT_REQUIRED');code(()=>advanceUpgrade(i,'collect',collect,operator,now),'UPGRADE_FORBIDDEN');code(()=>advanceUpgrade(i,'collect',{...collect,amount:'343499'},finance,now),'UPGRADE_AMOUNT_MISMATCH');code(()=>advanceUpgrade(i,'collect',{...collect,reference:''},finance,now),'UPGRADE_REQUIRED_FIELD');assert.equal(i.resolution.upgrade.payment,null);});
test('exact collection + dispatch closes case; actor/timestamp/audit retained; duplicate actions blocked',()=>{const i=item();advanceUpgrade(i,'collect',collect,finance,now);assert.equal(i.process_progress,'processing');assert.equal(i.resolution.upgrade.payment.confirmed_by,'finance');code(()=>advanceUpgrade(i,'collect',collect,finance,now),'UPGRADE_INVALID_STATE');code(()=>advanceUpgrade(i,'complete',complete,finance,now),'UPGRADE_FORBIDDEN');code(()=>advanceUpgrade(i,'complete',{...complete,original_disposition:'waived'},operator,now),'UPGRADE_DISPOSITION_REQUIRED');code(()=>advanceUpgrade(i,'complete',{...complete,outbound_reference:''},operator,now),'UPGRADE_REQUIRED_FIELD');advanceUpgrade(i,'complete',complete,operator,now);assert.equal(i.process_progress,'completed');assert.equal(i.resolution.execution_status,'completed');assert.equal(i.resolution.upgrade.stock.confirmed_by,'operator');assert.equal(i.resolution.execution_history.length,2);code(()=>advanceUpgrade(i,'complete',complete,operator,now),'UPGRADE_INVALID_STATE');});
test('free upgrade needs dispatch but cannot collect; approved waiver is preserved',()=>{const i=item('warranty_upgrade','ID',{...data,original_disposition:'waived'});code(()=>advanceUpgrade(i,'collect',collect,finance,now),'UPGRADE_INVALID_STATE');code(()=>advanceUpgrade(i,'complete',complete,operator,now),'UPGRADE_DISPOSITION_REQUIRED');advanceUpgrade(i,'complete',{...complete,original_disposition:'waived'},operator,now);assert.equal(i.resolution.upgrade.stock.original_disposition,'waived');});
test('pending/rejected/complete resolution cannot collect or execute',()=>{for(const status of ['pending','rejected']){const i=item();i.resolution.status=status;code(()=>advanceUpgrade(i,'collect',collect,finance,now),'UPGRADE_INVALID_STATE');code(()=>advanceUpgrade(i,'complete',complete,operator,now),'UPGRADE_INVALID_STATE');}});
test('all inline JS parses; new locale keys are aligned with permission label and description',()=>{const root=path.join(__dirname,'..');const html=fs.readFileSync(path.join(root,'index.html'),'utf8');for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].trim())new vm.Script(m[1]);const locales=['zh-CN','en-US','id-ID'].map(l=>JSON.parse(fs.readFileSync(path.join(root,'locales',l+'.json'),'utf8')));const flatten=(o,p='')=>Object.entries(o).flatMap(([k,v])=>typeof v==='object'&&v?flatten(v,p+k+'.'):[p+k]).sort();for(const d of locales){assert.deepEqual(flatten(d.upgrade),flatten(locales[0].upgrade));assert.ok(d.perm.resolutionFinanceConfirm.label);assert.ok(d.perm.resolutionFinanceConfirm.desc);assert.ok(d.resolutionType.warranty_upgrade);assert.ok(d.resolutionType.warranty_upgrade_topup);}});

test('actual dates are validated in country timezone; invalid and future dates rejected',()=>{
 const {businessDate}=require('../warranty-upgrade');
 assert.equal(businessDate('2026-12-17','SG','2026-12-16T16:00:01Z'),'2026-12-17');
 code(()=>businessDate('2026-12-17','ID','2026-12-16T16:00:01Z'),'UPGRADE_INVALID_DATE');
 for(const d of ['2026-02-30','2026-13-01','bad',''])code(()=>businessDate(d,'ID',now),'UPGRADE_INVALID_DATE');
 const i=item();code(()=>advanceUpgrade(i,'collect',{...collect,received_date:'2026-12-17'},finance,now),'UPGRADE_INVALID_DATE');assert.equal(i.resolution.upgrade.payment,null);
 advanceUpgrade(i,'collect',collect,finance,now);assert.equal(i.resolution.upgrade.payment.received_date,'2026-12-15');code(()=>advanceUpgrade(i,'complete',{...complete,outbound_date:'2026-12-17'},operator,now),'UPGRADE_INVALID_DATE');assert.equal(i.resolution.upgrade.stock,null);
});
test('read-only record viewers and CC recipients see case state without prices or bank references',()=>{
 const {redactRecord}=require('../warranty-upgrade');
 const i=item();i.resolution.approvers=[{approver_id:'approver',permission:'approval_level1'}];i.resolution.previous_attempts=[{upgrade:{due_minor:343500}}];i.resolution.remark='private';i.resolution.attachments=[{name:'private'}];
 advanceUpgrade(i,'collect',collect,finance,now);const record={id:'test',items:[i,{sku_code:'NORMAL'}]};
 const viewer=redactRecord(record,{id:'v',permissions:['record_view']});const r=viewer.items[0].resolution;
 assert.equal(r.upgrade.redacted,true);assert.equal(r.upgrade.requires_payment,true);assert.equal(r.upgrade.payment_confirmed,true);assert.equal(r.upgrade.due_minor,undefined);assert.equal(r.upgrade.payment,undefined);assert.equal(r.previous_attempts,undefined);assert.equal(r.attachments,undefined);
 assert.equal(viewer.items[1].sku_code,'NORMAL');assert.equal(record.items[0].resolution.upgrade.payment.reference,'TX-001');
 for(const a of [{id:'op',permissions:['record_edit']},{id:'fin',permissions:['resolution_finance_confirm']},{id:'approver',permissions:['approval_level1']},{id:'admin',role:'role_admin',permissions:[]}])assert.equal(redactRecord(record,a).items[0].resolution.upgrade.due_minor,343500);
});

test('erroneous payment confirmation reversal preserves audit and rejects stale or unauthorized action',()=>{
 const i=item();advanceUpgrade(i,'collect',collect,finance,now);
 const revoke={expected_payment_reference:'TX-001',expected_payment_confirmed_at:now,reason:'Wrong bank reference'};
 code(()=>advanceUpgrade(i,'reverse_payment',revoke,operator,now),'UPGRADE_FORBIDDEN');
 code(()=>advanceUpgrade(i,'reverse_payment',{...revoke,expected_payment_reference:'STALE'},finance,now),'UPGRADE_INVALID_STATE');
 code(()=>advanceUpgrade(i,'reverse_payment',{...revoke,reason:''},finance,now),'UPGRADE_REQUIRED_FIELD');
 advanceUpgrade(i,'reverse_payment',revoke,finance,'2026-12-16T08:01:00Z');
 assert.equal(i.resolution.upgrade.payment,null);assert.equal(i.resolution.upgrade.payment_history[0].payment.reference,'TX-001');assert.equal(i.resolution.upgrade.payment_history[0].reason,'Wrong bank reference');
 code(()=>advanceUpgrade(i,'complete',complete,operator,now),'UPGRADE_PAYMENT_REQUIRED');
 advanceUpgrade(i,'collect',{...collect,reference:'TX-002'},finance,'2026-12-16T08:02:00Z');
 code(()=>advanceUpgrade(i,'reverse_payment',revoke,finance,now),'UPGRADE_INVALID_STATE');
 advanceUpgrade(i,'complete',complete,operator,now);
 code(()=>advanceUpgrade(i,'reverse_payment',{...revoke,expected_payment_reference:'TX-002',expected_payment_confirmed_at:'2026-12-16T08:02:00Z'},finance,now),'UPGRADE_INVALID_STATE');
});

test('finance flow supports one to three distinct eligible approvers with backup and applicant exclusion',()=>{
 const f=require('../finance-approval');
 const actors=[{id:'a',finance:true,permissions:['approval_level1']},{id:'b',finance:true,permissions:['approval_level2']},{id:'c',finance:true,permissions:['approval_level3']},{id:'backup',finance:true,permissions:['approval_level1']},{id:'non-finance',finance:false,permissions:['approval_level1']}];
 const nodes=[{approver_id:'a',backup_approver_id:'backup',permission:'approval_level1'},{approver_id:'b',permission:'approval_level2'},{approver_id:'c',permission:'approval_level3'}];
 assert.equal(f.snapshotNodes(nodes,actors,'a')[0].approver_id,'backup');assert.equal(f.snapshotNodes(nodes,actors,'applicant').length,3);
 assert.equal(f.snapshotNodes(nodes.slice(0,1),actors,'applicant').length,1);
 code(()=>f.snapshotNodes([{approver_id:'non-finance'}],actors,'applicant'),'UPGRADE_FINANCE_FLOW_INVALID');
 code(()=>f.snapshotNodes([nodes[0],{...nodes[0],backup_approver_id:''}],actors,'applicant'),'UPGRADE_FINANCE_FLOW_INVALID');
});
test('single-level approval confirms funds once, stale and self-approval rejected',()=>{
 const f=require('../finance-approval'),i=item();
 const a={id:'reviewer',finance:true,permissions:['approval_level1']};
 const flow={id:'f',name:'Finance'},nodes=f.snapshotNodes([{approver_id:'reviewer'}],[a],operator.id);
 const task=f.submit(i,'collect',collect,operator,flow,nodes,now);
 assert.equal(i.resolution.upgrade.payment,null);
 const payload={expected_finance_id:task.id,expected_level:1,decision:'approve'};
 code(()=>f.decide(i,payload,{...operator,finance:true,permissions:['approval_level1']},now),'UPGRADE_FORBIDDEN');
 f.decide(i,payload,a,now);assert.equal(i.resolution.upgrade.payment.amount_minor,343500);assert.equal(task.status,'approved');
 code(()=>f.decide(i,payload,a,now),'UPGRADE_INVALID_STATE');
});
test('withdrawal preserves history, releases pending and permits resubmission without altering balances',()=>{
 const f=require('../finance-approval'),i=item();
 const a={id:'reviewer',finance:true,permissions:['approval_level1']};
 const flow={id:'f',name:'Finance'},nodes=f.snapshotNodes([{approver_id:'reviewer'}],[a],operator.id);
 const task=f.submit(i,'collect',collect,operator,flow,nodes,now);
 const payload={expected_finance_id:task.id,expected_level:1,comment:'Mistaken reference'};
 code(()=>f.withdraw(i,payload,finance,now),'UPGRADE_FORBIDDEN');
 f.withdraw(i,payload,operator,now);assert.equal(task.status,'withdrawn');assert.equal(i.resolution.upgrade.payment,null);
 const next=f.submit(i,'collect',collect,operator,flow,nodes,now);assert.notEqual(next.id,task.id);
 assert.equal(i.resolution.upgrade.finance_approval_history[0].withdrawal.reason,'Mistaken reference');
});

test('damaged packaging stock-in plan is country-bound, inspection-bound and snapshots actual warehouse',()=>{
 const box=require('../box-stockin'),it={sku_code:'G831',return_reason:'彩盒损坏',quantity:2,process_progress:'pending'},wh={id:'wh',code:'actual123',label_en:'Damaged warehouse',category:'damaged_warehouse_ID',enabled:true},input={quality_confirmed:true,quality_note:'Functional; accessories complete'};
 const b=box.build(it,'ID',wh,input);assert.equal(b.warehouse_code,'actual123');assert.equal(b.quantity,2);assert.equal(b.receipt,null);
 code(()=>box.build(it,'MY',wh,input),'BOX_WAREHOUSE');
 code(()=>box.build(it,'ID',{...wh,enabled:false},input),'BOX_WAREHOUSE');
 code(()=>box.build({...it,return_reason:'硬件故障'},'ID',wh,input),'BOX_INELIGIBLE');
 code(()=>box.build({...it,process_progress:'completed'},'ID',wh,input),'BOX_INELIGIBLE');
 code(()=>box.build(it,'ID',wh,{...input,quality_confirmed:false}),'BOX_QUALITY');
});
test('stock-in completion requires approved plan, authorized actor, exact quantity, warehouse and actual posted receipt',()=>{
 const box=require('../box-stockin'),it={sku_code:'G831',return_reason:'box_damage',quantity:2,process_progress:'pending'},wh={code:'actual123',label_en:'Damaged warehouse',category:'damaged_warehouse_ID',enabled:true};
 it.resolution={type:box.TYPE,status:'pending',resolution_id:'r1',execution_status:'not_started',box_stockin:box.build(it,'ID',wh,{quality_confirmed:true,quality_note:'OK'})};
 const actor={id:'warehouse',name:'Warehouse',stockin:true},payload={expected_resolution_id:'r1',warehouse_code:'actual123',quantity:2,reference:'IN123',line_reference:'1',stockin_date:'2026-12-15',verified:true};
 code(()=>box.complete(it,payload,actor,now),'BOX_STATE');it.resolution.status='approved';
 code(()=>box.complete(it,payload,{id:'operator',stockin:false},now),'UPGRADE_FORBIDDEN');
 code(()=>box.complete(it,{...payload,quantity:1},actor,now),'BOX_QUANTITY');
 code(()=>box.complete(it,{...payload,verified:false},actor,now),'BOX_VERIFY');
 code(()=>box.complete(it,{...payload,expected_resolution_id:'stale'},actor,now),'BOX_STATE');
 assert.equal(box.complete(it,payload,actor,now).source,'manual_bigseller_confirmation');assert.equal(it.process_progress,'completed');assert.equal(it.return_stockin_date,'2026-12-15');
 code(()=>box.complete(it,payload,actor,now),'BOX_STATE');
});
test('return terminal approval preserves normal ERP completion but cannot auto-complete damaged packaging',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),boxStockin=require('../box-stockin');
 const s=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8'),a=s.indexOf('const APPROVAL_LEGACY_STATUS_TO_PROCESS ='),b=s.indexOf("app.post('/api/records/:id/approval'",a);
 const ctx={boxStockin};vm.runInNewContext(s.slice(a,b)+'\nthis.transition=applyApprovalTransition;',ctx);
 const rec={current_approval_level:1,approver_level1_id:'reviewer',items:[{return_reason:'可二次销售',process_type:'erp',process_progress:'pending'},{return_reason:'彩盒损坏',process_type:'erp',process_progress:'pending'},{return_reason:'硬件故障',process_type:'rma',process_progress:'pending'}]};
 const result=ctx.transition(rec,{action:'approve',expected_level:1,return_date:'2026-12-15'},'reviewer');
 assert.equal(result.record.status,'审批通过');assert.equal(result.record.items[0].process_progress,'completed');assert.equal(result.record.items[1].process_progress,'pending');assert.equal(result.record.items[2].process_progress,'pending');
});
test('new stock-in locale keys and permission labels align in all three languages',()=>{
 const fs=require('node:fs'),path=require('node:path'),load=l=>JSON.parse(fs.readFileSync(path.join(__dirname,'..','locales',l+'.json'),'utf8')),zh=load('zh-CN');
 for(const lang of ['en-US','id-ID']){const d=load(lang);assert.deepEqual(Object.keys(d.boxStockin).sort(),Object.keys(zh.boxStockin).sort());assert.deepEqual(Object.keys(d.boxStockin.errors).sort(),Object.keys(zh.boxStockin.errors).sort());assert.ok(d.perm.resolutionStockinConfirm.label);assert.ok(d.resolutionType.damaged_packaging_stockin);}
});

test('factory repair plans snapshot SKU, quantity, country and factory; invalid plans are rejected',()=>{
 const repair=require('../factory-repair'),it={sku_code:'G831',quantity:2,process_progress:'pending'},input={factory:'Factory A',plan_note:'Repair, then return'};
 const b=repair.build(it,'ID','factory_repair_return_warehouse',input);
 assert.equal(b.stage,'dispatch');assert.equal(b.quantity,2);assert.equal(b.factory,'Factory A');assert.equal(b.events.length,0);
 code(()=>repair.build(it,'XX','factory_repair_return_warehouse',input),'REPAIR_COUNTRY');
 code(()=>repair.build({...it,quantity:0},'ID','factory_repair_return_warehouse',input),'REPAIR_QUANTITY');
 code(()=>repair.build({...it,process_progress:'completed'},'ID','factory_repair_return_warehouse',input),'REPAIR_STATE');
 code(()=>repair.build(it,'ID','factory_repair_return_warehouse',{factory:''}),'REPAIR_REQUIRED');
 assert.equal(repair.managed({type:'factory_repair_return_warehouse'}),false);
});
test('repair workflow blocks stale actions, failed repair, duplicate reports, wrong quantity and unauthorized stock-in',()=>{
 const repair=require('../factory-repair'),it={sku_code:'G831',quantity:2,process_progress:'pending'},type='factory_repair_return_warehouse';
 it.resolution={type,status:'approved',resolution_id:'r1',execution_status:'not_started',repair:repair.build(it,'ID',type,{factory:'A',plan_note:'Repair'})};
 const b=it.resolution.repair,operator={id:'op',edit:true},warehouse={id:'stock',stockin:true};
 const p=(stage,count,extra={})=>({expected_resolution_id:'r1',expected_stage:stage,expected_event_count:count,reference:'R-'+count,date:'2026-12-15',quantity:2,note:'Actual report',result:'repaired',verified:true,quality_passed:true,warehouse:'WH-1',line_reference:'1',...extra});
 code(()=>repair.advance(it,p('stockin',0),warehouse,now),'REPAIR_STATE');
 repair.advance(it,p('dispatch',0),operator,now);
 code(()=>repair.advance(it,p('factory_receive',0),operator,now),'REPAIR_STATE');
 repair.advance(it,p('factory_receive',1),operator,now);
 repair.advance(it,p('repair_result',2,{result:'not_repaired'}),operator,now);
 assert.equal(b.stage,'repair_blocked');assert.equal(it.process_progress,'processing');
 code(()=>repair.advance(it,p('return_dispatch',3),operator,now),'REPAIR_STATE');
 code(()=>repair.advance(it,p('repair_blocked',3,{reference:'r-2'}),operator,now),'REPAIR_REPORT_DUPLICATE');
 repair.advance(it,p('repair_blocked',3),operator,now);repair.advance(it,p('return_dispatch',4),operator,now);
 code(()=>repair.advance(it,p('receive_return',5),operator,now),'UPGRADE_FORBIDDEN');
 code(()=>repair.advance(it,p('receive_return',5,{quality_passed:false}),warehouse,now),'REPAIR_VERIFY');
 repair.advance(it,p('receive_return',5),warehouse,now);
 code(()=>repair.advance(it,p('stockin',6,{quantity:1}),warehouse,now),'REPAIR_QUANTITY');
 repair.advance(it,p('stockin',6),warehouse,now);
 assert.equal(b.stage,'completed');assert.equal(it.return_stockin_date,'2026-12-15');assert.equal(it.process_progress,'completed');assert.equal(b.events.length,7);
 code(()=>repair.advance(it,p('stockin',6),warehouse,now),'REPAIR_STATE');
});
test('repair language keys and states match across all three locales',()=>{
 const fs=require('node:fs'),path=require('node:path'),load=l=>JSON.parse(fs.readFileSync(path.join(__dirname,'..','locales',l+'.json'),'utf8')).repair;
 const keys=o=>Object.entries(o).flatMap(([k,v])=>typeof v==='object'?keys(v).map(s=>k+'.'+s):[k]).sort();
 for(const lang of ['en-US','id-ID'])assert.deepEqual(keys(load(lang)),keys(load('zh-CN')));
});

test('finance action requires exact latest task and payment snapshot including explicit null',()=>{
 const {checkActionVersion}=require('../finance-approval');
 const u=item().resolution.upgrade;checkActionVersion(u,{expected_finance_id:null,expected_payment_confirmed_at:null});
 code(()=>checkActionVersion(u,{}),'UPGRADE_FINANCE_STALE');
 u.finance_approval={id:'f1',status:'withdrawn'};
 code(()=>checkActionVersion(u,{expected_finance_id:null,expected_payment_confirmed_at:null}),'UPGRADE_FINANCE_STALE');
 checkActionVersion(u,{expected_finance_id:'f1',expected_payment_confirmed_at:null});
 u.payment={confirmed_at:now};
 code(()=>checkActionVersion(u,{expected_finance_id:'f1',expected_payment_confirmed_at:null}),'UPGRADE_FINANCE_STALE');
 checkActionVersion(u,{expected_finance_id:'f1',expected_payment_confirmed_at:now});
});
test('financial receipt and amount reject non-scalar and control characters',()=>{
 for(const amount of [[],['343500'],{amount:343500},null])code(()=>minor(amount,0),'UPGRADE_INVALID_AMOUNT');
 for(const reference of [12345,{},['TX-1'],'TX\n001','TX\t001']){const i=item();code(()=>advanceUpgrade(i,'collect',{...collect,reference},finance,now),'UPGRADE_REQUIRED_FIELD');assert.equal(i.resolution.upgrade.payment,null);}
});
