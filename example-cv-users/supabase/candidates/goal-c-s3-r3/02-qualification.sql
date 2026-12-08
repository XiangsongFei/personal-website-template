-- Reserve exactly one initial Proof per approved password Session.
-- Reuse the S3 grant transaction. Read an unknown response by the original Proof ID.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL createrole_self_grant = '';
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

DO $target$
BEGIN
  IF current_database() <> 'postgres' OR session_user <> 'postgres' OR current_user <> session_user
    OR current_setting('server_version_num') <> '170012'
    OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton
      AND project_ref = 'vellypyadcxkvqftsbrg' AND auth_issuer = 'https://vellypyadcxkvqftsbrg.supabase.co/auth/v1')
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid = to_regprocedure('goal_c_r3_private.register(jsonb)'))
    OR EXISTS (SELECT FROM goal_c_r3_private.scope)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN
      ('goal_c_r3_probe_api', 'goal_c_r3_probe_registrar', 'goal_c_r3_probe_verifier') AND rolcanlogin)
  THEN RAISE EXCEPTION 'S3_R3_QUALIFICATION_SCOPE'; END IF;
END;
$target$;

GRANT ecv_s3_owner, ecv_s3_grant_writer TO postgres WITH ADMIN FALSE, INHERIT TRUE, SET TRUE GRANTED BY postgres;
GRANT USAGE, CREATE ON SCHEMA goal_c_r3_api TO ecv_s3_grant_writer;
GRANT INSERT, SELECT ON goal_c_r3_private.intents TO ecv_s3_grant_writer;

CREATE ROLE goal_c_r3_probe_bootstrap NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT goal_c_r3_probe_bootstrap TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA site_private, goal_c_r3_private TO goal_c_r3_probe_bootstrap;
GRANT EXECUTE ON FUNCTION site_private.auth_source_identity() TO goal_c_r3_probe_bootstrap;
GRANT CREATE ON SCHEMA goal_c_r3_private TO goal_c_r3_probe_bootstrap;

GRANT INSERT(auth_user_id, security_epoch, business_enabled, security_hold, hold_reason)
  ON site_private.user_security_state TO goal_c_r3_probe_bootstrap;
CREATE POLICY goal_c_r3_initial_state ON site_private.user_security_state FOR INSERT TO goal_c_r3_probe_bootstrap
  WITH CHECK (session_user = 'goal_c_r3_probe_api'
    AND auth_user_id = (SELECT b.uid FROM site_private.auth_source_identity() b)
    AND security_epoch = 0 AND business_enabled AND NOT security_hold AND hold_reason = 'none');

SET LOCAL ROLE goal_c_r3_probe_bootstrap;
CREATE FUNCTION goal_c_r3_private.prepare_initial_security_state() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $prepare$
DECLARE
  actor record;
BEGIN
  IF session_user <> 'goal_c_r3_probe_api' THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT actor FROM site_private.auth_source_identity();
  INSERT INTO site_private.user_security_state(auth_user_id, security_epoch, business_enabled, security_hold, hold_reason)
  VALUES (actor.uid, 0, true, false, 'none') ON CONFLICT DO NOTHING;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE insufficient_privilege;
END;
$prepare$;
REVOKE ALL ON FUNCTION goal_c_r3_private.prepare_initial_security_state()
  FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_private.prepare_initial_security_state() TO ecv_s3_grant_writer;
RESET ROLE;
REVOKE CREATE ON SCHEMA goal_c_r3_private FROM goal_c_r3_probe_bootstrap;

SET LOCAL ROLE ecv_s3_grant_writer;
CREATE FUNCTION goal_c_r3_api.reserve_owner_qualification_intent() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $reserve$
DECLARE
  actor record;
  verified record;
  security record;
  intent goal_c_r3_private.intents%ROWTYPE;
  claims jsonb := current_setting('request.jwt.claims', true)::jsonb;
  login_at bigint;
  now_at timestamptz;
  starts bigint;
  deadline bigint;
  selected_key text;
BEGIN
  PERFORM site_private.lock_proof_configuration();
  SELECT * INTO STRICT actor FROM site_private.business_identity();
  PERFORM goal_c_r3_private.prepare_initial_security_state();

  SELECT u.security_epoch, u.business_enabled, u.security_hold, u.hold_reason INTO STRICT security
  FROM site_private.user_security_state u WHERE u.auth_user_id = actor.uid FOR UPDATE;
  SELECT * INTO STRICT verified FROM site_private.business_identity();
  IF (actor.uid, actor.sid) IS DISTINCT FROM (verified.uid, verified.sid)
    OR NOT security.business_enabled OR security.security_hold OR security.hold_reason <> 'none'
  THEN RAISE insufficient_privilege; END IF;

  SELECT * INTO intent FROM goal_c_r3_private.intents i WHERE (i.uid, i.sid) = (actor.uid, actor.sid);
  IF FOUND THEN
    RETURN jsonb_build_object('state','existing','proofId',intent.proof_id);
  END IF;
  IF EXISTS (SELECT FROM site_private.business_session_grants g WHERE (g.auth_user_id, g.auth_session_id) = (actor.uid, actor.sid))
    OR jsonb_typeof(claims->'iat') IS DISTINCT FROM 'number' OR coalesce(claims->>'iat','') !~ '^[0-9]{1,12}$'
    OR EXISTS (SELECT FROM jsonb_array_elements(claims->'amr') a
      WHERE a->>'method' = 'token_refresh' OR (a->>'method' = 'password'
        AND (jsonb_typeof(a->'timestamp') IS DISTINCT FROM 'number' OR coalesce(a->>'timestamp','') !~ '^[0-9]{1,12}$')))
  THEN RAISE insufficient_privilege; END IF;
  SELECT max((a->>'timestamp')::bigint) INTO login_at FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method' = 'password';
  now_at := clock_timestamp();
  starts := floor(extract(epoch FROM now_at))::bigint;
  IF login_at IS NULL OR NOT (starts - 60 <= login_at AND login_at <= (claims->>'iat')::bigint AND (claims->>'iat')::bigint <= starts)
  THEN RAISE insufficient_privilege; END IF;
  SELECT b.key_id, least(starts + 60, (claims->>'exp')::bigint, floor(extract(epoch FROM b.approved_until))::bigint,
    floor(extract(epoch FROM k.verify_until))::bigint) INTO STRICT selected_key, deadline
  FROM goal_c_r3_private.scope b JOIN site_private.proof_generations k USING (key_id)
  WHERE (b.uid, b.sid) = (actor.uid, actor.sid) AND k.revoked_at IS NULL
    AND k.not_before <= now_at AND k.sign_until > now_at;
  IF deadline <= starts THEN RAISE insufficient_privilege; END IF;

  INSERT INTO goal_c_r3_private.intents(uid, sid, epoch, key_id, valid_from, expires_at)
  VALUES (actor.uid, actor.sid, security.security_epoch, selected_key, starts, deadline) RETURNING * INTO intent;
  RETURN jsonb_build_object('state','claimed','proofId',intent.proof_id,'uid',actor.uid,'sessionId',actor.sid,
    'epoch',security.security_epoch::text,'keyId',selected_key,'validFrom',starts,'expiresAt',deadline);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE insufficient_privilege;
END;
$reserve$;

CREATE FUNCTION goal_c_r3_api.apply_business_grant(envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $apply$
DECLARE
  actor record;
BEGIN
  SELECT * INTO STRICT actor FROM site_private.business_identity();
  IF NOT EXISTS (SELECT FROM goal_c_r3_private.intents i JOIN goal_c_r3_private.authorizations r USING (proof_id)
    WHERE r.registered_at IS NOT NULL AND r.proof = envelope->'proof'
      AND (i.uid, i.sid) = (actor.uid, actor.sid) AND i.proof_id::text = envelope->'proof'->>'proof_id'
      AND i.key_id = envelope->'proof'->>'key_id' AND envelope->'proof'->>'action' = 'issue')
  THEN RAISE insufficient_privilege; END IF;
  RETURN site_api.apply_business_grant(envelope);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE insufficient_privilege;
END;
$apply$;

CREATE FUNCTION goal_c_r3_api.read_owner_qualification_receipt(original_proof_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $receipt$
DECLARE
  actor record;
  verified record;
  observed text;
BEGIN
  IF original_proof_id IS NULL THEN RAISE invalid_parameter_value; END IF;
  PERFORM site_private.lock_proof_configuration();
  SELECT * INTO STRICT actor FROM site_private.business_identity();
  SELECT CASE
    WHEN EXISTS (SELECT FROM site_private.grant_proofs p
      WHERE (p.proof_id, p.auth_user_id, p.auth_session_id, p.security_epoch, p.key_id) =
        (i.proof_id, i.uid, i.sid, i.epoch, i.key_id) AND p.project_ref = 'vellypyadcxkvqftsbrg' AND p.action = 'issue') THEN 'applied'
    WHEN EXISTS (SELECT FROM site_private.registered_business_tickets t
      WHERE (t.proof_id, t.auth_user_id, t.auth_session_id, t.key_id) = (i.proof_id, i.uid, i.sid, i.key_id)
        AND t.proof->>'epoch' = i.epoch::text AND t.proof->>'action' = 'issue') THEN 'registered'
    ELSE 'unknown' END INTO observed
  FROM goal_c_r3_private.intents i JOIN goal_c_r3_private.authorizations r USING (proof_id)
  JOIN site_private.user_security_state u
    ON (u.auth_user_id, u.security_epoch) = (i.uid, i.epoch)
  WHERE r.registered_at IS NOT NULL AND i.proof_id = original_proof_id AND (i.uid, i.sid) = (actor.uid, actor.sid)
    AND u.business_enabled AND NOT u.security_hold AND u.hold_reason = 'none';
  SELECT * INTO STRICT verified FROM site_private.business_identity();
  IF (actor.uid, actor.sid) IS DISTINCT FROM (verified.uid, verified.sid) THEN RAISE insufficient_privilege; END IF;
  RETURN jsonb_build_object('state',coalesce(observed,'unknown'));
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE insufficient_privilege;
END;
$receipt$;

REVOKE ALL ON FUNCTION goal_c_r3_api.reserve_owner_qualification_intent(), goal_c_r3_api.apply_business_grant(jsonb),
  goal_c_r3_api.read_owner_qualification_receipt(uuid) FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.reserve_owner_qualification_intent(), goal_c_r3_api.apply_business_grant(jsonb),
  goal_c_r3_api.read_owner_qualification_receipt(uuid) TO goal_c_r3_probe_request;
RESET ROLE;
REVOKE USAGE, CREATE ON SCHEMA goal_c_r3_api FROM ecv_s3_grant_writer;
REVOKE ecv_s3_owner, ecv_s3_grant_writer, goal_c_r3_probe_bootstrap FROM postgres GRANTED BY postgres RESTRICT;
-- Start the socket only after a scoped JWT has confirmed the real connection and effective roles.
CREATE FUNCTION goal_c_r3_api.identity() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $identity$
DECLARE
  target text;
BEGIN
  PERFORM 1 FROM goal_c_r3_private.session_identity();
  SELECT concat_ws('/', project_ref, current_database(), current_setting('server_version_num'))
  INTO STRICT target FROM site_private.business_runtime WHERE singleton;
  RETURN jsonb_build_object('connection_role',session_user,'execution_role',current_setting('role',true),
    'target_fingerprint',encode(sha256(convert_to(target,'UTF8')),'hex'));
END;
$identity$;
REVOKE ALL ON FUNCTION goal_c_r3_api.identity() FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.identity() TO goal_c_r3_probe_request;
COMMIT;
