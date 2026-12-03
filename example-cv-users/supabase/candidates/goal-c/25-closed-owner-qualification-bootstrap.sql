-- Prepare the first ordinary security-state row under the established R3 fence.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid];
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
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_grant_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
     AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.user_security_state'),to_regclass('site_private.business_session_grants'),
         to_regclass('site_private.proof_generations'),to_regclass('site_private.registered_business_tickets'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>4
    OR EXISTS(SELECT FROM (VALUES
       ('site_private.auth_source_identity()','postgres',true,'ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2'),
       ('site_private.lock_proof_configuration()','ecv_s3_grant_writer',false,'bf021afe0b0056d1379ff9cc9963ac36827f30b6b2c3773289b75c69e1082b1e'),
       ('site_private.lock_business_qualification()','ecv_s3_grant_writer',true,'325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
    ) expected(signature,owner_name,definer,body_hash)
    WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature) AND p.proowner=to_regrole(expected.owner_name)
        AND p.prosecdef=expected.definer AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_qualification_bootstrap NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_qualification_bootstrap TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT EXECUTE ON FUNCTION site_private.auth_source_identity() TO ecv_owner_qualification_bootstrap;

SET LOCAL ROLE ecv_s3_grant_writer;
GRANT EXECUTE ON FUNCTION site_private.lock_proof_configuration() TO ecv_owner_qualification_bootstrap;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_qualification_runtime(
 singleton boolean PRIMARY KEY CHECK(singleton),
 bootstrap_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.owner_qualification_runtime(singleton) VALUES(true);
ALTER TABLE site_private.owner_qualification_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_qualification_runtime FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_qualification_runtime FROM PUBLIC,anon,authenticated,authenticator,service_role;

GRANT USAGE ON SCHEMA site_private,site_api TO ecv_owner_qualification_bootstrap;
GRANT CREATE ON SCHEMA site_api TO ecv_owner_qualification_bootstrap;
GRANT SELECT ON site_private.business_runtime TO ecv_owner_qualification_bootstrap;
GRANT SELECT,UPDATE(bootstrap_enabled) ON site_private.owner_qualification_runtime TO ecv_owner_qualification_bootstrap;
GRANT SELECT(auth_user_id,security_epoch,business_enabled,security_hold,hold_reason),
 INSERT(auth_user_id,security_epoch,business_enabled,security_hold,hold_reason),UPDATE(security_epoch)
 ON site_private.user_security_state TO ecv_owner_qualification_bootstrap;

CREATE POLICY owner_qualification_business_config ON site_private.business_runtime FOR SELECT TO ecv_owner_qualification_bootstrap
 USING(singleton);
CREATE POLICY owner_qualification_config ON site_private.owner_qualification_runtime FOR SELECT TO ecv_owner_qualification_bootstrap
 USING(singleton);
CREATE POLICY owner_qualification_config_lock ON site_private.owner_qualification_runtime FOR UPDATE TO ecv_owner_qualification_bootstrap
 USING(singleton) WITH CHECK(false);
CREATE POLICY owner_qualification_own_state ON site_private.user_security_state FOR SELECT TO ecv_owner_qualification_bootstrap
 USING(auth_user_id=(SELECT uid FROM site_private.auth_source_identity()));
CREATE POLICY owner_qualification_own_state_lock ON site_private.user_security_state FOR UPDATE TO ecv_owner_qualification_bootstrap
 USING(auth_user_id=(SELECT uid FROM site_private.auth_source_identity())) WITH CHECK(false);
CREATE POLICY owner_qualification_initial_state ON site_private.user_security_state FOR INSERT TO ecv_owner_qualification_bootstrap
 WITH CHECK(auth_user_id=(SELECT uid FROM site_private.auth_source_identity())
    AND security_epoch=0 AND business_enabled AND NOT security_hold AND hold_reason='none');
RESET ROLE;

SET LOCAL ROLE ecv_owner_qualification_bootstrap;
CREATE FUNCTION site_api.prepare_owner_qualification() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE prior record; actor record; verified record; enabled_now boolean;
BEGIN
 -- This prepares a new security-state row. R3 still signs, registers, and
 -- consumes the independent proof before the account can use business RPCs.
 PERFORM site_private.lock_proof_configuration();
 SELECT * INTO STRICT actor FROM site_private.auth_source_identity();
 SELECT bootstrap_enabled INTO STRICT enabled_now FROM site_private.owner_qualification_runtime WHERE singleton FOR SHARE;
 IF NOT enabled_now THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_CLOSED' USING ERRCODE='PT503'; END IF;

 INSERT INTO site_private.user_security_state(auth_user_id,security_epoch,business_enabled,security_hold,hold_reason)
 VALUES(actor.uid,0,true,false,'none') ON CONFLICT (auth_user_id) DO NOTHING;
 SELECT security_epoch,business_enabled,security_hold,hold_reason INTO STRICT prior
 FROM site_private.user_security_state WHERE auth_user_id=actor.uid FOR SHARE;
 SELECT * INTO STRICT verified FROM site_private.auth_source_identity();
 IF (verified.uid,verified.sid) IS DISTINCT FROM (actor.uid,actor.sid)
    OR NOT prior.business_enabled OR prior.security_hold OR prior.hold_reason<>'none'
 THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('state','eligible','uid',actor.uid,'sessionId',actor.sid,'epoch',prior.security_epoch::text);
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.prepare_owner_qualification() FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_qualification_runtime WHERE singleton AND NOT bootstrap_enabled)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid='site_api.prepare_owner_qualification()'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_qualification_bootstrap;
RESET ROLE;
REVOKE ecv_owner_qualification_bootstrap,ecv_s3_owner,ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
