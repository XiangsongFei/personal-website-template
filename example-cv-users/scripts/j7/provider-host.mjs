import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,openSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkedFile,sha256} from '../j1-a/inputs.mjs';
import {openJ6BJournal,readJ6BEvidence} from '../j6/media-scene-evidence.mjs';
import {createJ7ProviderRelay,inspectJ7ProviderRelay} from './provider-relay.mjs';

import {buildJ7ProviderCandidate} from './provider-candidate.mjs';
import {createJ7HttpsExchange,j7LoopbackProxy,sendJ7NativeHttps} from './provider-https.mjs';

const maxApprovalMs=60*60*1000;
const runPattern=/^j7-[a-f0-9]{16}$/;
const approvalFields=['authorization','bindingSHA','directory','expiresAt','issuedAt','run','scope'];
const scope='j7-local-paid-provider-v1';
const httpsScope='j7-local-paid-https-v3';
const httpsTestScope='j7-local-synthetic-https-v2';
const httpsHostSources=['provider-host.mjs','provider-https.mjs','provider-relay.mjs','provider-admission.mjs',
  'provider-candidate.mjs','../j1-a/inputs.mjs','../j5/scene-build.mjs','../j6/media-scene-evidence.mjs'];

export function inspectJ7HttpsHost(candidate,proxyPort){
  const {binding,bindingSHA}=candidate;
  assert.deepEqual(inspectJ7ProviderRelay(binding),{binding,bindingSHA},'J7_HOST_CANDIDATE_DRIFT');
  const sources=Object.fromEntries(httpsHostSources.map(name=>[
    name,sha256(checkedFile(fileURLToPath(new URL(name,import.meta.url)))),
  ]));
  const transport=proxyPort===undefined?{kind:'synthetic'}:
    {kind:'loopback-connect',proxy:j7LoopbackProxy(proxyPort),target:'api.openai.com:443'};
  const hostBinding={schema:3,providerBindingSHA:bindingSHA,nodeVersion:process.version,sources,transport};
  return {hostBinding,hostBindingSHA:sha256(JSON.stringify(hostBinding))};
}

function readApproval({approvalBytes,directory,bindingSHA,requiredScope,hostBindingSHA}){
  const approval=JSON.parse(approvalBytes);
  const fields=hostBindingSHA?[...approvalFields,'hostBindingSHA'].sort():approvalFields;
  assert.deepEqual(Object.keys(approval).sort(),fields,'J7_HOST_APPROVAL_FIELDS');
  if(hostBindingSHA)assert.equal(approval.hostBindingSHA,hostBindingSHA,'J7_HOST_APPROVAL_TRANSPORT');
  assert.equal(approval.authorization,'USER_APPROVED','J7_HOST_APPROVAL_STATE');
  assert.equal(approval.scope,requiredScope,'J7_HOST_APPROVAL_SCOPE');
  assert.match(approval.run,runPattern,'J7_HOST_RUN');
  assert.equal(approval.bindingSHA,bindingSHA,'J7_HOST_APPROVAL_BINDING');
  assert.equal(approval.directory,directory,'J7_HOST_APPROVAL_DIRECTORY');
  const now=Date.now();
  assert.ok(Number.isSafeInteger(approval.issuedAt)&&Number.isSafeInteger(approval.expiresAt)&&
    approval.issuedAt<=now&&now<approval.expiresAt&&approval.expiresAt-approval.issuedAt<=maxApprovalMs,
  'J7_HOST_APPROVAL_WINDOW');
  return approval;
}

// The launcher supplies the expected digest from the explicit user approval,
// an isolated transport and a live authorization check. There is no default
// transport or key discovery.
export function openJ7ProviderHost(options){
  assert.match(options.project,/^proj_synthetic_[a-z0-9_]+$/,'J7_HOST_SYNTHETIC_SCOPE');
  return openHost(options,null);
}

export function openJ7ProviderHttpsHost({apiKey,proxyPort,...options}){
  j7LoopbackProxy(proxyPort);
  const send=(url,init)=>sendJ7NativeHttps(url,{...init,proxyPort});
  return openHost(options,{apiKey,send,proxyPort,scope:httpsScope});
}

export function openJ7SyntheticHttpsHost({apiKey,send,...options}){
  assert.ok(/^proj_synthetic_[a-z0-9_]+$/.test(options.project)&&apiKey==='sk-synthetic-j7-host-fixture',
    'J7_HOST_SYNTHETIC_SCOPE');
  return openHost(options,{apiKey,send,scope:httpsTestScope});
}

function openHost({candidate,approvalFile,approvalSHA,directory,project,exchange,isAuthorized},https){
  const {binding,bindingSHA}=candidate;
  assert.deepEqual(inspectJ7ProviderRelay(binding),{binding,bindingSHA},'J7_HOST_CANDIDATE_DRIFT');
  assert.ok((https?typeof https.send==='function':typeof exchange==='function')&&typeof isAuthorized==='function','J7_HOST_TRANSPORT_OR_AUTHORIZATION');
  assert.match(approvalSHA,/^[a-f0-9]{64}$/,'J7_HOST_APPROVAL_DIGEST');
  const approval=readApproval({approvalBytes:checkedFile(approvalFile,approvalSHA),directory,bindingSHA,
    requiredScope:https?.scope??scope,hostBindingSHA:https&&inspectJ7HttpsHost(candidate,https.proxyPort).hostBindingSHA});
  const {plan}=buildJ7ProviderCandidate();
  const applicationKeys=Object.fromEntries(plan.cases.map(({id})=>{
    const hex=sha256(JSON.stringify([approval.run,bindingSHA,id]));
    return [id,hex.slice(0,8)+'-'+hex.slice(8,12)+'-5'+hex.slice(13,16)+'-8'+hex.slice(17,20)+'-'+hex.slice(20,32)];
  }));
  let activeIntent;
  let journal;
  let checkpoint;
  function record(kind,data){
    journal.record(kind,data);
    const sha=sha256(checkedFile(journal.path));
    writeFileSync(checkpoint,JSON.stringify({run:approval.run,kind,sha})+'\n');
    fsyncSync(checkpoint);
    return sha;
  }
  if(https)exchange=createJ7HttpsExchange({plan,project,...https,
    claim:()=>activeIntent,
    record:observation=>record('provider-http',observation),
    recordDiagnostic:observation=>record('provider-transport',observation),
  });
  // The protected, digest-bound directory and run fix the only journal name.
  // Opening it is exclusive. The claim remains on every terminal path.
  journal=openJ6BJournal(directory,approval.run);
  const checkpointPath=join(directory,approval.run+'-checkpoints.jsonl');
  let relay,closed=false,journalSHA;
  try{
    checkpoint=openSync(checkpointPath,'ax',0o600);
    const parent=openSync(directory,'r');
    try{fsyncSync(parent);}finally{closeSync(parent);}
    record('provider-host-start',{approvalSHA,bindingSHA,expiresAt:approval.expiresAt,
      ...(https?{applicationKeys,hostBindingSHA:approval.hostBindingSHA}:{})});
    relay=createJ7ProviderRelay({...candidate,project,exchange,
      authorizeDispatch:context=>Date.now()<approval.expiresAt&&isAuthorized(context)===true,
      record(event){
        if(https&&event.state==='dispatching'){
          activeIntent={...event,clientRequestId:randomUUID()};
        }
        const trace=activeIntent?{clientRequestId:activeIntent.clientRequestId,
          applicationKey:applicationKeys[event.caseId]??null}:{};
        record('provider-exchange',{...event,...trace});
        if(event.state!=='dispatching')activeIntent=undefined;
      },
    });
  }catch(error){
    if(checkpoint!==undefined)closeSync(checkpoint);
    journal.close();
    throw error;
  }
  return {
    path:journal.path,checkpointPath,
    ...(https?{applicationKeys:Object.freeze(applicationKeys)}:{}),
    verifyModel:relay.verifyModel,
    fetch:relay.fetch,
    usage:relay.usage,
    close(){
      if(closed)return journalSHA;
      relay.freeze();
      const usage=relay.usage();
      assert.equal(usage.active,false,'J7_HOST_EXCHANGE_NOT_QUIESCENT');
      closed=true;
      try{journalSHA=record('provider-host-stop',{usage});}
      finally{
        try{closeSync(checkpoint);}finally{journal.close();}
      }
      return journalSHA;
    },
  };
}

export function readJ7ProviderJournal(directory,run,externallyCapturedSHA){
  assert.match(run,runPattern,'J7_HOST_RUN');
  const path=join(directory,run+'-scene.jsonl');
  assert.match(externallyCapturedSHA??'',/^[a-f0-9]{64}$/,'J7_HOST_EXPECTED_JOURNAL_DIGEST');
  const lines=readJ6BEvidence(path,run,externallyCapturedSHA);
  assert.equal(lines[0].kind,'provider-host-start','J7_HOST_JOURNAL_START');
  const closed=lines.at(-1).kind==='provider-host-stop';
  const records=new Map(),responses=new Map(),transport=new Map();
  const applicationKeys=lines[0].data.applicationKeys;
  for(const {kind,data} of lines.slice(1,closed?-1:undefined)){
    if(kind==='provider-http'){
      assert.ok(applicationKeys&&[...records.values()].some(row=>
        row.clientRequestId===data.clientRequestId&&row.state==='dispatching')&&
        !responses.has(data.clientRequestId),'J7_HOST_UNBOUND_HTTP');
      responses.set(data.clientRequestId,data);
      continue;
    }
    if(kind==='provider-transport'){
      const dispatched=[...records.values()].find(row=>row.clientRequestId===data.clientRequestId);
      assert.ok(applicationKeys&&dispatched?.state==='dispatching'&&
        dispatched.kind===data.kind&&dispatched.caseId===data.caseId,'J7_HOST_UNBOUND_TRANSPORT');
      const trace=transport.get(data.clientRequestId);
      assert.ok(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(data.startedAt),'J7_HOST_TRANSPORT_START_TIME');
      if(data.event==='start'){
        assert.equal(trace,undefined,'J7_HOST_DUPLICATE_TRANSPORT_START');
        transport.set(data.clientRequestId,{start:data});
      }else{
        assert.ok(data.event==='finish'&&trace&&!trace.finish&&
          data.startedAt===trace.start.startedAt&&/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(data.endedAt)&&
          Number.isSafeInteger(data.elapsedMs)&&data.elapsedMs>=0&&
          ['accepted','failed'].includes(data.outcome),'J7_HOST_BAD_TRANSPORT_FINISH');
        trace.finish=data;
      }
      continue;
    }
    assert.equal(kind,'provider-exchange','J7_HOST_JOURNAL_EVENT');
    if(applicationKeys){
      assert.match(data.clientRequestId,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
      assert.equal(data.applicationKey,applicationKeys[data.caseId]??null);
    }
    const key=data.kind+':'+data.attempt;
    const prior=records.get(key);
    if(data.state==='dispatching'){
      assert.ok(!prior,'J7_HOST_DUPLICATE_DISPATCH');
      records.set(key,data);
      continue;
    }
    assert.ok(prior?.state==='dispatching'&&prior.caseId===data.caseId&&
      prior.reserveNanoUsd===data.reserveNanoUsd&&prior.clientRequestId===data.clientRequestId&&
      ['verified','UNKNOWN'].includes(data.state)&&
      (!applicationKeys||data.state!=='verified'||responses.get(data.clientRequestId)?.status===200),
    'J7_HOST_UNBOUND_SETTLEMENT');
    records.set(key,data);
  }
  const intents=[...records.values()].map(row=>row.state==='dispatching'?{...row,state:'UNKNOWN'}:row);
  return {bindingSHA:lines[0].data.bindingSHA,closed,
    ...(applicationKeys?{applicationKeys,http:[...responses.values()],hostBindingSHA:lines[0].data.hostBindingSHA}:{}),
    ...(transport.size?{transport:[...transport.values()],incompleteTransport:
      [...transport.values()].filter(trace=>!trace.finish).map(trace=>trace.start.clientRequestId)}:{}),
    reservedNanoUsd:intents.reduce((sum,row)=>sum+row.reserveNanoUsd,0),
    unresolved:intents.filter(row=>row.state==='UNKNOWN')};
}
