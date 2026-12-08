import assert from 'node:assert/strict';
import {once} from 'node:events';
import {lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {sha256} from '../j1-a/inputs.mjs';
import {literal} from '../j1-a/sql.mjs';
import {assertListenerOwner,portClosed,stopChild} from '../j1-a/target.mjs';
import {stockMigrationEnv,storageLogin,storageRole} from '../j2/native.mjs';
import {stageStockStorage,verifyStagedStockStorage} from '../j2/stock-storage.mjs';
import {startS49Child} from '../s49/native-services.mjs';
import {j4RecoveryFence} from './catalog-recovery.mjs';
import {nativeFileBackendRoot} from './file-backup.mjs';

const database='ecv_s49_r02';
const port=19443;
export const restoreBucketRole='ecv_j4_restore_bucket_reader';
const bucketPolicy='j4_restore_bucket_select';

export function j4RestoreStorageSql({run,identity}){
  const fence=j4RecoveryFence({run,label:'restore',identity});
  const witness=literal(sha256(JSON.stringify({run,identity,role:restoreBucketRole})));
  const transaction=body=>'BEGIN;\n'+fence+'\n'+body+'\nCOMMIT;';
  const closed=`
    EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    AND EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    AND NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
    AND NOT EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)`;
  const roleConstrained=role=>`EXISTS(SELECT FROM pg_roles WHERE rolname=${literal(role)}
    AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolinherit)`;
  const catalog=`SELECT json_build_object(
    'closed',(${closed}),
    'migrations',(SELECT count(*) FROM storage.migrations),
    'ledger',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY to_jsonb(m)),'[]')::text,'UTF8')),'hex')
      FROM storage.migrations m),
    'registry',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.id),'[]')::text,'UTF8')),'hex')
      FROM storage.objects o),
    'bucketVersioned',(SELECT count(*)=1 AND bool_and(id='users-site-assets-private' AND NOT public AND versioning_status='ENABLED')
      FROM storage.buckets),
    'storageProtected',(SELECT count(*)=2 AND bool_and(relrowsecurity) FROM pg_class
      WHERE oid IN ('storage.buckets'::regclass,'storage.objects'::regclass)),
    'oldStorageServiceUsable',pg_has_role(${literal(storageLogin)},${literal(storageRole)},'SET'),
    'restoreRole',EXISTS(SELECT FROM pg_roles WHERE rolname=${literal(restoreBucketRole)}),
    'restoreRoleScope',EXISTS(SELECT FROM pg_roles r WHERE r.rolname=${literal(restoreBucketRole)}
      AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolinherit
      AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
      AND pg_has_role(${literal(storageLogin)},r.oid,'SET') AND NOT pg_has_role('authenticated',r.oid,'SET')
      AND (SELECT count(*) FROM pg_auth_members m WHERE m.roleid=r.oid OR m.member=r.oid)=1
      AND has_column_privilege(r.oid,'storage.buckets','id','SELECT')
      AND NOT has_any_column_privilege(r.oid,'storage.objects','SELECT,INSERT,UPDATE')
      AND NOT has_table_privilege(r.oid,'storage.objects','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege(r.oid,'storage.buckets','INSERT,UPDATE')
      AND NOT has_table_privilege(r.oid,'storage.buckets','DELETE,TRUNCATE')),
    'restorePolicy',EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.buckets'::regclass AND polname=${literal(bucketPolicy)}),
    'loginOpen',(SELECT rolcanlogin FROM pg_roles WHERE rolname=${literal(storageLogin)}),
    'tcpClients',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND client_addr IS NOT NULL),
    'storageClients',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND usename=${literal(storageLogin)}),
    'log',pg_current_logfile('jsonlog'));`;
  return {
    open:transaction(`DO $storage$ BEGIN
      IF NOT (${closed}) OR NOT (${roleConstrained(storageLogin)}) OR NOT (${roleConstrained(storageRole)})
        OR EXISTS(SELECT FROM pg_roles WHERE rolname IN (${literal(storageLogin)},${literal(storageRole)}) AND rolcanlogin)
        OR pg_has_role(${literal(storageLogin)},${literal(storageRole)},'SET')
        OR pg_has_role('authenticated',${literal(storageRole)},'SET')
        OR EXISTS(SELECT FROM pg_roles WHERE rolname=${literal(restoreBucketRole)})
        OR EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.buckets'::regclass AND polname=${literal(bucketPolicy)})
        OR (SELECT count(*) FROM storage.buckets)<>1
        OR NOT EXISTS(SELECT FROM storage.buckets WHERE id='users-site-assets-private' AND NOT public AND versioning_status='ENABLED')
        OR NOT EXISTS(SELECT FROM storage.migrations)
        OR (SELECT count(*) FROM pg_class WHERE relrowsecurity
          AND oid IN ('storage.buckets'::regclass,'storage.objects'::regclass))<>2
        OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database()
          AND (client_addr IS NOT NULL OR usename=${literal(storageLogin)}))
      THEN RAISE EXCEPTION 'J4_RESTORE_STORAGE_NOT_CLOSED' USING ERRCODE='42501'; END IF;
    END $storage$;
    CREATE ROLE ${restoreBucketRole} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
    COMMENT ON ROLE ${restoreBucketRole} IS ${witness};
    GRANT ${restoreBucketRole} TO ${storageLogin} WITH INHERIT FALSE,SET TRUE;
    GRANT USAGE ON SCHEMA storage TO ${restoreBucketRole};
    GRANT SELECT(id,public,versioning_status) ON storage.buckets TO ${restoreBucketRole};
    CREATE POLICY ${bucketPolicy} ON storage.buckets FOR SELECT TO ${restoreBucketRole}
      USING(id='users-site-assets-private' AND NOT public AND versioning_status='ENABLED'
        AND session_user=${literal(storageLogin)} AND current_setting('role',true)=${literal(restoreBucketRole)}
        AND current_setting('j1a.run',true)=${literal(run+'-restore')});
    ALTER ROLE ${storageLogin} LOGIN PASSWORD NULL;`),
    close:transaction(`
      ALTER ROLE ${storageLogin} NOLOGIN PASSWORD NULL;
      DO $close$ DECLARE role_id oid:=(SELECT oid FROM pg_roles WHERE rolname=${literal(restoreBucketRole)});
      BEGIN
        IF role_id IS NULL THEN
          IF EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.buckets'::regclass AND polname=${literal(bucketPolicy)})
          THEN RAISE EXCEPTION 'J4_RESTORE_STORAGE_POLICY_DRIFT' USING ERRCODE='42501'; END IF;
          RETURN;
        END IF;
        IF shobj_description(role_id,'pg_authid') IS DISTINCT FROM ${witness}
        THEN RAISE EXCEPTION 'J4_RESTORE_STORAGE_WRONG_ROLE' USING ERRCODE='42501'; END IF;
        DROP POLICY ${bucketPolicy} ON storage.buckets;
        REVOKE SELECT(id,public,versioning_status) ON storage.buckets FROM ${restoreBucketRole};
        REVOKE USAGE ON SCHEMA storage FROM ${restoreBucketRole};
        REVOKE ${restoreBucketRole} FROM ${storageLogin};
        DROP ROLE ${restoreBucketRole};
      END $close$;`),
    observe:'BEGIN READ ONLY;\n'+fence+'\n'+catalog+'\nROLLBACK;',
  };
}

function snapshot(value,loginOpen){
  const {closed,migrations,ledger,registry,bucketVersioned,storageProtected,oldStorageServiceUsable,tcpClients,log}=value;
  assert.ok(closed&&bucketVersioned&&storageProtected&&!oldStorageServiceUsable&&tcpClients===0
    &&value.loginOpen===loginOpen&&value.restoreRole===loginOpen&&value.restoreRoleScope===loginOpen
    &&value.restorePolicy===loginOpen
    &&Number.isSafeInteger(migrations)&&migrations>0,'J4_RESTORE_STORAGE_CATALOG');
  assert.match(ledger,/^[a-f0-9]{64}$/,'J4_RESTORE_STORAGE_LEDGER');
  assert.match(registry,/^[a-f0-9]{64}$/,'J4_RESTORE_STORAGE_REGISTRY');
  assert.match(log,/^log\/postgresql-[0-9_-]+[.]json$/,'J4_RESTORE_STORAGE_PG_LOG');
  return {migrations,ledger,registry,log};
}

export function createJ4RestoreStorage({run,identity,target,stock,jwks,take,signal,preparedStage}){
  const root=nativeFileBackendRoot(run)+'-restore';
  const storageLog=join(root,'storage.log');
  const backend=join(root,'objects');
  assert.equal(target.root,root,'J4_RESTORE_STORAGE_ROOT');
  assert.equal(target.socket,join(root,'pgsock'),'J4_RESTORE_STORAGE_SOCKET');
  assert.equal(target.port,55474,'J4_RESTORE_STORAGE_DB_PORT');
  assert.equal(target.data,join(root,'pg'),'J4_RESTORE_STORAGE_PG_DATA');
  assert.equal(target.dsn(storageLogin,database),
    'postgresql://'+storageLogin+'@localhost:55474/'+database+'?host='+encodeURIComponent(target.socket)+'&sslmode=disable',
    'J4_RESTORE_STORAGE_DSN');
  assert.ok(lstatSync(backend).isDirectory()&&realpathSync(backend)===backend
    &&lstatSync(backend).uid===process.getuid()&&(lstatSync(backend).mode&0o077)===0,'J4_RESTORE_STORAGE_BACKEND');
  assert.equal(jwks?.keys?.length,1,'J4_RESTORE_STORAGE_JWKS');
  const [jwk]=jwks.keys;
  assert.ok(jwk.kid===run+'-restore'&&jwk.kty==='EC'&&jwk.crv==='P-256'&&jwk.alg==='ES256'&&jwk.use==='sig'
    &&[jwk.x,jwk.y].every(value=>/^[\w-]{43}$/.test(value))&&jwk.d===undefined,'J4_RESTORE_STORAGE_PUBLIC_KEY');
  const safeJwks={keys:[Object.fromEntries(['kid','kty','crv','alg','use','x','y'].map(key=>[key,jwk[key]]))]};
  const {open,close,observe}=j4RestoreStorageSql({run,identity});
  function sql(input,closing=false){
    take({sql:1,...(closing?{safetyMutations:1}:{})});
    return target.queryDatabase(database,input).trim();
  }
  const origin='http://127.0.0.1:'+port;
  let server,closed=false,ownedLogin=false,before;
  const assertListener=()=>assertListenerOwner(server,port);
  return {
    storageLog,
    statements:{open:sha256(open),close:sha256(close),observe:sha256(observe)},
    async start(){
      assert.ok(!closed&&!ownedLogin&&!server&&await portClosed(port),'J4_RESTORE_STORAGE_START');
      signal?.throwIfAborted();
      before=snapshot(JSON.parse(sql(observe)),false);
      const destination=join(root,'stock-storage');
      const stage=preparedStage?verifyStagedStockStorage(stock,destination):stageStockStorage(stock,destination);
      if(preparedStage)assert.deepEqual(stage,preparedStage,'J4_RESTORE_STORAGE_STAGE_BINDING');
      signal?.throwIfAborted();
      ownedLogin=true;
      sql(open);
      server=startS49Child(stage.node,[stage.entry],{cwd:stage.cwd,path:storageLog,env:{
        PATH:'/usr/bin:/bin',...stockMigrationEnv(target,database,run,port),
        TUS_USE_FILE_VERSION_SEPARATOR:'false',JWT_JWKS:JSON.stringify(safeJwks),DB_SERVICE_ROLE:restoreBucketRole,
      }});
      await once(server,'spawn');
      let healthy=false;
      for(let i=0;i<40;i++){
        signal?.throwIfAborted();
        assert.ok(server.exitCode===null&&server.signalCode===null,'J4_RESTORE_STORAGE_EXITED');
        try{
          assertListener();
          take({storage:1});
          const response=await fetch(origin+'/status',{redirect:'error',signal:AbortSignal.timeout(400)});
          await response.body?.cancel();
          assert.equal(response.status,200,'J4_RESTORE_STORAGE_HEALTH');
          healthy=true;
          break;
        }catch(error){
          if(error.message!=='J1_A_AUTH_LISTENER_OWNER')throw error;
          await wait(100,undefined,{signal});
        }
      }
      assert.ok(healthy,'J4_RESTORE_STORAGE_NOT_READY');
      assert.deepEqual(snapshot(JSON.parse(sql(observe)),true),before,'J4_RESTORE_STORAGE_START_DRIFT');
      return {origin,storageLog,postgresLog:join(target.data,before.log),assertListener,
        version:'1.98.0',schemaSHA:before.ledger,registrySHA:before.registry};
    },
    async close(){
      closed=true;
      try{await stopChild(server);}
      finally{if(ownedLogin)sql(close,true);}
      assert.ok(await portClosed(port),'J4_RESTORE_STORAGE_LISTENER_SURVIVED');
      if(!ownedLogin)return {exited:true,listenerClosed:true,loginClosed:true};
      const observed=JSON.parse(sql(observe));
      assert.deepEqual(snapshot(observed,false),before,'J4_RESTORE_STORAGE_STOP_DRIFT');
      assert.equal(observed.storageClients,0,'J4_RESTORE_STORAGE_CLIENTS_SURVIVED');
      return {exited:true,listenerClosed:true,loginClosed:true,bucketRoleRemoved:true,storageClients:0,
        registryUnchanged:true,migrationsUnchanged:true};
    },
  };
}
