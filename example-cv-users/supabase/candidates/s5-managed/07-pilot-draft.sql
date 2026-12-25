-- Closed, additive draft admission for the two synthetic S5 owners only.
-- Supply the independently reviewed project, actor and dispatcher body pins.
-- This install neither provisions identities/keys nor enables any runtime.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-release-closed'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,5);
 PERFORM pg_advisory_xact_lock(3303,55);
 IF NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled
      AND project_ref=current_setting('ecv.s5_project',true)
      AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
      AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled
       AND opened_at IS NULL AND closes_at IS NULL)
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_private.actor(boolean)')
       AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_gate.dispatch(text,text)')
       AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_dispatch_sha256',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_s5_gate.dispatch(text,text)')
       AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""'])
    OR has_schema_privilege('authenticated','cv_product_gate','USAGE')
    OR has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE')
    OR NOT has_schema_privilege('authenticated','cv_s5_gate','USAGE')
    OR has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE')
    OR to_regclass('cv_s5_gate.pilot') IS NOT NULL
    OR EXISTS(SELECT FROM pg_proc WHERE
       (pronamespace='public'::regnamespace AND proname='ecv_s5_draft_v1')
       OR (pronamespace='cv_s5_gate'::regnamespace AND proname='draft'))
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_product_request'
       AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolcanlogin OR rolinherit OR rolreplication))
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('postgres','anon','authenticated','authenticator','service_role')
       AND (pg_has_role(oid,'ecv_product_request','SET') OR pg_has_role(oid,'ecv_product_request','USAGE')))
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid='ecv_product_request'::regrole
       AND member=current_user::regrole)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_product_request'::regrole
       AND member=current_user::regrole AND grantor='supabase_admin'::regrole
       AND admin_option AND NOT inherit_option AND NOT set_option)
 THEN RAISE insufficient_privilege; END IF;
END
$guard$;

-- Retain the original ADMIN-only grant. Only this transaction's separate
-- SET grant is used for creating the verifier, and it is revoked before commit.
GRANT ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
CREATE TABLE cv_s5_gate.pilot(
 singleton boolean PRIMARY KEY CHECK(singleton),
 uid_a uuid NOT NULL,uid_b uuid NOT NULL CHECK(uid_a<>uid_b),
 starts_at timestamptz NOT NULL CHECK(isfinite(starts_at)),
 ends_at timestamptz NOT NULL CHECK(isfinite(ends_at)),
 enabled boolean NOT NULL DEFAULT false,
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '90 minutes')
);
ALTER TABLE cv_s5_gate.pilot ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_s5_gate.pilot FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_s5_gate.pilot FROM PUBLIC,anon,authenticated,authenticator,service_role,
 ecv_product_api,ecv_product_writer,ecv_product_request,ecv_s5_public_reader;
CREATE POLICY manage_pilot ON cv_s5_gate.pilot TO postgres USING(singleton) WITH CHECK(singleton);
GRANT SELECT ON cv_s5_gate.pilot TO ecv_product_request;
CREATE POLICY read_pilot ON cv_s5_gate.pilot FOR SELECT TO ecv_product_request USING(singleton);
GRANT CREATE ON SCHEMA cv_s5_gate TO ecv_product_request;
SET LOCAL ROLE ecv_product_request;
DO $request_guard$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=current_user::regrole AND member=session_user::regrole
       AND grantor=session_user::regrole AND set_option AND NOT admin_option AND NOT inherit_option)
    OR NOT EXISTS(SELECT FROM cv_s5_gate.binding WHERE singleton
       AND project_ref=current_setting('ecv.s5_project',true)
       AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT has_function_privilege(current_user,'cv_product_gate.dispatch(text,text)','EXECUTE')
    OR NOT has_schema_privilege(current_user,'cv_product_gate','USAGE')
    OR EXISTS(SELECT FROM cv_product_gate.signing_key)
    OR EXISTS(SELECT FROM cv_s5_gate.pilot)
 THEN RAISE insufficient_privilege; END IF;
END
$request_guard$;

CREATE FUNCTION cv_s5_gate.draft(payload text,proof text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $draft$
DECLARE
 claims jsonb;
 env jsonb;
 subject uuid;
 start_at timestamptz;
 stop_at timestamptz;
 result jsonb;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
    OR current_setting('transaction_isolation')<>'read committed'
    OR payload IS NULL OR octet_length(payload)>525312 OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$'
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,5);
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 claims:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 IF claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
    OR claims->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR claims ? 'client_id'
    OR jsonb_typeof(claims->'amr') IS DISTINCT FROM 'array'
    OR jsonb_typeof(claims->'iat') IS DISTINCT FROM 'number' OR claims->>'iat' !~ '^[0-9]{1,12}$'
    OR jsonb_typeof(claims->'exp') IS DISTINCT FROM 'number' OR claims->>'exp' !~ '^[0-9]{1,12}$'
    OR coalesce(claims->>'sub','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR coalesce(claims->>'session_id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE insufficient_privilege; END IF;
 subject:=(claims->>'sub')::uuid;
 SELECT starts_at,ends_at INTO start_at,stop_at FROM cv_s5_gate.pilot
   WHERE singleton AND enabled AND subject IN (uid_a,uid_b)
     AND starts_at<=clock_timestamp() AND ends_at>clock_timestamp();
 IF NOT FOUND OR (claims->>'iat')::bigint>extract(epoch FROM clock_timestamp())
    OR (claims->>'exp')::bigint<=extract(epoch FROM clock_timestamp())
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method'='password'
      AND jsonb_typeof(a->'timestamp')='number' AND a->>'timestamp' ~ '^[0-9]{1,12}$'
      AND (a->>'timestamp')::bigint BETWEEN ceil(extract(epoch FROM start_at)) AND (claims->>'iat')::bigint)
    OR EXISTS(SELECT FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method' IN ('recovery','otp'))
    OR payload IS NOT JSON OBJECT WITH UNIQUE KEYS
 THEN RAISE insufficient_privilege; END IF;
 env:=payload::jsonb;
 IF env->>'op' IS NULL OR env->>'op' NOT IN (
     'prepare_private_workspace','get_my_site','read_introduction','save_text_draft',
     'read_text_publication_operation','read_introduction_receipt','read_resume_text',
     'save_resume_text','read_resume_text_operation')
    OR env-ARRAY['v','project','uid','sid','iat','at','nonce','op','args']<>'{}'::jsonb
    OR NOT EXISTS(SELECT FROM cv_s5_gate.binding WHERE singleton
       AND project_ref=env->>'project' AND auth_issuer=claims->>'iss')
    OR env->'uid' IS DISTINCT FROM claims->'sub' OR env->'sid' IS DISTINCT FROM claims->'session_id'
    OR env->'iat' IS DISTINCT FROM claims->'iat' OR jsonb_typeof(env->'args') IS DISTINCT FROM 'object'
    OR (env->>'op' IN ('prepare_private_workspace','get_my_site') AND env->'args'<>'{}'::jsonb)
 THEN RAISE insufficient_privilege; END IF;
 -- Forward the exact signed bytes. The existing dispatcher alone verifies
 -- HMAC, nonce, clock, session, actor, workspace ownership and text receipts.
 result:=cv_product_gate.dispatch(payload,proof);
 IF clock_timestamp()>=stop_at OR (claims->>'exp')::bigint<=extract(epoch FROM clock_timestamp())
    OR NOT EXISTS(SELECT FROM cv_s5_gate.pilot WHERE singleton AND enabled AND starts_at=start_at AND ends_at=stop_at
                  AND subject IN (uid_a,uid_b))
 THEN RAISE insufficient_privilege; END IF;
 RETURN result;
END
$draft$;
REVOKE ALL ON FUNCTION cv_s5_gate.draft(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_s5_gate.draft(text,text) TO authenticated;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_s5_gate FROM ecv_product_request;
REVOKE ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;

CREATE FUNCTION public.ecv_s5_draft_v1(payload text,proof text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $entry$
 SELECT cv_s5_gate.draft(payload,proof);
$entry$;
REVOKE ALL ON FUNCTION public.ecv_s5_draft_v1(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.ecv_s5_draft_v1(text,text) TO authenticated;
DO $closed$
BEGIN
 IF pg_has_role(current_user,'ecv_product_request','SET') OR pg_has_role(current_user,'ecv_product_request','USAGE')
    OR (SELECT count(*) FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ecv_product_request'::regrole)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ecv_product_request'::regrole
       AND grantor='supabase_admin'::regrole AND admin_option AND NOT set_option AND NOT inherit_option)
    OR has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE')
    OR NOT EXISTS(SELECT FROM pg_class WHERE oid='cv_s5_gate.pilot'::regclass AND relrowsecurity AND relforcerowsecurity)
    OR EXISTS(SELECT FROM cv_s5_gate.pilot)
    OR has_schema_privilege('authenticated','cv_product_gate','USAGE')
    OR has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE')
    OR NOT has_table_privilege('ecv_product_request','cv_s5_gate.pilot','SELECT')
    OR has_table_privilege('ecv_product_request','cv_s5_gate.pilot','INSERT,UPDATE,DELETE,TRUNCATE')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api',
       'ecv_product_writer','ecv_s5_public_reader']) r
      WHERE has_table_privilege(r,'cv_s5_gate.pilot','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_function_privilege(r,'public.ecv_s5_draft_v1(text,text)','EXECUTE') IS DISTINCT FROM (r='authenticated')
        OR has_function_privilege(r,'cv_s5_gate.draft(text,text)','EXECUTE') IS DISTINCT FROM (r='authenticated'))
 THEN RAISE insufficient_privilege; END IF;
END
$closed$;
COMMIT;
