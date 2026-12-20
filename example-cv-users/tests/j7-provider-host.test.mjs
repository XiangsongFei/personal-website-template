import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {appendFileSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {selectedAiInput,parseAiCommand} from '../lib/ai/contract.ts';
import {serializeResponseRequest} from '../lib/ai/provider.ts';
import {emptyFacts} from '../lib/ai/mock.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {buildJ7ProviderCandidate} from '../scripts/j7/provider-candidate.mjs';
import {inspectJ7HttpsHost,openJ7ProviderHost,openJ7ProviderHttpsHost,openJ7SyntheticHttpsHost,readJ7ProviderJournal} from '../scripts/j7/provider-host.mjs';
import {inspectJ7ProviderRelay} from '../scripts/j7/provider-relay.mjs';

const project='proj_synthetic_j7_host';
const run='j7-1122334455667788';
const {plan}=buildJ7ProviderCandidate();
const first=plan.cases[0];
const suite=JSON.parse(readFileSync(new URL('./fixtures/s412-eval-v3.json',import.meta.url)));
const fixture=suite.cases.find(row=>row.id===first.id);
const command=parseAiCommand({mode:first.mode,section:first.section,source:first.source,target:first.target,
  binding:null,requestId:randomUUID(),text:fixture.text});
const requestBody=serializeResponseRequest(plan.model,selectedAiInput(command),first.outputTokenLimit);

function prepare(t,frozenWorkerDirectory){
  const directory=mkdtempSync(join(realpathSync(tmpdir()),'j7-host-evidence-'));
  let stop=async()=>{};
  t.after(async()=>{
    try{await stop();}
    finally{rmSync(directory,{recursive:true,force:true});}
  });
  const workerDirectory=frozenWorkerDirectory??join(directory,'dist');
  if(!frozenWorkerDirectory){
    mkdirSync(join(workerDirectory,'server'),{recursive:true});
    mkdirSync(join(workerDirectory,'client'));
    writeFileSync(join(workerDirectory,'server/index.js'),'// synthetic artifact for host admission tests');
    writeFileSync(join(workerDirectory,'client/index'),'synthetic asset');
  }
  const candidate=inspectJ7ProviderRelay({workerDirectory,sourceHead:'a'.repeat(40),projectSHA:sha256(project)});
  const approvalFile=join(directory,'approval.json');
  const approval={authorization:'USER_APPROVED',bindingSHA:candidate.bindingSHA,directory,
    issuedAt:Date.now(),expiresAt:Date.now()+60_000,run,scope:'j7-local-paid-provider-v1'};
  function issue(values={}){
    const host=values.scope?.includes('-https-')?{hostBindingSHA:inspectJ7HttpsHost(candidate,values.scope.includes('-paid-')?23456:undefined).hostBindingSHA}:{};
    const bytes=JSON.stringify({...approval,...host,...values});
    writeFileSync(approvalFile,bytes,{mode:0o600});
    return {candidate,approvalFile,approvalSHA:sha256(bytes),directory,project};
  }
  return {issue,directory,onStop(handler){stop=handler;}};
}

function lastCheckpoint(directory){
  const data=readFileSync(join(directory,run+'-checkpoints.jsonl'),'utf8').trim().split('\n').map(JSON.parse).at(-1);
  assert.equal(data.run,run);
  return data.sha;
}

function response(url,value,headers){
  const result=Response.json(value,{headers});
  Object.defineProperty(result,'url',{value:url.href});
  return result;
}

test('host validates exact approval and records intent before transport; closed run cannot repeat',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('External access in host test'));
  const {issue,directory}=prepare(t);
  let calls=0;
  const fake={isAuthorized:()=>true,exchange:async url=>{
    calls++;
    const seen=readJ7ProviderJournal(directory,run,lastCheckpoint(directory));
    assert.equal(seen.unresolved[0].kind,'modelLookup');
    return response(url,{id:plan.model});
  }};
  const wrong=issue({issuedAt:Date.now()-100_000,expiresAt:Date.now()-10_000});
  assert.throws(()=>openJ7ProviderHost({...wrong,...fake}),/J7_HOST_APPROVAL_WINDOW/);
  assert.throws(()=>openJ7ProviderHost({...issue({directory:directory+'/other'}),...fake}),/J7_HOST_APPROVAL_DIRECTORY/);
  const valid={...issue(),...fake};
  assert.throws(()=>openJ7ProviderHost({...valid,approvalSHA:'0'.repeat(64)}),/J1_A_FILE_DIGEST/);
  const host=openJ7ProviderHost(valid);
  assert.throws(()=>openJ7ProviderHost(valid),{code:'EEXIST'});
  await host.verifyModel();
  const closedSHA=host.close();
  assert.equal(closedSHA,lastCheckpoint(directory));
  assert.deepEqual(readJ7ProviderJournal(directory,run,closedSHA),{bindingSHA:valid.candidate.bindingSHA,
    closed:true,reservedNanoUsd:0,unresolved:[]});
  assert.throws(()=>readJ7ProviderJournal(directory,run),/J7_HOST_EXPECTED_JOURNAL_DIGEST/);
  appendFileSync(host.path,'\n');
  assert.throws(()=>readJ7ProviderJournal(directory,run,closedSHA),/J1_A_FILE_DIGEST/);
  assert.throws(()=>openJ7ProviderHost(valid),{code:'EEXIST'});
  assert.equal(calls,1);
});

test('process exit during generation keeps original budget reserved and refuses redispatch',t=>{
  const {issue,directory}=prepare(t);
  const valid=issue();
  const hostModule=new URL('../scripts/j7/provider-host.mjs',import.meta.url).href;
  const body=JSON.stringify({valid,localTarget:plan.transport.localTarget,requestBody,model:plan.model});
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
    import {openJ7ProviderHost} from ${JSON.stringify(hostModule)};
    const input=JSON.parse(process.argv[1]);
    const host=openJ7ProviderHost({...input.valid,isAuthorized:()=>true,async exchange(url){
      if(url.pathname==='/v1/responses')process.exit(73);
      const value=url.pathname.endsWith('input_tokens')?{object:'response.input_tokens',input_tokens:512}:{id:input.model};
      const reply=Response.json(value);
      Object.defineProperty(reply,'url',{value:url.href});
      return reply;
    }});
    await host.verifyModel();
    await host.fetch(new Request(input.localTarget,{method:'POST',headers:{'Content-Type':'application/json'},body:input.requestBody}));
    process.exit(74);
  `,body],{encoding:'utf8',timeout:5000});
  assert.equal(result.status,73,result.stderr);
  assert.deepEqual(readJ7ProviderJournal(directory,run,lastCheckpoint(directory)),{bindingSHA:valid.candidate.bindingSHA,closed:false,
    reservedNanoUsd:first.countReserveNanoUsd+first.generationReserveNanoUsd,
    unresolved:[{kind:'generation',caseId:first.id,reserveNanoUsd:first.generationReserveNanoUsd,attempt:1,state:'UNKNOWN'}]});
  assert.throws(()=>openJ7ProviderHost({...valid,isAuthorized:()=>true,exchange:()=>assert.fail('redispatched')}),{code:'EEXIST'});
});

test('HTTPS assembly journals request identity and fails closed if billing tier drifts',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('External access in HTTPS host test'));
  const {issue,directory}=prepare(t);
  const file=join(directory,run+'-scene.jsonl');
  const traces=[];
  const options={apiKey:'sk-synthetic-j7-host-fixture',isAuthorized:()=>true,async send(url,init){
    const clientId=init.headers['X-Client-Request-Id'];
    assert.match(clientId,/^[a-f0-9-]{36}$/);
    assert.ok(readFileSync(file,'utf8').includes(clientId));
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.equal(url.origin,'https://api.openai.com');
    assert.ok(init.headers.Authorization==='Bearer sk-synthetic-j7-host-fixture');
    traces.push(clientId);
    const body=url.pathname.endsWith('input_tokens')?{object:'response.input_tokens',input_tokens:512}:
      init.method==='GET'?{id:plan.model}:{service_tier:'priority'};
    return response(url,body,{'x-request-id':'req_not_persisted'});
  }};
  assert.throws(()=>openJ7ProviderHttpsHost({...issue(),...options,proxyPort:23456}),/J7_HOST_APPROVAL_FIELDS/);
  const approved={...issue({scope:'j7-local-synthetic-https-v2'}),...options};
  const host=openJ7SyntheticHttpsHost(approved);
  const submit=()=>host.fetch(new Request(plan.transport.localTarget,
    {method:'POST',headers:{'Content-Type':'application/json'},body:requestBody}));
  await host.verifyModel();
  assert.equal((await submit()).status,503);
  assert.equal((await submit()).status,503);
  host.close();
  const proof=readJ7ProviderJournal(directory,run,lastCheckpoint(directory));
  assert.equal(proof.closed,true);
  assert.equal(new Set(traces).size,3);
  assert.equal(proof.http.length,3);
  assert.deepEqual(proof.incompleteTransport,[]);
  assert.equal(proof.transport.length,3);
  assert.equal(proof.transport[2].finish.error.code,'J7_HTTPS_RESPONSE_TIER');
  assert.ok(proof.http.every(({providerRequestSHA256})=>providerRequestSHA256===sha256('req_not_persisted')));
  assert.equal(proof.unresolved.length,1);
  assert.equal(proof.unresolved[0].kind,'generation');
  assert.equal(proof.unresolved[0].applicationKey,host.applicationKeys[first.id]);
  assert.equal(proof.unresolved[0].clientRequestId,traces[2]);
  assert.ok(!readFileSync(file,'utf8').includes('req_not_persisted'));
  assert.ok(!readFileSync(file,'utf8').includes('sk-synthetic-j7-host-fixture'));
  assert.throws(()=>openJ7SyntheticHttpsHost(approved),{code:'EEXIST'});
});

const fixtureDirectory=fileURLToPath(new URL('../',import.meta.url));

test('paid HTTPS requires the actual host digest and a distinct approval from the synthetic transport',t=>{
  const {issue,directory}=prepare(t);
  const apiKey='sk-synthetic-j7-host-fixture';
  const never=()=>assert.fail('Unexpected send during admission check');
  const open=(approval,proxyPort=23456)=>openJ7ProviderHttpsHost({...approval,apiKey,proxyPort,isAuthorized:never});
  const bad=issue({scope:'j7-local-paid-https-v3',hostBindingSHA:'0'.repeat(64)});
  assert.throws(()=>open(bad),/J7_HOST_APPROVAL_TRANSPORT/);
  const stale=issue({scope:'j7-local-paid-https-v2'});
  assert.throws(()=>open(stale),/J7_HOST_APPROVAL_SCOPE/);
  const paid=issue({scope:'j7-local-paid-https-v3'});
  assert.throws(()=>open(paid,23457),/J7_HOST_APPROVAL_TRANSPORT/);
  assert.throws(()=>openJ7ProviderHttpsHost({...paid,apiKey,isAuthorized:never}),/J7_PROXY_PORT/);
  const bound=issue({scope:'j7-local-synthetic-https-v2'});
  const {hostBinding}=inspectJ7HttpsHost(bound.candidate);
  assert.ok(hostBinding.sources['provider-host.mjs']&&hostBinding.sources['provider-https.mjs']);
  assert.throws(()=>open(bound),/J7_HOST_APPROVAL_TRANSPORT/);
  assert.throws(()=>openJ7SyntheticHttpsHost({...bound,apiKey:'sk-other-key-aaaaaaaaaaaa',
    isAuthorized:never,send:never}),/J7_HOST_SYNTHETIC_SCOPE/);
  assert.throws(()=>readFileSync(join(directory,run+'-scene.jsonl')),{code:'ENOENT'});
});

test('frozen Worker uses HTTPS host with four fixed application originals and nine synthetic exchanges',
  async t=>{
  const ambient=t.mock.method(globalThis,'fetch',()=>assert.fail('External access in frozen Worker rehearsal'));
  const url=relative=>pathToFileURL(join(fixtureDirectory,relative)).href;
  const {aiFixture}=await import(url('tests/fixtures/ai-assistant.mjs'));
  const {TEST_PASSWORD}=await import(url('tests/auth-fixture.mjs'));
  const artifact=realpathSync(join(fixtureDirectory,'dist'));
  const {issue,directory,onStop}=prepare(t,artifact);
  const host=openJ7SyntheticHttpsHost({...issue({scope:'j7-local-synthetic-https-v2'}),
    apiKey:'sk-synthetic-j7-host-fixture',isAuthorized:()=>true,async send(target,init){
      const req={id:'response-id-must-stay-private',status:'completed',model:plan.model,service_tier:'default',
        usage:{input_tokens:546,output_tokens:71},output:[{type:'message',content:[{type:'output_text',
          text:JSON.stringify({suggestion:'',change_notes:[],facts_to_confirm:['Synthetic result']})}]}]};
      const body=init.method==='GET'?{id:plan.model}:target.pathname.endsWith('input_tokens')?
        {object:'response.input_tokens',input_tokens:512}:req;
      return response(target,body,{'x-request-id':'req_'+init.headers['X-Client-Request-Id']});
    }});
  const origin='https://localhost:8795';
  onStop(()=>host.close());
  const app=await aiFixture({origin,artifact,providerRehearsal:host.fetch});
  onStop(async()=>{
    try{host.close();}
    finally{await app.mf.dispose();}
  });
  await host.verifyModel();
  const login=await app.mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(item=>item.split(';',1)[0]).join('; ');
  const head=await app.mf.dispatchFetch(origin+'/dashboard/ai',{method:'HEAD',headers:{cookie}});
  const workspaceScope=head.headers.get(workspaceScopeHeader);
  assert.match(workspaceScope,/^[a-f0-9]{64}$/);
  for(const row of plan.cases){
    const item=suite.cases.find(entry=>entry.id===row.id);
    const requestId=host.applicationKeys[row.id];
    const reply=await app.mf.dispatchFetch(origin+'/api/ai/suggest',{method:'POST',
      headers:{origin,cookie,[workspaceScopeHeader]:workspaceScope,'content-type':'application/json'},
      body:JSON.stringify({mode:row.mode,section:row.section,source:row.source,target:row.target,binding:null,requestId,
        ...(row.mode==='generate'?{facts:{...emptyFacts(),...item.facts}}:{text:item.text})})});
    const dto=await reply.json();
    assert.deepEqual([reply.status,dto.state,dto.requestId],[200,'ready',requestId]);
    assert.ok(!JSON.stringify(dto).includes('response-id-must-stay-private'));
  }
  assert.equal([...app.receipts.values()].filter(row=>row.state==='complete'&&row.units===617).length,4);
  const proof=readJ7ProviderJournal(directory,run,lastCheckpoint(directory));
  assert.deepEqual(proof.applicationKeys,host.applicationKeys);
  assert.equal(proof.http.length,9);
  assert.deepEqual(proof.incompleteTransport,[]);
  assert.equal(proof.transport.length,9);
  assert.ok(proof.transport.every(row=>row.finish.outcome==='accepted'&&row.finish.httpStatus===200));
  assert.equal(proof.unresolved.length,0);
  assert.equal(plan.costs.totalReserveNanoUsd,264294250);
  assert.equal(host.usage().reservedNanoUsd,plan.costs.totalReserveNanoUsd);
  assert.equal(ambient.mock.callCount(),0);
});
