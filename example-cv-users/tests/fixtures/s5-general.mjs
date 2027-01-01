// No network fallback. The real product dispatcher or the S5 dispatcher
// executes on a disposable PostgreSQL server, using signed synthetic sessions.
import {randomUUID,createHash} from 'node:crypto';
import {decodeJwt} from 'jose';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {productionFixture} from '../s5-production-db.mjs';
import {realAuthority,TEST_KEY,TEST_OTP,TEST_PASSWORD} from '../auth-fixture.mjs';
import {env} from './product-text.mjs';
import {runtime} from '../runtime.mjs';
import {managedMode} from '../../lib/site/managed-product.ts';
import {generalInstall,privateControl} from '../../scripts/s5/general-install.mjs';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
export const origin=env.USERS_APP_ORIGIN;
export const endpoint=env.USERS_SUPABASE_URL;
export const button=(at,name)=>at.getByRole('button',{name,exact:true});
export const editor=origin+'/dashboard/editor';
export const website=origin+'/dashboard/website';
const clock=()=>Math.round(performance.now());
export async function generalFixture(t,{previous=false,enablePublish=false,selfPublish=false,addressRelease=false,timezoneId,root=process.env.S5_OWNER_BUILD??'dist'}={}){
 const cleanup=[],errors=[],calls=[],requests=[],controls={};
 t.after(async()=>{
   for(const fn of cleanup)try{await fn();}catch(e){errors.push(e.name);}
   assert.deepEqual(errors,[]);
 });
 const f=await productionFixture({after:fn=>cleanup.unshift(fn)});
 const auth=await realAuthority({url:endpoint});
 const a=await f.register(auth.ids.A,randomUUID());
 await f.sql(f.install);
 if(previous){await f.grant(auth.ids.A,'private-60');await wait(1100);}
 else{
   await f.sql(generalInstall(f.actorHash));
   await f.sql(privateControl('enable-private'));
 }
 const grant=async(path,body)=>auth.fetch(new Request(endpoint+'/auth/v1/'+path,{method:'POST',
   headers:{apikey:TEST_KEY,'content-type':'application/json'},body:JSON.stringify(body)}));
 const email='user-c@example.invalid';
 const signup=await grant('signup',{email,password:TEST_PASSWORD});
 assert.equal(signup.status,200);
 assert.equal((await grant('verify',{email,type:'signup',token:TEST_OTP})).status,200);
 const bindings={...env,USERS_PRODUCT_TEXT_MODE:managedMode,
   ...(addressRelease?{ECV_ADDRESS_RELEASE_SITE:a.target,ECV_ADDRESS_RELEASE_MODE:'text-only-v1'}:{}),USERS_PRODUCT_RPC_SECRET:f.secret,
   USERS_AI_MODE:'account-text-meter-v1',USERS_AI_AUDIENCE:'pilot-sha256:'+'a'.repeat(64),
   USERS_AI_INLINE_FAST:'on',USERS_PRIVATE_TEXT_HISTORY:'private-text-v1',USERS_OWNER_AI_OPENAI_KEY:'local-only',
   ...(previous?{USERS_S5_OWNER_PIN:createHash('sha256').update(env.USERS_PROJECT_REF+'\0private-review-v1\0'+auth.ids.A).digest('hex')}:
    {USERS_S5_SITE_MODE:'workspace-v1',...(selfPublish?{USERS_S5_PUBLISH_MODE:'self-publish-v1'}:enablePublish?{USERS_S5_PUBLISH_MODE:'confirmed-v1'}:{})})};
 let worker;
 async function boot(){
  worker=runtime({compatibilityFlags:['nodejs_compat','enable_request_signal'],bindings,
   async outboundService(req){
    const started=clock();
    try{
     const url=new URL(req.url);
     assert.ok(url.origin===endpoint&&req.headers.get('apikey')===TEST_KEY);
     if(url.pathname.startsWith('/auth/v1/')){
       const who=auth.principal(req);
       const result=await auth.fetch(req);
       if(result.ok&&url.pathname==='/auth/v1/token'){
         const data=await result.clone().json();
         const {sub,session_id:sid}=decodeJwt(data.access_token);
         assert.ok([sub,sid].every(v=>/^[a-f0-9-]{36}$/.test(v)));
         // Register the synthetic Auth session only. In particular, B and C
         // have no workspace until prepare_private_workspace runs at login.
         await f.sql(`INSERT INTO cv_product_private.accounts VALUES('${sub}') ON CONFLICT DO NOTHING;
           INSERT INTO cv_product_private.s5_test_sessions VALUES('${sid}','${sub}',true) ON CONFLICT DO NOTHING;`);
       }
       if(result.ok&&url.pathname==='/auth/v1/logout'&&who)
         await f.sql(`SELECT cv_product_private.s5_test_session('${who.id}','${who.sid}',false)`,'s5_identity');
       calls.push({kind:'auth',path:url.pathname,ms:clock()-started});
       return result;
     }
     const who=auth.principal(req);
     if(!who)return Response.json({code:'42501'},{status:403});
     const claims=decodeJwt(req.headers.get('authorization').slice(7));
     assert.ok(who.id===claims.sub&&who.sid===claims.session_id);
     const product=url.pathname==='/rest/v1/rpc/ecv_account_text_v1';
     assert.ok(product||url.pathname==='/rest/v1/rpc/ecv_s5_owner_v1');
     const wire=await req.json(),e=JSON.parse(wire.payload);
     const trace={kind:'sql',op:e.args.view_key??e.op};calls.push(trace);
     const begin=clock();
     const data=await f.send(claims,wire,product);
     trace.ms=clock()-begin;
     return Response.json(data);
    }catch(error){
     const status=({42501:403,22023:400,PT409:409,PT429:429})[error.code];
     if(!status)errors.push(error.code??error.name);
     return Response.json({code:status?error.code:'UNKNOWN'},{status:status??503});
    }
   }},root);
  await worker.ready;
 }
 await boot();
 cleanup.unshift(async()=>{if(worker)await worker.dispose();});
 const {chromium}=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
 const browser=await chromium.launch(process.env.S5_LOCAL_CHROMIUM==='1'?{}:{channel:'chrome'});
 cleanup.unshift(()=>browser.close());
 async function context(width=1440){
   const c=await browser.newContext({viewport:{width,height:width<600?844:960},serviceWorkers:'block',locale:'zh-CN',...(timezoneId?{timezoneId}:{})});
   c.setDefaultTimeout(15000);
   await c.route('**/*',async route=>{
     const r=route.request(),u=new URL(r.url());
     if(u.origin!==origin){errors.push('external request');return route.abort();}
     const start=clock();
     try{
       const headers=await r.allHeaders();delete headers['accept-encoding'];
       const res=await worker.dispatchFetch(r.url(),{method:r.method(),headers,redirect:'manual',body:r.postDataBuffer()??undefined});
       const h=Object.fromEntries(res.headers);delete h['content-length'];delete h['content-encoding'];
       if(res.headers.has('set-cookie'))h['set-cookie']=res.headers.getSetCookie().join('\n');
       const body=Buffer.from(await res.arrayBuffer());
       requests.push({method:r.method(),path:u.pathname,status:res.status,ms:clock()-start,bytes:body.length});
       if(controls.drop===u.pathname&&r.method()==='POST'){
         delete controls.drop;assert.equal(res.status,200);return route.abort('connectionfailed');
       }
       return route.fulfill({status:res.status,headers:h,body});
     }catch(error){errors.push(error.name);return route.abort();}
   });
   c.on('page',p=>p.on('pageerror',e=>errors.push(e.name)));
   return c;
 }
 async function login(id,width=1440,existing){
   const c=existing??await context(width),p=await c.newPage();
   return loginWorkspace(c,p,id);
 }
 async function logout({p,c},close=true){
   await p.bringToFront();await p.goto(origin+'/account');
   await button(p,'退出登录').click();await p.waitForURL('**/login');await p.waitForLoadState('networkidle');
   if(close)await c.close();
 }
 async function restart(){
   await worker.dispose();worker=null;await f.db.restart();await boot();
 }
 return {f,auth,a,login,logout,requests,calls,controls,restart,browser,context,dispatch:(...args)=>worker.dispatchFetch(...args)};
}

// Shared by both the text-only and native-file S5 browser fixtures.
export async function loginWorkspace(c,p,id){
   await p.goto(origin+'/login');
   await p.locator('input[name=email]').fill('user-'+id+'@example.invalid');
   await p.locator('input[name=password]').fill(TEST_PASSWORD);
   await p.locator('.account-form button[type=submit]').click();
   await p.waitForURL('**/dashboard');
   const scope=await p.evaluate(async key=>(await fetch('/dashboard/editor',{method:'HEAD'})).headers.get(key),workspaceScopeHeader);
   assert.match(scope,/^[a-f0-9]{64}$/);
   const api=async(path,body,code=200,options={})=>{
     const result=await p.evaluate(async({key,scope,path,body,options})=>{
       const r=await fetch(path,{method:options.method??(body?'POST':'GET'),redirect:'error',cache:'no-store',
         headers:{[key]:options.scope??scope,'Content-Type':'application/json','X-Site-Preview':'private-owner'},
         body:body?JSON.stringify(body):undefined});
       return {code:r.status,body:options.method==='HEAD'?null:await r.json(),cache:r.headers.get('cache-control')};
     },{path,body,scope,key:workspaceScopeHeader,options});
     if(code!==null)assert.equal(result.code,code,path+' '+result.code+' '+(result.body?.code??''));
     assert.match(result.cache,/no-store/);
     return result;
   };
   await p.waitForLoadState('networkidle');
   return {c,p,scope,api,id,preview:async()=> (await api(savedPreviewPath)).body.snapshot};
}
