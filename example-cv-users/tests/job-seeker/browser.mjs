import {setup,origin} from '../recruitment/worker.mjs';
import {facts} from '../recruitment/fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);

test('self-service JD comparison · private input, consent, two targets, history and revoke',{timeout:100000},async t=>{
 const worker=await setup(t);
 await worker.open();
 await worker.change('a','saveDraft',{spec:facts,revision:0});
 await worker.change('a','publishCard',{revision:1,search:true,contact:false,consentVersion:1,
   agree:true,show:['roles','skills'],preview:{...facts,years:null,cities:[],type:[]}});
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']});
 const unexpected=[],requests=[];
 t.after(async()=>{await browser.close();assert.deepEqual(unexpected,[]);});
 const ctx=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin){unexpected.push('external');return route.abort();}
   const headers=await req.allHeaders();delete headers['accept-encoding'];
   const body=req.postDataBuffer();
   if(body?.includes('local-only-title'))unexpected.push('pasted JD left the page');
   if(url.pathname==='/api/recruitment'&&req.postDataJSON().op==='compare')requests.push(req.postDataJSON());
   const r=await worker.mf.dispatchFetch(req.url(),{method:req.method(),headers,redirect:'manual',...(body?{body}:{})});
   const h=Object.fromEntries(r.headers);
   for(const k of ['set-cookie','content-length','content-encoding'])delete h[k];
   const lines=r.headers.getSetCookie();
   if(lines.length)h['set-cookie']=lines.join('\n');
   await route.fulfill({status:r.status,headers:h,body:Buffer.from(await r.arrayBuffer())});
 });
 const page=await ctx.newPage(),creds=worker.credentials('a');
 page.setDefaultTimeout(12000);
 page.on('pageerror',e=>unexpected.push(e.name));
 await page.goto(origin+'/login?lang=zh');
 await page.fill('[name=email]',creds.email);await page.fill('[name=password]',creds.password);
 await page.press('[name=password]','Enter');await page.waitForURL(u=>u.pathname==='/dashboard');
 await page.locator('.dashboard-sidebar').waitFor();
 const shots=process.env.ENTERPRISE_SHOTS;
 for(const width of [1440,390]){
   await page.setViewportSize({width,height:width>600?1000:844});
   if(shots)await page.screenshot({path:join(shots,'personal-'+width+'.png')});
 }
 await page.goto(origin+'/dashboard/recruitment#comparison');
 const panel=page.locator('.self-targets'),areas=panel.locator('textarea');
 const compare=panel.getByRole('button',{name:'比较选定岗位'});
 await areas.first().fill('local-only-title\n必须掌握 Python 或 SQL。Excel 优先。Java 不要求。');
 await panel.getByText(/添加岗位/).click();
 await areas.nth(1).fill('Rust is required. Optional Go.');
 assert.equal(await compare.isDisabled(),true);
 assert.equal(requests.length,0);
 await panel.getByLabel('工作技能').check();
 await compare.click();
 await panel.locator('[data-comparison=confirmed]').waitFor();
 assert.equal(requests.length,1);
 assert.deepEqual(Object.keys(requests[0]).sort(),['op','spec']);
 assert.equal(await panel.locator('article').count(),2);
 assert.equal(await panel.locator('[data-comparison=verify]').count(),3);
 assert.equal(await panel.locator('[data-comparison=not-required]').count(),1);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 if(shots)await page.screenshot({path:join(shots,'compare-mobile.png'),fullPage:true});
 await panel.getByText('仅本标签保存岗位').click();
 await page.reload();
 await panel.getByText('重新打开岗位').click();
 assert.match(await areas.first().inputValue(),/local-only-title/);
 assert.equal(await compare.isDisabled(),true);
 await worker.change('a','pause',{revision:2});
 await panel.getByLabel('工作技能').check();
 await compare.click();
 await panel.getByText(/本人有效授权版本/).waitFor();
 assert.equal(await panel.locator('[data-comparison]').count(),0);
 assert.equal(requests.length,2);
 await panel.getByText('清除保存记录').click();
});
