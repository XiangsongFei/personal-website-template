import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {readJ4RecoveryCatalog,verifyJ4CatalogRecovery} from '../scripts/j4/catalog-recovery.mjs';
import {assetKinds} from '../lib/assets/contract.ts';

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

const nativeConfig=process.env.J3_TEST_PG_TOOLS;
test('J4 PostgreSQL catalog rehearsal validates a committed source and an independent restored catalog',
  {skip:process.platform!=='darwin'||!nativeConfig,timeout:60_000},async()=>{
    const {execFileSync}=await import('node:child_process');
    const {randomBytes}=await import('node:crypto');
    const {existsSync,mkdirSync,readFileSync,rmSync}=await import('node:fs');
    const {join}=await import('node:path');
    const {nativeBinaries,safeEnv}=await import('../scripts/j1-a/inputs.mjs');
    const tools=nativeBinaries(JSON.parse(readFileSync(nativeConfig)).tools);
    const localRun='j4-'+randomBytes(8).toString('hex');
    const asset=rows[0],historyKey=history[0].requestId,removedKey=history[1].requestId;
    function readCatalog(label,xid){
      const marker=localRun+(label==='source'?'':'-restore');
      const root='/private/tmp/ecv-'+marker;
      mkdirSync(root,{mode:0o700});
      const pg=join(root,'pg'),socket=join(root,'pgsock');
      const call=(key,args,input)=>execFileSync(tools[key].path,args,{
        cwd:root,env:safeEnv,input,encoding:'utf8',timeout:12000,stdio:['pipe','pipe','pipe'],
      });
      const sql=(input,db='ecv_s49_r02')=>call('psql',['-XqAtw','-v','ON_ERROR_STOP=1',
        '-h',socket,'-p','55474','-d',db,'-U','supabase_admin'],input);
      try{
        mkdirSync(socket,{mode:0o700});
        call('initdb',['-D',pg,'-U','supabase_admin','--auth-local=trust','--auth-host=reject','--no-locale']);
        call('pg_ctl',['-D',pg,'-l',join(root,'postgres.log'),'-o',
          `-c listen_addresses='' -k ${socket} -p 55474 -c unix_socket_permissions=0700 -c j1a.run=${marker}`,'-w','start']);
        sql('CREATE DATABASE ecv_s49_r02;','postgres');
        sql(`
          CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA site_private; CREATE SCHEMA site_data;
          CREATE TABLE auth.sessions(id uuid); CREATE TABLE auth.refresh_tokens(id uuid);
          CREATE TABLE site_private.business_session_grants(revoked_at timestamptz);
          CREATE TABLE site_private.proof_generations(revoked_at timestamptz);
          CREATE TABLE site_data.sites(id uuid);
          INSERT INTO site_data.sites VALUES ('${sites[0]}'),('${sites[1]}');
          CREATE TABLE site_private.business_runtime AS SELECT true AS singleton,false AS enabled,false AS proof_verifier_ready;
          CREATE TABLE site_private.text_publication_runtime AS SELECT true AS singleton,false AS write_enabled,
            false AS public_read_enabled,false AS outbox_enabled;
          CREATE TABLE site_private.s49_asset_runtime AS SELECT true AS singleton,false AS enabled;
          CREATE TABLE site_private.s49_native_runs(id uuid,closed_at timestamptz,worker_uid uuid);
          CREATE TABLE site_private.s49_native_permits(id uuid,run_id uuid,site_id uuid,asset_id uuid,prepare_key uuid,revoked_at timestamptz);
          CREATE TABLE site_private.s49_files(site_id uuid,asset_id uuid,object_version uuid,kind text,byte_size integer,sha256 text);
          CREATE TABLE site_private.s49_ready_files(site_id uuid,asset_id uuid,object_version uuid,native_version uuid,
            verifier_sha256 text,upload_request_id uuid);
          CREATE TABLE site_private.s49_file_operations(site_id uuid,asset_id uuid,request_id uuid,fingerprint text,kind text);
          CREATE TABLE site_private.s49_file_receipts(site_id uuid,asset_id uuid,request_id uuid,state text,revision bigint);
          CREATE TABLE site_private.s49_file_revisions(site_id uuid,asset_id uuid,request_id uuid,slot text,revision bigint);
          CREATE TABLE site_private.s49_file_audit(site_id uuid,request_id uuid,revision bigint);
          CREATE TABLE site_private.s49_native_creations(permit_id uuid,native_version uuid,registry_xid xid8);
          CREATE TABLE storage.buckets(id text,public boolean,versioning_status text);
          CREATE TABLE storage.objects(id uuid,bucket_id text,name text,version text,owner_id text);
          INSERT INTO storage.buckets VALUES('users-site-assets-private',false,'ENABLED');
        `);
        const permit=randomUUID();
        sql(`BEGIN;
          INSERT INTO site_private.s49_native_runs VALUES('${target.nativeRun}',now(),'${asset.registryOwner}');
          INSERT INTO site_private.s49_native_permits VALUES('${permit}','${target.nativeRun}','${asset.siteId}','${asset.assetId}','${asset.originalKey}',now());
          INSERT INTO site_private.s49_files VALUES('${asset.siteId}','${asset.assetId}','${asset.objectVersion}','avatar',${asset.size},'${asset.sha256}');
          INSERT INTO site_private.s49_ready_files VALUES('${asset.siteId}','${asset.assetId}','${asset.objectVersion}',
            '${asset.nativeVersion}','${asset.verifierSHA}','${asset.originalKey}');
          INSERT INTO site_private.s49_file_operations VALUES('${asset.siteId}','${asset.assetId}','${asset.originalKey}','${asset.intentSHA}','upload');
          INSERT INTO site_private.s49_file_receipts VALUES('${asset.siteId}','${asset.assetId}','${asset.originalKey}','ready',NULL),
            ('${asset.siteId}','${asset.assetId}','${historyKey}','ready',1),('${asset.siteId}',NULL,'${removedKey}','ready',2);
          INSERT INTO site_private.s49_file_revisions VALUES('${asset.siteId}','${asset.assetId}','${historyKey}','avatar',1),
            ('${asset.siteId}',NULL,'${removedKey}','avatar',2);
          INSERT INTO site_private.s49_file_audit VALUES('${asset.siteId}','${historyKey}',1),('${asset.siteId}','${removedKey}',2);
          INSERT INTO site_private.s49_native_creations VALUES('${permit}','${asset.nativeVersion}',${xid?("'"+xid+"'::xid8"):'pg_current_xact_id()'});
          INSERT INTO storage.objects VALUES('${asset.registryId}','users-site-assets-private',
            '${asset.siteId}/${asset.assetId}/${asset.objectVersion}.png','${asset.nativeVersion}','${asset.registryOwner}');
          COMMIT;`);
        const identity=sql(`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`).trim();
        const query=readJ4RecoveryCatalog({...target,run:localRun,label,identity});
        const catalog=JSON.parse(sql(query));
        sql(`INSERT INTO auth.sessions VALUES('${randomUUID()}');`);
        assert.throws(()=>sql(query),error=>String(error.stderr).includes('J4_CATALOG_NOT_CLOSED'));
        return catalog;
      }finally{
        if(existsSync(join(pg,'postmaster.pid')))call('pg_ctl',['-D',pg,'-m','fast','-w','stop']);
        assert.ok(!existsSync(join(pg,'postmaster.pid'))&&!existsSync(join(socket,'.s.PGSQL.55474')));
        rmSync(root,{recursive:true});
      }
    }
    const before=readCatalog('source');
    assert.equal(before.rows.length,1);
    assert.equal(before.rows[0].sourceCommit,true);
    const after=readCatalog('restore',before.rows[0].registryXid);
    assert.equal(after.rows[0].sourceCommit,null);
    assert.equal(verifyJ4CatalogRecovery(localRun,before,after)[0].nativeVersion,asset.nativeVersion);
  });
