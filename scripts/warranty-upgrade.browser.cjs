'use strict';
// Headless Chrome smoke test; real frontend, isolated fake HTTP data, no production requests.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),{spawn}=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const model=require('../warranty-upgrade');
const finance=require('../finance-approval');
const box=require('../box-stockin');
const repair=require('../factory-repair');
const root=path.join(__dirname,'..'),version=require('../package.json').version;
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aftersales-chrome-'));
const delay=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>new Date().toISOString();
const perms=['record_view','record_create','record_edit','record_delete','record_import','record_export','product_view','product_create','product_edit','product_delete','product_import','product_export','approval_level1','approval_level2','approval_level3','user_manage','role_manage','system_config','resolution_finance_confirm'];
const admin={id:'test-admin',username:'isolated-admin',name:'Isolated Admin',roleId:'role_admin',role_id:'role_admin',status:'active',permissions:perms};
const reviewer1={...admin,id:'test-reviewer-1',name:'Reviewer 1'},reviewer2={...admin,id:'test-reviewer-2',name:'Reviewer 2'};
let activeUser=admin;
const financeFlow={id:'test-finance',name:'Finance flow',flow_type:'finance_approval',enabled:true,nodes:[{approver_id:reviewer1.id,permission:'approval_level1'},{approver_id:reviewer2.id,permission:'approval_level2'}]};
const createdFlows=[];
const returnFlow={id:'test-return',name:'Return flow',flow_type:'return_approval',enabled:true,nodes:[{approver_id:admin.id,permission:'approval_level1'}]};
const products=[{id:'p1',sku_code:'G831',brand:'Redragon',status:'active',country:'ID'},{id:'p2',sku_code:'G821',brand:'Redragon',status:'active',country:'ID'}];
const original={platform:'shopee',shop_customer:'OS',sku_code:'G831',quantity:1,return_reason:'硬件故障',fault_description:'Test fault',process_type:'rma',process_progress:'pending',process_status:'待RMA'};
const details={replacement_sku:'G821',original_unit_price:'653400',replacement_unit_price:'996900',customer_confirmation:'TEST-CUSTOMER',original_disposition:'returned'};
const flow={id:'test-flow',name:'Test approval',flow_type:'resolution_approval',enabled:true,nodes:[{approver_id:admin.id,approver_name:admin.name,permission:'approval_level1',level:1}]};
function newResolution(status){return {type:'warranty_upgrade_topup',status,resolution_id:crypto.randomUUID(),upgrade:model.buildUpgrade('warranty_upgrade_topup',details,original,'ID','G821'),execution_status:'not_started',submitted_at:now(),approved_at:status==='approved'?now():null,approvers:flow.nodes,current_approval_level:status==='pending'?1:0,approval_history:[],execution_history:[]};}
function record(n,resolution){return {id:'RMA-20261216-000'+n,country:'ID',brand:'Redragon',status:'审批通过',aftersales_date:'2026-12-16',created_at:now(),updated_at:now(),submitter_name:'Test',total_quantity:1,current_approval_level:0,approval_history:[],items:[{...original,...(resolution?{resolution}:{})}]};}
const records=[record(1,newResolution('approved')),record(2),record(3,newResolution('pending'))];
const warehouse={id:'test-wh',category:'damaged_warehouse_ID',code:'TEST-WH-1',label_en:'Isolated damaged packaging warehouse',enabled:true};
const boxRecord=record(4);boxRecord.items[0]={...original,return_reason:'彩盒损坏',quantity:2};records.push(boxRecord);
const repairRecord=record(5);repairRecord.items[0]={...original};records.push(repairRecord);
const requests=[],getPaths=[];let recordReads=0,recordReadFailure=false,recordReadDelay=0,chartReads=0,excelReads=0,failExcel=false,holdChart=false,holdFlows=false,holdBulk=false,bulkCount=0,saveCount=0,failSaveAt=0,uncertainSaveAt=0;
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script\s+src="https?:\/\/[^"]+"[^>]*><\/script>/gi,'').replace(/<link[^>]+href="https?:\/\/[^"]+"[^>]*>/gi,'');
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1'),p=url.pathname;
 function json(data,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
 if(req.method==='GET'){
  getPaths.push(p);
  if(p.endsWith('/chart-4.4.7.umd.min.js')){chartReads++;while(holdChart)await delay(20);}
  if(p.endsWith('/xlsx-0.20.3.full.min.js')){excelReads++;if(failExcel)return json({error:'isolated asset unavailable'},503);}
  if(p==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html);}
  if(p==='/api/auth/me')return json({success:true,user:activeUser,csrfToken:'test-token'});
  if(p==='/api/db/status')return json({connected:true});
  if(p==='/api/version')return json({version});
  if(p==='/api/users')return json([admin,reviewer1,reviewer2]);
  if(p==='/api/roles')return json([{id:'role_admin',name:'Administrator',permissions:perms,system:true}]);
  if(p==='/api/products')return json(products);
  if(p==='/api/overview/sku-brands')return json(products.map(p=>({sku:p.sku_code.toLowerCase(),brand:p.brand})));
  if(p==='/api/records'){recordReads++;const failed=recordReadFailure,snapshot=structuredClone(records),ms=recordReadDelay;if(ms)await delay(ms);return failed?json({error:'isolated simulated failure'},503):json(snapshot);}
  if(p==='/api/records/cc')return json([]);
  if(p==='/api/dictionaries')return json(url.searchParams.get('category')===warehouse.category?[warehouse]:[]);
  if(p==='/api/approval-flows'){while(holdFlows)await delay(20);return json([financeFlow,flow,returnFlow,...createdFlows].filter(f=>!url.searchParams.get('flow_type')||f.flow_type===url.searchParams.get('flow_type')));}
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
  if(p==='/api/records'&&req.method==='POST'){saveCount++;if(saveCount===failSaveAt)return json({error:'invalid mock row'},400);if(saveCount===uncertainSaveAt)return json({error:'ambiguous mock failure'},503);const saved={...data,id:'RMA-20261217-0'+String(saveCount).padStart(3,'0'),record_revision:'2026-12-17 01:00:00.'+saveCount};records.push(saved);return json(saved);}
  if(req.method==='PUT'&&/^\/api\/records\/[^/]+$/.test(p)){const row=records.find(r=>r.id===p.split('/').at(-1));if(!row)return json({error:'RECORD_NOT_FOUND'},404);if(row.record_revision!==data.expected_record_revision)return json({error:'RECORD_STALE'},409);Object.assign(row,data,{record_revision:'2026-12-17 01:00:01'});return json(row);}
  if(p==='/api/products/bulk-import'){bulkCount++;while(holdBulk)await delay(20);return json({created:1,updated:0,deleted:0,failed:0,errors:[]});}
  if(p==='/api/approval-flows'&&req.method==='POST'){const f={...data,id:'created-finance-'+createdFlows.length};createdFlows.push(f);return json(f);}
  if(p==='/api/records/resolution-approval'){
    const input=data.items[0],r=records.find(r=>r.id===input.record_id),i=r.items[input.item_index];
    if(repair.TYPES.has(input.resolution_type)){i.resolution={type:input.resolution_type,status:'pending',resolution_id:crypto.randomUUID(),flow_name:flow.name,current_approval_level:1,approvers:flow.nodes,approval_history:[],execution_status:'not_started',repair:repair.build(i,r.country,input.resolution_type,input.repair)};return json({success:true});}
    if(input.resolution_type===box.TYPE){assert.equal(input.box_stockin.warehouse_id,warehouse.id);i.resolution={type:box.TYPE,status:'pending',resolution_id:crypto.randomUUID(),flow_name:flow.name,current_approval_level:1,approvers:flow.nodes,approval_history:[],execution_status:'not_started',box_stockin:box.build(i,r.country,warehouse,input.box_stockin)};i.process_type='color_box';return json({success:true});}
    assert.equal(input.resolution_type,'warranty_upgrade_topup');assert.equal(input.upgrade.replacement_sku,'G821');assert.equal(input.upgrade.original_disposition,'returned');
    i.resolution={...newResolution('pending'),upgrade:model.buildUpgrade(input.resolution_type,input.upgrade,i,'ID','G821')};return json({success:true});
  }
  const match=p.match(/^\/api\/records\/([^/]+)\/(resolution-approval|upgrade-execution|box-stockin|repair-execution)$/);
  if(match){const r=records.find(r=>r.id===match[1]),i=r.items[data.item_index??data.item_indexes[0]];
    assert.equal(data.expected_resolution_id,i.resolution.resolution_id);
    if(match[2]==='resolution-approval'){assert.equal(data.expected_level,1);i.resolution.status=data.action==='approve'?'approved':'rejected';i.resolution.approved_at=now();i.resolution.current_approval_level=0;return json({success:true});}
    if(match[2]==='repair-execution'){repair.advance(i,data,{...activeUser,stockin:true,edit:true},now());return json({success:true,item:i});}
    if(match[2]==='box-stockin'){box.complete(i,data,{...activeUser,stockin:true},now());return json({success:true,item:i});}
    const actor={...activeUser,finance:true,edit:true};
    if(['collect','reverse_payment','complete'].includes(data.action))finance.checkActionVersion(i.resolution.upgrade,data);
    if(data.action==='collect'||data.action==='reverse_payment'){
      assert.equal(data.finance_flow_id,financeFlow.id);
      const approvers=finance.snapshotNodes(financeFlow.nodes,[{...reviewer1,finance:true},{...reviewer2,finance:true}],actor.id);
      finance.submit(i,data.action,data,actor,financeFlow,approvers,now());
    }else if(data.action==='finance_decide'){finance.decide(i,data,actor,now());}else if(data.action==='finance_withdraw'){finance.withdraw(i,data,actor,now());}
    else {assert.ok(!finance.pending(i.resolution.upgrade),'pending approval blocks dispatch');model.advanceUpgrade(i,data.action,data,actor,now());}
    return json({success:true,resolution:i.resolution,item:i});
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
 let port='';for(let n=0;n<30&&!port;n++){try{port=fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0];}catch(e){if(!['EBUSY','EPERM','ENOENT'].includes(e.code))throw e;}if(!port)await delay(50);}assert.ok(port,'Chrome debugging port unreadable');const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
 let seq=0;const calls=new Map(),errors=[];
 ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id&&calls.has(m.id)){const {resolve,reject}=calls.get(m.id);calls.delete(m.id);m.error?reject(Error(JSON.stringify(m.error))):resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text+' '+(m.params.exceptionDetails.exception?.description||''));});
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;calls.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(calls.delete(id))reject(Error('CDP timeout: '+method));},15000).unref();});
 const ev=async expression=>{const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const wait=async(expression,label)=>{for(let i=0;i<150;i++){if(await ev(expression))return;await delay(100);}throw Error('Timeout '+label+'; page errors: '+errors.join(' | '));};
 const check=async(expression,label)=>{assert.ok(await ev(expression),label);console.log('PASS',label);};
 const switchActor=async u=>{activeUser=u;await ev("bootstrapSession()");await ev("_recordsCache=null;_cacheTimestamp=0");};
 const approveFinance=async()=>{
   for(const [level,user] of [[1,reviewer1],[2,reviewer2]]){
     await switchActor(user);await ev("showPage('approval');document.getElementById('appr-type').value='finance';renderApproval()");
     await wait("document.getElementById('approval-table-area').textContent.includes('RMA-20261216-0001')",'finance approval task '+level);
     await check("document.getElementById('approval-table-area').querySelectorAll('button.btn-primary').length===1",'one finance pending task at level '+level);
     await ev("document.getElementById('approval-table-area').querySelector('button.btn-primary').click()");
     await wait("!document.getElementById('upgrade-action-modal').classList.contains('hidden')",'review opens');
     await check("document.getElementById('upgrade-action-summary').textContent.includes('Finance flow') && document.getElementById('upgrade-action-summary').textContent.includes('343,500')",'review displays approved amount and flow');
     await ev("submitUpgradeAction('approve')");
     await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')",'finance approval submitted');
     if(level===1)assert.equal(records[0].items[0].resolution.upgrade.finance_approval.status,'pending');
   }
   await switchActor(admin);await ev("showPage('finance')");
 };
 await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Page.navigate',{url:url+'/#page=list'});
 await wait("!!document.querySelector('.sidebar-item[data-page=finance]')",'finance navigation');
 await wait("document.querySelector('#page-list.active #table-area .data-table')",'direct list cold start');
 assert.equal(chartReads,0,'no chart asset for list cold start');assert.equal(excelReads,0,'no Excel asset for list cold start');
 assert.equal(requests.length,0,'startup does not write default or migration records');
 const authIndex=getPaths.indexOf('/api/auth/me');assert.ok(authIndex>=0);
 for(const resource of ['/api/users','/api/roles','/api/products'])assert.ok(!getPaths.slice(0,authIndex).includes(resource),'no pre-auth '+resource);
 await check("Array.from(document.scripts).every(s=>!s.src||new URL(s.src).origin===location.origin)",'no third-party blocking scripts');
 await ev("showEnterSplash()");
 await check("document.getElementById('welcome-screen').style.display==='none'",'repeat entry skips welcome animation');
 await ev("switchLanguage('en-US')");
 await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await wait("document.querySelector('#page-list .lw-stage-strip')&&document.getElementById('list-scope-summary').textContent.length>0",'compact list ready');
 const measure=()=>ev("Math.round(document.getElementById('list-table-section').getBoundingClientRect().top-document.getElementById('page-list').getBoundingClientRect().top)");
 const compactHeight=await measure();console.log('MEASURE compact header CSS px:',compactHeight);assert.ok(compactHeight<=150,'compact desktop header uses at most 150 CSS px');
 const readsBeforeToolbar=recordReads;
 // Layout changes are local only, and never remove actual business data or item selection.
 await check("Array.from(document.querySelectorAll('#table-area thead th:not(.lw-column-hidden)')).map(x=>x.dataset.lwCol).join(',')==='id,sku,qty,processStatus,nextAction,country,date,actions'",'default case view prioritizes eight core columns');
 await ev("document.querySelector('#lw-column-menu summary').click()");
 await check("document.querySelector('[data-col-key=sku]').disabled&&document.querySelector('[data-col-key=processStatus]').disabled&&document.querySelector('[data-col-key=actions]').disabled",'essential columns cannot be hidden');
 await ev("document.querySelector('[data-col-key=orderNo]').click()");
 await check("!document.querySelector('th[data-lw-col=orderNo]').classList.contains('lw-column-hidden')",'optional column toggles instantly');
 const oldWidth=await ev("document.querySelector('th[data-lw-col=sku]').getBoundingClientRect().width");
 await ev("setListColumnWidth('sku',280,true)");
 const newWidth=await ev("document.querySelector('th[data-lw-col=sku]').getBoundingClientRect().width");
 console.log('MEASURE SKU width:',oldWidth,newWidth);
 assert.ok(newWidth>oldWidth+50,'column resizing affects actual rendered width');
 await ev("document.querySelector('th[data-lw-col=sku] .lw-resize').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
 await check("listColumnPrefs().widths.sku===290",'keyboard resize updates width');
 await ev("closeListMenus();switchListMode('item')");
 await wait("!!document.querySelector('th[data-lw-col=select]')",'item mode layout');
 await check("!listColumnPrefs().visible.includes('orderNo')&&!listColumnPrefs().widths.sku",'item and case layouts independent');
 await ev("document.querySelector('#table-area .item-checkbox').checked=true;onItemCheckboxChange();setListColumnVisible('description',true)");
 await check("document.querySelector('#table-area .item-checkbox').checked&&document.getElementById('batch-bar').classList.contains('show')",'layout changes preserve selected item');
 await ev("clearBatchSelection();resetListColumns();switchListMode('record')");
 await wait("!document.querySelector('th[data-lw-col=select]')&&!!document.querySelector('th[data-lw-col=sku]')",'case layout restored');
 await check("listColumnPrefs().visible.includes('orderNo')&&listColumnPrefs().widths.sku===290",'switching modes restores case preferences');
 await ev("_listColumnsPrefs=null;_listColumnsOwner='';applyListColumns()");
 await check("listColumnPrefs().visible.includes('orderNo')&&listColumnPrefs().widths.sku===290",'preferences reload from storage');
 await ev("showAllListColumns()");
 await check("document.querySelectorAll('#table-area thead th:not(.lw-column-hidden)').length===16",'all original fields can be restored');
 await ev("resetListColumns()");
 await check("document.querySelectorAll('#table-area thead th:not(.lw-column-hidden)').length===8&&!listColumnPrefs().widths.sku",'reset restores default columns and widths');
 await ev("closeListMenus()");
 const grip=await ev("(()=>{const r=document.querySelector('th[data-lw-col=sku] .lw-resize').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
 await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:grip.x,y:grip.y});
 await cdp('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:grip.x,y:grip.y});
 await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:grip.x+60,y:grip.y});
 await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:grip.x+60,y:grip.y});
 await check("listColumnPrefs().widths.sku>180&&document.getElementById('page-list').classList.contains('active')",'pointer drag resizes column without opening a record');
 await ev("document.querySelector('th[data-lw-col=sku] .lw-resize').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));");
 await check("!listColumnPrefs().widths.sku",'double click resets individual column width');
 await ev("setListColumnVisible('orderNo',true);setListColumnWidth('sku',275,true)");
 assert.equal(recordReads,readsBeforeToolbar,'column layout changes do not fetch records');
 await check("document.querySelectorAll('.lw-stage-strip > button').length===4&&document.getElementById('lw-advanced').classList.contains('hidden')&&!document.getElementById('lw-stage-menu').open",'four primary stages with advanced controls collapsed');
 await ev("document.getElementById('lw-stage-summary').click()");
 await check("document.getElementById('lw-stage-menu').open&&document.querySelector('[data-stage=pendingProcessing]').getBoundingClientRect().height>0",'stage menu exposes exact queues');
 await ev("document.getElementById('lw-stage-summary').focus();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
 await check("!document.getElementById('lw-stage-menu').open&&document.activeElement.id==='lw-stage-summary'",'Escape closes stage popover and restores focus');
 await ev("document.getElementById('lw-filter-toggle').click();document.getElementById('list-risk-filter').value='pending';renderList()");
 await wait("document.querySelectorAll('#lw-chips button').length===1",'advanced filter creates removable chip');
 await ev("toggleListAdvanced(false,true)");
 await check("document.getElementById('lw-advanced').classList.contains('hidden')&&document.getElementById('lw-filter-count').textContent==='1'&&document.querySelector('#lw-chips button').textContent.includes('×')",'collapsed filter retains visible active condition');
 await ev("document.querySelector('#lw-chips button').click()");
 await wait("document.getElementById('lw-chips').classList.contains('hidden')",'individual chip clears filter');
 assert.equal(recordReads,readsBeforeToolbar,'warm toolbar filters reuse record cache');
 await ev("setQuickFilter('unresolved')");
 await wait("document.querySelector('[data-stage=unresolved]').getAttribute('aria-pressed')==='true'",'unresolved tab selected');
 await check("document.querySelector('[data-stage=unresolved] .qf-count').textContent==='5'",'unresolved counts unique valid open cases');
 await ev("document.getElementById('lw-actions-menu').querySelector('summary').click()");
 await check("document.getElementById('lw-actions-menu').open&&document.getElementById('btn-export-list').getBoundingClientRect().height>0",'secondary actions accessible on demand');
 await ev("document.getElementById('lw-filter-toggle').click()");
 await check("!document.getElementById('lw-actions-menu').open",'opening filters closes other menu');
 await ev("toggleListAdvanced(false);document.documentElement.dataset.theme='dark';document.getElementById('lw-stage-summary').click()");
 await check("getComputedStyle(document.querySelector('#lw-stage-menu .lw-popover')).backgroundColor!=='rgba(0, 0, 0, 0)'",'dark menu has opaque background');
 await ev("closeListMenus();document.documentElement.dataset.theme='light'");
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:740,deviceScaleFactor:1,mobile:false});
 await delay(350);
 await check("document.querySelector('.lw-workbench').scrollWidth<=document.querySelector('.lw-workbench').clientWidth+2",'compact toolbar fits small viewport');
 await ev("document.getElementById('lw-stage-summary').click()");
 await check("(()=>{const r=document.querySelector('#lw-stage-menu .lw-popover').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>0})()",'small screen stage menu stays inside viewport');
 await ev("closeListMenus();document.getElementById('lw-actions-menu').querySelector('summary').click()");
 await check("(()=>{const r=document.querySelector('#lw-actions-menu .lw-popover').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>0})()",'small screen action menu stays inside viewport');
 await ev("closeListMenus();document.querySelector('#lw-column-menu summary').click()");
 await check("(()=>{const r=document.querySelector('#lw-column-menu .lw-popover').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>0})()",'small screen column menu stays inside viewport');
 await ev("closeListMenus()");
 await cdp('Emulation.clearDeviceMetricsOverride');await ev("setQuickFilter('todo');switchLanguage('id-ID')");
 await wait("document.querySelector('[data-stage=unresolved] .qf-label')?.textContent==='Belum selesai'",'Indonesian unresolved tab');
 await check("document.getElementById('lw-filter-toggle').getAttribute('aria-label')==='Filter'",'Indonesian filter accessibility label');
 await ev("switchLanguage('zh-CN')");await wait("document.querySelector('[data-stage=unresolved] .qf-label')?.textContent==='未完成'",'Chinese unresolved tab');
 await ev("switchLanguage('en-US')");await wait("document.querySelector('[data-stage=unresolved] .qf-label')?.textContent==='Unresolved'",'English unresolved tab restored');
 holdChart=true;
 await ev("showPage('overview')");
 await wait("!!_ovData&&!!document.querySelector('.ov-pcs-grid')",'overview metrics before chart library');
 assert.ok(await ev("typeof Chart==='undefined'"),'chart still blocked by isolated test');
 holdChart=false;
 await wait("typeof Chart==='function'&&Chart.version==='4.4.7'&&!!chartTrend30",'actual Chart.js renders');
 assert.equal(chartReads,1,'chart asset loaded once');
 assert.equal(excelReads,0,'overview never loads Excel');
 // Mixed brand, multi-quantity, drafts/rejections and country filtering without changing existing fixture state.
 const mixed=record(87);mixed.items=[{...original,sku_code:'G831',quantity:4,process_progress:'completed'},{...original,sku_code:'NETAC-X',quantity:9},{...original,sku_code:'G821',quantity:2}];
 const draft={...record(86),status:'草稿',items:[{...original,quantity:7}]},reject={...record(85),status:'审批拒绝',items:[{...original,quantity:3}]},my={...record(84),country:'MY',items:[{...original,quantity:11}]},unknown={...record(83),items:[{...original,sku_code:'UNKNOWN',quantity:8}]};
 records.push(mixed,draft,reject,my,unknown);products.push({id:'netac',sku_code:'NETAC-X',brand:'Netac'});
 await ev("invalidateRecords();renderOverview()");
 await wait("!!_ovData&&Array.from(document.querySelector('#ov-brand-filter').options).some(x=>x.value==='netac')",'mixed brands loaded');
 await ev("document.getElementById('ov-brand-filter').value='redragon';document.getElementById('ov-country-filter').value='ID';renderOverview()");
 await wait("!!_ovData&&!!chartStageDonut",'filtered metrics and charts ready');
 await check("_ovData.total===12&&_ovData.completed===4&&_ovData.open===8&&_ovData.caseCount===6&&_ovData.excluded.draft===7&&_ovData.excluded.rejected===3&&_ovData.excluded.unknownBrand===8",'PCS and country/brand scope reconcile');
 await check("chartStageDonut.data.datasets[0].data.reduce((s,n)=>s+n,0)===_ovData.total&&chartSkuTop10.data.labels.every(s=>['G831','G821'].includes(s))",'donut totals and SKU chart match selected brand');
 await ev("showOverviewDrill('total')");
 await check("document.getElementById('ov-drill-rows').textContent.includes('G821')&&!document.getElementById('ov-drill-rows').textContent.includes('NETAC-X')",'drilldown contains exact filtered rows');
 records.splice(records.length-5,5);products.pop();
 await ev("invalidateRecords();resetOverviewFilter()");
 await wait("!!_ovData&&_ovData.total===6",'overview fixture restored');
 failExcel=true;
 await check("ensureExcel().then(v=>v===false)",'Excel asset failure is handled');
 failExcel=false;
 await check("Promise.all([ensureExcel(),ensureExcel(),ensureExcel()]).then(a=>a.every(Boolean)&&XLSX.version==='0.20.3')",'actual Excel library retries and coalesces');
 assert.equal(excelReads,2,'one failed attempt and one retry only');
 await check("(async()=>{const original=XLSX.writeFile;let captured;XLSX.writeFile=(wb,name)=>{captured={wb,name}};try{await downloadProductTemplate();const bytes=XLSX.write(captured.wb,{bookType:'xlsx',type:'array'});const reopened=XLSX.read(bytes,{type:'array'});return captured.name.endsWith('.xlsx')&&XLSX.utils.sheet_to_json(reopened.Sheets[reopened.SheetNames[0]],{header:1})[1][0]==='IPHONE15-PRO-128';}finally{XLSX.writeFile=original;}})()",'actual Excel template write and read round-trip');
 // State classification and export must share exactly the same scoped item set.
 const stageMix=record(76);stageMix.items=[
  {...original,quantity:2},
  {...original,quantity:3,resolution:newResolution('pending')},
  {...original,quantity:4,resolution:newResolution('approved')},
  {...original,quantity:5,process_progress:'completed'},
  {...original,quantity:6,resolution:{type:'customer_replacement',status:'rejected',execution_status:'not_started'}},
  {...original,quantity:7,resolution:{type:box.TYPE,status:'approved',execution_status:'not_started',box_stockin:box.build({...original,return_reason:'彩盒损坏',quantity:7},'ID',warehouse,{warehouse_id:warehouse.id,quality_confirmed:true,quality_note:'Inspection'})}},
  {...original,quantity:8,resolution:{type:'factory_repair_return_warehouse',status:'approved',execution_status:'in_progress',repair:{stage:'stockin',events:[],sku:'G831',quantity:8,country:'ID',factory:'test'}}}
 ];
 const stageDraft={...record(77),status:'草稿'},stageReject={...record(78),status:'审批拒绝'},stageReturn={...record(79),status:'待一级审批',current_approval_level:1,approver_level1_id:admin.id};
 records.push(stageMix,stageDraft,stageReject,stageReturn);
 await ev("invalidateRecords();showPage('list');clearListFilter();switchListMode('item');document.getElementById('search-input').value='RMA-20261216-00076';renderList()");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===7",'mixed stage fixture loaded');
 await check("document.querySelector('[data-stage=pendingProcessing] .qf-count').textContent==='2'&&document.querySelector('[data-stage=resolutionApproval] .qf-count').textContent==='1'&&document.querySelector('[data-stage=processing] .qf-count').textContent==='3'&&document.querySelector('[data-stage=completed] .qf-count').textContent==='1'&&document.querySelector('[data-stage=financePending] .qf-count').textContent==='1'&&document.querySelector('[data-stage=boxStockin] .qf-count').textContent==='2'",'mutually exclusive main stages and exact processing subqueues');
 await ev("setQuickFilter('pendingProcessing')");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===2",'pending only matching items');
 await check("Array.from(document.querySelectorAll('#table-area .item-checkbox')).map(x=>Number(x.dataset.itemIndex)).join(',')==='0,4'&&document.getElementById('list-scope-summary').textContent.includes('8 PCS')",'rejected resolution returns to pending; exact indices and quantities');
 await check("(async()=>{const original=XLSX.writeFile;let captured;XLSX.writeFile=(wb)=>captured=wb;try{await exportAftersalesExcel();const rows=XLSX.utils.sheet_to_json(captured.Sheets[captured.SheetNames[0]],{header:1});return rows.length===3&&rows.slice(1).reduce((n,r)=>n+r[9],0)===8;}finally{XLSX.writeFile=original;}})()",'export uses same selected item scope');
 await ev("switchListMode('record')");
 await wait("document.querySelectorAll('#table-area tbody tr').length===1&&!document.querySelector('#table-area .item-checkbox')",'matched case mode');
 await check("document.querySelector('[data-stage=pendingProcessing] .qf-count').textContent==='1'&&document.getElementById('list-scope-summary').textContent.includes('8 PCS')",'case mode counts unique cases and retains filtered PCS');
 await ev("setQuickFilter('boxStockin')");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===2",'stock-in subqueue includes box and repair stock-in');
 await check("Array.from(document.querySelectorAll('#table-area .item-checkbox')).map(x=>Number(x.dataset.itemIndex)).join(',')==='5,6'",'stock-in queue preserves original indices');
 await ev("document.getElementById('search-input').value='RMA-20261216-00079';setQuickFilter('pendingApproval')");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===1&&document.getElementById('table-area').textContent.includes('RMA-20261216-00079')",'pending return approval stays in list');
 await check("document.getElementById('page-list').classList.contains('active')&&document.querySelector('[data-stage=pendingProcessing] .qf-count').textContent==='0'",'pending return approval not counted as processing');
 records.splice(records.length-4,4);await ev("invalidateRecords();clearListFilter();switchListMode('record')");
 await ev("showPage('approval-flows')");
 await wait("!!document.querySelector('button[onclick=\"createFinanceApprovalFlow(this)\"]')",'new finance flow button');
 await ev("document.querySelector('button[onclick=\"createFinanceApprovalFlow(this)\"]').click()");
 await wait("document.getElementById('af-flow-type')?.value==='finance_approval'&&_afFlows[_afCurrentIdx]?.id.startsWith('created-finance')",'disabled finance draft created');
 await ev("selectFlowNode(0)");await check("!!document.querySelector('.af-config-panel') && _afFlows[_afCurrentIdx].enabled===false",'finance node editor and disabled draft');
 await ev("showPage('finance')");
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('RMA-20261216-0001')",'finance data');
 await check("document.getElementById('upgrade-finance-summary').textContent.includes('343,500')",'finance summary exact amount');
 await check("!document.getElementById('upgrade-finance-export').classList.contains('hidden')",'authorized CSV export button');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'collect')");
 await check("document.getElementById('upgrade-action-amount').value==='343500' && !!document.getElementById('upgrade-action-date').value && getComputedStyle(document.getElementById('upgrade-action-reject')).display==='none'",'collection modal amount/date and hidden reject');
 await wait("document.getElementById('upgrade-finance-flow').value==='test-finance'",'finance flow default');
 await ev("document.getElementById('upgrade-action-ref').value='TEST-BANK-001'; submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden') && document.getElementById('upgrade-finance-table').textContent.includes('Payment approval pending')",'receipt submitted for review');
 assert.equal(records[0].items[0].resolution.upgrade.payment,null);
 await check("document.getElementById('upgrade-finance-summary').textContent.includes('Outstanding: IDR 343,500')",'pending receipt is not counted as paid');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'finance_withdraw')");
 await check("!!document.getElementById('upgrade-action-comment')",'withdrawal form opens');
 await ev("document.getElementById('upgrade-action-comment').value='Incorrect input';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('Finance request withdrawn')",'withdrawal releases request');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'collect')");
 await wait("document.getElementById('upgrade-finance-flow').value==='test-finance'",'resubmit flow');
 await ev("document.getElementById('upgrade-action-ref').value='TEST-BANK-001';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('Payment approval pending')",'resubmitted receipt');
 await approveFinance();
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('TEST-BANK-001')",'terminal approval refresh');
 await check("document.getElementById('upgrade-finance-summary').textContent.includes('Outstanding: IDR 0')",'outstanding updates to zero');
 const csv=await ev("(async()=>{const saved=URL.createObjectURL,click=HTMLAnchorElement.prototype.click,revoke=URL.revokeObjectURL;let blob;URL.createObjectURL=b=>{blob=b;return 'blob:test'};URL.revokeObjectURL=()=>{};HTMLAnchorElement.prototype.click=()=>{};try{exportUpgradeFinance();return await blob.text();}finally{URL.createObjectURL=saved;URL.revokeObjectURL=revoke;HTMLAnchorElement.prototype.click=click;}})()");
 assert.ok(csv.includes('Actual receipt date')&&csv.includes('343500')&&csv.includes('TEST-BANK-001'));console.log('PASS CSV export content');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'reverse_payment')");
 await check("document.getElementById('upgrade-action-fields').textContent.includes('does not refund')",'correction warning');
 await wait("document.getElementById('upgrade-finance-flow').value==='test-finance'",'reversal approval flow');
 await ev("document.getElementById('upgrade-action-reverse-reason').value='Wrong reference';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')&&document.getElementById('upgrade-finance-table').textContent.includes('Payment correction approval pending')",'reversal pending');
 assert.equal(records[0].items[0].resolution.upgrade.payment.reference,'TEST-BANK-001');
 await approveFinance();
 await wait("document.getElementById('upgrade-finance-summary').textContent.includes('Outstanding: IDR 343,500')",'approved receipt correction updates balance');
 assert.equal(records[0].items[0].resolution.upgrade.payment_history[0].payment.reference,'TEST-BANK-001');
 await ev("openUpgradeAction('RMA-20261216-0001',0,'collect')");
 await wait("document.getElementById('upgrade-finance-flow').value==='test-finance'",'re-collection flow');
 await ev("document.getElementById('upgrade-action-ref').value='TEST-BANK-002';submitUpgradeAction()");
 await wait("document.getElementById('upgrade-action-modal').classList.contains('hidden')&&document.getElementById('upgrade-finance-table').textContent.includes('Payment approval pending')",'re-collection pending');
 await approveFinance();
 await wait("document.getElementById('upgrade-finance-table').textContent.includes('TEST-BANK-002')",'re-collection approved');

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
 await ev("showPage('approval');document.getElementById('appr-type').value='all'; approveResolutionItem('RMA-20261216-0003',0)");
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
 await ev("showPage('list');openBatchProcessForItem('RMA-20261216-0004',0)");
 await wait("!document.getElementById('batch-process-modal').classList.contains('hidden')&&document.getElementById('box-stockin-warehouse').value==='test-wh'",'box stock-in plan and warehouse loaded');
 await check("document.getElementById('batch-resolution-type').value==='damaged_packaging_stockin'&&getComputedStyle(document.getElementById('box-stockin-fields')).display!=='none'&&getComputedStyle(document.getElementById('upgrade-fields')).display==='none'",'box route selected without unrelated inputs');
 await ev("document.getElementById('box-stockin-quality').checked=true;document.getElementById('box-stockin-note').value='Tested functional and complete';submitBatchProcess()");
 await wait("document.getElementById('batch-process-modal').classList.contains('hidden')",'box plan submitted');
 await ev("showPage('approval');approveResolutionItem('RMA-20261216-0004',0)");
 await wait("!document.getElementById('box-action-modal').classList.contains('hidden')",'box approval modal');
 await check("document.getElementById('box-action-summary').textContent.includes('Isolated damaged packaging warehouse')&&document.getElementById('box-action-summary').textContent.includes('Tested functional and complete')",'review shows approved warehouse and inspection');
 await ev("submitBoxAction('approve')");
 await wait("document.getElementById('box-action-modal').classList.contains('hidden')",'box plan approved');
 assert.equal(boxRecord.items[0].process_progress,'pending');
 await ev("showPage('list');setQuickFilter('boxStockin')");
 await wait("document.getElementById('table-area').textContent.includes('RMA-20261216-0004')",'pending stock-in queue');
 await check("listMode==='item'&&document.getElementById('mode-by-item').classList.contains('active')&&!document.getElementById('table-area').textContent.includes('RMA-20261216-0001')",'pending queue shows matching rows only');
 await ev("showPage('detail','RMA-20261216-0004');openBoxAction('RMA-20261216-0004',0,'confirm')");
 await wait("!document.getElementById('box-action-modal').classList.contains('hidden')",'stock-in confirmation opens');
 await check("document.getElementById('box-action-qty').value==='2'&&!!document.getElementById('box-action-date').value&&!document.getElementById('box-action-verified').checked",'quantity/date and explicit verification');
 await ev("document.getElementById('box-action-ref').value='TEST-IN-01';document.getElementById('box-action-line').value='1';document.getElementById('box-action-verified').checked=true;submitBoxAction()");
 await wait("document.getElementById('box-action-modal').classList.contains('hidden')",'stock-in confirmation saved');
 assert.equal(boxRecord.items[0].process_progress,'completed');assert.equal(boxRecord.items[0].resolution.box_stockin.receipt.reference,'TEST-IN-01');
 await ev("openBoxAction('RMA-20261216-0004',0,'view')");
 await wait("!document.getElementById('box-action-modal').classList.contains('hidden')",'completed stock-in view');
 await check("document.getElementById('box-action-summary').textContent.includes('TEST-IN-01')&&document.getElementById('box-action-confirm').classList.contains('hidden')",'completed receipt read-only');
 await ev("closeBoxAction();switchLanguage('id-ID')");
 await check("t('boxStockin.confirmStockin')==='Konfirmasi stok masuk'",'Indonesian stock-in translation');
 await ev("switchLanguage('en-US');showPage('list');openBatchProcessForItem('RMA-20261216-0005',0)");
 await wait("!document.getElementById('batch-process-modal').classList.contains('hidden')",'repair plan opens');
 await ev("document.getElementById('batch-resolution-type').value='factory_repair_return_warehouse';toggleResolutionFields();document.getElementById('repair-plan-factory').value='Isolated Repair Factory';document.getElementById('repair-plan-note').value='Repair and stock in'");
 await check("getComputedStyle(document.getElementById('repair-plan-fields')).display!=='none'&&getComputedStyle(document.getElementById('box-stockin-fields')).display==='none'",'repair fields only');
 await ev("submitBatchProcess()");
 await wait("document.getElementById('batch-process-modal').classList.contains('hidden')",'repair plan submitted');
 await ev("showPage('approval');approveResolutionItem('RMA-20261216-0005',0)");
 await wait("!document.getElementById('repair-action-modal').classList.contains('hidden')",'repair approval opens');
 await check("document.getElementById('repair-action-summary').textContent.includes('Isolated Repair Factory')",'repair approval includes factory');
 await ev("submitRepairAction('approve')");
 await wait("document.getElementById('repair-action-modal').classList.contains('hidden')",'repair approval saved');
 await ev("showPage('list');setQuickFilter('repairOpen')");
 await wait("document.getElementById('table-area').textContent.includes('RMA-20261216-0005')",'repair work queue');
 await check("listMode==='item'&&!document.getElementById('table-area').textContent.includes('RMA-20261216-0004')",'only matching repair items in queue');
 const stages=['dispatch','factory_receive','repair_result','repair_blocked','return_dispatch','receive_return','stockin'];
 for(const [i,stage] of stages.entries()){
   await ev("openRepairAction('RMA-20261216-0005',0,'execute')");
   await wait("!document.getElementById('repair-action-modal').classList.contains('hidden')",'repair step '+stage);
   await check("repairContext.stage==="+JSON.stringify(stage)+"&&document.getElementById('repair-action-qty').value==='1'",'current stage and quantity '+stage);
   await ev("document.getElementById('repair-action-ref').value='REPAIR-TEST-"+i+"';if(document.getElementById('repair-action-result'))document.getElementById('repair-action-result').value='"+(stage==='repair_result'?'not_repaired':'repaired')+"';if(document.getElementById('repair-action-note'))document.getElementById('repair-action-note').value='Actual inspection';if(document.getElementById('repair-action-warehouse'))document.getElementById('repair-action-warehouse').value='WH-01';if(document.getElementById('repair-action-line'))document.getElementById('repair-action-line').value='1';if(document.getElementById('repair-action-verified'))document.getElementById('repair-action-verified').checked=true;submitRepairAction()");
   await wait("document.getElementById('repair-action-modal').classList.contains('hidden')",'repair stage saved '+stage);
   if(stage==='repair_result')assert.equal(repairRecord.items[0].resolution.repair.stage,'repair_blocked');
 }
 assert.equal(repairRecord.items[0].process_progress,'completed');assert.equal(repairRecord.items[0].resolution.repair.events.length,7);
 await ev("openRepairAction('RMA-20261216-0005',0,'view')");
 await wait("!document.getElementById('repair-action-modal').classList.contains('hidden')",'completed repair history opens');
 await check("document.getElementById('repair-action-summary').textContent.includes('REPAIR-TEST-6')&&document.getElementById('repair-action-confirm').classList.contains('hidden')",'repair execution history read-only');
 await ev("closeRepairAction();switchLanguage('id-ID')");
 await check("t('repair.stages.factory_receive')==='Konfirmasi penerimaan pabrik'",'Indonesian repair stage translation');
 // Mac UX regression: cache isolation, request coalescing, true item pagination, selection state, errors, stale render and keyboard.
 await ev("switchLanguage('en-US');closeRepairAction()");
 let beforeReads=recordReads;
 await ev("invalidateRecords();Promise.all([getRecords(true),getRecords(true),getRecords(true),getRecords(true)])");
 assert.equal(recordReads-beforeReads,1,'four concurrent record reads coalesce into one request');
 beforeReads=recordReads;
 await ev("Promise.all([getRecords(true),getRecords(true)])");
 assert.equal(recordReads,beforeReads,'warm reads avoid the network');
 await check("(async()=>{const stamp=_cacheTimestamp;_resourceTimes.products=0;await getProducts();return _cacheTimestamp===stamp;})()",'product refresh does not extend records cache');
 const many=record(99);many.items=Array.from({length:45},(_,i)=>({...original,sku_code:'UX-'+String(i).padStart(2,'0')}));many.total_quantity=45;records.push(many);
 await ev("invalidateRecords();showPage('list');clearListFilter();switchListMode('item');listPageSize=20;document.getElementById('search-input').value='RMA-20261216-00099';renderList()");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===20",'first item page size');
 await check("Array.from(document.querySelectorAll('#table-area .item-checkbox')).every((el,i)=>Number(el.dataset.itemIndex)===i)",'first page preserves real item indices');
 await ev("document.querySelector('#table-area .item-checkbox').checked=true;onItemCheckboxChange()");
 await check("document.getElementById('select-all-items').indeterminate&&document.getElementById('batch-bar').classList.contains('show')&&document.getElementById('batch-bar').querySelector('[data-i18n=\"list.batch.selected\"]').dataset.i18nParams==='{\"count\":1}'",'partial selection and localized count');
 await ev("listPage=3;renderList()");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===5",'last item page size');
 await check("Number(document.querySelector('#table-area .item-checkbox').dataset.itemIndex)===40&&!document.getElementById('batch-bar').classList.contains('show')",'last page real indices, no hidden selected count');
 await ev("listPage=99;renderList()");
 await wait("listPage===3",'clamp out-of-range page');
 recordReadFailure=true;
 await ev("invalidateRecords();renderList()");
 await wait("!!document.querySelector('#table-area .ux-read-error')",'network failure is not an empty dataset');
 recordReadFailure=false;
 await ev("document.querySelector('#table-area .ux-read-error button').click()");
 await wait("document.querySelectorAll('#table-area .item-checkbox').length===5",'retry restores current filter and page');
 recordReadDelay=180;
 beforeReads=recordReads;
 await ev("invalidateRecords();window.__uxOld=getRecords(true);true");
 for(let i=0;i<100&&recordReads===beforeReads;i++)await delay(10);
 assert.ok(recordReads>beforeReads,'old request dispatched');
 many.items[0].fault_description='fresh-after-mutation';
 recordReadDelay=0;
 await ev("invalidateRecords();getRecords(true)");
 await check("window.__uxOld.then(x=>x.find(r=>r.id==='RMA-20261216-00099').items[0].fault_description==='fresh-after-mutation')",'in-flight stale response cannot overwrite current records');
 await ev("clearListFilter();showPage('detail','RMA-20261216-0004');showPage('detail','RMA-20261216-0005')");
 await wait("document.getElementById('detail-title').textContent.includes('0005')&&document.getElementById('detail-content').textContent.includes('REPAIR-TEST-6')",'rapid detail navigation shows only latest record');
 await ev("openRepairAction('RMA-20261216-0005',0,'view')");
 await wait("!document.getElementById('repair-action-modal').classList.contains('hidden')&&document.activeElement.classList.contains('modal-close')",'dialog focuses accessible close control');
 await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
 await wait("document.getElementById('repair-action-modal').classList.contains('hidden')",'escape dismisses view dialog');
 await ev("showFlash('UX isolated duplicate','info');showFlash('UX isolated duplicate','info')");
 await check("Array.from(document.querySelectorAll('#toast-container .toast')).filter(x=>x.dataset.message==='UX isolated duplicate').length===1",'identical toast deduplicated');
 // Shared dialog and new-record safety tests.
 await ev("showPage('list');clearListFilter()");
 await wait("!!document.querySelector('#btn-new-record-table')",'record form trigger ready');
 holdFlows=true;
 await ev("document.getElementById('btn-new-record-table').focus();window.__openForm=openRecordForm();true");
 await wait("_formPreparing&&document.getElementById('form-submit-btn').disabled",'record form preparation blocks submit');
 await check("document.querySelector('.record-fs-body').inert&&document.getElementById('record-form-modal').getAttribute('aria-busy')==='true'",'record form loading state');
 await ev("closeRecordForm();window.__secondForm=openRecordForm();true");
 holdFlows=false;
 await wait("!_formPreparing&&document.querySelectorAll('#detail-items-tbody tr').length===1",'new form ready after rapid close and reopen');
 await check("!document.getElementById('form-submit-btn').disabled&&_activeFlowId==='test-return'&&currentTempRecordId!=null",'only current form data applied');
 await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
 await check("!document.getElementById('record-form-modal').classList.contains('hidden')",'Escape cannot discard record editor');
 await ev("_formSubmitting=true;setFormButtonsBusy('form-draft-btn','form.btnSavingDraft');closeRecordForm();showPage('approval')");
 await check("!document.getElementById('record-form-modal').classList.contains('hidden')&&document.getElementById('form-draft-btn').disabled&&document.querySelector('.record-fs-body').inert",'pending save cannot close or navigate');
 await ev("_formSubmitting=false;resetFormButtons();closeRecordForm();openProductImportModal()");
 await wait("!document.getElementById('product-import-modal').classList.contains('hidden')&&document.activeElement.closest('#product-import-modal')",'legacy import modal gets focus');
 await check("document.querySelector('#product-import-modal .ux-dialog-panel').getAttribute('role')==='dialog'",'legacy modal accessible title and panel');
 holdBulk=true;
 await ev("pendingImportProducts=[{sku_code:'UX-IMPORT',brand:'Test'}];document.getElementById('btn-confirm-import').disabled=false;window.__bulk=confirmProductImport();confirmProductImport();closeProductImportModal();true");
 await wait("dialogBusy.has('product-import-modal')",'bulk submit locked');
 await check("!document.getElementById('product-import-modal').classList.contains('hidden')&&document.getElementById('btn-confirm-import').disabled",'in-flight import cannot close or resubmit');
 holdBulk=false;await ev("window.__bulk");
 assert.equal(bulkCount,1,'duplicate bulk click produces one request');
 await check("!dialogBusy.has('product-import-modal')&&document.getElementById('btn-confirm-import').disabled&&pendingImportProducts.length===0",'completed import cannot be submitted twice');
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:740,deviceScaleFactor:1,mobile:false});
 await ev("closeProductImportModal();openImportDialog()");
 await wait("!document.getElementById('import-modal').classList.contains('hidden')",'small-screen dialog shown');
 await check("(()=>{const r=document.querySelector('#import-modal .ux-dialog-panel').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.top>=0;})()",'small-screen dialog stays in viewport');
 await cdp('Emulation.clearDeviceMetricsOverride');
 await wait("!document.getElementById('import-modal').classList.contains('hidden')&&document.activeElement.closest('#import-modal')",'legacy record import focus');
 await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
 await wait("document.getElementById('import-modal').classList.contains('hidden')",'Escape closes record import');
 // Ordinary replacement uses the same approval attempt token, without changing its terminal rule.
 const ordinary=record(88);ordinary.items[0].resolution={type:'customer_replacement',status:'pending',resolution_id:'ordinary-attempt-test',current_approval_level:1,approvers:flow.nodes,approval_history:[],execution_status:'not_started',execution_history:[]};records.push(ordinary);
 await ev("invalidateRecords();getRecords(true)");
 const previousRequests=requests.length;
 await ev("(async()=>{const c=window.confirm,p=window.prompt;window.confirm=()=>true;window.prompt=()=> 'Isolated approval';try{await approveResolutionItem('RMA-20261216-00088',0);}finally{window.confirm=c;window.prompt=p;}})()");
 const ordinaryRequest=requests.slice(previousRequests).find(x=>x.p.endsWith('/00088/resolution-approval')||x.p.includes('RMA-20261216-00088/resolution-approval'));
 assert.ok(ordinaryRequest,'ordinary approval submitted');assert.equal(ordinaryRequest.data.expected_resolution_id,'ordinary-attempt-test');assert.equal(ordinaryRequest.data.expected_level,1);
 console.log('PASS ordinary replacement frontend includes approval level and attempt ID');
 // Verify only the intended record is written, including errors and partial imports.
 await ev("showPage('list');openRecordForm()");
 await wait("!_formPreparing&&document.querySelector('#detail-items-tbody .sku-input')",'actual new form loaded');
 await ev("document.querySelector('#detail-items-tbody .sku-input').value='G831';document.querySelector('#detail-items-tbody .qty-input').value='2'");
 let formStart=requests.length;failSaveAt=saveCount+1;
 await ev("saveAsDraft()");
 await check("!document.getElementById('record-form-modal').classList.contains('hidden')&&document.querySelector('#center-action-result.crc-error')&&document.querySelector('#detail-items-tbody .sku-input').value==='G831'",'draft failure retains form and shows error');
 assert.equal(requests.slice(formStart).filter(x=>x.p==='/api/records').length,1);
 failSaveAt=0;formStart=requests.length;
 await ev("saveAsDraft()");
 await check("document.getElementById('record-form-modal').classList.contains('hidden')&&document.querySelector('#center-action-result.crc-success')",'draft success closes only after acknowledgment');
 assert.equal(requests.slice(formStart).filter(x=>x.p.startsWith('/api/records')).length,1,'actual draft saves only one record');
 await ev("openRecordForm()");
 await wait("!_formPreparing&&document.querySelector('#detail-items-tbody .sku-input')",'second form ready');
 await ev("document.querySelector('#detail-items-tbody .sku-input').value='G831';document.querySelector('#detail-items-tbody .qty-input').value='1'");
 uncertainSaveAt=saveCount+1;formStart=requests.length;
 await ev("Promise.all([saveAsDraft(),saveAsDraft()])");
 await check("_formSaveUncertain&&document.getElementById('form-draft-btn').disabled&&!document.getElementById('record-save-uncertain').classList.contains('hidden')",'uncertain save visibly blocks repeated form submission');
 assert.equal(requests.slice(formStart).filter(x=>x.p==='/api/records').length,1);
 uncertainSaveAt=0;await ev("closeRecordForm()");
 let previous=requests.length;
 await ev("(async()=>{const r={id:genTempId(),country:'ID',status:'草稿',items:[]};await saveRecordAsync(r);return r.id;})()");
 let writes=requests.slice(previous);assert.equal(writes.length,1);assert.equal(writes[0].p,'/api/records');assert.ok(writes[0].data.temp_record_id.startsWith('tmp_'));
 previous=requests.length;
 await check("saveRecordAsync({id:'RMA-MISSING',record_revision:'old'}).then(()=>false,e=>e.status===404)",'missing permanent record never recreated');
 assert.equal(requests.slice(previous).length,1);assert.equal(requests.at(-1).p,'/api/records/RMA-MISSING');
 previous=requests.length;
 await check("saveRecordAsync({id:genTempId(),country:'ID',status:'草稿',items:[]}).then(()=>true,()=>false)",'direct temporary creation succeeds');
 assert.equal(requests.slice(previous).length,1);
 failSaveAt=saveCount+2;
 await ev("openImportDialog();pendingRecordImports=Array.from({length:3},()=>({id:genTempId(),country:'ID',status:'草稿',items:[]}));confirmRecordImport()");
 await check("pendingRecordImports.length===2&&document.getElementById('import-result').textContent.includes('1')",'partial import retains only unconfirmed rows');
 failSaveAt=0;previous=requests.length;
 await ev("confirmRecordImport()");
 assert.equal(requests.slice(previous).filter(x=>x.p==='/api/records').length,2,'retry writes only remaining import records');
 await check("pendingRecordImports.length===0",'all confirmed import rows removed');
 uncertainSaveAt=saveCount+1;previous=requests.length;
 await ev("pendingRecordImports=[{id:genTempId(),country:'ID',status:'草稿',items:[]}];confirmRecordImport()");
 await check("pendingRecordImports[0]._saveUncertain===true",'ambiguous result retained and blocked');
 await ev("confirmRecordImport()");
 assert.equal(requests.slice(previous).filter(x=>x.p==='/api/records').length,1,'uncertain import not repeated');
 uncertainSaveAt=0;await ev("closeImportDialog()");
 activeUser={...admin,id:'test-viewer',roleId:'role_viewer',role_id:'role_viewer',permissions:['record_view']};
 await ev("bootstrapSession()");
 await check("_recordsCache===null&&upgradeFinanceRows.length===0&&document.getElementById('detail-content').textContent===''&&!hasPermission('resolution_finance_confirm')",'account change clears prior data and uses authenticated permissions');
 await ev("renderSidebar()");
 await check("!document.querySelector('.sidebar-item[data-page=finance]')",'viewer has no finance navigation');
 await ev("showPage('list')");await wait("!!document.querySelector('.lw-stage-strip')",'viewer compact list');await check("document.getElementById('lw-actions-menu').classList.contains('hidden')&&getComputedStyle(document.getElementById('btn-new-record-table')).display==='none'",'read-only viewer has no unavailable toolbar actions');
 await check("!listColumnPrefs().visible.includes('orderNo')&&!listColumnPrefs().widths.sku",'different account does not inherit column layout');
 console.log('Headless Chrome frontend smoke test passed; requests used only local mock service.');
 if(errors.length)console.log('Browser runtime notes:',errors.slice(0,5).join(' | '));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{try{ws?.close()}catch(e){}try{browser?.kill()}catch(e){}server.close();await delay(300);try{fs.rmSync(profile,{recursive:true,force:true});}catch(e){}});
