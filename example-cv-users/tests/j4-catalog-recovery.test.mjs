import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {backupShape,recoveryTools,stageVerifiedBackup} from '../scripts/j2/native-recovery.mjs';
import {test} from 'node:test';
import {readJ4RecoveryCatalog,verifyJ4CatalogRecovery} from '../scripts/j4/catalog-recovery.mjs';
import {prepareJ4RestoreRead} from '../scripts/j4/restore-read.mjs';
import {issuer,literal,project} from '../scripts/j1-a/sql.mjs';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {assetKinds} from '../lib/assets/contract.ts';
import {nativeFileBackendRoot} from '../scripts/j4/file-backup.mjs';
import {j4LinuxTools,j4LinuxToolsConfigured} from './fixtures/j4-linux-tools.mjs';

const run='j4-'+'a'.repeat(16);
const sites=[randomUUID(),randomUUID()];
const target={run,identity:'c'.repeat(64),nativeRun:randomUUID(),sites};
const rows=assetKinds.map((kind,index)=>({siteId:sites[index%2],assetId:randomUUID(),objectVersion:randomUUID(),
  nativeVersion:randomUUID(),kind,size:300,sha256:'a'.repeat(64),verifierSHA:'b'.repeat(64),originalKey:randomUUID(),
  intentSHA:'c'.repeat(64),registryId:randomUUID(),registryXid:String(400+index),registryOwner:randomUUID(),sourceCommit:true}));
const history=[
  {siteId:rows[0].siteId,assetId:rows[0].assetId,slot:'avatar',requestId:randomUUID(),revision:1,audit:true,receipt:true},
  {siteId:rows[0].siteId,assetId:null,slot:'avatar',requestId:randomUUID(),revision:2,audit:true,receipt:true},
];
const source={rows,history,assets:rows.length,registry:rows.length,cluster:'1'.repeat(64),marker:run};
const restore={...source,cluster:'2'.repeat(64),marker:run+'-restore',rows:rows.map(row=>({...row,sourceCommit:null}))};

test('J4 catalog SQL independently fences both clusters and reads source transaction status only in the source',()=>{
  const before=readJ4RecoveryCatalog({...target,label:'source'});
  const after=readJ4RecoveryCatalog({...target,label:'restore'});
  for(const sql of [before,after]){
    assert.match(sql,/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
    assert.match(sql,/current_database\(\)<>'ecv_s49_r02'/);
    assert.match(sql,/s49_native_permits WHERE revoked_at IS NULL/);
    assert.match(sql,/J4_CATALOG_NOT_CLOSED/);
    assert.match(sql,/COMMIT|ROLLBACK;/);
    assert.doesNotMatch(sql,/\bGRANT EXECUTE|ALTER ROLE|DELETE FROM|INSERT INTO/);
  }
  assert.match(before,/pg_xact_status\(creation.registry_xid\)/);
  assert.doesNotMatch(after,/pg_xact_status\(/);
  assert.match(after,/-restore\/pgsock/);
  assert.throws(()=>readJ4RecoveryCatalog({...target,label:'restore',sites:[sites[0],sites[0]]}),/J4_CATALOG_SITE_SCOPE/);
  assert.throws(()=>readJ4RecoveryCatalog({...target,label:'restore',nativeRun:'strange'}),/J4_CATALOG_UUID/);
});

test('J4 archive proof preserves ready objects, immutable native versions, old references and removal history',()=>{
  const files=verifyJ4CatalogRecovery(run,source,restore);
  assert.deepEqual(files.map(row=>row.assetId).sort(),rows.map(row=>row.assetId).sort());
  assert.equal(files.filter(row=>row.mime==='application/pdf').length,2);
  assert.throws(()=>verifyJ4CatalogRecovery(run,{...source,registry:rows.length+1},restore),/J4_CATALOG_ORPHANED_REGISTRY/);
  assert.throws(()=>verifyJ4CatalogRecovery(run,{...source,assets:rows.length+1},restore),/J4_CATALOG_PENDING_OR_UNBOUND/);
  assert.throws(()=>verifyJ4CatalogRecovery(run,source,{...restore,cluster:source.cluster}),/J4_CATALOG_SAME_CLUSTER/);
  const stale=structuredClone(restore);
  stale.rows[1].nativeVersion=randomUUID();
  assert.throws(()=>verifyJ4CatalogRecovery(run,source,stale),/J4_CATALOG_RESTORED_DRIFT/);
  const unaudited=structuredClone(restore);
  unaudited.history[1].audit=null;
  assert.throws(()=>verifyJ4CatalogRecovery(run,source,unaudited),/J4_CATALOG_REFERENCE_AUDIT/);
  const wrongSite=structuredClone(restore);
  wrongSite.history[0].siteId=sites[1];
  assert.throws(()=>verifyJ4CatalogRecovery(run,source,wrongSite),/J4_CATALOG_HISTORY_ASSET_SCOPE/);
  const rollback=structuredClone(source);
  rollback.rows[0].sourceCommit=false;
  assert.throws(()=>verifyJ4CatalogRecovery(run,rollback,restore),/J4_CATALOG_SOURCE_COMMIT/);
});


function recoveryReadInput({run,source,restore,owners,expiresAt}){
  const manifest=verifyJ4CatalogRecovery(run,source,restore);
  return {run,source,restore,owners,expiresAt,bytes:{manifest,sha256:sha256(JSON.stringify(manifest))}};
}

function ownerFor(run,siteId){
  return {siteId,uid:randomUUID(),sid:randomUUID(),grantId:randomUUID(),proofId:randomUUID(),generation:'native-'+run+'-restore'};
}

test('J4 restore authority binds compared catalog, bytes, fresh grant generation and exact owner pairs',()=>{
  const owners=sites.map(id=>ownerFor(run,id));
  const input=recoveryReadInput({run,source,restore,owners,expiresAt:1});
  const candidate=prepareJ4RestoreRead({...input,owners:owners.map(owner=>({...owner,token:'synthetic-secret-do-not-retain'}))});
  assert.doesNotMatch(JSON.stringify(candidate),/synthetic-secret-do-not-retain/);
  assert.equal(candidate.tickets.length,rows.length);
  assert.equal(candidate.tickets.filter(ticket=>ticket.file.mime==='application/pdf').length,2);
  assert.ok(candidate.tickets.every(ticket=>ticket.file.siteId===ticket.owner.siteId));
  assert.match(candidate.open,/FOR SELECT TO authenticated/);
  assert.match(candidate.open,/ALTER POLICY s49_native_read ON storage[.]objects TO ecv_s49_scope_reader/);
  assert.match(candidate.close,/ALTER POLICY s49_native_read ON storage[.]objects TO authenticated/);
  assert.doesNotMatch(candidate.open,/GRANT EXECUTE ON FUNCTION s49_storage_gate[.]allow_object/);
  assert.doesNotMatch(candidate.open,/pg_xact_status|GRANT (?:INSERT|UPDATE|DELETE)|DISABLE ROW LEVEL SECURITY/);
  assert.match(candidate.close,/J4_RESTORE_READ_WRONG_WINDOW/);
  assert.throws(()=>prepareJ4RestoreRead({...input,bytes:{...input.bytes,sha256:'0'.repeat(64)}}),/BYTE_WITNESS/);
  const bad=structuredClone(input.bytes.manifest);
  bad[0].nativeVersion=randomUUID();
  assert.throws(()=>prepareJ4RestoreRead({...input,bytes:{manifest:bad,sha256:sha256(JSON.stringify(bad))}}),/BYTE_BINDING/);
  assert.throws(()=>prepareJ4RestoreRead({...input,owners:[owners[0],{...owners[1],sid:owners[0].sid}]}),/OWNER_sid/);
  assert.throws(()=>prepareJ4RestoreRead({...input,owners:[owners[0],{...owners[1],generation:'native-'+run}]}),/GENERATION/);
});

const nativeConfig=process.env.J3_TEST_PG_TOOLS;
test('J4 PostgreSQL catalog rehearsal validates a committed source and an independent restored catalog',
  {skip:!j4LinuxToolsConfigured&&(process.platform!=='darwin'||!nativeConfig),timeout:60_000},async()=>{
    const {execFileSync}=await import('node:child_process');
    const {randomBytes}=await import('node:crypto');
    const {existsSync,lstatSync,mkdirSync,rmSync,writeFileSync}=await import('node:fs');
    const {join}=await import('node:path');
    const {nativeBinaries,safeEnv}=await import('../scripts/j1-a/inputs.mjs');
    const {dbTarget}=await import('../scripts/j1-a/target.mjs');
    function darwinTools(){
      const native=nativeBinaries(JSON.parse(readFileSync(nativeConfig)).tools);
      return {...native,...recoveryTools(native.psql)};
    }
    const tools=j4LinuxToolsConfigured?j4LinuxTools():darwinTools();
    const localRun='j4-'+randomBytes(8).toString('hex');
    const folder=nativeFileBackendRoot(localRun);
    const archiveRoot=folder+'-backup';
    mkdirSync(archiveRoot,{mode:0o700});
    const archive=join(archiveRoot,'foundation.dump');
    let archiveReceipt;
    const asset=rows[0],historyKey=history[0].requestId,removedKey=history[1].requestId;
    const owners=sites.map(id=>ownerFor(localRun,id));
    function readCatalog(label,before){
      const marker=localRun+(label==='source'?'':'-restore');
      const targetDb=dbTarget(marker,tools,{sql(){}});
      const {root,data:pg,socket}=targetDb;
      assert.equal(root,label==='source'?folder:folder+'-restore');
      assert.equal(targetDb.port,55474);
      assert.throws(()=>dbTarget(marker,tools,{sql(){}}),{code:'EEXIST'});
      const sql=(input,db='ecv_s49_r02')=>targetDb.queryDatabase(db,input);
      try{
        targetDb.start();
        const log=sql("SELECT pg_current_logfile('jsonlog');",'postgres').trim();
        assert.match(log,/^log\/postgresql-[0-9_-]+[.]json$/);
        assert.equal(lstatSync(join(pg,log)).mode&0o777,0o600);
        sql('CREATE DATABASE ecv_s49_r02;','postgres');
        assert.throws(()=>targetDb.recoveryCommand('pg_dump','ecv_s49_r02',['--host=invalid']),/J4_RECOVERY_/);
        if(label==='restore'){
          const staged=join(root,'restore.dump');
          stageVerifiedBackup(archive,archiveReceipt,staged);
          targetDb.recoveryCommand('pg_restore','ecv_s49_r02',['--single-transaction','--exit-on-error','--clean','--if-exists',staged]);
        }else{
          sql(`
            CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA site_private; CREATE SCHEMA site_data;
            CREATE TABLE auth.sessions(id uuid,user_id uuid,not_after timestamptz); CREATE TABLE auth.refresh_tokens(id uuid);
            CREATE TABLE auth.users(id uuid,email_confirmed_at timestamptz,is_anonymous boolean,banned_until timestamptz);
            CREATE TABLE site_private.business_session_grants(id uuid,auth_user_id uuid,auth_session_id uuid,security_epoch bigint,
              purpose text,issued_at timestamptz,last_renewed_at timestamptz,expires_at timestamptz,absolute_expires_at timestamptz,
              issuer_version text,revoked_at timestamptz,reason text);
            CREATE TABLE site_private.proof_generations(key_id text,not_before timestamptz,verify_until timestamptz,revoked_at timestamptz);
            CREATE TABLE site_private.user_security_state(auth_user_id uuid,security_epoch bigint,business_enabled boolean,
              security_hold boolean,hold_reason text);
            CREATE TABLE site_private.grant_proofs(proof_id uuid,auth_user_id uuid,auth_session_id uuid,security_epoch bigint,
              key_id text,project_ref text,action text,consumed_at timestamptz,grant_result jsonb);
            CREATE TABLE site_data.sites(id uuid,owner_auth_user_id uuid,status text,deleted_at timestamptz);
            CREATE TABLE site_data.site_members(site_id uuid,auth_user_id uuid,role text,state text);
            CREATE TABLE site_data.site_publications(site_id uuid,state text);
            ${owners.map(owner=>`INSERT INTO site_data.sites VALUES ('${owner.siteId}','${owner.uid}','active',NULL);
              INSERT INTO site_data.site_members VALUES ('${owner.siteId}','${owner.uid}','owner','active');
              INSERT INTO site_data.site_publications VALUES ('${owner.siteId}','unpublished');`).join('\n')}
            CREATE TABLE site_private.business_runtime AS SELECT true AS singleton,false AS enabled,false AS proof_verifier_ready,
              '${project}'::text AS project_ref,'${issuer}'::text AS auth_issuer;
            CREATE TABLE site_private.text_publication_runtime AS SELECT true AS singleton,false AS write_enabled,
              false AS public_read_enabled,false AS outbox_enabled;
            CREATE TABLE site_private.s49_asset_runtime AS SELECT true AS singleton,false AS enabled;
            CREATE TABLE site_private.s49_native_runs(id uuid,closed_at timestamptz,worker_uid uuid,worker_sid uuid,generation text);
            CREATE TABLE site_private.s49_run_owners(owner_sid uuid,grant_id uuid);
            CREATE TABLE site_private.s49_native_permits(id uuid,run_id uuid,site_id uuid,asset_id uuid,prepare_key uuid,revoked_at timestamptz);
            CREATE TABLE site_private.s49_files(site_id uuid,asset_id uuid,object_version uuid,kind text,byte_size integer,sha256 text,display_name text);
            CREATE TABLE site_private.s49_ready_files(site_id uuid,asset_id uuid,object_version uuid,native_version uuid,
              verifier_sha256 text,upload_request_id uuid);
            CREATE TABLE site_private.s49_file_operations(site_id uuid,asset_id uuid,request_id uuid,fingerprint text,kind text);
            CREATE TABLE site_private.s49_file_receipts(site_id uuid,asset_id uuid,request_id uuid,state text,revision bigint);
            CREATE TABLE site_private.s49_file_revisions(site_id uuid,asset_id uuid,request_id uuid,slot text,revision bigint);
            CREATE TABLE site_private.s49_file_audit(site_id uuid,request_id uuid,revision bigint);
            CREATE TABLE site_private.s49_native_creations(permit_id uuid,native_version uuid,registry_xid xid8);
            CREATE TABLE storage.buckets(id text,public boolean,versioning_status text);
            CREATE TABLE storage.objects(id uuid,bucket_id text,name text,version text,owner_id text,
              is_versioned boolean DEFAULT true,is_delete_marker boolean DEFAULT false);
            INSERT INTO storage.buckets VALUES('users-site-assets-private',false,'ENABLED');
          `);
          const permit=randomUUID();
          sql(`BEGIN;
            INSERT INTO site_private.s49_native_runs VALUES('${target.nativeRun}',now(),'${asset.registryOwner}',
              '${randomUUID()}','native-${localRun}');
            INSERT INTO site_private.s49_native_permits VALUES('${permit}','${target.nativeRun}','${asset.siteId}','${asset.assetId}','${asset.originalKey}',now());
            INSERT INTO site_private.s49_files VALUES('${asset.siteId}','${asset.assetId}','${asset.objectVersion}','avatar',${asset.size},'${asset.sha256}','Restored avatar.png');
            INSERT INTO site_private.s49_ready_files VALUES('${asset.siteId}','${asset.assetId}','${asset.objectVersion}',
              '${asset.nativeVersion}','${asset.verifierSHA}','${asset.originalKey}');
            INSERT INTO site_private.s49_file_operations VALUES('${asset.siteId}','${asset.assetId}','${asset.originalKey}','${asset.intentSHA}','upload');
            INSERT INTO site_private.s49_file_receipts VALUES('${asset.siteId}','${asset.assetId}','${asset.originalKey}','ready',NULL),
              ('${asset.siteId}','${asset.assetId}','${historyKey}','ready',1),('${asset.siteId}',NULL,'${removedKey}','ready',2);
            INSERT INTO site_private.s49_file_revisions VALUES('${asset.siteId}','${asset.assetId}','${historyKey}','avatar',1),
              ('${asset.siteId}',NULL,'${removedKey}','avatar',2);
            INSERT INTO site_private.s49_file_audit VALUES('${asset.siteId}','${historyKey}',1),('${asset.siteId}','${removedKey}',2);
            INSERT INTO site_private.s49_native_creations VALUES('${permit}','${asset.nativeVersion}',pg_current_xact_id());
            INSERT INTO storage.objects VALUES('${asset.registryId}','users-site-assets-private',
              '${asset.siteId}/${asset.assetId}/${asset.objectVersion}.png','${asset.nativeVersion}','${asset.registryOwner}');
            COMMIT;`);
        }
        const identity=sql(`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`).trim();
        const query=readJ4RecoveryCatalog({...target,run:localRun,label,identity});
        const catalog=JSON.parse(sql(query));
        const held=randomUUID();
        sql(`INSERT INTO auth.sessions VALUES('${held}');`);
        assert.throws(()=>sql(query),/J1_A_NATIVE_PSQL/);
        sql(`DELETE FROM auth.sessions WHERE id='${held}';`);
        if(label==='source'){
          const backup=join(root,'foundation.dump');
          writeFileSync(backup,'',{flag:'wx',mode:0o600});
          targetDb.recoveryCommand('pg_dump','ecv_s49_r02',['--format=custom','--file='+backup]);
          archiveReceipt=backupShape(backup);
          stageVerifiedBackup(backup,archiveReceipt,archive);
          assert.deepEqual(JSON.parse(sql(query)),catalog);
        }else{
          const checkedSql=input=>execFileSync(tools.psql.path,['-XqAtw','-v','ON_ERROR_STOP=1','-h',socket,
            '-p',String(targetDb.port),'-d','ecv_s49_r02','-U','supabase_admin'],{
            cwd:root,env:safeEnv,input,encoding:'utf8',timeout:12000,stdio:['pipe','pipe','pipe'],
          });
          verifyRestoredAccess({run:localRun,source:before,restore:catalog,owners,sql:checkedSql});
        }
        return catalog;
      }finally{
        targetDb.stop();
        assert.ok(!existsSync(join(pg,'postmaster.pid'))&&!existsSync(join(socket,'.s.PGSQL.55474')));
        targetDb.remove();
      }
    }
    try{
      const before=readCatalog('source');
      assert.equal(before.rows.length,1);
      assert.equal(before.rows[0].sourceCommit,true);
      const after=readCatalog('restore',before);
      assert.equal(after.rows[0].sourceCommit,null);
      assert.equal(verifyJ4CatalogRecovery(localRun,before,after)[0].nativeVersion,asset.nativeVersion);
    }finally{rmSync(archiveRoot,{recursive:true});}
  });

function verifyRestoredAccess({run,source,restore,owners,sql}){
  const generation=owners[0].generation;
  const oldSid=randomUUID(),oldGrant=randomUUID();
  const storageSource=readFileSync(new URL('../supabase/candidates/s49/02-native-binding-review.sql',import.meta.url),'utf8');
  const liveAuth=storageSource.match(/CREATE FUNCTION site_private[.]s49_live_auth_session\(.*?(?=CREATE FUNCTION site_private[.]s49_native_lease_scope\()/s)?.[0];
  assert.ok(liveAuth,'J4_FIXTURE_S49_LIVE_SESSION_SQL');
  const m7=readFileSync(new URL('../supabase/migrations/20261111045535_s3_private_service_identity.sql',import.meta.url),'utf8');
  const internalAuth=m7.match(/CREATE OR REPLACE FUNCTION site_private[.]auth_source_identity\(.*?(?=CREATE OR REPLACE FUNCTION site_private[.]register_business_ticket\()/s)?.[0];
  assert.ok(internalAuth,'J4_FIXTURE_INTERNAL_SESSION_SQL');
  sql(`
    CREATE ROLE postgres NOSUPERUSER BYPASSRLS;
    CREATE ROLE supabase_storage_admin LOGIN NOINHERIT;
    CREATE ROLE ecv_s49_scope_reader NOLOGIN NOINHERIT;
    CREATE ROLE ecv_s49_owner_repository NOLOGIN NOINHERIT;
    CREATE ROLE ecv_s3_internal_api_login LOGIN NOINHERIT;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticator NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    GRANT authenticated TO supabase_storage_admin,ecv_s3_internal_api_login WITH INHERIT FALSE, SET TRUE;
    CREATE SCHEMA site_api;
    REVOKE ALL ON SCHEMA site_api FROM PUBLIC;
    GRANT USAGE ON SCHEMA site_api TO authenticated,ecv_s49_owner_repository;
    CREATE SCHEMA s49_storage_gate AUTHORIZATION ecv_s49_scope_reader;
    REVOKE ALL ON SCHEMA s49_storage_gate FROM PUBLIC;
    GRANT USAGE ON SCHEMA s49_storage_gate,storage TO authenticated;
    GRANT USAGE ON SCHEMA site_private,site_data TO ecv_s49_scope_reader,ecv_s49_owner_repository;
    GRANT SELECT ON site_data.sites,site_data.site_members,site_data.site_publications,
      site_private.business_runtime,site_private.text_publication_runtime,site_private.business_session_grants,
      site_private.user_security_state,site_private.proof_generations,site_private.grant_proofs,
      site_private.s49_files,site_private.s49_ready_files,site_private.s49_native_runs,site_private.s49_native_permits
      TO ecv_s49_scope_reader,ecv_s49_owner_repository;
    GRANT SELECT ON site_private.s49_file_revisions TO ecv_s49_owner_repository;
    GRANT USAGE ON SCHEMA auth TO postgres;
    GRANT SELECT ON auth.users,auth.sessions TO postgres;
    ${internalAuth.replace('http://127.0.0.1:56321/auth/v1',issuer)}
    ALTER FUNCTION site_private.auth_source_identity() OWNER TO postgres;
    REVOKE ALL ON FUNCTION site_private.auth_source_identity() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION site_private.auth_source_identity() TO ecv_s49_owner_repository;
    CREATE FUNCTION site_private.s49_project_ids(uuid) RETURNS uuid[] LANGUAGE sql AS 'SELECT ARRAY[]::uuid[]';
    REVOKE ALL ON FUNCTION site_private.s49_project_ids(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION site_private.s49_project_ids(uuid) TO ecv_s49_owner_repository;
    ${liveAuth}
    GRANT EXECUTE ON FUNCTION site_private.s49_live_auth_session(uuid,uuid) TO ecv_s49_scope_reader;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects FORCE ROW LEVEL SECURITY;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE POLICY s49_native_read ON storage.objects FOR SELECT TO authenticated USING(false);
    INSERT INTO site_private.s49_run_owners VALUES ('${oldSid}','${oldGrant}');
    INSERT INTO site_private.proof_generations VALUES ('${generation}',now()-interval '1 minute',now()+interval '5 minutes',NULL);
    ${owners.map(owner=>`
      INSERT INTO auth.users VALUES ('${owner.uid}',now(),false,NULL);
      INSERT INTO auth.sessions VALUES ('${owner.sid}','${owner.uid}',now()+interval '5 minutes');
      INSERT INTO site_private.business_session_grants VALUES ('${owner.grantId}','${owner.uid}','${owner.sid}',0,'business',
        now(),now(),now()+interval '4 minutes',now()+interval '5 minutes','r3-ticket-v1:${generation}',NULL);
      INSERT INTO site_private.user_security_state VALUES ('${owner.uid}',0,true,false,'none');
      INSERT INTO site_private.grant_proofs VALUES ('${owner.proofId}','${owner.uid}','${owner.sid}',0,
        '${generation}','${project}','issue',now(),jsonb_build_object('grant_id','${owner.grantId}'));
      `).join('\n')}
  `);
  const deadline=Number(sql('SELECT extract(epoch FROM now())::bigint;').trim())+80;
  const input=recoveryReadInput({run,source,restore,owners,expiresAt:deadline});
  const candidate=prepareJ4RestoreRead(input);
  const [ticket]=candidate.tickets;
  const {owner,file,objectKey,ticketId}=ticket;
  const trace=randomUUID();
  const wrong=owners.find(row=>row.uid!==owner.uid);
  const sqlExpect=(sqlText,code)=>assert.throws(()=>sql(sqlText),error=>String(error.stderr).includes(code));
  const nativePath=ticket.path;
  assert.equal(nativePath,'/object/authenticated/users-site-assets-private/'+objectKey+'?versionId='+file.nativeVersion);
  const selector='SELECT count(*) FROM storage.objects;';
  const makeRead=({uid=owner.uid,sid=owner.sid,id=trace,grant=ticketId,path=nativePath,method='GET',operation='storage.object.get_authenticated',
    relation=selector,sessionRole='supabase_storage_admin',expires=deadline,isolation='read committed'}={})=>{
    const claims=JSON.stringify({sub:uid,session_id:sid,exp:expires,iss:issuer,aud:'authenticated',role:'authenticated',
      is_anonymous:false,amr:[{method:'password'}]});
    return `BEGIN ISOLATION LEVEL ${isolation};
    SET SESSION AUTHORIZATION ${sessionRole};
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims TO ${literal(claims)};
    SET LOCAL request.headers TO ${literal(JSON.stringify({'sb-request-id':id,'x-ecv-restore-ticket':grant}))};
    SET LOCAL request.path TO ${literal(path)};
    SET LOCAL request.method TO ${literal(method)};
    SET LOCAL storage.operation TO ${literal(operation)};
    ${relation}
    ROLLBACK;
    RESET SESSION AUTHORIZATION;`;
  };
  assert.equal(sql(makeRead()).trim(),'0');
  sqlExpect(prepareJ4RestoreRead({...input,owners:owners.map(row=>row.uid===owner.uid?{...row,sid:oldSid}:row)}).open,
    'J4_RESTORE_READ_INSTALL_SCOPE');
  sql(candidate.open);
  assert.equal(sql(makeRead()).trim(),'1');
  const catalogSql=(options={})=>makeRead({sessionRole:'ecv_s3_internal_api_login',
    relation:'SELECT site_api.j4_restored_catalog();',...options});
  const ownCatalog=JSON.parse(sql(catalogSql()));
  assert.deepEqual(ownCatalog.authority,{uid:owner.uid,sid:owner.sid,siteId:owner.siteId,grantId:owner.grantId});
  assert.deepEqual(ownCatalog.catalog,{siteId:owner.siteId,projectIds:[],capabilities:{png:false,pdf:false,reference:false},
    revision:2,references:{},files:[{id:file.assetId,name:'Restored avatar.png',state:'ready',kind:file.kind,size:file.size,sha256:file.sha256}]});
  const otherCatalog=JSON.parse(sql(catalogSql({uid:wrong.uid,sid:wrong.sid})));
  assert.equal(otherCatalog.catalog.siteId,wrong.siteId);
  assert.deepEqual(otherCatalog.catalog.files,[]);
  sqlExpect(catalogSql({sid:oldSid}),'BUSINESS_DENIED');
  sqlExpect(catalogSql({sessionRole:'authenticated'}),'BUSINESS_DENIED');
  for(const args of [{uid:wrong.uid,sid:wrong.sid},{sid:oldSid},{id:'bad-trace'},{grant:randomUUID()},{path:nativePath.split('?')[0]},
    {path:nativePath.replace(file.nativeVersion,randomUUID())},{path:nativePath.replace(file.siteId,wrong.siteId)},
    {method:'POST'},{operation:'storage.object.signed_url'},{sessionRole:'authenticated'},{expires:deadline-1000},
    {isolation:'repeatable read'}]){
    assert.equal(sql(makeRead(args)).trim(),'0',JSON.stringify(args));
  }
  sqlExpect(makeRead({relation:'SELECT count(*) FROM j4_restore_read.tickets;'}),'permission denied');
  sqlExpect(makeRead({relation:'DELETE FROM storage.objects;'}),'permission denied');
  sqlExpect('BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM storage.objects; ROLLBACK;','permission denied');
  sqlExpect(prepareJ4RestoreRead(input).close,'J4_RESTORE_READ_WRONG_WINDOW');
  const revoke=`UPDATE site_private.business_session_grants SET revoked_at=now() WHERE id='${owner.grantId}';`;
  assert.deepEqual(sql(makeRead()+revoke+makeRead()).trim().split('\n'),['1','0']);
  sqlExpect(catalogSql(),'BUSINESS_DENIED');
  sql(`UPDATE site_private.business_session_grants SET revoked_at=NULL WHERE id='${owner.grantId}';`);
  assert.equal(sql(makeRead()).trim(),'1');
  sql("UPDATE j4_restore_read.tickets SET expires_at=now()-interval '1 second';");
  assert.equal(sql(makeRead()).trim(),'0');
  sql(`UPDATE j4_restore_read.tickets SET expires_at=to_timestamp(${deadline});`);
  assert.equal(sql(makeRead()).trim(),'1');
  sql(`UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id='${owner.sid}';`);
  assert.equal(sql(makeRead()).trim(),'0');
  sql(`UPDATE auth.sessions SET not_after=now()+interval '5 minutes' WHERE id='${owner.sid}';`);
  assert.equal(sql(makeRead()).trim(),'1');
  sql(`UPDATE site_private.s49_asset_runtime SET enabled=true;`);
  assert.equal(sql(makeRead()).trim(),'0');
  sql(`UPDATE site_private.s49_asset_runtime SET enabled=false;`);
  assert.equal(sql(makeRead()).trim(),'1');
  sql(candidate.close);
  sql(candidate.close);
  assert.equal(sql(makeRead()).trim(),'0');
  assert.deepEqual(JSON.parse(sql(candidate.observeClosed)),{writeGatesClosed:true,activeGrants:0,activeGenerations:0,
    ticketsRemoved:true,policyRemoved:true,legacyPolicyRestored:true,functionRemoved:true,runtimeAclRemoved:true});
}
