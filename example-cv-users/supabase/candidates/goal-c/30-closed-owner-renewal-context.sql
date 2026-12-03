-- Read the current native session's renewal window without minting or extending a Grant.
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
 THEN RAISE EXCEPTION 'OWNER_RENEWAL_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_grant_writer TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.user_security_state'),to_regclass('site_private.business_session_grants'),
         to_regclass('site_private.proof_generations'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>3
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('site_private.lock_business_qualification()')
        AND proowner='ecv_s3_grant_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
 THEN RAISE EXCEPTION 'OWNER_RENEWAL_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
GRANT CREATE ON SCHEMA site_api TO ecv_s3_grant_writer;
RESET ROLE;
SET LOCAL ROLE ecv_s3_grant_writer;

CREATE FUNCTION site_api.read_owner_renewal_context() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 actor record;
 verified record;
 active record;
 observed_at timestamptz;
BEGIN
 -- This applies the existing live identity, global fence, security hold, epoch
 -- and Grant predicates before returning a private renewal decision.
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 SELECT g.id,g.security_epoch,g.expires_at,g.absolute_expires_at,k.key_id,k.not_before,k.sign_until,k.verify_until
 INTO STRICT active
 FROM site_private.business_session_grants g
 JOIN site_private.proof_generations k ON g.issuer_version='r3-ticket-v1:'||k.key_id AND k.revoked_at IS NULL
 WHERE (g.auth_user_id,g.auth_session_id)=(actor.uid,actor.sid)
   AND g.purpose='business' AND g.revoked_at IS NULL;

 SELECT * INTO STRICT verified FROM site_private.lock_business_qualification();
 IF (actor.uid,actor.sid) IS DISTINCT FROM (verified.uid,verified.sid) THEN RAISE insufficient_privilege; END IF;
 observed_at:=clock_timestamp();
 IF least(active.expires_at,active.absolute_expires_at)<=observed_at THEN RAISE insufficient_privilege; END IF;

 IF active.expires_at>observed_at+interval '5 minutes' THEN
   RETURN jsonb_build_object('state','current');
 END IF;
 IF active.absolute_expires_at<=active.expires_at OR observed_at<active.not_before
   OR observed_at>=least(active.sign_until,active.verify_until)
 THEN RETURN jsonb_build_object('state','password_required'); END IF;

 -- The dispatcher reuses this Grant/expiry pair when reserving the intent.
 -- The existing R3 path still validates, registers and consumes the signed proof.
 RETURN jsonb_build_object('state','due','uid',actor.uid,'sessionId',actor.sid,
   'grantId',active.id,'epoch',active.security_epoch::text,'keyId',active.key_id,
   'expiresAt',floor(extract(epoch FROM active.expires_at)*1000)::bigint);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.read_owner_renewal_context() FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_s3_grant_writer;
RESET ROLE;
DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_api.read_owner_renewal_context()'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_RENEWAL_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
