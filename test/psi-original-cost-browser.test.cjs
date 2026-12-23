'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base=path.join(__dirname,'..');
test('original cost disclosure renders real browser in EN/ZH/ID, light/dark and narrow layout',{skip:!process.env.PSI_REAL_BROWSER,timeout:60000},async t=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const html=fs.readFileSync(path.join(base,'index.html'),'utf8'),globalCSS=[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(x=>x[1]).join('\n');
 const script=fs.readFileSync(path.join(base,'assets/psi-original-cost-preview.js'),'utf8'),css=fs.readFileSync(path.join(base,'assets/psi-original-cost-preview.css'),'utf8');
 for(const [locale,theme,width] of [['en-US','light',1200],['zh-CN','dark',900],['id-ID','light',430]]){
  const page=await browser.newPage({viewport:{width,height:720}});
  const labels=JSON.parse(fs.readFileSync(path.join(base,'locales',locale+'.json'))).originalCost;
  await page.setContent('<html data-theme="'+theme+'"><head><style>'+globalCSS+'\n'+css+'\nbody{margin:0}#preview{max-width:100%;min-width:0}</style></head><body><main style="padding:24px;width:100%;box-sizing:border-box"><div id="preview"></div></main></body></html>');
  await page.addScriptTag({content:script});
  await page.evaluate(labels=>{
   const record={id:'case-test',record_revision:'rev',items:[{sku_code:'NTA32-64GB'},{sku_code:'BOYA-BY-M1'},{sku_code:'NTA31-128GB'}]};window.costCalls=0;
   const get=key=>key.split('.').slice(1).reduce((v,k)=>v?.[k],labels)||key;
   PsiOriginalCostPreview.mount(document.getElementById('preview'),{record,translate:get,headers:()=>({}),fetchImpl:async(_,opts)=>{window.costCalls++;const i=JSON.parse(opts.body).item_index;return {ok:true,json:async()=>({data:{source:'PSI_REST',basis:'original_order_date_wac',record_revision:'rev',item_index:i,warehouse:'至速仓',order_date:'2026-09-01',quantity:2,status:i===1?'review_required':'matched',reason:i===1?'NO_APPLICABLE_RECORD':null,cost:i===1?null:{unit_wac:'123456.2500',subtotal:'246912.5000',currency:'THB'}}})}}});
  },labels);
  assert.equal(await page.evaluate(()=>window.costCalls),0);
  await page.locator('summary').focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelectorAll('.psi-cost-state[data-state]').length===3);
  const info=await page.evaluate(()=>({rows:document.querySelectorAll('.psi-cost-table tbody tr').length,overflow:document.documentElement.scrollWidth>innerWidth,states:[...document.querySelectorAll('.psi-cost-state')].map(x=>x.textContent),missing:document.querySelectorAll('.psi-cost-table tbody tr')[1].children[4].textContent,warehouse:document.querySelector('.psi-cost-table tbody tr').children[2].textContent,checked:document.querySelector('.psi-cost-progress').textContent}));
  assert.equal(info.rows,3);assert.equal(info.overflow,false,locale+' page overflow');
  assert.deepEqual(info.states,[labels.matched,labels.reason.NO_APPLICABLE_RECORD,labels.matched]);assert.equal(info.missing,'—');assert.equal(info.warehouse,labels.warehouseZhisu);assert.ok(!info.checked.includes('{'));
  assert.equal(await page.evaluate(()=>window.costCalls),3);
  await page.close();
 }
});
