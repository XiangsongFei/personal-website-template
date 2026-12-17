-- OFFLINE PRODUCT CANDIDATE. Not a migration or an opening command.
-- Requires the closed admin baseline, including the Stage 33 credential fence
-- implementation. No pilot roles, timeboxes or policies are altered here.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
DO $privileges$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname=session_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR NOT pg_has_role('postgres','pg_read_all_stats','USAGE')
    OR NOT has_schema_privilege('postgres','site_private','USAGE')
    OR NOT has_schema_privilege('postgres','site_data','USAGE')
    OR NOT has_table_privilege('postgres','site_data.sites','SELECT')
    OR NOT has_table_privilege('postgres','site_private.business_runtime','SELECT')
    OR NOT has_table_privilege('postgres','site_private.user_security_state','SELECT')
    OR NOT has_column_privilege('postgres','auth.users','id','REFERENCES')
    OR NOT has_table_privilege('postgres','auth.users','SELECT')
    OR NOT has_table_privilege('postgres','auth.sessions','SELECT')
 THEN RAISE EXCEPTION 'PRODUCT_INSTALLER_NOT_READY'; END IF;
END
$privileges$;
DO $baseline$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
   OR current_setting('server_version_num')<>'170012'
   OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
   OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled
       AND NOT proof_verifier_ready AND project_ref='makwjnbubmrmopjhzror'
       AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='site_private.owner_record_credential_change()'::regprocedure
       AND proowner='ecv_s3_owner'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='8aa9783093513250b3e5bd943e2d37dbc25ad6bf6f8cffe1e05d14b307320d31')
   OR EXISTS(SELECT FROM goal_c_r3_private.pilot)
   OR EXISTS(SELECT FROM goal_c_r3_private.scope)
   OR EXISTS(SELECT FROM site_data.sites)
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='goal_c_r3_private.live_credential(uuid,timestamptz)'::regprocedure
       AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='e477bfd73717954389d5a56e27052ad8c4d29709cdec94068ea4569ed7ae3683')
 THEN RAISE EXCEPTION 'PRODUCT_BASELINE_MISMATCH'; END IF;
END
$baseline$;

CREATE ROLE ecv_product_api NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
CREATE ROLE ecv_product_request NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE ecv_product_writer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA cv_product_private;
CREATE SCHEMA cv_product_api;
REVOKE ALL ON SCHEMA cv_product_private,cv_product_api FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA cv_product_api TO ecv_product_request;
GRANT USAGE ON SCHEMA cv_product_private TO ecv_product_writer;
-- An operator may stop the service globally, freeze an account, or invalidate
-- all its older sessions. Only a new password login may create a new admission.
CREATE TABLE cv_product_private.runtime (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 enabled_since timestamptz, CHECK(NOT enabled OR (enabled_since IS NOT NULL AND isfinite(enabled_since)))
);
INSERT INTO cv_product_private.runtime(singleton) VALUES(true);
CREATE TABLE cv_product_private.accounts (
 uid uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 invalid_before timestamptz, enabled boolean NOT NULL DEFAULT true, epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0)
);
CREATE TABLE cv_product_private.sessions (
 sid uuid PRIMARY KEY, uid uuid NOT NULL REFERENCES cv_product_private.accounts(uid) ON DELETE CASCADE,
 global_epoch bigint, epoch bigint NOT NULL, started timestamptz NOT NULL, revoked_at timestamptz
);
-- Administrative control rows are visible only inside the checked
-- management context. The application roles have no direct table access.
ALTER TABLE cv_product_private.runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.sessions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA cv_product_private FROM PUBLIC,anon,authenticated,authenticator,service_role,
 ecv_product_request,ecv_product_api,ecv_product_writer;

-- Management changes must first take the exclusive (3303,5) lock, in
-- the same transaction. An old SID must never revive after a re-opening.
CREATE FUNCTION cv_product_private.advance_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fence$
BEGIN
 IF TG_TABLE_NAME='runtime' THEN
   IF NEW.enabled AND NOT OLD.enabled THEN NEW.enabled_since:=clock_timestamp();
   ELSE NEW.enabled_since:=OLD.enabled_since; END IF;
 ELSIF TG_TABLE_NAME='accounts' THEN
   IF OLD.uid<>NEW.uid OR NEW.epoch<OLD.epoch THEN RAISE insufficient_privilege; END IF;
   IF OLD.enabled IS DISTINCT FROM NEW.enabled OR OLD.epoch<>NEW.epoch THEN
     NEW.epoch:=greatest(NEW.epoch,OLD.epoch+1);
     NEW.invalid_before:=clock_timestamp();
   ELSE NEW.invalid_before:=OLD.invalid_before; END IF;
 ELSE RAISE insufficient_privilege;
 END IF;
 RETURN NEW;
END
$fence$;
REVOKE ALL ON FUNCTION cv_product_private.advance_fence() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER product_runtime_fence BEFORE UPDATE ON cv_product_private.runtime
 FOR EACH ROW EXECUTE FUNCTION cv_product_private.advance_fence();
CREATE TRIGGER product_account_fence BEFORE UPDATE ON cv_product_private.accounts
 FOR EACH ROW EXECUTE FUNCTION cv_product_private.advance_fence();

-- The private PostgREST instance verifies issuer, key and audience before
-- normalizing its JWT role. No identity, owner or TTL is supplied by a browser.
CREATE FUNCTION cv_product_private.actor(enroll boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $actor$
DECLARE
 c jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 u uuid; s uuid; first_seen timestamptz; current_epoch bigint; global_generation bigint;
 checked timestamptz; pwd bigint; issued bigint; valid_until bigint;
BEGIN
 IF session_user<>'ecv_product_api' OR current_setting('role',true) IS DISTINCT FROM 'ecv_product_request'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_database()<>'postgres' OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR jsonb_typeof(c) IS DISTINCT FROM 'object'
    OR c->>'iss' IS DISTINCT FROM 'https://makwjnbubmrmopjhzror.supabase.co/auth/v1'
    OR c->>'aud' IS DISTINCT FROM 'authenticated' OR c->>'role' IS DISTINCT FROM 'ecv_product_request'
    OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR c ? 'client_id'
    OR jsonb_typeof(c->'exp') IS DISTINCT FROM 'number' OR coalesce(c->>'exp','') !~ '^[0-9]{1,12}$'
    OR jsonb_typeof(c->'iat') IS DISTINCT FROM 'number' OR coalesce(c->>'iat','') !~ '^[0-9]{1,12}$'
    OR jsonb_typeof(c->'amr') IS DISTINCT FROM 'array'
 THEN RAISE insufficient_privilege; END IF;
 u:=(c->>'sub')::uuid; s:=(c->>'session_id')::uuid;
 issued:=(c->>'iat')::bigint; valid_until:=(c->>'exp')::bigint;
 SELECT max((a->>'timestamp')::bigint) INTO pwd FROM jsonb_array_elements(c->'amr') a
   WHERE a->>'method'='password' AND jsonb_typeof(a->'timestamp')='number' AND a->>'timestamp' ~ '^[0-9]{1,12}$';
 IF u IS NULL OR s IS NULL OR pwd IS NULL OR pwd<=0 OR pwd>issued OR issued>=valid_until
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method' IN ('otp','recovery'))
 THEN RAISE insufficient_privilege; END IF;
 -- Same interlock as the approved password watermark. Check time AFTER waits.
 PERFORM pg_catalog.pg_advisory_xact_lock_shared(3303,5);
 IF enroll THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(3304,pg_catalog.hashtext(u::text));
 END IF;
 checked:=clock_timestamp();
 IF issued>extract(epoch FROM checked) OR valid_until<=extract(epoch FROM checked)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled FOR SHARE)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled
       AND NOT proof_verifier_ready AND project_ref='makwjnbubmrmopjhzror'
       AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR EXISTS(SELECT FROM site_private.user_security_state a WHERE a.auth_user_id=u
       AND (NOT a.business_enabled OR a.security_hold OR a.hold_reason<>'none'))
 THEN RAISE insufficient_privilege; END IF;
 SELECT a.created_at INTO STRICT first_seen
   FROM auth.sessions a JOIN auth.users b ON b.id=a.user_id
   JOIN cv_product_private.runtime r ON r.singleton AND r.enabled
   WHERE a.id=s AND a.user_id=u AND b.deleted_at IS NULL AND b.email_confirmed_at IS NOT NULL
     AND b.is_anonymous IS FALSE AND (b.banned_until IS NULL OR b.banned_until<=checked)
     AND a.oauth_client_id IS NULL AND a.created_at>r.enabled_since AND a.created_at<=checked
     AND (a.not_after IS NULL OR a.not_after>checked);
 IF goal_c_r3_private.live_credential(u,first_seen) IS DISTINCT FROM true THEN RAISE insufficient_privilege; END IF;
 IF enroll THEN
   IF pwd<floor(extract(epoch FROM checked))::bigint-60
      OR first_seen<checked-interval '60 seconds'
      OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method'='token_refresh')
   THEN RAISE insufficient_privilege; END IF;
   INSERT INTO cv_product_private.accounts(uid) VALUES(u) ON CONFLICT DO NOTHING;
 END IF;
 SELECT epoch INTO STRICT current_epoch FROM cv_product_private.accounts WHERE uid=u
   AND enabled AND (invalid_before IS NULL OR first_seen>invalid_before) FOR SHARE;
 SELECT a.security_epoch INTO global_generation FROM site_private.user_security_state a WHERE a.auth_user_id=u
   AND a.business_enabled AND NOT a.security_hold AND a.hold_reason='none';
 IF NOT FOUND AND EXISTS(SELECT FROM site_private.user_security_state a WHERE a.auth_user_id=u)
 THEN RAISE insufficient_privilege; END IF;
 IF enroll THEN
   INSERT INTO cv_product_private.sessions(sid,uid,epoch,global_epoch,started) VALUES(s,u,current_epoch,global_generation,first_seen)
     ON CONFLICT DO NOTHING;
   RETURN cv_product_private.actor(false);
 END IF;
 IF NOT EXISTS(SELECT FROM cv_product_private.sessions a WHERE a.sid=s AND a.uid=u
      AND a.started=first_seen AND a.epoch=current_epoch AND a.global_epoch IS NOT DISTINCT FROM global_generation
      AND a.revoked_at IS NULL FOR SHARE)
    OR valid_until<=extract(epoch FROM clock_timestamp()) THEN RAISE insufficient_privilege; END IF;
 RETURN u;
EXCEPTION WHEN no_data_found OR too_many_rows OR invalid_text_representation THEN RAISE insufficient_privilege;
END;
$actor$;
REVOKE ALL ON FUNCTION cv_product_private.actor(boolean) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_private.actor(boolean) TO ecv_product_writer;
-- Read-only, private startup witness. Never exposed by the HTTPS receiver.
CREATE FUNCTION cv_product_api.identity() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $identity$
DECLARE
 c jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 observed text;
BEGIN
 IF session_user<>'ecv_product_api' OR current_setting('role',true) IS DISTINCT FROM 'ecv_product_request'
   OR NOT EXISTS(SELECT FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
   OR c->>'iss' IS DISTINCT FROM 'https://makwjnbubmrmopjhzror.supabase.co/auth/v1'
   OR c->>'aud' IS DISTINCT FROM 'authenticated' OR c->>'role' IS DISTINCT FROM 'ecv_product_request'
   OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR c ? 'client_id'
   OR jsonb_typeof(c->'amr') IS DISTINCT FROM 'array'
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method'='password')
   OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method' IN ('otp','recovery'))
   OR jsonb_typeof(c->'exp') IS DISTINCT FROM 'number'
   OR (c->>'exp')::bigint<=extract(epoch FROM clock_timestamp())
   OR NOT EXISTS(SELECT FROM auth.sessions s JOIN auth.users a ON a.id=s.user_id
     WHERE a.id=(c->>'sub')::uuid AND s.id=(c->>'session_id')::uuid
       AND s.oauth_client_id IS NULL AND a.email_confirmed_at IS NOT NULL AND a.deleted_at IS NULL AND NOT a.is_anonymous
       AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
       AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
       AND goal_c_r3_private.live_credential(a.id,s.created_at))
 THEN RAISE insufficient_privilege; END IF;
 SELECT concat_ws('/',project_ref,current_database(),current_setting('server_version_num'))
   INTO STRICT observed FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready;
 IF observed IS DISTINCT FROM 'makwjnbubmrmopjhzror/postgres/170012' THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('connection_role',session_user,'execution_role',current_setting('role',true),
   'target_fingerprint',encode(sha256(convert_to(observed,'UTF8')),'hex'));
END
$identity$;
REVOKE ALL ON FUNCTION cv_product_api.identity() FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_api.identity() TO ecv_product_request;
COMMIT;
