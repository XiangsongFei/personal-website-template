-- New, dedicated project business namespace. Existing Auth users are allowed.
-- Render offline. No previous pilot or business state may be shadowed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
SELECT pg_advisory_xact_lock(3303,5);
DO $scope$
BEGIN
 IF current_user<>session_user OR session_user<>'postgres' OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR NOT pg_has_role('postgres','pg_read_all_stats','USAGE')
    OR NOT has_schema_privilege('postgres','public','CREATE')
    OR NOT has_schema_privilege('authenticated','public','USAGE')
    OR NOT has_schema_privilege('postgres','extensions','USAGE WITH GRANT OPTION')
    OR NOT EXISTS(SELECT FROM pg_extension WHERE extname='pgcrypto' AND extnamespace='extensions'::regnamespace)
    OR to_regprocedure('extensions.hmac(bytea,bytea,text)') IS NULL
    OR (SELECT count(*) FROM pg_attribute WHERE NOT attisdropped AND
         ((attrelid='auth.users'::regclass AND attname IN ('id','email_confirmed_at','is_anonymous','deleted_at','banned_until','encrypted_password'))
          OR (attrelid='auth.sessions'::regclass AND attname IN ('id','user_id','created_at','oauth_client_id','not_after'))))<>11
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_api','ecv_product_request','ecv_product_writer','ecv_product_watermark'))
    OR NOT has_table_privilege('postgres','auth.users','SELECT')
    OR NOT has_table_privilege('postgres','auth.sessions','SELECT')
    OR NOT has_column_privilege('postgres','auth.users','id','REFERENCES')
    OR NOT has_table_privilege('postgres','auth.users','TRIGGER')
    OR NOT EXISTS(SELECT FROM pg_attribute WHERE attrelid='auth.users'::regclass AND attname='encrypted_password'
       AND NOT attisdropped AND atttypid='varchar'::regtype)
    OR EXISTS(SELECT FROM pg_namespace WHERE nspname IN ('site_private','site_credential','site_data','site_api',
       'goal_c_r3_private','goal_c_r3_api','cv_product_private','cv_product_api','cv_product_gate'))
    OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND NOT tgisinternal)
    OR EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='ecv_account_text_v1')
 THEN RAISE EXCEPTION 'UNEXPECTED_SAVE_BASELINE'; END IF;
END
$scope$;

-- @control
-- Localise the old global runtime and security checks to this single product.
ALTER TABLE cv_product_private.runtime
 ADD COLUMN project_ref text NOT NULL DEFAULT 'makwjnbubmrmopjhzror' CHECK(project_ref='makwjnbubmrmopjhzror'),
 ADD COLUMN auth_issuer text NOT NULL DEFAULT 'https://makwjnbubmrmopjhzror.supabase.co/auth/v1'
   CHECK(auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1'),
 ADD COLUMN activated_at timestamptz,
 ADD COLUMN retired_at timestamptz,
 ADD COLUMN trigger_definition text,
 ADD CHECK(NOT enabled OR (activated_at IS NOT NULL AND retired_at IS NULL AND trigger_definition IS NOT NULL
    AND enabled_since>=activated_at));
ALTER TABLE cv_product_private.accounts ADD COLUMN security_hold boolean NOT NULL DEFAULT false;
-- @epochs

CREATE ROLE ecv_product_watermark NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE TABLE cv_product_private.credential_watermarks(
 auth_user_id uuid PRIMARY KEY, changed_at timestamptz NOT NULL CHECK(isfinite(changed_at))
);
ALTER TABLE cv_product_private.credential_watermarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.credential_watermarks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_product_private.credential_watermarks FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT,UPDATE(changed_at) ON cv_product_private.credential_watermarks TO ecv_product_watermark;
CREATE POLICY mark ON cv_product_private.credential_watermarks TO ecv_product_watermark USING(true) WITH CHECK(true);
GRANT ecv_product_watermark TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT USAGE,CREATE ON SCHEMA cv_product_private TO ecv_product_watermark;
SET LOCAL ROLE ecv_product_watermark;
CREATE FUNCTION cv_product_private.record_credential_change() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $mark$
BEGIN
 IF TG_TABLE_SCHEMA<>'auth' OR TG_TABLE_NAME<>'users' OR TG_NAME<>'ecv_owner_credential_changed'
    OR TG_OP<>'UPDATE' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_NARGS<>0 THEN
   RAISE insufficient_privilege;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(3303,5);
 INSERT INTO cv_product_private.credential_watermarks(auth_user_id,changed_at)
 VALUES(NEW.id,clock_timestamp())
 ON CONFLICT(auth_user_id) DO UPDATE SET changed_at=greatest(
    cv_product_private.credential_watermarks.changed_at,excluded.changed_at);
 RETURN NULL;
END
$mark$;
REVOKE ALL ON FUNCTION cv_product_private.record_credential_change() FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_private.record_credential_change() TO postgres;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private FROM ecv_product_watermark;
REVOKE ecv_product_watermark FROM postgres GRANTED BY postgres RESTRICT;

CREATE FUNCTION cv_product_private.live_credential(uid uuid,started timestamptz) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $credential$
 SELECT $2 IS NOT NULL AND EXISTS(
   SELECT FROM cv_product_private.runtime r JOIN pg_catalog.pg_trigger t ON t.tgrelid='auth.users'::regclass
     JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
   WHERE r.singleton AND r.retired_at IS NULL AND $2>r.activated_at
     AND t.tgname='ecv_owner_credential_changed' AND NOT t.tgisinternal AND t.tgenabled='O'
     AND t.tgtype=17 AND pg_catalog.pg_get_triggerdef(t.oid)=r.trigger_definition
     AND p.oid='cv_product_private.record_credential_change()'::regprocedure
     AND p.proowner='ecv_product_watermark'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
     AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='__MARK_HASH__')
   AND NOT EXISTS(SELECT FROM cv_product_private.credential_watermarks w
     WHERE w.auth_user_id=$1 AND $2<=w.changed_at);
$credential$;
REVOKE ALL ON FUNCTION cv_product_private.live_credential(uuid,timestamptz) FROM PUBLIC,anon,authenticated,authenticator,service_role;
-- @actor
COMMIT;
