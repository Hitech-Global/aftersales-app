'use strict';
const {createPsiCaseContext}=require('./psi-case-context');
// Optional catalog-only route. No WAC tool, no cost token, no mutation.
function createPsiCatalogRuntime({express,env=process.env,makeCaller}={}){
 const disabled=Object.freeze({enabled:false,mount(){}});
 if(env.PSI_CATALOG_ENABLED!=='1')return disabled;
 let context,transport;
 // Cache only validated catalog matches, never financial data or errors.
 const cache=new Map(), inflight=new Map();
 const ttl=60_000, maxEntries=512;
 async function readProduct(input){
  const key=JSON.stringify([input.sku_code,input.brand]);
  const hit=cache.get(key);
  if(hit&&hit.expires>Date.now())return hit.value;
  cache.delete(key);
  if(inflight.has(key))return inflight.get(key);
  const task=context.readProduct(input).then(value=>{
   if(value.status==='matched'){
    if(cache.size>=maxEntries)cache.delete(cache.keys().next().value);
    cache.set(key,{value,expires:Date.now()+ttl});
   }
   return value;
  }).finally(()=>inflight.delete(key));
  inflight.set(key,task);return task;
 }
 try{
  transport=env.PSI_CATALOG_TRANSPORT||'mcp';
  if(!['mcp','rest'].includes(transport))return disabled;
  const rest=transport==='rest';
  const create=makeCaller||(rest?require('./psi-rest-caller').createPsiRestCaller:require('./psi-mcp-caller').createPsiMcpCaller);
  const callTool=create({endpoint:rest?env.PSI_CATALOG_REST_ENDPOINT:env.PSI_CATALOG_MCP_ENDPOINT,token:env.PSI_CATALOG_MCP_TOKEN});
  context=createPsiCaseContext({locations:[],source:rest?'PSI_REST':'PSI_MCP',reader:{readApplicable:async()=>{throw Error('CATALOG_ONLY')}},callTool:req=>{
   if(req.name!=='get_sku_detail')throw Error('CATALOG_ONLY');
   return callTool(req);
  }});
 }catch(_){return disabled}
 const router=express.Router();let pending=0;
 router.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(!req.currentUserId)return res.status(401).json({error:{code:'UNAUTHENTICATED'}});
  if(!(req.currentUserPermissions||[]).includes('product_view'))return res.status(403).json({error:{code:'FORBIDDEN'}});
  next();
 });
 router.all('/catalog/:sku_code',async(req,res)=>{
  if(req.method!=='GET'){res.set('Allow','GET');return res.status(405).json({error:{code:'METHOD_NOT_ALLOWED'}})}
  if(Object.keys(req.query).some(k=>k!=='brand')||typeof req.query.brand!=='string')return res.status(400).json({error:{code:'INVALID_INPUT'}});
  if(pending>=4){res.set('Retry-After','1');return res.status(503).json({error:{code:'PSI_BUSY'}})}
  pending++;
  try{
   const p=await readProduct({sku_code:req.params.sku_code,brand:req.query.brand});
   return res.json({data:{sku_code:p.sku_code,brand:p.brand,category:p.category,source:p.source,status:p.status}});
  }catch(e){
   if(e?.message==='PSI_INVALID_INPUT')return res.status(400).json({error:{code:'INVALID_INPUT'}});
   return res.status(503).json({error:{code:'PSI_CATALOG_UNAVAILABLE'}});
  }finally{pending--}
 });
 router.use((_req,res)=>res.status(404).json({error:{code:'NOT_FOUND'}}));
 return Object.freeze({enabled:true,transport,mount(app){app.use('/api/integrations/psi',router)}});
}
module.exports={createPsiCatalogRuntime};
