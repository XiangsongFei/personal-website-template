-- J9 closed candidate for one durable ordinary Owner upload request.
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
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>3
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_grant_writer,ecv_s3_authz_reader TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
     AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM pg_constraint c WHERE c.conrelid=to_regclass('site_private.s49_asset_runtime')
       AND c.contype='c' AND c.convalidated AND pg_get_expr(c.conbin,c.conrelid)='(NOT enabled)')
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.s49_files'),to_regclass('site_private.s49_ready_files'),
         to_regclass('site_private.s49_file_operations'),to_regclass('site_private.s49_file_receipts'),
         to_regclass('site_private.business_session_grants'),to_regclass('site_data.sites'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>6
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('site_private.lock_business_qualification()')
       AND proowner='ecv_s3_grant_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_upload_admission NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_upload_admission TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification(),site_private.request_uid(),
 site_private.business_qualified(),site_private.business_site_complete(uuid) TO ecv_owner_upload_admission;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_upload_runtime(
 singleton boolean PRIMARY KEY CHECK(singleton),
 png_enabled boolean NOT NULL DEFAULT false,
 pdf_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.owner_upload_runtime(singleton) VALUES(true);
ALTER TABLE site_private.owner_upload_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_upload_runtime FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_upload_runtime FROM PUBLIC,anon,authenticated,authenticator,service_role;

GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_upload_admission;
GRANT CREATE ON SCHEMA site_api TO ecv_owner_upload_admission;
GRANT SELECT,UPDATE(png_enabled) ON site_private.owner_upload_runtime TO ecv_owner_upload_admission;
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_owner_upload_admission;
GRANT SELECT(id,auth_user_id,auth_session_id,expires_at,absolute_expires_at,revoked_at)
 ON site_private.business_session_grants TO ecv_owner_upload_admission;
GRANT SELECT,INSERT ON site_private.s49_files,site_private.s49_file_operations TO ecv_owner_upload_admission;
GRANT SELECT(site_id,request_id,asset_id,state) ON site_private.s49_file_receipts TO ecv_owner_upload_admission;
GRANT SELECT(site_id,asset_id,object_version,upload_request_id) ON site_private.s49_ready_files TO ecv_owner_upload_admission;

CREATE POLICY owner_upload_config ON site_private.owner_upload_runtime FOR SELECT TO ecv_owner_upload_admission USING(singleton);
CREATE POLICY owner_upload_config_lock ON site_private.owner_upload_runtime FOR UPDATE TO ecv_owner_upload_admission
 USING(singleton) WITH CHECK(false);
CREATE POLICY owner_upload_sites ON site_data.sites FOR SELECT TO ecv_owner_upload_admission
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
CREATE POLICY owner_upload_grant ON site_private.business_session_grants FOR SELECT TO ecv_owner_upload_admission
 USING(auth_user_id=(SELECT site_private.request_uid()) AND site_private.business_qualified());
CREATE POLICY owner_upload_file_read ON site_private.s49_files FOR SELECT TO ecv_owner_upload_admission
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_upload_file_insert ON site_private.s49_files FOR INSERT TO ecv_owner_upload_admission
 WITH CHECK(site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY owner_upload_request_read ON site_private.s49_file_operations FOR SELECT TO ecv_owner_upload_admission
 USING(kind='upload' AND actor_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_upload_request_insert ON site_private.s49_file_operations FOR INSERT TO ecv_owner_upload_admission
 WITH CHECK(kind='upload' AND actor_uid=(SELECT site_private.request_uid())
    AND site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY owner_upload_receipt_read ON site_private.s49_file_receipts FOR SELECT TO ecv_owner_upload_admission
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_upload_ready_read ON site_private.s49_ready_files FOR SELECT TO ecv_owner_upload_admission
 USING(site_private.business_site_complete(site_id));
RESET ROLE;

SET LOCAL ROLE ecv_owner_upload_admission;
CREATE FUNCTION site_api.owner_upload_admission(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 actor record;
 verified record;
 scope uuid;
 grant_key uuid;
 settings site_private.owner_upload_runtime%ROWTYPE;
 original site_private.s49_file_operations%ROWTYPE;
 prior_file site_private.s49_files%ROWTYPE;
 key uuid;
 asset uuid;
 object_version uuid;
 kind text;
 label text;
 size_bytes integer;
 hash text;
 wire text;
 fingerprint text;
 result_state text;
 result jsonb;
 under_limit boolean;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;
 IF action IS NULL OR action NOT IN ('status','prepare','receipt') OR
   jsonb_typeof(args) IS DISTINCT FROM 'object' OR octet_length(args::text)>2048
 THEN RAISE invalid_parameter_value; END IF;

 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 SELECT * INTO STRICT settings FROM site_private.owner_upload_runtime WHERE singleton FOR SHARE;
 SELECT s.id INTO scope FROM site_data.sites s WHERE s.owner_auth_user_id=actor.uid AND s.status='active';
 IF scope IS NULL OR NOT site_private.business_site_complete(scope) THEN RAISE insufficient_privilege; END IF;
 SELECT g.id INTO STRICT grant_key FROM site_private.business_session_grants g
 WHERE (g.auth_user_id,g.auth_session_id)=(actor.uid,actor.sid)
   AND g.revoked_at IS NULL AND least(g.expires_at,g.absolute_expires_at)>clock_timestamp();
 IF action='status' THEN
   IF args<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
   SELECT count(*)<64 INTO under_limit FROM site_private.s49_files f WHERE f.site_id=scope;
   RETURN jsonb_build_object('siteId',scope,'png',settings.png_enabled AND under_limit,'pdf',settings.pdf_enabled AND under_limit);
 END IF;

 IF coalesce(args->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE invalid_parameter_value; END IF;
 key:=(args->>'requestId')::uuid;
 IF action='prepare' THEN
   IF NOT args ?& ARRAY['requestId','kind','name','size','digest','fingerprint']
      OR args-ARRAY['requestId','kind','name','size','digest','fingerprint']<>'{}'::jsonb
      OR coalesce(args->>'kind','') NOT IN ('avatar','image','pdf-zh','pdf-en')
      OR jsonb_typeof(args->'name') IS DISTINCT FROM 'string'
      OR jsonb_typeof(args->'size') IS DISTINCT FROM 'number'
      OR coalesce(args->>'size','') !~ '^[1-9][0-9]{0,6}$'
      OR coalesce(args->>'digest','') !~ '^[a-f0-9]{64}$'
      OR coalesce(args->>'fingerprint','') !~ '^[a-f0-9]{64}$'
   THEN RAISE invalid_parameter_value; END IF;
   kind:=args->>'kind';
   label:=args->>'name';
   size_bytes:=(args->>'size')::integer;
   hash:=args->>'digest';
   IF octet_length(label) NOT BETWEEN 1 AND 240 OR label IN ('.','..') OR label<>btrim(label)
      OR label IS DISTINCT FROM normalize(label,NFC) OR label ~ U&'[[:cntrl:]\202A-\202E\2066-\2069]'
      OR strpos(label,'/')>0 OR strpos(label,chr(92))>0
      OR size_bytes>(CASE WHEN kind IN ('avatar','image') THEN 65536 ELSE 5242880 END)
   THEN RAISE invalid_parameter_value; END IF;
   wire:=format('["upload",%s,%s,%s,%s]',to_json(kind),to_json(label),to_json(hash),size_bytes);
   fingerprint:=encode(sha256(convert_to(wire,'UTF8')),'hex');
   IF fingerprint IS DISTINCT FROM args->>'fingerprint' THEN RAISE invalid_parameter_value; END IF;
 ELSIF args-ARRAY['requestId']<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;

 SELECT * INTO STRICT verified FROM site_private.lock_business_qualification();
 IF (verified.uid,verified.sid) IS DISTINCT FROM (actor.uid,actor.sid) OR NOT site_private.business_site_complete(scope)
 THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO original FROM site_private.s49_file_operations o WHERE (o.site_id,o.request_id)=(scope,key);
 IF FOUND THEN
   IF (original.actor_uid,original.actor_sid,original.grant_id) IS DISTINCT FROM (actor.uid,actor.sid,grant_key)
   THEN
     IF action='receipt' THEN RETURN jsonb_build_object('requestId',key,'state','unknown'); END IF;
     RAISE EXCEPTION 'OWNER_UPLOAD_CONFLICT' USING ERRCODE='PT409';
   END IF;
   SELECT * INTO STRICT prior_file FROM site_private.s49_files f WHERE (f.site_id,f.asset_id)=(scope,original.asset_id);
   IF action='prepare' AND (original.fingerprint,prior_file.kind,prior_file.display_name,prior_file.byte_size,prior_file.sha256)
     IS DISTINCT FROM (fingerprint,kind,label,size_bytes,hash)
   THEN RAISE EXCEPTION 'OWNER_UPLOAD_CONFLICT' USING ERRCODE='PT409'; END IF;
   SELECT r.state INTO result_state FROM site_private.s49_file_receipts r
   WHERE (r.site_id,r.request_id)=(scope,key) AND (r.asset_id=original.asset_id OR r.state='failed' AND r.asset_id IS NULL);
   IF result_state='ready' AND NOT EXISTS(SELECT FROM site_private.s49_ready_files f WHERE
     (f.site_id,f.asset_id,f.object_version,f.upload_request_id)=(scope,original.asset_id,prior_file.object_version,key))
   THEN result_state:=NULL; END IF;
   result:=jsonb_build_object('requestId',key,'state',coalesce(result_state,'pending'),'assetId',original.asset_id);
   RETURN CASE WHEN action='prepare' THEN jsonb_build_object('receipt',result) ELSE result END;
 END IF;
 IF action='receipt' THEN RETURN jsonb_build_object('requestId',key,'state','unknown'); END IF;
 IF NOT (CASE WHEN kind IN ('avatar','image') THEN settings.png_enabled ELSE settings.pdf_enabled END)
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_CLOSED' USING ERRCODE='PT503'; END IF;
 IF (SELECT count(*) FROM site_private.s49_files f WHERE f.site_id=scope)>=64
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_LIMIT' USING ERRCODE='PT409'; END IF;

 asset:=gen_random_uuid();
 object_version:=gen_random_uuid();
 INSERT INTO site_private.s49_files(site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
 VALUES(scope,asset,object_version,kind,label,size_bytes,hash);
 INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,asset_id,fingerprint)
 VALUES(scope,key,actor.uid,actor.sid,grant_key,'upload',asset,fingerprint);
 IF NOT site_private.business_qualified() OR NOT site_private.business_site_complete(scope)
 THEN RAISE insufficient_privilege; END IF;
 -- The native writer receives only this first committed claim. A separately
 -- qualified verifier owns all ready rows and final receipts.
 RETURN jsonb_build_object('claim',jsonb_build_object('id',asset,'requestId',key,'siteId',scope,
   'objectVersion',object_version,'kind',kind,'size',size_bytes,'sha256',hash));
EXCEPTION
 WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
 WHEN unique_violation THEN RAISE EXCEPTION 'OWNER_UPLOAD_CONFLICT' USING ERRCODE='PT409';
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.owner_upload_admission(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_upload_runtime WHERE singleton AND NOT png_enabled AND NOT pdf_enabled)
   OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid='site_api.owner_upload_admission(text,jsonb)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_UPLOAD_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_upload_admission;
RESET ROLE;
REVOKE ecv_owner_upload_admission,ecv_s3_owner,ecv_s3_grant_writer,ecv_s3_authz_reader FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
