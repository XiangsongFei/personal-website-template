import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import test from 'node:test';
import {createClient} from '@supabase/supabase-js';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {createIdentityAdapter} from '../lib/business/identity.mjs';
import {TARGET} from '../lib/config.ts';
import {workspaceScopeHeader as scopeKey} from '../lib/editor/introduction-dto.ts';
import {forgetSetupReceipts,readSetupReceipt,submitOwnerSetup} from '../lib/site/owner-setup-client.ts';
import {ownerSetupOrigin,ownerSetupPath,ownerSetupRoutine,ownerWorkspaceSetupRoutine,setupFingerprint} from '../lib/site/owner-setup-contract.ts';
import {handleOwnerSetupRpc} from '../lib/site/owner-setup-repository.node.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';

const appOrigin='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';
const issuer=authOrigin+'/auth/v1',route='/rpc/'+ownerSetupRoutine;
const pin=Array(32).fill('ED').join(':');
const host=new URL(ownerSetupOrigin).host;

async function fixture(t,enabled=true,{filterReply=(result)=>result}={}){
  const privateWorkspace=enabled==='owner-workspace-v1';
  const expectedRoute=privateWorkspace?'/rpc/'+ownerWorkspaceSetupRoutine:route;
  const auth=await realAuthority({url:authOrigin});
  const binding=createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin:ownerSetupOrigin,registrarHost:host});
  const client=createClient(authOrigin,TEST_KEY,{global:{fetch:auth.fetch},auth:{persistSession:false,autoRefreshToken:false}});
  const identity=createIdentityAdapter({auth:client.auth,issuer});
  const events=[],sites=new Map();
  const controls={allowCreation:true,replyLost:false};
  async function database(call,uid){
    const {action,args}=call;
    const row=sites.get(uid);
    events.push(action);
    if(action==='status'&&privateWorkspace&&row&&!row.slug)
      return {state:'private',siteId:row.siteId,creationEnabled:controls.allowCreation};
    if(action==='status')return row?{state:'ready',siteId:row.siteId,name:row.name,slug:row.slug,contentLanguage:row.contentLanguage}:
      {state:'empty',creationEnabled:controls.allowCreation};
    if(action==='resolve'){
      if(!row||row.requestId!==args.requestId)return {state:'unknown'};
      if(row.fingerprint!==args.fingerprint)return {state:'conflict'};
      return {state:'created',siteId:row.siteId,requestId:row.requestId};
    }
    const fingerprint=await setupFingerprint(args);
    if(row?.slug)return row.requestId===args.requestId&&fingerprint===row.fingerprint?
      {state:'created',siteId:row.siteId,requestId:row.requestId}:{state:'conflict'};
    if(!controls.allowCreation||(privateWorkspace&&!row))return {state:'closed'};
    if(privateWorkspace&&[...sites.values()].some(site=>site.slug===args.slug))return {state:'conflict'};
    const siteId=row?.siteId??randomUUID();
    sites.set(uid,{...row,siteId,...args,fingerprint});
    if(controls.replyLost)return null;
    return {state:'created',siteId,requestId:args.requestId};
  }
  const outbound=async request=>{
    const url=new URL(request.url);
    assert.equal(url.origin,ownerSetupOrigin);
    const principal=auth.principal(request);
    const raw=Buffer.from(await request.arrayBuffer());
    const result=await handleOwnerSetupRpc(Object.assign(Readable.from([raw]),{
      method:request.method,url:url.pathname+url.search,complete:true,rawHeaders:[
        'Host',host,'Authorization',request.headers.get('authorization'),'Content-Type',request.headers.get('content-type'),
      ],
    }),{binding,peerFingerprint:pin,trustedFingerprint:pin,identity,signal:AbortSignal.timeout(4500),
      openUnixRequest(config,receive){
        assert.equal(config.path,expectedRoute);
        assert.equal(config.headers.authorization,request.headers.get('authorization'));
        assert.equal(config.headers['Content-Profile'],'site_api');
        const wire=new EventEmitter();
        wire.end=body=>{void database(JSON.parse(body),principal.id).then(json=>{
          receive(Object.assign(Readable.from([Buffer.from(JSON.stringify(json??{code:'RESULT_UNKNOWN'}))]),
            {complete:true,statusCode:json?200:503,headers:{'content-type':'application/json'}}));
        },error=>wire.emit('error',error));};
        return wire;
      },
    });
    return Response.json(filterReply(result.json),{status:result.status});
  };
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_SUPABASE_URL:authOrigin,USERS_APP_ORIGIN:appOrigin,
    USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',...(enabled?{USERS_OWNER_SITE_SETUP_MODE:privateWorkspace?enabled:'owner-v1'}:{})},
    serviceBindings:{USERS_OWNER_SITE_SETUP_RPC:outbound},outboundService:request=>auth.fetch(request)});
  t.after(()=>mf.dispose());
  t.after(()=>forgetSetupReceipts());
  return {mf,auth,events,sites,controls};
}

async function session(f,user){
  const login=await f.mf.dispatchFetch(appOrigin+'/api/account/login',{method:'POST',
    headers:{Origin:appOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const head=await f.mf.dispatchFetch(appOrigin+'/dashboard/website',{method:'HEAD',headers:{Cookie:cookie}});
  const scope=head.headers.get(scopeKey);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}

const createInput=()=>({name:'独立站点名称',slug:'new-resume',contentLanguage:'en',requestId:randomUUID()});
const post=(f,who,input,path=ownerSetupPath,scope=who.scope)=>f.mf.dispatchFetch(appOrigin+path,{
  method:'POST',headers:{Origin:appOrigin,'Content-Type':'application/json',Cookie:who.cookie,[scopeKey]:scope},
  body:JSON.stringify(input),
});
const page=(f,who)=>f.mf.dispatchFetch(appOrigin+'/dashboard/website',{headers:{Cookie:who.cookie}});

test('the default production configuration leaves setup closed with the binding present',async t=>{
  const f=await fixture(t,false),actor=await session(f,'a');
  assert.equal((await post(f,actor,createInput())).status,404);
  assert.match(await (await page(f,actor)).text(),/站点服务尚未接入/);
  assert.deepEqual(f.events,[]);
});

test('first-site setup uses the private Owner RPC, reads back the name and isolates the other account',async t=>{
  const f=await fixture(t),alice=await session(f,'a'),bob=await session(f,'b');
  const request=createInput();
  const start=await page(f,alice);
  assert.match(await start.text(),/请通过建站引导创建私人站点/);
  assert.equal((await post(f,alice,request,ownerSetupPath,bob.scope)).status,409);
  assert.equal((await post(f,alice,{...request,template:'unreviewed'})).status,400);
  assert.deepEqual(f.events,['status']);
  const reply=await post(f,alice,request);
  assert.equal(reply.status,200,await reply.clone().text());
  assert.match(reply.headers.get('cache-control'),/no-store/);
  assert.equal((await reply.json()).requestId,request.requestId);
  const readback=await (await page(f,alice)).text();
  assert.match(readback,/独立站点名称/);
  assert.match(readback,/new-resume/);
  assert.doesNotMatch(await (await page(f,bob)).text(),/独立站点名称|new-resume/);
  const pending={requestId:request.requestId,fingerprint:await setupFingerprint(request)};
  assert.equal((await post(f,alice,pending,ownerSetupPath+'/receipt')).status,200);
  assert.equal((await post(f,bob,pending,ownerSetupPath+'/receipt')).status,503);
  assert.equal((await post(f,alice,{...request,name:'Different name'})).status,409);
  assert.equal(f.sites.size,1);
});

test('a private workspace with activation closed offers editing and an informational guide only',async t=>{
  const f=await fixture(t,'owner-workspace-v1');
  const alice=await session(f,'a');
  f.controls.allowCreation=false;
  f.sites.set(f.auth.ids.A,{siteId:randomUUID()});
  const dashboard=await f.mf.dispatchFetch(appOrigin+'/dashboard',{headers:{Cookie:alice.cookie}});
  const website=await page(f,alice);
  for(const [response,action] of [[dashboard,'查看网站状态'],[website,'查看激活引导']]){
    assert.equal(response.status,200);
    const html=await response.text();
    assert.match(html,/私人工作区已就绪/);
    assert.match(html,/网站激活暂未开放/);
    assert.ok(html.includes(action));
    assert.doesNotMatch(html,/准备好后可在网站页激活|>激活网站</);
  }
  assert.ok(f.events.length>0&&f.events.every(action=>action==='status'));
});

test('a private workspace can be edited first and can later activate the same site',async t=>{
  const f=await fixture(t,'owner-workspace-v1');
  const alice=await session(f,'a'),bob=await session(f,'b');
  const siteId=randomUUID();
  const draft={siteId,privateContent:{zh:'原有中文草稿',en:'Existing English draft'},publication:'unpublished'};
  f.sites.set(f.auth.ids.A,draft);
  const homepage=await f.mf.dispatchFetch(appOrigin+'/dashboard',{headers:{Cookie:alice.cookie}});
  const html=await homepage.text();
  assert.match(html,/私人工作区已就绪/);
  assert.match(html,/继续编辑/);
  assert.match(html,/激活网站/);
  assert.match(await (await page(f,alice)).text(),/>激活网站</);
  assert.doesNotMatch(await (await page(f,bob)).text(),/私人工作区已就绪/);
  assert.deepEqual(f.sites.get(f.auth.ids.A),draft);

  const input=createInput();
  assert.equal((await post(f,bob,input)).status,404);
  f.controls.replyLost=true;
  assert.equal((await post(f,alice,input)).status,503);
  const receipt={requestId:input.requestId,fingerprint:await setupFingerprint(input)};
  const reply=await post(f,alice,receipt,ownerSetupPath+'/receipt');
  assert.equal(reply.status,200);
  assert.deepEqual(await reply.json(),{state:'created',siteId,requestId:input.requestId});
  assert.match(await (await page(f,alice)).text(),/独立站点名称/);
  assert.equal(f.sites.get(f.auth.ids.A).siteId,siteId);
  assert.deepEqual(f.sites.get(f.auth.ids.A).privateContent,draft.privateContent);
  assert.equal(f.sites.get(f.auth.ids.A).publication,'unpublished');
  assert.equal((await post(f,bob,receipt,ownerSetupPath+'/receipt')).status,503);
});

test('a lost response can be reconciled with the original fingerprint and without a second create',async t=>{
  const f=await fixture(t),actor=await session(f,'a');
  const input=createInput();
  t.mock.method(globalThis,'fetch',(path,init)=>{
    const headers=new Headers(init.headers);
    headers.set('Cookie',actor.cookie);
    if(init.method==='POST')headers.set('Origin',appOrigin);
    return f.mf.dispatchFetch(appOrigin+path,{...init,headers});
  });
  f.controls.replyLost=true;
  const signal=new AbortController().signal;
  assert.equal(await submitOwnerSetup(actor.scope,signal,input),'unknown');
  assert.deepEqual(readSetupReceipt(actor.scope),{requestId:input.requestId,fingerprint:await setupFingerprint(input)});
  assert.equal(await submitOwnerSetup(actor.scope,signal),'created');
  assert.equal(readSetupReceipt(actor.scope),undefined);
  assert.deepEqual(f.events,['create','resolve']);
  assert.equal(f.sites.size,1);
});

test('an unexpected successful activation reply preserves the original request for reconciliation',async t=>{
  let unexpected=true;
  const f=await fixture(t,'owner-workspace-v1',{filterReply:result=>
    unexpected&&result.state==='created'?{...result,unexpected:true}:result});
  const actor=await session(f,'a');
  const siteId=randomUUID();
  f.sites.set(f.auth.ids.A,{siteId});
  t.mock.method(globalThis,'fetch',(path,init)=>{
    const headers=new Headers(init.headers);
    headers.set('Cookie',actor.cookie);
    if(init.method==='POST')headers.set('Origin',appOrigin);
    return f.mf.dispatchFetch(appOrigin+path,{...init,headers});
  });
  const input=createInput(),signal=new AbortController().signal;
  assert.equal(await submitOwnerSetup(actor.scope,signal,input),'unknown');
  assert.deepEqual(readSetupReceipt(actor.scope),{requestId:input.requestId,fingerprint:await setupFingerprint(input)});
  unexpected=false;
  assert.equal(await submitOwnerSetup(actor.scope,signal),'created');
  assert.equal(readSetupReceipt(actor.scope),undefined);
  assert.deepEqual(f.events,['create','resolve']);
  assert.equal(f.sites.get(f.auth.ids.A).siteId,siteId);
});

test('activation keeps the original receipt until the response matches the displayed site',async t=>{
  const siteId=randomUUID(),otherSiteId=randomUUID();
  let reportedSiteId=otherSiteId;
  const f=await fixture(t,'owner-workspace-v1',{filterReply:result=>
    result.state==='created'?{...result,siteId:reportedSiteId}:result});
  const actor=await session(f,'a');
  f.sites.set(f.auth.ids.A,{siteId});
  t.mock.method(globalThis,'fetch',(path,init)=>{
    const headers=new Headers(init.headers);
    headers.set('Cookie',actor.cookie);
    if(init.method==='POST')headers.set('Origin',appOrigin);
    return f.mf.dispatchFetch(appOrigin+path,{...init,headers});
  });
  const input=createInput(),signal=new AbortController().signal;
  const receipt={requestId:input.requestId,fingerprint:await setupFingerprint(input)};
  assert.equal(await submitOwnerSetup(actor.scope,signal,input,siteId),'unknown');
  assert.deepEqual(readSetupReceipt(actor.scope),receipt);
  assert.equal(await submitOwnerSetup(actor.scope,signal,undefined,siteId),'unknown');
  assert.deepEqual(readSetupReceipt(actor.scope),receipt);
  reportedSiteId=siteId;
  assert.equal(await submitOwnerSetup(actor.scope,signal,undefined,siteId),'created');
  assert.equal(readSetupReceipt(actor.scope),undefined);
  assert.deepEqual(f.events,['create','resolve','resolve']);
});

test('a temporary website confirmation error allows retry with the original activation receipt',async t=>{
  const f=await fixture(t,'owner-workspace-v1'),actor=await session(f,'a');
  const siteId=randomUUID();
  f.sites.set(f.auth.ids.A,{siteId});
  const unavailable=[503,429,408];
  t.mock.method(globalThis,'fetch',(path,init)=>{
    if(init.method==='HEAD'&&unavailable.length)return new Response(null,{status:unavailable.shift()});
    const headers=new Headers(init.headers);
    headers.set('Cookie',actor.cookie);
    if(init.method==='POST')headers.set('Origin',appOrigin);
    return f.mf.dispatchFetch(appOrigin+path,{...init,headers});
  });
  const input=createInput(),signal=new AbortController().signal;
  const receipt={requestId:input.requestId,fingerprint:await setupFingerprint(input)};
  assert.equal(await submitOwnerSetup(actor.scope,signal,input),'unknown');
  assert.deepEqual(readSetupReceipt(actor.scope),receipt);
  for(let attempt=0;attempt<2;attempt++){
    assert.equal(await submitOwnerSetup(actor.scope,signal),'unknown');
    assert.deepEqual(readSetupReceipt(actor.scope),receipt);
  }
  assert.equal(await submitOwnerSetup(actor.scope,signal),'created');
  assert.equal(readSetupReceipt(actor.scope),undefined);
  assert.deepEqual(f.events,['create','resolve','resolve','resolve']);
  assert.equal(f.sites.get(f.auth.ids.A).siteId,siteId);
});

test('a changed workspace still rejects a successful setup receipt',async t=>{
  const scope='b'.repeat(64),siteId=randomUUID(),input=createInput();
  const signal=new AbortController().signal;
  t.after(()=>forgetSetupReceipts());
  t.mock.method(globalThis,'fetch',async (_,init)=>init.method==='HEAD'
    ? new Response(null,{headers:{[scopeKey]:'c'.repeat(64)}})
    : Response.json({state:'created',siteId,requestId:input.requestId},{headers:{[scopeKey]:scope}}));
  assert.equal(await submitOwnerSetup(scope,signal,input),'workspace-changed');
  assert.deepEqual(readSetupReceipt(scope),{requestId:input.requestId,fingerprint:await setupFingerprint(input)});
});

for(const phase of ['submission','status read']){
  test(`a delayed site setup ${phase} leaves the original receipt available for retry`,async t=>{
    const input=createInput(),siteId=randomUUID(),scope='c'.repeat(64);
    const lifetime=new AbortController();
    let deadline=new AbortController(), expired=false;
    const observed=[];
    t.after(()=>forgetSetupReceipts());
    t.mock.method(AbortSignal,'timeout',milliseconds=>{
      assert.equal(milliseconds,30_000);
      return deadline.signal;
    });
    t.mock.method(globalThis,'fetch',async (path,init)=>{
      observed.push([path,init.body&&JSON.parse(init.body)]);
      if(!expired&&path===(phase==='submission'?ownerSetupPath:'/dashboard/website')){
        expired=true;
        deadline.abort();
        init.signal.throwIfAborted();
      }
      const headers={[scopeKey]:scope};
      return init.method==='HEAD'?new Response(null,{headers}):
        Response.json({state:'created',siteId,requestId:input.requestId},{headers});
    });

    assert.equal(await submitOwnerSetup(scope,lifetime.signal,input),'unknown');
    const receipt={requestId:input.requestId,fingerprint:await setupFingerprint(input)};
    assert.deepEqual(readSetupReceipt(scope),receipt);
    assert.equal(lifetime.signal.aborted,false);
    deadline=new AbortController();
    assert.equal(await submitOwnerSetup(scope,lifetime.signal,createInput()),'created');
    assert.deepEqual(observed.filter(([,body])=>body),[[ownerSetupPath,input],[ownerSetupPath+'/receipt',receipt]]);
    assert.equal(readSetupReceipt(scope),undefined);
  });
}
