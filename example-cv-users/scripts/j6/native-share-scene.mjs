import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {retainJ2RecoveryAI} from '../j2/joint-ai-hold.mjs';
import {retainJ2RecoveryOutbox} from '../j2/joint-outbox-hold.mjs';
import {tokenHits} from '../s411-share/response-audit.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {issuer,literal} from '../j1-a/sql.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {createJ6CSourceFiles} from '../j4/source-files.mjs';
import {createJ6ASourceQualification,j6aSourcePostgrestFunctions} from '../j4/source-qualification.mjs';
import {j5SceneFiles} from '../j5/scene-inputs.mjs';
import {createJ6AFoundation,installJ6ReleaseQualification,installJ6ShareQualification} from './native-foundation.mjs';
import {j6ShareWindowSql} from './native-share-window.mjs';
import {bindJ6NativeShareTransport} from './native-share-transport.mjs';
import {openJ6CRecipientBrowsers} from './native-share-browser.mjs';
import {bindJ6NativeShareObservation} from './native-share-observation.mjs';
import {proveJ6ShareWithdrawal} from './share-withdrawal-evidence.mjs';
import {createShareToken,ownerSharePath,recipientPdfPath,shareFingerprint,tokenDigest} from '../../lib/pdf-share/contract.ts';
import {openJ6NativePublicIngress} from './native-public-addresses.mjs';
import {bindJ6ReleaseOwnerReads,openJ6AnonymousProjection} from './native-release-reads.mjs';
import {bindJ6NativeReleaseWrites} from './native-release-writes.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from './native-target.mjs';
import {j6ReleaseWindowSql} from './release-window.mjs';
import {originalWriteObservationSql} from '../s49/write-journal.mjs';
import {captureNativeMediaRelease} from '../../tests/fixtures/j6-native-media-publication.mjs';
import {j5PublishedOwnerFixture} from '../../tests/fixtures/j5-published-owner.mjs';
import {runtime} from '../../tests/runtime.mjs';

export async function runJ6CNativeScene({run,tools,stock,candidateBase,artifact='dist',browserBinding,evidenceDirectory,safariDownloadDirectory,charge,freeze,record,meter,signal,recoverySource}){
  assert.match(run,/^j6-c-[a-f0-9]{16}$/,'J6_C_SCENE_RUN');
  assert.equal(typeof record,'function','J6_C_SCENE_EVIDENCE');
  if(recoverySource){
    assert.ok(!browserBinding&&typeof recoverySource.onClosed==='function','J2_C2_JOINT_SOURCE_ADAPTER');
  }
  const pinned=j6NativeTarget(run);
  assert.ok(!existsSync(pinned.root),'J6_C_SCENE_TARGET_EXISTS');
  for(const port of [pinned.authPort,pinned.workerPort,pinned.storagePort])assert.ok(await portClosed(port),'J6_C_SCENE_PORT');
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')};
  signal?.throwIfAborted();
  const source=createJ6AFoundation({run,config,tools,stock,charge,signal,recoverySource:Boolean(recoverySource),record:row=>record('foundation',row)});
  let verified=false;
  let installed,siteIds,restored;
  let qualification,release,share,sql,worker,files,anonymous,ingress,shareTransport,releaseWrites,ownerReads,recipientBrowsers,recoveryAi;
  try{
    installed=await source.install();
    assert.equal(installed.pins.at(-1)?.name,recoverySource?'02-closed-public-media-lease.sql':'01-closed-public-release.sql');
    sql=statement=>{charge({sql:1});return installed.target.queryDatabase(pinned.database,statement).trim();};
    const inputs=j6aSourceInputs(run);
    assert.deepEqual(Object.keys(inputs.accounts),['alice','bob','worker','pdf-reader']);
    const fixture=j5PublishedOwnerFixture({run,identity:installed.identity,
      sql:statement=>installed.target.queryDatabase(pinned.database,statement),
      charge,persist:event=>record('draft',event),releasePreparation:true});
    fixture.install();
    qualification=createJ6ASourceQualification({run,foundation:installed,tools,siteKeys:inputs.siteKeys,
      take:charge,freeze,persist:row=>record('qualification',row),signal,runInputs:inputs,postgrestFunctions:j6aSourcePostgrestFunctions+1+Number(Boolean(recoverySource)),
      recoverySource:Boolean(recoverySource),
      developmentBaseline:true,deferHistory:true});
    const {auth,accounts,publicKey}=await qualification.start();
    await assert.rejects(()=>auth.loginMediaReader(),/J6_C_MEDIA_LOGIN_SCOPE/);
    const origin=pinned.workerOrigin,headers={};
    worker=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRIVATE_ASSETS_MODE:'candidate',
      USERS_PDF_SHARE_MODE:'candidate',USERS_INTRODUCTION_MODE:'synthetic',USERS_J6_OWNER_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate',
      ...(recoverySource?{USERS_AI_MODE:'mock-wire'}:{})},
    outboundService:request=>auth.fromWorker(request),
    serviceBindings:{USERS_PRIVATE_ASSETS:request=>files?.handle(request)??new Response(null,{status:403}),
      USERS_INTRODUCTION_RPC:request=>ownerReads?.(request)??new Response(null,{status:403}),
      USERS_J6_OWNER_RPC:request=>releaseWrites?.fetch(request)??new Response(null,{status:403}),
      USERS_J6_PUBLIC_RELEASE:request=>anonymous?.fetch(request)??new Response(null,{status:404}),
      USERS_PDF_SHARE_OWNER:request=>shareTransport?.owner(request)??new Response(null,{status:404}),
      USERS_PDF_SHARE_READER:request=>shareTransport?.reader(request)??new Response(null,{status:404}),
      ...(recoverySource?{USERS_AI_ADMISSION:request=>{
        charge({binding:1});
        return recoveryAi?.admission(request)??new Response(null,{status:403});
      },USERS_AI_PROVIDER_REHEARSAL:request=>recoveryAi?.provider(request)??new Response(null,{status:403})}:{})}},artifact);
    const dispatch=(path,options)=>{charge({worker:1});return worker.dispatchFetch(origin+path,{redirect:'manual',...options});};
    for(const slot of ['alice','bob']){
      const {email,password}=accounts[slot];
      const response=await dispatch('/api/account/login',{method:'POST',
        headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
      assert.equal(response.status,200,'J6_C_FIXTURE_OWNER_LOGIN');
      await response.body?.cancel();
      const cookie=response.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
        .map(value=>value.split(';',1)[0]).join('; ');
      const shell=await dispatch('/dashboard/files',{method:'HEAD',headers:{cookie}});
      assert.equal(shell.status,200);
      const scope=shell.headers.get('x-workspace-draft-scope');
      assert.match(scope,/^[a-f0-9]{64}$/);
      headers[slot]={cookie,'x-workspace-draft-scope':scope};
    }
    const qualified=await qualification.qualify(inputs.sourceRunId);
    const {pdfReader,owners,observation}=qualified;
    siteIds=owners.map(owner=>owner.siteId);
    assert.equal(pdfReader.uid,inputs.accounts['pdf-reader'].uid);
    assert.ok(owners.every(owner=>owner.sid!==pdfReader.sid&&owner.uid!==pdfReader.uid));
    assert.equal(observation.liveSessions,4);
    const reader=JSON.parse(sql(`BEGIN READ ONLY;
      SELECT json_build_object(
        'session',EXISTS(SELECT FROM auth.sessions WHERE (user_id,id)=(${literal(pdfReader.uid)},${literal(pdfReader.sid)})),
        'withoutGrant',NOT EXISTS(SELECT FROM site_private.business_session_grants WHERE auth_user_id=${literal(pdfReader.uid)}),
        'leaseRPCClosed',NOT has_function_privilege('authenticated',
          'site_api.s411_share_owner(text,text,text)','EXECUTE'));
      ROLLBACK;`));
    assert.deepEqual(reader,{session:true,withoutGrant:true,leaseRPCClosed:true});
    const evidence={};
    files=createJ6CSourceFiles({run,foundation:installed,qualification:qualified,runId:inputs.sourceRunId,auth,publicKey,
      take:charge,freeze,signal,persist:row=>{record('file',row);Object.assign(evidence,row);},
      credentialFor:actor=>headers[owners.find(owner=>owner.uid===actor.uid)?.slot],
      async readHttp(requestOrigin,path,{headers}){
        assert.equal(requestOrigin,origin);
        const response=await dispatch(path,{headers});
        return {status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())};
      }});
    const sample=(await j5SceneFiles()).find(row=>row.kind==='pdf-en');
    const requestId=j6aSceneId(run,'file/upload/pdf-en');
    await files.open();
    files.beginCase();
    let pdf;
    try{
      const response=await dispatch('/api/files/upload',{method:'POST',headers:{...headers.alice,origin,
        'Content-Type':'application/pdf','x-asset-kind':'pdf-en','x-request-id':requestId,'x-asset-name':sample.name},body:sample.bytes});
      const result=await response.json();
      assert.equal(response.status,200,'J6_C_NATIVE_UPLOAD');
      assert.deepEqual(result,{assetId:result.assetId,requestId,state:'ready'});
      const original=evidence.writeIntents.at(-1);
      assert.equal(original.state,'ready');
      const persisted=JSON.parse(sql('BEGIN READ ONLY;\n'+originalWriteObservationSql(original)+'\nROLLBACK;'));
      assert.equal(persisted.assetId,result.assetId);
      assert.equal(persisted.sha256,sha256(sample.bytes));
      pdf=persisted;
      const bytes=await dispatch('/api/files/'+result.assetId+'/content',{headers:headers.alice});
      assert.equal(bytes.status,200);
      assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),Buffer.from(sample.bytes));
      files.beginCase();
      const referenceId=j6aSceneId(run,'file/reference/pdf-en');
      const reference=await dispatch('/api/files/reference',{method:'POST',headers:{...headers.alice,origin,'Content-Type':'application/json'},
        body:JSON.stringify({requestId:referenceId,slot:'pdf-en',assetId:pdf.assetId,expectedRevision:0})});
      assert.equal(reference.status,200);
      assert.deepEqual(await reference.json(),{requestId:referenceId,assetId:pdf.assetId,state:'ready',revision:1});
      assert.deepEqual(JSON.parse(sql('BEGIN READ ONLY;\n'+originalWriteObservationSql(evidence.writeIntents.at(-1))+'\nROLLBACK;')),
        {assetId:pdf.assetId,revision:1});
    }catch(error){
      await files.reconcile(error);
      throw error;
    }
    await files.retireForWorkspace();
    const version=await captureNativeMediaRelease({run,identity:installed.identity,qualified,source:qualification,fixture,photo:pdf,slot:'pdf-en',sql,take:charge,record,populateRecovery:Boolean(recoverySource)});
    installJ6ReleaseQualification({run,foundation:installed,charge,record:()=>{}});
    installJ6ShareQualification({run,foundation:installed,charge,record:row=>record('qualification-sql',row)});
    await qualification.reloadJ6Release();
    release=j6ReleaseWindowSql({run,identity:installed.identity},qualified);
    const owner={...owners[0],token:qualified.ownerTokens[0]};
    const siteId=owner.siteId;
    share=j6ShareWindowSql({run,identity:installed.identity},{owner,reader:pdfReader});
    assert.equal(sql(share.observeClosed),'t');
    assert.throws(()=>sql(share.open),/J1_A_NATIVE_PSQL/);
    charge({publicationGrants:2});
    sql(release.open);
    anonymous=await openJ6AnonymousProjection({run,foundation:installed,postgrest:tools.rest,addresses:release.addresses,take:charge,signal});
    const principals=owners.map((member,i)=>({...member,token:qualified.ownerTokens[i]}));
    ownerReads=bindJ6ReleaseOwnerReads({run,socketPath:qualified.socketPath,jwk:publicKey,take:charge,owners:principals});
    ingress=await openJ6NativePublicIngress({run,identity:installed.identity,owners:release.addresses,observe:sql,root:pinned.root,
      take:()=>charge({tls:1}),record:()=>{},dispatch(url,options){charge({worker:1});return worker.dispatchFetch(url,options);}});
    const commands=[{action:'publish',publicationRevision:0,sourceVersionId:version},
      {action:'withdraw',publicationRevision:1,sourceVersionId:null}].map(command=>
      ({...command,requestId:j6aSceneId(run,'release/'+command.action)}));
    releaseWrites=bindJ6NativeReleaseWrites({run,socketPath:qualified.socketPath,jwk:publicKey,take:charge,
      record:event=>record('release-write',event),owners:principals,plan:commands.map(command=>({siteId,command})),
      reconcile({requestId,siteId,uid,sid,revision},receipt){
        charge({keyReads:1});
        return sql(`BEGIN READ ONLY;
          SELECT EXISTS(SELECT FROM site_private.operation_requests r JOIN site_private.publication_outbox o ON (o.site_id,o.operation_id)=(r.site_id,r.id)
            WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id,r.payload_digest,o.publication_revision)=
              (${[siteId,uid,sid,requestId,receipt.digest].map(literal).join(',')},${revision+1}) AND r.state='succeeded');
          ROLLBACK;`)==='t';
      }});
    const submitRelease=async command=>{
      const send=async(path)=>{
        const response=await dispatch(path,{method:'POST',headers:{...headers.alice,origin,'Content-Type':'application/json'},
          body:JSON.stringify({siteId,...command})});
        const body=await response.json();
        assert.equal(response.status,200,'J6_C_RELEASE_'+command.action+'_'+response.status+'_'+body.code);
        return body;
      };
      const result=await send('/api/sites/publication/releases');
      if(!recoverySource)assert.deepEqual(await send('/api/sites/publication/releases/receipt'),result);
      return result.receipt.pointer;
    };
    const [aliceHost,bobHost]=release.addresses.map(row=>row.hostname);
    const published=await submitRelease(commands[0]);
    assert.equal(published.revision,1);
    const publiclyVisible=await ingress.read(aliceHost);
    assert.equal(publiclyVisible.status,200);
    assert.deepEqual((await publiclyVisible.json()).files,[],'J6_C_PRIVATE_PDF_NOT_PUBLIC');
    assert.equal((await ingress.read(bobHost)).status,404);
    charge({shareGrants:1});
    sql(share.open);
    const stockReader=await files.openPublicRead();
    shareTransport=bindJ6NativeShareTransport({run,socketPath:qualified.socketPath,stock:stockReader,owner,reader:pdfReader,
      jwk:publicKey,publishableKey:auth.publishableKey,postgresLog:sql("SELECT pg_current_logfile('jsonlog');"),take:charge,record});
    const catalog=await dispatch(ownerSharePath,{headers:headers.alice});
    assert.equal(catalog.status,200,'J6_C_SHARE_CATALOG_'+catalog.status);
    const available=await catalog.json();
    assert.ok(available.assets.some(file=>file.id===pdf.assetId&&file.version===pdf.nativeVersion));
    const foreign=await dispatch(ownerSharePath,{headers:headers.bob});
    assert.equal(foreign.status,403);
    await foreign.body?.cancel();
    const token=createShareToken(),expiresToken=createShareToken();
    const shareTokens=new Set([token,expiresToken]);
    assert.equal(shareTokens.size,2);
    let directShareResponses=0;
    async function shareRequest(path,options){
      const response=await dispatch(path,options);
      const body=Buffer.from(await response.clone().arrayBuffer());
      assert.equal(tokenHits(Buffer.from(JSON.stringify([...response.headers])),shareTokens)+tokenHits(body,shareTokens),0,
        'J6_C_DIRECT_SHARE_TOKEN_LEAK');
      directShareResponses++;
      return response;
    }
    const sendShare=async(command,{verifyReceipt=true}={})=>{
      const submit=async(path,body)=>{
        const reply=await shareRequest(path,{method:'POST',headers:{...headers.alice,origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
        assert.equal(reply.status,200,'J6_C_SHARE_'+command.action+'_'+reply.status);
        return reply.json();
      };
      charge({[command.action==='create'?'shareCreates':'shareRevokes']:1});
      record('share-original',{key:command.key,state:'dispatching',action:command.action});
      const response=await submit(ownerSharePath,command);
      assert.equal(response.state,'committed');
      const fingerprint=await shareFingerprint(command);
      if(verifyReceipt&&!recoverySource)assert.deepEqual(await submit(ownerSharePath+'/receipt',{key:command.key,fingerprint}),response);
      charge({keyReads:1});
      assert.equal(sql(`BEGIN READ ONLY;
        SELECT EXISTS(SELECT FROM site_private.pdf_share_receipts WHERE
          (site_id,request_id,owner_uid,owner_sid,fingerprint,action)=
            (${[siteId,command.key,owner.uid,owner.sid,fingerprint,command.action].map(literal).join(',')}));
        ROLLBACK;`),'t','J6_C_SHARE_ORIGINAL_UNVERIFIED');
      record('share-original',{key:command.key,state:'persisted',action:command.action});
      return response.share;
    };
    const created=await sendShare({action:'create',key:j6aSceneId(run,'share/create'),
      assetId:pdf.assetId,version:pdf.nativeVersion,digest:await tokenDigest(token),expiry:{minutes:2},memo:''});
    assert.deepEqual([created.id,created.version],[pdf.assetId,pdf.nativeVersion]);
    assert.equal(Date.parse(created.expiresAt)-Date.parse(created.createdAt),120_000);
    const expiryId=j6aSceneId(run,'share/expire');
    const natural=(method)=>shareRequest(recipientPdfPath,{method,headers:{Authorization:'Bearer '+expiresToken}});
    let expiring;
    if(!recoverySource){
      expiring=await sendShare({action:'create',key:expiryId,assetId:pdf.assetId,version:pdf.nativeVersion,
        digest:await tokenDigest(expiresToken),expiry:{minutes:1},memo:''},{verifyReceipt:false});
      assert.deepEqual([expiring.id,expiring.version],[pdf.assetId,pdf.nativeVersion]);
      assert.notEqual(expiring.shareId,created.shareId);
      assert.equal(Date.parse(expiring.expiresAt)-Date.parse(expiring.createdAt),60_000);
      const initial=await natural('HEAD');
      assert.equal(initial.status,200,'J6_C_EXPIRING_LINK_INITIAL');
      assert.equal((await initial.arrayBuffer()).byteLength,0);
    }
    if(browserBinding){
      recipientBrowsers=await openJ6CRecipientBrowsers({root:pinned.root,origin,auth,worker,evidence:evidenceDirectory,
        browserBinding,safariDownloadDirectory,token,expiresToken,file:{kind:'pdf-en',name:created.name,sha256:pdf.sha256,bytes:sample.bytes},
        take:charge,record,signal});
      await recipientBrowsers.receive('chrome');
    }
    const observe=bindJ6NativeShareObservation({run,identity:installed.identity,port:pinned.postgresSocketPort,take:charge,
      query:statement=>installed.target.queryDatabase(pinned.database,statement)});
    await proveJ6ShareWithdrawal({siteId,shareId:created.shareId,assetId:pdf.assetId,nativeVersion:pdf.nativeVersion,
      expectedBytes:Buffer.from(sample.bytes),withdrawKey:commands[1].requestId,revokeKey:j6aSceneId(run,'share/revoke')},{
      observe,
      async withdraw({requestId,publicationRevision}){
        assert.deepEqual([requestId,publicationRevision],[commands[1].requestId,commands[1].publicationRevision]);
        return {requestId,...await submitRelease(commands[1])};
      },
      async revoke({requestId,shareId}){
        let revoked;
        const revoke=async()=>{revoked=await sendShare({action:'revoke',key:requestId,shareId});};
        if(recipientBrowsers)await recipientBrowsers.receive('safari',{revoke});
        else await revoke();
        return {requestId,shareId,revokedAt:revoked.revokedAt};
      },
      recipient({method,headers}){return shareRequest(recipientPdfPath,{method,headers:{...headers,Authorization:'Bearer '+token}});},
      record:value=>record('joint-proof',value),
    });
    if(expiring){
      const deadline=JSON.parse(sql(`BEGIN READ ONLY;
        SELECT json_build_object('waitMs',greatest(0,ceil(extract(epoch FROM expires_at-clock_timestamp())*1000)),
          'unrevoked',revoked_at IS NULL) FROM site_private.pdf_shares WHERE site_id=${literal(siteId)}
          AND id=${literal(expiring.shareId)};
        ROLLBACK;`));
      assert.ok(deadline.unrevoked&&Number.isInteger(deadline.waitMs)&&deadline.waitMs>=0&&deadline.waitMs<=60_000);
      await wait(deadline.waitMs+40,undefined,{signal});
      const expired=await natural('GET');
      assert.equal(expired.status,410,'J6_C_NATURAL_EXPIRY');
      assert.match(expired.headers.get('cache-control'),/\bno-store\b/);
      assert.equal((await expired.arrayBuffer()).byteLength,0);
      const witness=JSON.parse(sql(`BEGIN READ ONLY;
        SELECT json_build_object('expired',expires_at<=clock_timestamp(),'unrevoked',revoked_at IS NULL)
          FROM site_private.pdf_shares WHERE site_id=${literal(siteId)} AND id=${literal(expiring.shareId)};
        ROLLBACK;`));
      assert.deepEqual(witness,{expired:true,unrevoked:true});
      record('natural-expiry',{requestId:expiryId,shareId:expiring.shareId,initialHTTP:200,finalHTTP:410,bytes:0,...witness});
    }
    assert.equal((await ingress.read(aliceHost)).status,404);
    record('direct-share-audit',{tokensChecked:shareTokens.size,complete:directShareResponses,matches:0});
    await recipientBrowsers?.audit();
    if(recoverySource){
      await retainJ2RecoveryOutbox({run,identity:installed.identity,siteId,root:pinned.root,sql,take:charge,record,
        callAsRole:(statement,role)=>installed.target.queryDatabase(pinned.database,statement,role).trim()});
      shareTransport.close();
      shareTransport=undefined;
      sql(share.close);
      assert.equal(sql(share.observeClosed),'t');
      share=undefined;
      sql(release.close);
      assert.equal(sql(release.observeClosed),'t');
      release=undefined;
      await retainJ2RecoveryAI({run,installed,qualified,take:charge,sql,record,signal,
        bind:service=>{recoveryAi=service;},send:(path,json)=>dispatch(path,{method:'POST',
          headers:{...headers.alice,origin,'Content-Type':'application/json'},body:JSON.stringify(json)})});
    }
    signal?.throwIfAborted();
    verified=true;
  }finally{
    freeze();
    const errors=[];
    const checks=[()=>recipientBrowsers?.close(),()=>ingress?.close(),()=>anonymous?.close(),()=>shareTransport?.close(),()=>files?.close(),
      ()=>{if(share){sql(share.close);assert.equal(sql(share.observeClosed),'t');}},
      ()=>{if(release){sql(release.close);assert.equal(sql(release.observeClosed),'t');}},
      ()=>recipientBrowsers?undefined:worker?.dispose(),async()=>{
        if(qualification){
          const retired=await qualification.close();
          assert.deepEqual([retired.sessions,retired.refreshTokens,retired.grants,retired.clients],[0,0,0,0]);
        }
      }];
    for(const check of checks){try{await check();}catch(error){errors.push(error);}}
    if(recoverySource&&verified&&errors.length===0){
      try{restored=await recoverySource.onClosed({run,installed,siteIds,signal});}
      catch(error){errors.push(error);}
    }
    const remove=verified&&errors.length===0;
    const cleanup=await source.close(remove);
    assert.equal(cleanup.verified,true,'J6_C_NATIVE_FOUNDATION_RETIREMENT');
    if(remove)assert.ok(!existsSync(pinned.root),'J6_C_NATIVE_FOUNDATION_SURVIVED');
    if(meter)record('usage',{usage:meter.snapshot(),fault:meter.fault()});
    record('retirement',{verified:errors.length===0&&cleanup.verified,removed:!existsSync(pinned.root),foundation:cleanup,
      failures:errors.map(error=>/^J2_C2_[A-Z0-9_]+$/.test(error.message)?error.message:error.code??error.name)});
    if(errors.length)throw new AggregateError(errors,'J6_C_NATIVE_RETIREMENT');
  }
  return restored;
}
