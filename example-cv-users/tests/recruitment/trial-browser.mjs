// Set S5_PLAYWRIGHT_MODULE to the existing local Playwright installation.
import {room}from'./trial-fixture.mjs'
import { origin } from './worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
const { chromium } = await import(process.env.S5_PLAYWRIGHT_MODULE);
test('dedicated trial in the existing enterprise page / approval, reload, withdrawal',{timeout:170000},async t=>{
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
  await page.waitForURL(origin+'/dashboard');
  await page.goto(origin+'/dashboard/enterprise?lang=zh')
  await page.getByText(/仅限虚构资料测试/).waitFor()
  assert.equal(await page.locator('[data-section]').count(),0)
  await btn('岗位助手').click()
  const brief=page.getByLabel('补充岗位原文（可选）')
  const input='每周整理虚构渠道报表。SQL 为加分项。'
  await brief.fill(input)
  await btn('生成建议').click()
  const text=page.getByLabel('私人草稿',{exact:true})
  await text.waitFor()
  assert.ok((await text.inputValue()).includes('SQL 为加分项'))
  await text.fill(await text.inputValue()+'\n人工校对。')
  await btn('保存私人草稿').click()
  await page.getByText('服务端已保存私稿。').waitFor()
  await brief.fill('替换原文')
  await brief.fill(input)
  await page.getByText('与已保存版本一致。').waitFor()
  await page.getByLabel('已逐项核对原文、条件、数字和不确定项').check()
  await btn('确认采用到私稿').click()
  await btn('撤销采用').waitFor()
  await shot('mobile-zh')
  await page.reload()
  await btn('岗位助手').click()
  await btn('撤销采用').click()
  await page.getByText('已撤销采用，保留草稿。').waitFor()
  assert.match(await text.inputValue(),/人工校对/)
  await page.setViewportSize({width:1440,height:900})
  await page.goto(origin+'/dashboard/enterprise?lang=en')
  await btn('Profile Assistant').click()
  await btn('Generate suggestion').click()
  await page.getByLabel('Private draft',{exact:true}).waitFor()
  assert.match(await page.getByLabel('Private draft',{exact:true}).inputValue(),/fictional project reports/)
  await shot('desktop-en')
  await action(review,'stop',200,approved)
  page.on('dialog',d=>d.accept())
  await page.reload()
  await page.getByText(/Test access is pending or stopped/).waitFor()
  assert.equal(await btn('Profile Assistant').count(),0)
})
