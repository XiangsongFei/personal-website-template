-- J9 review candidate for assignments of previously verified immutable files.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,
                           'ecv_s3_grant_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
       (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>3
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_REFERENCE_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
   OR (SELECT count(*) FROM pg_class c WHERE c.oid IN
       (to_regclass('site_data.sites'),to_regclass('site_private.s49_files'),to_regclass('site_private.s49_ready_files'),
        to_regclass('site_private.s49_file_revisions'),to_regclass('site_private.s49_file_operations'),
        to_regclass('site_private.s49_file_receipts'),to_regclass('site_private.s49_file_audit'))
       AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>7
   OR EXISTS(SELECT FROM (VALUES
       ('site_private.auth_source_identity()','postgres','ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2'),
       ('site_private.lock_business_qualification()','ecv_s3_grant_writer','325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
     ) expected(signature,owner_name,hash)
     WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
       AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.hash))
 THEN RAISE EXCEPTION 'OWNER_REFERENCE_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_reference_writer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT ecv_owner_reference_writer TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_reference_writer;
GRANT EXECUTE ON FUNCTION site_private.request_uid(),site_private.business_site_complete(uuid),
 site_private.lock_business_qualification() TO ecv_owner_reference_writer;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_reference_runtime (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.owner_reference_runtime(singleton) VALUES(true);
ALTER TABLE site_private.owner_reference_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_reference_runtime FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_reference_runtime FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,UPDATE(enabled) ON site_private.owner_reference_runtime TO ecv_owner_reference_writer;
CREATE POLICY owner_reference_runtime_read ON site_private.owner_reference_runtime FOR SELECT TO ecv_owner_reference_writer USING(singleton);
CREATE POLICY owner_reference_runtime_lock ON site_private.owner_reference_runtime FOR UPDATE TO ecv_owner_reference_writer
 USING(singleton) WITH CHECK(false);
GRANT SELECT(id,owner_auth_user_id,status),UPDATE(updated_at) ON site_data.sites TO ecv_owner_reference_writer;
CREATE POLICY owner_reference_site_read ON site_data.sites FOR SELECT TO ecv_owner_reference_writer
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
CREATE POLICY owner_reference_site_lock ON site_data.sites FOR UPDATE TO ecv_owner_reference_writer
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active') WITH CHECK(false);
GRANT SELECT(id,auth_user_id,auth_session_id,revoked_at,expires_at,absolute_expires_at)
 ON site_private.business_session_grants TO ecv_owner_reference_writer;
CREATE POLICY owner_reference_grant_read ON site_private.business_session_grants FOR SELECT TO ecv_owner_reference_writer
 USING(auth_user_id=(SELECT site_private.request_uid())
   AND auth_session_id=(current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid);
GRANT SELECT(site_id,asset_id,kind,object_version) ON site_private.s49_files TO ecv_owner_reference_writer;
GRANT SELECT(site_id,asset_id,object_version) ON site_private.s49_ready_files TO ecv_owner_reference_writer;
GRANT SELECT(site_id,section,revision,content) ON site_private.resume_text_revisions TO ecv_owner_reference_writer;
CREATE POLICY owner_reference_projects_read ON site_private.resume_text_revisions FOR SELECT TO ecv_owner_reference_writer
 USING(section='projects' AND site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_file_read ON site_private.s49_files FOR SELECT TO ecv_owner_reference_writer
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_ready_read ON site_private.s49_ready_files FOR SELECT TO ecv_owner_reference_writer
 USING(site_private.business_site_complete(site_id));
GRANT SELECT,INSERT ON site_private.s49_file_operations,site_private.s49_file_receipts,site_private.s49_file_revisions
 TO ecv_owner_reference_writer;
GRANT INSERT ON site_private.s49_file_audit TO ecv_owner_reference_writer;
CREATE POLICY owner_reference_operation_read ON site_private.s49_file_operations FOR SELECT TO ecv_owner_reference_writer
 USING(kind='reference' AND actor_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_operation_append ON site_private.s49_file_operations FOR INSERT TO ecv_owner_reference_writer
 WITH CHECK(kind='reference' AND actor_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_receipt_read ON site_private.s49_file_receipts FOR SELECT TO ecv_owner_reference_writer
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_receipt_append ON site_private.s49_file_receipts FOR INSERT TO ecv_owner_reference_writer
 WITH CHECK(state='ready' AND site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_revision_read ON site_private.s49_file_revisions FOR SELECT TO ecv_owner_reference_writer
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_revision_append ON site_private.s49_file_revisions FOR INSERT TO ecv_owner_reference_writer
 WITH CHECK(site_private.business_site_complete(site_id));
CREATE POLICY owner_reference_audit_append ON site_private.s49_file_audit FOR INSERT TO ecv_owner_reference_writer
 WITH CHECK(site_private.business_site_complete(site_id));
GRANT CREATE ON SCHEMA site_api TO ecv_owner_reference_writer;
RESET ROLE;

SET LOCAL ROLE ecv_owner_reference_writer;
CREATE FUNCTION site_api.owner_file_reference(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $reference$
DECLARE
 who record;
 current_who record;
 owner_site uuid;
 grant_key uuid;
 request_key uuid;
 fingerprint text;
 configured boolean;
 prior site_private.s49_file_operations;
 receipt site_private.s49_file_receipts;
 expected_kind text;
 basis bigint;
 current_revision bigint;
 slot_key text;
 desired uuid;
 current_asset uuid;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
   OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR action IS NULL OR action NOT IN ('status','reference','receipt')
 THEN RAISE invalid_parameter_value; END IF;
 IF action='status' THEN
   IF args<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
 ELSE
   IF jsonb_typeof(args->'requestId') IS DISTINCT FROM 'string'
     OR coalesce(args->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   THEN RAISE invalid_parameter_value; END IF;
   request_key:=(args->>'requestId')::uuid;
 END IF;
 IF action='reference' THEN
   IF NOT(args ?& ARRAY['requestId','expectedRevision','slot','assetId'])
     OR (SELECT count(*) FROM jsonb_object_keys(args))<>4
     OR jsonb_typeof(args->'expectedRevision') IS DISTINCT FROM 'number'
     OR coalesce(args->>'expectedRevision','') !~ '^(0|[1-9][0-9]{0,15})$'
     OR jsonb_typeof(args->'slot') IS DISTINCT FROM 'string'
     OR (args->'assetId'<>'null'::jsonb AND
        (jsonb_typeof(args->'assetId') IS DISTINCT FROM 'string'
         OR args->>'assetId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
   THEN RAISE invalid_parameter_value; END IF;
   basis:=(args->>'expectedRevision')::bigint;
   IF basis>9007199254740991 THEN RAISE invalid_parameter_value; END IF;
   slot_key:=args->>'slot';
   expected_kind:=CASE WHEN slot_key IN ('avatar','pdf-zh','pdf-en') THEN slot_key
     WHEN slot_key ~ '^project:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN 'image' END;
   IF expected_kind IS NULL THEN RAISE invalid_parameter_value; END IF;
   desired:=(args->>'assetId')::uuid;
   fingerprint:=encode(sha256(convert_to('ecv.owner_file_reference.v1:'||args::text,'UTF8')),'hex');
 ELSIF action='receipt' AND (SELECT count(*) FROM jsonb_object_keys(args))<>1
 THEN RAISE invalid_parameter_value; END IF;

 SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
 SELECT enabled INTO STRICT configured FROM site_private.owner_reference_runtime WHERE singleton FOR SHARE;
 SELECT s.id INTO owner_site FROM site_data.sites s WHERE s.owner_auth_user_id=who.uid AND s.status='active';
 IF owner_site IS NULL OR NOT site_private.business_site_complete(owner_site) THEN RAISE insufficient_privilege; END IF;
 IF action='status' THEN RETURN jsonb_build_object('enabled',configured); END IF;

 -- Match the lock order used by text revisions and captured site versions.
 IF action='reference' THEN
   PERFORM 1 FROM site_data.sites WHERE id=owner_site FOR UPDATE;
   PERFORM pg_advisory_xact_lock(hashtextextended('s49.reference:'||owner_site::text,0));
 END IF;
 SELECT * INTO STRICT current_who FROM site_private.lock_business_qualification();
 IF (current_who.uid,current_who.sid) IS DISTINCT FROM (who.uid,who.sid)
   OR NOT site_private.business_site_complete(owner_site) THEN RAISE insufficient_privilege; END IF;
 SELECT g.id INTO grant_key FROM site_private.business_session_grants g WHERE (g.auth_user_id,g.auth_session_id)=(who.uid,who.sid)
   AND g.revoked_at IS NULL AND least(g.expires_at,g.absolute_expires_at)>clock_timestamp();
 IF grant_key IS NULL THEN RAISE insufficient_privilege; END IF;

 SELECT * INTO prior FROM site_private.s49_file_operations o WHERE (o.site_id,o.request_id)=(owner_site,request_key);
 IF FOUND THEN
   IF (prior.actor_uid,prior.actor_sid,prior.grant_id,prior.kind) IS DISTINCT FROM (who.uid,who.sid,grant_key,'reference')
      OR (action='reference' AND prior.fingerprint IS DISTINCT FROM fingerprint)
   THEN RAISE EXCEPTION 'OWNER_REFERENCE_CONFLICT' USING ERRCODE='PT409'; END IF;
   SELECT * INTO STRICT receipt FROM site_private.s49_file_receipts r WHERE (r.site_id,r.request_id)=(owner_site,request_key);
   RETURN jsonb_strip_nulls(jsonb_build_object('requestId',request_key,'state',receipt.state,
      'assetId',receipt.asset_id,'revision',receipt.revision));
 END IF;
 IF action='receipt' THEN RETURN jsonb_build_object('requestId',request_key,'state','unknown'); END IF;
 IF NOT configured THEN RAISE EXCEPTION 'OWNER_REFERENCE_DISABLED' USING ERRCODE='PT503'; END IF;
 SELECT coalesce(max(v.revision),0) INTO current_revision FROM site_private.s49_file_revisions v WHERE v.site_id=owner_site;
 IF current_revision IS DISTINCT FROM basis THEN RAISE EXCEPTION 'OWNER_REFERENCE_CONFLICT' USING ERRCODE='PT409'; END IF;
 IF expected_kind='image' AND NOT EXISTS(
   SELECT FROM (SELECT p.content FROM site_private.resume_text_revisions p WHERE p.site_id=owner_site AND p.section='projects'
       ORDER BY p.revision DESC LIMIT 1) latest
    CROSS JOIN LATERAL jsonb_array_elements(latest.content->'entries') item
   WHERE item->>'id'=substring(slot_key,9))
 THEN RAISE EXCEPTION 'OWNER_REFERENCE_PROJECT_MISSING' USING ERRCODE='PT404'; END IF;
 IF desired IS NOT NULL AND NOT EXISTS(
   SELECT FROM site_private.s49_files f JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
   WHERE f.site_id=owner_site AND f.asset_id=desired AND f.kind=expected_kind)
 THEN RAISE EXCEPTION 'OWNER_REFERENCE_ASSET_MISSING' USING ERRCODE='PT404'; END IF;
 INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,fingerprint)
 VALUES(owner_site,request_key,who.uid,who.sid,grant_key,'reference',fingerprint);
 SELECT v.asset_id INTO current_asset FROM site_private.s49_file_revisions v WHERE v.site_id=owner_site AND v.slot=slot_key
   ORDER BY v.revision DESC LIMIT 1;
 IF current_asset IS DISTINCT FROM desired THEN
   IF current_revision>=9007199254740991 THEN RAISE EXCEPTION 'OWNER_REFERENCE_LIMIT' USING ERRCODE='PT409'; END IF;
   current_revision:=current_revision+1;
   INSERT INTO site_private.s49_file_revisions(site_id,revision,request_id,slot,asset_id)
   VALUES(owner_site,current_revision,request_key,slot_key,desired);
   INSERT INTO site_private.s49_file_audit(site_id,request_id,revision)
   VALUES(owner_site,request_key,current_revision);
 END IF;
 INSERT INTO site_private.s49_file_receipts(site_id,request_id,asset_id,revision,state)
 VALUES(owner_site,request_key,desired,current_revision,'ready');
 PERFORM site_private.lock_business_qualification();
 RETURN jsonb_strip_nulls(jsonb_build_object('requestId',request_key,'state','ready','assetId',desired,'revision',current_revision));
EXCEPTION WHEN unique_violation THEN
 RAISE EXCEPTION 'OWNER_REFERENCE_CONFLICT' USING ERRCODE='PT409';
END;
$reference$;
REVOKE ALL ON FUNCTION site_api.owner_file_reference(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_reference_writer;
DO $permissions$
DECLARE writer oid:='ecv_owner_reference_writer'::regrole;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid='site_api.owner_file_reference(text,jsonb)'::regprocedure AND (p.proowner<>writer OR a.grantee<>writer))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_private','site_data','site_api')
             AND has_schema_privilege(writer,n.oid,'CREATE'))
 OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('site_private','site_data','site_api') AND c.relkind IN ('r','p')
     AND (has_table_privilege(writer,c.oid,'UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
       OR (c.relname NOT IN ('s49_file_operations','s49_file_receipts','s49_file_revisions','s49_file_audit')
           AND has_table_privilege(writer,c.oid,'INSERT'))
       OR (c.relname NOT IN ('sites','owner_reference_runtime') AND has_any_column_privilege(writer,c.oid,'UPDATE'))))
 THEN RAISE EXCEPTION 'OWNER_REFERENCE_ACL_SCOPE'; END IF;
END;
$permissions$;

REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_owner_reference_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
DECLARE writer oid:='ecv_owner_reference_writer'::regrole;
BEGIN
 IF (SELECT count(*) FROM pg_auth_members WHERE roleid=writer OR member=writer)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=writer AND member='postgres'::regrole
      AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
      WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer','ecv_owner_reference_writer')
        AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'OWNER_REFERENCE_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
