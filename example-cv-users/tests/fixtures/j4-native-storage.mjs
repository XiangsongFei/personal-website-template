import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {assetObjectKey} from '../../lib/business/asset-protocol.mjs';
import {assetMime} from '../../lib/assets/contract.ts';
import {safeEnv,sha256} from '../../scripts/j1-a/inputs.mjs';
import {issuer,literal,project} from '../../scripts/j1-a/sql.mjs';
import {assertListenerOwner,freePort,portClosed,stopChild} from '../../scripts/j1-a/target.mjs';
import {stockBootstrapSql,stockMigrationEnv,storageLogin,storageRole} from '../../scripts/j2/native.mjs';
import {stageStockStorage} from '../../scripts/j2/stock-storage.mjs';
import {startS49Child} from '../../scripts/s49/native-services.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from './private-assets.mjs';

const database='ecv_s49_r02';
const bucket='users-site-assets-private';
const readSQL=(upper,lower)=>{
  const sql=readFileSync(new URL(upper,import.meta.url),'utf8');
  const found=sql.match(lower);
  assert.ok(found,'J4_NATIVE_FIXTURE_SOURCE');
  return found[0];
};
const nativeAuth=readSQL('../../supabase/candidates/s49/02-native-binding-review.sql',
  /CREATE FUNCTION site_private[.]s49_live_auth_session\(.*?(?=CREATE FUNCTION site_private[.]s49_native_lease_scope\()/s);
const m7Auth=readSQL('../../supabase/migrations/20261111045535_s3_private_service_identity.sql',
  /CREATE OR REPLACE FUNCTION site_private[.]auth_source_identity\(.*?(?=CREATE OR REPLACE FUNCTION site_private[.]register_business_ticket\()/s)
  .replace('http://127.0.0.1:56321/auth/v1',issuer);

export const nativeFixtureRoles=`
${stockBootstrapSql}
CREATE ROLE ecv_s49_scope_reader NOLOGIN NOINHERIT;
CREATE ROLE ecv_s49_owner_repository NOLOGIN NOINHERIT;`;

async function initializeStock({stock,source,run}){
  const stage=stageStockStorage(stock,join(source.root,'fixture-stock'));
  const port=await freePort();
  const log=join(source.root,'fixture-storage.log');
  const env={...safeEnv,...stockMigrationEnv(source,database,run,port),TUS_USE_FILE_VERSION_SEPARATOR:'false'};
  const child=startS49Child(stage.node,[stage.entry],{cwd:stage.cwd,path:log,env});
  try{
    await once(child,'spawn');
    for(let i=0;i<40;i++){
      assert.ok(child.exitCode===null&&child.signalCode===null,'J4_NATIVE_FIXTURE_STOCK_EXITED');
      try{
        assertListenerOwner(child,port);
        const response=await fetch('http://127.0.0.1:'+port+'/status',{redirect:'error',signal:AbortSignal.timeout(400)});
        await response.body?.cancel();
        assert.equal(response.status,200);
        return {stage,env};
      }catch(error){
        if(error.message!=='J1_A_AUTH_LISTENER_OWNER')throw error;
        await wait(100);
      }
    }
    throw Error('J4_NATIVE_FIXTURE_STOCK_HEALTH');
  }finally{
    await stopChild(child);
    assert.ok(await portClosed(port));
  }
}

export async function seedJ4NativeFiles({source,stock,run,owners}){
  const {siteId,uid}=owners[0];
  const projectId=randomUUID();
  const nativeRun=randomUUID();
  const worker=randomUUID();
  const profiles=[
    {kind:'avatar',name:'Recovered Portrait.png',slot:'avatar',bytes:fixturePng},
    {kind:'image',name:'Recovered Project.png',slot:'project:'+projectId,bytes:fixtureReplacementPng},
    {kind:'pdf-zh',name:'Recovered Chinese.pdf',slot:'pdf-zh',bytes:await fixturePdf(false,'恢复目录合成中文简历')},
    {kind:'pdf-en',name:'Recovered English.pdf',slot:'pdf-en',bytes:await fixturePdf(false,'Recovered native fixture English CV')},
  ];
  const files=profiles.map((profile,index)=>({...profile,siteId,ownerUid:uid,revision:index+1,assetId:randomUUID(),objectVersion:randomUUID(),
    nativeVersion:randomUUID(),scopeId:randomUUID(),upload:randomUUID(),registryId:randomUUID(),reference:randomUUID(),
    sha256:sha256(profile.bytes),size:profile.bytes.length}));
  const sql=input=>source.queryDatabase(database,input);
  sql(`CREATE SCHEMA storage AUTHORIZATION ${storageLogin};`);
  mkdirSync(join(source.root,'objects'),{mode:0o700});
  const {stage,env}=await initializeStock({stock,source,run});
  sql(`
    ALTER ROLE ${storageLogin} NOLOGIN PASSWORD NULL;
    CREATE SCHEMA site_data;
    CREATE TABLE site_data.sites(id uuid,owner_auth_user_id uuid,status text,deleted_at timestamptz);
    CREATE TABLE site_data.site_members(site_id uuid,auth_user_id uuid,role text,state text);
    CREATE TABLE site_data.site_publications(site_id uuid,state text);
    ${owners.map(owner=>`
      INSERT INTO site_data.sites VALUES('${owner.siteId}','${owner.uid}','active',NULL);
      INSERT INTO site_data.site_members VALUES('${owner.siteId}','${owner.uid}','owner','active');
      INSERT INTO site_data.site_publications VALUES('${owner.siteId}','unpublished');
    `).join('\n')}
    DROP TABLE site_private.business_session_grants,site_private.proof_generations;
    CREATE TABLE site_private.business_session_grants(id uuid,auth_user_id uuid,auth_session_id uuid,security_epoch bigint,
      purpose text,issued_at timestamptz,last_renewed_at timestamptz,expires_at timestamptz,absolute_expires_at timestamptz,
      issuer_version text,revoked_at timestamptz,reason text);
    CREATE TABLE site_private.proof_generations(key_id text,not_before timestamptz,verify_until timestamptz,revoked_at timestamptz);
    CREATE TABLE site_private.user_security_state(auth_user_id uuid,security_epoch bigint,business_enabled boolean,security_hold boolean,hold_reason text);
    CREATE TABLE site_private.grant_proofs(proof_id uuid,auth_user_id uuid,auth_session_id uuid,security_epoch bigint,
      key_id text,project_ref text,action text,consumed_at timestamptz,grant_result jsonb);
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
    UPDATE site_private.business_runtime SET project_ref=${literal(project)},auth_issuer=${literal(issuer)};
    INSERT INTO site_private.s49_native_runs VALUES('${nativeRun}',now(),'${worker}','${randomUUID()}','native-${run}');
    GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_s49_owner_repository,ecv_s49_scope_reader;
    GRANT SELECT ON site_data.sites,site_data.site_members,site_data.site_publications,site_private.business_runtime,
      site_private.text_publication_runtime,site_private.business_session_grants,site_private.user_security_state,
      site_private.proof_generations,site_private.grant_proofs,site_private.s49_files,site_private.s49_ready_files,
      site_private.s49_native_runs,site_private.s49_native_permits TO ecv_s49_scope_reader,ecv_s49_owner_repository;
    GRANT SELECT ON site_private.s49_file_revisions TO ecv_s49_owner_repository;
    GRANT USAGE ON SCHEMA auth TO postgres;
    GRANT SELECT ON auth.users,auth.sessions TO postgres;
    ${m7Auth}
    ALTER FUNCTION site_private.auth_source_identity() OWNER TO postgres;
    REVOKE ALL ON FUNCTION site_private.auth_source_identity() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION site_private.auth_source_identity() TO ecv_s49_owner_repository;
    ${nativeAuth}
    GRANT EXECUTE ON FUNCTION site_private.s49_live_auth_session(uuid,uuid) TO ecv_s49_scope_reader;
    CREATE FUNCTION site_private.s49_project_ids(uuid) RETURNS uuid[] LANGUAGE sql
      AS 'SELECT CASE WHEN $1=''${siteId}''::uuid THEN ARRAY[''${projectId}''::uuid] ELSE ARRAY[]::uuid[] END';
    REVOKE ALL ON FUNCTION site_private.s49_project_ids(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION site_private.s49_project_ids(uuid) TO ecv_s49_owner_repository;
    CREATE SCHEMA s49_storage_gate AUTHORIZATION ecv_s49_scope_reader;
    REVOKE ALL ON SCHEMA s49_storage_gate FROM PUBLIC;
    GRANT USAGE ON SCHEMA s49_storage_gate,storage TO authenticated;
    GRANT USAGE ON SCHEMA storage TO ${storageRole};
    GRANT SELECT(id,public) ON storage.buckets TO ${storageRole};
    REVOKE INSERT,UPDATE,DELETE ON storage.objects FROM PUBLIC,anon,authenticated,${storageRole};
    GRANT SELECT ON storage.objects TO authenticated;
    ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE POLICY s49_bucket_settings ON storage.buckets FOR SELECT TO ${storageRole} USING(id='${bucket}' AND NOT public);
    CREATE POLICY s49_native_read ON storage.objects FOR SELECT TO authenticated USING(false);
    INSERT INTO storage.buckets(id,name,public,versioning_status) VALUES('${bucket}','${bucket}',false,'ENABLED');
  `);
  const writeScript=`
    import {Readable} from 'node:stream';
    import {FileBackend} from './dist/storage/backend/file.js';
    import {TenantLocation} from './dist/storage/locator.js';
    const [run,bucket,key,version,mime]=process.argv.slice(1);
    const parts=[];
    for await(const part of process.stdin)parts.push(part);
    const bytes=Buffer.concat(parts);
    const locator=new TenantLocation(run);
    const location=locator.getKeyLocation({tenantId:run,bucketId:bucket,objectName:key});
    const result=await new FileBackend().uploadObject(locator.getRootLocation(),location,version,Readable.from([bytes]),
      mime,'private, no-store',undefined,bytes.length);
    if(result.httpStatusCode!==200)throw Error('J4_NATIVE_FIXTURE_WRITE');
  `;
  for(const file of files){
    const mime=assetMime(file.kind);
    const key=assetObjectKey({site_id:file.siteId,asset_id:file.assetId,object_version:file.objectVersion,mime_type:mime});
    execFileSync(stage.node,['--input-type=module','-e',writeScript,run,bucket,key,file.nativeVersion,mime],{
      cwd:stage.cwd,env,input:Buffer.from(file.bytes),timeout:5000,
    });
    sql(`BEGIN;
      INSERT INTO site_private.s49_native_permits VALUES('${file.scopeId}','${nativeRun}','${siteId}','${file.assetId}','${file.upload}',now());
      INSERT INTO site_private.s49_files VALUES('${siteId}','${file.assetId}','${file.objectVersion}','${file.kind}',${file.size},
        '${file.sha256}',${literal(file.name)});
      INSERT INTO site_private.s49_ready_files VALUES('${siteId}','${file.assetId}','${file.objectVersion}','${file.nativeVersion}',
        '${file.sha256}','${file.upload}');
      INSERT INTO site_private.s49_file_operations VALUES('${siteId}','${file.assetId}','${file.upload}','${file.sha256}','upload');
      INSERT INTO site_private.s49_file_receipts VALUES('${siteId}','${file.assetId}','${file.upload}','ready',NULL),
        ('${siteId}','${file.assetId}','${file.reference}','ready',${file.revision});
      INSERT INTO site_private.s49_file_revisions VALUES('${siteId}','${file.assetId}','${file.reference}','${file.slot}',${file.revision});
      INSERT INTO site_private.s49_file_audit VALUES('${siteId}','${file.reference}',${file.revision});
      INSERT INTO site_private.s49_native_creations VALUES('${file.scopeId}','${file.nativeVersion}',pg_current_xact_id());
      INSERT INTO storage.objects(id,bucket_id,name,version,owner_id,is_versioned,is_delete_marker,metadata)
        VALUES('${file.registryId}','${bucket}','${key}','${file.nativeVersion}','${worker}',true,false,
          jsonb_build_object('mimetype','${mime}','size',${file.size}));
      COMMIT;`);
  }
  // Lay out a real post-close Storage catalog. No source bucket or object
  // permissions remain for the historical source-service role.
  sql(`REVOKE SELECT(id,public) ON storage.buckets FROM ${storageRole};
    REVOKE USAGE ON SCHEMA storage FROM ${storageRole};
    REVOKE ${storageRole} FROM ${storageLogin};`);
  return {nativeRun,files,sites:owners.map(owner=>owner.siteId)};
}

export function qualifyJ4FixtureOwners({run,owners,sql}){
  const generation='native-'+run+'-restore';
  const qualified=owners.map(owner=>({...owner,generation,grantId:randomUUID(),proofId:randomUUID()}));
  sql(`
    BEGIN;
    INSERT INTO site_private.proof_generations VALUES('${generation}',now()-interval '1 second',now()+interval '4 minutes',NULL);
    ${qualified.map(owner=>`
      INSERT INTO site_private.business_session_grants VALUES('${owner.grantId}','${owner.uid}','${owner.sid}',0,'business',
        now()-interval '1 second',now()-interval '1 second',now()+interval '3 minutes',now()+interval '4 minutes',
        'r3-ticket-v1:${generation}',NULL,NULL);
      INSERT INTO site_private.user_security_state VALUES('${owner.uid}',0,true,false,'none');
      INSERT INTO site_private.grant_proofs VALUES('${owner.proofId}','${owner.uid}','${owner.sid}',0,'${generation}',
        ${literal(project)},'issue',now(),jsonb_build_object('grant_id','${owner.grantId}'));
    `).join('\n')}
    COMMIT;`);
  return qualified;
}
