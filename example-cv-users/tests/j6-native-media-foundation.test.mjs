import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkedFile,nativeBinaries,sha256} from '../scripts/j1-a/inputs.mjs';
import {issuer,literal} from '../scripts/j1-a/sql.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createJ6BSourceFiles} from '../scripts/j4/source-files.mjs';
import {createJ6ASourceQualification,j6bSourcePostgrestFunctions} from '../scripts/j4/source-qualification.mjs';
import {j5SceneFiles} from '../scripts/j5/scene-inputs.mjs';
import {createJ6AFoundation,installJ6ReleaseQualification} from '../scripts/j6/native-foundation.mjs';
import {j6MediaWindowSql} from '../scripts/j6/native-media-window.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from '../scripts/j6/native-target.mjs';
import {j6ReleaseWindowSql} from '../scripts/j6/release-window.mjs';
import {originalWriteObservationSql} from '../scripts/s49/write-journal.mjs';
import {runtime} from './runtime.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

test('J6-B qualifies a dedicated media reader and only admits its lease during the native release window',{
  skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:180_000,
},async t=>{
  const run='j6-b-'+randomBytes(8).toString('hex');
  const pinned=j6NativeTarget(run);
  const textOnly=j6NativeTarget(run.replace('j6-b-','j6-a-'));
  for(const field of ['root','socket','restSocket','authPort','postgresSocketPort'])assert.notEqual(pinned[field],textOnly[field]);
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  for(const [id,expected] of Object.entries(binding.tools))assert.equal(tools[id].sha256,expected.sha256);
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')};
  const counts={sql:0,storage:0,auth:0,logins:0,rpc:0,worker:0,nativeCreates:0,nativeReads:0};
  const charge=cost=>{for(const key of Object.keys(counts))counts[key]+=cost[key]??0;};
  const source=createJ6AFoundation({run,config,tools,stock,charge,record:()=>{}});
  let verified=false;
  let qualification,release,media,sql,worker,files;
  try{
    const installed=await source.install();
    assert.equal(installed.pins.at(-1)?.name,'02-closed-public-media-lease.sql');
    sql=statement=>{charge({sql:1});return installed.target.queryDatabase(pinned.database,statement).trim();};
    const result=JSON.parse(sql(`BEGIN READ ONLY;
      SELECT json_build_object(
        'mediaClosed',(SELECT NOT enabled AND reader_uid IS NULL AND reader_sid IS NULL FROM site_private.j6_media_runtime),
        'roleScoped',(SELECT NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
          FROM pg_roles WHERE rolname='ecv_j6_media_reader'),
        'storagePolicy',EXISTS(SELECT FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
          AND policyname='j6_public_image_read' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]),
        'fresh',NOT EXISTS(SELECT FROM storage.objects) AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases)
          AND NOT EXISTS(SELECT FROM site_private.publication_outbox));
      ROLLBACK;`));
    assert.deepEqual(result,{mediaClosed:true,roleScoped:true,storagePolicy:true,fresh:true});
    const inputs=j6aSourceInputs(run);
    assert.deepEqual(Object.keys(inputs.accounts),['alice','bob','worker','media-reader']);
    qualification=createJ6ASourceQualification({run,foundation:installed,tools,siteKeys:inputs.siteKeys,
      take:charge,freeze:()=>{},persist:()=>{},runInputs:inputs,postgrestFunctions:j6bSourcePostgrestFunctions,deferHistory:true});
    const {auth,accounts,publicKey}=await qualification.start();
    await assert.rejects(()=>auth.loginMediaReader(),/J6_B_MEDIA_LOGIN_SCOPE/);
    const origin=pinned.workerOrigin,headers={};
    worker=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRIVATE_ASSETS_MODE:'candidate'},
    outboundService:request=>auth.fromWorker(request),
    serviceBindings:{USERS_PRIVATE_ASSETS:request=>files?.handle(request)??new Response(null,{status:403})}});
    const dispatch=(path,options)=>{charge({worker:1});return worker.dispatchFetch(origin+path,{redirect:'manual',...options});};
    for(const slot of ['alice','bob']){
      const {email,password}=accounts[slot];
      const response=await dispatch('/api/account/login',{method:'POST',
        headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
      assert.equal(response.status,200,'J6_B_FIXTURE_OWNER_LOGIN');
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
    const {mediaReader,owners,observation}=qualified;
    assert.equal(mediaReader.uid,inputs.accounts['media-reader'].uid);
    assert.ok(owners.every(owner=>owner.sid!==mediaReader.sid&&owner.uid!==mediaReader.uid));
    assert.equal(observation.liveSessions,4);
    const reader=JSON.parse(sql(`BEGIN READ ONLY;
      SELECT json_build_object(
        'session',EXISTS(SELECT FROM auth.sessions WHERE (user_id,id)=(${literal(mediaReader.uid)},${literal(mediaReader.sid)})),
        'withoutGrant',NOT EXISTS(SELECT FROM site_private.business_session_grants WHERE auth_user_id=${literal(mediaReader.uid)}),
        'leaseRPCClosed',NOT has_function_privilege('authenticated',
          'site_api.j6_public_image_lease(uuid,text,uuid,uuid,bigint,uuid,uuid,uuid)','EXECUTE'));
      ROLLBACK;`));
    assert.deepEqual(reader,{session:true,withoutGrant:true,leaseRPCClosed:true});
    const evidence={};
    files=createJ6BSourceFiles({run,foundation:installed,qualification:qualified,runId:inputs.sourceRunId,auth,publicKey,
      take:charge,freeze:()=>{},persist:row=>Object.assign(evidence,row),
      credentialFor:actor=>headers[owners.find(owner=>owner.uid===actor.uid)?.slot],
      async readHttp(requestOrigin,path,{headers}){
        assert.equal(requestOrigin,origin);
        const response=await dispatch(path,{headers});
        return {status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())};
      }});
    const [sample]=await j5SceneFiles();
    const requestId=j6aSceneId(run,'file/upload/avatar');
    await files.open();
    files.beginCase();
    try{
      const response=await dispatch('/api/files/upload',{method:'POST',headers:{...headers.alice,origin,
        'Content-Type':'image/png','x-asset-kind':'avatar','x-request-id':requestId,'x-asset-name':sample.name},body:sample.bytes});
      const result=await response.json();
      assert.equal(response.status,200,'J6_B_NATIVE_UPLOAD');
      assert.deepEqual(result,{assetId:result.assetId,requestId,state:'ready'});
      const original=evidence.writeIntents.at(-1);
      assert.equal(original.state,'ready');
      const persisted=JSON.parse(sql('BEGIN READ ONLY;\n'+originalWriteObservationSql(original)+'\nROLLBACK;'));
      assert.equal(persisted.assetId,result.assetId);
      assert.equal(persisted.sha256,sha256(sample.bytes));
      const bytes=await dispatch('/api/files/'+result.assetId+'/content',{headers:headers.alice});
      assert.equal(bytes.status,200);
      assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),Buffer.from(sample.bytes));
    }catch(error){
      await files.reconcile(error);
      throw error;
    }
    await files.retireForWorkspace();
    installJ6ReleaseQualification({run,foundation:installed,charge,record:()=>{}});
    await qualification.reloadJ6Release();
    release=j6ReleaseWindowSql({run,identity:installed.identity},qualified);
    media=j6MediaWindowSql({run,identity:installed.identity},{reader:mediaReader,addresses:release.addresses});
    assert.equal(sql(media.observeClosed),'t');
    assert.throws(()=>sql(media.open),/J1_A_NATIVE_PSQL/);
    assert.equal(sql(media.observeClosed),'t');
    sql(release.open);
    sql(media.open);
    assert.equal(sql(media.observeClosed),'f');
    assert.throws(()=>sql(media.open),/J1_A_NATIVE_PSQL/);
    const stock=await files.openPublicRead();
    assert.equal(stock.origin,'http://127.0.0.1:'+pinned.storagePort);
    stock.assertListener();
    verified=true;
  }finally{
    let qualificationClosed=false;
    try{
      try{
        try{await files?.close();}
        finally{
          try{if(media){sql(media.close);assert.equal(sql(media.observeClosed),'t');}}
          finally{if(release){sql(release.close);assert.equal(sql(release.observeClosed),'t');}}
        }
      }finally{
        try{await worker?.dispose();}
        finally{
          if(qualification){
            const retired=await qualification.close();
            assert.deepEqual([retired.sessions,retired.refreshTokens,retired.grants,retired.clients],[0,0,0,0]);
          }
        }
      }
      qualificationClosed=true;
    }finally{
      const cleanup=await source.close(verified&&qualificationClosed);
      assert.equal(cleanup.verified,true,'J6_B_NATIVE_FOUNDATION_RETIREMENT');
      if(verified&&qualificationClosed)assert.ok(!existsSync(pinned.root),'J6_B_NATIVE_FOUNDATION_SURVIVED');
    }
  }
  t.diagnostic(JSON.stringify({run,counts,cleaned:true}));
});
