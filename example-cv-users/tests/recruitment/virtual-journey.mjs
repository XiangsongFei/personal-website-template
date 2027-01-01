// Set S5_PLAYWRIGHT_MODULE to the existing local Playwright installation.
import {room}from'./trial-fixture.mjs'
import { origin } from './worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
const { chromium } = await import(process.env.S5_PLAYWRIGHT_MODULE);
test('signed virtual applicant from generic sign-in, new job and explicit adoption',{timeout:170000},async t=>{
  const {app:f,action,review,approved}=await room(t);
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const ctx=await browser.newContext({locale:'zh-CN',serviceWorkers:'block',viewport:{width:390,height:844}});
  await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin){errors.push('external');return route.abort();}
    const headers=await req.allHeaders();delete headers['accept-encoding'];
    const body=req.postDataBuffer();
    const r=await f.mf.dispatchFetch(req.url(),{method:req.method(),headers,redirect:'manual',...(body?{body}:{})});
    const h=Object.fromEntries(r.headers);
    for(const k of ['set-cookie','content-length','content-encoding'])delete h[k];
    const lines=r.headers.getSetCookie();
    if(lines.length)h['set-cookie']=lines.join('\n');
    await route.fulfill({status:r.status,headers:h,body:Buffer.from(await r.arrayBuffer())});
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(12500);
  page.on('pageerror',error=>errors.push(error.name));

  const credentials=f.credentials('synthetic-owner');
  const btn=name=>page.getByRole('button',{name,exact:true}).first()
  const shot=name=>process.env.NIGHT_SHOTS?page.screenshot({path:join(process.env.NIGHT_SHOTS,name+'.png'),fullPage:true}):undefined
  await page.goto(origin+'/login');
  await page.fill('[name=email]',credentials.email);
  await page.fill('[name=password]',credentials.password);
  await page.press('[name=password]','Enter');
  await page.waitForURL(u=>u.pathname==='/dashboard/enterprise')
  await page.getByText(/仅限虚构资料测试/).waitFor()
  const label=x=>page.getByLabel(x,{exact:true}).first()
  assert.equal(await page.locator('.job-home,[href^="/dashboard/editor"]').count(),0)
  assert.equal(await page.locator('a[href*="personal=1"]').count(),0)
  assert.equal(await page.locator('.career-guide').count(),0)
  await shot('direct-enterprise')
  await page.getByRole('link',{name:'招聘 AI 助手',exact:true}).filter({visible:true}).first().click()
  await page.locator('#enterprise-assistants').waitFor()
  await btn('岗位助手').click()
  await btn('新建独立岗位私稿').click()
  const src='岗位名称：展览协调员。负责合成展品登记。Excel 优先。'
  await label('新岗位完整原文').fill(src)
  await btn('生成建议').click()
  const draft=label('私人草稿')
  const text=await draft.inputValue()
  assert.match(text,/展览协调员/)
  assert.doesNotMatch(text,/数据记录员|SQL|原型助理/)
  await draft.fill(text+'\n')
  await btn('保存私人草稿').click()
  await page.getByText('服务端已保存私稿。',{exact:true}).waitFor()
  await page.getByLabel('已逐项核对原文、条件、数字和不确定项').check()
  await btn('确认采用到私稿').click()
  await btn('撤销采用').waitFor()
  await shot('adopted-new')
  await page.reload()
  await btn('岗位助手').click()
  await btn('继续本标签最近的新岗位私稿').click()
  await btn('撤销采用').click()
  await page.getByText('已撤销采用，保留草稿。',{exact:true}).waitFor()
  assert.equal(await draft.inputValue(),text+'\n')
  await page.setViewportSize({width:1440,height:960})
  await page.goto(origin+'/dashboard/enterprise?lang=en')
  await page.locator('[data-workspace="enterprise"] .dashboard-brand').click()
  await page.getByText(/Fictional test only/).waitFor()
  assert.equal(new URL(page.url()).pathname,'/dashboard/enterprise')
  await shot('brand-en')
  await action(review,'stop',200,approved)
  page.on('dialog',d=>d.accept())
  await page.reload()
  await page.getByText(/Test access is pending or stopped/).waitFor()
  assert.equal(await btn('Profile Assistant').count(),0)
})
