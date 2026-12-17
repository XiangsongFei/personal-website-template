-- Closed increment for the managed variant only. No secret, login or opening.
-- One exposed invoker. Only the private verifier can call the nine product RPCs.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled
        AND project_ref='makwjnbubmrmopjhzror' AND NOT proof_verifier_ready
        AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM cv_product_private.sessions)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
       AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__MANAGED_ACTOR_HASH__')
    OR NOT EXISTS(SELECT FROM pg_extension WHERE extname='pgcrypto' AND extnamespace='extensions'::regnamespace)
    OR NOT has_function_privilege('ecv_product_request','extensions.hmac(bytea,bytea,text)','EXECUTE')
    OR EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='ecv_account_text_v1')
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','authenticator','anon','service_role')
       AND (pg_has_role(oid,'ecv_product_request','SET') OR pg_has_role(oid,'ecv_product_writer','SET')))
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_api','ecv_product_request','ecv_product_writer')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication))<>3
 THEN RAISE EXCEPTION 'MANAGED_NOT_CLOSED'; END IF;
END
$guard$;

CREATE SCHEMA cv_product_gate;
REVOKE ALL ON SCHEMA cv_product_gate FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TABLE cv_product_gate.signing_key (
 singleton boolean PRIMARY KEY CHECK(singleton),
 secret text NOT NULL CHECK(secret ~ '^[0-9a-f]{64}$')
);
CREATE TABLE cv_product_gate.seen (
 nonce uuid PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE INDEX ON cv_product_gate.seen(expires_at);
ALTER TABLE cv_product_gate.signing_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_gate.signing_key FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_product_gate.seen ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_gate.seen FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA cv_product_gate FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON cv_product_gate.signing_key TO ecv_product_request;
GRANT SELECT,INSERT,DELETE ON cv_product_gate.seen TO ecv_product_request;
CREATE POLICY key_lookup ON cv_product_gate.signing_key FOR SELECT TO ecv_product_request USING(singleton);
CREATE POLICY nonce_window ON cv_product_gate.seen TO ecv_product_request USING(true) WITH CHECK(true);
GRANT USAGE ON SCHEMA extensions TO ecv_product_request;
REVOKE EXECUTE ON FUNCTION cv_product_api.identity() FROM ecv_product_request;
GRANT ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT USAGE,CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
SET LOCAL ROLE ecv_product_request;
CREATE FUNCTION cv_product_gate.dispatch(payload text,proof text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $dispatch$
DECLARE
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 envelope jsonb; args jsonb; expected bytea; issued timestamptz; observed timestamptz;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
    OR payload IS NULL OR octet_length(payload)>525312 OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$'
 THEN RAISE insufficient_privilege; END IF;
 -- Serialize with key rotation and stop. Waits cannot extend the acceptance interval.
 PERFORM pg_advisory_xact_lock_shared(3303,5);
 SELECT extensions.hmac(convert_to(payload,'UTF8'),convert_to(secret,'UTF8'),'sha256')
   INTO expected FROM cv_product_gate.signing_key WHERE singleton;
 IF expected IS NULL OR sha256(expected) IS DISTINCT FROM sha256(decode(proof,'hex'))
 THEN RAISE insufficient_privilege; END IF;
 envelope:=payload::jsonb;
 args:=envelope->'args';
 IF envelope->'v' IS DISTINCT FROM '1'::jsonb
    OR envelope->>'project' IS DISTINCT FROM 'makwjnbubmrmopjhzror'
    OR envelope->'uid' IS DISTINCT FROM claims->'sub' OR envelope->'sid' IS DISTINCT FROM claims->'session_id'
    OR envelope->'iat' IS DISTINCT FROM claims->'iat' OR jsonb_typeof(args) IS DISTINCT FROM 'object'
    OR coalesce(envelope->>'at','') !~ '^[0-9]{10}$' OR envelope->>'nonce' IS NULL
 THEN RAISE insufficient_privilege; END IF;
 issued:=to_timestamp((envelope->>'at')::bigint);
 observed:=clock_timestamp();
 IF issued>observed+interval '5 seconds' OR issued<=observed-interval '30 seconds'
 THEN RAISE insufficient_privilege; END IF;
 DELETE FROM cv_product_gate.seen WHERE expires_at<=observed;
 INSERT INTO cv_product_gate.seen VALUES((envelope->>'nonce')::uuid,issued+interval '30 seconds')
   ON CONFLICT DO NOTHING;
 IF NOT FOUND OR issued<=clock_timestamp()-interval '30 seconds' THEN RAISE insufficient_privilege; END IF;
 -- Static calls only. Each operation rechecks the native session, watermark and ownership.
 CASE envelope->>'op'
   WHEN 'prepare_private_workspace' THEN RETURN cv_product_api.prepare_private_workspace();
   WHEN 'get_my_site' THEN RETURN cv_product_api.get_my_site();
   WHEN 'read_introduction' THEN RETURN cv_product_api.read_introduction((args->>'target')::uuid);
   WHEN 'save_text_draft' THEN RETURN cv_product_api.save_text_draft(
     (args->>'target')::uuid,args->'input',args->>'canonical_request');
   WHEN 'read_text_publication_operation' THEN RETURN cv_product_api.read_text_publication_operation(
     (args->>'target')::uuid,args->>'operation',args->'input',args->>'canonical_request');
   WHEN 'read_introduction_receipt' THEN RETURN cv_product_api.read_introduction_receipt(
     (args->>'target')::uuid,(args->>'operation_id')::uuid,args->>'request_digest',(args->>'basis')::bigint);
   WHEN 'read_resume_text' THEN RETURN cv_product_api.read_resume_text((args->>'target')::uuid,args->>'section_key');
   WHEN 'save_resume_text' THEN RETURN cv_product_api.save_resume_text(args->'input',args->>'canonical');
   WHEN 'read_resume_text_operation' THEN RETURN cv_product_api.read_resume_text_operation(
     (args->>'target')::uuid,args->>'section_key',(args->>'operation_id')::uuid,
     args->>'request_digest',(args->>'basis')::bigint);
   ELSE RAISE insufficient_privilege;
 END CASE;
END
$dispatch$;
REVOKE ALL ON FUNCTION cv_product_gate.dispatch(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_gate.dispatch(text,text) TO authenticated;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;
REVOKE ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
GRANT USAGE ON SCHEMA cv_product_gate TO authenticated;
CREATE FUNCTION public.ecv_account_text_v1(payload text,proof text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $entry$
 SELECT cv_product_gate.dispatch(payload,proof);
$entry$;
REVOKE ALL ON FUNCTION public.ecv_account_text_v1(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.ecv_account_text_v1(text,text) TO authenticated;

DO $closed$
BEGIN
 IF NOT has_schema_privilege('ecv_product_request','extensions','USAGE')
    OR NOT has_function_privilege('ecv_product_request','extensions.hmac(bytea,bytea,text)','EXECUTE')
    OR pg_has_role('postgres','ecv_product_request','SET')
    OR NOT has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
    OR NOT has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE')
    OR NOT has_schema_privilege('authenticated','cv_product_gate','USAGE')
    OR EXISTS(SELECT FROM cv_product_gate.signing_key)
    OR EXISTS(SELECT FROM cv_product_gate.seen)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
       WHERE p.pronamespace IN ('cv_product_api'::regnamespace,'cv_product_private'::regnamespace)
       AND has_function_privilege(r,p.oid,'EXECUTE'))
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticator','service_role']) r
       WHERE has_function_privilege(r,'public.ecv_account_text_v1(text,text)','EXECUTE')
          OR has_function_privilege(r,'cv_product_gate.dispatch(text,text)','EXECUTE'))
    OR EXISTS(SELECT FROM pg_class t CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
       WHERE t.relnamespace='cv_product_gate'::regnamespace AND t.relkind='r'
         AND (NOT t.relrowsecurity OR NOT t.relforcerowsecurity OR has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
 THEN RAISE EXCEPTION 'MANAGED_ACL_MISMATCH'; END IF;
END
$closed$;
COMMIT;
