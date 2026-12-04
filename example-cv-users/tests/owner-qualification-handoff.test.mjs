import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {createClient} from '@supabase/supabase-js';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {boundAccountContext} from '../lib/business/identity.mjs';
import {createOwnerQualificationIngress} from '../lib/business/owner-qualification-ingress.node.mjs';
import {TARGET} from '../lib/config.ts';
import {handoffOwnerQualification} from '../lib/business/owner-qualification-handoff.ts';
import {ownerQualificationActivityPath} from '../lib/business/owner-qualification-contract.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {realAuthority,TEST_KEY,TEST_OTP,TEST_PASSWORD} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';

const app='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';
const endpoint='https://owner-qualification.internal.example-cv.com';

async function scoped(t,enabled,createQualification,{activity=false,now}={}){
  const auth=await realAuthority({url:authOrigin,now});
  const qualification=createQualification?.(auth);
  const calls=[];
  const mf=runtime({compatibilityFlags:['nodejs_compat','enable_request_signal'],bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:app,
    USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
    ...(enabled?{USERS_OWNER_QUALIFICATION_HANDOFF_MODE:'owner-r3-v1'}:{}),
    ...(activity?{USERS_OWNER_QUALIFICATION_ACTIVITY_MODE:'owner-r3-v1'}:{})},
  outboundService:request=>auth.fetch(request),
  serviceBindings:{async USERS_OWNER_QUALIFICATION_HANDOFF(request){
    const url=new URL(request.url);
    assert.equal(url.origin,endpoint);
    assert.equal(url.search,'');
    assert.equal(request.method,'POST');
    assert.equal(request.headers.get('cookie'),null);
    assert.equal(request.headers.get('referer'),null);
    assert.equal(await request.text(),'');
    const actor=auth.principal(request);
    assert.ok(actor?.id);
    calls.push({action:url.pathname,uid:actor.id,sid:actor.sid});
    return qualification?qualification(request):new Response(null,{status:503});
  }}});
  t.after(()=>mf.dispose());
  let cookie='';
  async function request(action,body){
    const response=await mf.dispatchFetch(app+'/api/account/'+action,{
      method:body?'POST':'GET',headers:{Cookie:cookie,...(body?{Origin:app,'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{}),
    });
    const next=response.headers.getSetCookie();
    if(next.length)cookie=next.filter(line=>!line.includes('Max-Age=0')).map(line=>line.split(';')[0]).join('; ');
    return response;
  }
  async function workspaceScope(){
    const response=await mf.dispatchFetch(app+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    return response.headers.get(workspaceScopeHeader);
  }
  const activityRequest=(scope,options={})=>mf.dispatchFetch(app+ownerQualificationActivityPath,{
    method:'POST',...options,headers:{Cookie:cookie,Origin:app,[workspaceScopeHeader]:scope,...options.headers},
  });
  return {auth,calls,request,workspaceScope,activityRequest};
}

test('a canceled account request prevents R3 dispatch and releases an in-flight handoff',async t=>{
  const controller=new AbortController();
  const canceled=new AbortController();
  canceled.abort();
  let bindingSignal;
  let bodyCanceled=false;
  const reply=Promise.withResolvers();
  t.after(()=>reply.resolve(new Response(null,{status:204})));
  const env={USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_SUPABASE_URL:authOrigin,
    USERS_OWNER_QUALIFICATION_HANDOFF_MODE:'owner-r3-v1',
    USERS_OWNER_QUALIFICATION_HANDOFF:{fetch(_url,{signal}){
      bindingSignal=signal;
      return reply.promise;
    }}};

  assert.equal(await handoffOwnerQualification(env,'login','synthetic.test.token',canceled.signal),false);
  assert.equal(bindingSignal,undefined);

  const pending=handoffOwnerQualification(env,'refresh','synthetic.test.token',controller.signal);
  assert.equal(bindingSignal.aborted,false);
  controller.abort();
  assert.equal(bindingSignal.aborted,true);
  // A binding that ignores abort must release the caller before it replies.
  const deadline=AbortSignal.timeout(1000);
  const result=await Promise.race([pending,new Promise((_,reject)=>{
    deadline.addEventListener('abort',()=>reject(Error('R3 handoff still awaited the binding')),{once:true});
  })]);
  assert.equal(result,false);

  reply.resolve(new Response(new ReadableStream({cancel(){bodyCanceled=true;}}),{status:200}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(bodyCanceled,true);
});

test('binding without enrollment keeps account login and refresh independent of qualification',async t=>{
  const f=await scoped(t,false);
  assert.equal((await f.request('login',{email:'user-a@example.invalid',password:TEST_PASSWORD})).status,200);
  assert.equal((await f.request('refresh',{})).status,200);
  assert.deepEqual(f.calls,[]);
});

test('signup confirmation leads to password login before handing off the verified bearer',async t=>{
  const f=await scoped(t,true);
  const email='new-owner@example.invalid';
  assert.equal((await f.request('register',{email,password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD})).status,200);
  const confirmed=await f.request('verify-email',{email,token:TEST_OTP});
  assert.equal(confirmed.status,200);
  const confirmation=await confirmed.json();
  assert.deepEqual([confirmation.code,confirmation.next],['confirmedSignInRequired','/login']);
  assert.equal((await f.request('session')).status,200);
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.request('login',{email,password:'bad-password'})).status,400);
  const valid=await f.request('login',{email,password:TEST_PASSWORD});
  assert.equal(valid.status,200,await valid.clone().text());
  const {user:{id}}=await valid.json();
  assert.equal((await f.request('refresh',{})).status,200);
  assert.equal((await f.request('session')).status,200);
  assert.equal((await f.request('logout',{})).status,200);
  assert.deepEqual(f.calls.map(call=>call.action),['/after-password-login','/after-session-refresh']);
  assert.ok(f.calls.every(call=>call.uid===id&&call.sid===f.calls[0].sid));
});


test('built Worker hands a signed login and refresh to the independently verifying ingress',async t=>{
  const actions=[];
  let now=Date.now();
  const f=await scoped(t,true,authority=>{
    const auth=createClient(authOrigin,TEST_KEY,{auth:{persistSession:false,autoRefreshToken:false},
      global:{fetch:authority.fetch}}).auth;
    const authIssuer=authOrigin+'/auth/v1';
    const binding=createBusinessBinding({project:TARGET,authIssuer,privateOrigin:endpoint,
      registrarHost:'registrar.internal.example-cv.com'});
    const peer=Array(32).fill('AA').join(':');
    const grant={grantId:randomUUID(),keyId:'synthetic-r3',expiresAt:now+30*60_000};
    const handle=createOwnerQualificationIngress({enabled:true,binding,trustedFingerprint:peer,auth,clock:()=>Math.floor(now/1000),
      openUnixRequest(connection,receive){
        const request=new EventEmitter();
        request.end=body=>{
          assert.equal(body,'{}');
          const login=connection.path==='/rpc/prepare_owner_qualification';
          if(!login)assert.equal(connection.path,'/rpc/read_owner_renewal_context');
          const identity=authority.principal(new Request(authOrigin,{headers:connection.headers}));
          const reply=Readable.from([Buffer.from(JSON.stringify({
            state:login?'eligible':'due',uid:identity.id,sessionId:identity.sid,epoch:'0',
            ...(login?{}:grant),
          }))]);
          reply.statusCode=200;
          reply.headers={'content-type':'application/json'};
          reply.complete=true;
          receive(reply);
        };
        return request;
      },async dispatch(event){
        const who=boundAccountContext(event.handle,event.identity,authIssuer);
        actions.push([event.kind,who.session_id,event.epoch,event.eventKey]);
      }});
    return async request=>{
      const url=new URL(request.url);
      const incoming=Object.assign(Readable.from([]),{url:url.pathname,method:request.method,
        rawHeaders:['host',url.host,'authorization',request.headers.get('authorization')],complete:true});
      const {status}=await handle(incoming,peer,new AbortController().signal);
      return new Response(null,{status});
    };
  },{activity:true,now:()=>now});
  assert.equal((await f.request('login',{email:'user-a@example.invalid',password:TEST_PASSWORD})).status,200);
  const scope=await f.workspaceScope();
  now+=26*60_000;
  const observed=await f.activityRequest(scope);
  assert.equal(observed.status,204);
  assert.deepEqual(observed.headers.getSetCookie(),[]);
  assert.equal(f.auth.events.filter(event=>event.grant==='refresh_token').length,0);
  assert.equal((await f.activityRequest(scope)).status,429);
  assert.equal((await f.request('refresh',{})).status,200);
  assert.equal((await f.request('logout',{})).status,200);
  const sid=f.calls[0].sid;
  assert.deepEqual(f.calls.map(call=>call.action),['/after-password-login','/during-workspace-activity','/after-session-refresh']);
  assert.deepEqual(actions.map(action=>action.slice(0,3)),[['login',sid,0],['refresh',sid,0],['refresh',sid,0]]);
  assert.equal(actions[1][3],actions[2][3]);
});


test('workspace activity neither uses a stale browser scope nor opens the disabled path',async t=>{
  const disabled=await scoped(t,true);
  assert.equal((await disabled.request('login',{email:'user-a@example.invalid',password:TEST_PASSWORD})).status,200);
  const closed=await disabled.workspaceScope();
  assert.equal((await disabled.activityRequest(closed)).status,404);
  assert.equal(disabled.calls.length,1);

  const enabled=await scoped(t,true,()=>async()=>new Response(null,{status:204}),{activity:true});
  assert.equal((await enabled.activityRequest('0'.repeat(64))).status,401);
  assert.equal((await enabled.request('login',{email:'user-a@example.invalid',password:TEST_PASSWORD})).status,200);
  const oldScope=await enabled.workspaceScope();
  assert.equal((await enabled.activityRequest(oldScope,{headers:{Origin:'https://outside.invalid'}})).status,403);
  assert.equal((await enabled.activityRequest(oldScope,{body:'{}'})).status,403);
  assert.equal((await enabled.request('login',{email:'user-b@example.invalid',password:TEST_PASSWORD})).status,200);
  assert.equal((await enabled.activityRequest(oldScope)).status,409);
  assert.deepEqual(enabled.calls.map(call=>call.action),['/after-password-login','/after-password-login']);
  const newScope=await enabled.workspaceScope();
  assert.equal((await enabled.activityRequest(newScope)).status,204);
  assert.notEqual(enabled.calls[0].sid,enabled.calls[2].sid);
});
