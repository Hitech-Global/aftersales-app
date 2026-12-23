'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
test('rate workbench renders ZH EN ID, changes dimension and platform, and clears session',{skip:!process.env.PSI_REAL_BROWSER},async t=>{
 const {chromium}=require('playwright'),browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1120,height:760}});
 await page.goto(pathToFileURL(path.resolve(__dirname,'rate-browser-fixture.html')).href);
 await page.getByText('RATE_BROWSER_PASS',{exact:true}).waitFor({timeout:10000});
 assert.equal(await page.locator('#test').innerText(),'RATE_BROWSER_PASS');
});
