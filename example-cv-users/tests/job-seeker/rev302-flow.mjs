import {setup,origin} from '../recruitment/worker.mjs';
import {facts} from '../recruitment/fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);

test('Rev302 • same two JDs • no card, private evidence, opt-in, revoke and partial failure',{timeout:100000},async t=>{
 const worker=await setup(t);
 await worker.open();
 await worker.account('a');
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']});
 const unexpected=[],requests=[];let down=false;
 t.after(async()=>{await browser.close();assert.deepEqual(unexpected,[]);});
 const ctx=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin){unexpected.push('external');return route.abort();}
   const headers=await req.allHeaders();delete headers['accept-encoding'];
   const body=req.postDataBuffer();
   if(body&&['local-only-title','CASE-private-JD-302','上海。Python','SQL AND (Python OR Go)','CASE-PRIVATE-302'].some(v=>body.includes(v)))unexpected.push('pasted JD left the page');
   if(url.pathname==='/api/recruitment'&&req.postDataJSON().op==='compare'){requests.push(req.postDataJSON());if(down)return route.fulfill({status:503,body:'{}'});}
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
 await page.goto(origin+'/dashboard/recruitment?lang=zh#comparison');
 const panel=page.locator('.self-targets'),areas=panel.locator('textarea'),btn=(name)=>panel.getByRole('button',{name,exact:true});
 const jobs=['数据分析师，上海。Python 必须。SQL 必须。Tableau 或 Power BI 至少一种。英语优先。Java 不要求。','品牌营销专员。Excel 优先。R 或 Python 必须。SQL AND (Python OR Go)。不要求工作经验。'];
 await areas.first().fill(jobs[0]);await panel.getByText(/添加岗位/).click();await areas.nth(1).fill(jobs[1]);
 const local=btn('仅分析岗位'),compare=btn('比较选定岗位'),results=panel.getByRole('region',{name:'逐项对照'});
 const capture=async label=>{if(shots)await panel.screenshot({path:join(shots,'rc-'+label+'.png')});};
 const noMatches=async()=>{assert.equal(await results.locator('article').count(),2);assert.equal(await results.locator('[data-comparison]').count(),0);};
 assert.equal(await compare.isDisabled(),true);await local.click();await results.waitFor();await noMatches();
 const breakdown=async scope=>{
   assert.deepEqual(await scope.locator('[data-job-note]').evaluateAll(ns=>ns.map(n=>[n.getAttribute('data-job-note'),n.textContent.split(' · ').at(-1)])),[
     ['either','Tableau 或 Power BI 至少一种'],['preferred','英语优先'],['title','品牌营销专员'],['either','R 或 Python 必须'],['waived','不要求工作经验']]);
   assert.ok((await scope.innerText()).includes('SQL AND (Python OR Go)'));
 };
 await breakdown(results);
 assert.equal(requests.length,0);await capture('local');
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await capture('mobile');await page.setViewportSize({width:1280,height:900});
 await panel.getByText('使用私人简历片段对照（无需公开）',{exact:true}).click();
 await panel.getByRole('checkbox',{name:'技能',exact:true}).check();
 await panel.getByRole('textbox',{name:'技能',exact:true}).fill('SQL, Excel, CASE-PRIVATE-302');
 await btn('仅授权本次并在本页对照').click();
 await panel.getByText(/本次对照已完成/).waitFor();
 assert.equal(await panel.locator('[data-comparison=reference]').count()>=2,true);
 assert.equal(requests.length,0);await breakdown(panel.locator('details').filter({hasText:'本次对照已完成'}));await capture('private');
 await btn('撤销并清空私人对照').click();await panel.getByText(/已撤销并清空/).waitFor();
 assert.equal(await panel.locator('[data-comparison=reference]').count(),0);
 assert.equal(await panel.getByRole('textbox',{name:'技能',exact:true}).count(),0);
 await panel.getByRole('checkbox',{name:'工作技能',exact:true}).check();await compare.click();
 await panel.getByText(/当前没有可用的本人有效授权版本/).waitFor();await noMatches();await breakdown(results);assert.ok((await panel.innerText()).includes('只填这次想用的技能'));await capture('none');
 assert.equal(requests.length,1);
 down=true;await compare.click();await panel.getByText(/资料服务暂不可用/).waitFor();await noMatches();await capture('service');down=false;
 await worker.change('a','saveDraft',{spec:facts,revision:0});
 await worker.change('a','publishCard',{revision:1,search:true,contact:false,consentVersion:1,agree:true,show:['roles','skills'],preview:{...facts,years:null,cities:[],type:[]}});
 await compare.click();await panel.locator('[data-comparison=confirmed]').first().waitFor();assert.equal(await results.locator('article').count(),2);await capture('two');
 await areas.nth(1).fill('SQL 必须。'.repeat(31));await compare.click();await panel.locator('[data-comparison=confirmed]').first().waitFor();await panel.getByText(/此岗位超过 30/).waitFor();await capture('limit');
 await areas.nth(1).fill('');await compare.click();await panel.locator('[data-comparison=confirmed]').first().waitFor();await panel.getByText(/此栏为空/).waitFor();
 await areas.nth(1).fill(jobs[1]);await btn('仅本标签保存岗位').click();await page.reload();await btn('重新打开岗位').click();
 assert.deepEqual(await areas.evaluateAll(a=>a.map(t=>t.value)),jobs);
 assert.equal(await compare.isDisabled(),true);
 await btn('清除保存记录').click();await btn('重新打开岗位').click();await panel.getByText(/未找到可恢复的岗位/).waitFor();
 assert.equal(requests.length,5);
});
