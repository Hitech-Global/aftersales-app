'use strict';
// Trusted server configuration only. No browser token, redirect, arbitrary URL,
// fallback to sleeping MCP or cost cache. Existing validators consume the same
// data contract through this transport adapter.
const operations=Object.freeze({
 get_sku_detail:{path:'skus',fields:['brand']},
 get_applicable_wac:{path:'wac/applicable',fields:['brand','country','warehouse','as_of_date']},
 get_sales_summary:{path:'sales/summary',fields:['brand','country','start','end','tab','platform','platform_store']}
});
function createPsiRestCaller({endpoint,token,fetchImpl=fetch,timeoutMs=4000,allowLoopback=false}={}){
 const url=new URL(endpoint);
 const loopback=allowLoopback===true&&url.protocol==='http:'&&url.hostname==='127.0.0.1';
 if((url.protocol!=='https:'&&!loopback)||url.username||url.password||url.search||url.hash||url.pathname!=='/api/integrations/v1'||typeof token!=='string'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token)||!Number.isInteger(timeoutMs)||timeoutMs<500||timeoutMs>10000)throw Error('PSI_REST_INVALID_CONFIG');
 let pending=0;const shared=new Map();
 async function request(target){
  if(pending>=4)throw Error('PSI_BUSY');
  pending++;
  try{
   const r=await fetchImpl(target,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
   if(!r.ok)throw Error('PSI_REST_REJECTED');
   const body=await r.json();
   if(!body||typeof body.data!=='object'||body.data===null||Array.isArray(body.data))throw Error('PSI_REST_INVALID_RESPONSE');
   return {structuredContent:{data:body.data}};
  }catch(_){throw Error('PSI_REST_UNAVAILABLE')}finally{pending--}
 }
 return async function callTool({name,arguments:args}={}){
  const op=Object.hasOwn(operations,name)?operations[name]:null;
  if(!op||!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>k!=='sku_code'&&!op.fields.includes(k)))throw Error('PSI_REST_INVALID_INPUT');
  const valid=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v);
  if(!valid(args.sku_code)||args.sku_code==='.'||args.sku_code==='..'||/[\\/]/.test(args.sku_code)||!valid(args.brand))throw Error('PSI_REST_INVALID_INPUT');
  const target=new URL(url.href+'/'+op.path+'/'+encodeURIComponent(args.sku_code));
  for(const k of op.fields){if(args[k]!==undefined){if(!valid(args[k]))throw Error('PSI_REST_INVALID_INPUT');target.searchParams.set(k,args[k])}}
  // Only identical catalog requests are coalesced; WAC/sales always revalidate.
  if(name!=='get_sku_detail')return request(target);
  const key=target.href;
  if(shared.has(key))return shared.get(key);
  const task=request(target).finally(()=>shared.delete(key));shared.set(key,task);return task;
 };
}
module.exports={createPsiRestCaller};
