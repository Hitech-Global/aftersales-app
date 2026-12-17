/* Explicit, admin-only historical import action. Uses normal return submission and approval APIs. */
let historicalBatchRunning=false;
function historicalBatchModule(flow){return [window.HistoricalImport20261217,window.HistoricalImport20261217Shopee].find(h=>h?.scopedFlow(flow));}
function historicalBatchSelected(){return historicalBatchModule(_afFlows[_afCurrentIdx]);}
function historicalBatchPanel(flow){
  const H=historicalBatchModule(flow),user=getCurrentUser();
  if(!H||!H.scopedFlow(flow)||user?.role_id!=='role_admin'||!hasPermission('record_edit')||!hasPermission('approval_level1')||!hasPermission('system_config'))return '';
  try{H.checkFlow(flow,user.id);}catch(_){return '';}
  return '<div class="af-card" style="padding:16px;display:grid;gap:10px">'+
    '<strong>历史补录批次 · '+H.IDS.length+' 张 / '+(H.IDS.length===34?34:67)+' PCS</strong>'+
    '<span style="font-size:13px;color:var(--text-secondary)">仅处理指定记录。先核对原始明细与审批状态，再通过现有接口提交和审批。可二次销售使用系统现有完成规则，不补造实际入库日期或附件。</span>'+
    '<div style="display:flex;gap:8px;flex-wrap:wrap"><button id="historical-batch-preview" class="af-btn af-btn-primary" onclick="historicalBatchPreview()" '+(historicalBatchRunning?'disabled':'')+'>核对历史补录</button>'+
    '<button id="historical-batch-run" class="af-btn af-btn-primary" onclick="historicalBatchRun()" disabled>提交并审批</button></div>'+
    '<pre id="historical-batch-status" style="white-space:pre-wrap;font:inherit;font-size:13px;margin:0;color:var(--text-secondary)" aria-live="polite">尚未核对。</pre></div>';
}
function historicalBatchStatus(message){const el=document.getElementById('historical-batch-status');if(el)el.textContent=message;}
async function historicalBatchRequest(url,opts={}){
  const res=await fetch(url,{...opts,headers:getAuthHeaders(),cache:'no-store'});
  let data;try{data=await res.json();}catch(_){throw Error('无法确认服务器返回，停止操作。请重新核对后再继续。');}
  if(!res.ok)throw Error(data.error||('HTTP '+res.status));
  return data;
}
async function historicalBatchRead(requireEnabled=false){
  const H=historicalBatchSelected(),user=getCurrentUser();
  if(!H)throw Error('请选择专用审批流');
  if(user?.role_id!=='role_admin'||!hasPermission('record_edit')||!hasPermission('approval_level1')||!hasPermission('system_config'))throw Error('当前账户无专用批次权限');
  const [flows,records]=await Promise.all([historicalBatchRequest('/api/approval-flows'),historicalBatchRequest('/api/records?submitter_id='+encodeURIComponent(user.id))]);
  if(getCurrentUser()?.id!==user.id)throw Error('登录账户已变化');
  const list=flows.filter(H.scopedFlow);
  if(list.length!==1)throw Error('专用审批流数量异常');
  const flow=H.checkFlow(list[0],user.id,requireEnabled);
  return {...H.inspect(records,flow,user.id),flow,actorId:user.id,H};
}
function historicalBatchSummary(x){
  return '核对通过 · '+x.H.IDS.length+' 张售后单 / '+x.total+' PCS\n'+
    Object.entries(x.counts).map(([k,v])=>k+' '+v).join(' · ')+'\n'+
    Object.entries(x.reasons).map(([k,v])=>k+' '+v).join(' · ')+'\n'+
    '草稿 '+x.states.draft+' 张 / '+x.pcs.draft+' PCS；待审批 '+x.states.pending+' 张 / '+x.pcs.pending+' PCS；已审批 '+x.states.approved+' 张 / '+x.pcs.approved+' PCS';
}
async function historicalBatchPreview(){
  if(historicalBatchRunning)return;
  historicalBatchRunning=true;
  const p=document.getElementById('historical-batch-preview'),b=document.getElementById('historical-batch-run');
  if(p)p.disabled=true;if(b)b.disabled=true;
  historicalBatchStatus('正在读取真实记录与专用审批流…');
  try{const x=await historicalBatchRead();historicalBatchStatus(historicalBatchSummary(x)+(x.flow.enabled?'\n专用审批流已启用。':'\n专用审批流目前停用，请仅启用此专用流程并保存，再核对。'));if(b)b.disabled=!x.flow.enabled||x.states.approved===x.H.IDS.length;}
  catch(e){historicalBatchStatus('核对未通过：'+e.message+'\n未写入任何记录。');}
  finally{historicalBatchRunning=false;if(p)p.disabled=false;}
}
async function historicalBatchRun(){
  if(historicalBatchRunning)return;
  const selected=historicalBatchSelected();if(!selected||!confirm('确认仅处理 '+selected.IDS[0]+' 至 '+selected.IDS.at(-1)+' 共 '+selected.IDS.length+' 张售后单？由当前登录的 James_ 通过真实审批流程完成。不填写虚构 ERP 入库日期或截图。'))return;
  historicalBatchRunning=true;
  const p=document.getElementById('historical-batch-preview'),b=document.getElementById('historical-batch-run');if(p)p.disabled=true;if(b)b.disabled=true;
  let verified=0;
  try{
    const x=await historicalBatchRead(true),H=x.H;if(H!==selected)throw Error('审批流已变化');
    verified=x.states.approved;
    for(const entry of x.rows){
      if(getCurrentUser()?.id!==x.actorId)throw Error('登录账户已变化，停止');
      let r=entry.record,state=entry.state;
      if(state==='approved')continue;
      historicalBatchStatus('审批进度 '+verified+' / '+H.IDS.length+' 张\n正在处理 '+r.id+' · '+state);
      if(state==='draft'){
        if(typeof r.record_revision!=='string'||!r.record_revision)throw Error('缺少记录版本：'+r.id);
        r=await historicalBatchRequest('/api/records/'+encodeURIComponent(r.id),{method:'PUT',body:JSON.stringify({status:'待一级审批',approval_flow_id:x.flow.id,expected_record_revision:r.record_revision})});
        state=H.recordState(r,x.flow,x.actorId);
        if(state!=='pending')throw Error('提交状态异常：'+r.id);
      }
      r=await historicalBatchRequest('/api/records/'+encodeURIComponent(r.id)+'/approval',{method:'POST',body:JSON.stringify({action:'approve',expected_level:1,comment:'2026-12-17 MY/TH 历史补录：按已核对分类完成本批退货审批；实际 ERP 入库日期与凭证未补造。',return_date:null,approval_attachments:[],erp_screenshots:{}})});
      if(H.recordState(r,x.flow,x.actorId)!=='approved')throw Error('终审回读异常：'+r.id);
      verified++;
    }
    const result=await historicalBatchRead(true);
    if(result.H!==H||result.states.approved!==H.IDS.length||result.pcs.approved!==result.total)throw Error('最终数量不一致');
    historicalBatchStatus(historicalBatchSummary(result)+'\n全部终审通过，真实审批记录已保留。可二次销售 '+result.reasons['可二次销售']+' PCS 按现有规则已处理；其余 '+(result.total-result.reasons['可二次销售'])+' PCS 待 RMA。');
  }catch(e){historicalBatchStatus('已确认 '+verified+' / '+selected.IDS.length+' 张通过。批次停止：'+e.message+'\n请重新核对真实记录后继续；不会自动重试写入。');}
  finally{invalidateRecords();historicalBatchRunning=false;if(p)p.disabled=false;}
}
