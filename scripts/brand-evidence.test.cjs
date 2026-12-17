'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),express=require('express');
const evidence=require('../brand-evidence');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1sAAAAASUVORK5CYII=','base64');
const ref={recordId:'RMA-001',itemIndex:0,sku:'RD-1',revision:'2026-12-17 12:00:00'};
test('evidence validates exact approved revision and SKU; rejects duplicate and malformed scope',async()=>{
 const q=async()=>({rows:[{id:ref.recordId,status:'审批通过',record_revision:ref.revision,items:[{sku_code:ref.sku}]}]});
 assert.deepEqual(evidence.validateRefs([ref]),[ref]);
 assert.deepEqual(await evidence.verifyRefs(q,[ref]),[ref.recordId]);
 assert.throws(()=>evidence.validateRefs([ref,ref]),/EVIDENCE_SCOPE_INVALID/);
 assert.throws(()=>evidence.validateRefs([{...ref,itemIndex:-1}]),/EVIDENCE_SCOPE_INVALID/);
 for(const r of [{...ref,revision:'old'},{...ref,sku:'Other'},{...ref,itemIndex:1}])await assert.rejects(evidence.verifyRefs(q,[r]),/EVIDENCE_SCOPE_CHANGED/);
 await assert.rejects(evidence.verifyRefs(async()=>({rows:[{id:ref.recordId,status:'草稿',record_revision:ref.revision,items:[{sku_code:ref.sku}]}]}),[ref]),/EVIDENCE_SCOPE_CHANGED/);
});
test('storage locator blocks external URLs, encoded traversal and non-photo types',()=>{
 const base='https://photos.example.test';
 assert.deepEqual(evidence.storageLocator('/uploads/123-abc.png',base),{local:'123-abc.png'});
 assert.deepEqual(evidence.storageLocator(base+'/attachments/123-abc.jpg',base),{key:'attachments/123-abc.jpg'});
 for(const value of ['https://other.example.test/attachments/a.jpg',base+'/attachments/a.jpg?x=1','/uploads/../secret.png','/uploads/%2e%2e.png',base+'/attachments/%2e%2e%2fa.jpg','/uploads/video.mp4'])assert.throws(()=>evidence.storageLocator(value,base),/EVIDENCE_STORAGE_UNAVAILABLE/);
 assert.equal(evidence.photoType(png),'image/png');
 assert.throws(()=>evidence.photoType(Buffer.from('<svg>')),/EVIDENCE_PHOTO_INVALID/);
});
test('real HTTP evidence routes enforce both permissions, exact item association and bounded byte reads',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'brand-evidence-'));
 await fs.writeFile(path.join(dir,'photo.png'),png);
 const rows=[{id:'att_1',record_id:ref.recordId,item_index:0,original_name:'private-photo.png',size:png.length,path:'/uploads/photo.png',uploaded_by:'private-user'},
 {id:'att_2',record_id:ref.recordId,item_index:1,original_name:'different.png',size:png.length,path:'/uploads/photo.png'},
 {id:'att_3',record_id:ref.recordId,item_index:null,original_name:'unassigned.png',size:png.length,path:'/uploads/photo.png'},
 {id:'att_4',record_id:ref.recordId,item_index:0,original_name:'video.mp4',size:20,path:'/uploads/video.mp4'}];
 let revision=ref.revision;
 const q=async(sql,args)=>{if(sql.includes('FROM aftersales_records'))return {rows:[{id:ref.recordId,status:'审批通过',record_revision:revision,items:[{sku_code:ref.sku},{sku_code:'RD-2'}]}]};
 if(sql.includes('WHERE id=$1'))return {rows:rows.filter(a=>a.id===args[0]&&a.record_id===args[1]&&a.item_index===args[2])};return {rows:rows.filter(a=>a.item_index!==null)};};
 const app=express();app.use(express.json());
 evidence.mount(app,{query:q,uploadDir:dir,publicUrl:'https://photos.example.test',requirePermission:perm=>(req,res,next)=>req.headers['x-test-perms']?.split(',').includes(perm)?next():res.sendStatus(403)});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const post=(route,data,perms='record_view,record_export')=>fetch('http://127.0.0.1:'+server.address().port+'/api/brand-evidence/'+route,{method:'POST',headers:{'Content-Type':'application/json','x-test-perms':perms},body:JSON.stringify(data)});
 for(const p of ['record_view','record_export',''])assert.equal((await post('manifest',{refs:[ref]},p)).status,403);
 let r=await post('manifest',{refs:[ref]});assert.equal(r.status,200);assert.deepEqual(await r.json(),{photos:[{id:'att_1',recordId:ref.recordId,itemIndex:0,name:'private-photo.png',size:png.length}],unsupported:1});
 assert.equal((await post('photo',{ref,id:'att_2'})).status,404);
 assert.equal((await post('photo',{ref,id:'att_3'})).status,404);
 assert.equal((await post('photo',{ref,id:'att_4'})).status,404);
 r=await post('photo',{ref,id:'att_1'});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.equal(r.headers.get('cache-control'),'private, no-store');assert.deepEqual(Buffer.from(await r.arrayBuffer()),png);
 await fs.appendFile(path.join(dir,'photo.png'),Buffer.from([0]));assert.equal((await post('photo',{ref,id:'att_1'})).status,409);
 revision='changed';assert.equal((await post('manifest',{refs:[ref]})).status,409);
});
test('object storage reads use validated keys and reject unexpected byte length',async()=>{
 const attachment={path:'https://photos.example.test/attachments/123.png',size:png.length};
 const opts={publicUrl:'https://photos.example.test',readObject:async(key,max)=>{assert.equal(key,'attachments/123.png');assert.equal(max,evidence.MAX_BYTES);return png;}};
 assert.deepEqual(await evidence.readPhoto(attachment,opts),{bytes:png,mime:'image/png'});
 await assert.rejects(evidence.readPhoto({...attachment,size:1},opts),/EVIDENCE_FILE_CHANGED/);
});
