import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {aiPath,parseAiCommand} from '../../lib/ai/contract.ts';
import {aiFingerprint} from '../../lib/ai/fingerprint.ts';
import {emptyFacts} from '../../lib/ai/mock.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {checkedFile,nativeBinaries,sha256} from '../j1-a/inputs.mjs';
import {issuer,literal} from '../j1-a/sql.mjs';
import {portClosed,unixRpc} from '../j1-a/target.mjs';
import {applyInstallPlan,loadInstallPlan} from '../j2/install-plan.mjs';
import {nativeInstallDriver} from '../j2/native.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {j4InstallSHA} from '../j4/source-foundation.mjs';
import {createJ5SourceQualification,j5SourcePostgrestFunctions} from '../j4/source-qualification.mjs';
import {j5CatalogFence,j5NativeTarget,j5SceneId,j5SourceInputs} from '../j5/native-target.mjs';
import {openJ5SceneJournal} from '../j5/rpc-journal.mjs';
import {createJ5SceneMeter} from '../j5/scene-budget.mjs';
import {runtime} from '../../tests/runtime.mjs';
import {bindJ7NativeAdmission,j7AdmissionWindow} from './native-admission.mjs';
import {buildJ7ProviderCandidate} from './provider-candidate.mjs';
import {createJ7ProviderRehearsal} from './provider-rehearsal.mjs';

export async function runJ7NativeLedgerScene({run,priorConfig,candidateBase,evidenceDirectory,artifact,signal}){
  assert.match(run,/^j7-[a-f0-9]{16}$/);
  const target=j5NativeTarget(run),inputs=j5SourceInputs(run);
  assert.ok(!existsSync(target.root),'J7_NATIVE_TARGET_EXISTS');
  for(const port of [target.workerPort,target.authPort,target.storagePort]){
    assert.ok(await portClosed(port),'J7_NATIVE_PORT');
  }
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,tool])=>[id,tool.path])));
  assert.deepEqual(tools,binding.tools,'J7_NATIVE_TOOLCHAIN');
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha,'J7_NATIVE_STORAGE');
  const plan=loadInstallPlan({text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')});
  assert.equal(plan.sha256,j4InstallSHA);
  const meter=createJ5SceneMeter({signal});
  const journal=openJ5SceneJournal({directory:evidenceDirectory,run});
  const record=journal.record,take=meter.take;
  const driver=nativeInstallDriver({run,inputs:{binding:{tools}},stock,j5Target:true,takeJ5:take,
    save:row=>record('foundation',row),interrupted:()=>signal?.aborted===true});
  let qualification,window,worker,sql,verified=false;
  let cleanup;
  try{
    driver.start();
    await applyInstallPlan(plan,driver,{j5Target:true});
    const foundation=driver.closedFoundation();
    sql=statement=>{
      take({sql:1});
      return foundation.target.queryDatabase(foundation.database,statement).trim();
    };
    const fence=j5CatalogFence({run,identity:foundation.identity});
    const observation=body=>JSON.parse(sql('BEGIN READ ONLY;\n'+fence+'\n'+body+'\nROLLBACK;'));
    // The already-installed frozen S4.12 candidate is part of the closed foundation.
    const before=observation(`SELECT json_build_object('enabled',enabled,
      'receipts',(SELECT count(*) FROM site_private.s412_ai_receipts),
      'acl',has_function_privilege('authenticated','site_api.s412_ai_admission(text,jsonb)','EXECUTE'))
      FROM site_private.s412_ai_runtime WHERE singleton;`);
    assert.deepEqual(before,{enabled:false,receipts:0,acl:false});
    record('workspace',{aiFoundation:before,manifestSHA:plan.sha256});
    // Foundation bootstrap checks the closed history catalog. Install only the
    // prerequisite closed runtime and leave history RPCs unavailable.
    const prerequisites=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql',
      '03-closed-method-pairs-service.sql','04-closed-site-version-capture.sql','05-closed-private-site-restore.sql',
      '06-closed-private-workspace.sql'];
    for(const name of prerequisites){
      const bytes=readFileSync(new URL('../../supabase/candidates/j5/'+name,import.meta.url));
      take({sql:1});
      foundation.target.queryDatabase(foundation.database,bytes.toString('utf8'),'supabase_admin',{'ecv.j5_target':'j5-closed-local-candidate'});
      record('foundation',{name,sha256:sha256(bytes)});
    }
    qualification=createJ5SourceQualification({run,foundation,tools,siteKeys:inputs.siteKeys,runInputs:inputs,
      postgrestFunctions:j5SourcePostgrestFunctions,deferHistory:true,take,freeze:meter.freeze,
      signal,persist:row=>record('qualification',row)});
    const {auth,accounts}=await qualification.start();
    const providerPlan=buildJ7ProviderCandidate();
    const provider=createJ7ProviderRehearsal({planSHA:providerPlan.sha256,record:row=>record('workspace',{provider:row})});
    let admission;
    const origin=target.workerOrigin;
    worker=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_AI_MODE:'mock-wire'},
      outboundService:request=>auth.fromWorker(request),
      serviceBindings:{USERS_AI_ADMISSION:request=>admission?.(request)??new Response(null,{status:503}),
        USERS_AI_PROVIDER_REHEARSAL:provider.fetch}},artifact);
    const dispatch=(path,init)=>{take({worker:1});return worker.dispatchFetch(origin+path,{redirect:'manual',...init});};
    const actorHeaders={};
    for(const slot of ['alice','bob']){
      const {email,password}=accounts[slot];
      const login=await dispatch('/api/account/login',{method:'POST',
        headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password})});
      assert.equal(login.status,200,'J7_NATIVE_LOGIN_'+login.status);
      await login.body?.cancel();
      const cookie=login.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
        .map(value=>value.split(';',1)[0]).join('; ');
      const head=await dispatch('/dashboard/ai',{method:'HEAD',headers:{cookie}});
      assert.equal(head.status,200,'J7_NATIVE_SCOPE_STATUS_'+head.status);
      const scope=head.headers.get(workspaceScopeHeader);
      assert.match(scope,/^[a-f0-9]{64}$/);
      actorHeaders[slot]={origin,cookie,'content-type':'application/json',[workspaceScopeHeader]:scope};
    }
    const qualified=await qualification.qualify(inputs.sourceRunId);
    window=j7AdmissionWindow({run,identity:foundation.identity},qualified);
    assert.equal(sql(window.verify),'t','J7_NATIVE_CLOSED');
    const {owners,ownerTokens,socketPath}=qualified;
    const rawReceipt=async (slot,requestId,fingerprint)=>{
      take({rpc:1,keyReads:1});
      return unixRpc(socketPath,'s412_ai_admission',{action:'receipt',args:{requestId,fingerprint}},
        ownerTokens[slot],'site_api',signal);
    };
    const closed=await rawReceipt(0,j5SceneId(run,'ai/closed'),'0'.repeat(64));
    assert.deepEqual([closed.status,closed.body.code],[403,'42501']);
    admission=bindJ7NativeAdmission({run,qualification:qualified,take,signal,record:row=>record('workspace',{rpc:row})});
    sql(window.open);
    const send=(slot,path,body,headers=actorHeaders[slot])=>dispatch(path,{method:'POST',headers,body:JSON.stringify(body)});
    const suite=JSON.parse(readFileSync(new URL('../../tests/fixtures/s412-eval-v3.json',import.meta.url)));
    const ledger=key=>observation(`SELECT coalesce((SELECT json_build_object(
      'siteId',site_id,'uid',uid,'sid',sid,'state',state,'fingerprint',fingerprint,'units',units)
      FROM site_private.s412_ai_receipts WHERE request_id=${literal(key)}),'null'::json);`);
    const reconciled=[];
    for(const [index,row] of providerPlan.plan.cases.entries()){
      const {id,mode,section,source,target}=row;
      const {text,facts}=suite.cases.find(item=>item.id===id);
      const requestId=j5SceneId(run,'ai/'+id);
      const command={mode,section,source,target,binding:null,requestId,
        ...(mode==='generate'?{facts:{...emptyFacts(),...facts}}:{text})};
      const alice=index<2,slot=alice?'alice':'bob',owner=owners[alice?0:1];
      const fingerprint=await aiFingerprint(parseAiCommand(command));
      const original={requestId,fingerprint};
      record('workspace',{original:{...original,state:'dispatching',slot}});
      const response=await send(slot,aiPath,command);
      assert.equal(response.status,200,'J7_NATIVE_SUGGEST_'+response.status);
      assert.match(response.headers.get('cache-control'),/\bno-store\b/);
      const result=await response.json();
      assert.deepEqual([result.state,result.synthetic,result.requestId],['ready',true,requestId]);
      const fromWorker=await send(slot,aiPath+'/receipt',original);
      assert.equal(fromWorker.status,200,'J7_NATIVE_RECEIPT_'+fromWorker.status);
      assert.deepEqual(await fromWorker.json(),{requestId,state:'complete'});
      take({keyReads:1});
      const independent=ledger(requestId);
      assert.deepEqual(independent,{siteId:owner.siteId,uid:owner.uid,sid:owner.sid,state:'complete',fingerprint,units:576});
      const replay=await send(slot,aiPath,command);
      assert.equal(replay.status,409,'J7_NATIVE_REPLAY_'+replay.status);
      await replay.body?.cancel();
      record('workspace',{original:{requestId,slot,state:'persisted',units:independent.units}});
      reconciled.push(requestId);
    }
    const summary=provider.usage();
    assert.deepEqual(summary.counts,providerPlan.plan.maxRequests);
    assert.equal(summary.externalCalls,0);
    const moved=await rawReceipt(1,reconciled[0],'0'.repeat(64));
    assert.deepEqual([moved.status,moved.body.state],[200,'unknown']);
    const denied=await send('alice',aiPath+'/receipt',{requestId:reconciled[0],fingerprint:'0'.repeat(64)},
      {...actorHeaders.alice,[workspaceScopeHeader]:actorHeaders.bob[workspaceScopeHeader]});
    assert.equal(denied.status,409);
    await denied.body?.cancel();
    assert.deepEqual(observation(`SELECT json_build_object(
      'ai',(SELECT count(*) FROM site_private.s412_ai_receipts WHERE state='complete'),
      'text',(SELECT count(*) FROM site_private.resume_text_receipts),
      'publish',(SELECT count(*) FROM site_private.publication_outbox),
      'files',(SELECT count(*) FROM site_private.s49_file_receipts));`),{ai:4,text:0,publish:0,files:0});
    record('workspace',{verified:true,reconciled,provider:summary});
    signal?.throwIfAborted();
    verified=true;
  }finally{
    meter.freeze();
    const errors=[];
    for(const retire of [()=>worker?.dispose(),()=>{
      if(window){sql(window.close);assert.equal(sql(window.verify),'t','J7_NATIVE_REVOKED');}
    },()=>qualification?.close()]){
      try{await retire();}catch(error){errors.push(error);}
    }
    try{
      cleanup=await driver.close(verified&&errors.length===0);
      record('usage',meter.snapshot());
      record('retirement',{verified:cleanup.verified&&errors.length===0,removed:!existsSync(target.root),foundation:cleanup,
        errors:errors.map(error=>error.code??error.name)});
    }finally{journal.close();}
    assert.ok(cleanup.verified&&errors.length===0,'J7_NATIVE_RETIREMENT');
  }
  return {evidence:journal.path,usage:meter.snapshot(),cleanup};
}
