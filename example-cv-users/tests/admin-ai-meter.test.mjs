import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import test from 'node:test';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';
import {renderAdminAi} from '../scripts/s36-hosted/render-admin-ai.mjs';
import {renderMinimalSave} from '../scripts/s36-hosted/render-minimal-save.mjs';
import {aiFingerprint} from '../lib/ai/fingerprint.ts';
import {exampleInput} from '../lib/ai/mock.ts';
import {parseForbiddenHeader} from '../lib/ai/forbidden-diagnostic.ts';
import {ownerAiMeter} from '../lib/ai/owner-wire.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';

const projectRef='makwjnbubmrmopjhzror',options={projectRef,serverVersionNum:170012};
const authOrigin='https://'+projectRef+'.supabase.co';
const origin='https://admin.example-cv.com';
const hash=x=>createHash('sha256').update(x).digest('hex');
const secret=hash('SYNTHETIC V41 AI TEST SIGNER ONLY');
const apiKey='sk-proj-SYNTHETIC_V41_AI_NOT_REAL';
test('V41 AI render pins the baseline signed dispatch and adds only the private static case',()=>{
  const {sql,sha256}=renderAdminAi(options);
  const {install}=renderMinimalSave(options);
  const original=install.get('managed.sql').split('$dispatch$')[1];
  assert.equal(hash(sql),sha256);
  assert.ok(sql.includes(hash(original)));
  assert.ok(sql.includes(hash(install.get('authority.sql').split('$actor$')[1])));
  assert.equal(sql.split('$dispatch$')[1].replace(/\x20{3}WHEN 'owner_ai_admission' THEN[\s\S]+?\x20{3}ELSE RAISE insufficient_privilege;/,
    '   ELSE RAISE insufficient_privilege;'),original);
  assert.doesNotMatch(sql,/ TO (?:authenticated|anon);|__V41_|INSERT INTO cv_product_gate.signing_key|SET enabled=true/);
  assert.throws(()=>renderAdminAi({...options,serverVersionNum:170011}));
  assert.match(sql,/enabled boolean NOT NULL DEFAULT false/);
  assert.match(sql,/day_limit_nanos bigint NOT NULL DEFAULT 0/);
  assert.match(sql,/month_limit_nanos bigint NOT NULL DEFAULT 0/);
});

for(const files of [false,true,...(process.env.ECV_P325==='paired'?['joint']:[])]){
test('Worker V41 isolates pilot audience and keeps signed reserve, finish and receipt gates'+
  (files==='joint'?' with ordinary files and recruitment':files?' with ordinary files on S5':''),async t=>{
  const auth=await realAuthority({url:authOrigin}),ids=new Map();
  const ledger=new Map(),events=[];
  let dbEnabled=false,badReply=false,dispatches=0,failProvider=false;
  function app({mode,key,audience}={}){
    const mf=runtime({
      ...(files?{r2Buckets:{USERS_PRIVATE_FILE_R2:'synthetic-ai-files'}}:{}),
      bindings:{USERS_MODE:'production',USERS_PROJECT_REF:projectRef,USERS_SUPABASE_URL:authOrigin,
        USERS_APP_ORIGIN:origin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
        USERS_PRODUCT_TEXT_MODE:'account-text-managed-v1',USERS_PRODUCT_RPC_SECRET:secret,
        ...(files==='joint'?{ECV_TEST_PAIR:'local-p325',USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13'}:{}),
        ...(files?{USERS_S5_SITE_MODE:'workspace-v1',USERS_S5_PUBLISH_MODE:'self-publish-v1',
          USERS_PRIVATE_TEXT_HISTORY:'private-text-v1',USERS_AI_INLINE_FAST:'on',
          USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1'}:{}),
        ...(mode?{USERS_AI_MODE:mode}:{}),...(key?{USERS_OWNER_AI_OPENAI_KEY:key}:{}),
        ...(audience!==undefined?{USERS_AI_AUDIENCE:audience}:{})},
      outboundService:async request=>{
        if(request.url===authOrigin+'/rest/v1/rpc/ecv_account_text_v1'){
          const who=auth.principal(request);
          assert.ok(who);
          assert.equal(request.method,'POST');
          const {payload,proof}=await request.json();
          assert.equal(proof,createHmac('sha256',secret).update(payload).digest('hex'));
          const p=JSON.parse(payload);
          assert.equal(p.project,projectRef);
          assert.equal(p.uid,who.id);
          assert.equal(p.sid,who.sid);
          if(p.op==='prepare_private_workspace'){
            if(!ids.has(who.id))ids.set(who.id,randomUUID());
            return Response.json({siteId:ids.get(who.id)});
          }
          assert.equal(p.op,'owner_ai_admission');
          const {action,args}=p.args;
          events.push(action);
          assert.doesNotMatch(JSON.stringify(args),/QGIS|suggestion|text/);
          const id=p.uid+'/'+args.requestId,old=ledger.get(id);
          if(action==='resolve')return Response.json({state:old?.state??'unknown',requestId:args.requestId});
          assert.equal(args.meter,ownerAiMeter);
          if(action==='finish'){
            assert.equal(old.permit,args.permit);
            assert.equal(old.fp,args.fingerprint);
            assert.equal(args.state,failProvider?'failed':'complete');
            assert.equal(args.inputTokens,failProvider?null:550);
            assert.equal(args.outputTokens,failProvider?null:40);
            old.state=args.state;
            return Response.json({state:'settled'});
          }
          assert.equal(action,'reserve');
          if(old)return Response.json({state:old.state,requestId:args.requestId});
          if(!dbEnabled)return Response.json({state:'closed'});
          const permit=randomUUID();
          if(badReply)return Response.json({state:'reserved',permit,meter:ownerAiMeter,data:'unexpected'});
          ledger.set(id,{state:'pending',permit,fp:args.fingerprint});
          return Response.json({state:'reserved',permit,meter:ownerAiMeter});
        }
        if(request.url==='https://api.openai.com/v1/responses'){
          assert.equal(events.at(-1),'reserve');
          assert.equal(request.headers.get('authorization'),'Bearer '+apiKey);
          assert.equal(request.headers.get('cookie'),null);
          const body=await request.json();
          assert.equal(body.store,false);
          assert.equal(body.model,'gpt-6.2-sol');
          assert.deepEqual(JSON.parse(body.input),exampleInput('translate','projects','zh'));
          assert.equal(body.tools,undefined);
          dispatches++;
          if(failProvider==='forbidden')return Response.json({error:{code:'unsupported_country_region_territory',type:'invalid_request_error',message:'PRIVATE-SYNTHETIC-DATA'}},{status:403,headers:{'x-request-id':'PRIVATE-UPSTREAM-ID'}});
          if(failProvider)return Response.json({error:{code:'insufficient_quota',message:'PRIVATE-SYNTHETIC-DATA'}},{status:429});
          return Response.json({status:'completed',model:'gpt-6.2-sol',service_tier:'default',
            usage:{input_tokens:550,output_tokens:40},output:[{type:'message',content:[{type:'output_text',
              text:JSON.stringify({suggestion:'I checked 12 routes using QGIS.',change_notes:[],facts_to_confirm:[]})}]}]});
        }
        assert.equal(new URL(request.url).origin,authOrigin);
        return auth.fetch(request);
      },
    });
    t.after(()=>mf.dispose());
    return mf;
  }
  const pilot='pilot-sha256:'+hash(projectRef+'\0account-text-meter-v1\0'+auth.ids.A);
  const mode='account-text-meter-v1',key=apiKey;
  const off=app({mode,key}),malformed=app({mode,key,audience:'ALL'}),live=app({mode,key,audience:pilot}),
    stopped=app({mode,audience:pilot}),all=app({mode,key,audience:'all'});
  const dashboard=origin+'/dashboard/ai';
  async function login(user){
    const response=await off.dispatchFetch(origin+'/api/account/login',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
    assert.equal(response.status,200,await response.clone().text());
    const cookie=response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
    const page=await off.dispatchFetch(dashboard,{method:'HEAD',headers:{Cookie:cookie},redirect:'manual'});
    assert.equal(page.status,200);
    const scope=page.headers.get(workspaceScopeHeader);
    assert.match(scope,/^[a-f0-9]{64}$/);
    return {cookie,scope};
  }
  const alice=await login('a'),bob=await login('b');
  assert.notEqual(alice.scope,bob.scope);
  assert.equal(ids.size,2,'both ordinary users retain their V41 workspace entrance');
  const suggest=(mf,command,path='',{cookie,scope}=alice)=>mf.dispatchFetch(origin+'/api/ai/suggest'+path,{method:'POST',
    headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json',[workspaceScopeHeader]:scope},body:JSON.stringify(command)});
  const input={...exampleInput('translate','projects','zh'),binding:null,requestId:randomUUID()};
  assert.equal((await suggest(off,input)).status,404);
  assert.equal((await suggest(malformed,input)).status,404);
  assert.equal((await suggest(live,input,'',bob)).status,404);
  assert.equal((await suggest(live,input,'',{...bob,scope:alice.scope})).status,404);
  assert.equal((await suggest(live,{requestId:input.requestId,fingerprint:'a'.repeat(64)},'/receipt',bob)).status,404);
  const sample=/Live AI is not enabled|真实 AI 尚未开放/;
  const ui=async(mf,actor)=>{
    const response=await mf.dispatchFetch(dashboard,{method:'GET',headers:{Cookie:actor.cookie},redirect:'manual'});
    assert.equal(response.status,200);
    return response.text();
  };
  assert.match(await ui(off,alice),sample);
  assert.match(await ui(malformed,alice),sample);
  assert.match(await ui(live,bob),sample);
  const quota=/AI quota|AI 使用额度/;
  assert.match(await ui(live,alice),quota);
  assert.match(await ui(all,bob),quota);
  assert.deepEqual(events,[]);
  assert.equal((await suggest(live,input)).status,404);
  assert.deepEqual(events,['reserve']);
  dbEnabled=true;badReply=true;
  assert.equal((await suggest(live,input)).status,503);
  assert.equal(dispatches,0);
  assert.equal(ledger.size,0);
  badReply=false;
  const res=await suggest(live,input);
  assert.equal(res.status,200,await res.clone().text());
  assert.equal((await res.json()).data.suggestion,'I checked 12 routes using QGIS.');
  assert.equal((await suggest(live,input)).status,409);
  assert.equal((await suggest(stopped,{...input,requestId:randomUUID()})).status,404);
  const receipt={requestId:input.requestId,fingerprint:await aiFingerprint(input)};
  assert.deepEqual(await (await suggest(stopped,receipt,'/receipt')).json(),{state:'complete',requestId:input.requestId});
  assert.equal(dispatches,1);
  assert.deepEqual(events,['reserve','reserve','reserve','finish','reserve','resolve']);
  const ordinary=await suggest(all,{...input,requestId:randomUUID()},'',bob);
  assert.equal(ordinary.status,200,await ordinary.clone().text());
  assert.equal(dispatches,2);
  assert.deepEqual(events.slice(-2),['reserve','finish']);
  assert.equal(ordinary.headers.get('X-ECV-AI-Diagnostic'),null);
  failProvider=true;
  const diagnosis={...input,requestId:randomUUID()};
  const error=await suggest(all,diagnosis,'',bob);
  assert.equal(error.status,503);
  assert.equal(error.headers.get('X-ECV-AI-Diagnostic'),'http-error:429:insufficient_quota');
  assert.deepEqual(await error.json(),{state:'provider-rate'});
  assert.equal(ledger.get(auth.ids.B+'/'+diagnosis.requestId).state,'failed');
  assert.deepEqual(events.slice(-2),['reserve','finish']);
  assert.equal(dispatches,3);
  assert.equal((await suggest(all,diagnosis,'',bob)).status,409);
  assert.equal(dispatches,3);
  failProvider='forbidden';
  const forbiddenCommand={...input,requestId:randomUUID()};
  const forbidden=await suggest(all,forbiddenCommand,'',bob);
  assert.equal(forbidden.status,502);
  assert.deepEqual(await forbidden.json(),{state:'provider-error'});
  const detail=parseForbiddenHeader(forbidden.headers.get('X-ECV-AI-Diagnostic'));
  assert.ok(detail);assert.equal(detail.providerCode,'unsupported_country_region_territory');
  assert.equal(detail.bodyState,'json-error');assert.equal(detail.requestId,'present');
  assert.doesNotMatch(forbidden.headers.get('X-ECV-AI-Diagnostic'),/PRIVATE|sk-proj/);
  assert.equal(ledger.get(auth.ids.B+'/'+forbiddenCommand.requestId).state,'failed');
  assert.deepEqual(events.slice(-2),['reserve','finish']);
  assert.equal(dispatches,4);
  assert.equal((await suggest(all,forbiddenCommand,'',bob)).status,409);
  assert.equal(dispatches,4);
  const denied=await suggest(live,{...input,requestId:randomUUID()},'',bob);
  assert.equal(denied.status,404);
  assert.equal(denied.headers.get('X-ECV-AI-Diagnostic'),null);
});
}
