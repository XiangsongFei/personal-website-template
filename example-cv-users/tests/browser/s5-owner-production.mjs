// Run only with the local isolated PostgreSQL fixture and synthetic Auth.
// The browser and compiled Worker use production-shaped origins. All outbound
// calls are intercepted; no live password, JWT or API key is used.
import {createHash,randomUUID} from 'node:crypto';
import {decodeJwt} from 'jose';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {productionFixture} from '../s5-production-db.mjs';
import {realAuthority,TEST_PASSWORD,TEST_KEY} from '../auth-fixture.mjs';
import {env} from '../fixtures/product-text.mjs';
import {runtime} from '../runtime.mjs';
import {managedMode} from '../../lib/site/managed-product.ts';
import {textReviewPath} from '../../lib/publication/text-review.ts';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
const origin=env.USERS_APP_ORIGIN;
const endpoint=env.USERS_SUPABASE_URL;
const button=(target,name)=>target.getByRole('button',{name,exact:true});
test('compiled private owner pilot in Chrome with PG and a synthetic trusted issuer',{timeout:135000},async t=>{
 const cleanup=[];
 t.after(async()=>{
   const problems=[];
   for(const fn of cleanup)try{await fn();}catch(e){problems.push(e);}
   if(problems.length)throw new AggregateError(problems,'owner teardown failed');
 });
 const f=await productionFixture({after:fn=>cleanup.unshift(fn)});
 const auth=await realAuthority({url:endpoint});
 const uid=auth.ids.A;
 const pin=createHash('sha256').update(env.USERS_PROJECT_REF+'\0private-review-v1\0'+uid).digest('hex');
 await f.register(uid,randomUUID());
 await f.sql(f.install);
 await f.grant(uid,'private-60');
 await wait(1150);
 const calls=[],errors=[];
 const mf=runtime({compatibilityFlags:['nodejs_compat','enable_request_signal'],
   bindings:{...env,USERS_S5_OWNER_PIN:pin,USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:f.secret,
    USERS_AI_MODE:'account-text-meter-v1',USERS_AI_AUDIENCE:'all',USERS_AI_INLINE_FAST:'on',
    USERS_PRIVATE_TEXT_HISTORY:'private-text-v1',USERS_OWNER_AI_OPENAI_KEY:'local-no-external-provider'},
   async outboundService(req){
    try{
     const url=new URL(req.url);
     assert.equal(url.origin,endpoint);assert.equal(req.headers.get('apikey'),TEST_KEY);
     if(url.pathname.startsWith('/auth/v1/')){
       const result=await auth.fetch(req);
       if(result.ok&&url.pathname==='/auth/v1/token'){
         const data=await result.clone().json();
         const {sub,session_id}=decodeJwt(data.access_token);
         await f.register(sub,session_id);
       }
       return result;
     }
     const actor=auth.principal(req);
     if(!actor)return Response.json({code:'42501'},{status:403});
     const claims=decodeJwt(req.headers.get('authorization').slice(7));
     assert.ok(actor.id===claims.sub&&actor.sid===claims.session_id);
     const product=url.pathname==='/rest/v1/rpc/ecv_account_text_v1';
     assert.ok(product||url.pathname==='/rest/v1/rpc/ecv_s5_owner_v1');
     const wire=await req.json(),e=JSON.parse(wire.payload);
     calls.push(e.args.view_key??e.op);
     return Response.json(await f.send(claims,wire,product));
    }catch(error){
     const code=error.code;
     const status=({42501:403,22023:400,PT409:409})[code];
     if(!status)errors.push(code??error.name);
     return Response.json({code:status?code:'UNKNOWN'},{status:status??503});
    }
   }},process.env.S5_OWNER_BUILD??'dist');
 cleanup.unshift(async()=>{await mf.dispose();assert.deepEqual(errors,[]);});
 const {chromium}=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
 const browser=await chromium.launch({channel:'chrome'});
 cleanup.unshift(()=>browser.close());
 const requests=[];
 async function client(id){
   const c=await browser.newContext({viewport:{width:1280,height:870},serviceWorkers:'block',locale:'zh-CN'});
   c.setDefaultTimeout(12000);
   await c.route('**/*',async route=>{
     const r=route.request(),u=new URL(r.url());
     if(u.origin!==origin){errors.push('egress');return route.abort();}
     try{
       const headers=await r.allHeaders();delete headers['accept-encoding'];
       const res=await mf.dispatchFetch(r.url(),{method:r.method(),headers,redirect:'manual',body:r.postDataBuffer()??undefined});
       const h=Object.fromEntries(res.headers);delete h['content-length'];delete h['content-encoding'];
       if(res.headers.has('set-cookie'))h['set-cookie']=res.headers.getSetCookie().join('\n');
       requests.push([r.method(),u.pathname,res.status]);
       return route.fulfill({status:res.status,headers:h,body:Buffer.from(await res.arrayBuffer())});
     }catch(error){errors.push(error.name);return route.abort();}
   });
   const p=await c.newPage();
   p.on('pageerror',e=>errors.push(e.name));
   await p.goto(origin+'/login');
   await p.locator('input[name=email]').fill('user-'+id+'@example.invalid');
   await p.locator('input[name=password]').fill(TEST_PASSWORD);
   await p.locator('.account-form button[type=submit]').click();
   await p.waitForURL('**/dashboard');
   return p;
 }
 const code=(p,path,post=false)=>p.evaluate(async({path,post,key})=>{
   const h=await fetch('/dashboard/editor',{method:'HEAD'});
   const scope=h.headers.get(key);
   if(!scope)throw Error('missing session scope');
   return (await fetch(path,{method:post?'POST':'GET',headers:{[key]:scope,'content-type':'application/json'},body:post?'{}':undefined})).status;
 },{path,post,key:workspaceScopeHeader});
 try{
   const a=await client('a');
   await a.goto(origin+'/dashboard/editor#profile');
   for(const [lang,name] of [['zh','白栩'],['en','Xu Bai']]){
     await a.locator('[data-edit-field=name][data-edit-locale='+lang+']').fill(name);
   }
   await a.locator('.editor-save').click();
   await a.locator('.editor-change-summary').getByText(/已保存草稿/).first().waitFor();
   await a.goto(origin+'/dashboard/website');
   const panel=a.locator('.text-release[data-release-phase=ready]');
   await panel.waitFor();
   assert.doesNotMatch(await a.locator('body').innerText(),/隔离测试|本地模拟|文件管理|发布演示|\.example\.test/);
   assert.ok(await panel.locator('#release-slug').evaluate(e=>e.readOnly&&e.value==='xiangsongfei'));
   assert.match(await panel.innerText(),/xiangsongfei\.sites\.example-cv\.com/);
   assert.equal(await panel.getByRole('checkbox',{checked:true}).count(),0);
   await panel.screenshot({path:join(process.env.S5_EVIDENCE,'owner-private.png')});
   await button(panel,'查看发布前审核').click();
   const dialog=a.locator('dialog.publication-review[open]');
   await dialog.locator('h1').waitFor();
   assert.equal(await dialog.locator('h1').innerText(),'白栩');
   await dialog.locator('.public-nav-language').click();
   await dialog.getByRole('heading',{name:'Xu Bai',exact:true}).waitFor();
   assert.equal(await dialog.locator('input[type=checkbox]').count(),0);
   assert.equal(await button(dialog,'发布网站').count(),0);
   await dialog.screenshot({path:join(process.env.S5_EVIDENCE,'owner-review.png')});
   await button(dialog,'关闭').click();
   assert.equal(await code(a,j6OwnerPath,true),404);
   await a.goto(origin+'/dashboard/editor?preview=saved');
   await a.locator('dialog.site-preview-dialog[open] .public-preview h1').waitFor();
   assert.ok(requests.some(([m,path,r])=>m==='GET'&&path===savedPreviewPath&&r===200));
   assert.ok(calls.filter(name=>name==='source').length>=4);
   await a.goto(origin+'/dashboard/editor?preview=appearance');
   await a.locator('label.site-preview-palette').filter({hasText:'常青'}).click();
   await button(a,'保存外观').click();
   await a.getByText('已同步网站草稿外观。').waitFor();
   const b=await client('b');
   await b.goto(origin+'/dashboard/website');
   assert.equal(await b.locator('.text-release').count(),0);
   assert.equal(await code(b,textReviewPath),403);
   await f.grant(uid,'stop');
   assert.equal(await code(a,textReviewPath),403);
   await a.goto(origin+'/dashboard/website');assert.equal(await a.locator('.text-release').count(),0);
   assert.equal((await mf.dispatchFetch('https://xiangsongfei.sites.example-cv.com/')).status,421);
   for(const page of [a,b]){
     await page.bringToFront();
     await page.goto(origin+'/account');
     await button(page,'退出登录').click();
     await page.waitForURL(origin+'/login');
     await page.waitForLoadState('networkidle');
   }
   assert.deepEqual(errors,[]);
   t.diagnostic('Private review and batch reads, no publication, no other account, stopped');
 }catch(e){
   t.diagnostic(JSON.stringify({last:requests.slice(-8),calls:calls.slice(-8),errors}));
   throw e;
 }
});
