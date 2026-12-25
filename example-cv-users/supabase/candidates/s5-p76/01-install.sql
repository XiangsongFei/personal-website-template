-- Candidate only. Install under a separately approved change window.
-- Closed by default. Read-only history, no event, consent or snapshot writes.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
SELECT pg_advisory_xact_lock(3303,55);
-- @pins
DO $guard$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR to_regclass('cv_product_private.s5_address_changes') IS NULL
    OR to_regprocedure('cv_product_private.s5_committed_history(uuid,text,jsonb)') IS NOT NULL
    OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='cv_product_private.s5_policy'::regclass AND attname='publication_history_enabled' AND NOT attisdropped)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure AND proowner='postgres'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.actor_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.dispatch(text,text)'::regprocedure AND proowner='ecv_product_request'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d808c7ad2008d97e9f33c6357eff3afebee035a0fac958678de756ae651f27b3')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_api.s5_release(uuid,text,jsonb)'::regprocedure AND proowner='ecv_product_writer'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.release_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_lock(uuid)'::regprocedure
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='efca0dfc6eeb90d0545555efb74096386d8847a8b9d501a181525b4e31b3e007')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_address(uuid,text,jsonb)'::regprocedure
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b2c8797c4d9e53a986df852866d5f42175711316801f52d5947679dc7e39f05e')
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_product_writer'::regrole AND member='postgres'::regrole
      AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,'ecv_product_writer','SET') OR pg_has_role(current_user,'ecv_product_writer','USAGE')
    OR EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_product_writer'
      AND (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE') OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR EXISTS(SELECT FROM pg_class WHERE oid IN ('cv_product_private.s5_domains'::regclass,'cv_product_private.s5_addresses'::regclass,
      'cv_product_private.s5_events'::regclass,'cv_product_private.s5_confirmations'::regclass) AND NOT(relrowsecurity AND relforcerowsecurity))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_domain_interlock()'::regprocedure
       AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='2e3a1d4617ab3ce4da4d398802cd8f1c8d018c3ceaee33555ee3987280eb1449')
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='cv_product_private.s5_domains'::regclass
      AND tgname='domain_interlock' AND tgfoid='cv_product_private.s5_domain_interlock()'::regprocedure
      AND tgtype=18 AND tgenabled='O' AND NOT tgisinternal)
 THEN RAISE insufficient_privilege; END IF;
END $guard$;
ALTER TABLE cv_product_private.s5_policy ADD COLUMN publication_history_enabled boolean NOT NULL DEFAULT false;
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
-- @history
-- @release
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $sealed$
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND NOT publication_history_enabled)
    OR pg_has_role('postgres','ecv_product_writer','SET') OR pg_has_role('postgres','ecv_product_writer','USAGE')
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE') OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_request','ecv_product_api','ecv_s5_projection']) r
      WHERE has_function_privilege(r,'cv_product_private.s5_committed_history(uuid,text,jsonb)','EXECUTE'))
 THEN RAISE insufficient_privilege; END IF;
END $sealed$;
COMMIT;
