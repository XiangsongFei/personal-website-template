import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {createJ4SourceFiles} from './source-files.mjs';
import {archiveClosedJ4Source} from './source-archive.mjs';
import {restoreClosedJ4Archive} from './restore-archive.mjs';
import {readJ4RecoveryCatalog} from './catalog-recovery.mjs';
import {verifyJ4SourceFiles} from '../../tests/fixtures/j4-source-files.mjs';
import {verifyJ4SourcePreviewBrowser} from '../../tests/fixtures/j4-source-preview.mjs';
import {withJ3Browser} from '../j3/browser-flow.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {verifyRestoredSourceReads} from '../../tests/fixtures/j4-restored-source-files.mjs';
import {issuer} from '../j1-a/sql.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {acceptancePlan,createAcceptanceMeter} from '../j3-j4/plan.mjs';
import {j4CloseWindow} from './close-window.mjs';
import {createJ4Foundation} from './source-foundation.mjs';
import {createJ4SourceQualification} from './source-qualification.mjs';
import {runtime} from '../../tests/runtime.mjs';


export async function runJ4NativeSequence({
  run,runId,siteKeys,config,tools,stock,artifact,browser,restoreRun,sourceFileRun,privateText,
  runInputs,signal,record=()=>{},
}){
  const evidence={};
  const windows=acceptancePlan('J4').windows;
  let normalDeadline;
  function openNormal(minutes){
    signal?.throwIfAborted();
    normalDeadline=performance.now()+minutes*60_000;
  }
  const meter=createAcceptanceMeter('J4',{checkNormal(){
    signal?.throwIfAborted();
    assert.ok(performance.now()<normalDeadline,'J4_NORMAL_WINDOW_EXPIRED');
  }});
  const sourceCloseWindow=j4CloseWindow(windows.sourceCloseMinutes);
  function freezeSource(){
    sourceCloseWindow.start();
    meter.freeze();
  }
  openNormal(windows.setupMinutes);
  const foundation=createJ4Foundation({run,config,inputs:{binding:{tools}},stock,take:meter.take,save:witness=>persist({sourceFoundation:witness}),
    interrupted:()=>signal?.aborted===true});
  let authority,worker,gateway,installed,complete,files,verifiedFiles,restoreOwners,archive,archiveReady=false,retired=false,filesClosed=false;
  const credentials=new Map();
  function persist(change){
    record(change);
    Object.assign(evidence,change);
  }
  try{
    persist({sourceStarted:true});
    installed=await foundation.install();
    openNormal(windows.businessMinutes);
    authority=createJ4SourceQualification({run,foundation:installed,tools,siteKeys,take:meter.take,freeze:freezeSource,
      persist,signal,runInputs});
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
    await assert.rejects(authority.qualify(runId),/J4_SOURCE_QUALIFICATION_PHASE/);
    if(sourceFileRun){
      async function readHttp(requestOrigin,path,{headers}){
        assert.equal(requestOrigin,origin);
        const res=await dispatch(path,{headers});
        return {status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())};
      }
      files=createJ4SourceFiles({run,runId,foundation:installed,qualification:complete,auth,publicKey,take:meter.take,
        freeze:freezeSource,persist,readHttp,signal,credentialFor:actor=>{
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
        privateText,onSavedPreview,runInputs});
    }
  }finally{
    freezeSource();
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
        const sourceClose=sourceCloseWindow.finish();
        persist({sourceClosed:stop,sourceCloseWindow:sourceClose});
        assert.equal(stop.verified,true);
        assert.ok(sourceClose.withinLimit,'J4_SOURCE_CLOSE_WINDOW_EXCEEDED');
        if(restoreRun&&archiveReady){
          openNormal(windows.restoreMinutes);
          await verifyRestoredArchive({run,archive,runId,owners:restoreOwners,oldToken:complete.ownerTokens[0],
            config,tools,stock,meter:meter.startRestore(),persist,browser,artifact,runInputs,signal,minutes:windows.restoreCloseMinutes});
        }
      }finally{
        try{archive?.dispose();}
        finally{
          persist({qualification:complete?'COMMITTED_ORIGINAL_KEYS':'STOP',
            consumed:meter.snapshot(),stopped:stop?.verified===true});
        }
      }
    }
  }
  assert.equal(existsSync(installed.target.root),false);
  assert.ok(await portClosed(19442));
  assert.ok(await portClosed(19443));
  return evidence;
}

async function verifyRestoredArchive({run,archive,runId,owners,oldToken,config,tools,stock,meter,persist,browser,artifact,runInputs,signal,minutes}){
  const foundation=createJ4Foundation({run,label:'restore',config,inputs:{binding:{tools}},stock,take:meter.take,save:witness=>persist({restoreFoundation:witness}),
    interrupted:()=>signal?.aborted===true});
  const restoreCloseWindow=j4CloseWindow(minutes);
  const beginSafetyClose=()=>{restoreCloseWindow.start();meter.freeze();};
  let bound,verified=false;
  try{
    persist({restoreStarted:true});
    bound=await foundation.install();
    const sites=owners.map(owner=>owner.siteId);
    const {restored,files}=await restoreClosedJ4Archive({run,foundation:bound,archive,nativeRun:runId,
      sites,take:meter.take,persist});
    assert.deepEqual(restored.history,archive.source.history);
    assert.deepEqual(files,archive.files);
    persist({restoredCatalog:restored,restoredBytes:{count:files.manifest.length,sha256:files.sha256}});
    await verifyRestoredSourceReads({run,foundation:bound,source:archive.source,restored,files,owners,oldToken,
      tools,stock,artifact,meter,persist,browser,runInputs,beginSafetyClose});
    meter.take({sql:1});
    const after=JSON.parse(bound.target.queryDatabase(bound.database,readJ4RecoveryCatalog({run,label:'restore',
      identity:bound.identity,nativeRun:runId,sites})));
    assert.deepEqual(after,restored,'J4_RESTORED_RUNTIME_CHANGED_FILE_STATE');
    persist({restoredCatalogUnchanged:true});
    verified=true;
  }finally{
    beginSafetyClose();
    const closed=await foundation.close(verified);
    const restoreClose=restoreCloseWindow.finish();
    persist({restoreClosed:{...closed,budget:meter.snapshot()},restoreCloseWindow:restoreClose});
    assert.ok(closed.verified,'J4_RESTORE_FOUNDATION_CLEANUP');
    assert.ok(restoreClose.withinLimit,'J4_RESTORE_CLOSE_WINDOW_EXCEEDED');
  }
  assert.equal(existsSync(bound.target.root),false);
}
