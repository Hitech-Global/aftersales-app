'use strict';
// Finance-only, read-only evidence. Never writes a case, posts a loss, or
// substitutes current WAC, the return warehouse, or the aftersales date.
const {createOrderIdentity}=require('./psi-order-identity');
const {createPsiOrderDateReader}=require('./psi-order-date-reader');
const {createPsiRestCaller}=require('./psi-rest-caller');
const {createPsiCostReader}=require('./psi-cost-reader');
const LOCATIONS=Object.freeze({
 ID:Object.freeze({country:'印度尼西亚',warehouse:'Bekasi Warehouse',currency:'IDR'}),
 MY:Object.freeze({country:'马来西亚',warehouse:'至速仓',currency:'MYR'}),
 TH:Object.freeze({country:'泰国',warehouse:'至速仓',currency:'THB'})
});
const text=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
// Production role permissions may be a JSON-encoded array (legacy TEXT column).
function canPreview(role,permissions){
 if(typeof permissions==='string'){
  try{permissions=JSON.parse(permissions)}catch(_){return false}
 }
 return Array.isArray(permissions)&&permissions.every(p=>typeof p==='string')&&permissions.includes('record_view')&&(role==='role_admin'||permissions.includes('resolution_finance_confirm'));
}
function quantityOf(v){
 if(typeof v==='string'&&/^[1-9]\d{0,8}$/.test(v))v=Number(v);
 return Number.isSafeInteger(v)&&v>0&&v<=999999999?v:null;
}
function multiplyDecimal(value,qty){
 if(typeof value!=='string'||!/^\d{1,24}(?:\.\d{1,18})?$/.test(value)||quantityOf(qty)===null)throw Error('INVALID_COST_AMOUNT');
 const [whole,frac='']=value.split('.');
 const raw=(BigInt(whole+frac)*BigInt(qty)).toString().padStart(frac.length+1,'0');
 return frac.length?raw.slice(0,-frac.length)+'.'+raw.slice(-frac.length):raw;
}
function createOriginalCostPreview({identity,dateReader,costReader}={}){
 if(typeof identity?.resolve!=='function'||typeof dateReader?.readOrderDate!=='function'||typeof costReader?.readApplicable!=='function')throw Error('INVALID_COST_PREVIEW_CONFIG');
 return async function preview(record,item){
  const location=Object.hasOwn(LOCATIONS,record?.country)?LOCATIONS[record.country]:null;
  const base={source:'PSI_REST',basis:'original_order_date_wac',warehouse:location?.warehouse??null,order_date:null,quantity:quantityOf(item?.quantity),cost:null};
  const review=(reason,extra={})=>({...base,...extra,status:'review_required',reason});
  if(!location)return review('COUNTRY_MAPPING_REQUIRED');
  if(base.quantity===null)return review('QUANTITY_REQUIRED');
  const resolved=identity.resolve(record,item);
  if(resolved?.status!=='ready')return review(resolved?.reason||'ORDER_IDENTITY_REQUIRED');
  const d=await dateReader.readOrderDate(resolved.args);
  if(d?.status!=='matched'||!day(d.order_date)){
   return review(({missing:'ORDER_DATE_MISSING',ambiguous:'ORDER_DATE_AMBIGUOUS',unavailable:'ORDER_DATE_UNAVAILABLE',review:'ORDER_DATE_REVIEW'})[d?.status]||'ORDER_DATE_REVIEW');
  }
  const order_date=d.order_date;
  let result;
  try{
   result=await costReader.readApplicable({sku_code:resolved.args.sku_code,brand:resolved.args.brand,country:location.country,warehouse:location.warehouse,as_of_date:order_date});
  }catch(_){return review('WAC_UNAVAILABLE',{order_date})}
  if(result?.status==='missing')return review('NO_APPLICABLE_RECORD',{order_date});
  if(result?.status==='review_required')return review(['HISTORY_LIMIT','INVALID_EFFECTIVE_PERIOD','OVERLAPPING_RECORDS','INCOMPLETE_COST'].includes(result.reason)?result.reason:'WAC_REVIEW',{order_date});
  const c=result?.cost;
  if(result?.status!=='matched'||!c||c.local_currency!==location.currency)return review(c&&c.local_currency!==location.currency?'CURRENCY_REVIEW':'WAC_REVIEW',{order_date});
  let subtotal;
  try{subtotal=multiplyDecimal(c.new_avg_cost,base.quantity)}catch(_){return review('INCOMPLETE_COST',{order_date})}
  return {...base,order_date,status:'matched',reason:null,cost:{unit_wac:c.new_avg_cost,subtotal,currency:c.local_currency,wac_history_id:c.wac_history_id,effective_start_date:c.effective_start_date,effective_end_date:c.effective_end_date,effective_end_exclusive:c.effective_end_exclusive}};
 };
}
function createOriginalCostRuntime({env=process.env,readRecord,makeDateReader=createPsiOrderDateReader,makeRestCaller=createPsiRestCaller,makeCostReader=createPsiCostReader}={}){
 const disabled=Object.freeze({enabled:false,mount(){},capability:()=>false});
 if(env.PSI_ORIGINAL_COST_ENABLED!=='1'||env.PSI_ORDER_DATE_ENABLED!=='1'||typeof readRecord!=='function')return disabled;
 let preview;
 try{
  const refs=JSON.parse(env.PSI_ORDER_DATE_SHOP_REFERENCES||'null');
  if(!Array.isArray(refs)||!refs.length||!env.PSI_ORIGINAL_COST_TOKEN||env.PSI_ORIGINAL_COST_TOKEN===env.PSI_ORDER_DATE_TOKEN||env.PSI_ORIGINAL_COST_TOKEN===env.PSI_CATALOG_MCP_TOKEN)return disabled;
  const identity=createOrderIdentity({references:refs});
  const dateReader=makeDateReader({endpoint:env.PSI_ORDER_DATE_REST_ENDPOINT,token:env.PSI_ORDER_DATE_TOKEN});
  const caller=makeRestCaller({endpoint:env.PSI_ORIGINAL_COST_REST_ENDPOINT,token:env.PSI_ORIGINAL_COST_TOKEN});
  const costReader=makeCostReader({source:'PSI_REST',callTool:req=>{
   if(req.name!=='get_applicable_wac')throw Error('WAC_ONLY');
   return caller(req);
  }});
  preview=createOriginalCostPreview({identity,dateReader,costReader});
 }catch(_){return disabled}
 let pending=0;
 const error=(res,status,code)=>res.status(status).json({error:{code}});
 async function handle(req,res){
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(!req.currentUserId)return error(res,401,'UNAUTHENTICATED');
  if(!canPreview(req.currentUserRole,req.currentUserPermissions))return error(res,403,'FORBIDDEN');
  const b=req.body;
  if(!text(req.params.id)||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).sort().join(',')!=='expected_revision,item_index'||!Number.isSafeInteger(b.item_index)||b.item_index<0||!text(b.expected_revision))return error(res,400,'INVALID_INPUT');
  if(pending>=4){res.set('Retry-After','1');return error(res,503,'PSI_BUSY')}
  pending++;
  try{
   const r=await readRecord(req.params.id);
   if(!r)return error(res,404,'RECORD_NOT_FOUND');
   if(r.record_revision!==b.expected_revision)return error(res,409,'RECORD_CHANGED');
   const item=Array.isArray(r.items)&&r.items[b.item_index];
   if(!item)return error(res,404,'ITEM_NOT_FOUND');
   const result=await preview(r,item);
   const latest=await readRecord(req.params.id);
   if(!latest||latest.record_revision!==b.expected_revision)return error(res,409,'RECORD_CHANGED');
   return res.json({data:{...result,item_index:b.item_index,record_revision:b.expected_revision}});
  }catch(_){return error(res,503,'PSI_ORIGINAL_COST_UNAVAILABLE')}finally{pending--}
 }
 return Object.freeze({enabled:true,capability:canPreview,mount(app){app.post('/api/records/:id/original-cost-preview',handle)}});
}
module.exports={createOriginalCostRuntime,createOriginalCostPreview,multiplyDecimal,canPreview};
