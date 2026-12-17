/* One-off, deliberately scoped historical return import. No workflow bypass. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HistoricalImport20261217=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const NAME='2026-12-17 历史补录专用（James_）';
  const SCOPE='仅限 MY/TH 历史补录 RMA-20261217-0001 至 0066；不得用于日常审批';
  const IDS=Array.from({length:66},(_,i)=>'RMA-20261217-'+String(i+1).padStart(4,'0'));
  const ID_SET=new Set(IDS);
  const EXPECTED={'MY/Shopee':36,'MY/TikTok':6,'TH/TikTok':25};
  const REASONS={'可二次销售':28,'硬件故障':38,'彩盒损坏':1};
  const fail=(msg)=>{throw Error(msg);};
  function arr(value){if(Array.isArray(value))return value;if(typeof value==='string'){try{const a=JSON.parse(value);if(Array.isArray(a))return a;}catch(_){}}return [];}
  // The UI labels are capitalized; production stores dictionary codes shopee/tiktok.
  function channel(p){const v=String(p||'').toLowerCase();return v==='shopee'?'Shopee':v==='tiktok'?'TikTok':'';}
  function scopedFlow(f){return !!f&&(f.name===NAME||f.scope===SCOPE);}
  function checkFlow(f,actorId,enabled=false){
    if(!f||f.name!==NAME||f.scope!==SCOPE||f.flow_type!=='return_approval'||(enabled&&!f.enabled))fail('HISTORICAL_FLOW_INVALID');
    const nodes=arr(f.nodes);
    if(nodes.length!==1||nodes[0].approver_id!==actorId||nodes[0].permission!=='approval_level1'||nodes[0].backup_approver_id||arr(f.cc_users).length)fail('HISTORICAL_FLOW_APPROVER_INVALID');
    return f;
  }
  function checkRecord(r,actorId){
    if(!r||!ID_SET.has(r.id)||r.submitter_id!==actorId||r.submitter_name!=='James_'||!['MY','TH'].includes(r.country))fail('HISTORICAL_RECORD_SCOPE_INVALID');
    const items=arr(r.items),size=r.id.endsWith('-0065')?2:1;
    if(items.length!==size||Number(r.total_quantity)!==size)fail('HISTORICAL_QUANTITY_INVALID:'+r.id);
    const seen=new Set();
    for(const i of items){
      const source=String(i.fault_description||'');
      const ret=source.match(/(?:^|\| )Return ID=([A-Z0-9]+)(?: \||$)/);
      const fields={channel:Object.hasOwn(EXPECTED,r.country+'/'+channel(i.platform)),quantity:i.quantity===1,reason:Object.hasOwn(REASONS,i.return_reason),sku:typeof i.sku_code==='string'&&!!i.sku_code.trim(),order:typeof i.order_no==='string'&&!!i.order_no.trim(),source:source.startsWith('历史补录 | 国家='+r.country+' |')&&!!ret&&source.includes(' | 来源: ')};
      const invalid=Object.keys(fields).filter(k=>!fields[k]);if(invalid.length)fail('HISTORICAL_ITEM_INVALID:'+r.id+':'+invalid.join(','));
      const key=[r.country,channel(i.platform),ret[1],i.sku_code].join('/');
      if(seen.has(key))fail('HISTORICAL_DUPLICATE:'+r.id);
      seen.add(key);
    }
    return items;
  }
  function keyOf(r,i){
    return [r.country,channel(i.platform),String(i.fault_description).match(/(?:^|\| )Return ID=([A-Z0-9]+)(?: \||$)/)[1],i.sku_code].join('/');
  }
  function recordState(r,flow,actorId){
    const items=checkRecord(r,actorId),hist=arr(r.approval_history);
    if(['draft','草稿'].includes(r.status)){
      if(Number(r.current_approval_level)!==0||hist.length)fail('HISTORICAL_DRAFT_INVALID:'+r.id);
      if(items.some(i=>i.resolution!=null||i.process_completed_date||i.return_stockin_date||['completed','processing','已处理','处理中'].includes(i.process_progress)||['completed','processing','已处理','处理中'].includes(i.process_status)))fail('HISTORICAL_DRAFT_EXECUTED:'+r.id);
      return 'draft';
    }
    if(r.approval_flow_id!==flow.id||r.approver_level1_id!==actorId||r.approver_level2_id||r.approver_level3_id)fail('HISTORICAL_APPROVAL_SCOPE_INVALID:'+r.id);
    if(r.status==='待一级审批'&&Number(r.current_approval_level)===1&&!hist.length)return 'pending';
    if(r.status==='审批通过'&&Number(r.current_approval_level)===0&&hist.length===1&&hist[0].level===1&&hist[0].action==='approve'&&hist[0].operator_id===actorId){
      for(const i of items){
        const resell=i.return_reason==='可二次销售';
        if(resell?(i.process_type!=='erp'||i.process_progress!=='completed'||i.process_status!=='已处理'||!i.process_completed_date):(i.process_type!=='rma'||i.process_progress!=='pending'||i.process_status!=='待RMA'))fail('HISTORICAL_FINAL_STATE_INVALID:'+r.id);
      }
      return 'approved';
    }
    fail('HISTORICAL_STATUS_INVALID:'+r.id);
  }
  function inspect(records,flow,actorId){
    checkFlow(flow,actorId);
    const relevant=records.filter(r=>ID_SET.has(r.id)),byId=new Map();
    for(const r of relevant){if(byId.has(r.id))fail('HISTORICAL_DUPLICATE_ID');byId.set(r.id,r);}
    if(byId.size!==66)fail('HISTORICAL_RECORD_COUNT:'+byId.size);
    const counts={'MY/Shopee':0,'MY/TikTok':0,'TH/TikTok':0};
    const reasons={'可二次销售':0,'硬件故障':0,'彩盒损坏':0};
    const states={draft:0,pending:0,approved:0},pcs={draft:0,pending:0,approved:0};
    const seen=new Set(),rows=[];
    for(const id of IDS){
      const r=byId.get(id),state=recordState(r,flow,actorId),items=arr(r.items);
      for(const i of items){
        const k=keyOf(r,i);if(seen.has(k))fail('HISTORICAL_DUPLICATE_ITEM:'+id);
        seen.add(k);counts[r.country+'/'+channel(i.platform)]++;reasons[i.return_reason]++;
      }
      states[state]++;pcs[state]+=items.length;
      rows.push({record:r,state});
    }
    if(Object.keys(EXPECTED).some(k=>counts[k]!==EXPECTED[k])||Object.keys(REASONS).some(k=>reasons[k]!==REASONS[k]))fail('HISTORICAL_TOTALS_MISMATCH:'+JSON.stringify({counts,reasons}));
    return {rows,counts,reasons,states,pcs,total:67};
  }
  return {NAME,SCOPE,IDS,scopedFlow,checkFlow,checkRecord,recordState,inspect};
});
