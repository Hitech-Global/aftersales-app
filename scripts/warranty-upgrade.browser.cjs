'use strict';
// Headless Chrome smoke test; real frontend, isolated fake HTTP data, no production requests.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),{spawn}=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const model=require('../warranty-upgrade');
const root=path.join(__dirname,'..'),version=require('../package.json').version;
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aftersales-chrome-'));
const delay=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>new Date().toISOString();
const perms=['record_view','record_create','record_edit','record_delete','record_import','record_export','product_view','product_create','product_edit','product_delete','product_import','product_export','approval_level1','approval_level2','approval_level3','user_manage','role_manage','system_config','resolution_finance_confirm'];
const admin={id:'test-admin',username:'isolated-admin',name:'Isolated Admin',roleId:'role_admin',role_id:'role_admin',status:'active',permissions:perms};
const products=[{id:'p1',sku_code:'G831',brand:'Redragon',status:'active',country:'ID'},{id:'p2',sku_code:'G821',brand:'Redragon',status:'active',country:'ID'}];
const original={platform:'shopee',shop_customer:'OS',sku_code:'G831',quantity:1,return_reason:'硬件故障',fault_description:'Test fault',process_type:'rma',process_progress:'pending',process_status:'待RMA'};
const details={replacement_sku:'G821',original_unit_price:'653400',replacement_unit_price:'996900',customer_confirmation:'TEST-CUSTOMER',original_disposition:'returned'};
const flow={id:'test-flow',name:'Test approval',flow_type:'resolution_approval',enabled:true,nodes:[{approver_id:admin.id,approver_name:admin.name,permission:'approval_level1',level:1}]};
function newResolution(status){return {type:'warranty_upgrade_topup',status,resolution_id:crypto.randomUUID(),upgrade:model.buildUpgrade('warranty_upgrade_topup',details,original,'ID','G821'),execution_status:'not_started',submitted_at:now(),approved_at:status==='approved'?now():null,approvers:flow.nodes,current_approval_level:status==='pending'?1:0,approval_history:[],execution_history:[]};}
function record(n,resolution){return {id:'RMA-20261216-000'+n,country:'ID',brand:'Redragon',status:'审批通过',aftersales_date:'2026-12-16',created_at:now(),updated_at:now(),submitter_name:'Test',total_quantity:1,current_approval_level:0,approval_history:[],items:[{...original,...(resolution?{resolution}:{})}]};}
const records=[record(1,newResolution('approved')),record(2),record(3,newResolution('pending'))];
const requests=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script\s+src="https?:\/\/[^"]+"[^>]*><\/script>/gi,'').replace(/<link[^>]+href="https?:\/\/[^"]+"[^>]*>/gi,'');
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1'),p=url.pathname;
 function json(data,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
 if(req.method==='GET'){
  if(p==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html);}
  if(p==='/api/auth/me')return json({success:true,user:admin,csrfToken:'test-token'});
  if(p==='/api/db/status')return json({connected:true});
  if(p==='/api/version')return json({version});
  if(p==='/api/users')return json([admin]);
  if(p==='/api/roles')return json([{id:'role_admin',name:'Administrator',permissions:perms,system:true}]);
  if(p==='/api/products')return json(products);
  if(p==='/api/records')return json(records);
  if(p==='/api/records/cc')return json([]);
  if(p==='/api/approval-flows')return json([flow]);
  if(p==='/api/auth/feishu/status')return json({enabled:true,configured:true});
  if(p==='/api/upgrade-finance')return json(records.flatMap(r=>r.items.map((i,index)=>({record_id:r.id,item_index:index,country:r.country,brand:r.brand,resolution:i.resolution})).filter(x=>x.resolution?.status==='approved')).filter(r=>!url.searchParams.get('country')||r.country===url.searchParams.get('country')));
  if(p.startsWith('/api/'))return json([]);
  if(!/^\/(locales|assets)\//.test(p)&&!['/favicon.ico','/favicon.png','/manifest.json','/apple-touch-icon.png'].includes(p)){res.writeHead(404);return res.end();}
  const file=path.join(root,p);if(!file.startsWith(root)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
  const type=file.endsWith('.json')?'application/json; charset=utf-8':file.endsWith('.js')?'text/javascript; charset=utf-8':'application/octet-stream';res.writeHead(200,{'Content-Type':type});return res.end(fs.readFileSync(file));
 }
 let body='';for await(const c of req)body+=c;let data={};try{data=JSON.parse(body||'{}');}catch(e){}
 requests.push({p,data});
 try{
  if(p==='/api/records/resolution-approval'){
    const input=data.items[0],r=records.find(r=>r.id===input.record_id),i=r.items[input.item_index];
    assert.equal(input.resolution_type,'warranty_upgrade_topup');assert.equal(input.upgrade.replacement_sku,'G821');assert.equal(input.upgrade.original_disposition,'returned');
    i.resolution={...newResolution('pending'),upgrade:model.buildUpgrade(input.resolution_type,input.upgrade,i,'ID','G821')};return json({success:true});
  }
  const match=p.match(/^\/api\/records\/([^/]+)\/(resolution-approval|upgrade-execution)$/);
  if(match){const r=records.find(r=>r.id===match[1]),i=r.items[data.item_index??data.item_indexes[0]];
    assert.equal(data.expected_resolution_id,i.resolution.resolution_id);
    if(match[2]==='resolution-approval'){assert.equal(data.expected_level,1);i.resolution.status=data.action==='approve'?'approved':'rejected';i.resolution.approved_at=now();i.resolution.current_approval_level=0;return json({success:true});}
    model.advanceUpgrade(i,data.action,data,{id:admin.id,name:admin.name,finance:true,edit:true},now());return json({success:true,resolution:i.resolution});
  }
  return json({success:true});
 }catch(e){return json({error:e.message},e.status||400);}
});
let browser,ws;
async function main(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 const chrome=process.env.CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
 browser=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-background-networking','--disable-sync','--disable-extensions','--disable-gpu','--disable-dev-shm-usage','about:blank'],{stdio:'ignore'});
 const portFile=path.join(profile,'DevToolsActivePort');for(let n=0;n<150&&!fs.existsSync(portFile);n++)await delay(100);
 assert.ok(fs.existsSync(portFile),'Chrome did not start');
 const port=fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0];const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
 let seq=0;const calls=new Map(),errors=[];
 ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id&&calls.has(m.id)){const {resolve,reject}=calls.get(m.id);calls.delete(m.id);m.error?reject(Error(JSON.stringify(m.error))):resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text+' '+(m.params.exceptionDetails.exception?.description||''));});
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;calls.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(calls.delete(id))reject(Error('CDP timeout: '+method));},15000).unref();});
 const ev=async expression=>{const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const wait=async(expression,label)=>{for(let i=0;i<150;i++){if(await ev(expression))return;await delay(100);}throw Error('Timeout '+label+'; page errors: '+errors.join(' | '));};
 const check=async(expression,label)=>{assert.ok(await ev(expression),label);console.log('PASS',label);};
 await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Page.navigate',{url});
 await wait("!!document.querySelector('.sidebar-item[data-page=finance]')",'finance navigation');
 await ev("switchLanguage('en-US')");await ev("showPage('finance')");
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('RMA-20261216-0001')",'finance data');
 await check("document.getElementById('upgrade-finance-summary').textContent.includes('343,500')",'finance summary exact amount');
 await check("!document.getElementById('upgrade-finance-export').classList.contains('hidden')",'authorized CSV export button');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'collect')");
 await check("document.getElementById('upgrade-action-amount').value==='343500' && !!document.getElementById('upgrade-action-date').value && getComputedStyle(document.getElementById('upgrade-action-reject')).display==='none'",'collection modal amount/date and hidden reject');
 await ev("document.getElementById('upgrade-action-ref').value='TEST-BANK-001'; submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden') && document.getElementById('upgrade-finance-table').textContent.includes('TEST-BANK-001')",'collection success refresh');
 await check("document.getElementById('upgrade-finance-summary').textContent.includes('Outstanding: IDR 0')",'outstanding updates to zero');
 const csv=await ev("(async()=>{const saved=URL.createObjectURL,click=HTMLAnchorElement.prototype.click,revoke=URL.revokeObjectURL;let blob;URL.createObjectURL=b=>{blob=b;return 'blob:test'};URL.revokeObjectURL=()=>{};HTMLAnchorElement.prototype.click=()=>{};try{exportUpgradeFinance();return await blob.text();}finally{URL.createObjectURL=saved;URL.revokeObjectURL=revoke;HTMLAnchorElement.prototype.click=click;}})()");
 assert.ok(csv.includes('Actual receipt date')&&csv.includes('343500')&&csv.includes('TEST-BANK-001'));console.log('PASS CSV export content');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'reverse_payment')");
 await check("document.getElementById('upgrade-action-fields').textContent.includes('does not refund')",'correction warning');
 await ev("document.getElementById('upgrade-action-reverse-reason').value='Wrong reference';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')&&document.getElementById('upgrade-finance-summary').textContent.includes('Outstanding: IDR 343,500')",'receipt correction updates balance');
 assert.equal(records[0].items[0].resolution.upgrade.payment_history[0].payment.reference,'TEST-BANK-001');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'collect')");
 await ev("document.getElementById('upgrade-action-ref').value='TEST-BANK-002';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')&&document.getElementById('upgrade-finance-table').textContent.includes('TEST-BANK-002')",'re-collection');

 await ev("switchLanguage('id-ID')");
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('Sudah dibayar')",'Indonesian finance translation');
 await ev("switchLanguage('en-US')");
 await ev("showPage('list'); openBatchProcessForItem('RMA-20261216-0002',0)");
 await wait("!document.getElementById('batch-process-modal').classList.contains('hidden')",'resolution form');
 await check("getComputedStyle(document.getElementById('upgrade-fields')).display==='none'",'ordinary flow does not show upgrade fields');
 await ev("document.getElementById('batch-resolution-type').value='warranty_upgrade_topup';toggleUpgradeFields();document.getElementById('upgrade-sku').value='G821';document.getElementById('upgrade-old-price').value='653400';document.getElementById('upgrade-new-price').value='996900';document.getElementById('upgrade-customer-confirmation').value='TEST-CUSTOMER-2';updateUpgradePreview()");
 await check("getComputedStyle(document.getElementById('upgrade-fields')).display!=='none' && document.getElementById('upgrade-preview').textContent.includes('343500')",'new form auto-calculates top-up');
 await ev("submitBatchProcess()");
 await wait("document.getElementById('batch-process-modal').classList.contains('hidden')",'submit resolution');
 await ev("showPage('approval'); approveResolutionItem('RMA-20261216-0003',0)");
 await wait("!document.getElementById('upgrade-action-modal').classList.contains('hidden')",'upgrade review modal');
 await check("document.getElementById('upgrade-action-summary').textContent.includes('G821')&&getComputedStyle(document.getElementById('upgrade-action-reject')).display!=='none'",'review shows SKU and decision buttons');
 await ev("submitUpgradeAction('approve')");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')",'approval completed');
 await ev("showPage('list');openUpgradeAction('RMA-20261216-0001',0,'complete')");
 await wait("!document.getElementById('upgrade-action-modal').classList.contains('hidden')",'outbound modal');
 await check("document.getElementById('upgrade-action-disposition').options.length===1 && document.getElementById('upgrade-action-disposition').value==='returned'",'original disposition locked to approval');
 await ev("document.getElementById('upgrade-action-ref').value='TEST-BS-001';document.getElementById('upgrade-action-original').value='TEST-RETURN-001';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')",'outbound completion');
 assert.equal(records[0].items[0].process_progress,'completed');assert.equal(records[0].items[0].resolution.upgrade.stock.outbound_reference,'TEST-BS-001');
 await check("!renderUpgradeSummary({resolution:{type:'warranty_upgrade_topup',status:'approved',execution_status:'not_started',upgrade:{redacted:true,original_sku:'G831',replacement_sku:'G821',requires_payment:true,payment_confirmed:false}}}).includes('NaN')",'redacted viewer summary');
 assert.ok(requests.some(r=>r.p.endsWith('upgrade-execution')&&r.data.action==='collect'&&r.data.received_date));
 assert.ok(requests.some(r=>r.p.endsWith('upgrade-execution')&&r.data.action==='complete'&&r.data.outbound_date));
 console.log('Headless Chrome frontend smoke test passed; requests used only local mock service.');
 if(errors.length)console.log('Browser runtime notes:',errors.slice(0,5).join(' | '));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{try{ws?.close()}catch(e){}try{browser?.kill()}catch(e){}server.close();await delay(300);try{fs.rmSync(profile,{recursive:true,force:true});}catch(e){}});
