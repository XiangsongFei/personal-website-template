-- Reconcile the original Owner issuance or renewal proof after a lost response.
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
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_RECEIPT_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_grant_writer TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.user_security_state'),to_regclass('site_private.registered_business_tickets'),
         to_regclass('site_private.grant_proofs'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>3
    OR EXISTS(SELECT FROM (VALUES
       ('site_private.lock_proof_configuration()',false,'bf021afe0b0056d1379ff9cc9963ac36827f30b6b2c3773289b75c69e1082b1e'),
       ('site_private.business_identity()',true,'1ef8902b880bb2a3c2979daf4207b0704f2db5ca08253f3ad574083882a5b6bb')
    ) expected(signature,definer,body_hash)
    WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
        AND p.proowner=(CASE WHEN expected.definer THEN 'ecv_s3_authz_reader' ELSE 'ecv_s3_grant_writer' END)::regrole
        AND p.prosecdef=expected.definer AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_RECEIPT_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
GRANT CREATE ON SCHEMA site_api TO ecv_s3_grant_writer;
RESET ROLE;
SET LOCAL ROLE ecv_s3_grant_writer;

CREATE FUNCTION site_api.read_owner_qualification_receipt(original_proof_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 actor record;
 rechecked record;
 observed text;
BEGIN
 IF original_proof_id IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM site_private.lock_proof_configuration();
 SELECT * INTO STRICT actor FROM site_private.business_identity();

 -- Check consumption and registration in the same snapshot. Session and epoch
 -- are part of the lookup. An applied receipt records the historical commit.
 SELECT coalesce((
   SELECT CASE
     WHEN EXISTS(SELECT FROM site_private.grant_proofs p
       WHERE (p.proof_id,p.auth_user_id,p.auth_session_id,p.security_epoch)=
         (original_proof_id,actor.uid,actor.sid,s.security_epoch)
         AND p.project_ref='makwjnbubmrmopjhzror' AND p.action IN ('issue','renew'))
       THEN 'applied'
     WHEN EXISTS(SELECT FROM site_private.registered_business_tickets t
       WHERE (t.proof_id,t.auth_user_id,t.auth_session_id)=(original_proof_id,actor.uid,actor.sid)
         AND t.proof->>'project'='makwjnbubmrmopjhzror' AND t.proof->>'epoch'=s.security_epoch::text
         AND t.proof->>'action' IN ('issue','renew'))
       THEN 'registered'
     ELSE 'unknown' END
   FROM site_private.user_security_state s
   WHERE s.auth_user_id=actor.uid AND s.business_enabled AND NOT s.security_hold AND s.hold_reason='none'
 ),'unknown') INTO observed;

 SELECT * INTO STRICT rechecked FROM site_private.business_identity();
 IF (actor.uid,actor.sid) IS DISTINCT FROM (rechecked.uid,rechecked.sid) THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('state',observed);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.read_owner_qualification_receipt(uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_s3_grant_writer;
RESET ROLE;
DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_api.read_owner_qualification_receipt(uuid)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_RECEIPT_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
