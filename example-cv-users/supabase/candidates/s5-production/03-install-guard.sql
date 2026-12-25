-- Render with the pinned P6 installer only. Never disable the running product.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
DO $check$
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR current_user<>session_user
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'owner-private-closed-v1'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
         AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM cv_product_private.ai_runtime WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
         AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_gate.dispatch(text,text)'::regprocedure
         AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_dispatch_sha256',true))
    OR NOT has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
    OR NOT has_function_privilege('ecv_product_writer','cv_product_private.actor(boolean)','EXECUTE')
    OR NOT has_function_privilege('ecv_product_request','extensions.hmac(bytea,bytea,text)','EXECUTE')
    OR NOT has_table_privilege('ecv_product_request','cv_product_gate.signing_key','SELECT')
    OR NOT has_table_privilege('ecv_product_request','cv_product_gate.seen','INSERT')
    OR (SELECT count(*) FROM pg_class WHERE oid IN ('cv_product_private.workspaces'::regclass,
       'cv_product_private.revisions'::regclass,'cv_product_gate.signing_key'::regclass,
       'cv_product_gate.seen'::regclass) AND relrowsecurity AND relforcerowsecurity AND relkind='r')<>4
    OR to_regnamespace('cv_s5_gate') IS NOT NULL OR to_regclass('cv_product_private.s5_private_admission') IS NOT NULL
    OR to_regprocedure('public.ecv_s5_owner_v1(text,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'P6_PREDECESSOR_MISMATCH' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request')
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication))<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE member=current_user::regrole
       AND roleid IN ('ecv_product_request'::regrole,'ecv_product_writer'::regrole)
       AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option)<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid IN ('ecv_product_request'::regrole,'ecv_product_writer'::regrole))<>2
    OR EXISTS(SELECT FROM pg_roles r CROSS JOIN unnest(ARRAY['ecv_product_writer','ecv_product_request']) AS n(role_name)
       WHERE r.rolname IN ('postgres','anon','authenticated','authenticator','service_role')
       AND (pg_has_role(r.oid,n.role_name,'SET') OR pg_has_role(r.oid,n.role_name,'USAGE')))
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
 THEN RAISE insufficient_privilege; END IF;
END $check$;
GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
