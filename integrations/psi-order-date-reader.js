'use strict';
const valid=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&v!=='*'&&!/[\x00-\x1f\x7f]/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const keys=['order_no','sku_code','brand','country','platform','platform_store'];
function createPsiOrderDateReader({endpoint,token,fetchImpl=fetch,timeoutMs=4000,allowLoopback=false}={}){
 const u=new URL(endpoint);
 const loopback=allowLoopback===true&&u.protocol==='http:'&&u.hostname==='127.0.0.1';
 if((u.protocol!=='https:'&&!loopback)||u.username||u.password||u.search||u.hash||u.pathname!=='/api/integrations/v1'||typeof token!=='string'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token)||!Number.isInteger(timeoutMs)||timeoutMs<500||timeoutMs>10000)throw Error('PSI_ORDER_DATE_INVALID_CONFIG');
 let pending=0;
 const result=(status,order_date=null)=>({status,order_date,source:'PSI_REST'});
 return Object.freeze({
  async readOrderDate(input){
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k))||!keys.every(k=>valid(input[k])))return result('review');
   if(pending>=4)return result('unavailable');
   pending++;
   try{
    const r=await fetchImpl(new URL(u.href+'/sales/order-date'),{method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(keys.map(k=>[k,input[k]]))),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
    if(!r.ok)return result('unavailable');
    const d=(await r.json())?.data;
    if(!d||d.basis!=='original_order_date'||!['matched','missing','ambiguous'].includes(d.status))return result('review');
    if(d.status==='matched')return day(d.order_date)?result('matched',d.order_date):result('review');
    return d.order_date===null?result(d.status):result('review');
   }catch(_){return result('unavailable')}finally{pending--}
  }
 });
}
module.exports={createPsiOrderDateReader};
