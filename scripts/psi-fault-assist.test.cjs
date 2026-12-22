'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('index.html','utf8');
function slice(a,b){const i=source.indexOf(a),j=source.indexOf(b,i);assert(i>=0&&j>i);return source.slice(i,j)}
const ctx=vm.createContext({});
vm.runInContext(slice('const OV_TOPIC_RULES=','const OV_AGE_KEYS=')+slice('function rowFaultExampleKeys(','// PSI row context is read-only'),ctx);
const model=(...args)=>JSON.parse(JSON.stringify(ctx.rowFaultAssistModel(...args)));
test('known category provides suggestions only while description is blank',()=>{
 assert.deepEqual(model('Gaming Mouse','',''),{prefix:'form.faultExamplesLabel',topics:['input','cursor','connection']});
 assert.equal(model('Mouse pad','',''),null);
 assert.equal(model('Unknown','',''),null);
});
test('actual report uses existing classifier, never inferred from category',()=>{
 assert.deepEqual(model('Gaming Mouse','double click',''),{prefix:'form.faultPreviewLabel',topics:['input']});
 assert.deepEqual(model('Gaming Mouse','data loss',''),{prefix:'form.faultPreviewLabel',topics:['dataLoss']});
 assert.deepEqual(model('Keyboard','unknown symptom',''),{prefix:'form.faultPreviewLabel',topics:['unspecified']});
});
test('mixed and normal reports use existing review/exclusion rules',()=>{
 assert.deepEqual(model('Mouse','double click, product works normally',''),{prefix:'form.faultPreviewLabel',topics:['mixed']});
 assert.deepEqual(model('Mouse','product works normally',''),{prefix:'form.faultPreviewLabel',topics:['nonFault']});
});
test('all advisory labels and topics exist in all three locales',()=>{
 for(const lang of ['en-US','zh-CN','id-ID']){
  const j=JSON.parse(fs.readFileSync('locales/'+lang+'.json','utf8'));
  assert(j.form.faultPreviewLabel&&j.form.faultExamplesLabel);
  for(const c of ['mouse','keyboard','headset','speaker','gamepad','ssd'])for(const k of model(c,'','').topics)assert(j.overview.insights.labels[k]);
 }
});

test('row UI follows category and description without modifying input or duplicating content',()=>{
 const box={hidden:true,dataset:{},children:[],replaceChildren(){this.children=[]},append(x){this.children.push(x)}};
 let category='Mouse';
 const description={value:''}, reason={value:'Hardware Defect'};
 const row={querySelector:s=>({'.row-fault-assist':box,'.sku-category-context':{getAttribute:()=>category},'.fault-input':description,'.type-select':reason}[s])};
 ctx.document={createElement:()=>({setAttribute(k,v){this[k]=v}})};
 ctx.t=k=>k;
 ctx.renderRowFaultAssist(row);
 assert.equal(box.hidden,false);assert.equal(box.children[0].textContent,'form.faultExamplesLabel');
 assert.equal(description.value,'');
 const before=box.children;
 ctx.renderRowFaultAssist(row);assert.equal(box.children,before);
 description.value='double click';
 ctx.renderRowFaultAssist(row);assert.equal(box.children[0].textContent,'form.faultPreviewLabel');assert.equal(box.children[2].textContent,'overview.insights.labels.input');
 category='';description.value='';
 ctx.renderRowFaultAssist(row);assert.equal(box.hidden,true);assert.equal(box.children.length,0);assert.equal(reason.value,'Hardware Defect');
});
