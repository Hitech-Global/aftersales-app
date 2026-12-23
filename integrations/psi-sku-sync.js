'use strict';
const {randomUUID}=require('node:crypto');
const BRANDS=Object.freeze(['BOYA','Joypeer','Netac','Redragon']);
const INTERVAL=15*60*1000;
const norm=v=>String(v??'').trim().toLowerCase();
const fields={product_name:255,model:128,category:128,ean_code:128};
function clean(v,max,required=false){
 if(v==null&&!required)return '';
 if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v)||required&&!v.trim())throw Error('INVALID_CATALOG_ROW');
 return v.trim();
}
function validate(row,brand){
 if(!['string','number'].includes(typeof row?.id))throw Error('INVALID_CATALOG_ROW');
 const id=clean(String(row.id),128,true);
 const sku=clean(row?.sku_code,128,true);
 if(sku!==row.sku_code||norm(row.brand)!==norm(brand))throw Error('INVALID_CATALOG_ROW');
 const value={id,sku_code:sku,brand:clean(row.brand,128,true)};
 for(const [field,max] of Object.entries(fields))value[field]=clean(row[field==='ean_code'?'barcode':field],max);
 return value;
}
function makeReader({endpoint,token,fetchImpl=fetch}){
 const url=new URL(endpoint);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/api/integrations/v1'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token||''))throw Error('INVALID_SYNC_CONFIG');
 return async(brand,after)=>{
  const u=new URL(url.href+'/catalog/snapshot');u.searchParams.set('brand',brand);u.searchParams.set('limit','100');
  if(after)u.searchParams.set('after',after);
  const r=await fetchImpl(u,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('CATALOG_UNAVAILABLE');
  return (await r.json()).data;
 };
}
async function snapshot(read){
 const rows=[],ids=new Set();
 for(const brand of BRANDS){
  let after='';
  for(let page=0;;page++){
   if(page>=100)throw Error('CATALOG_LIMIT');
   const data=await read(brand,after);
   if(!data||!Array.isArray(data.items)||data.items.length>100||typeof data.has_more!=='boolean')throw Error('INVALID_CATALOG_PAGE');
   for(const raw of data.items){
    const row=validate(raw,brand);
    if(ids.has(row.id)||Buffer.compare(Buffer.from(row.id),Buffer.from(after))<=0)throw Error('INVALID_CATALOG_CURSOR');
    after=row.id;ids.add(row.id);rows.push(row);
   }
   if(!data.has_more){if(data.next_cursor!==null)throw Error('INVALID_CATALOG_CURSOR');break;}
   if(data.items.length!==100||data.next_cursor!==after)throw Error('INVALID_CATALOG_CURSOR');
  }
 }
 return rows;
}
function plan(rows,existing){
 const groups=new Map(),local=new Map();
 const add=(m,k,r)=>{if(!m.has(k))m.set(k,[]);m.get(k).push(r)};
 rows.forEach(r=>add(groups,norm(r.sku_code),r));
 existing.forEach(r=>add(local,norm(r.sku_code),r));
 const create=[],update=[],conflicts=[];let unchanged=0;
 for(const [key,group] of groups){
  const matches=local.get(key)||[],r=group[0];
  // Historical SKU keys are immutable. Case-only and cross-brand collisions require review.
  if(group.length!==1||matches.length>1||matches.length===1&&(matches[0].sku_code!==r.sku_code||norm(matches[0].brand)!==norm(r.brand))){
   conflicts.push({sku_code:r.sku_code,reason:group.length!==1?'PSI_DUPLICATE':matches.length>1?'LOCAL_DUPLICATE':'IDENTITY_MISMATCH'});continue;
  }
  if(!matches.length){create.push({id:randomUUID(),sku_code:r.sku_code,brand:r.brand,...Object.fromEntries(Object.keys(fields).map(f=>[f,r[f]]))});continue;}
  const old=matches[0],next={id:old.id,brand:r.brand};
  // Blank upstream metadata doesn't erase historical local evidence. Commercial PSI lifecycle is not RMA eligibility.
  for(const f of Object.keys(fields))next[f]=r[f]||old[f]||'';
  if(['brand',...Object.keys(fields)].some(f=>(old[f]||'')!==next[f]))update.push(next);else unchanged++;
 }
 return {create,update,conflicts,unchanged,source:rows.length,local_only:existing.filter(r=>!groups.has(norm(r.sku_code))).length};
}
async function reconcile(pool,rows,mode){
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '2s'");
  await client.query("SET LOCAL statement_timeout = '10s'");
  // Serialize the short local reconciliation with existing product writers, not remote reads.
  if(mode==='apply')await client.query('LOCK TABLE products IN SHARE ROW EXCLUSIVE MODE');
  const {rows:existing}=await client.query('SELECT id,sku_code,brand,product_name,model,category,ean_code FROM products');
  const p=plan(rows,existing);
  if(mode==='apply'){
   if(p.update.length)await client.query(`UPDATE products p SET brand=s.brand, product_name=s.product_name,model=s.model,category=s.category,ean_code=s.ean_code,updated_at=NOW()
     FROM jsonb_to_recordset($1::jsonb) AS s(id text,brand text,product_name text,model text,category text,ean_code text) WHERE p.id=s.id`,[JSON.stringify(p.update)]);
   if(p.create.length)await client.query(`INSERT INTO products(id,sku_code,brand,product_name,model,category,ean_code,country,status,price)
     SELECT id,sku_code,brand,product_name,model,category,ean_code,'','active',0 FROM jsonb_to_recordset($1::jsonb)
     AS s(id text,sku_code text,brand text,product_name text,model text,category text,ean_code text)`,[JSON.stringify(p.create)]);
  }
  await client.query('COMMIT');
  return {source:p.source,added:p.create.length,updated:p.update.length,unchanged:p.unchanged,conflicts:p.conflicts.length,local_only:p.local_only,conflict_items:p.conflicts.slice(0,30)};
 }catch(e){try{await client.query('ROLLBACK')}catch(_){}throw e}finally{client.release()}
}
function createSync({env=process.env,getPool,read,now=()=>new Date(),logger=console}={}){
 const mode=env.PSI_SKU_SYNC_MODE;
 let enabled=['preview','apply'].includes(mode),reader=read,timer,pending;
 if(enabled&&!reader){try{reader=makeReader({endpoint:env.PSI_SKU_SYNC_ENDPOINT,token:env.PSI_SKU_SYNC_TOKEN})}catch(_){enabled=false}}
 let state={enabled,mode:enabled?mode:null,running:false,last_attempt:null,last_success:null,result:null,error:null};
 const status=()=>({...state});
 function run(){
  if(!enabled||pending)return pending;
  state={...state,running:true,last_attempt:now().toISOString(),error:null};
  pending=Promise.resolve().then(async()=>{
   const rows=await snapshot(reader);
   const pool=getPool();if(!pool)throw Error('DB_UNAVAILABLE');
   const result=await reconcile(pool,rows,mode);
   state={...state,last_success:now().toISOString(),result,error:null};
   logger.info('[PSI-SKU-SYNC]',JSON.stringify({mode,...result,conflict_items:undefined}));
  }).catch(()=>{state={...state,error:'SYNC_UNAVAILABLE'};logger.warn('[PSI-SKU-SYNC] unsuccessful; retained local data')}).finally(()=>{state={...state,running:false};pending=null});
  return pending;
 }
 function start(){if(!enabled||timer)return;timer=setInterval(run,INTERVAL);timer.unref();const first=setTimeout(run,3000);first.unref()}
 return {enabled,status,run,start};
}
module.exports={BRANDS,makeReader,snapshot,plan,reconcile,createSync};
