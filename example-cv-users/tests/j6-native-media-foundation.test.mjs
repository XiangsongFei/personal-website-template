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
import {bindJ6NativeImageReader} from '../scripts/j6/native-image-reader.mjs';
import {j6MediaWindowSql} from '../scripts/j6/native-media-window.mjs';
import {openJ6NativePublicIngress} from '../scripts/j6/native-public-addresses.mjs';
import {bindJ6ReleaseOwnerReads,openJ6AnonymousProjection} from '../scripts/j6/native-release-reads.mjs';
import {bindJ6NativeReleaseWrites} from '../scripts/j6/native-release-writes.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from '../scripts/j6/native-target.mjs';
import {j6ReleaseWindowSql} from '../scripts/j6/release-window.mjs';
import {originalWriteObservationSql} from '../scripts/s49/write-journal.mjs';
import {captureNativeMediaRelease} from './fixtures/j6-native-media-publication.mjs';
import {deliverNativeMediaWithdrawal} from './fixtures/j6-native-media-outbox.mjs';
import {j5PublishedOwnerFixture} from './fixtures/j5-published-owner.mjs';
import {runtime} from './runtime.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

test('J6-B serves the exact sealed avatar only from the current native public revision',{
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
  const counts={sql:0,storage:0,auth:0,logins:0,rpc:0,worker:0,nativeCreates:0,nativeReads:0,mediaLeases:0,tls:0,keyReads:0};
  const charge=cost=>{for(const key of Object.keys(counts))counts[key]+=cost[key]??0;};
  const source=createJ6AFoundation({run,config,tools,stock,charge,record:()=>{}});
  let verified=false;
  let qualification,release,media,sql,worker,files,anonymous,ingress,publicMedia,releaseWrites,ownerReads;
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
    const fixture=j5PublishedOwnerFixture({run,identity:installed.identity,
      sql:statement=>installed.target.queryDatabase(pinned.database,statement),
      charge,persist:()=>{},releasePreparation:true});
    fixture.install();
    qualification=createJ6ASourceQualification({run,foundation:installed,tools,siteKeys:inputs.siteKeys,
      take:charge,freeze:()=>{},persist:()=>{},runInputs:inputs,postgrestFunctions:j6bSourcePostgrestFunctions+1,
      developmentBaseline:true,deferHistory:true});
    const {auth,accounts,publicKey}=await qualification.start();
    await assert.rejects(()=>auth.loginMediaReader(),/J6_B_MEDIA_LOGIN_SCOPE/);
    const origin=pinned.workerOrigin,headers={};
    worker=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRIVATE_ASSETS_MODE:'candidate',
      USERS_INTRODUCTION_MODE:'synthetic',USERS_J6_OWNER_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},
    outboundService:request=>auth.fromWorker(request),
    serviceBindings:{USERS_PRIVATE_ASSETS:request=>files?.handle(request)??new Response(null,{status:403}),
      USERS_INTRODUCTION_RPC:request=>ownerReads?.(request)??new Response(null,{status:403}),
      USERS_J6_OWNER_RPC:request=>releaseWrites?.fetch(request)??new Response(null,{status:403}),
      USERS_J6_PUBLIC_RELEASE:request=>anonymous?.fetch(request)??new Response(null,{status:404}),
      USERS_J6_PUBLIC_FILE:request=>publicMedia?.(request)??new Response(null,{status:404})}});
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
    let photo;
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
      photo=persisted;
      const bytes=await dispatch('/api/files/'+result.assetId+'/content',{headers:headers.alice});
      assert.equal(bytes.status,200);
      assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),Buffer.from(sample.bytes));
      files.beginCase();
      const referenceId=j6aSceneId(run,'file/reference/avatar');
      const reference=await dispatch('/api/files/reference',{method:'POST',headers:{...headers.alice,origin,'Content-Type':'application/json'},
        body:JSON.stringify({requestId:referenceId,slot:'avatar',assetId:photo.assetId,expectedRevision:0})});
      assert.equal(reference.status,200);
      assert.deepEqual(await reference.json(),{requestId:referenceId,assetId:photo.assetId,state:'ready',revision:1});
      assert.deepEqual(JSON.parse(sql('BEGIN READ ONLY;\n'+originalWriteObservationSql(evidence.writeIntents.at(-1))+'\nROLLBACK;')),
        {assetId:photo.assetId,revision:1});
    }catch(error){
      await files.reconcile(error);
      throw error;
    }
    await files.retireForWorkspace();
    const version=await captureNativeMediaRelease({run,identity:installed.identity,qualified,source:qualification,fixture,photo,sql,take:charge});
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
    const mediaEvents=[];
    publicMedia=bindJ6NativeImageReader({run,socketPath:qualified.socketPath,stockOrigin:stock.origin,reader:mediaReader,jwk:publicKey,
      assertStockIdentity:stock.assertListener,take:charge,record:event=>mediaEvents.push(event)});
    anonymous=await openJ6AnonymousProjection({run,foundation:installed,postgrest:tools.rest,addresses:release.addresses,take:charge});
    ownerReads=bindJ6ReleaseOwnerReads({run,socketPath:qualified.socketPath,jwk:publicKey,take:charge,
      owners:owners.map((owner,i)=>({...owner,token:qualified.ownerTokens[i]}))});
    ingress=await openJ6NativePublicIngress({run,identity:installed.identity,owners:release.addresses,observe:sql,root:pinned.root,
      take:()=>charge({tls:1}),record:()=>{},dispatch(url,options){charge({worker:1});return worker.dispatchFetch(url,options);}});
    const siteId=owners[0].siteId;
    const commands=[{action:'publish',publicationRevision:0,sourceVersionId:version},
      {action:'withdraw',publicationRevision:1,sourceVersionId:null}].map(command=>
      ({...command,requestId:j6aSceneId(run,'release/'+command.action)}));
    releaseWrites=bindJ6NativeReleaseWrites({run,socketPath:qualified.socketPath,jwk:publicKey,take:charge,record:()=>{},
      owners:owners.map((owner,i)=>({...owner,token:qualified.ownerTokens[i]})),plan:commands.map(command=>({siteId,command})),
      reconcile({requestId,siteId,uid,sid,revision},receipt){
        charge({keyReads:1});
        return sql(`BEGIN READ ONLY;
          SELECT EXISTS(SELECT FROM site_private.operation_requests r JOIN site_private.publication_outbox o ON (o.site_id,o.operation_id)=(r.site_id,r.id)
            WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id,r.payload_digest,o.publication_revision)=
              (${[siteId,uid,sid,requestId,receipt.digest].map(literal).join(',')},${revision+1}) AND r.state='succeeded');
          ROLLBACK;`)==='t';
      }});
    const submit=async command=>{
      const send=async(path)=>{
        const response=await dispatch(path,{method:'POST',headers:{...headers.alice,origin,'Content-Type':'application/json'},
          body:JSON.stringify({siteId,...command})});
        const body=await response.json();
        assert.equal(response.status,200,'J6_B_RELEASE_'+command.action+'_'+response.status+'_'+body.code);
        return body;
      };
      const result=await send('/api/sites/publication/releases');
      assert.deepEqual(await send('/api/sites/publication/releases/receipt'),result);
      return result.receipt.pointer;
    };
    const [aliceHost,bobHost]=release.addresses.map(row=>row.hostname);
    const pointer=await submit(commands[0]);
    assert.equal(pointer.revision,1);
    const view=await ingress.read(aliceHost);
    assert.equal(view.status,200);
    const snapshot=await view.json();
    assert.deepEqual(snapshot.files.map(row=>row.slot),['avatar']);
    const path=snapshot.files[0].url;
    assert.ok(path.startsWith('/media/'+pointer.snapshotId+'/1/'));
    const served=await ingress.read(aliceHost,{path});
    assert.equal(served.status,200,'J6_B_NATIVE_PUBLIC_IMAGE_'+mediaEvents.map(row=>row.kind+'='+row.status).join(','));
    assert.match(served.headers.get('cache-control'),/no-store/);
    assert.deepEqual(Buffer.from(await served.arrayBuffer()),Buffer.from(sample.bytes));
    assert.deepEqual(mediaEvents.map(row=>[row.kind,row.status]),[['lease',200],['storage',200]]);
    const [lease,read]=mediaEvents;
    assert.equal(lease.traceId,read.traceId);
    assert.equal(lease.version,photo.nativeVersion);
    assert.equal((await ingress.read(bobHost,{path})).status,404);
    assert.equal((await submit(commands[1])).snapshotId,null);
    assert.equal((await ingress.read(aliceHost,{path})).status,404);
    assert.equal(mediaEvents.length,2);
    await deliverNativeMediaWithdrawal({run,identity:installed.identity,siteId,root:pinned.root,sql,take:charge,
      callAsRole:(statement,role)=>installed.target.queryDatabase(pinned.database,statement,role).trim()});
    assert.equal((await ingress.read(aliceHost,{path})).status,404);
    verified=true;
  }finally{
    const errors=[];
    const checks=[()=>ingress?.close(),()=>anonymous?.close(),()=>files?.close(),
      ()=>{if(media){sql(media.close);assert.equal(sql(media.observeClosed),'t');}},
      ()=>{if(release){sql(release.close);assert.equal(sql(release.observeClosed),'t');}},
      ()=>worker?.dispose(),async()=>{
        if(qualification){
          const retired=await qualification.close();
          assert.deepEqual([retired.sessions,retired.refreshTokens,retired.grants,retired.clients],[0,0,0,0]);
        }
      }];
    for(const check of checks){try{await check();}catch(error){errors.push(error);}}
    const remove=verified&&errors.length===0;
    const cleanup=await source.close(remove);
    assert.equal(cleanup.verified,true,'J6_B_NATIVE_FOUNDATION_RETIREMENT');
    if(remove)assert.ok(!existsSync(pinned.root),'J6_B_NATIVE_FOUNDATION_SURVIVED');
    if(errors.length)throw new AggregateError(errors,'J6_B_NATIVE_RETIREMENT');
  }
  t.diagnostic(JSON.stringify({run,counts,cleaned:true}));
});
