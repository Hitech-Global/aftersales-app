'use strict';
const {fail,businessDate}=require('./warranty-upgrade');
const TYPES=new Set(['factory_repair_return_warehouse','factory_repair_customer_replacement']);
const managed=r=>TYPES.has(r?.type)&&!!r.repair;
function required(value,max=160){const s=String(value??'').trim();if(!s||s.length>max)fail('REPAIR_REQUIRED');return s;}
function build(item,country,type,input){
 if(!TYPES.has(type)||item.process_progress==='completed'||item.process_status==='已处理')fail('REPAIR_STATE',409);
 if(!['ID','MY','TH','SG'].includes(country))fail('REPAIR_COUNTRY');
 const quantity=Number(item.quantity);
 if(!Number.isSafeInteger(quantity)||quantity<1)fail('REPAIR_QUANTITY');
 return {country,sku:required(item.sku_code),quantity,factory:required(input?.factory),plan_note:required(input?.plan_note,500),stage:'dispatch',events:[],receipt:null};
}
function advance(item,input,actor,now){
 const r=item?.resolution,b=r?.repair;
 if(!managed(r)||r.status!=='approved'||r.execution_status==='completed'||input.expected_resolution_id!==r.resolution_id||input.expected_stage!==b.stage||input.expected_event_count!==b.events.length)fail('REPAIR_STATE',409);
 const stage=b.stage,stock=stage==='receive_return'||stage==='stockin';
 if(stock?!actor.stockin:!actor.edit)fail('UPGRADE_FORBIDDEN',403);
 const date=businessDate(input.date,b.country,now),prev=b.events.at(-1);
 if(prev&&date<prev.date)fail('REPAIR_DATE');
 const event={stage,date,reference:required(input.reference),operator_id:actor.id,operator_name:actor.name||actor.id,timestamp:now};
 if(input.quantity!==b.quantity)fail('REPAIR_QUANTITY');
 let next;
 switch(stage){
 case 'dispatch':next='factory_receive';break;
 case 'factory_receive':next='repair_result';break;
 case 'repair_result':
 case 'repair_blocked':
   if(b.events.some(e=>['repair_result','repair_blocked'].includes(e.stage)&&e.reference.toLowerCase()===event.reference.toLowerCase()))fail('REPAIR_REPORT_DUPLICATE',409);
   if(!['repaired','same_sku_replaced','not_repaired'].includes(input.result))fail('REPAIR_RESULT');
   event.result=input.result;event.note=required(input.note,500);
   next=input.result==='not_repaired'?'repair_blocked':'return_dispatch';break;
 case 'return_dispatch':next='receive_return';break;
 case 'receive_return':
   if(input.verified!==true||input.quality_passed!==true)fail('REPAIR_VERIFY');
   event.quality_passed=true;event.note=required(input.note,500);
   next=r.type==='factory_repair_return_warehouse'?'stockin':'customer_dispatch';break;
 case 'stockin':
 case 'customer_dispatch':
   if(input.verified!==true)fail('REPAIR_VERIFY');
   event.warehouse=required(input.warehouse);event.line_reference=required(input.line_reference);
   event.quantity=b.quantity;
   b.receipt={...event,source:stage==='stockin'?'manual_bigseller_confirmation':'manual_customer_dispatch_confirmation'};
   next='completed';break;
 default:fail('REPAIR_STATE',409);
 }
 b.events.push(event);b.stage=next;
 r.execution_history=Array.isArray(r.execution_history)?r.execution_history:[];
 r.execution_history.push({stage:'repair_'+stage,operator_id:actor.id,operator_name:actor.name||actor.id,timestamp:now});
 r.execution_status=next==='completed'?'completed':'in_progress';
 item.process_progress=next==='completed'?'completed':'processing';item.process_status=next==='completed'?'已处理':'处理中';item.process_status_updated_at=now;
 if(next==='completed'){r.completed_at=now;item.process_completed_date=now;if(stage==='stockin')item.return_stockin_date=date;}
 return event;
}
module.exports={TYPES,managed,build,advance};
