'use strict';
// Explicit, one-time internal startup verification. No credentials, query keys,
// response contents, exception details, or business amounts in logs.
const {createPsiRestCaller}=require('./psi-rest-caller');
const {createPsiCaseContext}=require('./psi-case-context');
const {createPsiCostReader}=require('./psi-cost-reader');
const safeText=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
async function verifyPsiRest({env=process.env,makeCaller=createPsiRestCaller,now=Date.now,audit=r=>console.log('[PSI-REST-VERIFY] '+JSON.stringify(r))}={}){
 if(env.PSI_REST_VERIFY_ON_STARTUP!=='1')return [];
 const results=[];
 function emit(operation,status,duration_ms){const r={operation,status,duration_ms};results.push(r);audit(r)}
 let s,caller;
 try{
  if(env.PSI_CATALOG_ENABLED!=='1'||env.PSI_CATALOG_TRANSPORT!=='rest')throw Error();
  s=JSON.parse(env.PSI_REST_VERIFY_SAMPLE||'null');
  if(!s||Object.keys(s).sort().join(',')!=='as_of_date,brand,category,country,end,sku_code,start,total_qty,warehouse'||!['sku_code','brand','country','warehouse','category'].every(k=>safeText(s[k]))||!['start','end','as_of_date'].every(k=>day(s[k]))||s.start>s.end||!Number.isSafeInteger(s.total_qty))throw Error();
  caller=makeCaller({endpoint:env.PSI_CATALOG_REST_ENDPOINT,token:env.PSI_CATALOG_MCP_TOKEN});
 }catch(_){emit('configuration','invalid',0);return results}
 const reader=createPsiCostReader({callTool:caller,source:'PSI_REST'});
 const ctx=createPsiCaseContext({locations:[],source:'PSI_REST',reader,callTool:caller});
 const {sku_code,brand,country,warehouse,as_of_date,start,end}=s;
 async function probe(operation,fn){const t=now();let status='unavailable';try{status=await fn()}catch(_){}emit(operation,status,Math.max(0,now()-t))}
 await probe('catalog',async()=>{const r=await ctx.readProduct({sku_code,brand});return r.status==='matched'&&r.category===s.category?'verified':'mismatch'});
 await probe('wac',async()=>{const r=await reader.readApplicable({sku_code,brand,country,warehouse,as_of_date});return r.status==='matched'&&r.source==='PSI_REST'?'verified':r.status});
 await probe('sales',async()=>{const r=(await caller({name:'get_sales_summary',arguments:{sku_code,brand,country,start,end}}))?.structuredContent?.data;return r&&r.sku_code===sku_code&&typeof r.brand==='string'&&r.brand.toLowerCase()===brand.toLowerCase()&&r.country===country&&r.start===start&&r.end===end&&r.tab==='total'&&r.basis==='valid_order_quantity_order_date'&&Number.isSafeInteger(r.total_qty)&&r.total_qty===s.total_qty?'verified':'mismatch'});
 return results;
}
module.exports={verifyPsiRest};
