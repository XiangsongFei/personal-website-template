// Local Workers and disposable PG 17.12 only. Never grant a real company role.
import test from 'node:test';
import {readFileSync,readdirSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions}from'miniflare';
import {env} from '../fixtures/product-text.mjs';
import {managedMode} from '../../lib/site/managed-product.ts';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);
import {resolve} from 'node:path'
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
import {sampleCompany} from '../company/sample.mjs';
import {virtualPath,virtualSlug} from '../../lib/company/virtual.mjs';

test('signed synthetic owner, separate picture approvals, mobile zoom and stable withdrawn links', {timeout:160000},async t=>{
 const f=await fixture(t);await f.open();
 const owner=await f.account('owner'),reviewer=await f.account('judge');
 const plan={org,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
  simulatedReviewer:{id:reviewer.id,appointment:id(),expiresAt:Date.now()+600000}};
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'));
 const dir=mkdtempSync(join(tmpdir(),'virtual-publisher-'));
 const boot=(virtual,exhibit)=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan,virtual,exhibit,sameSchema:true});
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
 const seedApp=await boot(lease),author=await seedApp.session('owner',false),judge=await seedApp.session('judge',false);
 const modules=await api(author)({op:'modules'});
 assert.equal(modules.testRoom.certified,false);
 assert.equal(modules.testRoom.virtualPublisher,true);
 assert.equal((await site(judge)).status,403);
 for(const op of ['browse','inspect','propose','arm','newTask','organizations','approve','reviewQueue']){
  assert.equal((await author.visit(endpoint,{op,org})).status,403);
 }
 const fictional=sampleCompany()
 fictional.zh.name='晴港工作室'
 fictional.en.name='Qinggang Studio'
 let expected=0;
 for(let i=1;i<=6;i++){
  const r=await site(author,{action:'save',draft:fictional,expected,request:id()})
  assert.equal(r.status,200)
  assert.equal((await r.json()).version,i)
  expected=i
 }
 for(const [action,fields]of [['save',{draft:fictional}],['review',{}],['publish',{confirm:true}]]){
  const r=await site(author,{action,expected,request:id(),...fields});
  assert.equal(r.status,200,action);expected=(await r.json()).version;
 }
 const read=w=>w.mf.dispatchFetch('https://website.example.invalid'+virtualPath);
 const html=await read(seedApp);
 assert.equal(html.status,200);assert.match(await html.text(),/虚构站点/);
 const doc=await (await site(author)).json()
 assert.equal(doc.published.version,9)
 const pin={mode:'fictional-text-v1',confirmed:true,origin:'https://website.example.invalid',epoch:lease.epoch,
   approval:lease.approval,receipt:lease.receipt,publicationId:doc.published.id,version:doc.published.version,
   issuedAt:Date.now(),expiresAt:Date.now()+86400000*3600}
 await seedApp.mf.dispose()

const host='example-cv-users',slug='/company/virtual/fictional-studio'
const record={owner:plan.owner,approval:lease.approval,receipt:lease.receipt,origin:pin.origin,version:9,epoch:pin.epoch,
 expiresAt:pin.expiresAt,publicationId:pin.publicationId}
const classes={USERS_RECOVERY_STATE:'RecoveryState',ECV_REVIEW_STATE:'EnterpriseMaterialTrial',ECV_GALLERY_STATE:'PortfolioGrants',ECV_COMPANY_STORE:'CompanySite',ECV_COMPANY_ADDRESSES:'CompanyAddress'}
const authority=Object.fromEntries(Object.entries(classes).map(([binding,className])=>[binding,{className,useSQLite:true}]))
const cross=Object.fromEntries(Object.entries(authority).map(([k,v])=>[k,{...v,scriptName:host}]))
const common={USERS_MODE:'production',ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),ECV_COMPANY_ORIGIN:pin.origin,
 ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_TRIAL:JSON.stringify(plan),ECV_REVIEW_ORGS:plan.org,
 ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner:plan.owner,until:plan.until})}
const live={ECV_VIRTUAL_EXHIBIT:JSON.stringify(pin)}
const flags={compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],outboundService(){throw Error('EXTERNAL')}}
function app(build,mode){
 const root=resolve(process.env[build.toUpperCase()+'_USERS_BUILD']||'dist','server')
 const files=readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.js')&&n!=='index.js')
 return {...flags,name:host,modulesRoot:root,modules:['index.js',...files].map(f=>({path:join(root,f),type:'ESModule'})),
 durableObjects:authority,bindings:{...common,...mode}}
}
const controller={...flags,name:'local-controller',modules:true,serviceBindings:{
   INITIAL:{name:'display',entrypoint:'Commissioning'},CONTROL:{name:'display',entrypoint:'Recovery'},
   MEDIA:{name:'display',entrypoint:'MediaWindow'},OFF:{name:'display',entrypoint:'Withdrawal'}},
 script:`export default{async fetch(request,env){
 const {op,args}=await request.json()
 try{
   const out=op==='inspect'?await env.INITIAL.inspect(...args):op==='init'?await env.INITIAL.initialize(...args):
    op==='media'?await env.MEDIA.run(...args):op==='stop'?await env.OFF.stop(...args):await env.CONTROL.run(...args)
   return Response.json(out)
 }catch(e){return Response.json({message:e.message},{status:409})}
 }}`}

 const unknown=[],code=readFileSync(process.env.GATE_JS,'utf8')
 const business=app('guard',live)
 const user=Object.assign(business,{
  serviceBindings:{ECV_EXHIBIT_MEDIA:{name:'display',entrypoint:'MediaOwner'},ECV_EXHIBIT_STOP:{name:'display',entrypoint:'Withdrawal'}},
  bindings:{...env,...business.bindings,USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13',
   USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:f.secret},
  assets:{directory:resolve('dist/client'),binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true}},
    async outboundService(req) {
      const u = new URL(req.url);
      const allowed = [
        '/auth/v1/user',
        '/auth/v1/token',
        '/auth/v1/logout',
        '/rest/v1/rpc/ecv_account_text_v1',
        '/rest/v1/rpc/ecv_recruitment_v1',
      ];
      if (
        !allowed.includes(u.pathname) ||
        u.origin !== env.USERS_SUPABASE_URL ||
        req.headers.has('cookie')
      ) {
        unknown.push(u.pathname.startsWith('/auth/') ? 'auth' : 'unexpected');
        return new Response(null, { status: 503 });
      }
      const path = u.pathname.replace(/^\/auth\/v1|^\/rest\/v1/, '') + u.search;
      const raw = await req.text();
      const token = req.headers.get('Authorization')?.slice(7);
      const r = await f.wire(
        path,
        req.method,
        raw ? JSON.parse(raw) : undefined,
        token,
      );
      if (r.status === 204) return new Response(null, { status: r.status });
      return Response.json(r.body, {
        status: r.status,
        headers: { 'X-Supabase-Api-Version': '2024-01-01' },
      });
    },
  });

 function create(){
   return new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:0,resourcePersistencePath:dir,workers:[user,
    {...flags,name:'display',modules:true,script:code,bindings:{DISPLAY_MINIMUM:'1'},durableObjects:{
      ...cross,DISPLAY_LOG:{className:'DisplayLog',useSQLite:true},DISPLAY_WITNESS:{className:'DisplayWitness',useSQLite:true},
      MEDIA_LOG:{className:'MediaLog',useSQLite:true},MEDIA_WITNESS:{className:'MediaWitness',useSQLite:true}
    }},controller
   ]}))
 }
 let service=create()
 t.after(async()=>{await service.dispose();assert.deepEqual(unknown,[])})
 async function call(op,args,status=200){
  const c=await service.getWorker('local-controller')
  const r=await c.fetch('https://operator.invalid/',{method:'POST',body:JSON.stringify({op,args})})
  const info=await r.json()
  assert.equal(r.status,status,info?.message)
  return info
 }

 const approval={...await call('inspect',[record]),confirmed:true}
 const held=await call('init',[record,approval])
 await call('action',[{...approval,expected:held.tip,action:'resume'}])
 const media=async action=>call('media',[{action,confirmed:true,until:Date.now()+2400000,expected:(await call('media',[{action:'status'}])).tip}])
 const visit=async path=>(await service.getWorker('display')).fetch(pin.origin+path)
 const original=await (await visit(slug)).text()
 const english=await (await visit(slug+'?lang=en')).text()
 assert.match(original,/虚构站点/)
 assert.doesNotMatch(original,/<img /)
 await media('enable')
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']})
 t.after(()=>browser.close())
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'})
 const users=env.USERS_APP_ORIGIN
 await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url())
   if(![pin.origin,users].includes(url.origin)){unknown.push('external');return route.abort()}
   const headers=await req.allHeaders();delete headers['accept-encoding']
   const data=req.postDataBuffer()
   const init={method:req.method(),headers,redirect:'manual',...(data?{body:data}:{})}
   const r=url.origin===users?await service.dispatchFetch(req.url(),init):await (await service.getWorker('display')).fetch(req.url(),init)
   if(r.status>=400&&!(url.pathname==='/api/account/session'&&r.status===401)){
    const op=url.pathname==='/api/recruitment'&&data?JSON.parse(data.toString()).op:''
    unknown.push([url.pathname,r.status,op])
   }
   const h=Object.fromEntries(r.headers)
   for(const k of ['set-cookie','content-length','content-encoding'])delete h[k]
   const lines=r.headers.getSetCookie()
   if(lines.length)h['set-cookie']=lines.join('\n')
   await route.fulfill({status:r.status,headers:h,body:Buffer.from(await r.arrayBuffer())})
 })
 const page=await ctx.newPage()
 page.setDefaultTimeout(10000)
 page.on('pageerror',error=>unknown.push(error.name))
 const account=f.credentials('owner')
 await page.goto(users+'/login?lang=zh#enterprise')
 await page.fill('[name=email]',account.email)
 await page.fill('[name=password]',account.password)
 await page.press('[name=password]','Enter')
 await page.waitForURL(u=>u.pathname==='/dashboard/enterprise')
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 const p=page.locator('details').filter({hasText:'晴港 · 合成图片许可'}).first()
 await p.locator('summary').click()
 const button=label=>p.getByRole('button',{name:label,exact:true})
 await button('读取图片许可').click()
 await button('预览合成图').first().waitFor()
 const n=await button('预览合成图').count()
 assert.equal(n,5)
 for(const i of [0,1,2,4]){
   await button('预览合成图').nth(i).click()
   await button('单独确认展示').waitFor()
   if(i===0){
    await button('取消').click()
    assert.equal(await (await visit(slug)).text(),original)
    await button('预览合成图').nth(i).click()
   }
   page.once('dialog',d=>d.accept())
   await button('单独确认展示').click()
   await p.locator('section').nth(i).getByRole('button',{name:'撤回此图'}).waitFor()
 }
 if(process.env.ART_SHOTS)await page.screenshot({path:join(process.env.ART_SHOTS,'owner.png'),fullPage:true})
 const preview=await ctx.newPage()
 let old
 for(const lang of ['zh','en']){
  const rendered=await (await visit(slug+'?lang='+lang)).text()
  assert.equal(rendered.replace(/<a href="[^"]+\/pictures\/[^"]+" target="_blank"[^>]*><img [^>]*><\/a>/gu,''),lang==='zh'?original:english)
  await preview.goto(pin.origin+slug+'?lang='+lang)
  assert.equal((await visit(slug+'/careers')).status,404)
  await preview.locator('img').evaluateAll(nodes=>Promise.all(nodes.map(n=>n.decode())))
  assert.equal(await preview.locator('img').count(),4)
  assert.ok(await preview.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.match(await preview.locator('body').innerText(),lang==='en'?/Fictional demonstration/:/虚构站点/)
  const paths=await preview.locator('img').evaluateAll(nodes=>nodes.map(n=>[n.getAttribute('src'),n.parentElement.getAttribute('href')]))
  if(old)assert.deepEqual(paths,old)
  old=paths
  if(process.env.ART_SHOTS)await preview.screenshot({path:join(process.env.ART_SHOTS,lang+'-mobile.png'),fullPage:true})
 }
 const popup=ctx.waitForEvent('page')
 await preview.locator('img').nth(1).click()
 const full=await popup
 await full.locator('img').waitFor()
 assert.equal(await full.locator('img').evaluate(img=>img.naturalWidth),1280)
 if(process.env.ART_SHOTS)await full.screenshot({path:join(process.env.ART_SHOTS,'detail.png')})
 await full.close()
 await preview.setViewportSize({width:1440,height:960})
 await preview.reload()
 await preview.locator('img').evaluateAll(nodes=>Promise.all(nodes.map(n=>n.decode())))
 if(process.env.ART_SHOTS)await preview.screenshot({path:join(process.env.ART_SHOTS,'desktop.png'),fullPage:true})
 page.once('dialog',d=>d.accept())
 await button('撤回此图').nth(1).click()
 await p.locator('section').nth(1).getByRole('button',{name:'撤回此图'}).waitFor({state:'detached'})
 await page.close()
 await preview.close()
 await service.dispose()
 service=create()
 await service.ready
 for(const [idx,pair]of old.entries())for(const path of pair){
  const r=await visit(path)
  assert.equal(r.status,idx===1?404:200)
  assert.match(r.headers.get('cache-control'),/no-store/)
  await r.arrayBuffer()
 }
 await media('disable')
 assert.equal(await (await visit(slug)).text(),original)
 for(const pair of old)for(const url of pair)assert.equal((await visit(url)).status,404)
})
