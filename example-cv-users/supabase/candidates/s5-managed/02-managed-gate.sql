-- Closed S5 increment. Run after 01-managed-release, before opening its runtime.
-- Existing product roles, signing key, dispatcher and caller privileges are
-- never replaced. Use independently approved non-production credentials only.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);

DO $guard$
DECLARE project text; issuer text; local_fixture boolean;
BEGIN
 SELECT project_ref,auth_issuer INTO STRICT project,issuer FROM site_private.business_runtime WHERE singleton;
 local_fixture:=current_database()='ecv_s49_r02' AND current_setting('listen_addresses')=''
   AND inet_server_addr() IS NULL AND project='isolated-users'
   AND issuer='https://users.auth.example.invalid/auth/v1'
   AND to_regclass('cv_product_private.s5_test_sessions') IS NOT NULL;
 IF session_user<>'postgres' OR current_user<>session_user OR current_setting('server_version_num')<>'170012'
    OR project IS NULL OR issuer IS NULL
    OR (local_fixture IS NOT TRUE AND (
      current_database()<>'postgres' OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-managed-release-closed'
      OR current_setting('ecv.s5_project',true) IS DISTINCT FROM project
      OR encode(sha256(convert_to(project,'UTF8')),'hex') IS DISTINCT FROM 'd9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
      OR project !~ '^[a-z0-9]{20}$' OR issuer IS DISTINCT FROM 'https://'||project||'.supabase.co/auth/v1'
      OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_gate.dispatch(text,text)')
         AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""'])
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('cv_product_private.actor(boolean)')
         AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))))
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_runtime WHERE singleton AND NOT enabled AND closes_at IS NULL)
    OR to_regnamespace('cv_s5_gate') IS NOT NULL
    OR EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname IN ('ecv_s5_text_v1','ecv_s5_public_v1'))
    OR NOT EXISTS(SELECT FROM pg_extension WHERE extname='pgcrypto' AND extnamespace='extensions'::regnamespace)
    OR NOT pg_has_role(current_user,'ecv_product_request','SET')
    OR NOT has_schema_privilege('ecv_product_request','extensions','USAGE')
    OR NOT has_schema_privilege('ecv_product_request','cv_product_gate','USAGE')
    OR NOT has_schema_privilege('ecv_product_request','cv_product_api','USAGE')
    OR NOT has_function_privilege('ecv_product_request','extensions.hmac(bytea,bytea,text)','EXECUTE')
    OR NOT has_table_privilege('ecv_product_request','cv_product_gate.signing_key','SELECT')
    OR NOT has_table_privilege('ecv_product_request','cv_product_gate.seen','SELECT')
    OR NOT has_table_privilege('ecv_product_request','cv_product_gate.seen','INSERT')
    OR NOT has_table_privilege('ecv_product_request','cv_product_gate.seen','DELETE')
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_request','ecv_product_writer','ecv_s5_public_reader')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication))<>3
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) AS u(name)
      WHERE pg_has_role(u.name,'ecv_product_request','SET') OR pg_has_role(u.name,'ecv_product_writer','SET')
         OR pg_has_role(u.name,'ecv_s5_public_reader','SET')
         OR has_table_privilege(u.name,'cv_product_gate.signing_key','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
         OR has_table_privilege(u.name,'cv_product_gate.seen','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
    OR EXISTS(SELECT FROM pg_class WHERE oid IN ('cv_product_gate.signing_key'::regclass,'cv_product_gate.seen'::regclass)
       AND NOT (relrowsecurity AND relforcerowsecurity))
    OR EXISTS(SELECT FROM (VALUES
       ('cv_product_api.s5_release(uuid,text,jsonb)','ecv_product_writer'),
       ('cv_product_api.s5_appearance(uuid,text,jsonb)','ecv_product_writer'),
       ('cv_product_api.s5_public(text)','ecv_s5_public_reader')) AS expected(signature,owner_name)
       LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.signature)
       WHERE p.oid IS NULL OR p.proowner<>expected.owner_name::regrole OR NOT p.prosecdef
         OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']
         OR NOT has_function_privilege('ecv_product_request',p.oid,'EXECUTE')
         OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) AS u(name)
              WHERE has_function_privilege(u.name,p.oid,'EXECUTE')))
 THEN RAISE EXCEPTION 'S5_SIGNED_GATE_PRECONDITION'; END IF;
END
$guard$;

-- Pin the project at installation. A client GUC cannot select the target.
CREATE SCHEMA cv_s5_gate;
REVOKE ALL ON SCHEMA cv_s5_gate FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TABLE cv_s5_gate.binding(
 singleton boolean PRIMARY KEY CHECK(singleton),project_ref text NOT NULL,auth_issuer text NOT NULL
);
INSERT INTO cv_s5_gate.binding SELECT singleton,project_ref,auth_issuer FROM site_private.business_runtime WHERE singleton;
ALTER TABLE cv_s5_gate.binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_s5_gate.binding FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_s5_gate.binding FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON cv_s5_gate.binding TO ecv_product_request;
CREATE POLICY read_binding ON cv_s5_gate.binding FOR SELECT TO ecv_product_request USING(singleton);
GRANT USAGE,CREATE ON SCHEMA cv_s5_gate TO ecv_product_request;
SET LOCAL ROLE ecv_product_request;

-- The sole authority boundary. Both public wrappers are invokers. The request
-- role can only dispatch fixed operations, never arbitrary SQL or routine names.
CREATE FUNCTION cv_s5_gate.dispatch(payload text,proof text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $dispatch$
DECLARE
 caller text:=current_setting('role',true);
 claims jsonb; envelope jsonb; args jsonb; expected bytea; issued timestamptz; observed timestamptz;
 project text; issuer text; op text; action text; target uuid; command jsonb;
BEGIN
 IF session_user<>'authenticator' OR caller IS NULL OR caller NOT IN ('authenticated','anon')
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
    OR current_setting('transaction_isolation')<>'read committed'
    OR payload IS NULL OR octet_length(payload)>525312 OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$'
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,5);
 SELECT extensions.hmac(convert_to(payload,'UTF8'),convert_to(secret,'UTF8'),'sha256')
   INTO expected FROM cv_product_gate.signing_key WHERE singleton;
 IF expected IS NULL OR sha256(expected) IS DISTINCT FROM sha256(decode(proof,'hex'))
 THEN RAISE insufficient_privilege; END IF;
 SELECT project_ref,auth_issuer INTO STRICT project,issuer FROM cv_s5_gate.binding WHERE singleton;
 IF payload IS NOT JSON OBJECT WITH UNIQUE KEYS THEN RAISE insufficient_privilege; END IF;
 envelope:=payload::jsonb;
 args:=envelope->'args';
 op:=envelope->>'op';
 IF envelope->'v' IS DISTINCT FROM '1'::jsonb OR envelope->>'project' IS DISTINCT FROM project
    OR jsonb_typeof(args) IS DISTINCT FROM 'object'
    OR jsonb_typeof(envelope->'at') IS DISTINCT FROM 'number' OR envelope->>'at' !~ '^[0-9]{10}$'
    OR coalesce(envelope->>'nonce','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 THEN RAISE insufficient_privilege; END IF;
 IF caller='anon' THEN
   IF op IS DISTINCT FROM 's5_public' OR envelope-ARRAY['v','project','at','nonce','op','args']<>'{}'::jsonb
     OR args-'hostname'<>'{}'::jsonb OR jsonb_typeof(args->'hostname') IS DISTINCT FROM 'string'
     OR octet_length(args->>'hostname')>253
   THEN RAISE insufficient_privilege; END IF;
 ELSE
   claims:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
   IF op IS NULL OR op NOT IN ('s5_release','s5_appearance')
      OR envelope-ARRAY['v','project','at','nonce','op','args','uid','sid','iat']<>'{}'::jsonb
      OR claims->>'iss' IS DISTINCT FROM issuer OR claims->>'aud' IS DISTINCT FROM 'authenticated'
      OR claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
      OR claims ? 'client_id' OR jsonb_typeof(claims->'amr') IS DISTINCT FROM 'array'
      OR jsonb_typeof(claims->'iat') IS DISTINCT FROM 'number' OR jsonb_typeof(claims->'exp') IS DISTINCT FROM 'number'
      OR claims->>'iat' !~ '^[0-9]{1,12}$' OR claims->>'exp' !~ '^[0-9]{1,12}$'
      OR coalesce(claims->>'sub','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR coalesce(claims->>'session_id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR envelope->'uid' IS DISTINCT FROM claims->'sub' OR envelope->'sid' IS DISTINCT FROM claims->'session_id'
      OR envelope->'iat' IS DISTINCT FROM claims->'iat'
   THEN RAISE insufficient_privilege; END IF;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method'='password'
       AND jsonb_typeof(a->'timestamp')='number' AND a->>'timestamp' ~ '^[0-9]{1,12}$'
       AND (a->>'timestamp')::bigint BETWEEN 1 AND (claims->>'iat')::bigint)
      OR EXISTS(SELECT FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method' IN ('recovery','otp'))
   THEN RAISE insufficient_privilege; END IF;
   action:=CASE WHEN op='s5_release' THEN 'view_key' ELSE 'action' END;
   IF args-ARRAY['target',action,'command']<>'{}'::jsonb OR NOT (args ? 'command')
      OR jsonb_typeof(args->action) IS DISTINCT FROM 'string'
      OR coalesce(args->>'target','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   THEN RAISE insufficient_privilege; END IF;
   target:=(args->>'target')::uuid;
   command:=nullif(args->'command','null'::jsonb);
 END IF;

 issued:=to_timestamp((envelope->>'at')::bigint);
 observed:=clock_timestamp();
 IF issued>observed+interval '5 seconds' OR issued<=observed-interval '30 seconds'
 THEN RAISE insufficient_privilege; END IF;
 DELETE FROM cv_product_gate.seen WHERE expires_at<=observed;
 INSERT INTO cv_product_gate.seen(nonce,expires_at) VALUES((envelope->>'nonce')::uuid,issued+interval '30 seconds')
   ON CONFLICT DO NOTHING;
 IF NOT FOUND OR issued<=clock_timestamp()-interval '30 seconds' THEN RAISE insufficient_privilege; END IF;
 IF caller='anon' THEN
   RETURN cv_product_api.s5_public(args->>'hostname');
 END IF;
 IF (claims->>'iat')::bigint>extract(epoch FROM clock_timestamp())
    OR (claims->>'exp')::bigint<=extract(epoch FROM clock_timestamp())
 THEN RAISE insufficient_privilege; END IF;
 -- Both owner implementations revalidate the database actor, session and
 -- workspace under transaction locks. The gateway cannot enroll a new user.
 IF op='s5_release' THEN
   RETURN cv_product_api.s5_release(target,args->>'view_key',command);
 END IF;
 RETURN cv_product_api.s5_appearance(target,args->>'action',command);
END
$dispatch$;
REVOKE ALL ON FUNCTION cv_s5_gate.dispatch(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_s5_gate.dispatch(text,text) TO authenticated,anon;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_s5_gate FROM ecv_product_request;
GRANT USAGE ON SCHEMA cv_s5_gate TO authenticated,anon;

CREATE FUNCTION public.ecv_s5_text_v1(payload text,proof text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $entry$
 SELECT cv_s5_gate.dispatch(payload,proof);
$entry$;
CREATE FUNCTION public.ecv_s5_public_v1(payload text,proof text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $entry$
 SELECT cv_s5_gate.dispatch(payload,proof);
$entry$;
REVOKE ALL ON FUNCTION public.ecv_s5_text_v1(text,text),public.ecv_s5_public_v1(text,text)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.ecv_s5_text_v1(text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ecv_s5_public_v1(text,text) TO anon;
DO $acl$
BEGIN
 IF NOT has_function_privilege('authenticated','public.ecv_s5_text_v1(text,text)','EXECUTE')
    OR NOT has_function_privilege('anon','public.ecv_s5_public_v1(text,text)','EXECUTE')
    OR has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) AS u(name)
      WHERE has_table_privilege(u.name,'cv_s5_gate.binding','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_function_privilege(u.name,'public.ecv_s5_text_v1(text,text)','EXECUTE') IS DISTINCT FROM (u.name='authenticated')
        OR has_function_privilege(u.name,'public.ecv_s5_public_v1(text,text)','EXECUTE') IS DISTINCT FROM (u.name='anon')
        OR has_function_privilege(u.name,'cv_s5_gate.dispatch(text,text)','EXECUTE') IS DISTINCT FROM (u.name IN ('anon','authenticated')))
 THEN RAISE EXCEPTION 'S5_GATE_ACL_MISMATCH'; END IF;
END
$acl$;
COMMIT;
