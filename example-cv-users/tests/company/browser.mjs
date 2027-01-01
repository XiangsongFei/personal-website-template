// Disposable PG17, GoTrue, PostgREST and normal local application build only.
import {fixture} from '../recruitment/fixture.mjs';
import {setup} from '../recruitment/worker.mjs';
import {sampleCompany} from './sample.mjs';
import {origin as users} from '../recruitment/worker.mjs';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE)
import {randomUUID as id} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

test('compiled enterprise navigation and company editor, two languages and two widths',{timeout:110000},async t=>{
 const f=await fixture(t);
 await f.open();
 const r=await f.account('r');
 await f.sql(`INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`);
 const plans=[];
 for(const tag of ['perch-demo','garden-demo']){
   const {org}=await f.change(tag,'createOrg',{name:'Synthetic '+tag});
   await f.change(tag,'submitOrg',{org,revision:1});
   await f.change('r','approve',{org,revision:2,human:true});
   plans.push({org,slug:tag,epoch:1,validUntil:Date.now()+3600000});
 }
 const dir=mkdtempSync(join(tmpdir(),'company-isolated-'));
 t.after(()=>rmSync(dir,{recursive:true}));
 let publicationId=null;
 const plan=plans[0];
 async function registry(req){
   assert.equal(req.url,'https://company.invalid/status');
   assert.equal(req.headers.has('cookie'),false);
   const row=await req.json();
   assert.deepEqual(row,{org:plan.org,epoch:plan.epoch,slug:plan.slug});
   return Response.json({...plan,publicationId,active:true,confirmed:true,jobs:[]});
 }
 const options={fixture:f,plans,dir,registry};
 const worker=await setup(t,undefined,undefined,undefined,false,undefined,undefined,undefined,options,plan.slug);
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

 const credentials=worker.credentials(plan.slug)
 await page.goto(users+'/login?lang=zh#enterprise')
 await page.fill('[name=email]',credentials.email)
 await page.fill('[name=password]',credentials.password)
 await page.press('[name=password]','Enter')
 await page.waitForURL(u=>u.pathname==='/dashboard/enterprise')
 const data=sampleCompany()
 const btn=name=>page.getByRole('button',{name,exact:true})
 const api=async cmd=>page.evaluate(async payload=>{
   const h=await fetch('/dashboard/editor',{method:'HEAD'})
   const r=await fetch('/api/recruitment',{method:'POST',headers:{'X-Company-Site':'v1',
    'X-Workspace-Draft-Scope':h.headers.get('X-Workspace-Draft-Scope'),'Content-Type':'application/json'},body:JSON.stringify(payload)})
   if(!r.ok)throw Error('company demo '+r.status)
   return await r.json()
 },{op:'companySite',org:plan.org,action:'save',request:id(),expected:0,...cmd})
 await page.locator('[data-shortcut=website]').waitFor()
 await api({draft:data})
 await page.locator('[data-shortcut=website]').click()
 const name=page.getByPlaceholder('填写对外使用的企业名称')
 await name.waitFor()
 assert.equal(await name.inputValue(),data.zh.name)
 const frame=()=>page.frameLocator('.ecv-preview iframe').locator('body')
 await name.fill('城市与水 · 虚构测试')
 await frame().getByText('城市与水 · 虚构测试',{exact:false}).first().waitFor()
 await btn('保存草稿').click()
 await page.getByText('企业草稿已保存，尚未发布。',{exact:true}).waitFor()
 await page.reload()
 await page.locator('[data-shortcut=website]').click()
 await name.waitFor()
 assert.equal(await name.inputValue(),'城市与水 · 虚构测试')
 for(const lang of ['zh','en']){
  if(lang==='en'){
   await page.goto(users+'/dashboard/enterprise?lang=en')
   await page.locator('[data-section=website]').click()
   const field=page.getByPlaceholder('Public company name')
   await field.waitFor()
   assert.equal(await field.inputValue(),data.en.name)
  }
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:970})
   await frame().getByText(lang==='zh'?'城市与水 · 虚构测试':data.en.name,{exact:false}).first().waitFor()
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   if(process.env.ENTERPRISE_SHOTS)await page.screenshot({path:join(process.env.ENTERPRISE_SHOTS,'linked-'+lang+'-'+width+'.png'),fullPage:true})
  }
 }
})
