'use strict';
// Read-only evidence projection. Only explicitly referenced approved item lines;
// never expose storage paths, uploaded_by or record-level/unassigned attachments.
const fs=require('node:fs/promises'),path=require('node:path');
const MAX_BYTES=20*1024*1024,MAX_LINES=1000,MAX_FILES=3000;
const PHOTO_EXT=/\.(?:jpe?g|png|webp)$/i;
function fail(status,code){throw Object.assign(new Error(code),{status,code});}
function refKey(r){return JSON.stringify([r.recordId,r.itemIndex]);}
function validateRefs(refs){
 if(!Array.isArray(refs)||!refs.length||refs.length>MAX_LINES)fail(400,'EVIDENCE_SCOPE_LIMIT');
 const seen=new Set();
 return refs.map(r=>{
  if(!r||typeof r.recordId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(r.recordId)||!Number.isSafeInteger(r.itemIndex)||r.itemIndex<0||r.itemIndex>100000||typeof r.sku!=='string'||!r.sku.trim()||r.sku.length>255||typeof r.revision!=='string'||!r.revision||r.revision.length>128)fail(400,'EVIDENCE_SCOPE_INVALID');
  const v={recordId:r.recordId,itemIndex:r.itemIndex,sku:r.sku,revision:r.revision},key=refKey(v);
  if(seen.has(key))fail(400,'EVIDENCE_SCOPE_INVALID');seen.add(key);return v;
 });
}
function isPhoto(a){return PHOTO_EXT.test(String(a.original_name||''))&&Number.isSafeInteger(Number(a.size))&&Number(a.size)>0&&Number(a.size)<=MAX_BYTES;}
async function verifyRefs(query,refs){
 const ids=[...new Set(refs.map(r=>r.recordId))];
 const {rows}=await query("SELECT id,status,items,COALESCE(updated_at::text,'') AS record_revision FROM aftersales_records WHERE id=ANY($1::text[])",[ids]);
 const map=new Map(rows.map(r=>[r.id,r]));
 for(const ref of refs){
  const r=map.get(ref.recordId),item=Array.isArray(r?.items)?r.items[ref.itemIndex]:null;
  if(!r||!['审批通过','approved'].includes(r.status)||r.record_revision!==ref.revision||!item||String(item.sku_code??'')!==ref.sku)fail(409,'EVIDENCE_SCOPE_CHANGED');
 }
 return ids;
}
function photoType(bytes){
 if(bytes.length>=8&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10)return 'image/png';
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=12&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
 fail(422,'EVIDENCE_PHOTO_INVALID');
}
function storageLocator(value,publicUrl){
 const v=String(value||'');
 if(/^\/uploads\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(v))return {local:v.slice('/uploads/'.length)};
 if(!publicUrl)fail(422,'EVIDENCE_STORAGE_UNAVAILABLE');
 let url,base;try{url=new URL(v);base=new URL(publicUrl);}catch(e){fail(422,'EVIDENCE_STORAGE_UNAVAILABLE');}
 const prefix=base.pathname.replace(/\/+$/,'')+'/';
 if(url.protocol!=='https:'||url.origin!==base.origin||url.username||url.password||url.search||url.hash||!url.pathname.startsWith(prefix))fail(422,'EVIDENCE_STORAGE_UNAVAILABLE');
 const key=url.pathname.slice(prefix.length);
 if(!/^attachments\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(key))fail(422,'EVIDENCE_STORAGE_UNAVAILABLE');
 return {key};
}
async function readPhoto(a,{uploadDir,publicUrl,readObject}){
 const loc=storageLocator(a.path,publicUrl);let bytes;
 if(loc.local){
  const root=await fs.realpath(uploadDir),file=await fs.realpath(path.join(root,loc.local));
  if(path.dirname(file)!==root)fail(422,'EVIDENCE_STORAGE_UNAVAILABLE');
  const f=await fs.open(file,'r');try{const stat=await f.stat();if(!stat.isFile()||stat.size>MAX_BYTES||stat.size!==Number(a.size))fail(409,'EVIDENCE_FILE_CHANGED');bytes=await f.readFile();}finally{await f.close();}
 }else{
  if(!readObject)fail(422,'EVIDENCE_STORAGE_UNAVAILABLE');
  bytes=await readObject(loc.key,MAX_BYTES);
 }
 if(!Buffer.isBuffer(bytes))bytes=Buffer.from(bytes);
 if(!bytes.length||bytes.length>MAX_BYTES||bytes.length!==Number(a.size))fail(409,'EVIDENCE_FILE_CHANGED');
 return {bytes,mime:photoType(bytes)};
}
function mount(app,{query,requirePermission,uploadDir,publicUrl,readObject}){
 const auth=[requirePermission('record_view'),requirePermission('record_export')];
 const wrap=fn=>async(req,res)=>{res.set('Cache-Control','private, no-store');try{await fn(req,res);}catch(e){res.status(e.status||502).json({error:e.code||'EVIDENCE_UNAVAILABLE'});}};
 app.post('/api/brand-evidence/manifest',...auth,wrap(async(req,res)=>{
  const refs=validateRefs(req.body?.refs),ids=await verifyRefs(query,refs);
  const keys=new Set(refs.map(refKey));
  const {rows}=await query('SELECT id,record_id,item_index,original_name,size FROM attachments WHERE record_id=ANY($1::text[]) AND item_index IS NOT NULL ORDER BY record_id,item_index,uploaded_at,id LIMIT 3001',[ids]);
  if(rows.length>MAX_FILES)fail(400,'EVIDENCE_SCOPE_LIMIT');
  const candidates=rows.filter(a=>keys.has(refKey({recordId:a.record_id,itemIndex:a.item_index})));
  const photos=candidates.filter(isPhoto).map(a=>({id:a.id,recordId:a.record_id,itemIndex:a.item_index,name:a.original_name,size:Number(a.size)}));
  res.json({photos,unsupported:candidates.length-photos.length});
 }));
 app.post('/api/brand-evidence/photo',...auth,wrap(async(req,res)=>{
  const [ref]=validateRefs([req.body?.ref]),id=req.body?.id;
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(id))fail(400,'EVIDENCE_SCOPE_INVALID');
  await verifyRefs(query,[ref]);
  const {rows}=await query('SELECT id,record_id,item_index,original_name,size,path FROM attachments WHERE id=$1 AND record_id=$2 AND item_index=$3',[id,ref.recordId,ref.itemIndex]);
  const a=rows[0];if(!a||!isPhoto(a))fail(404,'EVIDENCE_NOT_FOUND');
  const {bytes,mime}=await readPhoto(a,{uploadDir,publicUrl,readObject});
  await verifyRefs(query,[ref]);
  res.set('X-Content-Type-Options','nosniff');res.type(mime).send(bytes);
 }));
}
module.exports={mount,validateRefs,verifyRefs,storageLocator,photoType,isPhoto,readPhoto,MAX_BYTES};
