import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {assetObjectKey} from '../../lib/business/asset-protocol.mjs';
import {uuid} from '../../lib/business/protocol.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {issuer,literal,project} from '../j1-a/sql.mjs';
import {j4RecoveryFence,verifyJ4CatalogRecovery} from './catalog-recovery.mjs';

const bucket='users-site-assets-private';
const signature='s49_storage_gate.allow_j4_restored(text,text,text,uuid,text)';
const catalogSignature='site_api.j4_restored_catalog()';
const readers='ecv_s49_scope_reader,ecv_s49_owner_repository';
const roles='PUBLIC,anon,authenticated,authenticator,service_role';
const markerFor=run=>run+'-restore';
const sqlId=id=>{
  assert.ok(uuid(id),'J4_RESTORE_READ_UUID');
  return literal(id)+'::uuid';
};
const sha=value=>sha256(JSON.stringify(value));
const closed=`
    EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
    AND EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    `;

function onlyBoundOwner(ticket,now){
  return `
    JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(${ticket}.grant_id,${ticket}.uid,${ticket}.sid)
    JOIN site_private.user_security_state u ON (u.auth_user_id,u.security_epoch)=(g.auth_user_id,g.security_epoch)
    JOIN site_private.grant_proofs p ON (p.proof_id,p.auth_user_id,p.auth_session_id,p.security_epoch)=
      (${ticket}.proof_id,g.auth_user_id,g.auth_session_id,g.security_epoch)
    JOIN site_private.proof_generations gen ON gen.key_id=p.key_id
    JOIN site_data.sites s ON (s.id,s.owner_auth_user_id)=(${ticket}.site_id,g.auth_user_id)
    JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(s.id,g.auth_user_id)
    JOIN site_data.site_publications pub ON pub.site_id=s.id
    WHERE g.revoked_at IS NULL AND g.purpose='business' AND greatest(g.issued_at,g.last_renewed_at)<=${now}
      AND ${now}<least(g.expires_at,g.absolute_expires_at,gen.verify_until)
      AND g.issuer_version='r3-ticket-v1:'||gen.key_id
      AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none'
      AND p.action='issue' AND p.consumed_at IS NOT NULL AND p.grant_result->>'grant_id'=g.id::text
      AND p.project_ref=${literal(project)} AND gen.key_id=${ticket}.generation AND gen.revoked_at IS NULL AND gen.not_before<=${now}
      AND s.status='active' AND s.deleted_at IS NULL AND m.role='owner' AND m.state='active' AND pub.state='unpublished'`;
}

export function prepareJ4RestoreRead({run,source,restore,bytes,owners,expiresAt}){
  const inventory=verifyJ4CatalogRecovery(run,source,restore);
  assert.ok(bytes&&Array.isArray(bytes.manifest)&&bytes.manifest.length===inventory.length&&sha(bytes.manifest)===bytes.sha256,
    'J4_RESTORE_READ_BYTE_WITNESS');
  const projected=bytes.manifest.map(row=>Object.fromEntries(Object.keys(inventory[0]).map(key=>[key,row[key]])));
  assert.deepEqual(projected,inventory,'J4_RESTORE_READ_BYTE_BINDING');
  assert.ok(Array.isArray(owners)&&owners.length===2,'J4_RESTORE_READ_OWNERS');
  for(const field of ['uid','sid','siteId','grantId','proofId']){
    assert.ok(owners.every(owner=>uuid(owner[field]))&&new Set(owners.map(owner=>owner[field])).size===2,
      'J4_RESTORE_READ_OWNER_'+field);
  }
  const generation='native-'+run+'-restore';
  assert.ok(owners.every(owner=>owner.generation===generation),'J4_RESTORE_READ_GENERATION');
  assert.ok(Number.isSafeInteger(expiresAt)&&expiresAt>0,'J4_RESTORE_READ_WINDOW');
  const actors=owners.map(({uid,sid,siteId,grantId,proofId})=>({uid,sid,siteId,grantId,proofId,generation}));
  const ownerRows=actors.map(owner=>'('+[owner.uid,owner.sid,owner.siteId,owner.grantId,owner.proofId].map(sqlId)
    .concat(literal(generation)).join(',')+')').join(',\n');
  const tickets=inventory.map(file=>{
    const prior=restore.rows.find(row=>row.siteId===file.siteId&&row.assetId===file.assetId);
    const owner=actors.find(actor=>actor.siteId===file.siteId);
    assert.ok(owner&&prior,'J4_RESTORE_READ_SCOPE');
    const objectKey=assetObjectKey({site_id:file.siteId,asset_id:file.assetId,object_version:file.objectVersion,mime_type:file.mime});
    const ticketId=randomUUID();
    const path='/object/authenticated/'+bucket+'/'+objectKey+'?versionId='+file.nativeVersion;
    return {file,owner,objectKey,path,ticketId,registry:prior.registryId,registryOwner:prior.registryOwner};
  });
  const rowSql=tickets.map(({file,owner,objectKey,ticketId,registry,registryOwner})=>'('+[
    ticketId,file.siteId,file.assetId,file.objectVersion,file.nativeVersion,registry,registryOwner,
    owner.uid,owner.sid,owner.grantId,owner.proofId].map(sqlId).concat(literal(generation),literal(objectKey),
      literal(file.sha256),'to_timestamp('+expiresAt+')').join(',')+')').join(',\n');
  const fence=j4RecoveryFence({run,label:'restore',identity:restore.cluster});
  const marker=literal(markerFor(run));
  const grantIds=actors.map(owner=>sqlId(owner.grantId)).join(',');
  const epoch=literal(generation);
  const sources={source:sha(source),restore:sha(restore),bytes:bytes.sha256};
  const witness=sha({sources,tickets,expiresAt});
  const open=`BEGIN;
${fence}
SELECT pg_advisory_xact_lock(3304,9);
DO $install$ BEGIN
  IF NOT (${closed})
    OR to_timestamp(${expiresAt})<=clock_timestamp()
    OR to_timestamp(${expiresAt})>clock_timestamp()+interval '2 minutes'
    OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
    OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM site_private.business_session_grants WHERE revoked_at IS NULL AND id NOT IN (${grantIds}))
    OR EXISTS(SELECT FROM site_private.proof_generations WHERE revoked_at IS NULL AND key_id<>${epoch})
    OR (SELECT count(*) FROM storage.buckets)<>1
    OR NOT EXISTS(SELECT FROM storage.buckets WHERE id=${literal(bucket)} AND NOT public AND versioning_status='ENABLED')
    OR NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read'
      AND polcmd='r' AND polpermissive AND polroles=ARRAY['authenticated'::regrole::oid])
    OR coalesce(has_function_privilege('authenticated',to_regprocedure('s49_storage_gate.allow_object(text,text,text,boolean)'),'EXECUTE'),false)
    OR NOT EXISTS(SELECT FROM pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity)
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_s49_scope_reader','ecv_s49_owner_repository') AND NOT rolcanlogin
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication)<>2
    OR EXISTS(SELECT FROM pg_auth_members pm JOIN pg_roles r ON r.oid IN (pm.roleid,pm.member)
      WHERE r.rolname IN ('ecv_s49_scope_reader','ecv_s49_owner_repository'))
    OR EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('ecv_s49_scope_reader','ecv_s49_owner_repository')
      AND (has_column_privilege(r.oid,'site_private.s49_asset_runtime','singleton','SELECT')
        OR has_column_privilege(r.oid,'site_private.s49_asset_runtime','enabled','SELECT')))
    OR NOT has_schema_privilege('authenticated','site_api','USAGE')
    OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='site_api'::regnamespace AND has_function_privilege('authenticated',p.oid,'EXECUTE'))
    OR (SELECT count(*) FROM (VALUES ${ownerRows}) a(uid,sid,site_id,grant_id,proof_id,generation)
        ${onlyBoundOwner('a','clock_timestamp()')}
        AND EXISTS(SELECT FROM auth.sessions ses JOIN auth.users au ON au.id=ses.user_id
          WHERE (ses.id,ses.user_id)=(a.sid,a.uid) AND (ses.not_after IS NULL OR ses.not_after>=to_timestamp(${expiresAt}))
            AND au.email_confirmed_at IS NOT NULL AND NOT au.is_anonymous
            AND (au.banned_until IS NULL OR au.banned_until<=clock_timestamp()))
        AND to_timestamp(${expiresAt})<=least(g.expires_at,g.absolute_expires_at,gen.verify_until)
        AND NOT EXISTS(SELECT FROM site_private.s49_run_owners old WHERE old.owner_sid=a.sid OR old.grant_id=a.grant_id)
        AND NOT EXISTS(SELECT FROM site_private.s49_native_runs old WHERE old.worker_sid=a.sid OR old.generation=a.generation))<>2
  THEN RAISE EXCEPTION 'J4_RESTORE_READ_INSTALL_SCOPE' USING ERRCODE='42501'; END IF;
END $install$;
CREATE SCHEMA j4_restore_read AUTHORIZATION supabase_admin;
COMMENT ON SCHEMA j4_restore_read IS ${literal(witness)};
REVOKE ALL ON SCHEMA j4_restore_read FROM ${roles};
GRANT USAGE ON SCHEMA j4_restore_read TO ${readers};
CREATE TABLE j4_restore_read.owners(
  uid uuid PRIMARY KEY,sid uuid NOT NULL UNIQUE,site_id uuid NOT NULL UNIQUE,
  grant_id uuid NOT NULL,proof_id uuid NOT NULL,generation text NOT NULL);
ALTER TABLE j4_restore_read.owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE j4_restore_read.owners FORCE ROW LEVEL SECURITY;
REVOKE ALL ON j4_restore_read.owners FROM ${roles};
GRANT SELECT ON j4_restore_read.owners TO ecv_s49_owner_repository;
CREATE POLICY j4_read_catalog_owners ON j4_restore_read.owners FOR SELECT TO ecv_s49_owner_repository USING
  (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');
INSERT INTO j4_restore_read.owners VALUES ${ownerRows};
CREATE TABLE j4_restore_read.tickets(
  ticket_id uuid PRIMARY KEY,site_id uuid NOT NULL,asset_id uuid NOT NULL,object_version uuid NOT NULL,
  native_version uuid NOT NULL,registry_id uuid NOT NULL,registry_owner uuid NOT NULL,
  uid uuid NOT NULL,sid uuid NOT NULL,grant_id uuid NOT NULL,proof_id uuid NOT NULL,generation text NOT NULL,
  object_key text NOT NULL,file_sha text NOT NULL CHECK(file_sha~'^[0-9a-f]{64}$'),expires_at timestamptz NOT NULL,
  UNIQUE (site_id,asset_id,native_version));
ALTER TABLE j4_restore_read.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE j4_restore_read.tickets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON j4_restore_read.tickets FROM ${roles};
GRANT SELECT ON j4_restore_read.tickets TO ${readers};
CREATE POLICY j4_read_ticket_inputs ON j4_restore_read.tickets FOR SELECT TO ecv_s49_scope_reader USING
  (session_user='supabase_storage_admin' AND current_setting('role',true)='authenticated');
CREATE POLICY j4_read_catalog_tickets ON j4_restore_read.tickets FOR SELECT TO ecv_s49_owner_repository USING
  (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');
INSERT INTO j4_restore_read.tickets VALUES ${rowSql};
DO $objects$ BEGIN
  IF EXISTS(SELECT FROM j4_restore_read.tickets q WHERE NOT EXISTS(
    SELECT FROM storage.objects obj JOIN site_private.s49_files f
      ON (f.site_id,f.asset_id,f.object_version,f.sha256)=(q.site_id,q.asset_id,q.object_version,q.file_sha)
    JOIN site_private.s49_ready_files r
      ON (r.site_id,r.asset_id,r.object_version,r.native_version)=(f.site_id,f.asset_id,f.object_version,q.native_version)
    WHERE (obj.id,obj.bucket_id,obj.name,obj.version,obj.owner_id)=
      (q.registry_id,${literal(bucket)},q.object_key,q.native_version::text,q.registry_owner::text)
      AND obj.is_versioned AND NOT obj.is_delete_marker))
  THEN RAISE EXCEPTION 'J4_RESTORE_READ_RESTORED_OBJECT_DRIFT' USING ERRCODE='42501'; END IF;
END $objects$;
GRANT SELECT(singleton,enabled) ON site_private.s49_asset_runtime TO ${readers};
CREATE POLICY j4_read_assets_closed ON site_private.s49_asset_runtime FOR SELECT TO ${readers} USING
  (session_user IN ('supabase_storage_admin','ecv_s3_internal_api_login') AND current_setting('role',true)='authenticated');
CREATE FUNCTION site_api.j4_restored_catalog() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $catalog$
DECLARE now_at timestamptz:=clock_timestamp(); who record; owner j4_restore_read.owners; projects uuid[]; files jsonb;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('j1a.run',true) IS DISTINCT FROM ${marker}
    OR now_at>=to_timestamp(${expiresAt}) OR NOT (${closed})
    OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
    OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT who FROM site_private.auth_source_identity();
  SELECT q.* INTO owner FROM j4_restore_read.owners q
    ${onlyBoundOwner('q','now_at')} AND (q.uid,q.sid)=(who.uid,who.sid);
  IF NOT FOUND THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;

  projects:=site_private.s49_project_ids(owner.site_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.asset_id,'name',f.display_name,'state','ready',
      'kind',f.kind,'size',f.byte_size,'sha256',f.sha256) ORDER BY f.asset_id),'[]'::jsonb) INTO files
    FROM j4_restore_read.tickets q
    JOIN site_private.s49_files f ON (f.site_id,f.asset_id,f.object_version,f.sha256)=(q.site_id,q.asset_id,q.object_version,q.file_sha)
    JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version,r.native_version)=(f.site_id,f.asset_id,f.object_version,q.native_version)
    WHERE (q.site_id,q.uid,q.sid)=(owner.site_id,owner.uid,owner.sid) AND q.expires_at>now_at;
  IF jsonb_array_length(files)<>(SELECT count(*) FROM j4_restore_read.tickets WHERE site_id=owner.site_id)
  THEN RAISE EXCEPTION 'J4_RESTORE_CATALOG_DRIFT' USING ERRCODE='PT503'; END IF;

  RETURN jsonb_build_object('authority',jsonb_build_object('uid',owner.uid,'sid',owner.sid,'siteId',owner.site_id,'grantId',owner.grant_id),
    'catalog',jsonb_build_object('siteId',owner.site_id,'files',files,'projectIds',projects,
      'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false),
      'revision',(SELECT coalesce(max(v.revision),0) FROM site_private.s49_file_revisions v WHERE v.site_id=owner.site_id),
      'references',(SELECT coalesce(jsonb_object_agg(ref.slot,ref.asset_id),'{}'::jsonb)
        FROM (SELECT DISTINCT ON (v.slot) v.slot,v.asset_id FROM site_private.s49_file_revisions v
          WHERE v.site_id=owner.site_id ORDER BY v.slot,v.revision DESC) ref
        WHERE ref.asset_id IS NOT NULL AND (ref.slot NOT LIKE 'project:%' OR substr(ref.slot,9)::uuid=ANY(projects)))));
END $catalog$;
ALTER FUNCTION ${catalogSignature} OWNER TO ecv_s49_owner_repository;
REVOKE ALL ON FUNCTION ${catalogSignature} FROM ${roles};
GRANT EXECUTE ON FUNCTION ${catalogSignature} TO authenticated;
CREATE FUNCTION s49_storage_gate.allow_j4_restored(bucket text,path text,version text,registry uuid,owner_id text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE now_at timestamptz:=clock_timestamp(); c jsonb; h jsonb; trace_id text; ticket text;
BEGIN
  IF session_user<>'supabase_storage_admin' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('j1a.run',true) IS DISTINCT FROM ${marker}
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('storage.operation',true) IS DISTINCT FROM 'storage.object.get_authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'GET'
    OR bucket IS DISTINCT FROM ${literal(bucket)} OR version IS NULL
    OR current_setting('request.path',true) IS DISTINCT FROM '/object/authenticated/'||bucket||'/'||path||'?versionId='||version
    OR NOT (${closed})
    OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
    OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
  THEN RETURN false; END IF;
  c:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  h:=nullif(current_setting('request.headers',true),'')::jsonb;
  trace_id:=h->>'sb-request-id';
  ticket:=h->>'x-ecv-restore-ticket';
  IF c->>'iss' IS DISTINCT FROM ${literal(issuer)} OR c->>'role' IS DISTINCT FROM 'authenticated'
    OR c->>'aud' IS DISTINCT FROM 'authenticated' OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
    OR jsonb_typeof(c->'amr') IS DISTINCT FROM 'array' OR coalesce(c->>'exp','')!~'^[0-9]{1,12}$'
    OR coalesce(trace_id,'')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR coalesce(ticket,'')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  THEN RETURN false; END IF;
  IF (c->>'exp')::bigint<=extract(epoch FROM now_at)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method'='password')
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method' IN ('otp','recovery'))
  THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT FROM j4_restore_read.tickets q
    JOIN site_private.s49_files f ON (f.site_id,f.asset_id,f.object_version,f.sha256)=(q.site_id,q.asset_id,q.object_version,q.file_sha)
    JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version,r.native_version)=
      (f.site_id,f.asset_id,f.object_version,q.native_version)
    ${onlyBoundOwner('q','now_at')}
      AND q.ticket_id=ticket::uuid AND q.expires_at>now_at
      AND (q.uid::text,q.sid::text)=(c->>'sub',c->>'session_id')
      AND (q.object_key,q.native_version::text,q.registry_id,q.registry_owner::text)=(path,version,registry,owner_id)
      AND site_private.s49_live_auth_session(q.uid,q.sid))
  THEN RETURN false; END IF;
  RAISE LOG 'J4_RESTORED_NATIVE_READ %',json_build_object(
    'trace',trace_id,'scope',${literal(witness)},'bucket',bucket,'key',path,'version',version,'registry',registry,
    'uid',c->>'sub','sid',c->>'session_id','sessionUser',session_user,'effectiveRole',current_setting('role'));
  RETURN true;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $fn$;
ALTER FUNCTION ${signature} OWNER TO ecv_s49_scope_reader;
REVOKE ALL ON FUNCTION ${signature} FROM ${roles};
GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;
-- PostgreSQL checks EXECUTE for every applicable policy. The retired source
-- policy must stay inert without restoring its revoked function permission.
ALTER POLICY s49_native_read ON storage.objects TO ecv_s49_scope_reader;
CREATE POLICY j4_restored_native_read ON storage.objects FOR SELECT TO authenticated
  USING (is_versioned AND NOT is_delete_marker AND s49_storage_gate.allow_j4_restored(bucket_id,name,version,id,owner_id));
COMMIT;`;
  const close=`BEGIN;
${fence}
SELECT pg_advisory_xact_lock(3304,9);
DO $close$ DECLARE scope oid:=to_regnamespace('j4_restore_read'); BEGIN
  IF scope IS NULL THEN
    IF to_regprocedure('${signature}') IS NOT NULL OR to_regprocedure('${catalogSignature}') IS NOT NULL OR EXISTS(SELECT FROM pg_policy
      WHERE polname IN ('j4_restored_native_read','j4_read_assets_closed'))
    THEN RAISE EXCEPTION 'J4_RESTORE_READ_CLEANUP_DRIFT' USING ERRCODE='42501'; END IF;
  ELSIF obj_description(scope,'pg_namespace') IS DISTINCT FROM ${literal(witness)}
  THEN RAISE EXCEPTION 'J4_RESTORE_READ_WRONG_WINDOW' USING ERRCODE='42501'; END IF;
  UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
    WHERE id IN (${grantIds}) AND issuer_version='r3-ticket-v1:'||${epoch} AND revoked_at IS NULL;
  UPDATE site_private.proof_generations SET revoked_at=clock_timestamp() WHERE key_id=${epoch} AND revoked_at IS NULL;
  IF scope IS NULL THEN RETURN; END IF;
  IF NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read'
    AND polcmd='r' AND polpermissive AND polroles=ARRAY['ecv_s49_scope_reader'::regrole::oid])
  THEN RAISE EXCEPTION 'J4_RESTORE_READ_LEGACY_POLICY_DRIFT' USING ERRCODE='42501'; END IF;
  DROP POLICY j4_restored_native_read ON storage.objects;
  ALTER POLICY s49_native_read ON storage.objects TO authenticated;
  DROP FUNCTION ${signature};
  DROP FUNCTION ${catalogSignature};
  DROP POLICY j4_read_assets_closed ON site_private.s49_asset_runtime;
  REVOKE SELECT(singleton,enabled) ON site_private.s49_asset_runtime FROM ${readers};
  DROP TABLE j4_restore_read.tickets;
  DROP TABLE j4_restore_read.owners;
  DROP SCHEMA j4_restore_read;
END $close$;
COMMIT;`;
  const observeClosed=`BEGIN READ ONLY;
${fence}
SELECT json_build_object(
  'writeGatesClosed',(${closed}),
  'activeGrants',(SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL),
  'activeGenerations',(SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL),
  'ticketsRemoved',to_regnamespace('j4_restore_read') IS NULL,
  'policyRemoved',NOT EXISTS(SELECT FROM pg_policy WHERE polname IN ('j4_restored_native_read','j4_read_assets_closed')),
  'legacyPolicyRestored',EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read'
    AND polcmd='r' AND polpermissive AND polroles=ARRAY['authenticated'::regrole::oid])
    AND NOT coalesce(has_function_privilege('authenticated',to_regprocedure('s49_storage_gate.allow_object(text,text,text,boolean)'),'EXECUTE'),false),
  'functionRemoved',to_regprocedure('${signature}') IS NULL AND to_regprocedure('${catalogSignature}') IS NULL,
  'runtimeAclRemoved',NOT EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('ecv_s49_scope_reader','ecv_s49_owner_repository')
    AND (has_column_privilege(r.oid,'site_private.s49_asset_runtime','singleton','SELECT')
      OR has_column_privilege(r.oid,'site_private.s49_asset_runtime','enabled','SELECT'))));
ROLLBACK;`;
  const sqlSHA={open:sha256(open),close:sha256(close),observeClosed:sha256(observeClosed)};
  return {sources,witness,open,close,observeClosed,sqlSHA,tickets,owners:actors,expiresAt};
}
