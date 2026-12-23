'use strict';
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.PsiOriginalCostPreview=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const REASONS=new Set(['COUNTRY_MAPPING_REQUIRED','QUANTITY_REQUIRED','CONTEXT_REQUIRED','COUNTRY_PLATFORM_REQUIRED','ORDER_IDENTITY_REQUIRED','SHOP_REQUIRED','SHOP_MAPPING_REQUIRED','ORDER_DATE_MISSING','ORDER_DATE_AMBIGUOUS','ORDER_DATE_UNAVAILABLE','ORDER_DATE_REVIEW','WAC_UNAVAILABLE','NO_APPLICABLE_RECORD','HISTORY_LIMIT','INVALID_EFFECTIVE_PERIOD','OVERLAPPING_RECORDS','INCOMPLETE_COST','WAC_REVIEW','CURRENCY_REVIEW']);
 const amount=v=>typeof v==='string'&&/^\d{1,34}(?:\.\d{1,18})?$/.test(v);
 function money(value,currency){
  if(!amount(value)||typeof currency!=='string'||!(/^[A-Z]{3}$/.test(currency)))return '—';
  const [whole,frac='']=value.split('.'),f=frac.replace(/0+$/,'');
  return currency+' '+whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(f?'.'+f:'');
 }
 function classify(data,index,revision){
  if(!data||data.item_index!==index||data.record_revision!==revision||data.basis!=='original_order_date_wac'||data.source!=='PSI_REST')return {status:'review_required',reason:'WAC_REVIEW',cost:null};
  if(data.status==='matched'&&data.cost&&amount(data.cost.unit_wac)&&amount(data.cost.subtotal)&&/^[A-Z]{3}$/.test(data.cost.currency)&&typeof data.order_date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(data.order_date)&&typeof data.warehouse==='string')return data;
  if(data.status==='review_required'&&data.cost===null&&REASONS.has(data.reason))return data;
  return {status:'review_required',reason:'WAC_REVIEW',cost:null};
 }
 function mount(host,{record,translate,fetchImpl=fetch,headers,active=()=>true,doc=document}={}){
  if(!host||!record||!Array.isArray(record.items)||!record.items.length||typeof record.record_revision!=='string'||!record.record_revision||typeof translate!=='function'||typeof headers!=='function')return;
  const t=k=>translate('originalCost.'+k);
  const node=(tag,cls,txt)=>{const el=doc.createElement(tag);if(cls)el.className=cls;if(txt!==undefined)el.textContent=txt;return el};
  const details=node('details','psi-cost-disclosure'), summary=node('summary','psi-cost-summary',t('title'));
  const body=node('div','psi-cost-body'), note=node('p','psi-cost-note',t('note'));
  const tableWrap=node('div','table-container'),table=node('table','data-table psi-cost-table');
  const head=node('thead'),tr=node('tr');
  for(const label of ['item','saleDate','warehouse','quantity','unitWac','subtotal','status'])tr.append(node('th','',t(label)));
  head.append(tr);const tbody=node('tbody');table.append(head,tbody);tableWrap.append(table);
  const controls=node('div','psi-cost-controls'),progress=node('span','psi-cost-progress',t('idle'));progress.setAttribute('role','status');progress.setAttribute('aria-live','polite');
  const more=node('button','btn btn-secondary btn-sm',t('next'));more.type='button';more.hidden=true;
  const retry=node('button','btn btn-secondary btn-sm',t('retry'));retry.type='button';retry.hidden=true;
  controls.append(progress,more,retry);body.append(note,tableWrap,controls);details.append(summary,body);host.replaceChildren(details);
  let next=0,running=false,stale=false,matched=0,checked=0;
  const rows=new Map(),states=new Map();
  function addRow(index){
   const item=record.items[index], row=node('tr'),cells=[node('td','',String(index+1)+' · '+String(item?.sku_code||'—')),node('td','','—'),node('td','','—'),node('td','','—'),node('td','','—'),node('td','','—'),node('td','psi-cost-state',t('checking'))];
   row.append(...cells);tbody.append(row);rows.set(index,cells);
  }
  const live=()=>active()&&host.isConnected&&details.isConnected;
  function setRow(index,data){
   if(!live())return;
   const cells=rows.get(index);if(!cells)return;
   cells[1].textContent=data.order_date||'—';
   cells[2].textContent=data.warehouse==='至速仓'?t('warehouseZhisu'):data.warehouse||'—';
   cells[3].textContent=data.quantity==null?'—':String(data.quantity);
   cells[4].textContent=data.cost?money(data.cost.unit_wac,data.cost.currency):'—';
   cells[5].textContent=data.cost?money(data.cost.subtotal,data.cost.currency):'—';
   cells[6].textContent=data.status==='matched'?t('matched'):t('reason.'+(data.reason||'WAC_REVIEW'));
   cells[6].dataset.state=data.status;
   states.set(index,{status:data.status,reason:data.reason});
  }
  async function lookup(index){
   try{
    const res=await fetchImpl('/api/records/'+encodeURIComponent(String(record.id))+'/original-cost-preview',{method:'POST',headers:headers(),body:JSON.stringify({item_index:index,expected_revision:record.record_revision}),cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!live())return;
    if(res.status===409||res.status===401||res.status===403){stale=true;for(const i of rows.keys())setRow(i,{status:'review_required',reason:'RECORD_CHANGED'});return;}
    if(!res.ok)throw Error('unavailable');
    const json=await res.json(),data=classify(json?.data,index,record.record_revision);
    if(!live()||stale)return;
    setRow(index,data);
   }catch(_){if(live()&&!stale){setRow(index,{status:'review_required',reason:'WAC_UNAVAILABLE'});}}
  }
  async function run(indices){
   if(running||stale||!live())return;
   running=true;more.hidden=true;retry.hidden=true;progress.textContent=t('checking');
   let cursor=0;
   async function worker(){while(cursor<indices.length&&live()&&!stale){const index=indices[cursor++];await lookup(index)}}
   try{await Promise.all([worker(),worker()])}finally{
    running=false;if(!live())return;
    checked=states.size;matched=[...states.values()].filter(s=>s.status==='matched').length;
    if(stale){progress.textContent=t('stale');return;}
    progress.textContent=t('checked').replace('{checked}',String(checked)).replace('{total}',String(record.items.length)).replace('{matched}',String(matched));
    more.hidden=next>=record.items.length;retry.hidden=![...states.values()].some(s=>['ORDER_DATE_UNAVAILABLE','WAC_UNAVAILABLE'].includes(s.reason));
   }
  }
  function loadNext(){
   if(running||stale||!live()||next>=record.items.length)return;
   const indices=[];while(next<record.items.length&&indices.length<20){indices.push(next);addRow(next++);}
   void run(indices);
  }
  details.addEventListener('toggle',()=>{if(details.open&&!next)loadNext()});
  more.addEventListener('click',loadNext);
  retry.addEventListener('click',()=>{const indices=[...rows.keys()].filter(i=>['ORDER_DATE_UNAVAILABLE','WAC_UNAVAILABLE'].includes(states.get(i)?.reason));if(indices.length)void run(indices)});
  return details;
 }
 return Object.freeze({mount,money,classify});
});
