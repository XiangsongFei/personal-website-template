import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {issuer,literal,project} from '../../scripts/j1-a/sql.mjs';
import {portClosed,unixRpc} from '../../scripts/j1-a/target.mjs';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {j4RecoveryFence} from '../../scripts/j4/catalog-recovery.mjs';
import {createJ4RestoreAssetService} from '../../scripts/j4/restore-asset-service.mjs';
import {createJ4RestoreIdentity} from '../../scripts/j4/restore-identity.mjs';
import {prepareJ4RestoreRead} from '../../scripts/j4/restore-read.mjs';
import {createJ4RestoreStorage} from '../../scripts/j4/restore-storage.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {runtime} from '../runtime.mjs';
import {verifyJ4BrowserFiles} from './j4-browser-files.mjs';

function fixtureGrantSql({run,identity,owners,generation}){
  // This grant fixture is bound to fresh native restore sessions and kept behind
  // the closed business gates. Its only subscriber is the restore read policy.
  const rows=owners.map(owner=>'('+[owner.uid,owner.sid,owner.siteId,owner.grantId,owner.proofId]
    .map(value=>literal(value)+'::uuid').join(',')+')').join(',');
  const digest=literal(sha256(JSON.stringify({run,identity,owners:owners.map(({uid,sid,siteId})=>({uid,sid,siteId}))})));
  return `BEGIN; ${j4RecoveryFence({run,label:'restore',identity})}
    SELECT pg_advisory_xact_lock(3303,5);
    CREATE TEMP TABLE restore_fixture_owners(uid uuid,sid uuid,site_id uuid,grant_id uuid,proof_id uuid) ON COMMIT DROP;
    INSERT INTO pg_temp.restore_fixture_owners VALUES ${rows};
    DO $scope$ BEGIN
      IF EXISTS(SELECT FROM site_private.business_runtime WHERE enabled OR proof_verifier_ready)
        OR EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE enabled)
        OR EXISTS(SELECT FROM site_private.text_publication_runtime WHERE write_enabled OR public_read_enabled OR outbox_enabled)
        OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
        OR EXISTS(SELECT FROM site_private.business_session_grants WHERE revoked_at IS NULL)
        OR EXISTS(SELECT FROM site_private.proof_generations WHERE revoked_at IS NULL)
        OR (SELECT count(*) FROM auth.sessions)<>2
        OR (SELECT count(*) FROM pg_temp.restore_fixture_owners q
          JOIN auth.sessions s ON (s.user_id,s.id)=(q.uid,q.sid)
          JOIN site_private.user_security_state u ON u.auth_user_id=q.uid AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none'
          JOIN site_data.sites a ON (a.id,a.owner_auth_user_id)=(q.site_id,q.uid)
          JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(q.site_id,q.uid) AND m.role='owner' AND m.state='active'
          WHERE NOT EXISTS(SELECT FROM site_private.s49_run_owners old WHERE old.owner_sid=q.sid OR old.grant_id=q.grant_id))<>2
      THEN RAISE EXCEPTION 'J4_RESTORE_FIXTURE_GRANT_SCOPE' USING ERRCODE='42501'; END IF;
    END $scope$;
    INSERT INTO site_private.proof_generations(key_id,not_before,sign_until,verify_until)
      VALUES(${literal(generation)},now()-interval '1 second',now()+interval '115 seconds',now()+interval '120 seconds');
    INSERT INTO site_private.business_session_grants(id,auth_user_id,auth_session_id,security_epoch,purpose,
      issued_at,last_renewed_at,expires_at,absolute_expires_at,issuer_version)
      SELECT q.grant_id,q.uid,q.sid,u.security_epoch,'business',now(),now(),now()+interval '115 seconds',now()+interval '120 seconds',
        ${literal('r3-ticket-v1:'+generation)} FROM pg_temp.restore_fixture_owners q JOIN site_private.user_security_state u ON u.auth_user_id=q.uid;
    INSERT INTO site_private.grant_proofs(proof_id,project_ref,auth_user_id,auth_session_id,action,security_epoch,request_digest,
      issued_at,expires_at,consumed_at,key_id,proof_fingerprint,grant_result)
      SELECT q.proof_id,${literal(project)},q.uid,q.sid,'issue',u.security_epoch,${digest},now(),now()+interval '30 seconds',now(),
        ${literal(generation)},${digest},jsonb_build_object('grant_id',q.grant_id,'status','active')
        FROM pg_temp.restore_fixture_owners q JOIN site_private.user_security_state u ON u.auth_user_id=q.uid;
    COMMIT;`;
}

export async function verifyRestoredSourceReads({run,foundation,source,restored,files,owners,oldToken,tools,stock,artifact,meter,persist,browser,runInputs,beginSafetyClose=meter.freeze}){
  const {target,identity,database}=foundation;
  const take=meter.take;
  const sql=(input,change=false)=>{
    take({sql:1,...(change?{safetyMutations:1}:{})});
    return target.queryDatabase(database,input).trim();
  };
  const service=createJ4RestoreIdentity({run,identity,target,tools,owners,take});
  const generation='native-'+run+'-restore';
  const origin='https://localhost:19441';
  let window,storage,adapter,worker,gateway;
  const captured=new Map(),responses=[];
  try{
    const jwks=await service.start();
    storage=createJ4RestoreStorage({run,identity,target,stock,jwks,take,preparedStage:foundation.stage});
    const info=await storage.start();
    worker=runtime({bindings:{
      USERS_MODE:'isolated',USERS_PROJECT_REF:project,USERS_SUPABASE_URL:new URL(issuer).origin,
      USERS_PUBLISHABLE_KEY:service.publishableKey,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
      USERS_PRIVATE_ASSETS_MODE:'candidate',
    },serviceBindings:{USERS_PRIVATE_ASSETS:request=>adapter?.handle(request)??new Response(null,{status:503})},
    async outboundService(request){
      const reply=await service.fromWorker(request);
      if(reply.ok&&request.url.endsWith('/token?grant_type=password')){
        const value=await reply.clone().json();
        captured.set(value.user.email,value.access_token);
      }
      return reply;
    }},artifact);
    async function dispatch(path,options={}){
      take({worker:1});
      return worker.dispatchFetch(origin+path,{redirect:'manual',...options});
    }
    const qualified=[];
    for(const owner of owners){
      const response=await dispatch('/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},
        body:JSON.stringify({email:owner.email,password:owner.password})});
      assert.equal(response.status,200,'J4_RESTORED_SOURCE_LOGIN');
      const cookie=response.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
        .map(value=>value.split(';',1)[0]).join('; ');
      assert.ok(cookie);
      await response.body?.cancel();
      const shell=await dispatch('/dashboard/files',{method:'HEAD',headers:{cookie}});
      assert.equal(shell.status,200,'J4_RESTORED_SOURCE_DASHBOARD');
      const scope=shell.headers.get(workspaceScopeHeader);
      assert.match(scope,/^[a-f0-9]{64}$/);
      const session=service.session(owner.email);
      assert.equal(session.uid,owner.uid);
      assert.notEqual(session.sid,owner.sourceSid);
      const fixed=runInputs?.restoreGrants[owner.slot];
      if(runInputs)assert.ok(fixed,'J4_RESTORE_BOUND_GRANT');
      const {grantId,proofId}=fixed??{grantId:randomUUID(),proofId:randomUUID()};
      qualified.push({uid:owner.uid,sid:session.sid,siteId:owner.siteId,grantId,proofId,generation,
        headers:{cookie,[workspaceScopeHeader]:scope}});
    }
    window=prepareJ4RestoreRead({run,source,restore:restored,bytes:files,owners:qualified,expiresAt:Math.floor(Date.now()/1000)+105});
    take({grants:2,generations:1,nativeWrites:2});
    sql(fixtureGrantSql({run,identity,owners:qualified,generation}));
    sql(window.open);
    await service.startCatalog();
    adapter=createJ4RestoreAssetService({binding:{profile:'J4',run,targets:{restore:{root:target.root,ports:{storage:19443}}}},
      window,auth:service.auth,publishableKey:service.publishableKey,take,record:row=>responses.push(row),...info});
    const [alice,bob]=qualified;
    async function catalog(headers,status=200){
      const response=await dispatch('/api/files',{headers});
      assert.equal(response.status,status,'J4_RESTORED_SOURCE_CATALOG');
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      return response.json();
    }
    const aliceCatalog=await catalog(alice.headers),bobCatalog=await catalog(bob.headers);
    assert.equal(aliceCatalog.siteId,alice.siteId);
    assert.equal(bobCatalog.siteId,bob.siteId);
    assert.equal(aliceCatalog.revision,7);
    assert.deepEqual(aliceCatalog.capabilities,{png:false,pdf:false,reference:false});
    assert.deepEqual(bobCatalog.files,[]);
    assert.deepEqual(bobCatalog.references,{});
    assert.equal(aliceCatalog.files.length,files.manifest.length);
    const current=new Map();
    for(const {siteId,slot,assetId} of restored.history)if(siteId===alice.siteId)current.set(slot,assetId);
    assert.deepEqual(aliceCatalog.references,Object.fromEntries([...current].filter(([,assetId])=>assetId!==null)));
    for(const file of files.manifest){
      const path='/api/files/'+file.assetId+'/content';
      const response=await dispatch(path,{headers:alice.headers});
      assert.equal(response.status,200,'J4_RESTORED_SOURCE_CONTENT '+file.kind);
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      assert.equal(response.headers.get('content-type'),file.mime);
      const bytes=Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.length,file.size);
      assert.equal(sha256(bytes),file.sha256);
      assert.equal(responses.at(-1).nativeVersion,file.nativeVersion);
    }
    assert.equal(responses.length,6);
    const direct=responses.slice();
    if(browser){
      const traffic=[];
      assert.ok(await portClosed(19441),'J4_RESTORED_SOURCE_BROWSER_PORT');
      gateway=await openS49UsersWorker({root:target.root,auth:service,listenPort:19441,makeRuntime:()=>worker,
        budget:{http(){}},recordHttp:row=>traffic.push(row),
        dispatch(request,forward){
          assert.ok(['GET','HEAD'].includes(request.method),'J4_RESTORED_SOURCE_BROWSER_READ_ONLY');
          const path=request.url.pathname;
          assert.ok(!path.startsWith('/api/')||path==='/api/files'||/^\/api\/files\/[a-f0-9-]+\/content$/.test(path),
            'J4_RESTORED_SOURCE_BROWSER_SCOPE');
          take({worker:1});
          return forward();
        }});
      await verifyBrowserArchive({browser,root:target.root,gateway,alice,bob,aliceCatalog,files,traffic,responses,persist});
    }
    const first='/api/files/'+files.manifest[0].assetId+'/content';
    const cross=await dispatch(first,{headers:bob.headers});
    assert.equal(cross.status,404);
    await cross.body?.cancel();
    const update=await dispatch('/api/files/reference',{method:'POST',headers:{...alice.headers,origin,'content-type':'application/json'},body:JSON.stringify({requestId:randomUUID(),slot:'avatar',assetId:null,expectedRevision:7})});
    assert.equal(update.status,404);
    await update.body?.cancel();
    take({rpc:1});
    const old=await unixRpc(target.restSocket,'j4_restored_catalog',{},oldToken);
    assert.equal(old.status,401,'J4_RESTORED_SOURCE_OLD_TOKEN');
    const fence=j4RecoveryFence({run,label:'restore',identity});
    sql(`BEGIN; ${fence}
      UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
      WHERE id=${literal(bob.grantId)}::uuid AND auth_session_id=${literal(bob.sid)}::uuid;
      COMMIT;`);
    assert.equal((await service.auth.getUser(captured.get(owners[1].email))).data.user.id,bob.uid);
    await catalog(bob.headers,403);
    assert.equal((await catalog(alice.headers)).files.length,6);
    const expiredSid=literal(alice.sid)+'::uuid';
    const aliceUid=literal(alice.uid)+'::uuid';
    sql(`BEGIN; ${fence}
      UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE (id,user_id)=(${expiredSid},${aliceUid});
      COMMIT;`);
    const expiry=JSON.parse(sql(`BEGIN READ ONLY; ${fence}
      SELECT json_build_object('sessionExpired',EXISTS(SELECT FROM auth.sessions WHERE (id,user_id)=(${expiredSid},${aliceUid})
        AND not_after<clock_timestamp()),'grantActive',EXISTS(SELECT FROM site_private.business_session_grants
        WHERE id=${literal(alice.grantId)}::uuid AND auth_session_id=${expiredSid} AND revoked_at IS NULL AND expires_at>clock_timestamp()));
      ROLLBACK;`));
    assert.deepEqual(expiry,{sessionExpired:true,grantActive:true});
    take({rpc:1});
    const expiredRpc=await unixRpc(target.restSocket,'j4_restored_catalog',{},captured.get(owners[0].email));
    assert.equal(expiredRpc.status,403,'J4_RESTORED_SOURCE_SESSION_EXPIRED');
    const expired=await dispatch('/api/files',{headers:alice.headers});
    assert.ok([401,403].includes(expired.status),'J4_RESTORED_SOURCE_WORKER_SESSION_EXPIRED');
    await expired.body?.cancel();
    assert.equal(new Set(responses.map(response=>response.requestId)).size,responses.length);
    persist({restoredNativeReads:{fileReads:direct,oldSourceToken:old.status,crossSite:cross.status,writeClosed:update.status,
      revokedWithLiveSession:403,expiredWithLiveGrant:{...expiry,worker:expired.status,postgrest:expiredRpc.status},catalogRevision:aliceCatalog.revision,readWindowWitness:window.witness,sqlSHA:window.sqlSHA}});
  }finally{
    beginSafetyClose();
    captured.clear();
    try{
      adapter?.close();
      if(gateway)assert.ok(await gateway.close(),'J4_RESTORED_SOURCE_BROWSER_GATEWAY_CLOSED');
      else await worker?.dispose();
      assert.equal(adapter?.pending()??0,0);
    }finally{
      try{
        if(window){
          sql(window.close,true);
          const closed=JSON.parse(sql(window.observeClosed));
          assert.deepEqual(closed,{writeGatesClosed:true,activeGrants:0,activeGenerations:0,ticketsRemoved:true,
            policyRemoved:true,legacyPolicyRestored:true,functionRemoved:true,runtimeAclRemoved:true});
          persist({restoredReadClosed:closed});
        }
      }finally{
        try{
          if(storage)persist({restoredStorageClosed:await storage.close()});
        }finally{persist({restoredIdentityClosed:await service.close()});}
      }
    }
  }
}

async function verifyBrowserArchive({browser,root,gateway,alice,bob,aliceCatalog,files,traffic,responses,persist}){
  const {evidence,tools}=browser;
  const entries=aliceCatalog.files.map(asset=>{
    const file=files.manifest.find(entry=>entry.assetId===asset.id);
    const bytes=readFileSync(join(root,'objects',file.relative));
    assert.equal(sha256(bytes),file.sha256);
    return {...asset,bytes,file};
  });
  for(const kind of ['chrome','safari']){
    const nativeStart=responses.length,httpStart=traffic.length;
    const proof=await withJ3Browser({kind,origin:gateway.origin,evidence,root,tools,port:19444,
      expectLocalDownloadPrompt:kind==='safari'&&Boolean(browser.safariDownloadDirectory)},client=>
      verifyJ4BrowserFiles({browser:client,kind,entries,alice,bob,downloads:[],references:aliceCatalog.references,
        safariDownloadDirectory:kind==='safari'?browser.safariDownloadDirectory:undefined}));
    const requests=traffic.slice(httpStart);
    const content=requests.filter(row=>row.route==='file_content');
    const catalogs=requests.filter(row=>row.route==='file_catalog');
    const native=responses.slice(nativeStart);
    assert.equal(native.length,content.length,'J4_RESTORED_SOURCE_BROWSER_MATCHED_CONTENT');
    assert.equal(catalogs.length,3,'J4_RESTORED_SOURCE_BROWSER_CATALOG_COUNT');
    assert.ok([...content,...catalogs].every(row=>row.status===200&&row.noStore));
    assert.ok(requests.every(row=>row.route!=='local_failure'));
    assert.deepEqual(new Set(native.map(row=>row.assetId)),new Set(entries.map(row=>row.id)));
    for(const row of native){
      const file=entries.find(entry=>entry.id===row.assetId).file;
      assert.deepEqual([row.nativeVersion,row.sha256,row.size],[file.nativeVersion,file.sha256,file.size]);
    }
    const pdfCount=entries.filter(row=>row.kind.startsWith('pdf')).length;
    const systemCount=kind==='safari'&&browser.safariDownloadDirectory?pdfCount:0;
    assert.equal(proof.downloads.filter(row=>row.method==='native-Safari-system-file').length,systemCount);
    assert.equal(proof.downloads.length,pdfCount+systemCount);
    const evidenceRow={kind,...proof,catalogs,content,native};
    writeFileSync(join(evidence,kind+'-same-source.json'),JSON.stringify(evidenceRow,null,2)+'\n',{flag:'wx',mode:0o600});
    persist({restoredBrowser:evidenceRow});
  }
}
