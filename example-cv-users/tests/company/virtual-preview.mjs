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
import {sampleCompany} from './sample.mjs';
import {virtualPath,virtualSlug} from '../../lib/company/virtual.mjs';

test('fictional publisher: both preview paths and the visitor page share the same scope', {timeout:160000},async t=>{
 const f=await fixture(t);await f.open();
 const owner=await f.account('owner'),reviewer=await f.account('judge');
 const plan={org,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
  simulatedReviewer:{id:reviewer.id,appointment:id(),expiresAt:Date.now()+600000}};
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'));
 const dir=mkdtempSync(join(tmpdir(),'virtual-publisher-'));
 const boot=virtual=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan,virtual,sameSchema:true});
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

 const sample=sampleCompany()
 const saved=await site(author,{action:'save',request:id(),expected:0,draft:sample})
 assert.equal(saved.status,200)
 const worker=app
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const ctx=await browser.newContext({locale:'zh-CN',serviceWorkers:'block',viewport:{width:390,height:844}});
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
 await page.getByText(/仅限虚构资料测试/).waitFor()
 assert.equal(await page.locator('[data-section=people],.staff-work,.job-home').count(),0)
 const clickArea=name=>page.getByRole('button',{name,exact:true}).click()
 await page.getByText(/模拟模式/).waitFor()
 assert.equal(await page.locator('a[href*="personal=1"], .job-home, .career-guide').count(),0)
 assert.equal(await page.locator('.org-home .dashboard-shortcuts h3').count(),7)
 for(const width of [320,390,1024,1440]){
  await page.setViewportSize({width,height:width>600?1000:844})
  if(width>800)await page.locator('[data-workspace="enterprise"] .dashboard-nav-group').first().waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'overview-'+width+'.png'),fullPage:true})
 }
 for(const [anchor,name] of [['intro','企业简介'],['business','业务与优势'],['product','产品与服务'],['case','客户案例'],['team','团队与文化'],['contact','联系与招聘']]){
  await page.locator('.org-home .dashboard-shortcuts a[href="#'+anchor+'"]').click()
  await page.getByRole('heading',{name,exact:true}).waitFor()
  if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'editor-'+anchor+'.png'),fullPage:true})
  await clickArea('企业概览')
  await btn.waitFor()
 }
 await page.setViewportSize({width:390,height:844})
 await page.getByRole('button',{name:'打开导航'}).click()
 await page.locator('#org-mobile-nav a[href="#jobs"]').click()
 await page.getByRole('heading',{name:'招聘中心',exact:true}).waitFor()
 assert.equal(await page.locator('#org-mobile-nav').isVisible(),false)
 await clickArea('企业概览')
 await clickArea('企业素材库')
 await page.getByRole('heading',{name:'素材与授权'}).waitFor()
 await clickArea('企业概览')
 await clickArea('版本与发布')
 await page.getByRole('heading',{name:'版本历史'}).waitFor()
 await clickArea('企业概览')
 assert.doesNotMatch(await page.locator('body').innerText(),/个人简历|编辑简历|教育经历|个人网站/)
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'trial-nav.png'),fullPage:true})
 await btn.click()
 const name=page.getByPlaceholder('填写对外使用的企业名称')
 await name.waitFor()
 assert.equal(await name.inputValue(),sample.zh.name)
 const editor=page.locator('.ecv-company')
 const click=label=>editor.getByRole('button',{name:label,exact:true}).first().click()
 await page.setViewportSize({width:1440,height:960})
 const rail=page.locator('[data-workspace="enterprise"]')
 const edited=sample.zh.name+' 甲'
 await name.fill(edited)
 await editor.locator('[aria-pressed]').filter({hasText:'素材与授权'}).click()
 await rail.locator('a[href="#media"][aria-current="page"]').waitFor()
 assert.equal(new URL(page.url()).hash,'#media')
 assert.match(await page.locator('.dashboard-breadcrumb').innerText(),/素材与授权/)
 await rail.locator('a[href="#identity"]').click()
 await name.waitFor()
 assert.equal(await name.inputValue(),edited)
 const dialogs=[]
 const deny=async dialog=>{dialogs.push(dialog.type());await dialog.dismiss()}
 page.on('dialog',deny)
 await rail.locator('a[href="#jobs"]').click()
 await page.waitForFunction(()=>location.hash==='#identity')
 assert.deepEqual(dialogs,['confirm'])
 assert.equal(await name.inputValue(),edited)
 assert.ok(await page.evaluate(()=>!dispatchEvent(new Event('beforeunload',{cancelable:true}))))
 page.off('dialog',deny)
 const accept=async dialog=>{dialogs.push(dialog.type());await dialog.accept()}
 page.on('dialog',accept)
 await rail.locator('a[href="#jobs"]').click()
 await page.getByRole('heading',{name:'招聘中心',exact:true}).waitFor()
 assert.deepEqual(dialogs,['confirm','confirm'])
 page.off('dialog',accept)
 await rail.locator('a[href="#identity"]').click()
 await name.waitFor()
 assert.equal(await name.inputValue(),sample.zh.name)
 await page.setViewportSize({width:390,height:844})
 const view=page.frameLocator('.ecv-preview iframe').locator('body')
 async function scope(lang){
  const value=sample[lang]
  await view.getByText(value.name,{exact:false}).first().waitFor()
  const text=await view.innerText()
  assert.ok(text.includes(lang==='zh'?'虚构站点':'Fictional demonstration'))
  assert.equal(await view.locator('#join,#contact').count(),0)
  for(const key of ['join','contact','team'])if(value[key])assert.ok(!text.includes(value[key]))
 }
 await click('发布预览')
 await scope('zh')
 await click('English')
 await scope('en')
 await click('中文')
 await scope('zh')
 // The shared pressed style contributes a checkmark to the accessible name.
 const toggle=editor.locator('.ecv-preview button[aria-pressed=true]').filter({hasText:/^编辑预览$/})
 assert.equal(await toggle.count(),1)
 await toggle.click()
 await editor.getByText('编辑预览，含私有内容',{exact:true}).waitFor()
 await click('版本与发布')
 await click('提交审核')
 await editor.getByRole('button',{name:'已提交',exact:true}).waitFor()
 await editor.getByLabel('已审核双语内容、素材授权与发布范围').check()
 await editor.getByText('仅预览已勾选且获准的内容').waitFor()
 await scope('zh')
 await click('发布官网')
 await editor.getByText('访客入口').waitFor()
 for(const lang of ['zh','en']){
  const res=await app.mf.dispatchFetch('https://website.example.invalid'+virtualPath+'?lang='+lang)
  assert.equal(res.status,200)
  const html=await res.text()
  assert.ok(html.includes(lang==='zh'?'虚构站点':'Fictional demonstration'))
  assert.doesNotMatch(html,/<section id="(?:join|contact)">/)
  assert.ok(html.includes(sample[lang].name))
 }
 assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.orgs'),'0')
})
