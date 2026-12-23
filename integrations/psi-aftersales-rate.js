'use strict';
const COUNTRIES=Object.freeze({ID:'印度尼西亚',MY:'马来西亚',TH:'泰国',SG:'新加坡'});
const BRANDS=Object.freeze(['boya','joypeer','netac','redragon']);
const PLATFORMS=Object.freeze(['shopee','tiktok','offline','unknown']);
const VALID_STATUS=new Set(['审批通过','approved','待一级审批','待二级审批','待三级审批','已完成','completed']);
const text=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const key=v=>typeof v==='string'?v.trim().toLowerCase():'';
const qty=v=>typeof v==='number'||typeof v==='string'&&/^\d+$/.test(v)?Number(v):NaN;
const validQty=v=>Number.isSafeInteger(v)&&v>=0;
function period(f){
 if(!f||typeof f!=='object'||Array.isArray(f)||Object.keys(f).some(k=>!['start','end','country','brand','platform'].includes(k))||!day(f.start)||!day(f.end))throw Error('INVALID_FILTER');
 const days=(Date.parse(f.end)-Date.parse(f.start))/86400000+1;
 if(days<1||days>366||f.country!==undefined&&!Object.hasOwn(COUNTRIES,f.country)||f.brand!==undefined&&!BRANDS.includes(f.brand)||f.platform!==undefined&&!PLATFORMS.includes(f.platform))throw Error('INVALID_FILTER');
 return {...f};
}
function validateSales(data,f){
 const brands=f.brand?[f.brand]:BRANDS,countries=f.country?[COUNTRIES[f.country]]:Object.values(COUNTRIES);
 const exact=(a,b)=>Array.isArray(a)&&a.length===b.length&&new Set(a).size===a.length&&b.every(v=>a.includes(v));
 if(data?.basis!=='valid_order_quantity_order_date'||data.start!==f.start||data.end!==f.end||!exact(data.brands,brands)||!exact(data.countries,countries)||!Array.isArray(data.rows)||data.rows.length>25000)throw Error('INVALID_SALES');
 const seen=new Set();
 for(const r of data.rows){
  const k=JSON.stringify([r.country,r.brand,r.month,r.sku_code,r.platform]);
  if(!countries.includes(r.country)||!brands.includes(r.brand)||!PLATFORMS.includes(r.platform)||!validQty(r.qty)||!(r.sku_code===null||text(r.sku_code))||!day(r.first_date)||!day(r.last_date)||r.first_date<f.start||r.last_date>f.end||r.first_date>r.last_date||r.first_date.slice(0,7)!==r.month||r.last_date.slice(0,7)!==r.month||seen.has(k))throw Error('INVALID_SALES');
  seen.add(k);
 }
 return data.rows;
}
function calculateRate({filter,sales,returns,products}){
 const f=period(filter),salesRows=validateSales(sales,f);
 if(!Array.isArray(returns)||returns.length>50000||!Array.isArray(products))throw Error('INVALID_RETURNS');
 const brands=new Map(),countries=Object.fromEntries(Object.entries(COUNTRIES).map(([k,v])=>[v,k]));
 for(const p of products){
  const sku=key(p.sku_code),brand=key(p.brand);
  if(!sku||!brand)continue;
  const prev=brands.get(sku);
  if(!brands.has(sku))brands.set(sku,{sku:p.sku_code,brand});
  else if(!prev||prev.brand!==brand||prev.sku!==p.sku_code)brands.set(sku,null);
 }
 const maps={sku:new Map(),month:new Map(),country:new Map(),brand:new Map(),platform:new Map()};
 const diag={unmappedSales:0,unknownSalesPlatform:0,unmappedReturns:0,unattributedReturns:0,unknownReturnPlatform:0,invalidReturns:0};
 const coverage=new Map(),sum={sales:0,returns:0};
 const add=(m,k,label,field,n)=>{let x=m.get(k);if(!x){x={key:k,label,sales:0,returns:0};m.set(k,x)}x[field]+=n;if(!validQty(x[field]))throw Error('QUANTITY_OVERFLOW')};
 const include=(r,field,n)=>{
  if(f.platform&&r.platform!==f.platform)return;
  sum[field]+=n;if(!validQty(sum[field]))throw Error('QUANTITY_OVERFLOW');
  add(maps.month,r.month,r.month,field,n);add(maps.country,r.country,r.country,field,n);add(maps.brand,r.brand,r.brand,field,n);add(maps.platform,r.platform,r.platform,field,n);
  if(r.sku)add(maps.sku,JSON.stringify([r.brand,r.sku]),f.brand?r.sku:r.sku+' · '+r.brand,field,n);
 };
 for(const r of salesRows){
  const country=countries[r.country],ck=JSON.stringify([country,r.brand]);
  let c=coverage.get(ck);if(!c){c={country,brand:r.brand,first:r.first_date,last:r.last_date};coverage.set(ck,c)}
  if(r.first_date<c.first)c.first=r.first_date;if(r.last_date>c.last)c.last=r.last_date;
  if(r.sku_code===null)diag.unmappedSales+=r.qty;
  if(r.platform==='unknown')diag.unknownSalesPlatform+=r.qty;
  include({country,brand:r.brand,month:r.month,sku:r.sku_code,platform:r.platform},'sales',r.qty);
 }
 for(const r of returns){
  if(!VALID_STATUS.has(r.status)||!day(r.date)||r.date<f.start||r.date>f.end)continue;
  const country=r.country;if(!Object.hasOwn(COUNTRIES,country)||f.country&&country!==f.country)continue;
  const resolved=brands.get(key(r.sku_code)),declared=key(r.brand);
  if(f.brand&&resolved?.brand&&resolved.brand!==f.brand&&declared!==f.brand)continue;
  const n=qty(r.quantity);
  if(!validQty(n)||n<=0){diag.invalidReturns++;continue}
  // A known record brand can retain valid PCS in brand/country totals even if
  // its SKU has no master match; conflicting or unknown brand is not guessed.
  if(resolved&&declared&&declared!==resolved.brand||!resolved&&!BRANDS.includes(declared)||resolved&&!BRANDS.includes(resolved.brand)){diag.unattributedReturns+=n;continue}
  const brand=resolved?.brand||declared;
  if(f.brand&&brand!==f.brand)continue;
  if(!resolved)diag.unmappedReturns+=n;
  let platform=key(r.platform);if(['offline store','offline'].includes(platform))platform='offline';if(!PLATFORMS.includes(platform))platform='unknown';
  if(platform==='unknown')diag.unknownReturnPlatform+=n;
  include({country,brand,month:r.date.slice(0,7),sku:resolved?.sku||null,platform},'returns',n);
 }
 // Months with no rows must not disappear. A zero denominator is undefined, not 0%.
 for(let d=new Date(f.start.slice(0,7)+'-01T00:00:00Z');d.toISOString().slice(0,7)<=f.end.slice(0,7);d.setUTCMonth(d.getUTCMonth()+1)){const m=d.toISOString().slice(0,7);if(!maps.month.has(m))maps.month.set(m,{key:m,label:m,sales:0,returns:0})}
 const rate=(x,axis)=>({...x,rate:x.sales>0&&!(f.platform&&f.platform!=='unknown'&&(diag.unknownSalesPlatform||diag.unknownReturnPlatform))&&!(axis==='platform'&&x.key!=='unknown'&&(diag.unknownSalesPlatform||diag.unknownReturnPlatform))?x.returns/x.sales*100:null});
 return {filter:f,basis:'period_aftersales_date_over_valid_order_date',summary:rate(sum),groups:Object.fromEntries(Object.entries(maps).map(([axis,m])=>[axis,[...m.values()].map(x=>rate(x,axis)).sort((a,b)=>axis==='month'?a.key.localeCompare(b.key):b.returns-a.returns||b.sales-a.sales||a.label.localeCompare(b.label))])),coverage:[...coverage.values()],diagnostics:diag};
}
function createRuntime({env=process.env,readReturns,readProducts,fetchImpl=fetch}={}){
 const off={enabled:false,mount(){}};
 if(env.PSI_RATE_ENABLED!=='1'||typeof readReturns!=='function'||typeof readProducts!=='function')return off;
 let endpoint;try{endpoint=new URL(env.PSI_RATE_REST_ENDPOINT)}catch(_){return off}
 const token=env.PSI_RATE_TOKEN;
 if(endpoint.protocol!=='https:'||endpoint.pathname!=='/api/integrations/v1'||endpoint.search||endpoint.hash||endpoint.username||endpoint.password||typeof token!=='string'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token)||[env.PSI_ORDER_DATE_TOKEN,env.PSI_ORIGINAL_COST_TOKEN,env.PSI_CATALOG_MCP_TOKEN].includes(token))return off;
 let pending=0;
 const allowed=p=>{if(typeof p==='string'){try{p=JSON.parse(p)}catch(_){return false}}return Array.isArray(p)&&p.every(x=>typeof x==='string')&&p.includes('record_view')};
 return {enabled:true,capability:allowed,mount(app){app.get('/api/overview/aftersales-rate',async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  if(!req.currentUserId)return res.status(401).json({error:'UNAUTHENTICATED'});
  if(!allowed(req.currentUserPermissions))return res.status(403).json({error:'FORBIDDEN'});
  let f;try{f=period(req.query)}catch(_){return res.status(400).json({error:'INVALID_FILTER'})}
  if(pending>=4)return res.status(503).json({error:'BUSY'});pending++;
  try{
   const target=new URL(endpoint.href+'/sales/rate-quantities');
   for(const k of ['start','end','brand','country'])if(f[k]!==undefined)target.searchParams.set(k,k==='country'?COUNTRIES[f[k]]:f[k]);
   const [response,returns,products]=await Promise.all([fetchImpl(target,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)}),readReturns(f),readProducts()]);
   if(!response.ok)throw Error('SALES_UNAVAILABLE');
   const sales=(await response.json())?.data;
   return res.json(calculateRate({filter:f,sales,returns,products}));
  }catch(_){return res.status(503).json({error:'RATE_UNAVAILABLE'})}finally{pending--}
 })}};
}
module.exports={calculateRate,createRuntime};
