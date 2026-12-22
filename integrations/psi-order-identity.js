'use strict';
const countryNames=Object.freeze({ID:'印度尼西亚',MY:'马来西亚',TH:'泰国',SG:'新加坡'});
const platforms=Object.freeze({shopee:'Shopee',tiktok:'TikTok'});
const valid=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&v!=='*'&&!/[\x00-\x1f\x7f]/.test(v);
const key=(country,platform,shop)=>JSON.stringify([country,platform,shop]);
function createOrderIdentity({references=[]}={}){
 if(!Array.isArray(references))throw TypeError('Invalid PSI shop references');
 const map=new Map();
 for(const r of references){
  if(!r||!Object.hasOwn(countryNames,r.country_code)||!Object.hasOwn(platforms,r.platform_code)||!valid(r.shop_code)||!valid(r.psi_store))throw TypeError('Invalid PSI shop reference');
  const k=key(r.country_code,r.platform_code,r.shop_code);
  if(map.has(k))throw TypeError('Duplicate PSI shop reference');
  map.set(k,r.psi_store);
 }
 return Object.freeze({
  resolve(record,item){
   if(!record||!item)return {status:'review',reason:'CONTEXT_REQUIRED'};
   const country=countryNames[record.country],platform=platforms[item.platform];
   if(!Object.hasOwn(countryNames,record.country)||!Object.hasOwn(platforms,item.platform))return {status:'review',reason:'COUNTRY_PLATFORM_REQUIRED'};
   if(!valid(record.brand)||!valid(item.order_no)||!valid(item.sku_code))return {status:'review',reason:'ORDER_IDENTITY_REQUIRED'};
   if(!valid(item.shop_customer))return {status:'review',reason:'SHOP_REQUIRED'};
   const store=map.get(key(record.country,item.platform,item.shop_customer));
   if(!store)return {status:'review',reason:'SHOP_MAPPING_REQUIRED'};
   return {status:'ready',args:{order_no:item.order_no,sku_code:item.sku_code,brand:record.brand,country,platform,platform_store:store}};
  }
 });
}
module.exports={createOrderIdentity};
