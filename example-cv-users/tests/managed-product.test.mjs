import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {productText} from '../lib/site/product-text.ts';
import {managedMode,managedOrigin} from '../lib/site/managed-product.ts';
import {emptyTextContent,textCommand,textCommandDigest,resumeTextPath} from '../lib/editor/resume-text.ts';
import {ownerAiRoutine,ownerAiMeter,ownerAiFastMeter} from '../lib/ai/owner-wire.ts';
import {exampleInput} from '../lib/ai/mock.ts';
import {env,setup} from './fixtures/product-text.mjs';

const secret=randomBytes(32).toString('hex');
const bindings={...env,USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:secret};
const account='user-a@example.invalid';
test('managed transport is exclusive to the pinned verified admin configuration',()=>{
  assert.equal(productText(bindings).endpoint,managedOrigin);
  for(const override of [{USERS_PRODUCT_RPC_SECRET:undefined},{USERS_PRODUCT_RPC_SECRET:'bad'},
    {USERS_PRODUCT_TEXT_RPC:{fetch}},{USERS_RESUME_TEXT_RPC:{fetch}},{USERS_PRODUCT_TEXT_MODE:env.USERS_PRODUCT_TEXT_MODE},
    {USERS_V5_TEXT_VPC:{fetch}},{USERS_MODE:'isolated'},{USERS_OWNER_TEXT_AUDIENCE:'all'},{USERS_PROJECT_REF:'other'},
    {USERS_SUPABASE_URL:'https://other.invalid'},{USERS_CURRENT_PASSWORD_POLICY:'UNVERIFIED'},
    {USERS_APP_ORIGIN:'https://other.invalid'},{USERS_PUBLISHABLE_KEY:'invalid'}])
    assert.equal(productText({...bindings,...override}),undefined);
});

// Real compiled Worker. The provider, signed envelope verifier and database are synthetic.
async function fixture(t,ai){
  const seen=new Set();
  return setup(t,Date.now,{bindings:ai?.bindings??bindings,provider:ai?.provider,async invoke(r,auth,operation){
    assert.equal(r.url,managedOrigin+'/rest/v1/rpc/ecv_account_text_v1');
    assert.equal(r.method,'POST');
    assert.equal(r.headers.get('apikey'),env.USERS_PUBLISHABLE_KEY);
    assert.equal(r.headers.get('content-profile'),'public');
    assert.equal(r.headers.has('cookie'),false);
    const {payload,proof}=await r.json();
    assert.equal(proof,createHmac('sha256',secret).update(payload).digest('hex'));
    const {project,v,uid,sid,nonce,at,op,args}=JSON.parse(payload);
    const actor=auth.principal(r);
    assert.equal(project,env.USERS_PROJECT_REF);
    assert.equal(v,1);
    assert.equal(uid,actor.id);
    assert.equal(sid,actor.sid);
    assert.ok(Math.abs(Date.now()/1000-at)<30);
    assert.ok(!seen.has(nonce));
    seen.add(nonce);
    if(ai&&op===ownerAiRoutine)return ai.admission(args);
    const path='/rpc/'+op;
    return operation(new Request('https://users.resume.example.invalid'+path,
      {method:'POST',headers:r.headers,body:JSON.stringify(args)}),path);
  }});
}
function profile(siteId){
  const content=emptyTextContent('profile');
  content.translations.en.name='Example';
  content.translations.zh.name='示例';
  return textCommand({siteId,section:'profile',requestId:randomUUID(),expectedRevision:0,content});
}
test('signed managed Worker path preserves private readback, preview, refresh and account separation',async t=>{
  const f=await fixture(t),a=f.client(),b=f.client();
  const scope=await a.login(account);
  await b.login('user-b@example.invalid');
  const read=async c=>(await c.visit(resumeTextPath+'/profile')).json();
  const cmd=profile((await read(a)).siteId);
  const saved=await a.visit(resumeTextPath+'/save',cmd);
  assert.equal(saved.status,200);
  assert.deepEqual((await saved.json()).snapshot.content,cmd.content);
  assert.equal((await a.visit('/api/account/refresh',{})).status,200);
  assert.deepEqual((await read(a)).content,cmd.content);
  assert.equal((await b.visit(resumeTextPath+'/save',cmd)).status,403);
  assert.equal((await read(b)).revision,0);
  const {snapshot}=await (await a.visit(resumeTextPath+'/preview')).json();
  assert.deepEqual(snapshot.sections.find(s=>s.section==='profile').content,cmd.content);
  assert.equal((await a.visit('/api/account/logout',{})).status,200);
  assert.notEqual(await a.login(account),scope);
  assert.deepEqual((await read(a)).content,cmd.content);
  f.allowed.clear();
  assert.equal((await a.visit(resumeTextPath+'/profile')).status,403);
  assert.equal(f.db.writes,1);
});
test('lost response leaves one write, recovered only through the original receipt',async t=>{
  const f=await fixture(t),a=f.client();
  await a.login(account);
  const {siteId}=await (await a.visit(resumeTextPath+'/profile')).json();
  const cmd=profile(siteId);
  f.db.controls.lost=true;
  const response=await a.visit(resumeTextPath+'/save',cmd);
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{code:'COMMIT_UNKNOWN'});
  const receipt={siteId,section:'profile',requestId:cmd.requestId,expectedRevision:0,digest:await textCommandDigest(cmd)};
  const result=await a.visit(resumeTextPath+'/operation',receipt);
  assert.equal((await result.json()).state,'saved');
  assert.equal(f.db.writes,1);
  assert.equal(f.calls.filter(s=>s.endsWith('/save_resume_text')).length,1);
});
test('missing workspace receipt preserves account login without implicit retries',async t=>{
  const f=await fixture(t);
  f.fail();
  const client=f.client();
  await client.login(account,'unconfirmed');
  assert.equal((await client.visit('/account')).status,200);
  assert.equal(f.calls.filter(p=>p.endsWith('prepare_private_workspace')).length,1);
  assert.equal(f.db.writes,0);
});
test('expired native session stops managed calls at the Worker',async t=>{
  const f=await fixture(t),client=f.client();
  await client.login(account);
  f.auth.expireSession([...f.allowed][0]);
  const before=f.calls.length;
  assert.equal((await client.visit(resumeTextPath+'/profile')).status,401);
  assert.equal(f.calls.length,before);
});
test('managed adapter bounds errors, refuses redirects, aborts and invalid operations',async t=>{
  const {endpoint,mtls}=productText(bindings);
  const tokenPart=Buffer.from(JSON.stringify({iss:managedOrigin+'/auth/v1',aud:'authenticated',
    role:'authenticated',sub:randomUUID(),session_id:randomUUID(),iat:123})).toString('base64url');
  const call=(op='get_my_site',patch={})=>mtls.fetch(endpoint+'/rpc/'+op,{method:'POST',redirect:'manual',
    signal:AbortSignal.timeout(5000),headers:{authorization:'Bearer e30.'+tokenPart+'.abc','content-type':'application/json'},
    body:'{}',...patch});
  let calls=0,reply;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    calls++;
    assert.equal(options.redirect,'manual');
    return reply;
  });
  for(const op of ['identity','get_my_site?x','publish_site','../rest','get_my_site/'])
    assert.equal((await call(op)).status,503);
  for(const patch of [{body:'{"owner":0}'},{method:'GET'},{redirect:'follow'},{signal:AbortSignal.abort()}])
    assert.equal((await call('get_my_site',patch)).status,503);
  assert.equal(calls,0);
  reply=Response.json({code:'42501',message:'private'},{status:401});
  const refused=await call();
  assert.equal(refused.status,403);
  assert.deepEqual(await refused.json(),{code:'42501'});
  let cancelled=false;
  for(reply of [Response.json({code:'OTHER'},{status:401}),
    new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:302}),
    Response.json({data:'x'.repeat(4200)}),
    new Response(new ReadableStream({start(c){c.error(Error('lost'));}}),{headers:{'content-type':'application/json'}})]){
    const res=await call();
    assert.equal(res.status,503);
    assert.deepEqual(await res.json(),{code:'RESULT_UNKNOWN'});
  }
  assert.ok(cancelled);
  assert.equal(calls,5);
});

test('managed inline translation uses Fast only for inline translation and matches the signed meter',async t=>{
  const events=[];
  const permits=new Map();
  const f=await fixture(t,{
    bindings:{...bindings,USERS_AI_MODE:'account-text-meter-v1',USERS_AI_AUDIENCE:'all',USERS_AI_INLINE_FAST:'on',
      USERS_OWNER_AI_OPENAI_KEY:['sk','proj','SYNTHETIC_OFFLINE_FIXTURE'].join('-')},
    admission({action,args}){
      events.push([action,args.meter]);
      if(action==='reserve'){
        const permit=randomUUID();
        permits.set(args.requestId,permit);
        return Response.json({state:'reserved',meter:args.meter,permit});
      }
      assert.equal(action,'finish');
      assert.equal(args.permit,permits.get(args.requestId));
      assert.equal(args.state,'complete');
      return Response.json({state:'settled'});
    },
    async provider(request){
      const body=await request.json();
      events.push(['provider',body.service_tier]);
      assert.equal(body.store,false);
      return Response.json({status:'completed',model:body.model,service_tier:body.service_tier,
        output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
          suggestion:'I checked 12 routes using QGIS.',change_notes:[],facts_to_confirm:[],
        })}]}],usage:{input_tokens:88,output_tokens:31}});
    },
  });
  const client=f.client();
  await client.login(account);
  for(const [mode,inline] of [['translate',true],['translate',false],['refine',true]]){
    const cmd={...exampleInput(mode,'projects',mode==='translate'?'zh':'en'),binding:null,requestId:randomUUID()};
    const result=await client.visit('/api/ai/suggest',cmd,'POST',inline?{'x-ecv-ai-interaction':'inline-v1'}:{});
    assert.equal(result.status,200);
    const fast=inline&&mode==='translate',meter=fast?ownerAiFastMeter:ownerAiMeter;
    assert.deepEqual(events.splice(0),[['reserve',meter],['provider',fast?'fast':'default'],['finish',meter]]);
  }
});
