-- Independent Outbox service candidate. The dispatch gate and subscriber login stay closed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE
 roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s36_outbox_worker'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>2
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_OUTBOX_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s36_outbox_worker TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
CREATE ROLE ecv_owner_outbox_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;

DO $predecessors$
DECLARE
 routines oid[]:=ARRAY[
   'site_private.s36_outbox_enabled()'::regprocedure::oid,
   'site_private.read_text_outbox(uuid)'::regprocedure::oid,
   'site_private.read_text_outbox_publication(uuid)'::regprocedure::oid,
   'site_private.claim_text_outbox(uuid,uuid,uuid,bigint,boolean,integer)'::regprocedure::oid,
   'site_private.start_text_outbox(uuid,uuid,uuid,bigint)'::regprocedure::oid,
   'site_private.finish_text_outbox(uuid,uuid,uuid,bigint,text,bigint)'::regprocedure::oid,
   'site_private.unknown_text_outbox(uuid,uuid,uuid,bigint)'::regprocedure::oid];
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT outbox_enabled)
    OR NOT EXISTS(SELECT FROM pg_class WHERE oid='site_private.publication_outbox'::regclass
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)
    OR EXISTS(SELECT FROM pg_proc WHERE oid=ANY(routines)
        AND (proowner<>'ecv_s36_outbox_worker'::regrole OR proconfig IS DISTINCT FROM ARRAY['search_path=""']))
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid=ANY(routines) AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_OUTBOX_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
CREATE INDEX owner_outbox_due ON site_private.publication_outbox
 ((CASE WHEN state='leased' THEN lease_until ELSE next_attempt_at END),id)
 WHERE state IN ('pending','leased') OR state='failed' AND attempt_count<3 AND dispatch_started_at IS NULL;
GRANT USAGE ON SCHEMA site_private TO ecv_owner_outbox_login;
GRANT CREATE ON SCHEMA site_private TO ecv_s36_outbox_worker;
RESET ROLE;

SET LOCAL ROLE ecv_s36_outbox_worker;
CREATE FUNCTION site_private.list_owner_outbox(batch_size integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF session_user<>'ecv_owner_outbox_login' OR current_setting('role')<>'none'
 THEN RAISE insufficient_privilege; END IF;
 IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 5 THEN RAISE invalid_parameter_value; END IF;
 PERFORM site_private.s36_outbox_enabled();
 RETURN (
   SELECT coalesce(jsonb_agg(due.id ORDER BY due.available_at,due.id),'[]'::jsonb) FROM (
     SELECT b.id,CASE WHEN b.state='leased' THEN b.lease_until ELSE b.next_attempt_at END AS available_at
     FROM site_private.publication_outbox b
     WHERE (b.state IN ('pending','leased') OR b.state='failed' AND b.attempt_count<3 AND b.dispatch_started_at IS NULL)
       AND (CASE WHEN b.state='leased' THEN b.lease_until ELSE b.next_attempt_at END)<=statement_timestamp()
     ORDER BY available_at,b.id LIMIT batch_size
   ) AS due
 );
END;
$fn$;
REVOKE ALL ON FUNCTION site_private.list_owner_outbox(integer) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.list_owner_outbox(integer),
 site_private.read_text_outbox(uuid),site_private.read_text_outbox_publication(uuid),
 site_private.claim_text_outbox(uuid,uuid,uuid,bigint,boolean,integer),
 site_private.start_text_outbox(uuid,uuid,uuid,bigint),
 site_private.finish_text_outbox(uuid,uuid,uuid,bigint,text,bigint),
 site_private.unknown_text_outbox(uuid,uuid,uuid,bigint) TO ecv_owner_outbox_login;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_private FROM ecv_s36_outbox_worker;
RESET ROLE;
DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT outbox_enabled)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_owner_outbox_login' AND
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR EXISTS(SELECT FROM pg_auth_members WHERE member='ecv_owner_outbox_login'::regrole)
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_owner_outbox_login'::regrole
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR has_table_privilege('ecv_owner_outbox_login','site_private.publication_outbox','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    OR has_any_column_privilege('ecv_owner_outbox_login','site_private.publication_outbox','SELECT,INSERT,UPDATE')
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_private.list_owner_outbox(integer)'::regprocedure AND
        (a.grantee NOT IN (p.proowner,'ecv_owner_outbox_login'::regrole) OR a.is_grantable AND a.grantee<>p.proowner))
 THEN RAISE EXCEPTION 'OWNER_OUTBOX_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_s36_outbox_worker FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
