-- Fence ordinary business sessions after a committed Auth credential change.
-- Installation leaves the independent Auth trigger absent.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE owner_role oid:='ecv_s3_owner'::regrole::oid;
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=owner_role
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=owner_role)<>1
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=owner_role
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR pg_has_role(current_user,owner_role,'USAGE') OR pg_has_role(current_user,owner_role,'SET')
 THEN RAISE EXCEPTION 'OWNER_CREDENTIAL_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('site_private.auth_source_identity()')
        AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2')
    OR NOT EXISTS(SELECT FROM pg_attribute WHERE attrelid='auth.sessions'::regclass AND attname='created_at'
        AND NOT attisdropped AND atttypid='pg_catalog.timestamptz'::regtype)
    OR NOT has_column_privilege('postgres','auth.sessions','created_at','SELECT')
    OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed')
 THEN RAISE EXCEPTION 'OWNER_CREDENTIAL_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE SCHEMA site_credential AUTHORIZATION ecv_s3_owner;
SET LOCAL ROLE ecv_s3_owner;
REVOKE ALL ON SCHEMA site_credential FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA site_credential TO postgres;
CREATE TABLE site_credential.owner_credential_watermarks (
 auth_user_id uuid PRIMARY KEY,
 changed_at timestamptz NOT NULL
);
ALTER TABLE site_credential.owner_credential_watermarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_credential.owner_credential_watermarks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_credential.owner_credential_watermarks FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_credential.owner_credential_watermarks TO postgres;
CREATE POLICY owner_credential_record ON site_credential.owner_credential_watermarks
 FOR INSERT TO ecv_s3_owner WITH CHECK(true);
CREATE POLICY owner_credential_read ON site_credential.owner_credential_watermarks
 FOR SELECT TO ecv_s3_owner USING(true);
CREATE POLICY owner_credential_advance ON site_credential.owner_credential_watermarks
 FOR UPDATE TO ecv_s3_owner USING(true) WITH CHECK(true);

CREATE FUNCTION site_private.owner_record_credential_change() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF TG_TABLE_SCHEMA<>'auth' OR TG_TABLE_NAME<>'users' OR TG_NAME<>'ecv_owner_credential_changed'
    OR TG_OP<>'UPDATE' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_NARGS<>0 THEN
  RAISE insufficient_privilege;
 END IF;
 INSERT INTO site_credential.owner_credential_watermarks(auth_user_id,changed_at)
 VALUES(NEW.id,clock_timestamp())
 ON CONFLICT(auth_user_id) DO UPDATE SET changed_at=greatest(
   site_credential.owner_credential_watermarks.changed_at,excluded.changed_at);
 RETURN NULL;
END;
$fn$;
REVOKE ALL ON FUNCTION site_private.owner_record_credential_change() FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

CREATE OR REPLACE FUNCTION site_private.auth_source_identity() RETURNS TABLE(uid uuid, sid uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE c jsonb; u uuid; s uuid;
BEGIN
 -- Only the dedicated internal PostgREST login may establish this request context.
 -- SQL/GUC simulation by postgres or an authenticated DB login is NOT a JWT.
 IF session_user<>'ecv_s3_internal_api_login' OR pg_catalog.current_setting('role',true) IS DISTINCT FROM 'authenticated' THEN
  RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
 BEGIN
  c:=nullif(pg_catalog.current_setting('request.jwt.claims',true),'')::jsonb;
 EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501';
 END;
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
 IF c->>'iss' IS DISTINCT FROM 'https://makwjnbubmrmopjhzror.supabase.co/auth/v1' OR c->>'aud' IS DISTINCT FROM 'authenticated'
    OR c->>'role' IS DISTINCT FROM 'authenticated' OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
    OR coalesce(c->>'sub','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(c->>'session_id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(c->>'exp','') !~ '^[0-9]{1,12}$' THEN
  RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501';
 END IF;
 u:=(c->>'sub')::uuid; s:=(c->>'session_id')::uuid;
 IF jsonb_typeof(c->'amr') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(c->'amr') AS entry(value) WHERE value->>'method'='password')
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') AS entry(value) WHERE value->>'method' IN ('otp','recovery')) THEN
  RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
 IF (c->>'exp')::bigint <= extract(epoch FROM pg_catalog.clock_timestamp())
    OR NOT EXISTS (SELECT FROM auth.users a WHERE a.id=u AND a.email_confirmed_at IS NOT NULL
      AND NOT a.is_anonymous AND (a.banned_until IS NULL OR a.banned_until<=pg_catalog.clock_timestamp()))
    OR NOT EXISTS (SELECT FROM auth.sessions a WHERE a.id=s AND a.user_id=u
      AND (a.not_after IS NULL OR a.not_after>pg_catalog.clock_timestamp())
      AND NOT EXISTS (SELECT FROM site_credential.owner_credential_watermarks w
        WHERE w.auth_user_id=u AND (a.created_at IS NULL OR a.created_at<=w.changed_at))) THEN
  RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT u,s;
END;
$fn$;

DO $closed$
BEGIN
 IF EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed')
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_private.owner_record_credential_change()'::regprocedure AND a.grantee<>p.proowner)
    OR EXISTS(SELECT FROM site_credential.owner_credential_watermarks)
 THEN RAISE EXCEPTION 'OWNER_CREDENTIAL_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
