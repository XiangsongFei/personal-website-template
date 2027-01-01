// Set S5_PLAYWRIGHT_MODULE to the existing local Playwright installation.
import { setup } from './worker.mjs';
import {facts} from './fixture.mjs';
import { origin } from './worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
const { chromium } = await import(process.env.S5_PLAYWRIGHT_MODULE);
test('enterprise login is a destination, not a preview grant or a personal template',{timeout:170000},async t=>{
  const f=await setup(t);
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
  const html=await f.mf.dispatchFetch(origin+'/login/enterprise?lang=en')
  assert.equal(html.status,200)
  const first=await html.text()
  assert.match(first,/EXAMPLE_CV \| Enterprise sign in/)
  assert.match(first,/<h1>Enterprise sign in<\/h1>/)
  for(const path of ['/login/enterprise?lang=zh','/login?lang=zh#enterprise']){
   await page.goto(origin+path)
   await page.getByRole('heading',{name:'企业登录'}).waitFor()
   await page.getByText('English',{exact:true}).click()
   await page.getByRole('heading',{name:'Enterprise sign in'}).waitFor()
   await page.locator('a[href="/register?lang=en#enterprise"]').waitFor()
   await page.locator('a[href="/forgot-password?lang=en#enterprise"]').waitFor()
   assert.equal(await page.title(),'EXAMPLE_CV | Enterprise sign in')
   await capture(page,path.includes('#')?'entry-hash':'entry-canonical')
  }
  await page.fill('[name=email]',credentials.email)
  await page.fill('[name=password]',credentials.password)
  await page.press('[name=password]','Enter')
  await page.waitForURL(u=>u.pathname.startsWith('/dashboard'))
  assert.equal(new URL(page.url()).pathname,'/dashboard/enterprise')
  await page.reload()
  await page.locator('[data-team]').waitFor()
  assert.equal(await page.title(),'EXAMPLE_CV | Enterprise workspace')
  assert.equal(await page.locator('[data-enterprise-logout]').count(),0)
  await page.locator('[data-section=jobs]').click()
  await page.locator('[data-job]').first().waitFor()
  assert.match(await page.locator('[data-job]').innerText(),/^Field planner · v1 · /)
  await capture(page,'return-enterprise')
  const personal=await ctx.newPage()
  await personal.goto(origin+'/dashboard?personal=1&lang=zh')
  await personal.locator('.dashboard').first().waitFor()
  await page.goto(origin+'/login/enterprise?lang=en')
  await page.locator('[name=email]:enabled').waitFor()
  await page.waitForLoadState('networkidle')
  assert.equal(await page.locator('a[href^="/dashboard"]').count(),0)
  assert.doesNotMatch(await page.locator('body').innerText(),/使用当前账号进入|Continue to personal workspace|Continue with the signed-in account/)
  await page.getByRole('heading',{name:'Enterprise sign in',exact:true}).waitFor()
  await page.fill('[name=email]',credentials.email)
  await page.fill('[name=password]',credentials.password)
  await page.press('[name=password]','Enter')
  await page.locator('[data-team]').waitFor()
  assert.equal(new URL(page.url()).pathname,'/dashboard/enterprise')
  assert.equal(new URL(personal.url()).pathname,'/dashboard')
  assert.equal(await personal.locator('.enterprise-shell').count(),0)
})
