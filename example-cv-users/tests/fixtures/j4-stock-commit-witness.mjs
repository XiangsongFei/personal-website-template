import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, openSync, closeSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import pg from '../../scripts/s36-hosted/node_modules/pg/lib/index.js';
import { fixturePng } from './private-assets.mjs';
import { stockBootstrapSql, stockMigrationEnv, storageLogin } from '../../scripts/j2/native.mjs';
import { freePort } from '../../scripts/j1-a/target.mjs';

// Run through run-j4-stock-commit-witness.sh, which starts private source and restore clusters.
const [root,out,stock,pgPortArg,...args]=process.argv.slice(2);
const pgPort=Number(pgPortArg);
const restore=args[0]==='--restore';
const uid=process.getuid();
assert.equal(dirname(root),'/run/user/'+uid);
assert.match(basename(root),/^ecv-stock-witness\.[a-zA-Z0-9]+$/);
const rootInfo=lstatSync(root);
assert.ok(rootInfo.isDirectory() && rootInfo.uid===uid && (rootInfo.mode & 0o777)===0o700);
assert.equal(realpathSync(root),root);
const stockPort=await freePort();
const connection = {host:root,port:pgPort,database:'postgres'};
const admin=new pg.Client({...connection,user:'postgres'});
const observer=new pg.Client({...connection,user:'goal_stock_observer'});
const tenant='witness-acceptance';
const bucket='users-site-assets-private';
const writer=randomUUID(), writerSession=randomUUID(), verifier=randomUUID(), verifierSession=randomUUID();
const foreign=randomUUID(), foreignSession=randomUUID();
const path='alice/'+randomUUID()+'.png', failPath='bob/'+randomUUID()+'.png';
const trace=randomUUID(), failTrace=randomUUID(), readTrace=randomUUID();
const mime='image/png';
const sha=b=>createHash('sha256').update(b).digest('hex');
const dsn=login=>'postgresql://'+login+'@localhost:'+pgPort+'/postgres?host='+encodeURIComponent(root)+'&sslmode=disable';
const env={PATH:'/usr/bin:/bin',LANG:'C',...stockMigrationEnv({root,dsn},'postgres',tenant,stockPort),TUS_USE_FILE_VERSION_SEPARATOR:'false'};
const origin='http://127.0.0.1:'+stockPort;
const observersSQL='SELECT * FROM witness_outbox.observe_object($1)';
const policySQL=`
CREATE ROLE goal_stock_scope NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
CREATE ROLE goal_stock_observer LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
CREATE SCHEMA witness_outbox;
REVOKE ALL ON SCHEMA witness_outbox FROM PUBLIC;
CREATE TABLE witness_outbox.leases (
 trace uuid PRIMARY KEY, action text NOT NULL CHECK(action IN ('create','verify')),
 bucket text NOT NULL, object_path text NOT NULL, uid uuid NOT NULL, sid uuid NOT NULL,
 version text, expires_at timestamptz NOT NULL
);
CREATE TABLE witness_outbox.commits (
 trace uuid PRIMARY KEY REFERENCES witness_outbox.leases(trace),
 bucket text NOT NULL, object_path text NOT NULL UNIQUE, version text NOT NULL,
 native_login name NOT NULL, effective_role text NOT NULL, backend_pid int NOT NULL, xid xid8 NOT NULL, source_cluster text NOT NULL,
 mime text NOT NULL, bytes integer NOT NULL
);
REVOKE ALL ON ALL TABLES IN SCHEMA witness_outbox FROM PUBLIC;
GRANT USAGE ON SCHEMA witness_outbox TO goal_stock_scope,goal_stock_observer,authenticated,ecv_s49_storage_service;
GRANT SELECT ON witness_outbox.leases TO goal_stock_scope;
GRANT INSERT ON witness_outbox.commits TO goal_stock_scope;
GRANT SELECT ON witness_outbox.commits TO goal_stock_scope;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO goal_stock_scope;
CREATE FUNCTION witness_outbox.allowed(
 target_bucket text, target_name text, target_version text, requested_action text, storage_owner text
) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $gate$
 SELECT session_user='supabase_storage_admin' AND target_bucket='users-site-assets-private' AND EXISTS (
   SELECT FROM witness_outbox.leases l
   WHERE (l.bucket,l.object_path,l.action)=(target_bucket,target_name,requested_action)
     AND l.version IS NOT DISTINCT FROM target_version AND l.expires_at>clock_timestamp()
     AND l.trace::text=current_setting('request.headers',true)::jsonb->>'sb-request-id'
     AND (CASE WHEN storage_owner IS NULL THEN
            current_setting('role',true)='authenticated'
            AND l.uid::text=current_setting('request.jwt.claims',true)::jsonb->>'sub'
            AND l.sid::text=current_setting('request.jwt.claims',true)::jsonb->>'session_id'
          ELSE requested_action='create' AND current_setting('role',true)='ecv_s49_storage_service'
            AND storage_owner=l.uid::text END)
 );
$gate$;
ALTER FUNCTION witness_outbox.allowed(text,text,text,text,text) OWNER TO goal_stock_scope;
REVOKE ALL ON FUNCTION witness_outbox.allowed(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION witness_outbox.allowed(text,text,text,text,text) TO authenticated,ecv_s49_storage_service;
CREATE FUNCTION witness_outbox.append_committed_object() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $witness$
BEGIN
  -- Stock Storage first probes as authenticated in a rolled-back statement.
  IF session_user='supabase_storage_admin' AND current_setting('role',true)='authenticated'
  THEN RETURN NEW; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'ecv_s49_storage_service'
     OR NOT witness_outbox.allowed(NEW.bucket_id,NEW.name,NULL,'create',NEW.owner_id) THEN
    RAISE insufficient_privilege;
  END IF;
  INSERT INTO witness_outbox.commits
  VALUES ((current_setting('request.headers')::jsonb->>'sb-request-id')::uuid,NEW.bucket_id,NEW.name,NEW.version,
    session_user,current_setting('role'),pg_backend_pid(),pg_current_xact_id(),
    (SELECT system_identifier::text FROM pg_control_system()),
    NEW.metadata->>'mimetype',(NEW.metadata->>'size')::int);
  RETURN NEW;
END;
$witness$;
ALTER FUNCTION witness_outbox.append_committed_object() OWNER TO goal_stock_scope;
REVOKE ALL ON FUNCTION witness_outbox.append_committed_object() FROM PUBLIC;
CREATE TRIGGER a_record_witness AFTER INSERT ON storage.objects FOR EACH ROW
EXECUTE FUNCTION witness_outbox.append_committed_object();

REVOKE ALL ON ALL TABLES IN SCHEMA storage FROM PUBLIC,anon,authenticated,ecv_s49_storage_service;
GRANT USAGE ON SCHEMA storage TO authenticated,ecv_s49_storage_service,goal_stock_scope;
GRANT SELECT,INSERT ON storage.objects TO authenticated;
GRANT SELECT,INSERT,UPDATE(archived_at) ON storage.objects TO ecv_s49_storage_service;
GRANT SELECT(id,public,file_size_limit,allowed_mime_types,versioning_status),UPDATE(versioning_status)
  ON storage.buckets TO ecv_s49_storage_service;
GRANT SELECT ON storage.objects TO goal_stock_scope;
ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY witness_bucket ON storage.buckets FOR SELECT TO ecv_s49_storage_service
  USING (session_user='supabase_storage_admin' AND id='users-site-assets-private' AND NOT public);
CREATE POLICY witness_bucket_lock ON storage.buckets FOR UPDATE TO ecv_s49_storage_service
  USING (session_user='supabase_storage_admin' AND id='users-site-assets-private' AND NOT public) WITH CHECK (false);
CREATE POLICY witness_registry_current ON storage.objects FOR SELECT TO ecv_s49_storage_service
  USING (archived_at IS NULL AND witness_outbox.allowed(bucket_id,name,NULL,'create',owner_id));
CREATE POLICY witness_registry_lock ON storage.objects FOR UPDATE TO ecv_s49_storage_service
  USING (archived_at IS NULL AND witness_outbox.allowed(bucket_id,name,NULL,'create',owner_id)) WITH CHECK (false);
CREATE POLICY witness_registry_insert ON storage.objects FOR INSERT TO ecv_s49_storage_service
  WITH CHECK(archived_at IS NULL AND is_versioned AND NOT is_delete_marker
    AND witness_outbox.allowed(bucket_id,name,NULL,'create',owner_id));
CREATE POLICY witness_caller_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (witness_outbox.allowed(bucket_id,name,NULL,'create',NULL));
CREATE POLICY witness_caller_verify ON storage.objects FOR SELECT TO authenticated
  USING (witness_outbox.allowed(bucket_id,name,version,'verify',NULL));
CREATE POLICY witness_independent_read ON storage.objects FOR SELECT TO goal_stock_scope
  USING (session_user='goal_stock_observer' AND current_setting('transaction_read_only')='on'
    AND bucket_id='users-site-assets-private');
CREATE FUNCTION witness_outbox.observe_object(expected_trace uuid) RETURNS TABLE (
 trace uuid, object_path text, version text, native_login name, effective_role text, backend_pid int,
 xid text, status text, object_xmin text, mime text, bytes int
) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $observe$
 SELECT w.trace,w.object_path,w.version,w.native_login,w.effective_role,w.backend_pid,w.xid::text,
  CASE WHEN w.source_cluster=(SELECT system_identifier::text FROM pg_control_system())
       THEN pg_xact_status(w.xid) END, o.xmin::text,w.mime,w.bytes
 FROM witness_outbox.commits w JOIN storage.objects o
   ON (o.bucket_id,o.name,o.version)=(w.bucket,w.object_path,w.version)
 WHERE session_user='goal_stock_observer' AND current_setting('transaction_read_only')='on'
   AND w.trace=expected_trace AND o.archived_at IS NULL AND NOT o.is_delete_marker;
$observe$;
ALTER FUNCTION witness_outbox.observe_object(uuid) OWNER TO goal_stock_scope;
REVOKE ALL ON FUNCTION witness_outbox.observe_object(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION witness_outbox.observe_object(uuid) TO goal_stock_observer;
INSERT INTO storage.buckets (id,name,public,versioning_status,allowed_mime_types,file_size_limit)
VALUES ('users-site-assets-private','users-site-assets-private',false,'ENABLED',ARRAY['image/png'],1048576);
`;
function jwt(uid,sid) {
 const header = Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url');
 const payload = Buffer.from(JSON.stringify({role:'authenticated',sub:uid,session_id:sid,exp:Math.floor(Date.now()/1000)+600})).toString('base64url');
 return header+'.'+payload+'.'+createHmac('sha256',env.AUTH_JWT_SECRET).update(header+'.'+payload).digest('base64url');
}
function headers(uid,sid,id) {
 return {'authorization':'Bearer '+jwt(uid,sid),'sb-request-id':id,'cache-control':'no-store'};
}
const call=(url,options)=>fetch(origin+url,{ ...options,signal:AbortSignal.timeout(4000),redirect:'error' });
const put=(name,uid,sid,id)=>call('/object/'+bucket+'/'+name,{method:'POST',
 headers:{...headers(uid,sid,id),'content-type':mime,'x-upsert':'false'},body:fixturePng});
const read=(name,version,uid,sid,id)=>call('/object/authenticated/'+bucket+'/'+name+'?versionId='+version,{headers:headers(uid,sid,id)});
async function observe(id) {
 await observer.query('BEGIN READ ONLY');
 try { return (await observer.query(observersSQL,[id])).rows; }
 finally { await observer.query('ROLLBACK'); }
}
let server;
try {
 await admin.connect();
 const { rows: [pin] } = await admin.query(`
   SELECT current_database() AS database, current_setting('server_version_num') AS version,
     current_setting('data_directory') AS directory, inet_server_addr() IS NULL AS unix_only,
     to_regclass('storage.objects') IS NOT NULL AS installed`);
 assert.deepEqual(pin, {database:'postgres',version:'170012',directory:join(root,'db'),unix_only:true,installed:restore});
 if (!restore) {
  await admin.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE authenticator NOLOGIN; CREATE ROLE service_role NOLOGIN;
   CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
  `);
  await admin.query(stockBootstrapSql);
  mkdirSync(join(root,'objects'),{mode:0o700});
 }
 const log=openSync(join(out,restore?'storage-restore.log':'storage.log'),'wx',0o600);
 try { server=spawn(join(stock,'toolchain/node-v26.13.0-linux-x64/bin/node'),[join(stock,'dist/start/server.js')],{cwd:stock,env,stdio:['ignore',log,log]}); }
 finally { closeSync(log); }
 for(let i=0;i<80;i++) {
   if(server.exitCode!==null) throw Error('Stock Storage failed to start');
   try { const response=await call('/status'); if(response.ok) break; } catch {}
   if(i===79)throw Error('Stock Storage health timeout');
   await wait(50);
 }
 if(restore) {
  const prior=JSON.parse(readFileSync(join(out,'evidence.json')));
  const id=randomUUID();
  const roleUid=randomUUID(),roleSid=randomUUID();
  await admin.query(`INSERT INTO witness_outbox.leases VALUES($1,'verify',$2,$3,$4,$5,$6,clock_timestamp()+interval '5 minutes')`,
   [id,bucket,prior.objectPath,roleUid,roleSid,prior.metadata.version]);
  await observer.connect();
  const rows=await observe(prior.metadata.trace);
  // The restored logical row has a different xmin. Compare durable witness fields and fixed bytes.
  assert.equal(rows[0].version,prior.metadata.version);
  assert.equal(rows[0].native_login,prior.metadata.native_login);
  assert.equal(rows[0].status,null);
  const response=await read(prior.objectPath,prior.metadata.version,roleUid,roleSid,id);
  assert.equal(response.status,200);
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.equal(sha(bytes),prior.sha256);
  assert.equal(response.headers.get('content-type'),mime);
  const record={restored:true,originalWitnessPreserved:true,fixedVersion:rows[0].version,sha256:sha(bytes),mime,hostedStorage:false};
  writeFileSync(join(out,'restore-evidence.json'),JSON.stringify(record,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(record));
 } else {
  await admin.query(policySQL);
  await observer.connect();
  await admin.query(`INSERT INTO witness_outbox.leases VALUES
     ($1,'create',$2,$3,$4,$5,NULL,clock_timestamp()+interval '5 minutes'),
     ($6,'create',$2,$7,$4,$5,NULL,clock_timestamp()+interval '5 minutes')`,
     [trace,bucket,path,writer,writerSession,failTrace,failPath]);
  const denied=await put(path,foreign,foreignSession,trace);
  assert.ok(!denied.ok);
  await denied.body?.cancel();
  assert.deepEqual(await observe(trace),[]);
  const accepted=await put(path,writer,writerSession,trace);
  const acceptedText=await accepted.text();
  assert.ok(accepted.ok,accepted.status+' '+acceptedText);
  const [metadata]=await observe(trace);
  assert.ok(metadata);
  assert.equal(metadata.status,'committed');
  assert.equal(metadata.native_login,storageLogin);
  assert.equal(metadata.effective_role,'ecv_s49_storage_service');
  assert.equal(BigInt(metadata.xid)%4294967296n,BigInt(metadata.object_xmin));
  assert.equal(metadata.mime,mime);
  assert.equal(metadata.bytes,fixturePng.length);
  assert.deepEqual((await observer.query(observersSQL,[trace])).rows,[]);
  assert.deepEqual(await observe(randomUUID()),[]);
  await assert.rejects(observer.query('DELETE FROM witness_outbox.commits'),{code:'42501'});
  await assert.rejects(observer.query('SELECT xmin FROM storage.objects'),{code:'42501'});
  await assert.rejects(observer.query('SELECT * FROM witness_outbox.leases'),{code:'42501'});
  await admin.query(`INSERT INTO witness_outbox.leases VALUES($1,'verify',$2,$3,$4,$5,$6,clock_timestamp()+interval '5 minutes')`,
   [readTrace,bucket,path,verifier,verifierSession,metadata.version]);
  const unauthorized=await read(path,metadata.version,foreign,foreignSession,readTrace);
  assert.ok(!unauthorized.ok);
  await unauthorized.body?.cancel();
  const response=await read(path,metadata.version,verifier,verifierSession,readTrace);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),mime);
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes,fixturePng);
  await admin.query(`CREATE FUNCTION witness_outbox.reject_synthetic_write() RETURNS trigger
  LANGUAGE plpgsql SET search_path='' AS $fault$
  BEGIN
   IF current_setting('role', true)='ecv_s49_storage_service' AND NEW.name LIKE 'bob/%' THEN RAISE EXCEPTION 'injected after witness write'; END IF;
   RETURN NEW;
  END;
  $fault$;
  REVOKE ALL ON FUNCTION witness_outbox.reject_synthetic_write() FROM PUBLIC;
  CREATE TRIGGER z_injected_rollback AFTER INSERT ON storage.objects
   FOR EACH ROW EXECUTE FUNCTION witness_outbox.reject_synthetic_write();`);
  const failed=await put(failPath,writer,writerSession,failTrace);
  assert.ok(!failed.ok);
  await failed.body?.cancel();
  assert.deepEqual(await observe(failTrace),[]);
  assert.equal((await admin.query('SELECT count(*)::int AS count FROM witness_outbox.commits')).rows[0].count,1);
  assert.equal((await admin.query('SELECT count(*)::int AS count FROM storage.objects WHERE name=$1',[failPath])).rows[0].count,0);
  const record={storageVersion:'1.98.0',environment:'dedicated OVH Dev loopback',hostedStorage:false,syntheticJWT:true,
    objectPath:path,metadata,sha256:sha(bytes),mime,crossTenantUploadDenied:true,crossTenantReadDenied:true,rollbackNoWitness:true};
  writeFileSync(join(out,'evidence.json'),JSON.stringify(record,null,2)+'\n',{mode:0o600});
  writeFileSync(join(out,'prototype.sql'),policySQL,{mode:0o600});
  console.log(JSON.stringify(record));
 }
} finally {
 if(server&&server.exitCode===null) {
  const exited=once(server,'close'); server.kill('SIGTERM');
  const force=setTimeout(()=>server.kill('SIGKILL'),1800);
  await exited; clearTimeout(force);
 }
 await Promise.allSettled([observer.end(),admin.end()]);
}
