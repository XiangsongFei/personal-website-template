// Set S5_PLAYWRIGHT_MODULE to the existing local Playwright installation.
import { setup } from './worker.mjs';
import {facts} from './fixture.mjs';
import { origin } from './worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
const { chromium } = await import(process.env.S5_PLAYWRIGHT_MODULE);
test('enterprise intent through sign in, scoped navigation, two teams and separate tabs',{timeout:170000},async t=>{
  const f=await setup(t,undefined,undefined,undefined,false,undefined,undefined,undefined,undefined,'founder');
  await f.open()
  const judge=await f.account('judge')
  await f.sql(`INSERT INTO cv_recruit.staff VALUES('${judge.id}','review',now()+interval '1 hour')`)
  const orgs=[]
  for(const name of ['Alpine Atelier','Lakeside Studio']){
   const {org}=await f.change('founder','createOrg',{name})
   orgs.push(org)
   await f.change('founder','submitOrg',{org,revision:1})
   await f.change('judge','approve',{org,revision:2,human:true})
  }
  await f.change('founder','saveJob',{org:orgs[0],title:'Field planner',revision:0,spec:facts})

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
    if(r.status===303&&url.pathname==='/dashboard/enterprise'){
      // Playwright does not intercept the redirect chain of a fulfilled route.
      // Verify the exact Worker challenge before navigating locally.
      const target=r.headers.get('location')
      assert.equal(target,'/login#enterprise')
      return route.fulfill({contentType:'text/html',body:'<script>location.replace("/login#enterprise")</script>'})
    }
    const h=Object.fromEntries(r.headers);
    for(const k of ['set-cookie','content-length','content-encoding'])delete h[k];
    const lines=r.headers.getSetCookie();
    if(lines.length)h['set-cookie']=lines.join('\n');
    await route.fulfill({status:r.status,headers:h,body:Buffer.from(await r.arrayBuffer())});
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(12500);
  page.on('pageerror',error=>errors.push(error.name));

  const credentials=f.credentials('founder')
  const shots=process.env.ENTERPRISE_SHOTS
  async function capture(tab,file){
   assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   if(shots)await tab.screenshot({path:join(shots,file+'.png'),fullPage:true})
  }
  await page.goto(origin+'/login?lang=en#enterprise')
  await page.locator('a[href="/register?lang=en#enterprise"]').click()
  await page.getByText('Create or join an organization after registration.',{exact:true}).waitFor()
  await page.locator('a[href="/login?lang=en#enterprise"]').click()
  await page.locator('a[href="/forgot-password?lang=en#enterprise"]').waitFor()
  await page.fill('[name=email]',credentials.email)
  await page.fill('[name=password]',credentials.password)
  await page.press('[name=password]','Enter')
  await page.waitForURL(u=>u.pathname.startsWith('/dashboard'))
  assert.equal(new URL(page.url()).pathname,'/dashboard/enterprise')
  assert.equal(new URL(page.url()).searchParams.get('lang'),'en')
  await page.locator('[data-team]').waitFor()
  await page.getByText('Field planner',{exact:true}).waitFor()
  assert.equal(await page.locator('.job-home,.staff-work').count(),0)
  await capture(page,'enterprise-en-390')
  await page.setViewportSize({width:1440,height:980})
  await capture(page,'enterprise-en-1440')
  const second=await ctx.newPage()
  await second.goto(origin+'/dashboard/enterprise?lang=zh')
  await second.locator('[data-team]').selectOption(orgs[1])
  await second.getByRole('heading',{name:'Lakeside Studio',exact:true}).waitFor()
  await second.reload()
  await second.getByRole('heading',{name:'Lakeside Studio',exact:true}).waitFor()
  assert.equal(await second.getByText('Field planner',{exact:true}).count(),0)
  await second.getByText('尚未保存岗位。',{exact:true}).waitFor()
  await second.getByText(/尚无核准额度/).waitFor()
  await capture(second,'enterprise-zh-390')
  await second.setViewportSize({width:1440,height:980})
  await capture(second,'enterprise-zh-1440')
  await page.reload()
  await page.getByRole('heading',{name:'Alpine Atelier',exact:true}).waitFor()
  await page.locator('[data-shortcut=newJob]').click()
  await page.locator('[name=title]').fill('Draft for A')
  page.once('dialog',d=>d.dismiss())
  await page.locator('[data-team]').selectOption(orgs[1])
  assert.equal(await page.locator('[name=title]').inputValue(),'Draft for A')
  page.once('dialog',d=>d.accept())
  await page.locator('[data-team]').selectOption(orgs[1])
  await page.getByRole('heading',{name:'Lakeside Studio',exact:true}).waitFor()
  assert.equal(await page.locator('[name=title]').count(),0)
  for(const lang of ['zh','en']){
   await second.goto(origin+'/dashboard?personal=1&lang='+lang)
   await second.locator('.dashboard').first().waitFor()
   assert.equal(await second.locator('.enterprise-shell').count(),0)
   await capture(second,'personal-'+lang+'-1440')
   await second.setViewportSize({width:390,height:844})
   await capture(second,'personal-'+lang+'-390')
   await second.setViewportSize({width:1440,height:980})
  }
  await page.locator('[data-org-account]').click()
  await page.getByRole('link',{name:'Account security'}).click()
  await page.waitForURL(url=>url.pathname==='/account'&&url.searchParams.get('workspace')==='enterprise')
  await page.getByRole('link',{name:/Return to enterprise workspace/}).waitFor()
  assert.equal(await page.locator('a[href^="/dashboard/editor"],a[href^="/dashboard/files"]').count(),0)
  await page.getByRole('heading',{name:'Enterprise account security'}).waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(),/Unable to complete|Education|My website|Résumé editor/)
  await capture(page,'enterprise-account')
  await page.locator('a[href^="/change-password?workspace=enterprise"]').click()
  await page.locator('input[name=currentPassword]').waitFor()
  await page.getByRole('link',{name:/Return to enterprise workspace/}).click()
  await page.locator('[data-team]').waitFor()
  await page.getByRole('heading',{name:'Lakeside Studio',exact:true}).waitFor()
  await page.locator('[data-org-account]').click()
  await page.locator('[data-enterprise-logout]').click()
  await page.waitForURL(u=>u.pathname==='/login'&&u.hash==='#enterprise')
  await page.goto(origin+'/dashboard/enterprise')
  await page.waitForURL(u=>u.pathname==='/login'&&u.hash==='#enterprise')
})
