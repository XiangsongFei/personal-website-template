-- Keep upload verification and the original Owner's finalization separate.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>3
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_COMPLETION_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_s3_grant_writer,ecv_s3_authz_reader TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM site_private.owner_upload_runtime WHERE singleton AND NOT png_enabled AND NOT pdf_enabled)
    OR (SELECT count(*) FROM pg_class WHERE oid IN ('site_private.owner_upload_runtime'::regclass,
        'site_private.s49_files'::regclass,'site_private.s49_file_operations'::regclass,
        'site_private.s49_ready_files'::regclass,'site_private.s49_file_receipts'::regclass)
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>5
    OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid='site_api.owner_upload_admission(text,jsonb)'::regprocedure
        AND p.proowner='ecv_owner_upload_admission'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='50fe2cf8ddafb69099f6f98c16878f40efbd995b6e4a37e15319663bb773867a')
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_COMPLETION_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_upload_finisher NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE ecv_owner_upload_verifier_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_upload_finisher TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification(),site_private.request_uid(),
 site_private.business_qualified(),site_private.business_site_complete(uuid) TO ecv_owner_upload_finisher;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_upload_observations(
 site_id uuid NOT NULL,
 request_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 object_version uuid NOT NULL,
 native_version uuid NOT NULL,
 create_trace uuid NOT NULL UNIQUE,
 verify_trace uuid NOT NULL UNIQUE CHECK(verify_trace<>create_trace),
 evidence_sha256 text NOT NULL CHECK(evidence_sha256~'^[0-9a-f]{64}$'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(site_id,request_id),
 FOREIGN KEY(site_id,request_id,asset_id)
   REFERENCES site_private.s49_file_operations(site_id,request_id,asset_id) ON DELETE RESTRICT,
 FOREIGN KEY(site_id,asset_id,object_version)
   REFERENCES site_private.s49_files(site_id,asset_id,object_version) ON DELETE RESTRICT
);
ALTER TABLE site_private.owner_upload_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_upload_observations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_upload_observations FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER owner_upload_observations_immutable BEFORE UPDATE OR DELETE ON site_private.owner_upload_observations
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER owner_upload_observations_no_truncate BEFORE TRUNCATE ON site_private.owner_upload_observations
 EXECUTE FUNCTION site_private.reject_mutation();

GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_upload_finisher;
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_owner_upload_finisher;
GRANT USAGE ON SCHEMA site_private TO ecv_owner_upload_verifier_login;
GRANT SELECT,UPDATE(png_enabled) ON site_private.owner_upload_runtime TO ecv_owner_upload_finisher;
GRANT SELECT,INSERT ON site_private.owner_upload_observations TO ecv_owner_upload_finisher;
GRANT SELECT ON site_private.s49_files,site_private.s49_file_operations TO ecv_owner_upload_finisher;
GRANT SELECT,INSERT ON site_private.s49_ready_files,site_private.s49_file_receipts TO ecv_owner_upload_finisher;
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_owner_upload_finisher;
GRANT SELECT(id,auth_user_id,auth_session_id,expires_at,absolute_expires_at,revoked_at)
 ON site_private.business_session_grants TO ecv_owner_upload_finisher;

CREATE POLICY owner_upload_finish_config_read ON site_private.owner_upload_runtime FOR SELECT TO ecv_owner_upload_finisher USING(singleton);
CREATE POLICY owner_upload_finish_config_lock ON site_private.owner_upload_runtime FOR UPDATE TO ecv_owner_upload_finisher
 USING(singleton) WITH CHECK(false);
CREATE POLICY owner_upload_observation_read ON site_private.owner_upload_observations FOR SELECT TO ecv_owner_upload_finisher
 USING(CASE WHEN session_user='ecv_owner_upload_verifier_login' THEN true ELSE site_private.business_site_complete(site_id) END);
CREATE POLICY owner_upload_observation_add ON site_private.owner_upload_observations FOR INSERT TO ecv_owner_upload_finisher
 WITH CHECK(session_user='ecv_owner_upload_verifier_login');
CREATE POLICY owner_upload_finish_files ON site_private.s49_files FOR SELECT TO ecv_owner_upload_finisher
 USING(CASE WHEN session_user='ecv_owner_upload_verifier_login' THEN true ELSE site_private.business_site_complete(site_id) END);
CREATE POLICY owner_upload_finish_operations ON site_private.s49_file_operations FOR SELECT TO ecv_owner_upload_finisher
 USING(kind='upload' AND CASE WHEN session_user='ecv_owner_upload_verifier_login' THEN true
   ELSE actor_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id) END);
CREATE POLICY owner_upload_finish_site ON site_data.sites FOR SELECT TO ecv_owner_upload_finisher
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
CREATE POLICY owner_upload_finish_grant ON site_private.business_session_grants FOR SELECT TO ecv_owner_upload_finisher
 USING(auth_user_id=(SELECT site_private.request_uid()) AND site_private.business_qualified());
CREATE POLICY owner_upload_finish_ready_read ON site_private.s49_ready_files FOR SELECT TO ecv_owner_upload_finisher
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_upload_finish_ready_add ON site_private.s49_ready_files FOR INSERT TO ecv_owner_upload_finisher
 WITH CHECK(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY owner_upload_finish_receipt_read ON site_private.s49_file_receipts FOR SELECT TO ecv_owner_upload_finisher
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_upload_finish_receipt_add ON site_private.s49_file_receipts FOR INSERT TO ecv_owner_upload_finisher
 WITH CHECK(state='ready' AND site_private.business_site_complete(site_id) AND site_private.business_qualified());
RESET ROLE;

SET LOCAL ROLE ecv_owner_upload_finisher;
CREATE FUNCTION site_private.record_owner_upload_observation(site_key uuid, request_key uuid, asset_key uuid,
 version_key uuid, native_key uuid, create_key uuid, verify_key uuid, observed_size integer, observed_sha256 text, evidence text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE content_kind text; settings site_private.owner_upload_runtime%ROWTYPE;
BEGIN
 IF session_user<>'ecv_owner_upload_verifier_login' OR current_setting('role')<>'none'
    OR current_setting('transaction_isolation')<>'read committed' THEN RAISE insufficient_privilege; END IF;
 IF native_key IS NULL OR create_key IS NULL OR verify_key IS NULL OR create_key=verify_key
    OR coalesce(evidence,'')!~'^[0-9a-f]{64}$' THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO STRICT settings FROM site_private.owner_upload_runtime WHERE singleton FOR SHARE;
 SELECT f.kind INTO content_kind FROM site_private.s49_file_operations o
 JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(o.site_id,o.asset_id)
 WHERE o.kind='upload' AND (o.site_id,o.request_id,o.asset_id,f.object_version,f.byte_size,f.sha256)=
   (site_key,request_key,asset_key,version_key,observed_size,observed_sha256);
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF NOT (CASE WHEN content_kind IN ('avatar','image') THEN settings.png_enabled ELSE settings.pdf_enabled END)
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_CLOSED' USING ERRCODE='PT503'; END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('owner-upload-trace:'||least(create_key,verify_key)::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('owner-upload-trace:'||greatest(create_key,verify_key)::text,0));
 IF EXISTS(SELECT FROM site_private.owner_upload_observations a WHERE
    (a.site_id,a.request_id) IS DISTINCT FROM (site_key,request_key)
    AND (a.create_trace IN (create_key,verify_key) OR a.verify_trace IN (create_key,verify_key)))
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_OBSERVATION_CONFLICT' USING ERRCODE='PT409'; END IF;
 INSERT INTO site_private.owner_upload_observations(
   site_id,request_id,asset_id,object_version,native_version,create_trace,verify_trace,evidence_sha256)
 VALUES(site_key,request_key,asset_key,version_key,native_key,create_key,verify_key,evidence)
 ON CONFLICT(site_id,request_id) DO NOTHING;
 IF NOT EXISTS(SELECT FROM site_private.owner_upload_observations a WHERE
    (a.site_id,a.request_id,a.asset_id,a.object_version,a.native_version,a.create_trace,a.verify_trace,a.evidence_sha256)=
    (site_key,request_key,asset_key,version_key,native_key,create_key,verify_key,evidence))
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_OBSERVATION_CONFLICT' USING ERRCODE='PT409'; END IF;
 RETURN true;
END;
$fn$;

CREATE FUNCTION site_api.owner_upload_completion(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 actor record;
 scope uuid;
 grant_key uuid;
 request_key uuid;
 original site_private.s49_file_operations%ROWTYPE;
 witness site_private.owner_upload_observations%ROWTYPE;
 settings site_private.owner_upload_runtime%ROWTYPE;
 content_kind text;
 receipt_state text;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed' THEN RAISE insufficient_privilege; END IF;
 IF action IS NULL OR action NOT IN ('scope','seal') OR jsonb_typeof(args) IS DISTINCT FROM 'object'
    OR octet_length(args::text)>128 THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 SELECT s.id INTO scope FROM site_data.sites s WHERE s.owner_auth_user_id=actor.uid AND s.status='active';
 IF scope IS NULL OR NOT site_private.business_site_complete(scope) THEN RAISE insufficient_privilege; END IF;
 SELECT g.id INTO STRICT grant_key FROM site_private.business_session_grants g
 WHERE (g.auth_user_id,g.auth_session_id)=(actor.uid,actor.sid)
   AND g.revoked_at IS NULL AND least(g.expires_at,g.absolute_expires_at)>clock_timestamp();
 IF action='scope' THEN
   IF args<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
   RETURN jsonb_build_object('uid',actor.uid,'sid',actor.sid,'siteId',scope,'grantId',grant_key);
 END IF;

 IF args-ARRAY['requestId']<>'{}'::jsonb OR coalesce(args->>'requestId','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE invalid_parameter_value; END IF;
 request_key:=(args->>'requestId')::uuid;
 SELECT * INTO STRICT settings FROM site_private.owner_upload_runtime WHERE singleton FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended('owner-upload-complete:'||scope::text||':'||request_key::text,0));
 SELECT * INTO original FROM site_private.s49_file_operations o WHERE (o.site_id,o.request_id)=(scope,request_key);
 IF NOT FOUND OR (original.actor_uid,original.actor_sid,original.grant_id) IS DISTINCT FROM (actor.uid,actor.sid,grant_key)
 THEN RETURN jsonb_build_object('requestId',request_key,'state','unknown'); END IF;

 SELECT r.state INTO receipt_state FROM site_private.s49_file_receipts r WHERE (r.site_id,r.request_id)=(scope,request_key)
   AND (r.asset_id=original.asset_id OR r.state='failed' AND r.asset_id IS NULL);
 IF FOUND THEN
   IF receipt_state='ready' AND NOT EXISTS(SELECT FROM site_private.s49_ready_files f
      WHERE (f.site_id,f.asset_id,f.upload_request_id)=(scope,original.asset_id,request_key))
   THEN receipt_state:='pending'; END IF;
   RETURN jsonb_build_object('requestId',request_key,'state',receipt_state,'assetId',original.asset_id);
 END IF;
 -- Keep the immutable observation available for retries under the original live grant.
 SELECT * INTO witness FROM site_private.owner_upload_observations a WHERE (a.site_id,a.request_id)=(scope,request_key);
 IF NOT FOUND THEN RETURN jsonb_build_object('requestId',request_key,'state','pending','assetId',original.asset_id); END IF;
 SELECT f.kind INTO STRICT content_kind FROM site_private.s49_files f
   WHERE (f.site_id,f.asset_id,f.object_version)=(scope,original.asset_id,witness.object_version);
 IF NOT (CASE WHEN content_kind IN ('avatar','image') THEN settings.png_enabled ELSE settings.pdf_enabled END)
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_CLOSED' USING ERRCODE='PT503'; END IF;

 INSERT INTO site_private.s49_ready_files(site_id,asset_id,object_version,native_version,verifier_sha256,upload_request_id)
 VALUES(scope,original.asset_id,witness.object_version,witness.native_version,witness.evidence_sha256,request_key);
 INSERT INTO site_private.s49_file_receipts(site_id,request_id,asset_id,state)
 VALUES(scope,request_key,original.asset_id,'ready');
 IF NOT site_private.business_qualified() OR NOT site_private.business_site_complete(scope) THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('requestId',request_key,'state','ready','assetId',original.asset_id);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END;
$fn$;
REVOKE ALL ON FUNCTION site_private.record_owner_upload_observation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,text,text),
 site_api.owner_upload_completion(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.record_owner_upload_observation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,text,text)
 TO ecv_owner_upload_verifier_login;
RESET ROLE;
SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_owner_upload_finisher;
RESET ROLE;

DO $closed$
DECLARE verifier_role oid:='ecv_owner_upload_verifier_login'::regrole::oid;
BEGIN
 IF EXISTS(SELECT FROM site_private.owner_upload_observations)
    OR NOT EXISTS(SELECT FROM site_private.owner_upload_runtime WHERE singleton AND NOT png_enabled AND NOT pdf_enabled)
    OR EXISTS(SELECT FROM pg_roles WHERE oid=verifier_role AND
       (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR EXISTS(SELECT FROM pg_auth_members WHERE member=verifier_role OR roleid=verifier_role
       AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR has_table_privilege(verifier_role,'site_private.s49_ready_files','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege(verifier_role,'site_private.s49_file_receipts','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege(verifier_role,'site_api.owner_upload_completion(text,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_COMPLETION_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_owner_upload_finisher,ecv_s3_owner,ecv_s3_grant_writer,ecv_s3_authz_reader FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
