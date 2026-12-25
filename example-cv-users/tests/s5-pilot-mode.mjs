// Offline source tests. S5_PILOT_TEST_REF supplies only the public identifier
// expected by configuration(). Every HTTP request is intercepted in-process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import {extname} from 'node:path';
import {realAuthority,TEST_KEY,TEST_PASSWORD,TEST_ORIGIN} from './auth-fixture.mjs';
import {configuration,digest,TARGET} from '../lib/config.ts';
import {managedMode,managedTextPolicies} from '../lib/site/managed-product.ts';
import {managedPublishing} from '../lib/site/managed-publishing.ts';
import {productText} from '../lib/site/product-text.ts';
import {textDraftArgs} from '../lib/business/introduction-repository.mjs';
import {textCommand,emptyTextContent} from '../lib/editor/resume-text.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {exampleInput} from '../lib/ai/mock.ts';
import {aiFingerprint} from '../lib/ai/fingerprint.ts';

async function loadServer(){
  // Match the bundler's extensionless imports when testing TS directly in Node.
  const root=new URL('../lib/',import.meta.url).href;
  const hook=registerHooks({resolve(name,context,next){
    return next(context.parentURL?.startsWith(root)&&name.startsWith('.')&&!extname(name)?name+'.ts':name,context);
  }});
  try{
    const ai=await import('../lib/ai/server.ts');
    const auth=await import('../lib/auth/session.ts');
    const draft=await import('../lib/site/introduction-server.ts');
    return {ai,auth,draft};
  }finally{hook.deregister();}
}

const {ai,auth,draft}=await loadServer();
const project=process.env.S5_PILOT_TEST_REF;
assert.ok(project&&project!==TARGET,'Set S5_PILOT_TEST_REF to the approved test project reference');
const pin=uid=>digest(project+'\0s5-owner\0'+uid);
const user=randomUUID();
const pilot={
  USERS_MODE:'s5-private',USERS_PROJECT_REF:project,USERS_SUPABASE_URL:'https://'+project+'.supabase.co',
  USERS_APP_ORIGIN:'https://localhost:8795',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
  USERS_S5_OWNER_PINS:await pin(user),USERS_S5_PRIVATE_UNTIL:String(Date.now()+300000),
  USERS_S5_MANAGED_MODE:'signed-v1',USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:randomBytes(32).toString('hex'),
};
configuration(pilot);
const isolated={...pilot,USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_APP_ORIGIN:TEST_ORIGIN,
  USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_S5_OWNER_PINS:undefined,USERS_S5_PRIVATE_UNTIL:undefined};

test('private draft access is independent of AI and mock requires paired admission and an eligible owner',async()=>{
  const service={fetch(){throw Error('unexpected dispatch');}};
  assert.ok(managedPublishing(pilot));
  assert.equal(await ai.aiMode(pilot,user),'closed');
  const enabled={...pilot,USERS_AI_MODE:'mock',USERS_AI_ADMISSION:service};
  assert.ok(managedPublishing(enabled));
  assert.equal(await ai.aiMode(enabled,user),'mock');
  assert.equal(await ai.aiMode(enabled,randomUUID()),'closed');
  assert.equal(await ai.aiMode(enabled),'closed');
  assert.equal(ai.ownerAiLedger(enabled),undefined);
  for(const override of [
    {USERS_AI_MODE:undefined},{USERS_AI_ADMISSION:undefined},{USERS_AI_ADMISSION:{}},
    {USERS_AI_MODE:'mock-wire'},{USERS_AI_MODE:'owner-meter-v1'},{USERS_AI_MODE:'account-text-meter-v1'},
    {USERS_AI_AUDIENCE:'all'},{USERS_AI_INLINE_FAST:'on'},{USERS_OWNER_AI_OPENAI_KEY:'not-a-key'},
    {USERS_OWNER_AI_ADMISSION:service},{USERS_AI_PROVIDER_REHEARSAL:service},{USERS_PRIVATE_FILE_R2:{}},
    {USERS_S5_PRIVATE_UNTIL:String(Date.now()-1)},{USERS_S5_PRIVATE_UNTIL:String(Date.now()+10800000)},
    {USERS_PRODUCT_RPC_SECRET:undefined},{USERS_PROJECT_REF:TARGET},{USERS_S5_OWNER_PINS:undefined},
    {USERS_APP_ORIGIN:'https://example.invalid'},{USERS_S5_MANAGED_MODE:'unknown'},
  ]){
    const env={...enabled,...override};
    assert.ok(!managedPublishing(env));
    assert.equal(await ai.aiMode(env,user),'closed');
    assert.equal(ai.ownerAiLedger(env),undefined);
    assert.equal((await ai.aiAPI(new Request(pilot.USERS_APP_ORIGIN+'/api/ai/suggest',{method:'POST'}),env)).status,404);
  }
  assert.equal(await ai.aiMode({...isolated,USERS_AI_MODE:'mock',USERS_AI_ADMISSION:service}),'mock');
  assert.equal(await ai.aiMode({...isolated,USERS_AI_MODE:'mock-wire',USERS_AI_ADMISSION:service,
    USERS_AI_PROVIDER_REHEARSAL:service}),'mock');
  assert.equal(await ai.aiMode({...enabled,USERS_MODE:'production'},user),'example');
});

test('all nine signed pilot draft policies use only their own RPC, including denial; release and visitor stay separate',async t=>{
  const target=randomUUID();
  const args=textDraftArgs(target,{schema_version:1,request_id:randomUUID(),expected_draft_revision:0,
    payload:{schema_version:1,entries:[{id:randomUUID(),position:0,translations:{zh:'合成资料',en:'Synthetic'}}]}});
  const input=textCommand({siteId:target,section:'profile',content:emptyTextContent('profile'),
    requestId:randomUUID(),expectedRevision:0});
  const receipt={target,operation_id:randomUUID(),request_digest:'1'.repeat(64),basis:0};
  const calls={
    prepare_private_workspace:{},get_my_site:{},read_introduction:{target},save_text_draft:args,
    read_text_publication_operation:{...args,operation:'save_text_draft'},
    read_resume_text:{target,section_key:'profile'},save_resume_text:{input,canonical:JSON.stringify(input)},
    read_resume_text_operation:{...receipt,section_key:'profile'},read_introduction_receipt:receipt,
  };
  assert.deepEqual(Object.keys(calls).sort(),managedTextPolicies.map(p=>p.routine).sort());
  const observed=[];
  const dispatch=t.mock.method(globalThis,'fetch',async(input,init)=>{
    const {payload,proof}=JSON.parse(init.body);
    const envelope=JSON.parse(payload);
    const {op,args}=envelope;
    const headers=new Headers(init.headers);
    observed.push({route:new URL(input).pathname,op,args,signed:createHmac('sha256',pilot.USERS_PRODUCT_RPC_SECRET)
      .update(payload).digest('hex')===proof,auth:headers.has('authorization'),cookie:headers.has('cookie')});
    return Response.json({code:'42501'},{status:403});
  });
  for(const source of [pilot,isolated]){
    const authority=await realAuthority({url:source.USERS_SUPABASE_URL});
    const env={...source,...(source===pilot?{USERS_S5_OWNER_PINS:await pin(authority.ids.A)}:{})};
    const {endpoint,mtls,visitor}=productText(env);
    const grant=await authority.fetch(endpoint+'/auth/v1/token?grant_type=password',{method:'POST',
      headers:{apikey:TEST_KEY,'Content-Type':'application/json'},body:JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD})});
    assert.equal(grant.status,200);
    const bearer=(await grant.json()).access_token;
    const call=(op,body)=>mtls.fetch(endpoint+'/rpc/'+op,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(2500),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify(body)});
    const draftRoute=source===pilot?'ecv_s5_draft_v1':'ecv_account_text_v1';
    for(const [op,args] of Object.entries({...calls,s5_release:{target,view_key:'status',command:null},
      s5_appearance:{target,action:'read',command:null}})){
      const response=await call(op,args);
      assert.equal(response.status,403,op);
      const route='/rest/v1/rpc/'+(Object.hasOwn(calls,op)?draftRoute:'ecv_s5_text_v1');
      assert.deepEqual(observed.pop(),{route,op,args,signed:true,auth:true,cookie:false});
    }
    const data={hostname:'private-draft.sites.example.test'};
    const publicResult=await visitor.fetch(endpoint+'/current',{method:'POST',redirect:'manual',
      signal:AbortSignal.timeout(2500),body:JSON.stringify(data)});
    assert.equal(publicResult.status,403);
    assert.deepEqual(observed.pop(),{route:'/rest/v1/rpc/ecv_s5_public_v1',op:'s5_public',args:data,signed:true,auth:false,cookie:false});
    assert.equal((await call('owner_ai_admission',{})).status,503);
    assert.equal((await call('get_my_site',{uid:authority.ids.B})).status,503);
  }
  assert.equal(dispatch.mock.callCount(),2*(Object.keys(calls).length+3));
  assert.deepEqual(observed,[]);
});

test('actual session and draft authorization gate the pilot mock, receipts use the original request only',async t=>{
  const authority=await realAuthority({url:pilot.USERS_SUPABASE_URL});
  const events=[],unexpected=[];
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    const request=new Request(input,init);
    const url=new URL(request.url);
    if(url.origin!==pilot.USERS_SUPABASE_URL||!url.pathname.startsWith('/auth/')){
      unexpected.push('non-auth network request');
      throw Error('unexpected network target');
    }
    return authority.fetch(request);
  });
  const permit=randomUUID();
  const env={...pilot,USERS_S5_OWNER_PINS:await pin(authority.ids.A),USERS_AI_MODE:'mock',
    USERS_AI_ADMISSION:{async fetch(input,init){
      const request=new Request(input,init);
      const {action,args}=await request.json();
      events.push({action,args,uid:authority.principal(request)?.id,method:request.method,url:request.url,
        cookie:request.headers.has('cookie')});
      if(action==='reserve')return Response.json({state:'reserved',permit});
      if(action==='finish')return Response.json({state:'settled'});
      if(action==='receipt')return Response.json({state:'complete',requestId:args.requestId});
      throw Error('unexpected admission action');
    }}};
  async function signIn(id){
    const session=auth.createSession(env);
    const signed=await session.client.auth.signInWithPassword({email:'user-'+id+'@example.invalid',password:TEST_PASSWORD});
    assert.ok(!signed.error&&signed.data.user);
    return session.apply(new Response()).headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  }
  const cookie=await signIn('a');
  const session=auth.createSession(env,cookie,'account',{allowRefresh:false});
  const authorized=await draft.authorizeDraft(env,session);
  assert.equal(authorized.uid,authority.ids.A);
  const binding={siteId:randomUUID(),section:'introduction',field:'description',revision:1,recordId:randomUUID()};
  const cmd={...exampleInput('refine','introduction','zh'),requestId:randomUUID(),binding};
  const request=(value=cmd,jar=cookie,scope=authorized.scope,receipt=false)=>ai.aiAPI(new Request(
    env.USERS_APP_ORIGIN+'/api/ai/suggest'+(receipt?'/receipt':''),{method:'POST',
      headers:{Origin:env.USERS_APP_ORIGIN,'Content-Type':'application/json',Cookie:jar,[workspaceScopeHeader]:scope},
      body:JSON.stringify(value)}),env);
  assert.equal((await request(cmd,'')).status,401);
  assert.equal((await request(cmd,await signIn('b'))).status,403);
  assert.equal((await request(cmd,cookie,'other')).status,409);
  assert.equal(events.length,0);
  const response=await request();
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.synthetic,true);
  assert.equal(result.model,'mock-s412-v1');
  assert.deepEqual(result.usage,{input:0,output:0});
  const lookup={requestId:cmd.requestId,fingerprint:await aiFingerprint(cmd)};
  const confirmed=await request(lookup,cookie,authorized.scope,true);
  assert.equal(confirmed.status,200);
  assert.deepEqual(await confirmed.json(),{state:'complete',requestId:cmd.requestId});
  const event={uid:authority.ids.A,url:'https://users.ai-admission.example.invalid/rpc/s412_ai_admission',method:'POST',cookie:false};
  assert.deepEqual(events,[
    {...event,action:'reserve',args:{...lookup,binding,mode:'refine'}},
    {...event,action:'finish',args:{...lookup,permit,state:'complete',units:0}},
    {...event,action:'receipt',args:lookup},
  ]);
  assert.deepEqual(unexpected,[]);
});
