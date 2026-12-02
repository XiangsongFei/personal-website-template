import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {literal} from '../../scripts/j1-a/sql.mjs';

const media=readFileSync(new URL('../../supabase/candidates/j6/02-closed-public-media-lease.sql',import.meta.url),'utf8');
const candidate=readFileSync(new URL('../../supabase/candidates/j6/01-closed-public-release.sql',import.meta.url),'utf8');

export function installJ6TestFixture(sql){
  sql(`CREATE ROLE ecv_s36_public_reader NOLOGIN;
    GRANT USAGE ON SCHEMA site_api,site_data,site_private TO ecv_s36_public_reader;
    CREATE ROLE ecv_s3_internal_api_login NOLOGIN;
    CREATE ROLE supabase_storage_admin NOLOGIN;
    GRANT authenticated TO ecv_s3_internal_api_login,supabase_storage_admin;
    CREATE SCHEMA storage;
    CREATE SCHEMA s49_storage_gate;
    GRANT USAGE ON SCHEMA site_api,storage,s49_storage_gate TO authenticated;
    CREATE TABLE storage.objects(bucket_id text,name text,version text,is_delete_marker boolean);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects FORCE ROW LEVEL SECURITY;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE TABLE site_private.s49_asset_runtime(singleton boolean,enabled boolean);
    INSERT INTO site_private.s49_asset_runtime VALUES(true,false);
    CREATE TABLE site_private.s49_native_runs(closed_at timestamptz);
    CREATE FUNCTION site_private.s49_live_auth_session(uid uuid,sid uuid) RETURNS boolean LANGUAGE SQL
      AS 'SELECT uid IS NOT NULL AND sid IS NOT NULL AND current_setting(''ecv.test_media_session'',true) IS DISTINCT FROM ''no''';
    CREATE TABLE site_private.s411_publication_runtime(singleton boolean,enabled boolean);
    INSERT INTO site_private.s411_publication_runtime VALUES(true,false);
    CREATE TABLE site_data.site_publications(site_id uuid PRIMARY KEY,publication_revision bigint NOT NULL DEFAULT 0,
      state text NOT NULL DEFAULT 'unpublished',snapshot_id uuid,changed_at timestamptz,changed_by uuid);
    CREATE TABLE site_data.site_domains(site_id uuid,hostname_normalized text,state text,is_primary boolean,verified_at timestamptz);
    CREATE TABLE site_data.published_snapshots(site_id uuid,id uuid DEFAULT gen_random_uuid(),source_draft_revision bigint,
      schema_version bigint,payload jsonb,digest text,digest_encoding text,published_by uuid,created_at timestamptz,s411_extended boolean,
      PRIMARY KEY(site_id,id));
    CREATE TABLE site_private.s411_snapshot_text(site_id uuid,snapshot_id uuid,basis jsonb,material jsonb,public_text jsonb,
      PRIMARY KEY(site_id,snapshot_id),UNIQUE(site_id,basis));
    CREATE TABLE site_private.operation_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),site_id uuid,actor_auth_user_id uuid,
      actor_session_id uuid,operation text,request_id uuid,payload_digest text,state text,result_schema_version bigint,result jsonb,
      expires_at timestamptz,digest_encoding text,canonical_request text,basis_draft_revision bigint,basis_publication_revision bigint,
      created_at timestamptz DEFAULT clock_timestamp(),UNIQUE(site_id,request_id));
    CREATE TABLE site_private.publication_revisions(site_id uuid,publication_revision bigint,previous_revision bigint,state text,
      snapshot_id uuid,operation_id uuid,changed_at timestamptz,changed_by uuid,PRIMARY KEY(site_id,publication_revision));
    CREATE TABLE site_private.text_publication_audit(site_id uuid,operation_id uuid PRIMARY KEY,actor_auth_user_id uuid,
      actor_session_id uuid,action text,draft_revision bigint,publication_revision bigint,created_at timestamptz);
    CREATE TABLE site_private.publication_outbox(site_id uuid,publication_revision bigint,operation_id uuid,event_type text,
      next_attempt_at timestamptz,created_at timestamptz,updated_at timestamptz,PRIMARY KEY(site_id,publication_revision));
    GRANT SELECT,UPDATE ON site_data.site_domains,site_data.site_publications TO ecv_s3_command_writer;
    GRANT SELECT,INSERT ON site_private.s411_snapshot_text,site_private.operation_requests,site_data.published_snapshots,
      site_private.publication_revisions,site_private.text_publication_audit,site_private.publication_outbox TO ecv_s3_command_writer;
    GRANT SELECT ON site_private.s411_publication_runtime TO ecv_s3_command_writer;
    GRANT SELECT ON site_data.site_domains,site_data.site_publications,site_private.text_publication_runtime TO ecv_s36_public_reader;
    CREATE FUNCTION site_private.lock_business_qualification() RETURNS TABLE(uid uuid,sid uuid) LANGUAGE SQL VOLATILE
      AS 'SELECT site_private.request_uid(),nullif(current_setting(''ecv.test_sid'',true),'''')::uuid';
    CREATE FUNCTION site_private.s411_assert_publication(target uuid,uid uuid,sid uuid) RETURNS void LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND enabled)
        OR current_setting('ecv.test_publication',true)='no'
      THEN RAISE EXCEPTION 'CLOSED' USING ERRCODE='PT503'; END IF;
      PERFORM site_private.s36_assert_authority(target,uid,sid);
    END $fn$;
    CREATE FUNCTION site_private.s36_uint(value jsonb) RETURNS bigint LANGUAGE SQL IMMUTABLE AS 'SELECT (value#>>''{}'')::bigint';
    CREATE FUNCTION site_private.s36_history_js(target uuid,rev bigint) RETURNS text LANGUAGE SQL STABLE
      AS 'SELECT payload::text FROM site_data.draft_revisions WHERE (site_id,section_revision)=(target,rev)';
    CREATE FUNCTION site_private.s411_public_text(input jsonb) RETURNS jsonb LANGUAGE SQL IMMUTABLE AS 'SELECT ''{}''::jsonb';
    CREATE FUNCTION site_private.s36_public_site_visible(target uuid) RETURNS boolean LANGUAGE SQL STABLE
      AS 'SELECT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND public_read_enabled)';
    CREATE FUNCTION site_private.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN RAISE EXCEPTION 'IMMUTABLE' USING ERRCODE='42501'; END $fn$;`);
  sql(candidate,{'ecv.j6_target':'j6-closed-local-candidate'});
  sql(media,{'ecv.j6_target':'j6-closed-local-candidate'});
}

export function verifyJ6NativeRelease({sql,execute,operation,version,siteId,alice,bob,source}){
  const owner=(view,command,auth=alice)=>JSON.parse(execute(operation(view,command,siteId)
    .replace('j5_owner_appearance','j6_owner_release'),auth).trim());
  const publicRead=(hostname='alice.sites.example.test')=>JSON.parse(sql(`
    SELECT site_api.j6_current_public_release(${literal(hostname)});`).trim());
  sql(`INSERT INTO site_data.site_publications(site_id) VALUES(${literal(siteId)});
    INSERT INTO site_data.site_domains VALUES (${literal(siteId)},'alice.sites.example.test','active',true,clock_timestamp());`);
  assert.throws(()=>owner('status',null),/NATIVE_PSQL/);
  sql(`UPDATE site_private.s411_publication_runtime SET enabled=true;
    UPDATE site_private.j6_runtime SET owner_enabled=true,read_enabled=true,closes_at=clock_timestamp()+interval '3 minutes';
    UPDATE site_private.text_publication_runtime SET public_read_enabled=true;`);
  assert.equal(owner('status',null).revision,0);
  assert.throws(()=>publicRead(),/NATIVE_PSQL/);
  const command={action:'publish',requestId:randomUUID(),publicationRevision:0,sourceVersionId:version};
  assert.deepEqual(owner('receipt',command),{state:'unknown'});
  assert.throws(()=>owner('submit',command,bob),/NATIVE_PSQL/);
  assert.throws(()=>owner('submit',{...command,sourceVersionId:randomUUID()}),/NATIVE_PSQL/);
  assert.throws(()=>owner('submit',command,{...alice,'ecv.test_publication':'no'}),/NATIVE_PSQL/);
  const published=owner('submit',command);
  const {snapshotId}=published.receipt.pointer;
  assert.deepEqual(owner('receipt',command),published);
  assert.deepEqual(owner('submit',command),published);
  assert.throws(()=>owner('submit',{...command,requestId:randomUUID()}),/NATIVE_PSQL/);
  const displayed=publicRead();
  assert.equal(displayed.snapshotId,snapshotId);
  assert.equal(displayed.snapshot.material.files[0].nativeVersion,source.nativeVersion);
  assert.equal(displayed.snapshot.material.files[0].objectVersion,source.objectVersion);
  assert.equal(displayed.snapshot.material.files[0].displayName,'image.png');
  assert.throws(()=>publicRead('bob.sites.example.test'),/NATIVE_PSQL/);
  const readerUid=randomUUID(),readerSid=randomUUID(),trace=randomUUID();
  const {referenceId}=displayed.references[0];
  const {assetId,objectVersion}=displayed.snapshot.material.files[0];
  const bucket='users-site-assets-private',object=[siteId,assetId,objectVersion+'.png'].join('/');
  const native=source.nativeVersion;
  const claims={iss:'https://users.auth.example.invalid/auth/v1',sub:readerUid,session_id:readerSid,role:'authenticated',
    aud:'authenticated',is_anonymous:false,exp:Math.floor(Date.now()/1000)+120};
  const context=(caller,jwt=claims)=>`BEGIN; SET SESSION AUTHORIZATION ${caller}; SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims=${literal(JSON.stringify(jwt))};`;
  const signature='site_api.j6_public_image_lease(uuid,text,uuid,uuid,bigint,uuid,uuid,uuid)';
  const argument=(hostname,version)=>[trace,hostname,siteId,snapshotId,1,referenceId,assetId,version].map(literal).join(',');
  const issue=(hostname='alice.sites.example.test',version=native,jwt=claims,caller='ecv_s3_internal_api_login')=>
    JSON.parse(sql(context(caller,jwt)+`SELECT site_api.j6_public_image_lease(${argument(hostname,version)}); COMMIT;`).trim());
  sql(`INSERT INTO storage.objects VALUES(${literal(bucket)},${literal(object)},${literal(native)},false);
    GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`);
  assert.throws(()=>issue(),/NATIVE_PSQL/);
  sql(`UPDATE site_private.j6_media_runtime SET enabled=true,reader_uid=${literal(readerUid)},reader_sid=${literal(readerSid)};`);
  assert.throws(()=>issue(undefined,undefined,claims,'supabase_storage_admin'),/NATIVE_PSQL/);
  assert.throws(()=>issue('bob.sites.example.test'),/NATIVE_PSQL/);
  assert.throws(()=>issue('alice.sites.example.test',randomUUID()),/NATIVE_PSQL/);
  assert.throws(()=>issue(undefined,undefined,{...claims,session_id:randomUUID()}),/NATIVE_PSQL/);
  const lookup=(key=trace,settings='',jwt=claims)=>sql(context('supabase_storage_admin',jwt)+`
    SET LOCAL storage.operation='storage.object.get_authenticated'; SET LOCAL request.method='GET';
    SET LOCAL request.headers=${literal(JSON.stringify({'sb-request-id':key}))};
    ${settings} SELECT count(*) FROM storage.objects; ROLLBACK;`).trim();
  assert.equal(lookup(),'0');
  const lease=issue();
  assert.equal(lease.traceId,trace);
  assert.equal(lease.objectPath,object);
  assert.equal(lease.version,native);
  assert.equal(lookup(),'1');
  assert.equal(lookup(randomUUID()),'0');
  assert.equal(lookup(trace,"SET LOCAL ecv.test_media_session='no';"),'0');
  assert.equal(lookup(trace,'',{...claims,exp:0}),'0');
  assert.throws(()=>issue(),/NATIVE_PSQL/);
  const withdraw={action:'withdraw',requestId:randomUUID(),publicationRevision:1,sourceVersionId:null};
  assert.deepEqual(owner('submit',withdraw).receipt.pointer,{snapshotId:null,revision:2});
  assert.throws(()=>publicRead(),/NATIVE_PSQL/);
  assert.equal(lookup(),'0');
  const republish={...command,requestId:randomUUID(),publicationRevision:2};
  assert.deepEqual(owner('submit',republish).receipt.pointer,{snapshotId,revision:3});
  assert.deepEqual(publicRead().references,displayed.references);
  assert.equal(publicRead().publicationRevision,3);
  assert.equal(lookup(),'0');
  assert.equal(sql("SELECT string_agg(event_type,',' ORDER BY publication_revision) FROM site_private.publication_outbox;").trim(),
    'published,unpublished,published');
  for(const table of ['operation_requests','publication_revisions','text_publication_audit'])
    assert.equal(sql('SELECT count(*) FROM site_private.'+table+';').trim(),'3');
  assert.equal(sql('SELECT count(*) FROM site_private.j6_release_material;').trim(),'1');
  sql("UPDATE site_private.j6_runtime SET closes_at=clock_timestamp()-interval '1 second';");
  assert.throws(()=>owner('status',null),/NATIVE_PSQL/);
  assert.throws(()=>owner('receipt',republish),/NATIVE_PSQL/);
  assert.throws(()=>publicRead(),/NATIVE_PSQL/);
  assert.equal(sql('SELECT count(*) FROM site_private.operation_requests;').trim(),'3');
  sql(`REVOKE EXECUTE ON FUNCTION ${signature} FROM authenticated;
    UPDATE site_private.j6_media_runtime SET enabled=false,reader_uid=NULL,reader_sid=NULL;
    UPDATE site_private.j6_media_read_leases SET expires_at=clock_timestamp();
    UPDATE site_private.j6_runtime SET owner_enabled=false,read_enabled=false,closes_at=NULL;
    UPDATE site_private.s411_publication_runtime SET enabled=false;
    UPDATE site_private.text_publication_runtime SET public_read_enabled=false;`);
  assert.throws(()=>publicRead(),/NATIVE_PSQL/);
}
