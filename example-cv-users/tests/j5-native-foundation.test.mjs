import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {nativeBinaries,safeEnv,sha256} from '../scripts/j1-a/inputs.mjs';
import {apiLogin,issuer,literal} from '../scripts/j1-a/sql.mjs';
import {assertSocketIdentity,child,stopChild,unixRpc,waitForRest} from '../scripts/j1-a/target.mjs';
import {bindJ5NativeRpc,j5NativeSignatures,j5NativeTarget,j5OriginalObservation} from '../scripts/j5/native-rpc.mjs';
import {j5SourceInputs} from '../scripts/j5/native-target.mjs';
import {createJ5SourceQualification,j5SourcePostgrestFunctions} from '../scripts/j4/source-qualification.mjs';
import {j5PrivateWindowSql} from '../scripts/j5/private-window.mjs';
import {j5CatalogFence} from '../scripts/j5/native-target.mjs';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {applyInstallPlan,loadInstallPlan} from '../scripts/j2/install-plan.mjs';
import {readJ2BusinessRecovery} from '../scripts/j2/business-recovery-observations.mjs';
import {nativeInstallDriver} from '../scripts/j2/native.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {localSocketClosed} from '../scripts/s49/native-services.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

async function verifyClosedPostgrest({run,tools,target,identity,database}){
  const sql=input=>target.queryDatabase(database,input).trim();
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk={...publicKey.export({format:'jwk'}),kid:run,alg:'ES256',use:'sig'};
  const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const owners=Array.from({length:2},()=>{
    const uid=randomUUID(),sid=randomUUID(),siteId=randomUUID();
    const payload={sub:uid,session_id:sid,iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,
      exp:Math.floor(Date.now()/1000)+60};
    const input=part({alg:'ES256',kid:run})+'.'+part(payload);
    return {uid,sid,siteId,token:input+'.'+sign('sha256',Buffer.from(input),
      {key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
  });
  let rest,socketIdentity;
  try{
    sql(`ALTER ROLE ${apiLogin} LOGIN PASSWORD NULL;`);
    rest=await child(tools.rest,target.root,[],{
      PGRST_DB_URI:target.dsn(apiLogin,database),PGRST_DB_SCHEMAS:'site_api',PGRST_DB_CONFIG:'false',
      PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:'1',PGRST_OPENAPI_MODE:'disabled',PGRST_JWT_AUD:'authenticated',
      PGRST_JWT_SECRET:JSON.stringify({keys:[jwk]}),PGRST_SERVER_UNIX_SOCKET:target.restSocket,
      PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'info',
    },'j5-closed-postgrest');
    const log=join(target.root,'j5-closed-postgrest.log');
    let loaded;
    for(let i=0;i<60&&!loaded;i++){
      assert.equal(rest.exitCode,null,'J5_CLOSED_POSTGREST_EXITED');
      loaded=readFileSync(log,'utf8').match(/Schema cache loaded \d+ Relations?[,;] \d+ Relationships?[,;] (\d+) (?:Functions?|RPCs?)/i);
      if(!loaded)await wait(100);
    }
    assert.ok(Number(loaded?.[1])>=j5NativeSignatures.length,'J5_CLOSED_POSTGREST_SCHEMA');
    socketIdentity=await waitForRest(rest,target.restSocket);
    const charges=[];
    const rpc=bindJ5NativeRpc({run,identity,socketPath:target.restSocket,owners,jwk,
      charge:cost=>charges.push(cost),record:()=>{assert.fail('closed preflight dispatched a write');},
      observe:statement=>sql(statement)==='t'});
    const [owner]=owners;
    for(const [signature,action] of j5NativeSignatures.map((name,i)=>[name,['read','read','current','receipt'][i]])){
      const path=signature.slice('site_api.'.length).split('(')[0];
      const body={target:owner.siteId,action,command:action==='receipt'?{requestId:randomUUID()}:null};
      const response=await rpc.fetch(new Request('https://users.appearance.example.invalid/rpc/'+path,{method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},body:JSON.stringify(body)}));
      assert.deepEqual([response.status,(await response.json()).code],[403,'42501'],path);
    }
    assert.equal(charges.filter(row=>row.rpc===1).length,4);
    assert.equal(charges.filter(row=>row.keyReads===1).length,1);
    assert.deepEqual(rpc.pending(),[]);
    const command={requestId:randomUUID()},original={native:'j5_owner_private_restore',requestId:command.requestId,
      siteId:owner.siteId,uid:owner.uid,sid:owner.sid,wireSHA256:sha256(JSON.stringify(command))};
    assert.equal(sql(j5OriginalObservation({run,identity},original,command)),'f');
    assert.throws(()=>sql(j5OriginalObservation({run,identity:'0'.repeat(64)},original,command)),/J1_A_NATIVE_PSQL/);
  }finally{
    try{await stopChild(rest);}
    finally{sql(`ALTER ROLE ${apiLogin} NOLOGIN PASSWORD NULL;`);}
    assert.ok(await localSocketClosed({path:target.restSocket}));
    if(socketIdentity&&existsSync(target.restSocket)){
      assertSocketIdentity(target.restSocket,socketIdentity);
      unlinkSync(target.restSocket);
    }
  }
  assert.equal(existsSync(target.restSocket),false);
  assert.equal(sql(`SELECT to_json(NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname=${literal(apiLogin)})
    AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`),'true');
}

const titles={
  j2:'J5 and J6 candidates install over the native closed foundation with ordinary ACLs closed',
  j5:'J5 dedicated native target qualifies real GoTrue sessions and confines private workspace changes',
};
for(const [profile,title] of Object.entries(titles))test(title,{
  skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:150_000,
},async t=>{
  const {binding}=JSON.parse(readFileSync(priorConfig,'utf8'));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const j5Target=profile==='j5';
  const run=(j5Target?'j5-':'j2-a-')+randomBytes(8).toString('hex');
  const entries=[];
  let root;
  const target=nativeInstallDriver({run,inputs:{binding:{tools}},stock,interrupted:()=>false,
    j5Target,
    save:changes=>{if(changes.targetRoot)root=changes.targetRoot;},
  });
  let verified=false;
  try{
    target.start();
    const plan=loadInstallPlan({text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')});
    assert.equal(plan.manifest.entries.length,29);
    await applyInstallPlan(plan,target,{j5Target});
    const foundation=j5Target?target.closedFoundation():null;
    const {socket,postgresSocketPort}=j5Target?j5NativeTarget(run):{socket:root,postgresSocketPort:55471};
    if(j5Target)assert.equal(root,j5NativeTarget(run).root);
    else assert.match(root,/^\/private\/tmp\/ecv-j2a-[A-Za-z0-9]+$/);
    assert.ok(lstatSync(join(socket,'.s.PGSQL.'+postgresSocketPort)).isSocket());
    const sql=(input,settings={})=>foundation?foundation.target.queryDatabase(foundation.database,input,'supabase_admin',settings):
      execFileSync(tools.psql.path,['-XqAt','-v','ON_ERROR_STOP=1','-w','-d','ecv_s49_r02','-U','supabase_admin',
        '-h',socket,'-p',String(postgresSocketPort)],{encoding:'utf8',cwd:root,input,stdio:['pipe','pipe','pipe'],
        env:{...safeEnv,PGOPTIONS:'-c statement_timeout=8000'+Object.entries(settings).map(([key,value])=>' -c '+key+'='+value).join('')},
        timeout:12_000});
    assert.equal(sql("SELECT current_setting('j1a.run'),inet_server_addr() IS NULL;").trim(),run+'|t');
    const j5Sql=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql','03-closed-method-pairs-service.sql',
      '04-closed-site-version-capture.sql','05-closed-private-site-restore.sql','06-closed-private-workspace.sql'];
    const j6Sql=['../j6/01-closed-public-release.sql','../j6/02-closed-public-media-lease.sql'];
    for(const file of j5Target?j5Sql:[...j5Sql,...j6Sql]){
      const input=readFileSync(new URL('../supabase/candidates/j5/'+file,import.meta.url),'utf8');
      const stage=file.startsWith('../j6/')?'j6':'j5';
      try{sql(input,{['ecv.'+stage+'_target']:stage+'-closed-local-candidate'});}
      catch(error){throw Error(file+': install failed',{cause:error});}
      entries.push({file,sha256:sha256(input)});
    }
    const observation=JSON.parse(sql(`SELECT json_build_object(
      'native',current_setting('j1a.run')=${literal(run)} AND inet_server_addr() IS NULL,
      'functions',(SELECT count(*) FROM pg_proc WHERE pronamespace='site_api'::regnamespace AND proname LIKE 'j5_owner_%'),
      'acl',NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN pg_roles r WHERE p.pronamespace='site_api'::regnamespace
        AND p.proname LIKE 'j5_owner_%' AND r.rolname IN ('anon','authenticated','service_role','authenticator')
        AND has_function_privilege(r.oid,p.oid,'EXECUTE')),
      'closed',NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE enabled)
        AND NOT has_function_privilege('authenticated','site_api.j5_private_workspace(text,uuid,text,jsonb)','EXECUTE'),
      'j6Closed',${j5Target?`to_regclass('site_private.j6_runtime') IS NULL
        AND to_regprocedure('site_api.j6_current_public_release(text)') IS NULL`:`NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE owner_enabled OR read_enabled)
        AND NOT EXISTS(SELECT FROM site_private.j6_release_material)
        AND NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE enabled OR reader_uid IS NOT NULL)
        AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases)
        AND NOT has_function_privilege('anon','site_api.j6_current_public_release(text)','EXECUTE')
        AND NOT has_function_privilege('authenticated','site_api.j6_owner_release(uuid,text,jsonb)','EXECUTE')`},
      'files',NOT EXISTS(SELECT FROM storage.objects),
      'sessions',NOT EXISTS(SELECT FROM auth.sessions),
      'grants',NOT EXISTS(SELECT FROM site_private.business_session_grants));`));
    assert.deepEqual(observation,{native:true,functions:4,acl:true,closed:true,j6Closed:true,files:true,sessions:true,grants:true});
    if(foundation){
      await verifyClosedPostgrest({run,tools,...foundation});
      const runInputs=j5SourceInputs(run),observations=[],charges=[],metadataCharges=[];
      const source=createJ5SourceQualification({run,foundation,tools,runInputs,siteKeys:runInputs.siteKeys,
        postgrestFunctions:j5SourcePostgrestFunctions,take:value=>charges.push(value),freeze(){},
        persist:value=>observations.push(structuredClone(value))});
      try{
        const {auth,accounts,publicKey}=await source.start();
        for(const slot of ['alice','bob']){
          const {email,password}=accounts[slot];
          const response=await auth.fromWorker(new Request('https://users.auth.example.invalid/auth/v1/token?grant_type=password',
            {method:'POST',headers:{apikey:auth.publishableKey,'content-type':'application/json'},body:JSON.stringify({email,password})}));
          assert.equal(response.status,200,'J5_REAL_OWNER_PASSWORD');
          await response.body?.cancel();
        }
        const qualification=await source.qualify(runInputs.sourceRunId);
        assert.deepEqual(qualification.owners.map(owner=>owner.uid),['alice','bob'].map(slot=>runInputs.accounts[slot].uid));
        assert.deepEqual(qualification.owners.map(owner=>owner.siteRequest),Object.values(runInputs.siteKeys));
        assert.equal(qualification.observation.receipts,2);
        assert.equal(qualification.observation.liveSessions,3);
        const witnesses=observations.find(row=>row.services)?.services;
        assert.equal(witnesses.auth.version,'v2.198.0');
        assert.deepEqual(witnesses.history.map(row=>row.business_grant_id).sort(),qualification.owners.map(owner=>owner.grantId).sort());
        assert.equal(charges.reduce((total,value)=>total+(value.historyGrants??0),0),2);
        assert.equal(sql('SELECT NOT read_enabled AND NOT joint_qualification FROM site_private.s410_history_runtime;').trim(),'t');
        const owners=qualification.owners.map((owner,index)=>({...owner,token:qualification.ownerTokens[index]}));
        const metadata=bindJ5NativeRpc({run,identity:foundation.identity,socketPath:qualification.socketPath,owners,jwk:publicKey,
          charge:value=>metadataCharges.push(value),record:()=>assert.fail('closed native metadata dispatched a write'),
          observe:()=>assert.fail('closed native metadata read an original key')});
        for(const owner of owners){
          const response=await metadata.fetch(new Request('https://users.appearance.example.invalid/rpc/j5_owner_site_version',{
            method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},
            body:JSON.stringify({target:owner.siteId,action:'current',command:null}),
          }));
          assert.deepEqual([response.status,(await response.json()).code],[403,'42501']);
        }
        assert.deepEqual(metadataCharges,[{binding:1},{rpc:1},{binding:1},{rpc:1}]);
        t.diagnostic(JSON.stringify(await exercisePrivateWorkspace({run,identity:foundation.identity,sql,qualification,owners,publicKey})));
      }finally{
        const closed=await source.close();
        assert.deepEqual([closed.historyGrants,closed.sessions,closed.refreshTokens,closed.clients,closed.executables],[0,0,0,0,0]);
      }
      const opened=observations.find(row=>row.services),retired=observations.find(row=>row.closed);
      t.diagnostic(JSON.stringify({run,devOnly:true,auth:opened.services.auth,postgrest:opened.services.postgrest,
        committedOwners:opened.observed.rows.map(owner=>({slot:owner.slot,site:owner.siteCommit,
          proof:owner.registerCommit,grant:owner.grantCommit})),historyGrants:opened.services.history.length,
        usage:retired.qualificationUsage,metadataProbes:{rpc:2,denied:2},closed:retired.closed,services:retired.closedServices}));
    }
    else{
      const cluster=sql(`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
        (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`).trim();
      const proof=readJ2BusinessRecovery({observe:sql,pointId:randomUUID(),cluster,
        snapshotSHA256:sha256('empty observer integration '+run),siteIds:[randomUUID(),randomUUID()],stage:'source-before'});
      assert.equal(Object.keys(proof.gates).length,9);
      assert.deepEqual(proof.domains,{});
      assert.deepEqual(proof.assets,[]);
    }
    verified=true;
  }finally{
    const close=await target.close(verified);
    assert.equal(close.verified,true);
    if(verified){
      assert.equal(existsSync(root),false);
      if(j5Target)t.diagnostic(JSON.stringify({run,targetRemoved:true,foundationUsage:close.counts}));
    }
  }
  assert.equal(entries.length,j5Target?6:8);
});

async function exercisePrivateWorkspace({run,identity,sql,qualification,owners,publicKey}){
  const window=j5PrivateWindowSql({run,identity},qualification),events=[],charges=[];
  const metadata=bindJ5NativeRpc({run,identity,socketPath:qualification.socketPath,owners,jwk:publicKey,workspace:true,
    charge:cost=>charges.push(cost),record:event=>events.push(event),observe:query=>sql(query).trim()==='t'});
  const [alice,bob]=owners;
  const call=(owner,resource,action,command=null)=>metadata.fetch(new Request('https://users.appearance.example.invalid/rpc/'+resource,
    {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},
      body:JSON.stringify({target:owner.siteId,action,command})}));
  const version='j5_owner_site_version';
  const read=async(owner,id)=>{
    const response=await call(owner,version,id?'version':'current',id?{id}:null);
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    return response.json();
  };
  const confirms=async(owner,resource,action,command)=>{
    const response=await call(owner,resource,action,command);
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    const entry=await response.json();
    const original=events.find(row=>row.requestId===command.requestId&&row.state==='acknowledged');
    assert.ok(original);
    const {state,status,...key}=original;
    assert.equal(await metadata.confirm(key),true);
    return entry;
  };
  try{
    sql(window.open);
    const publicState=()=>sql(`SELECT json_build_object(
      'pointers',(SELECT json_agg(row_to_json(p) ORDER BY site_id) FROM site_data.site_publications p),
      'snapshots',(SELECT count(*) FROM site_data.published_snapshots),
      'outbox',(SELECT count(*) FROM site_private.publication_outbox),
      'shares',(SELECT count(*) FROM site_private.pdf_shares),
      'publicationAcl',has_function_privilege('authenticated','site_api.publish_site(uuid,jsonb,text)','EXECUTE')
      OR has_function_privilege('authenticated','site_api.unpublish_site(uuid,jsonb,text)','EXECUTE')
      OR has_function_privilege('authenticated','site_api.save_text_draft(uuid,jsonb,text)','EXECUTE'));`).trim();
    const publishedBefore=publicState();
    assert.deepEqual(Object.fromEntries(Object.entries(JSON.parse(publishedBefore)).filter(([key])=>key!=='pointers')),
      {snapshots:0,outbox:0,shares:0,publicationAcl:false});
    const initial=await read(alice),other=await read(bob);
    assert.deepEqual([initial.basis.siteId,other.basis.siteId],[alice.siteId,bob.siteId]);
    const cross=await unixRpc(qualification.socketPath,'j5_private_workspace',
      {rpc_key:version,target:bob.siteId,action:'current',command:null},alice.token);
    assert.deepEqual([cross.status,cross.body.code],[403,'42501']);
    const appearance={...defaultPreviewAppearance,palette:'indigo'};
    const saved=await confirms(alice,'j5_owner_appearance','save',{requestId:randomUUID(),expectedRevision:0,appearance});
    assert.equal(saved.snapshot.revision,1);
    const updated=await read(alice);
    assert.equal(updated.material.appearance.palette,'indigo');
    const named=await confirms(alice,version,'create',{requestId:randomUUID(),name:'Native development snapshot',expected:updated.basis});
    assert.ok(named.versionId);
    const immutable=await read(alice,named.versionId);
    await confirms(alice,'j5_owner_appearance','save',{requestId:randomUUID(),expectedRevision:1,
      appearance:defaultPreviewAppearance});
    const changed=await read(alice);
    assert.equal(changed.basis.appearance,2);
    const restore={requestId:randomUUID(),sourceVersionId:named.versionId,expected:changed.basis};
    const restored=await confirms(alice,'j5_owner_private_restore','restore',restore);
    assert.equal(restored.destination,'private-draft');
    const replay=await call(alice,'j5_owner_private_restore','restore',restore);
    assert.deepEqual(await replay.json(),restored);
    const latest=await read(alice);
    assert.equal(latest.basis.appearance,3);
    assert.equal(latest.material.appearance.palette,'indigo');
    assert.deepEqual(Object.values(latest.basis.sections),Array(9).fill(1));
    assert.deepEqual(await read(alice,named.versionId),immutable);
    assert.equal(publicState(),publishedBefore);
    assert.equal((await read(bob)).basis.appearance,0);
    sql(`BEGIN;
      ${j5CatalogFence({run,identity})}
      SELECT pg_advisory_xact_lock(3410,1);
      UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp()
      WHERE (site_id,owner_uid,owner_sid,business_grant_id)=(${[alice.siteId,alice.uid,alice.sid,alice.grantId].map(value=>literal(value)+'::uuid').join(',')});
      COMMIT;`);
    const denied=await call(alice,version,'current');
    assert.deepEqual([denied.status,(await denied.json()).code],[403,'42501']);
    assert.equal((await read(bob)).basis.siteId,bob.siteId);
  }finally{
    sql(window.close);
    assert.equal(sql(window.observeClosed).trim(),'t');
  }
  const stopped=await call(bob,version,'current');
  assert.deepEqual([stopped.status,(await stopped.json()).code],[403,'42501']);
  assert.deepEqual(metadata.pending(),[]);
  return {workspace:{windowClosed:true,rejectedCrossSite:true,historyRevocationDenied:true,retiredRpcDenied:true,
    immutableVersionRestored:true,publicPointerUnchanged:true,outboxAndSharesUnchanged:true,sameKeyReplay:true,
    independentPersisted:events.filter(row=>row.state==='persisted').length,budget:charges.reduce((sum,cost)=>{
      for(const [key,value] of Object.entries(cost))sum[key]=(sum[key]??0)+value;
      return sum;
    },{directReadOnlyRpc:1})}};
}
