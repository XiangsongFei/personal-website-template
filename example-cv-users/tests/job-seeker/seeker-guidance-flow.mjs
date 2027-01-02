import {setup,origin} from '../recruitment/worker.mjs';
import {randomUUID} from 'node:crypto';
import {fixture,facts} from '../recruitment/fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);

test('Rev303 • independently chosen job and condition • synthetic personal AI',{timeout:100000},async t=>{
 const f=await fixture(t);await f.open();
 const actor=(await f.account('a')).id;
 const plan={mode:'personal-guide-v1',actor,ticket:randomUUID(),until:Date.now()+120000,budgetNanoUSD:30000,limit:2,
   rate:{model:'gpt-6.2-sol',priceId:'synthetic',inputRate:1,outputRate:2,maxInput:8000,maxOutput:800}};
 const simulated=[];
 const guide={fixture:f,plan,simulate(payload){
   const data=JSON.parse(payload.input);simulated.push(data);
   assert.deepEqual(data.rows.map(r=>r.field),['skills']);
   assert.deepEqual(data.rows[0].requested,[simulated.length===1?'sql':'excel']);
   assert.doesNotMatch(payload.input,/Python|react|CASE-private|姓名/i);
   const text=JSON.stringify({steps:[{id:1,action:simulated.length===1?'EXAMPLE':'ASK'}]});
   return Response.json({id:'fixture',status:'completed',service_tier:'default',model:plan.rate.model,
     usage:{input_tokens:20,output_tokens:9},output:[{type:'message',content:[{type:'output_text',text}]}]});
 }};
 const worker=await setup(t,undefined,undefined,undefined,false,undefined,undefined,undefined,undefined,undefined,guide);
 await worker.change('a','saveDraft',{spec:facts,revision:0});
 await worker.change('a','publishCard',{revision:1,search:true,contact:false,consentVersion:1,agree:true,show:['roles','skills'],preview:{...facts,years:null,cities:[],type:[]}});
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

 const getAI=()=>panel.getByRole('heading',{name:'选一个岗位条件获取 AI 准备建议'});
 await local.click();await results.waitFor();assert.equal(await getAI().count(),0);assert.equal(simulated.length,0);
 await panel.getByRole('checkbox',{name:'工作技能',exact:true}).check();await compare.click();
 await getAI().waitFor();assert.equal(simulated.length,0);
 const chooser=panel.getByLabel('岗位与条件');
 await chooser.selectOption({label:'岗位 1 · SQL 必须'});
 await panel.getByText('选择本次使用的依据').waitFor();
 await panel.getByRole('checkbox',{name:'工作技能',exact:true}).last().check();
 await panel.getByLabel('本次发送预览').waitFor();
 if(shots)await panel.screenshot({path:join(shots,'guide-preview.png')});
 page.once('dialog',d=>d.dismiss());await panel.getByRole('button',{name:'获取准备建议',exact:true}).click();
 assert.equal(simulated.length,0);
 page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'获取准备建议',exact:true}).click();
 await panel.getByText(/列出项已有依据/).waitFor();assert.equal(simulated.length,1);
 if(shots)await panel.screenshot({path:join(shots,'guide-first.png')});
 await chooser.selectOption({label:'岗位 2 · Excel 优先'});
 await panel.getByRole('checkbox',{name:'工作技能',exact:true}).last().check();
 assert.equal(simulated.length,1);
 page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'获取准备建议',exact:true}).click();
 await panel.getByText(/仍需核实/).waitFor();assert.equal(simulated.length,2);
 if(shots)await panel.screenshot({path:join(shots,'guide-second.png')});
 await areas.first().fill('Go 必须');assert.equal(await getAI().count(),0);assert.equal(simulated.length,2);
 await compare.click();await getAI().waitFor();await chooser.selectOption({label:'岗位 1 · Go 必须'});
 await panel.getByRole('checkbox',{name:'工作技能',exact:true}).last().check();
 assert.equal(simulated.length,2);
});
