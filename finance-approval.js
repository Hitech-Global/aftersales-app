'use strict';
const {randomUUID}=require('node:crypto');
const warranty=require('./warranty-upgrade');
const {fail,advanceUpgrade,isUpgrade}=warranty;
const clone=x=>JSON.parse(JSON.stringify(x));
const pending=u=>u?.finance_approval?.status==='pending';
const allowed=a=>a&&a.finance&&a.id;
// Both identifiers must be explicit. A rejected/withdrawn/reversed attempt is still a new version.
function checkActionVersion(u,input){
 if(!Object.prototype.hasOwnProperty.call(input,'expected_finance_id')||!Object.prototype.hasOwnProperty.call(input,'expected_payment_confirmed_at')||input.expected_finance_id!==(u.finance_approval?.id??null)||input.expected_payment_confirmed_at!==(u.payment?.confirmed_at??null))fail('UPGRADE_FINANCE_STALE',409);
}
function eligible(actor,node){return !!(allowed(actor)&&actor.id===node.approver_id&&(actor.permissions||[]).includes(node.permission));}
function snapshotNodes(nodes,actors,submitter){
 if(!Array.isArray(nodes)||nodes.length<1||nodes.length>3)fail('UPGRADE_FINANCE_FLOW_INVALID');
 const used=new Set();
 return nodes.map((n,i)=>{
  if(!n||typeof n!=='object')fail('UPGRADE_FINANCE_FLOW_INVALID');
  const permission=n.permission||'approval_level'+(i+1);
  if(!['approval_level1','approval_level2','approval_level3'].includes(permission))fail('UPGRADE_FINANCE_FLOW_INVALID');
  const options=[n.approver_id,n.backup_approver_id].filter(Boolean);
  const person=options.map(id=>actors.find(a=>a.id===id)).find(a=>allowed(a)&&a.id!==submitter&&!used.has(a.id)&&(a.permissions||[]).includes(permission));
  if(!person)fail('UPGRADE_FINANCE_FLOW_INVALID');
  used.add(person.id);
  return {level:i+1,permission,approver_id:person.id,approver_name:person.name||person.id,title:String(n.title||'').slice(0,100)};
 });
}
function submit(item,action,input,actor,flow,approvers,now){
 const r=item?.resolution,u=r?.upgrade;
 if(!isUpgrade(r)||r.status!=='approved'||r.execution_status==='completed'||!u||pending(u))fail('UPGRADE_INVALID_STATE',409);
 if(!actor.edit&&!actor.finance)fail('UPGRADE_FORBIDDEN',403);
 if(action==='reverse_payment'&&!actor.finance)fail('UPGRADE_FORBIDDEN',403);
 if(!['collect','reverse_payment'].includes(action)||!flow||!approvers?.length)fail('UPGRADE_FINANCE_FLOW_INVALID');
 // Validate exact amount/date/state using the same execution function on a disposable copy.
 const copy=clone(item);
 advanceUpgrade(copy,action,input,{...actor,finance:true},now);
 const request=action==='collect'?{amount:String(input.amount),reference:copy.resolution.upgrade.payment.reference,received_date:copy.resolution.upgrade.payment.received_date}:{expected_payment_reference:u.payment.reference,expected_payment_confirmed_at:u.payment.confirmed_at,reason:copy.resolution.upgrade.payment_history.at(-1).reason};
 if(u.finance_approval){u.finance_approval_history=Array.isArray(u.finance_approval_history)?u.finance_approval_history:[];u.finance_approval_history.push(u.finance_approval);}
 u.finance_approval={id:randomUUID(),type:action,status:'pending',flow_id:flow.id,flow_name:flow.name,approvers,current_level:1,request,submitted_by:actor.id,submitted_by_name:actor.name||actor.id,submitted_at:now,history:[],cc_users:flow.cc_users||[]};
 return u.finance_approval;
}
function decide(item,input,actor,now){
 const r=item?.resolution,u=r?.upgrade,f=u?.finance_approval;
 if(!isUpgrade(r)||r.status!=='approved'||r.execution_status==='completed'||!pending(u)||input.expected_finance_id!==f.id||input.expected_level!==f.current_level)fail('UPGRADE_INVALID_STATE',409);
 const node=f.approvers.find(a=>a.level===f.current_level);
 if(!node||!eligible(actor,node)||actor.id===f.submitted_by)fail('UPGRADE_FORBIDDEN',403);
 const action=input.decision,comment=String(input.comment||'').trim();
 if(!['approve','reject'].includes(action)||comment.length>500||(action==='reject'&&!comment))fail('UPGRADE_FINANCE_COMMENT');
 f.history.push({level:f.current_level,action,operator_id:actor.id,operator_name:actor.name||actor.id,comment,timestamp:now});
 if(action==='reject'){f.status='rejected';f.current_level=0;f.decided_at=now;return f;}
 if(f.current_level<f.approvers.length){f.current_level++;return f;}
 // Only terminal approval mutates the actual payment; this is executed inside the locked DB transaction.
 advanceUpgrade(item,f.type,f.request,actor,now);
 f.status='approved';f.current_level=0;f.decided_at=now;return f;
}
function withdraw(item,input,actor,now){
 const r=item?.resolution,u=r?.upgrade,f=u?.finance_approval;
 if(!isUpgrade(r)||r.status!=='approved'||r.execution_status==='completed'||!pending(u)||input.expected_finance_id!==f.id||input.expected_level!==f.current_level)fail('UPGRADE_INVALID_STATE',409);
 if(actor.id!==f.submitted_by&&!(actor.finance&&(actor.permissions||[]).includes('system_config')))fail('UPGRADE_FORBIDDEN',403);
 const reason=String(input.comment||'').trim();if(!reason||reason.length>500)fail('UPGRADE_FINANCE_COMMENT');
 f.status='withdrawn';f.current_level=0;f.decided_at=now;f.withdrawal={reason,operator_id:actor.id,operator_name:actor.name||actor.id,timestamp:now};
 return f;
}
module.exports={pending,snapshotNodes,submit,decide,withdraw,checkActionVersion};
