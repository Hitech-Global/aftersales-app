'use strict';
const {createOrderIdentity}=require('./psi-order-identity');
const {createPsiOrderDateReader}=require('./psi-order-date-reader');
// Finance-only, read-only preview. No arbitrary order-number proxy, no WAC
// or record writes. Network calls occur only on explicit item lookup.
function createPsiOrderDateRuntime({env=process.env,readRecord,makeReader=createPsiOrderDateReader}={}){
 const disabled=Object.freeze({enabled:false,mount(){}});
 if(env.PSI_ORDER_DATE_ENABLED!=='1')return disabled;
 let identity,reader;
 try{
  if(typeof readRecord!=='function')return disabled;
  const references=JSON.parse(env.PSI_ORDER_DATE_SHOP_REFERENCES||'null');
  if(!Array.isArray(references)||!references.length)return disabled;
  identity=createOrderIdentity({references});
  reader=makeReader({endpoint:env.PSI_ORDER_DATE_REST_ENDPOINT,token:env.PSI_ORDER_DATE_TOKEN});
 }catch(_){return disabled}
 let pending=0;
 const error=(res,status,code)=>res.status(status).json({error:{code}});
 const text=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v);
 async function preview(req,res){
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(!req.currentUserId)return error(res,401,'UNAUTHENTICATED');
  const perms=req.currentUserPermissions||[];
  if(!perms.includes('record_view')||(req.currentUserRole!=='role_admin'&&!perms.includes('resolution_finance_confirm')))return error(res,403,'FORBIDDEN');
  const body=req.body;
  if(!text(req.params.id)||!body||Array.isArray(body)||Object.keys(body).sort().join(',')!=='expected_revision,item_index'||!Number.isSafeInteger(body.item_index)||body.item_index<0||!text(body.expected_revision))return error(res,400,'INVALID_INPUT');
  if(pending>=4){res.set('Retry-After','1');return error(res,503,'PSI_BUSY')}
  pending++;
  try{
   const record=await readRecord(req.params.id);
   if(!record)return error(res,404,'RECORD_NOT_FOUND');
   if(record.record_revision!==body.expected_revision)return error(res,409,'RECORD_CHANGED');
   if(!Array.isArray(record.items)||!record.items[body.item_index])return error(res,404,'ITEM_NOT_FOUND');
   const resolved=identity.resolve(record,record.items[body.item_index]);
   if(resolved.status!=='ready')return res.json({data:{status:'review',reason:resolved.reason,order_date:null,item_index:body.item_index,record_revision:body.expected_revision}});
   const result=await reader.readOrderDate(resolved.args);
   // Never include order number, external credentials, or unverified extras.
   const latest=await readRecord(req.params.id);
   if(!latest||latest.record_revision!==body.expected_revision)return error(res,409,'RECORD_CHANGED');
   return res.json({data:{status:result.status,order_date:result.order_date,source:result.source,item_index:body.item_index,record_revision:body.expected_revision}});
  }catch(_){return error(res,503,'PSI_ORDER_DATE_UNAVAILABLE')}finally{pending--}
 }
 return Object.freeze({enabled:true,mount(app){app.post('/api/records/:id/original-sale-date',preview)}});
}
module.exports={createPsiOrderDateRuntime};
