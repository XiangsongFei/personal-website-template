import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {appendFileSync,existsSync,lstatSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {createJ4SourceFiles} from '../scripts/j4/source-files.mjs';
import {archiveClosedJ4Source} from '../scripts/j4/source-archive.mjs';
import {restoreClosedJ4Archive} from '../scripts/j4/restore-archive.mjs';
import {readJ4RecoveryCatalog} from '../scripts/j4/catalog-recovery.mjs';
import {recoveryTools} from '../scripts/j2/native-recovery.mjs';
import {verifyJ4SourceFiles} from './fixtures/j4-source-files.mjs';
import {verifyJ4SourcePreviewBrowser} from './fixtures/j4-source-preview.mjs';
import {withJ3Browser} from '../scripts/j3/browser-flow.mjs';
import {openS49UsersWorker} from '../scripts/s49/users-worker.mjs';
import {savedPreviewPath} from '../lib/editor/saved-preview.ts';
import {verifyRestoredSourceReads} from './fixtures/j4-restored-source-files.mjs';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {portClosed} from '../scripts/j1-a/target.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createAcceptanceMeter} from '../scripts/j3-j4/plan.mjs';
import {browserInputs} from '../scripts/j3-j4/browser-inputs.mjs';
import {createJ4Foundation} from '../scripts/j4/source-foundation.mjs';
import {createJ4SourceQualification,j4SourceQualificationSql,observeJ4SourceOriginalKeys} from '../scripts/j4/source-qualification.mjs';
import {runtime} from './runtime.mjs';

const restoreRun=process.env.J4_TEST_SOURCE_RESTORE==='1';
const privateText=process.env.J4_TEST_SOURCE_PREVIEW==='1';
const sourceFileRun=restoreRun||privateText||process.env.J4_TEST_SOURCE_FILES==='1';
const requested=sourceFileRun||process.env.J4_TEST_SOURCE_QUALIFICATION==='1';
const configPath=process.env.J3_TEST_PG_TOOLS;
const artifact=process.env.J3_REHEARSAL_DIST;
const journal=process.env.J4_TEST_SOURCE_QUALIFICATION_JOURNAL;
const browserEvidence=process.env.J4_TEST_RESTORE_BROWSER_EVIDENCE;

function browserConfig(){
  if(!browserEvidence)return;
  assert.ok((restoreRun||privateText)&&process.env.J4_TEST_RESTORE_PLAYWRIGHT,'J4_SAME_SOURCE_BROWSER_BINDING');
  const dir=lstatSync(browserEvidence);
  assert.ok(dir.isDirectory()&&dir.uid===process.getuid()&&!(dir.mode&0o077)&&realpathSync(browserEvidence)===browserEvidence,
    'J4_SAME_SOURCE_PRIVATE_BROWSER_EVIDENCE');
  assert.deepEqual(readdirSync(browserEvidence),[],'J4_SAME_SOURCE_BROWSER_DESTINATION');
  return {evidence:browserEvidence,tools:browserInputs(process.env.J4_TEST_RESTORE_PLAYWRIGHT)};
}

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

test(restoreRun?'J4 restores the catalog, bytes and history from the same native upload run':
  sourceFileRun?'J4 native source seals six file versions and preserves their independent receipts':
  'J4 native source creates two scoped sites and grants through live Worker, GoTrue and PostgREST',
  {skip:!requested||process.platform!=='darwin',timeout:restoreRun?280000:150000},async testCase=>{
    assert.ok(configPath&&artifact,'J4_SOURCE_QUALIFICATION_TEST_INPUTS');
    const browser=browserConfig();
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const native=nativeBinaries(config.tools);
    const tools=sourceFileRun?{...native,...recoveryTools(native.psql)}:native;
    const stock=stockStorageInputs(config.storageSource);
    const meter=createAcceptanceMeter('J4');
    const run='j4-'+randomBytes(8).toString('hex');
    const runId=randomUUID();
    const siteKeys={alice:randomUUID(),bob:randomUUID()};
    const evidence={};
    if(journal)writeFileSync(journal,'',{flag:'wx',mode:0o600});
    const foundation=createJ4Foundation({run,config,inputs:{binding:{tools}},stock,take:meter.take,save(){}});
    let authority,worker,gateway,installed,complete,files,verifiedFiles,restoreOwners,archive,archiveReady=false,retired=false,filesClosed=false;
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
        ...(privateText?{USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic',
          USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private'}:{}),
      },outboundService:request=>auth.fromWorker(request),
      ...(sourceFileRun?{serviceBindings:{USERS_PRIVATE_ASSETS:request=>files?.handle(request)??new Response(null,{status:403}),
        ...(privateText?{USERS_INTRODUCTION_RPC:request=>files?.handleText(request)??new Response(null,{status:403}),
          USERS_RESUME_TEXT_RPC:request=>files?.handleText(request)??new Response(null,{status:403})}:{})}}:{})},artifact);
      const dispatch=(path,options={})=>{
        const write=options.method==='POST'&&/^\/api\/(files\/(upload|reference)|sites\/resume-text\/save)$/.test(path);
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
      if(restoreRun)restoreOwners=complete.owners.map(owner=>({...accounts[owner.slot],siteId:owner.siteId,sourceSid:owner.sid}));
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
        const onSavedPreview=privateText&&browser?async model=>{
          const previewHttp=[];
          assert.ok(await portClosed(19441),'J4_SOURCE_PREVIEW_BROWSER_PORT');
          gateway=await openS49UsersWorker({root:installed.target.root,auth,listenPort:19441,makeRuntime:()=>worker,
            budget:{http(){}},recordHttp(){},
            async dispatch({url,method},forward){
              assert.ok(['GET','HEAD'].includes(method),'J4_SOURCE_PREVIEW_BROWSER_NO_WRITES');
              meter.take({worker:1});
              const res=await forward();
              if(url.pathname===savedPreviewPath)previewHttp.push({method,status:res.status,cache:res.headers.get('cache-control')});
              return res;
            }});
          for(const kind of ['chrome','safari']){
            const start=files.witnessedReads().length,httpStart=previewHttp.length;
            const proof=await withJ3Browser({kind,origin:gateway.origin,evidence:browser.evidence,root:installed.target.root,
              tools:browser.tools,port:19444},client=>verifyJ4SourcePreviewBrowser({browser:client,
              actor:{headers:credentials.get('alice')},...model}));
            const native=files.witnessedReads().slice(start).filter(row=>row.objectKey.includes('/'+model.assetId+'/'));
            assert.ok(native.length>=2&&native.every(row=>row.nativeVersion===model.version),'J4_SOURCE_PREVIEW_BROWSER_VERSION');
            const http=previewHttp.slice(httpStart);
            assert.deepEqual(http,[{method:'GET',status:200,cache:'private, no-store'},{method:'HEAD',status:200,cache:'private, no-store'}]);
            persist({sourcePreviewBrowser:{kind,...proof,http,native:native.map(({nativeVersion,requestId})=>({nativeVersion,requestId}))}});
          }
        }:undefined;
        verifiedFiles=await verifyJ4SourceFiles({files,dispatch,credentials,foundation:installed,run,complete,evidence,meter,persist,
          privateText,onSavedPreview});
      }
    }finally{
      meter.freeze();
      try{
        try{await files?.close();}
        finally{
          try{
            if(gateway)assert.ok(await gateway.close(),'J4_SOURCE_PREVIEW_BROWSER_GATEWAY_CLOSED');
            else await worker?.dispose();
          }
          finally{
            if(authority){await authority.close();retired=true;}
          }
        }
        if(files){
          const closure=files.verifyClosed();
          filesClosed=true;
          assert.equal(closure.storageServiceAccess,false);
          assert.equal(closure.rpcs,0);
          if(verifiedFiles){
            archive=await archiveClosedJ4Source({run,foundation:installed,nativeRun:runId,
              sites:complete.owners.map(owner=>owner.siteId),meter});
            const {source:catalog,proof}=archive;
            assert.equal(catalog.rows.length,verifiedFiles.uploads.length);
            for(const file of verifiedFiles.uploads){
              const archived=catalog.rows.find(row=>row.assetId===file.assetId);
              assert.ok(archived?.sourceCommit);
              for(const field of ['nativeVersion','sha256','kind','originalKey'])assert.equal(archived[field],file[field]);
            }
            assert.deepEqual(catalog.history,verifiedFiles.history);
            persist({sourceRecoveryCatalog:catalog,sourceArchive:proof});
            archiveReady=true;
          }
        }
      }finally{
        let stop;
        try{
          stop=await foundation.close(Boolean(installed)&&(!authority||retired)&&(!files||filesClosed));
          assert.equal(stop.verified,true);
          if(restoreRun&&archiveReady){
            await verifyRestoredArchive({run,archive,runId,owners:restoreOwners,oldToken:complete.ownerTokens[0],
              config,tools,stock,meter:meter.startRestore(),persist,browser});
          }
        }finally{
          try{archive?.dispose();}
          finally{
            testCase.diagnostic(JSON.stringify({qualification:complete?'COMMITTED_ORIGINAL_KEYS':'STOP',...evidence,
              consumed:meter.snapshot(),stopped:stop?.verified===true}));
          }
        }
      }
    }
    assert.equal(existsSync(installed.target.root),false);
    assert.ok(await portClosed(19442));
    assert.ok(await portClosed(19443));
  });

async function verifyRestoredArchive({run,archive,runId,owners,oldToken,config,tools,stock,meter,persist,browser}){
  const foundation=createJ4Foundation({run,label:'restore',config,inputs:{binding:{tools}},stock,take:meter.take,save(){}});
  let bound,verified=false;
  try{
    bound=await foundation.install();
    const sites=owners.map(owner=>owner.siteId);
    const {restored,files}=await restoreClosedJ4Archive({run,foundation:bound,archive,nativeRun:runId,
      sites,take:meter.take,persist});
    assert.deepEqual(restored.history,archive.source.history);
    assert.deepEqual(files,archive.files);
    persist({restoredCatalog:restored,restoredBytes:{count:files.manifest.length,sha256:files.sha256}});
    await verifyRestoredSourceReads({run,foundation:bound,source:archive.source,restored,files,owners,oldToken,
      tools,stock,artifact,meter,persist,browser});
    meter.take({sql:1});
    const after=JSON.parse(bound.target.queryDatabase(bound.database,readJ4RecoveryCatalog({run,label:'restore',
      identity:bound.identity,nativeRun:runId,sites})));
    assert.deepEqual(after,restored,'J4_RESTORED_RUNTIME_CHANGED_FILE_STATE');
    persist({restoredCatalogUnchanged:true});
    verified=true;
  }finally{
    meter.freeze();
    const closed=await foundation.close(verified);
    persist({restoreClosed:{...closed,budget:meter.snapshot()}});
    assert.ok(closed.verified,'J4_RESTORE_FOUNDATION_CLEANUP');
  }
  assert.equal(existsSync(bound.target.root),false);
}
