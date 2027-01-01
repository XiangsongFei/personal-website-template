import {origin as users} from '../recruitment/worker.mjs';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE)
// Local Workers and disposable PG 17.12 only. Never grant a real company role.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID as id} from 'node:crypto';
import {trialOrg as org} from '../../lib/recruitment-review/trial.mjs';
import {decide} from '../../scripts/trial/native.mjs';
import {reviewerSQL} from '../../scripts/trial/eligibility.mjs';
import {fixture} from '../recruitment/fixture.mjs';
import {setup} from '../recruitment/worker.mjs';
import {virtualSlug} from '../../lib/company/virtual.mjs';

test('company translation on a synthetic lease · editable fields, approval, reload and late replies', {timeout:160000},async t=>{
 const f=await fixture(t);await f.open();
 const owner=await f.account('owner'),reviewer=await f.account('judge');
 const plan={org,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
  simulatedReviewer:{id:reviewer.id,appointment:id(),expiresAt:Date.now()+600000}};
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'));
 const dir=mkdtempSync(join(tmpdir(),'virtual-publisher-'));
 const calls=[];
 let delay;
 const translation={plan:{org,actor:owner.id,mode:'synthetic',model:'gpt-6.2-sol',epoch:1,cap:20,until:plan.until},
   async reply(req){
     assert.equal(req.url,'https://fixture.invalid/translate');
     assert.equal(req.headers.get('authorization'),null);
     const input=JSON.parse((await req.json()).input);
     calls.push(input);
     if(delay)await delay.promise;
     if(input.text==='断开')return new Response(null,{status:503});
     const suggestion=input.target==='zh'?'花园观察':input.text.length>200?'A garden with a path beside the river. '.repeat(9):'Garden study';
     return Response.json({model:'gpt-6.2-sol',status:'completed',usage:{input_tokens:21,output_tokens:11},
       output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({suggestion,change_notes:[],facts_to_confirm:[]})}]}]});
   }};
 const boot=virtual=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan,virtual,sameSchema:true,translation});
 const endpoint='/api/recruitment';
 const api=me=>async cmd=>{
  const r=await me.visit(endpoint,cmd);
  assert.equal(r.status,200);
  return r.json();
 };
 const update=async (me,action)=>{
  const active=await decide(api(me),plan,'status');
  return decide(api(me),plan,action,action+'@'+active.version+'@'+active.stamp);
 };
 const first=await boot();
 const a=await first.session('owner',false),b=await first.session('judge',false);
 await update(a,'submit');
 const granted=await update(b,'grant');
 const site=(me,cmd={})=>me.visit(endpoint,{op:'companySite',org,action:'load',...cmd},'POST',{'X-Company-Site':'v1'});
 assert.equal((await site(a)).status,404);
 await first.mf.dispose();
 const lease={mode:'virtual-site-v1',approval:id(),confirmed:true,receipt:granted.receipt.id,org,
  owner:owner.id,issuedAt:Date.now(),validUntil:Date.now()+300000,slug:virtualSlug,epoch:1};
 const app=await boot(lease),author=await app.session('owner',false),judge=await app.session('judge',false);
 const modules=await api(author)({op:'modules'});
 assert.equal(modules.testRoom.certified,false);
 assert.equal(modules.testRoom.virtualPublisher,true);
 assert.equal((await site(judge)).status,403);
 for(const op of ['browse','inspect','propose','arm','newTask','organizations','approve','reviewQueue']){
  assert.equal((await author.visit(endpoint,{op,org})).status,403);
 }

 const worker=app
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const ctx=await browser.newContext({locale:'zh-CN',hasTouch:true,serviceWorkers:'block',viewport:{width:390,height:844}});
  await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==users){errors.push('external');return route.abort();}
    const headers=await req.allHeaders();delete headers['accept-encoding'];
    const body=req.postDataBuffer();
    const r=await worker.mf.dispatchFetch(req.url(),{method:req.method(),headers,redirect:'manual',...(body?{body}:{})});
    const h=Object.fromEntries(r.headers);
    for(const k of ['set-cookie','content-length','content-encoding'])delete h[k];
    const lines=r.headers.getSetCookie();
    if(lines.length)h['set-cookie']=lines.join('\n');
    await route.fulfill({status:r.status,headers:h,body:Buffer.from(await r.arrayBuffer())});
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(12500);
  page.on('pageerror',error=>errors.push(error.name));

 const credentials=worker.credentials('owner')
 await page.goto(users+'/login?lang=zh#enterprise')
 await page.fill('[name=email]',credentials.email)
 await page.fill('[name=password]',credentials.password)
 await page.press('[name=password]','Enter')
 await page.waitForURL(u=>u.pathname==='/dashboard/enterprise')

 const btn=page.getByRole('button',{name:'编辑虚构测试官网'})
 await btn.waitFor()
 await btn.click();
 const sw=page.getByRole('switch',{name:'智能翻译'});
 const box=(field,lang)=>page.locator('[data-field="'+field+'"] [lang="'+lang+'"]:is(input,textarea)');
 const zh=box('name','zh-CN'),en=box('name','en');
 await sw.waitFor();
 assert.equal(await sw.getAttribute('aria-checked'),'false');
 const enable=async()=>{page.once('dialog',d=>d.accept());await sw.tap();};
 await enable();
 assert.equal(await sw.getAttribute('aria-checked'),'true');
 assert.equal(await page.locator('.ecv-company .ecv-sections').count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const apply=page.getByRole('button',{name:'采用译文建议 · 合成示例'});
 await zh.dispatchEvent('compositionstart');
 await zh.fill('花园');
 await page.waitForTimeout(1250);
 assert.equal(calls.length,0);
 await zh.fill('花园研究');
 await zh.dispatchEvent('compositionend');
 await apply.waitFor();
 assert.equal(await en.inputValue(),'');
 assert.equal(await en.getAttribute('placeholder'),'Garden study');
 assert.deepEqual(calls.map(c=>c.text),['花园研究']);
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'translation-mobile.png')});
 await sw.tap();
 assert.equal(await apply.count(),0);
 assert.notEqual(await en.getAttribute('placeholder'),'Garden study');
 await enable();
 await zh.fill('园林研究');
 await apply.waitFor();
 await en.press('Tab');
 await page.waitForFunction(()=>document.querySelector('[data-field=name] input[lang=en]').value==='Garden study');
 assert.equal((await (await site(author)).json()).version,0);
 await zh.fill('修改中文');
 await page.waitForTimeout(1200);
 assert.equal(calls.length,2);
 assert.equal(await en.inputValue(),'Garden study');
 const tag=box('tagline','en');
 await tag.fill('Garden notes');
 await apply.tap();
 await page.waitForFunction(()=>document.querySelector('[data-field=tagline] textarea[lang=zh-CN]').value==='花园观察');
 await page.getByRole('button',{name:'保存草稿'}).click();
 await page.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor();
 const next=await worker.session('owner',false);
 const view=await (await site(next)).json();
 assert.equal(view.version,1);
 assert.equal(view.calls,0);
 assert.equal(view.draft.en.name,'Garden study');
 assert.equal(view.draft.zh.tagline,'花园观察');
 assert.equal(view.published,null);
 await page.reload();
 assert.equal(new URL(page.url()).hash,'#identity');
 await sw.waitFor();
 assert.equal(await sw.getAttribute('aria-checked'),'false');
 assert.equal(await en.inputValue(),'Garden study');
 await page.setViewportSize({width:1440,height:960});
 await page.locator('[data-workspace=enterprise] a[href="#intro"]').click();
 if(await sw.getAttribute('aria-checked')==='false')await enable();
 const about=box('introduction','zh-CN');
 await about.fill('河边的花园。'.repeat(70));
 await box('introduction','en').press('Shift+Tab');
 await page.getByRole('button',{name:'查看译文建议 · 合成示例'}).waitFor();
 await box('introduction','en').press('Tab');
 await page.getByRole('dialog').getByRole('button',{name:'取消'}).click();
 assert.equal(await box('introduction','en').inputValue(),'');
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'translation-wide.png')});
 delay=Promise.withResolvers();
 await about.fill('晚到');
 await page.waitForTimeout(1700);
 assert.equal(calls.at(-1).text,'晚到');
 await box('introduction','en').fill('Keep my edits');
 delay.resolve();delay=null;
 await page.waitForTimeout(650);
 assert.equal(await apply.count(),0);
 assert.equal(await box('introduction','en').inputValue(),'Keep my edits');
 await about.fill('');
 await box('introduction','en').fill('');
 await about.fill('断开');
 await page.getByText(/翻译未确认/).waitFor();
 await page.waitForTimeout(1500);
 assert.equal(calls.filter(x=>x.text==='断开').length,1);
 assert.equal(await about.inputValue(),'断开');
 await sw.click();
 await about.fill('景观工作室');
 await box('history','zh-CN').fill('团队成立');
 await enable();
 await page.getByRole('button',{name:'批量翻译',exact:true}).click();
 const batch=page.getByRole('dialog');
 await batch.getByText(/模拟请求上限 · 2/).waitFor();
 await batch.getByRole('button',{name:'确认并开始翻译'}).click();
 await batch.getByText(/请逐条核实/).waitFor();
 const targets=batch.getByRole('checkbox');
 assert.equal(await targets.count(),2);
 await targets.first().check();
 await batch.getByRole('button',{name:'采纳选中建议'}).click();
 await batch.waitFor({state:'hidden'});
 assert.equal(await box('introduction','en').inputValue(),'Garden study');
 assert.equal(await box('history','en').inputValue(),'');
 await page.getByRole('button',{name:'撤销采纳'}).click();
 assert.equal(await box('introduction','en').inputValue(),'');
 assert.equal(await about.inputValue(),'景观工作室');
 assert.equal((await (await site(next)).json()).version,1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});
