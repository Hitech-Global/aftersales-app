'use strict';
// Server-side adapter. Reference choices must come from trusted PSI configuration,
// not from client payloads. A return destination is never a source warehouse.
const validText=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v.trim()===v&&v!=='*';
function validDay(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const n=Date.parse(v+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===v;
}
function createPsiCaseContext({locations,reader,callTool,source='PSI_MCP'}={}){
 if(!['PSI_MCP','PSI_REST'].includes(source))throw Error('PSI_CONTEXT_CONFIG');
 if(!Array.isArray(locations)||locations.length>100||typeof reader?.readApplicable!=='function'||typeof callTool!=='function')throw Error('PSI_CONTEXT_CONFIG');
 const choices=locations.map(l=>{
  if(!l||!['ID','MY','TH','SG'].includes(l.country_code)||!validText(l.country)||!validText(l.warehouse))throw Error('PSI_CONTEXT_CONFIG');
  return Object.freeze({country_code:l.country_code,country:l.country,warehouse:l.warehouse});
 });
 const pairs=new Set();
 for(const l of choices){
  const key=JSON.stringify([l.country,l.warehouse]);
  if(pairs.has(key))throw Error('PSI_CONTEXT_CONFIG');pairs.add(key);
 }
 const countries=new Map();
 for(const l of choices){
  if(countries.has(l.country_code)&&countries.get(l.country_code)!==l.country)throw Error('PSI_CONTEXT_CONFIG');
  if([...countries].some(([code,name])=>code!==l.country_code&&name===l.country))throw Error('PSI_CONTEXT_CONFIG');
  countries.set(l.country_code,l.country);
 }
 const review=reason=>Object.freeze({status:'review_required',reason,cost:null});
 return Object.freeze({
  // Catalog/category is independent of cost readiness. Preserve the exact canonical SKU.
  async readProduct({sku_code,brand}={}){
   if(!validText(sku_code)||!validText(brand))throw Error('PSI_INVALID_INPUT');
   let result;try{result=await callTool({name:'get_sku_detail',arguments:{sku_code,brand}})}catch(_){throw Error('PSI_UNAVAILABLE')}
   if(result?.isError)throw Error('PSI_PRODUCT_QUERY_REJECTED');
   const r=result?.structuredContent?.data;
   if(!r||r.sku_code!==sku_code||typeof r.brand!=='string'||r.brand.toLowerCase()!==brand.toLowerCase()||!validText(r.id))throw Error('PSI_INVALID_RESPONSE');
   const category=validText(r.category)?r.category:null;
   return Object.freeze({source,sku_code,brand:r.brand,category,product_name:typeof r.product_name==='string'?r.product_name:null,master_id:r.id,status:category?'matched':'review_required'});
  },
  // No automatic default even if only one configured warehouse exists.
  async readCaseCost({sku_code,brand,country_code,source_warehouse,as_of_date}={}){
   if(!validText(sku_code)||!validText(brand))return review('SKU_OR_BRAND_REQUIRED');
   if(!countries.has(country_code))return review('COUNTRY_MAPPING_REQUIRED');
   if(!validText(source_warehouse))return review('SOURCE_WAREHOUSE_REQUIRED');
   const location=choices.find(l=>l.country_code===country_code&&l.warehouse===source_warehouse);
   if(!location)return review('SOURCE_WAREHOUSE_NOT_AUTHORIZED');
   if(!validDay(as_of_date))return review('COST_DATE_REQUIRED');
   return reader.readApplicable({sku_code,brand,country:location.country,warehouse:location.warehouse,as_of_date});
  }
 });
}
module.exports={createPsiCaseContext};
