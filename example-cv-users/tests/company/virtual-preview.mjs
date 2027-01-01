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
import {poster} from './check-image.mjs'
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
 const snapshot=page.locator('[data-site-summary="1"]')
 await snapshot.waitFor()
 assert.match(await snapshot.innerText(),/企业草稿 v1/)
 assert.match(await snapshot.innerText(),/最近更新/)
 assert.doesNotMatch(await snapshot.innerText(),/example.invalid|林间设计工作室/)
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
  await page.getByRole('region',{name,exact:true}).waitFor()
  assert.equal(await page.locator('.ecv-company .ecv-sections').count(),0)
  assert.equal(await page.getByRole('link',{name,exact:true}).count(),1)
  assert.equal(await page.locator('[data-workspace=enterprise] a[aria-current=page]').innerText(),name)
  assert.equal(await page.locator('.ecv-company button').filter({hasText:name}).count(),0)
  assert.ok(await page.locator('.ecv-preview iframe').isVisible())
  if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'editor-'+anchor+'.png'),fullPage:true})
  await page.locator('[data-workspace=enterprise] a[href="#overview"]').click()
  await btn.waitFor()
 }
 await page.setViewportSize({width:390,height:844})
 await page.getByRole('button',{name:'打开导航'}).click()
 await page.locator('#org-mobile-nav a[href="#jobs"]').click()
 await page.getByRole('heading',{name:'招聘中心',exact:true}).waitFor()
 assert.equal(await page.locator('#org-mobile-nav').isVisible(),false)
 await clickArea('企业概览')
 const mobileTab=async key=>{
  await page.getByRole('button',{name:'打开导航'}).click()
  await page.locator('#org-mobile-nav a[href="#'+key+'"]').click()
  await page.waitForFunction(k=>location.hash==='#'+k,key)
  assert.equal(await page.locator('#org-mobile-nav').isVisible(),false)
 }
 await clickArea('企业素材库')
 await page.getByRole('heading',{name:'素材与授权'}).waitFor()
 await mobileTab('overview')
 await clickArea('版本与发布')
 await page.getByRole('heading',{name:'版本历史'}).waitFor()
 await mobileTab('overview')
 assert.doesNotMatch(await page.locator('body').innerText(),/个人简历|编辑简历|教育经历|个人网站/)
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'trial-nav.png'),fullPage:true})
 await btn.click()
 const name=page.getByRole('textbox',{name:'企业名称 · 中文'})
 await name.waitFor()
 assert.equal(await name.inputValue(),sample.zh.name)
 const editor=page.locator('.ecv-company')
 const click=label=>editor.getByRole('button',{name:label,exact:true}).first().click()
 await page.setViewportSize({width:1440,height:960})
 const rail=page.locator('[data-workspace="enterprise"]')
 const enName=page.getByRole('textbox',{name:'企业名称 · English'})
 const inline=page.frameLocator('.ecv-preview iframe').locator('body')
 await inline.getByText(sample.zh.name,{exact:false}).first().waitFor()
 await name.fill('')
 await inline.locator('header [data-example]').waitFor()
 assert.equal(await name.inputValue(),'')
 assert.equal(await inline.locator('header [data-example]').innerText(),'林间设计工作室')
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'example.png')})
 await click('隐藏示例')
 await inline.locator('[data-example]').first().waitFor({state:'detached'})
 assert.equal(await name.getAttribute('placeholder'),'')
 await click('显示示例')
 await inline.locator('header [data-example]').waitFor()
 await click('预览已保存网站')
 const dialog=page.getByRole('dialog')
 await dialog.waitFor()
 const large=page.frameLocator('.ecv-website-dialog iframe').locator('body')
 await large.getByText(sample.zh.name,{exact:false}).first().waitFor()
 assert.equal(await large.locator('[data-example]').count(),0)
 await dialog.getByRole('button',{name:'关闭'}).click()
 assert.equal(await name.inputValue(),'')
 await name.fill(sample.zh.name)
 await inline.getByText(sample.zh.name,{exact:false}).first().waitFor()
 const full=page.getByRole('button',{name:'完整预览',exact:true})
 await full.click()
 await large.getByText(sample.zh.name,{exact:false}).first().waitFor()
 await page.keyboard.press('Escape')
 await dialog.waitFor({state:'hidden'})
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'identity.png')})
 // Private uploads must not publish, reset bilingual edits or silently save a slot.
 const upload=async (label,filename,size)=>{
  const input=editor.getByLabel(label,{exact:true})
  assert.equal(await input.count(),1)
  await input.setInputFiles({name:filename,mimeType:'image/png',buffer:await poster(size,size)})
  await input.and(editor.locator('fieldset:not([disabled]) input[type=file]:enabled')).waitFor()
 }
 const logo=editor.getByRole('combobox',{name:'企业标志',exact:true})
 await upload('上传首页主图','cover.png',128)
 const cover=editor.getByRole('combobox',{name:'首页主图',exact:true})
 assert.ok(await cover.inputValue())
 await inline.locator('.hero img').waitFor()
 assert.equal((await (await site(author)).json()).draft.cover,'')
 await cover.selectOption('')
 await enName.fill('Test studio EN')
 await upload('上传企业 Logo','studio.png',96)
 await inline.locator('header img').waitFor()
 const logoId=await logo.inputValue()
 assert.ok(logoId)
 assert.equal(await enName.inputValue(),'Test studio EN')
 assert.equal((await (await site(author)).json()).draft.logo,'')
 await enName.fill(sample.en.name)
 await rail.locator('a[href="#case"]').click()
 await editor.getByRole('region',{name:'客户案例',exact:true}).waitFor()
 const caseName=editor.locator('.ecv-editor-item [data-field=name] input[lang=zh-CN]')
 const scroller=editor.locator('.ecv-preview-scroll')
 await page.waitForFunction(()=>document.querySelector('.ecv-preview-scroll')?.scrollTop>0)
 assert.equal(await scroller.getAttribute('data-anchor'),'i-'+sample.items.find(item=>item.type==='case').id)
 assert.equal(await scroller.locator('iframe').getAttribute('sandbox'),'')
 const initialScroll=await scroller.evaluate(el=>el.scrollTop)
 await scroller.evaluate(el=>{el.scrollTop=70})
 const originalCase=await caseName.inputValue()
 assert.equal(originalCase,sample.items.find(item=>item.type==='case').zh.name)
 await caseName.fill('')
 const related=inline.locator('#product a[href^="#i-"]')
 await related.locator('[data-example]').waitFor()
 assert.match(await related.innerText(),/相关案例 · 社区阅读空间改造/)
 assert.doesNotMatch(await inline.innerText(),/example-[a-f0-9-]{36}/)
 assert.equal(await scroller.evaluate(el=>el.scrollTop),70)
 assert.ok(initialScroll>70)
 await caseName.fill(originalCase)
 await upload('上传案例图片','case.png',124)
 await inline.locator('#case img').waitFor()
 const caseId=await editor.getByRole('combobox',{name:'展示图片'}).inputValue()
 assert.ok(caseId&&caseId!==logoId)
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'case-image.png')})
 await click('保存草稿')
 await editor.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor()
 await page.reload()
 await inline.locator('#case img').waitFor()
 const uploaded=await (await site(author)).json()
 assert.equal(uploaded.draft.logo,logoId)
 assert.equal(uploaded.draft.items.find(item=>item.type==='case').image,caseId)
 assert.equal(uploaded.published==null,true)
 assert.deepEqual(uploaded.grants,{})
 await editor.getByRole('combobox',{name:'展示图片'}).selectOption('')
 await rail.locator('a[href="#identity"]').click()
 await logo.selectOption('')
 await click('保存草稿')
 await editor.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor()
 assert.deepEqual((await (await site(author)).json()).draft,sample)
 const enEdited=sample.en.name+' Lab'
 assert.equal(await enName.inputValue(),sample.en.name)
 const edited=sample.zh.name+' 甲'
 await enName.fill(enEdited)
 await name.fill(edited)
 await rail.locator('a[href="#media"]').click()
 await rail.locator('a[href="#media"][aria-current="page"]').waitFor()
 assert.equal(new URL(page.url()).hash,'#media')
 assert.match(await page.locator('.dashboard-breadcrumb').innerText(),/素材与授权/)
 await page.getByRole('region',{name:'素材与授权',exact:true}).waitFor()
 await rail.locator('a[href="#identity"]').click()
 await name.waitFor()
 assert.equal(await name.inputValue(),edited)
 const dialogs=[]
 const deny=async dialog=>{dialogs.push(dialog.type());await dialog.dismiss()}
 page.on('dialog',deny)
 await rail.locator('a[href="#jobs"]').click()
 await page.waitForFunction(()=>location.hash==='#identity')
 assert.deepEqual(dialogs,['confirm'])
 assert.equal(await enName.inputValue(),enEdited)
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
  assert.equal(await view.locator('[data-example]').count(),0)
  const text=await view.innerText()
  assert.ok(text.includes(lang==='zh'?'虚构站点':'Fictional demonstration'))
  assert.equal(await view.locator('#join,#contact').count(),0)
  for(const key of ['join','contact','team'])if(value[key])assert.ok(!text.includes(value[key]))
 }
 for(const width of [320,390,768,1024,1280,1440]){
  await page.setViewportSize({width,height:900})
  await mobileOrRail(width,'product')
  await editor.getByRole('region',{name:'产品与服务'}).waitFor()
  assert.equal(await editor.locator('.ecv-sections').count(),0)
  assert.equal(await page.locator('.enterprise-shell .dashboard-nav-current:visible').count(),width>800?1:0)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const narrow=width<=1024
  assert.equal(await editor.getByRole('button',{name:/^(手机|桌面|发布预览|编辑预览|全屏|Desktop|Mobile|Publication preview|Editing view|Full screen)$/}).count(),0)
  assert.equal(await editor.locator('.ecv-preview .ecv-tools, dialog.ecv-full').count(),0)
  assert.equal(await editor.locator('.ecv-view').isVisible(),narrow)
  const field=editor.locator('.ecv-fields')
  assert.ok(await field.isVisible())
  assert.equal(await editor.locator('.ecv-preview').isVisible(),!narrow)
  const item=editor.locator('.ecv-editor-item').first()
  const zhField=item.locator('input[lang=zh-CN]'),enField=item.locator('input[lang=en]')
  assert.equal(await item.locator('input[type=url]').count(),1)
  assert.equal(await item.locator('input[type=checkbox]').count(),1)
  assert.equal(await item.locator('textarea[lang=en]').count(),2)
  assert.equal(await item.locator('textarea[lang=zh-CN]').count(),2)
  const left=await zhField.boundingBox(),right=await enField.boundingBox()
  assert.ok(left&&right)
  if(width<400)assert.ok(right.y>=left.y+left.height)
  if(width>=1280){
   assert.ok(right.x>=left.x+left.width&&Math.abs(right.y-left.y)<2)
   const long=item.locator('[data-field="intro"] textarea')
   const upper=await long.first().boundingBox(),lower=await long.last().boundingBox()
   assert.ok(lower.y>=upper.y+upper.height&&upper.width>350)
  }
  if(!narrow){
   const form=await field.boundingBox(),preview=await editor.locator('.ecv-preview').boundingBox()
   assert.ok(form.width>330&&preview.width>370&&form.x+form.width<=preview.x)
  }
  if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'product-'+width+'.png')})
 }
 async function mobileOrRail(width,key){
  if(width>800)await rail.locator('a[href="#'+key+'"]').click()
  else await mobileTab(key)
 }
 await rail.locator('a[href="#identity"]').click()
 await name.fill(edited)
 assert.equal(await enName.inputValue(),sample.en.name)
 await enName.fill(enEdited)
 await page.setViewportSize({width:390,height:844})
 const tagline=editor.locator('[data-field=tagline] textarea[lang=zh-CN]')
 const longTag='介绍工作室与社区共创的项目，'.repeat(12)
 await tagline.fill(longTag)
 assert.equal(await tagline.inputValue(),longTag)
 assert.ok(await tagline.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.clientHeight>=80))
 const saves=editor.locator('.ecv-save-tools button')
 const y=await saves.evaluateAll(els=>els.filter(el=>el.clientWidth).map(el=>el.getBoundingClientRect().top))
 assert.equal(y.length,2)
 assert.ok(Math.abs(y[0]-y[1])<2)
 await tagline.fill(sample.zh.tagline)
 const viewButton=label=>editor.locator('.ecv-view button').filter({hasText:label}).click()
 await viewButton('预览')
 await view.getByText(edited,{exact:false}).first().waitFor()
 await click('切换预览语言')
 await view.getByText(enEdited,{exact:false}).first().waitFor()
 await click('切换预览语言')
 await view.getByText(edited,{exact:false}).first().waitFor()
 assert.equal(await editor.locator('.ecv-fields').isVisible(),false)
 if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'preview-390.png')})
 await viewButton('编辑')
 assert.equal(await name.inputValue(),edited)
 assert.equal(await enName.inputValue(),enEdited)
 await enName.fill(sample.en.name)
 await name.fill(sample.zh.name)
 await viewButton('预览')
 await editor.getByText('灰色为填写示例，不会保存',{exact:true}).waitFor()
 await mobileTab('versions')
 await viewButton('预览')
 await editor.getByText('仅预览已勾选且获准的内容',{exact:true}).waitFor()
 await scope('zh')
 await click('切换预览语言')
 await scope('en')
 await click('切换预览语言')
 await scope('zh')
 await mobileTab('identity')
 await viewButton('预览')
 await editor.getByText('灰色为填写示例，不会保存',{exact:true}).waitFor()
 await mobileTab('versions')
 await click('提交审核')
 await editor.getByRole('button',{name:'已提交',exact:true}).waitFor()
 await editor.getByLabel('已审核双语内容、素材授权与发布范围').check()
 await viewButton('预览')
 await editor.getByText('仅预览已勾选且获准的内容').waitFor()
 await scope('zh')
 await viewButton('编辑')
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
