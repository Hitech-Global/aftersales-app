'use strict';
const {fail,businessDate}=require('./warranty-upgrade');
const TYPE='damaged_packaging_stockin';
const isBox=r=>r?.type===TYPE;
const reasons=new Set(['彩盒损坏','box_damage','color_box','damaged packaging','box damaged','kemasan rusak','box rusak']);
const isBoxItem=i=>reasons.has(String(i?.return_reason||'').trim().toLowerCase());
function required(v,max=160){const s=String(v??'').trim();if(!s||s.length>max)fail('BOX_REQUIRED');return s;}
function build(item,country,warehouse,input){
 if(!isBoxItem(item)||item.process_progress==='completed'||item.process_status==='已处理')fail('BOX_INELIGIBLE',409);
 if(!['ID','MY','TH','SG'].includes(country)||!warehouse||warehouse.category!=='damaged_warehouse_'+country||warehouse.enabled!==true)fail('BOX_WAREHOUSE');
 if(input?.quality_confirmed!==true)fail('BOX_QUALITY');
 const quantity=Number(item.quantity);if(!Number.isSafeInteger(quantity)||quantity<1)fail('BOX_QUANTITY');
 return {country,warehouse_code:required(warehouse.code),warehouse_name:required(warehouse.label_en||warehouse.label_zh||warehouse.label_id||warehouse.code),sku:required(item.sku_code),quantity,quality_confirmed:true,quality_note:required(input.quality_note,500),receipt:null};
}
function complete(item,input,actor,now){
 const r=item?.resolution,b=r?.box_stockin;
 if(!isBox(r)||r.status!=='approved'||r.execution_status==='completed'||!b||b.receipt||input.expected_resolution_id!==r.resolution_id)fail('BOX_STATE',409);
 if(!actor.stockin)fail('UPGRADE_FORBIDDEN',403);
 if(!Number.isSafeInteger(input.quantity)||input.quantity!==b.quantity)fail('BOX_QUANTITY');
 if(input.warehouse_code!==b.warehouse_code)fail('BOX_WAREHOUSE');
 if(input.verified!==true)fail('BOX_VERIFY');
 const receipt={reference:required(input.reference),line_reference:required(input.line_reference),quantity:b.quantity,warehouse_code:b.warehouse_code,stockin_date:businessDate(input.stockin_date,b.country,now),confirmed_by:actor.id,confirmed_by_name:actor.name||actor.id,confirmed_at:now,source:'manual_bigseller_confirmation'};
 b.receipt=receipt;r.execution_status='completed';r.completed_at=now;r.execution_history=Array.isArray(r.execution_history)?r.execution_history:[];r.execution_history.push({stage:'stockin_confirm',operator_id:actor.id,operator_name:actor.name||actor.id,timestamp:now});
 item.process_progress='completed';item.process_status='已处理';item.process_completed_date=now;item.process_status_updated_at=now;item.return_stockin_date=receipt.stockin_date;
 return receipt;
}
module.exports={TYPE,isBox,isBoxItem,build,complete};
