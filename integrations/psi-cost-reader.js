'use strict';
// Server-only evidence adapter. Does not change RMA execution, approvals, finance
// posting, inventory, or compute WAC locally.
const ERROR=(code)=>Object.assign(new Error(code),{code});
function required(v,max=150){if(typeof v!=='string'||!v.length||v!==v.trim()||v.length>max||v==='*')throw ERROR('PSI_INVALID_INPUT');return v}
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}/.test(v))return false;const d=Date.parse(v.slice(0,10)+'T00:00:00Z');return Number.isFinite(d)&&new Date(d).toISOString().slice(0,10)===v.slice(0,10)}
function createPsiCostReader({callTool,source='PSI_MCP'}={}){
 if(!['PSI_MCP','PSI_REST'].includes(source))throw Error('PSI_COST_CONFIG');
 if(typeof callTool!=='function')throw new TypeError('MCP callTool required');
 return Object.freeze({
  // This is a dated source record, not a financial posting or loss calculation.
  async readApplicable({sku_code,brand,country,warehouse,as_of_date}={}){
   const key={sku_code:required(sku_code),brand:required(brand),country:required(country),warehouse:required(warehouse)};
   if(typeof as_of_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(as_of_date)||!date(as_of_date))throw ERROR('PSI_INVALID_INPUT');
   const input={...key,as_of_date};
   let result;
   try{result=await callTool({name:'get_applicable_wac',arguments:input})}catch(_){throw ERROR('PSI_UNAVAILABLE')}
   if(result?.isError)throw ERROR('PSI_COST_QUERY_REJECTED');
   const data=result?.structuredContent?.data;
   const matches=r=>r&&r.sku_code===key.sku_code&&r.country===key.country&&r.warehouse===key.warehouse&&typeof r.brand==='string'&&r.brand.toLowerCase()===key.brand.toLowerCase();
   if(!matches(data)||data.as_of_date!==as_of_date||data.basis!=='confirmed_exact_location_effective_period')throw ERROR('PSI_INVALID_RESPONSE');
   const base={...input,source,basis:data.basis};
   if(data.status==='missing'||data.status==='review_required'){
    const valid=data.status==='missing'?['NO_APPLICABLE_RECORD']:['HISTORY_LIMIT','INVALID_EFFECTIVE_PERIOD','OVERLAPPING_RECORDS','INCOMPLETE_COST'];
    if(data.cost!==null||!valid.includes(data.reason))throw ERROR('PSI_INVALID_RESPONSE');
    return Object.freeze({...base,status:data.status,reason:data.reason,cost:null});
   }
   const r=data.cost,day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&date(v);
   if(data.status!=='matched'||data.reason!==null||!matches(r)||typeof r.wac_history_id!=='string'||!r.wac_history_id||r.wac_history_id.length>150||
      typeof r.new_avg_cost!=='string'||!/^\d{1,24}(?:\.\d{1,18})?$/.test(r.new_avg_cost)||typeof r.local_currency!=='string'||!/^[A-Z]{3}$/.test(r.local_currency)||
      !date(r.confirmed_at)||!day(r.effective_start_date)||r.confirmed_at.slice(0,10)!==r.effective_start_date||r.effective_start_date>as_of_date||
      (r.effective_end_date!==null&&(!day(r.effective_end_date)||r.effective_end_date<as_of_date||r.effective_end_exclusive!==null))||
      (r.effective_end_exclusive!==null&&(!day(r.effective_end_exclusive)||r.effective_end_exclusive<=as_of_date)))throw ERROR('PSI_INVALID_RESPONSE');
   const cost=Object.freeze({...key,wac_history_id:r.wac_history_id,new_avg_cost:r.new_avg_cost,local_currency:r.local_currency,confirmed_at:r.confirmed_at,effective_start_date:r.effective_start_date,effective_end_date:r.effective_end_date,effective_end_exclusive:r.effective_end_exclusive});
   return Object.freeze({...base,status:'matched',reason:null,cost});
  },
  async readCandidates({sku_code,brand,country,warehouse,offset=0}={}){
   if(source==='PSI_REST')throw ERROR('PSI_HISTORY_UNSUPPORTED');
   const key={sku_code:required(sku_code),brand:required(brand),country:required(country),warehouse:required(warehouse)};
   if(!Number.isInteger(offset)||offset<0||offset>5000)throw ERROR('PSI_INVALID_INPUT');
   let result;
   try{result=await callTool({name:'get_confirmed_wac_history',arguments:{...key,limit:20,offset}})}catch(_){throw ERROR('PSI_UNAVAILABLE')}
   if(result?.isError)throw ERROR('PSI_COST_QUERY_REJECTED');
   const data=result?.structuredContent?.data;
   if(!data||!Array.isArray(data.items)||data.items.length>20||typeof data.has_more!=='boolean'||(data.has_more&&data.next_offset!==null&&(!Number.isInteger(data.next_offset)||data.next_offset<=offset||data.next_offset>5000)))throw ERROR('PSI_INVALID_RESPONSE');
   const seen=new Set();
   const candidates=data.items.map(r=>{
    if(!r||r.sku_code!==key.sku_code||r.country!==key.country||r.warehouse!==key.warehouse||typeof r.brand!=='string'||r.brand.toLowerCase()!==key.brand.toLowerCase()||typeof r.wac_history_id!=='string'||!r.wac_history_id||seen.has(r.wac_history_id))throw ERROR('PSI_INVALID_RESPONSE');
    seen.add(r.wac_history_id);
    // Decimal strings are kept verbatim. No float conversion, FX or fallback cost.
    const validAmount=typeof r.new_avg_cost==='string'&&/^\d{1,24}(?:\.\d{1,18})?$/.test(r.new_avg_cost);
    const validCurrency=typeof r.local_currency==='string'&&/^[A-Z]{3}$/.test(r.local_currency);
    const validDate=date(r.confirmed_at);
    return Object.freeze({
      ...key,wac_history_id:r.wac_history_id,
      new_avg_cost:validAmount?r.new_avg_cost:null,
      local_currency:validCurrency?r.local_currency:null,
      confirmed_at:validDate?r.confirmed_at:null,
      last_inbound_date:typeof r.last_inbound_date==='string'?r.last_inbound_date:null,
      effective_end_date:typeof r.effective_end_date==='string'?r.effective_end_date:null,
      status:validAmount&&validCurrency&&validDate?'candidate':'incomplete'
    });
   });
   return Object.freeze({source:'PSI_MCP',status:candidates.length?'review_required':'missing',candidates:Object.freeze(candidates),has_more:data.has_more,next_offset:data.has_more?data.next_offset:null});
  }
 });
}
module.exports={createPsiCostReader};
