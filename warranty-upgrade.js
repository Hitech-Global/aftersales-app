'use strict';
const TYPES=new Set(['warranty_upgrade','warranty_upgrade_topup']);
const CURRENCIES={ID:['IDR',0],MY:['MYR',2],TH:['THB',2],SG:['SGD',2]};
const isUpgrade=r=>!!r&&TYPES.has(r.type);
function fail(code,status=400){throw Object.assign(new Error(code),{code,status});}
function required(value,max=160){const s=String(value??'').trim();if(!s||s.length>max)fail('UPGRADE_REQUIRED_FIELD');return s;}
function minor(value,decimals){
  if(typeof value!=='string'&&typeof value!=='number')fail('UPGRADE_INVALID_AMOUNT');
  const s=String(value??'').trim();
  if(!/^\d+(?:\.\d+)?$/.test(s))fail('UPGRADE_INVALID_AMOUNT');
  const [whole,frac='']=s.split('.');
  if(frac.length>decimals)fail('UPGRADE_INVALID_AMOUNT');
  const n=Number(whole)*10**decimals+Number(frac.padEnd(decimals,'0')||0);
  if(!Number.isSafeInteger(n)||n<0||n>1e12)fail('UPGRADE_INVALID_AMOUNT');
  return n;
}
const ZONES={ID:'Asia/Jakarta',MY:'Asia/Kuala_Lumpur',TH:'Asia/Bangkok',SG:'Asia/Singapore'};
function localDay(now,country){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:ZONES[country],year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
  const part=k=>parts.find(p=>p.type===k).value;return part('year')+'-'+part('month')+'-'+part('day');
}
function businessDate(value,country,now){
  const s=String(value??'').trim(),d=new Date(s+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s||s>localDay(now,country))fail('UPGRADE_INVALID_DATE');
  return s;
}

function buildUpgrade(type,input,item,country,sku){
  if(!TYPES.has(type)||!input||typeof input!=='object')fail('UPGRADE_INVALID_TYPE');
  const currency=CURRENCIES[country];if(!currency)fail('UPGRADE_INVALID_COUNTRY');
  const original=required(item.sku_code), replacement=required(sku);
  if(original.toLowerCase()===replacement.toLowerCase())fail('UPGRADE_SAME_SKU');
  const qty=Number(item.quantity);
  if(!Number.isSafeInteger(qty)||qty<1||qty>100000)fail('UPGRADE_INVALID_QUANTITY');
  const old=minor(input.original_unit_price,currency[1]),next=minor(input.replacement_unit_price,currency[1]);
  if(next<=old)fail('UPGRADE_PRICE_NOT_HIGHER');
  const gross=(next-old)*qty;
  if(!Number.isSafeInteger(gross)||gross>1e12)fail('UPGRADE_INVALID_AMOUNT');
  if(!['returned','waived'].includes(input.original_disposition))fail('UPGRADE_DISPOSITION_REQUIRED');
  return {approved_original_disposition:input.original_disposition,original_sku:original,replacement_sku:replacement,quantity:qty,country,currency:currency[0],decimals:currency[1],original_unit_minor:old,replacement_unit_minor:next,difference_minor:gross,due_minor:type==='warranty_upgrade_topup'?gross:0,customer_confirmation:required(input.customer_confirmation,500),payment:null,stock:null};
}
function advanceUpgrade(item,action,input,actor,now){
  const r=item.resolution;
  if(!isUpgrade(r)||r.status!=='approved'||r.execution_status==='completed'||!r.upgrade)fail('UPGRADE_INVALID_STATE',409);
  const u=r.upgrade;
  if(action==='collect'){
    if(!actor.finance)fail('UPGRADE_FORBIDDEN',403);
    if(u.due_minor<=0||u.payment)fail('UPGRADE_INVALID_STATE',409);
    if(minor(input.amount,u.decimals)!==u.due_minor)fail('UPGRADE_AMOUNT_MISMATCH');
    if(typeof input.reference!=='string'||/[\x00-\x1f\x7f]/.test(input.reference))fail('UPGRADE_REQUIRED_FIELD');
    u.payment={amount_minor:u.due_minor,reference:required(input.reference),received_date:businessDate(input.received_date,u.country,now),confirmed_at:now,confirmed_by:actor.id,confirmed_by_name:actor.name||actor.id};
    r.execution_status='in_progress';item.process_progress='processing';item.process_status='处理中';
  }else if(action==='reverse_payment'){
    if(!actor.finance)fail('UPGRADE_FORBIDDEN',403);
    if(!u.payment||u.stock)fail('UPGRADE_INVALID_STATE',409);
    if(input.expected_payment_reference!==u.payment.reference||input.expected_payment_confirmed_at!==u.payment.confirmed_at)fail('UPGRADE_INVALID_STATE',409);
    const reason=required(input.reason,500);
    u.payment_history=Array.isArray(u.payment_history)?u.payment_history:[];
    u.payment_history.push({payment:u.payment,reason,reversed_at:now,reversed_by:actor.id,reversed_by_name:actor.name||actor.id});
    u.payment=null;r.execution_status='not_started';
    item.process_progress='processing';item.process_status='处理中';
  }else if(action==='complete'){
    if(!actor.edit)fail('UPGRADE_FORBIDDEN',403);
    if(u.due_minor>0&&(!u.payment||u.payment.amount_minor!==u.due_minor))fail('UPGRADE_PAYMENT_REQUIRED',409);
    if(input.original_disposition!==u.approved_original_disposition)fail('UPGRADE_DISPOSITION_REQUIRED');
    u.stock={outbound_reference:required(input.outbound_reference),outbound_date:businessDate(input.outbound_date,u.country,now),original_disposition:input.original_disposition,original_reference:required(input.original_reference,500),confirmed_by:actor.id,confirmed_by_name:actor.name||actor.id,confirmed_at:now};
    r.execution_status='completed';r.completed_at=now;item.process_progress='completed';item.process_status='已处理';item.process_completed_date=now;
  }else fail('UPGRADE_INVALID_ACTION');
  item.process_status_updated_at=now;
  r.execution_history=Array.isArray(r.execution_history)?r.execution_history:[];
  r.execution_history.push({stage:action,operator_id:actor.id,operator_name:actor.name||actor.id,timestamp:now});
  return item;
}
// Existing read-only/CC users retain the case state without new sensitive finance values.
function redactRecord(record,actor){
  const perms=actor.permissions||[];
  if(actor.role==='role_admin'||perms.includes('record_edit')||perms.includes('resolution_finance_confirm'))return record;
  if(!Array.isArray(record.items))return record;
  return {...record,items:record.items.map(item=>{
    const r=item?.resolution,u=r?.upgrade;
    if(!isUpgrade(r)||!u)return item;
    if((r.approvers||[]).some(a=>a.approver_id===actor.id&&perms.includes(a.permission)))return item;
    const {previous_attempts,remark,attachments,approval_history,...safe}=r;
    return {...item,resolution:{...safe,approval_history:(approval_history||[]).map(({comment,...h})=>h),upgrade:{redacted:true,original_sku:u.original_sku,replacement_sku:u.replacement_sku,quantity:u.quantity,country:u.country,currency:u.currency,requires_payment:u.due_minor>0,payment_confirmed:!!u.payment,finance_status:u.finance_approval?.status,finance_type:u.finance_approval?.type,approved_original_disposition:u.approved_original_disposition}}};
  })};
}
module.exports={TYPES,isUpgrade,minor,buildUpgrade,advanceUpgrade,fail,redactRecord,businessDate,localDay};
