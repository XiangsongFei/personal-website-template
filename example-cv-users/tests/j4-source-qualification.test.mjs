import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {appendFileSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {nativeBinaries,sha256} from '../scripts/j1-a/inputs.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {nativeSealFingerprint} from '../lib/assets/verifier-control.node.mjs';
import {createJ4SourceFiles} from '../scripts/j4/source-files.mjs';
import {j4RecoveryFence,readJ4RecoveryCatalog} from '../scripts/j4/catalog-recovery.mjs';
import {originalWriteObservationSql} from '../scripts/s49/write-journal.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {portClosed} from '../scripts/j1-a/target.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createAcceptanceMeter} from '../scripts/j3-j4/plan.mjs';
import {createJ4SourceFoundation} from '../scripts/j4/source-foundation.mjs';
import {createJ4SourceQualification,j4SourceQualificationSql,observeJ4SourceOriginalKeys} from '../scripts/j4/source-qualification.mjs';
import {runtime} from './runtime.mjs';

const sourceFileRun=process.env.J4_TEST_SOURCE_FILES==='1';
const requested=sourceFileRun||process.env.J4_TEST_SOURCE_QUALIFICATION==='1';
const configPath=process.env.J3_TEST_PG_TOOLS;
const artifact=process.env.J3_REHEARSAL_DIST;
const journal=process.env.J4_TEST_SOURCE_QUALIFICATION_JOURNAL;

test('J4 source bootstrap exposes only creation and issuance on the pinned closed database',()=>{
  const run='j4-'+'a'.repeat(16),identity='1'.repeat(64);
  const sql=j4SourceQualificationSql({run,identity});
  assert.match(sql.openAuth,/NOT \(\s*EXISTS\(SELECT FROM site_private[.]business_runtime/);
  assert.match(sql.openBootstrap,/GRANT EXECUTE ON FUNCTION site_api[.]create_site\(jsonb\),site_api[.]apply_business_grant\(jsonb\)/);
  assert.doesNotMatch(sql.openBootstrap,/s49_prepare_upload|ALL FUNCTIONS|REENABLE|enabled\s*=\s*true/);
  assert.match(sql.closeIdentity,/J4_SOURCE_IDENTITY_NOT_DRAINED/);
  const owners=['alice','bob'].map(slot=>({slot,uid:randomUUID(),sid:randomUUID(),siteRequest:randomUUID(),proofId:randomUUID()}));
  const read=observeJ4SourceOriginalKeys({run,identity},{runId:randomUUID(),generation:'s49-'+'b'.repeat(20),owners});
  assert.match(read,/^BEGIN READ ONLY;/);
  assert.match(read,/pg_xact_status\(s[.]site_xid\)/);
  assert.match(read,/pg_xact_status\(s[.]register_xid\)/);
  assert.match(read,/pg_xact_status\(s[.]issue_xid\)/);
  for(const owner of owners)for(const key of ['uid','sid','siteRequest','proofId'])assert.ok(read.includes(owner[key]));
  assert.doesNotMatch(read,/\b(?:UPDATE|DELETE|INSERT|GRANT|ALTER)\b/);
});

test(sourceFileRun?'J4 native source seals one fixture PNG and reconciles its original operation keys':
  'J4 native source creates two scoped sites and grants through live Worker, GoTrue and PostgREST',
  {skip:!requested||process.platform!=='darwin',timeout:150000},async testCase=>{
    assert.ok(configPath&&artifact,'J4_SOURCE_QUALIFICATION_TEST_INPUTS');
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const tools=nativeBinaries(config.tools);
    const stock=stockStorageInputs(config.storageSource);
    const meter=createAcceptanceMeter('J4');
    const run='j4-'+randomBytes(8).toString('hex');
    const runId=randomUUID();
    const siteKeys={alice:randomUUID(),bob:randomUUID()};
    const evidence={};
    if(journal)writeFileSync(journal,'',{flag:'wx',mode:0o600});
    const foundation=createJ4SourceFoundation({run,config,inputs:{binding:{tools}},stock,take:meter.take,save(){}});
    let authority,worker,installed,complete,files,verifiedFile,retired=false,filesClosed=false;
    const credentials=new Map();
    function persist(change){
      if(journal)appendFileSync(journal,JSON.stringify(change)+'\n',{flag:'a',flush:true});
      Object.assign(evidence,change);
    }
    try{
      installed=await foundation.install();
      authority=createJ4SourceQualification({run,foundation:installed,tools,siteKeys,take:meter.take,freeze:meter.freeze,
        persist});
      const {auth,accounts,publicKey}=await authority.start();
      assert.equal(publicKey.kid,run+'-source');
      const origin='https://localhost:19441';
      worker=runtime({bindings:{
        USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_SUPABASE_URL:new URL(issuer).origin,
        USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
        ...(sourceFileRun?{USERS_PRIVATE_ASSETS_MODE:'candidate'}:{}),
      },outboundService:request=>auth.fromWorker(request),
      ...(sourceFileRun?{serviceBindings:{USERS_PRIVATE_ASSETS:request=>files?.handle(request)??new Response(null,{status:403})}}:{})},artifact);
      const dispatch=(path,options={})=>{
        const write=options.method==='POST'&&/^\/api\/files\/(upload|reference)$/.test(path);
        meter.take({worker:1,...(write?{workerWrites:1}:{})});
        return worker.dispatchFetch(origin+path,{redirect:'manual',...options});
      };
      for(const slot of ['alice','bob']){
        const {email,password}=accounts[slot];
        const login=await dispatch('/api/account/login',
          {method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password})});
        assert.equal(login.status,200,'J4_SOURCE_NATIVE_WORKER_LOGIN');
        assert.ok(login.headers.getSetCookie().some(value=>value.startsWith('__Host-ecv-users-session')));
        await login.body?.cancel();
        if(sourceFileRun){
          const cookie=login.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
            .map(value=>value.split(';',1)[0]).join('; ');
          const shell=await dispatch('/dashboard/files',{method:'HEAD',headers:{cookie}});
          assert.equal(shell.status,200);
          const scope=shell.headers.get(workspaceScopeHeader);
          assert.match(scope,/^[a-f0-9]{64}$/);
          credentials.set(slot,{cookie,[workspaceScopeHeader]:scope});
        }
      }
      complete=await authority.qualify(runId);
      assert.deepEqual(complete.owners.map(owner=>owner.siteRequest),[siteKeys.alice,siteKeys.bob]);
      assert.equal(complete.owners[0].uid,accounts.alice.uid);
      assert.equal(complete.owners[1].uid,accounts.bob.uid);
      assert.equal(complete.worker.uid,accounts.worker.uid);
      assert.notEqual(complete.owners[0].siteId,complete.owners[1].siteId);
      assert.equal(complete.observation.gatesClosed,true);
      assert.ok(complete.observation.rows.every(row=>row.originalReceipt&&row.proofBound));
      assert.equal(evidence.originals.runId,runId);
      if(journal){
        const rows=readFileSync(journal,'utf8').trim().split('\n').map(line=>JSON.parse(line));
        assert.deepEqual(rows.map(row=>Object.keys(row)[0]),['sqlSHA','originals','observed']);
        assert.equal(rows[1].originals.runId,runId);
      }
      await assert.rejects(authority.qualify(runId),/J4_SOURCE_QUALIFICATION_PHASE/);
      if(sourceFileRun){
        async function readHttp(requestOrigin,path,{headers}){
          assert.equal(requestOrigin,origin);
          const res=await dispatch(path,{headers});
          return {status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())};
        }
        files=createJ4SourceFiles({run,runId,foundation:installed,qualification:complete,auth,publicKey,take:meter.take,
          freeze:meter.freeze,persist,readHttp,credentialFor:actor=>{
            const owner=complete.owners.find(row=>['uid','sid','siteId','grantId'].every(key=>row[key]===actor[key]));
            assert.ok(owner,'J4_SOURCE_FILE_ACTOR');
            return credentials.get(owner.slot);
          }});
        verifiedFile=await verifySourcePng({files,dispatch,credentials,foundation:installed,run,complete,evidence,meter,persist});
      }
    }finally{
      meter.freeze();
      try{
        try{await files?.close();}
        finally{
          try{await worker?.dispose();}
          finally{
            if(authority){await authority.close();retired=true;}
          }
        }
        if(files){
          const closure=files.verifyClosed();
          filesClosed=true;
          assert.equal(closure.storageServiceAccess,false);
          assert.equal(closure.rpcs,0);
          if(verifiedFile){
            meter.take({sql:1});
            const catalog=JSON.parse(installed.target.queryDatabase(installed.database,readJ4RecoveryCatalog({
              run,label:'source',identity:installed.identity,nativeRun:runId,sites:complete.owners.map(owner=>owner.siteId),
            })));
            assert.equal(catalog.rows.length,1);
            assert.equal(catalog.rows[0].assetId,verifiedFile.assetId);
            assert.equal(catalog.rows[0].nativeVersion,verifiedFile.nativeVersion);
            assert.equal(catalog.rows[0].sourceCommit,true);
            persist({sourceRecoveryCatalog:catalog});
          }
        }
      }finally{
        const stop=await foundation.close(Boolean(installed)&&(!authority||retired)&&(!files||filesClosed));
        assert.equal(stop.verified,true);
        const used=meter.snapshot();
        testCase.diagnostic(JSON.stringify({qualification:complete?'COMMITTED_ORIGINAL_KEYS':'STOP',...evidence,
          consumed:{normal:{auth:used.normal.auth,worker:used.normal.worker,rpc:used.normal.rpc,sql:used.normal.sql,
            logins:used.normal.logins,grants:used.normal.grants,generations:used.normal.generations,
            nativeWrites:used.normal.nativeWrites,keyReads:used.normal.keyReads,nativeCreates:used.normal.nativeCreates},
          reserve:{sql:used.reserve.sql,safety:used.reserve.safetyMutations}},stopped:stop.verified}));
      }
    }
    assert.equal(existsSync(installed.target.root),false);
    assert.ok(await portClosed(19442));
    assert.ok(await portClosed(19443));
  });

async function verifySourcePng({files,dispatch,credentials,foundation,run,complete,evidence,meter,persist}){
  const {target,identity,database}=foundation;
  const uploadKey=randomUUID(),referenceKey=randomUUID();
  const alice=credentials.get('alice'),bob=credentials.get('bob');
  const origin='https://localhost:19441';
  const digest=sha256(fixturePng);
  let claim;
  const sql=input=>{
    meter.take({sql:1});
    return JSON.parse(target.queryDatabase(database,'BEGIN READ ONLY;\n'+
      j4RecoveryFence({run,identity,label:'source'})+
      '\n'+input+'\nROLLBACK;'));
  };
  await files.open({async beforeNativeCreate({actor,asset,lease}){
    assert.equal(asset.requestId,uploadKey);
    assert.equal(asset.sha256,digest);
    assert.equal(asset.siteId,complete.owners[0].siteId);
    assert.equal(actor.uid,complete.owners[0].uid);
    assert.equal(actor.sid,complete.owners[0].sid);
    assert.equal(evidence.writeIntents[0].intent.requestId,uploadKey);
    assert.equal(evidence.writeIntents[0].state,'in-flight');
    claim={assetId:asset.id,nativeTrace:lease.traceId,permit:asset.permitId,siteId:asset.siteId};
    persist({pendingAsset:claim});
    const denied=await dispatch('/api/files/'+asset.id+'/content',{headers:alice});
    assert.equal(denied.status,404,'J4_PENDING_ASSET_DENIED');
    assert.match(denied.headers.get('cache-control'),/no-store/);
    await denied.body?.cancel();
  }});
  files.beginCase();
  const uploaded=await dispatch('/api/files/upload',{method:'POST',headers:{...alice,origin,'content-type':'image/png',
    'x-asset-kind':'avatar','x-request-id':uploadKey,'x-asset-name':encodeURIComponent('J4 source fixture.png')},
    body:fixturePng});
  const uploadReceipt=await uploaded.json();
  assert.equal(uploaded.status,200,'J4_SOURCE_UPLOAD '+JSON.stringify(uploadReceipt));
  assert.ok(claim);
  assert.deepEqual(uploadReceipt,{assetId:claim.assetId,requestId:uploadKey,state:'ready'});
  const {assetId}=claim;
  const receipt=await dispatch('/api/files/operations/'+uploadKey,{headers:alice});
  assert.equal(receipt.status,200);
  assert.deepEqual(await receipt.json(),uploadReceipt);
  const persisted=sql(originalWriteObservationSql(evidence.writeIntents[0]));
  assert.equal(persisted.assetId,assetId);
  assert.equal(persisted.sha256,digest);
  assert.equal(persisted.createTrace,claim.nativeTrace);
  const seal=await nativeSealFingerprint({requestId:uploadKey,sha256:digest,permitId:claim.permit,size:fixturePng.length},
    {requestId:persisted.createTrace,committedXid:persisted.committedXid},
    {requestId:persisted.verifyTrace,leaseId:persisted.verifyLeaseId,nativeVersion:persisted.nativeVersion});
  assert.equal(persisted.sealProofHash,seal);
  assert.notEqual(persisted.sealProofHash,digest);
  const content=await dispatch('/api/files/'+assetId+'/content',{headers:alice});
  assert.equal(content.status,200);
  assert.equal(content.headers.get('content-type'),'image/png');
  assert.match(content.headers.get('cache-control'),/no-store/);
  assert.deepEqual(Buffer.from(await content.arrayBuffer()),fixturePng);
  const deny=await dispatch('/api/files/'+assetId+'/content',{headers:bob});
  assert.equal(deny.status,404);
  await deny.body?.cancel();
  persist({sealedUpload:{uploadReceipt,persisted,ownerBytes:fixturePng.length,pendingDenied:true,otherSiteDenied:true}});

  files.beginCase();
  const reply=await dispatch('/api/files/reference',{method:'POST',headers:{...alice,origin,'content-type':'application/json'},
    body:JSON.stringify({requestId:referenceKey,slot:'avatar',assetId,expectedRevision:0})});
  assert.equal(reply.status,200);
  // Simulate loss after the native response, before consumption of its acknowledgment.
  await reply.body?.cancel();
  const reconciled=await files.reconcile({code:'J4_FIXTURE_CLIENT_ACK_DISCARDED'});
  assert.equal(reconciled.state,'COMMITTED_ORIGINAL_KEY');
  assert.equal(reconciled.operation,'reference');
  assert.equal(reconciled.request,referenceKey);
  assert.deepEqual(reconciled.database,{assetId,revision:1});
  assert.equal(meter.snapshot().normal.nativeCreates,1);
  persist({confirmedReference:{requestId:referenceKey,...reconciled}});
  return {assetId,nativeVersion:persisted.nativeVersion};
}
