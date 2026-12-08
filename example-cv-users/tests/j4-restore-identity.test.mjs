import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {apiLogin,authLogin,bootstrap,issuer,literal} from '../scripts/j1-a/sql.mjs';
import {dbTarget,portClosed,unixRpc} from '../scripts/j1-a/target.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {readJ4RecoveryCatalog,verifyJ4CatalogRecovery} from '../scripts/j4/catalog-recovery.mjs';
import {copyStoppedFileBackend,nativeFileBackendRoot,observeRestoredFileBackend} from '../scripts/j4/file-backup.mjs';
import {prepareJ4RestoreRead} from '../scripts/j4/restore-read.mjs';
import {createJ4RestoreStorage,j4RestoreStorageSql,restoreBucketRole} from '../scripts/j4/restore-storage.mjs';
import {createJ4RestoreAssetService} from '../scripts/j4/restore-asset-service.mjs';
import {j4LinuxStockStorageInputs,stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {nativeFixtureRoles,qualifyJ4FixtureOwners,seedJ4NativeFiles} from './fixtures/j4-native-storage.mjs';
import {runtime} from './runtime.mjs';
import {openS49UsersWorker} from '../scripts/s49/users-worker.mjs';
import {withJ3Browser} from '../scripts/j3/browser-flow.mjs';
import {verifyJ4BrowserFiles} from './fixtures/j4-browser-files.mjs';
import {authMigrationEnv,storageLogin,storageRole} from '../scripts/j2/native.mjs';
import {backupShape,recoveryTools,stageVerifiedBackup} from '../scripts/j2/native-recovery.mjs';
import {createJ4RestoreIdentity,j4RestoreIdentitySql} from '../scripts/j4/restore-identity.mjs';
import {j4LinuxTools,j4LinuxToolsConfigured} from './fixtures/j4-linux-tools.mjs';

const database='ecv_s49_r02';
const config=process.env.J3_TEST_PG_TOOLS;
const nativeStorage=process.env.J4_TEST_RESTORE_STORAGE==='1';
const linuxStorage=j4LinuxToolsConfigured&&!!process.env.J4_LINUX_STORAGE_SOURCE;
const artifact=process.env.J3_REHEARSAL_DIST;
const browserEvidence=process.env.J4_TEST_RESTORE_BROWSER_EVIDENCE;
const playwright=process.env.J4_TEST_RESTORE_PLAYWRIGHT;
const identify=`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
  (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`;

test('J4 identity teardown requires a closed restore proof and drains only the pinned target',()=>{
  const run='j4-'+'a'.repeat(16);
  const owners=['alice','bob'].map(name=>({uid:randomUUID(),email:run+'-'+name+'@example.invalid'}));
  const sql=j4RestoreIdentitySql({run,identity:'b'.repeat(64),owners});
  for(const statement of Object.values(sql)){
    assert.match(statement,/current_database\(\)<>'ecv_s49_r02'/);
    assert.match(statement,/pg_control_system\(\)/);
    assert.match(statement,/-restore\/pgsock/);
    assert.doesNotMatch(statement,/BYPASSRLS|GRANT EXECUTE|DISABLE ROW LEVEL SECURITY/);
  }
  assert.match(sql.openAuth,/J4_RESTORE_IDENTITY_NOT_CLOSED/);
  assert.match(sql.openRest,/J4_RESTORE_CATALOG_NOT_QUALIFIED/);
  assert.match(sql.clearSessions,/J4_RESTORE_IDENTITY_NOT_DRAINED/);
  assert.match(sql.clearSessions,/DELETE FROM auth.refresh_tokens;\s+DELETE FROM auth.sessions/);
});

test('J4 restore Storage uses temporary bucket-only authorization after the source service is revoked',()=>{
  const sql=j4RestoreStorageSql({run:'j4-'+'a'.repeat(16),identity:'b'.repeat(64)});
  assert.match(sql.open,/OR pg_has_role\('supabase_storage_admin','ecv_s49_storage_service','SET'\)/);
  assert.match(sql.open,new RegExp('CREATE ROLE '+restoreBucketRole+' NOLOGIN'));
  assert.match(sql.open,/GRANT SELECT\(id,public,versioning_status\) ON storage[.]buckets/);
  assert.doesNotMatch(sql.open,/GRANT (?:SELECT|UPDATE|INSERT|DELETE|ALL)[^;]+storage[.]objects/);
  assert.match(sql.close,/J4_RESTORE_STORAGE_WRONG_ROLE/);
  assert.match(sql.close,new RegExp('DROP ROLE '+restoreBucketRole));
});

test(nativeStorage?'J4 restored Worker reads pinned Stock Storage bytes with real GoTrue and PostgREST':
  'J4 restore uses native GoTrue and PostgREST over the pinned independent database',
  {skip:!(j4LinuxToolsConfigured&&(!nativeStorage||linuxStorage&&!browserEvidence))&&(process.platform!=='darwin'||!config),timeout:180000},async t=>{
    const input=j4LinuxToolsConfigured?null:JSON.parse(readFileSync(config));
    function darwinTools(){
      const native=nativeBinaries(input.tools);
      return {...native,...recoveryTools(native.psql)};
    }
    const stock=nativeStorage?(linuxStorage?j4LinuxStockStorageInputs(process.env.J4_LINUX_STORAGE_SOURCE):
      stockStorageInputs(input.storageSource)):null;
    if(stock)assert.ok(artifact,'J4_NATIVE_TEST_NEEDS_BOUND_WORKER');
    if(browserEvidence)assert.ok(stock&&playwright,'J4_NATIVE_BROWSER_TEST_BINDING');
    const tools=j4LinuxToolsConfigured?j4LinuxTools({identity:true}):darwinTools();
    const run='j4-'+randomBytes(8).toString('hex');
    const owners=['alice','bob'].map(name=>({email:run+'-'+name+'@example.invalid',uid:randomUUID(),
      password:randomBytes(28).toString('base64url'),siteId:randomUUID()}));
    const archiveRoot=nativeFileBackendRoot(run)+'-backup';
    mkdirSync(archiveRoot,{mode:0o700});
    const archive=join(archiveRoot,'foundation.dump');
    const targets=[];
    const counts={};
    const take=amounts=>{
      for(const [name,count] of Object.entries(amounts))counts[name]=(counts[name]??0)+count;
    };
    function start(marker){
      const target=dbTarget(marker,tools,{sql:()=>take({sql:1})});
      targets.push(target);
      target.start();
      target.query('BEGIN;\n'+bootstrap+`
        CREATE ROLE ${apiLogin} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        GRANT authenticated TO ${apiLogin} WITH INHERIT FALSE,SET TRUE;
        COMMIT;`);
      if(stock)target.query(nativeFixtureRoles);
      target.query('CREATE DATABASE '+database+';');
      return target;
    }
    let cleanCatalog,service,stockRuntime,adapter,worker,gateway;
    try{
      const source=start(run);
      const sql=(target,input)=>target.queryDatabase(database,input).trim();
      sql(source,`
        CREATE SCHEMA auth AUTHORIZATION ${authLogin};
        CREATE SCHEMA extensions;
        CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
        GRANT CREATE ON DATABASE ${database} TO ${authLogin};
        GRANT USAGE ON SCHEMA extensions TO ${authLogin};`);
      source.execute('auth',['migrate'],{env:{...authMigrationEnv(source),DATABASE_URL:source.dsn(authLogin,database)}});
      const users=owners.map(owner=>`('${owner.uid}','00000000-0000-0000-0000-000000000000',${literal(owner.email)},'authenticated','authenticated',
        extensions.crypt(${literal(owner.password)},extensions.gen_salt('bf',4)),now(),false,
        '', '', '', '', '', '', '', '', '{"provider":"email","providers":["email"]}', '{}', now(), now())`).join(',');
      sql(source,`
        INSERT INTO auth.users(id,instance_id,email,aud,role,encrypted_password,email_confirmed_at,is_anonymous,
          confirmation_token,recovery_token,email_change_token_new,email_change_token_current,email_change,
          phone_change,phone_change_token,reauthentication_token,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES ${users};
        CREATE SCHEMA site_private;
        CREATE SCHEMA site_api;
        REVOKE ALL ON SCHEMA site_api FROM PUBLIC;
        GRANT USAGE ON SCHEMA site_api TO authenticated;
        CREATE TABLE site_private.business_runtime AS SELECT true singleton,false enabled,false proof_verifier_ready, ''::text project_ref,''::text auth_issuer;
        CREATE TABLE site_private.s49_asset_runtime AS SELECT true singleton,false enabled;
        CREATE TABLE site_private.text_publication_runtime AS SELECT
          true singleton,false write_enabled,false public_read_enabled,false outbox_enabled;
        CREATE TABLE site_private.business_session_grants(revoked_at timestamptz);
        CREATE TABLE site_private.proof_generations(revoked_at timestamptz);
        ALTER ROLE ${authLogin} NOLOGIN NOCREATEROLE PASSWORD NULL;`);
      const seeded=stock?await seedJ4NativeFiles({source,stock,run,owners}):null;
      const catalogFor=(target,label)=>JSON.parse(sql(target,readJ4RecoveryCatalog({
        run,label,identity:sql(target,identify),nativeRun:seeded.nativeRun,sites:seeded.sites,
      })));
      const before=seeded?catalogFor(source,'source'):null;
      const original=join(source.root,'foundation.dump');
      writeFileSync(original,'',{flag:'wx',mode:0o600});
      source.recoveryCommand('pg_dump',database,['--format=custom','--file='+original]);
      const shape=backupShape(original);
      stageVerifiedBackup(original,shape,archive);
      const backupBytes=before?copyStoppedFileBackend(run,{source:join(source.root,'objects'),
        destination:join(archiveRoot,'objects'),committed:before.rows}):null;
      source.stop();
      const target=start(run+'-restore');
      const staged=join(target.root,'restore.dump');
      stageVerifiedBackup(archive,shape,staged);
      target.recoveryCommand('pg_restore',database,['--single-transaction','--exit-on-error','--clean','--if-exists',staged]);
      sql(target,`ALTER ROLE ${authLogin} NOLOGIN NOCREATEROLE PASSWORD NULL;
        ${stock?'ALTER ROLE '+storageLogin+' NOLOGIN PASSWORD NULL; REVOKE '+storageRole+' FROM '+storageLogin+';':''}`);
      const identity=sql(target,identify);
      const restored=before?catalogFor(target,'restore'):null;
      let restoredBytes;
      if(restored){
        verifyJ4CatalogRecovery(run,before,restored);
        const copied=copyStoppedFileBackend(run,{source:join(archiveRoot,'objects'),destination:join(target.root,'objects'),
          expected:backupBytes.manifest,committed:restored.rows});
        restoredBytes=observeRestoredFileBackend(run,restored.rows);
        assert.deepEqual(restoredBytes,copied);
      }
      service=createJ4RestoreIdentity({run,identity,target,tools,owners,take});
      const jwks=await service.start();
      assert.equal(jwks.keys[0].kid,run+'-restore');
      let nativeInfo;
      if(stock){
        stockRuntime=createJ4RestoreStorage({run,identity,target,stock,jwks,take});
        try{nativeInfo=await stockRuntime.start();}
        catch(error){
          reportStockLog(t,stockRuntime.storageLog);
          throw error;
        }
      }
      await assert.rejects(service.startCatalog(),/J1_A_NATIVE_PSQL/);
      const auth=(path,{method='GET',body,token}={})=>service.fromWorker(new Request(issuer+path,{
        method,headers:{apikey:service.publishableKey,...(token?{authorization:'Bearer '+token}:{}),
          ...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
      const tokens=[];
      const origin='https://localhost:19441';
      const captured=new Map();
      if(stock)worker=runtime({bindings:{
        USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_SUPABASE_URL:new URL(issuer).origin,
        USERS_PUBLISHABLE_KEY:service.publishableKey,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
        USERS_PRIVATE_ASSETS_MODE:'candidate',
      },serviceBindings:{USERS_PRIVATE_ASSETS:request=>adapter?.handle(request)??new Response(null,{status:503})},
      async outboundService(request){
        const reply=await service.fromWorker(request);
        if(reply.ok&&request.url.endsWith('/token?grant_type=password')){
          const session=await reply.clone().json();
          captured.set(session.user.email,session.access_token);
        }
        return reply;
      }},artifact);
      const dispatch=(path,init)=>{take({worker:1});return worker.dispatchFetch(origin+path,{redirect:'manual',...init});};
      for(const owner of owners){
        const {email,password}=owner;
        let token,headers;
        if(worker){
          const login=await dispatch('/api/account/login',{
            method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password}),
          });
          assert.equal(login.status,200,'Users Worker native login');
          await login.body?.cancel();
          token=captured.get(email);
          const cookie=login.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
            .map(value=>value.split(';',1)[0]).join('; ');
          assert.ok(cookie);
          const scope=await dispatch('/dashboard/files',{method:'HEAD',headers:{cookie}});
          assert.equal(scope.status,200);
          headers={cookie,[workspaceScopeHeader]:scope.headers.get(workspaceScopeHeader)};
          assert.match(headers[workspaceScopeHeader],/^[0-9a-f]{64}$/);
        }else{
          const reply=await auth('/token?grant_type=password',{method:'POST',body:{email,password}});
          const errorCode=reply.ok?undefined:(await reply.json()).error_code;
          assert.equal(reply.status,200,'Native GoTrue password status '+errorCode);
          ({access_token:token}=await reply.json());
        }
        const {sid,uid}=service.session(email);
        assert.equal(uid,owner.uid);
        assert.equal((await service.auth.getClaims(token)).data.claims.session_id,sid);
        assert.equal((await service.auth.getUser(token)).data.user.id,owner.uid);
        await assert.rejects(auth('/token?grant_type=password',{method:'POST',body:{email,password}}),/J4_RESTORE_LOGIN_SLOT/);
        tokens.push({token,uid,sid,siteId:owner.siteId,headers});
      }
      captured.clear();
      assert.notEqual(tokens[0].sid,tokens[1].sid);
      assert.equal(sql(target,'SELECT count(*) FROM auth.sessions;'),'2');
      let window;
      if(stock){
        const qualified=qualifyJ4FixtureOwners({run,owners:tokens,sql:input=>sql(target,input)});
        window=prepareJ4RestoreRead({run,source:before,restore:restored,bytes:restoredBytes,owners:qualified,
          expiresAt:Math.floor(Date.now()/1000)+110});
        cleanCatalog=()=>{sql(target,'DROP FUNCTION IF EXISTS site_api.extra_fixture_rpc();');sql(target,window.close);};
        sql(target,window.open);
      }else{
        cleanCatalog=installMinimalCatalog(input=>sql(target,input));
      }
      sql(target,"CREATE FUNCTION site_api.extra_fixture_rpc() RETURNS int LANGUAGE sql AS 'SELECT 1';");
      await assert.rejects(service.startCatalog(),/J1_A_NATIVE_PSQL/);
      sql(target,'DROP FUNCTION site_api.extra_fixture_rpc();');
      const socket=await service.startCatalog();
      assert.ok(socket.ino&&socket.dev);
      if(stock){
        const evidence=[];
        adapter=createJ4RestoreAssetService({binding:{profile:'J4',run,targets:{restore:{root:target.root,ports:{storage:19443}}}},
          window,auth:service.auth,publishableKey:service.publishableKey,take,record:row=>evidence.push(row),...nativeInfo});
        try{await verifyNativeWorkerFiles({dispatch,window,evidence,files:seeded.files,tokens});}
        catch(error){
          reportStockLog(t,stockRuntime.storageLog);
          throw error;
        }
        t.diagnostic('Stock Storage verified four fixed versions in PostgreSQL and HTTP: '+JSON.stringify(evidence.map(row=>({
          kind:seeded.files.find(file=>file.assetId===row.assetId).kind,nativeVersion:row.nativeVersion,bytes:row.size,sha256:row.sha256,
        }))));
        if(browserEvidence){
          const traffic=[];
          assert.ok(await portClosed(19441),'J4_NATIVE_BROWSER_WORKER_PORT');
          gateway=await openS49UsersWorker({root:target.root,auth:service,listenPort:19441,makeRuntime:()=>worker,
            budget:{http(){}},recordHttp:row=>traffic.push(row),
            dispatch(request,forward){
              assert.ok(['GET','HEAD'].includes(request.method),'J4_NATIVE_BROWSER_READ_ONLY');
              take({worker:1});
              return forward();
            }});
          const entries=seeded.files.map(file=>({...file,file}));
          for(const kind of ['chrome','safari']){
            const previous=evidence.length;
            const previousHttp=traffic.length;
            const downloads=[];
            const proof=await withJ3Browser({kind,origin:gateway.origin,evidence:browserEvidence,root:target.root,port:19444,
              tools:{playwright:{path:playwright},safari:{path:'/usr/bin/safaridriver'}}},browser=>
              verifyJ4BrowserFiles({browser,kind,entries,alice:tokens[0],bob:tokens[1],downloads}));
            const requests=traffic.slice(previousHttp).filter(row=>row.route.startsWith('file_'));
            assert.ok(requests.length>0&&requests.every(row=>row.status===200&&row.noStore));
            const native=evidence.slice(previous);
            assert.equal(new Set(native.map(row=>row.assetId)).size,4);
            assert.equal(new Set(native.map(row=>row.requestId)).size,native.length);
            const observed={...proof,requests,native:native.map(({assetId,requestId,nativeVersion,size,sha256})=>
              ({assetId,requestId,nativeVersion,size,sha256}))};
            writeFileSync(join(browserEvidence,kind+'-native-restore.json'),JSON.stringify(observed,null,2)+'\n',
              {flag:'wx',mode:0o600});
            t.diagnostic(kind+' verified '+native.length+' native requests and '+downloads.length+' private PDF downloads');
          }
        }
      }else{
        for(const {token,sid,uid} of tokens){
          assert.deepEqual(await unixRpc(target.restSocket,'j4_restored_catalog',{},token),{
            status:200,body:{sid,uid,login:apiLogin,role:'authenticated'},
          });
        }
      }
      assert.equal((await unixRpc(target.restSocket,'j4_restored_catalog',{})).status,401);
      const reply=await auth('/logout?scope=local',{method:'POST',token:tokens[0].token});
      assert.equal(reply.status,204);
      assert.equal((await unixRpc(target.restSocket,'j4_restored_catalog',{},tokens[0].token)).status,403);
      assert.equal((await unixRpc(target.restSocket,'j4_restored_catalog',{},tokens[1].token)).status,200);
      assert.equal(sql(target,'SELECT count(*) FROM auth.sessions;'),'1');
      if(window){
        const bob=window.owners.find(owner=>owner.uid===tokens[1].uid);
        sql(target,`UPDATE site_private.business_session_grants SET revoked_at=now() WHERE id=${literal(bob.grantId)};`);
        const revoked=await dispatch('/api/files',{headers:tokens[1].headers});
        assert.equal(revoked.status,403,'Still-live Bob session cannot read after grant revocation');
        assert.equal(revoked.headers.get('cache-control'),'private, no-store');
        await revoked.body?.cancel();
        assert.equal(sql(target,'SELECT count(*) FROM auth.sessions;'),'1');
      }
      if(adapter){
        adapter.close();
        assert.equal(adapter.pending(),0);
        if(gateway){
          assert.ok(await gateway.close(),'J4_NATIVE_BROWSER_GATEWAY_CLOSED');
          gateway=undefined;
        }else await worker.dispose();
        worker=undefined;
      }
      cleanCatalog();
      cleanCatalog=undefined;
      if(window){
        const closed=JSON.parse(sql(target,window.observeClosed));
        assert.deepEqual(closed,{writeGatesClosed:true,activeGrants:0,activeGenerations:0,ticketsRemoved:true,
          policyRemoved:true,legacyPolicyRestored:true,functionRemoved:true,runtimeAclRemoved:true});
      }
      let storageClose;
      if(stockRuntime){
        storageClose=await stockRuntime.close();
        stockRuntime=undefined;
        assert.ok(storageClose.registryUnchanged&&storageClose.migrationsUnchanged&&storageClose.listenerClosed);
        assert.equal(storageClose.storageClients,0);
        assert.equal(storageClose.bucketRoleRemoved,true);
      }
      const receipt=await service.close();
      service=undefined;
      assert.equal(receipt.logins,0);
      assert.equal(receipt.sessions,0);
      assert.equal(receipt.refreshTokens,0);
      assert.equal(receipt.clients,0);
      assert.ok(receipt.processesExited&&receipt.socketsClosed);
      if(storageClose)t.diagnostic('Independent restored service closure: '+JSON.stringify({storage:storageClose,identity:receipt}));
      assert.equal(counts.logins,2);
      assert.equal(counts.safetyMutations,stock?3:2);
    }finally{
      try{
        adapter?.close();
        try{
          if(gateway)await gateway.close();
          else await worker?.dispose();
        }finally{
          try{cleanCatalog?.();}
          finally{
            try{await stockRuntime?.close();}
            finally{await service?.close();}
          }
        }
      }
      finally{
        for(const target of targets.reverse()){
          target.stop();
          assert.ok(!existsSync(target.restSocket));
          target.remove();
        }
        rmSync(archiveRoot,{recursive:true});
      }
    }
    assert.ok(await portClosed(19442));
  });

function installMinimalCatalog(sql){
  sql(`
    CREATE SCHEMA j4_restore_read;
    CREATE FUNCTION site_api.j4_restored_catalog() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
    DECLARE claims jsonb:=current_setting('request.jwt.claims')::jsonb; BEGIN
      IF session_user<>'${apiLogin}' OR current_setting('role')<>'authenticated'
        OR NOT EXISTS(SELECT FROM auth.sessions WHERE (id,user_id)=((claims->>'session_id')::uuid,(claims->>'sub')::uuid))
      THEN RAISE EXCEPTION 'J4_FIXTURE_IDENTITY_REJECTED' USING ERRCODE='42501'; END IF;
      RETURN jsonb_build_object('sid',claims->>'session_id','uid',claims->>'sub',
        'login',session_user,'role',current_setting('role'));
    END $body$;
    REVOKE ALL ON FUNCTION site_api.j4_restored_catalog() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION site_api.j4_restored_catalog() TO authenticated;`);
  return ()=>sql(`DROP FUNCTION IF EXISTS site_api.extra_fixture_rpc();
    DROP FUNCTION site_api.j4_restored_catalog(); DROP SCHEMA j4_restore_read;`);
}

async function verifyNativeWorkerFiles({dispatch,window,evidence,files,tokens}){
  const [owner,bob]=tokens;
  const list=await dispatch('/api/files',{headers:owner.headers});
  assert.equal(list.status,200,'Qualified restored catalog through the actual Worker');
  assert.equal(list.headers.get('cache-control'),'private, no-store');
  const value=await list.json();
  assert.equal(value.siteId,owner.siteId);
  assert.equal(value.files.length,4);
  assert.equal(value.revision,4);
  assert.deepEqual(value.capabilities,{png:false,pdf:false,reference:false});
  for(const fixture of files){
    const item=value.files.find(file=>file.id===fixture.assetId);
    assert.deepEqual({id:item.id,name:item.name,sha256:item.sha256},
      {id:fixture.assetId,name:fixture.name,sha256:fixture.sha256});
    assert.equal(value.references[fixture.slot],fixture.assetId);
    const content=await dispatch('/api/files/'+fixture.assetId+'/content',{headers:owner.headers});
    assert.equal(content.status,200,'Restored native bytes for '+fixture.kind);
    assert.equal(content.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(Buffer.from(await content.arrayBuffer()),Buffer.from(fixture.bytes));
  }
  assert.equal(evidence.length,4);
  assert.equal(new Set(evidence.map(row=>row.requestId)).size,4);
  for(const row of evidence){
    const fixture=files.find(file=>file.assetId===row.assetId);
    const ticket=window.tickets.find(item=>item.file.assetId===row.assetId);
    assert.equal(row.nativeVersion,ticket.file.nativeVersion);
    assert.equal(row.sha256,fixture.sha256);
    assert.equal(row.size,fixture.size);
    assert.equal(row.sessionUser,'supabase_storage_admin');
    assert.equal(row.effectiveRole,'authenticated');
  }
  const bobList=await dispatch('/api/files',{headers:bob.headers});
  assert.equal(bobList.status,200);
  const bobCatalog=await bobList.json();
  assert.equal(bobCatalog.siteId,bob.siteId);
  assert.deepEqual(bobCatalog.files,[]);
  const path='/api/files/'+files[0].assetId+'/content';
  const others=await dispatch(path,{headers:bob.headers});
  assert.equal(others.status,404);
  await others.body?.cancel();
  const anon=await dispatch(path);
  assert.equal(anon.status,401);
  await anon.body?.cancel();
  assert.equal(evidence.length,4);
}

function reportStockLog(testCase,path){
  if(!existsSync(path))return;
  const entries=readFileSync(path,'utf8').split('\n').filter(Boolean).flatMap(line=>{
    try{return [JSON.parse(line)];}catch{return [];}
  });
  const tail=entries.slice(-12).map(({level,msg,type,reqId,error,operation,res})=>({
    level,type,reqId,errorCode:error?.code??error?.statusCode,operation,http:res?.statusCode,
    message:typeof msg==='string'&&/^(?:Server (?:not started with error|listening at)|\[Server\])/i.test(msg)
      ?msg.replace(/[a-zA-Z0-9_-]{24,}/g,'[redacted]').slice(0,120):undefined,
  }));
  testCase.diagnostic('Stock Storage status: '+JSON.stringify(tail));
}
