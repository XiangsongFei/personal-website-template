import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';

import {existsSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,readdirSync,realpathSync,rmSync,closeSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createS49NativeServices,freeLocalPort,localSocketClosed,stopS49Child} from './native-services.mjs';
import {prepareClosedPolicyCatalog,s49StorageServiceRole,storageServiceAclReady} from './closed-policy-catalog.mjs';
import {approvedShareRunName} from '../s411-share/run-label.mjs';


// The caller binds the mode and owns any application-level revocation. Every
// process, socket and temporary directory belongs to this stack invocation.
export function s49StockSource(mode){
  const runtime=realpathSync(mode==='share'
    ? '../../s4-9-private-assets-storage-20261129/example-cv-users/.runtime/s4-9' : '.runtime/s4-9');
  const expected=join(runtime,'storage-source-v1.98.0');
  assert.equal(realpathSync(expected),expected);
  return expected;
}

export async function withS49IsolatedStack({mode,label,perform,verifyBeforeDatabaseStop,installClosed,countStartupHttp}){
  const runtime = realpathSync(mode==='share'?'.runtime/s4-11-share':'.runtime/s4-9');
  const source = s49StockSource(mode);
  const binary = join(source,'toolchain/node-v26.13.1-darwin-arm64/bin/node');
  const entry = join(source,'dist/start/server.js');
  const pg = '/private/var/tmp/ecv-s37-pg-build.mjCv9PFm/installed/bin';
  const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal(sha(join(source,'source.tar.gz')),'91528077a3a4fe68462b3f8b6de0fe14617f70a59c4326d63b7273ba5d31b93d');
  const migrationDirectory=join(source,'migrations/tenant');
  const migrations=readdirSync(migrationDirectory).filter(name=>name.endsWith('.sql')).sort()
    .map(name=>({name,sha256:sha(join(migrationDirectory,name))}));
  assert.ok(migrations.length>0);
  const output=join(runtime,label);
  assert.ok(/^(?:closed-[a-z0-9-]+|s49-private-assets-acceptance-r(?:0[4-9]|10))$/.test(label)||approvedShareRunName.test(label));
  assert.ok(['closed-component-check','closed-policy-review','closed-services-review','closed-bootstrap-review','formal','share'].includes(mode));
  assert.equal(mode==='formal',/^s49-private-assets-acceptance-r(?:0[4-9]|10)$/.test(label));
  assert.equal(mode==='share',approvedShareRunName.test(label));
  if(mode==='share')assert.ok(installClosed&&countStartupHttp&&verifyBeforeDatabaseStop);
  const review=mode!=='closed-component-check';
  const stack=mode!=='closed-component-check'&&mode!=='closed-policy-review';
  mkdirSync(output,{mode:0o700});
  const root = mkdtempSync('/private/tmp/ecv-s49-storage-');
  const socket = join(root,'socket');
  const db = join(root,'pg');
  mkdirSync(socket,{mode:0o700});
  const evidence={
    mode, upstream:'91f67257be5624d80e91bb133e6a786f4ceca903',
    storageRelease:'v1.98.0', node:execFileSync(binary,['--version'],{encoding:'utf8'}).trim(),
    postgres:execFileSync(join(pg,'postgres'),['--version'],{encoding:'utf8'}).trim(),
    storageEntrySha256:sha(entry), migrations, protectedHttp:0, objectCreates:0, businessGateOpened:false,
  };
  const observerEnv={PATH:'/usr/bin:/bin',PGHOST:socket,PGPORT:'5432',PGDATABASE:'postgres',PGUSER:review?'supabase_admin':'postgres',LC_ALL:'C'};
  const run=(command,args,options={})=>execFileSync(join(pg,command),args,{
    cwd:root,env:observerEnv,encoding:'utf8',timeout:15000,stdio:['pipe','pipe','pipe'],...options,
  });
  function sql(query,role='supabase_admin'){
    assert.match(role,/^[a-z0-9_]+$/);
    try{
      return run('psql',['-XqAtw','-U',review?role:observerEnv.PGUSER,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],{input:query}).trim();
    }catch(error){
      const state=/ERROR:\s+([A-Z0-9]{5}):/.exec(error.stderr??'')?.[1];
      if(state)error.code='SQLSTATE_'+state;
      throw error;
    }
  }
  function readOnly(query){
    return sql('BEGIN READ ONLY; '+query.trimEnd().replace(/;$/,'')+'; COMMIT;');
  }
  const port=await freeLocalPort();
  const endpoint='http://127.0.0.1:'+port;
  let server,native,jwks,authOrigin,socketPath,pgStarted=false,context;
  let failure;
  const cleanupTasks=[];
  const stop=new AbortController();
  const stopOnSignal=()=>stop.abort(Error('STORAGE_COMPONENT_INTERRUPTED'));
  process.once('SIGINT',stopOnSignal);
  process.once('SIGTERM',stopOnSignal);
  try{
    run('initdb',['-D',db,'-U',observerEnv.PGUSER,'--auth-local=trust','--auth-host=reject','--no-locale','--encoding=UTF8']);
    run('pg_ctl',['-D',db,'-l',join(output,'postgres.log'),'-w','-t','10','start','-o',
      "-c listen_addresses='' -c unix_socket_permissions=0700 -k "+socket+
      (review?" -c logging_collector=on -c log_destination=jsonlog -c log_min_messages=log -c log_connections=on":"")]);
    pgStarted=true;
    stop.signal.throwIfAborted();
    assert.equal(sql("SELECT current_setting('listen_addresses')='' AND inet_server_addr() IS NULL;"),'t');
    // Standard role names in the fresh target. Runtime deliberately has no
    // login membership outside the three Storage request roles and no RLS bypass.
    const policyCatalog=review?prepareClosedPolicyCatalog({run,observerEnv,socket,source,evidence,
      authMigrationsDirectory:mode==='share'?root:undefined}):null;
    if(!review)sql(`CREATE ROLE anon NOLOGIN NOINHERIT;
  CREATE ROLE authenticated NOLOGIN NOINHERIT;
  CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  CREATE ROLE supabase_storage_admin LOGIN NOINHERIT;
  GRANT anon,authenticated,service_role TO supabase_storage_admin;
  CREATE SCHEMA storage AUTHORIZATION supabase_storage_admin;`);
    if(stack){
      native=createS49NativeServices({root,output,catalog:policyCatalog,sql,evidence,signal:stop.signal,countStartupHttp});
      ({jwks,authOrigin}=await native.start());
    }
    const out=openSync(join(output,'storage.log'),'wx',0o600);
    const conn='postgresql://supabase_storage_admin@localhost/'+observerEnv.PGDATABASE+'?host='+encodeURIComponent(socket);
    try{
      server=spawn(binary,[entry],{cwd:source,stdio:['ignore',out,out],env:{
        PATH:'/usr/bin:/bin',NODE_ENV:'production',VERSION:'1.98.0',
        SERVER_HOST:'127.0.0.1',SERVER_PORT:String(port),TENANT_ID:label,
        DATABASE_URL:conn,DATABASE_APPLICATION_NAME:label,
        DB_INSTALL_ROLES:'false',DB_SUPER_USER:'supabase_storage_admin',DB_SERVICE_ROLE:review?s49StorageServiceRole:'service_role',
        DB_ALLOW_MIGRATION_REFRESH:'false',
        AUTH_JWT_SECRET:randomBytes(32).toString('hex'),...(jwks?{JWT_JWKS:JSON.stringify(jwks)}:{}),
        STORAGE_BACKEND:'file',STORAGE_FILE_BACKEND_PATH:join(root,'objects'),GLOBAL_S3_BUCKET:label,
        STORAGE_VERSIONING_ENABLED:'true',FILE_SIZE_LIMIT:'5242880',
        LOGFLARE_ENABLED:'false',PG_QUEUE_ENABLE:'false',S3_PROTOCOL_ENABLED:'false',
        VECTOR_ENABLED:'false',VECTOR_STORE_MIGRATIONS_ENABLED:'false',ICEBERG_ENABLED:'false',
        TRACING_ENABLED:'false',OTEL_METRICS_ENABLED:'false',PROMETHEUS_METRICS_ENABLED:'false',
      }});
    }finally{closeSync(out);}
    for(let i=0;i<60;i++){
      stop.signal.throwIfAborted();
      if(server.exitCode!==null||server.signalCode!==null)throw Error('STORAGE_PROCESS_EXITED');
      countStartupHttp?.('storage','startup_health');
      try{
        const response=await fetch(endpoint+'/status',{redirect:'error',signal:AbortSignal.timeout(400)});
        if(response.status===200){evidence.health=200;break;}
      }catch{/* Wait for the new process to complete stock migrations. */}
      await wait(150);
    }
    assert.equal(evidence.health,200);
    evidence.db=JSON.parse(sql(`SELECT json_build_object(
      'noNetwork',current_setting('listen_addresses')='' AND inet_server_addr() IS NULL,
      'migrations',(SELECT count(*) FROM storage.migrations),
      'objects',(SELECT count(*) FROM storage.objects),
      'buckets',(SELECT count(*) FROM storage.buckets),
      'objectsRls',(SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass),
      'loginBypassesRls',(SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname='supabase_storage_admin'),
      'authenticatorCreated',EXISTS(SELECT FROM pg_roles WHERE rolname='authenticator'));`));
    assert.ok(evidence.db.noNetwork&&evidence.db.migrations>0&&evidence.db.objectsRls);
    assert.deepEqual([evidence.db.objects,evidence.db.buckets,evidence.db.loginBypassesRls,evidence.db.authenticatorCreated],[0,0,false,review]);
    if(policyCatalog)policyCatalog.installAndObserve();
    if(mode==='formal'||mode==='share')assert.ok(storageServiceAclReady(evidence.storagePolicyCatalog.storageServiceAcl),
      'S49_STORAGE_SERVICE_ACL_UNBOUND');
    context={label,mode,sql,readOnly,root,output,endpoint,database:db,pgSocket:socket,source,authOrigin,jwks,
      adminToken:policyCatalog?.auth.adminToken,evidence,signal:stop.signal,cleanupTasks,
      reloadPrivateTextSchema:native?.reloadPrivateTextSchema};
    const expectedFunctions=installClosed?.(context);
    if(native)socketPath=await native.startPostgrest(jwks,expectedFunctions);
    context.socketPath=socketPath;
    evidence.result=await perform(context);
  }catch(error){
    evidence.result='STORAGE_COMPONENT_CLOSED_STOP';
    failure=error;
    evidence.error=error.code??error.name;
    if(!mode.startsWith('closed-'))evidence.result='STOPPED_AND_CLEANED';
    if(mode.startsWith('closed-')&&typeof error.stderr==='string')writeFileSync(join(output,'closed-error.log'),error.stderr,{mode:0o600});
  }finally{
    let cleanupOk=true;
    for(const cleanup of cleanupTasks.reverse()){
      try{await cleanup();}
      catch(error){cleanupOk=false;failure??=error;}
    }
    let nativeClosed=true;
    try{if(native)nativeClosed=await native.close();}
    catch(error){nativeClosed=false;failure??=error;}
    try{await stopS49Child(server);}
    catch(error){failure??=error;}
    evidence.storageExited=!server?.pid||server.exitCode!==null||server.signalCode!==null;
    if(verifyBeforeDatabaseStop&&context){
      try{await verifyBeforeDatabaseStop(context);}
      catch(error){cleanupOk=false;failure??=error;}
    }
    const possiblePostmaster=pgStarted||existsSync(join(db,'postmaster.pid'));
    evidence.databaseStopped=!possiblePostmaster;
    if(possiblePostmaster){
      try{run('pg_ctl',['-D',db,'-m','fast','-w','-t','10','stop']);evidence.databaseStopped=true;}
      catch(error){failure??=error;}
    }
    evidence.listenerClosed=await localSocketClosed({host:'127.0.0.1',port});
    evidence.cleanupPassed=cleanupOk&&nativeClosed&&evidence.databaseStopped&&evidence.storageExited&&evidence.listenerClosed;
    if(!evidence.cleanupPassed){
      evidence.result=mode.startsWith('closed-')?'STORAGE_COMPONENT_CLOSED_STOP':'CLEANUP_NOT_VERIFIED';
      failure??=Error('S49_STACK_CLEANUP_NOT_VERIFIED');
    }
    if(evidence.cleanupPassed){
      assert.equal(resolve(root),root);
      assert.ok(lstatSync(root).isDirectory()&&root.startsWith('/private/tmp/ecv-s49-storage-'));
      rmSync(root,{recursive:true});
      evidence.temporaryRootRemoved=true;
    }
    writeFileSync(join(output,'receipt.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx',mode:0o600});
    process.removeListener('SIGINT',stopOnSignal);
    process.removeListener('SIGTERM',stopOnSignal);
  }
  return {evidence,failure};

}
