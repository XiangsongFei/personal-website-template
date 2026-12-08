-- Closed overlay for the historical S3 acceptance project on PostgreSQL 17.12.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL createrole_self_grant = '';
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

DO $baseline$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres' OR session_user <> current_user
    OR current_setting('server_version_num') <> '170012'
    OR NOT EXISTS (SELECT FROM site_private.business_runtime
      WHERE singleton AND project_ref = 'vellypyadcxkvqftsbrg'
        AND auth_issuer = 'https://vellypyadcxkvqftsbrg.supabase.co/auth/v1')
    OR NOT EXISTS (SELECT FROM pg_roles WHERE oid = 10 AND rolname = 'supabase_admin' AND rolsuper)
    OR EXISTS (
      SELECT FROM (VALUES
        ('site_private.auth_source_identity()', 'postgres', true,
          '1bf453cfc0dd9790312167c963c657885510670e49a50e273ca9197848328f40'),
        ('site_private.check_ticket_claims(jsonb)', 'ecv_s3_grant_writer', false,
          '79e0de89dd29479c96b377be6f46f3db0120de54c76dde5e5bff5b767bf5b644'),
        ('site_api.apply_business_grant(jsonb)', 'ecv_s3_grant_writer', true,
          'abe8ebce29746194320a6388ac10063de34cc8dd883dbc761958c56d5cf5c767'),
        ('site_private.business_identity()', 'ecv_s3_authz_reader', true,
          '1ef8902b880bb2a3c2979daf4207b0704f2db5ca08253f3ad574083882a5b6bb'),
        ('site_private.lock_business_qualification()', 'ecv_s3_grant_writer', true,
          '325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
      ) expected(signature, owner_name, definer, body_hash)
      WHERE NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = to_regprocedure(expected.signature)
        AND p.proowner = to_regrole(expected.owner_name) AND p.prosecdef = expected.definer
        AND p.proconfig = ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = expected.body_hash))
    OR EXISTS (SELECT FROM pg_auth_members
      WHERE member = 'postgres'::regrole AND roleid IN ('ecv_s3_owner'::regrole, 'ecv_s3_grant_writer'::regrole)
        AND (grantor <> 10 OR NOT admin_option OR inherit_option OR set_option))
  THEN RAISE EXCEPTION 'S3_R3_BASELINE_CHANGED'; END IF;
END;
$baseline$;

GRANT ecv_s3_owner, ecv_s3_grant_writer TO postgres WITH ADMIN FALSE, INHERIT TRUE, SET TRUE GRANTED BY postgres;

CREATE ROLE goal_c_r3_probe_verifier NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION CONNECTION LIMIT 2;
CREATE ROLE goal_c_r3_probe_registrar NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION CONNECTION LIMIT 2;
CREATE ROLE goal_c_r3_probe_api NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION CONNECTION LIMIT 2;
CREATE ROLE goal_c_r3_probe_request NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT goal_c_r3_probe_request TO goal_c_r3_probe_api WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;

CREATE SCHEMA goal_c_r3_private;
CREATE SCHEMA goal_c_r3_api;
REVOKE ALL ON SCHEMA goal_c_r3_private, goal_c_r3_api FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT USAGE ON SCHEMA goal_c_r3_api TO goal_c_r3_probe_request;
GRANT USAGE ON SCHEMA goal_c_r3_private TO ecv_s3_grant_writer, goal_c_r3_probe_registrar, goal_c_r3_probe_verifier;

-- An operator admits two current Auth sessions. The HMAC key stays in the verifier service.
CREATE TABLE goal_c_r3_private.scope (
  slot smallint PRIMARY KEY CHECK (slot IN (1, 2)),
  uid uuid NOT NULL UNIQUE,
  sid uuid NOT NULL UNIQUE,
  key_id text NOT NULL CHECK (key_id ~ '^goal-c-s3-r3-[a-f0-9]{16}$'),
  approved_until timestamptz NOT NULL CHECK (isfinite(approved_until))
);
CREATE TABLE goal_c_r3_private.intents (
  proof_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uid uuid NOT NULL,
  sid uuid NOT NULL,
  epoch bigint NOT NULL CHECK (epoch BETWEEN 0 AND 9007199254740991),
  key_id text NOT NULL,
  valid_from bigint NOT NULL,
  expires_at bigint NOT NULL CHECK (expires_at > valid_from AND expires_at - valid_from <= 60),
  UNIQUE (uid, sid)
);
CREATE TABLE goal_c_r3_private.authorizations (
  proof_id uuid PRIMARY KEY REFERENCES goal_c_r3_private.intents(proof_id),
  proof jsonb NOT NULL,
  verifier_login name NOT NULL CHECK (verifier_login = 'goal_c_r3_probe_verifier'),
  verifier_pid integer NOT NULL,
  authorized_at timestamptz NOT NULL,
  registrar_login name CHECK (registrar_login = 'goal_c_r3_probe_registrar'),
  registrar_pid integer,
  registration_xid xid8,
  registered_at timestamptz,
  CHECK (num_nulls(registrar_login, registrar_pid, registration_xid, registered_at) IN (0, 4))
);
REVOKE ALL ON ALL TABLES IN SCHEMA goal_c_r3_private FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT SELECT ON goal_c_r3_private.scope TO ecv_s3_grant_writer;
GRANT INSERT, SELECT, UPDATE(registrar_login, registrar_pid, registration_xid, registered_at)
  ON goal_c_r3_private.authorizations TO ecv_s3_grant_writer;
ALTER TABLE goal_c_r3_private.authorizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY goal_c_r3_verifier_authorizes ON goal_c_r3_private.authorizations
  FOR INSERT TO ecv_s3_grant_writer WITH CHECK (
    verifier_login = session_user AND verifier_pid = pg_backend_pid() AND registered_at IS NULL);
CREATE POLICY goal_c_r3_authorization_read ON goal_c_r3_private.authorizations
  FOR SELECT TO ecv_s3_grant_writer USING (session_user IN ('goal_c_r3_probe_api', 'goal_c_r3_probe_registrar'));
CREATE POLICY goal_c_r3_registrar_consumes ON goal_c_r3_private.authorizations
  FOR UPDATE TO ecv_s3_grant_writer USING (session_user = 'goal_c_r3_probe_registrar' AND registered_at IS NULL)
  WITH CHECK (registrar_login = session_user AND registrar_pid = pg_backend_pid()
    AND registration_xid = pg_current_xact_id() AND registered_at IS NOT NULL);

CREATE FUNCTION goal_c_r3_private.session_identity() RETURNS TABLE (uid uuid, sid uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $session$
DECLARE
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  claim_uid uuid;
  claim_sid uuid;
  policy record;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF session_user <> 'goal_c_r3_probe_api' OR current_setting('role', true) IS DISTINCT FROM 'goal_c_r3_probe_request'
    OR jsonb_typeof(claims) IS DISTINCT FROM 'object'
    OR claims->>'iss' IS DISTINCT FROM 'https://vellypyadcxkvqftsbrg.supabase.co/auth/v1'
    OR claims->>'aud' IS DISTINCT FROM 'authenticated'
    -- PostgREST normalizes the role claim after verifying the original JWT.
    OR claims->>'role' IS DISTINCT FROM 'goal_c_r3_probe_request'
    OR claims->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR claims ? 'client_id'
    OR coalesce(claims->>'sub', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(claims->>'session_id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR jsonb_typeof(claims->'exp') IS DISTINCT FROM 'number'
    OR coalesce(claims->>'exp', '') !~ '^[0-9]{1,12}$'
    OR jsonb_typeof(claims->'amr') IS DISTINCT FROM 'array'
  THEN RAISE insufficient_privilege; END IF;
  IF (claims->>'exp')::bigint <= extract(epoch FROM now_at)
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method' = 'password')
    OR EXISTS (SELECT FROM jsonb_array_elements(claims->'amr') a WHERE a->>'method' IN ('otp','recovery'))
  THEN RAISE insufficient_privilege; END IF;

  claim_uid := (claims->>'sub')::uuid;
  claim_sid := (claims->>'session_id')::uuid;
  SELECT w.seconds, w.verified_until INTO STRICT policy FROM site_private.hosted_session_timebox w
    WHERE w.singleton AND w.project_ref = 'vellypyadcxkvqftsbrg';
  IF (policy.seconds > 0 AND policy.verified_until <= now_at)
    OR NOT EXISTS (
      SELECT FROM auth.users a JOIN auth.sessions s ON s.user_id = a.id
      JOIN goal_c_r3_private.scope b ON (b.uid, b.sid) = (a.id, s.id)
      WHERE (a.id, s.id) = (claim_uid, claim_sid) AND a.email_confirmed_at IS NOT NULL AND NOT a.is_anonymous
        AND (a.banned_until IS NULL OR a.banned_until <= now_at)
        AND (s.not_after IS NULL OR s.not_after > now_at)
        AND (policy.seconds = 0 OR s.created_at + make_interval(secs => policy.seconds) > now_at)
        AND b.approved_until > now_at)
  THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT claim_uid, claim_sid;
EXCEPTION WHEN no_data_found OR too_many_rows OR invalid_text_representation THEN
  RAISE insufficient_privilege;
END;
$session$;
REVOKE ALL ON FUNCTION goal_c_r3_private.session_identity() FROM PUBLIC, anon, authenticated, authenticator, service_role;

-- Preserve the verified historical body and add a branch only for the new login.
DO $auth_branch$
DECLARE
  definition text := pg_get_functiondef('site_private.auth_source_identity()'::regprocedure);
  marker constant text := E'\nBEGIN\n -- Only the dedicated';
BEGIN
  IF length(definition) - length(replace(definition, marker, '')) <> length(marker)
  THEN RAISE EXCEPTION 'S3_R3_AUTH_BRANCH_ANCHOR'; END IF;
  EXECUTE replace(definition, marker, E'\nBEGIN\n'
    || E' IF session_user = \'goal_c_r3_probe_api\' THEN\n'
    || E'  RETURN QUERY SELECT x.uid, x.sid FROM goal_c_r3_private.session_identity() x;\n'
    || E'  RETURN;\n END IF;\n -- Only the dedicated');
END;
$auth_branch$;

CREATE FUNCTION goal_c_r3_private.check_bound_intent(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $intent$
DECLARE
  now_at timestamptz := clock_timestamp();
BEGIN
  IF session_user NOT IN ('goal_c_r3_probe_verifier', 'goal_c_r3_probe_registrar')
    OR current_setting('role', true) IS DISTINCT FROM 'none'
    OR p->>'action' IS DISTINCT FROM 'issue'
  THEN RAISE insufficient_privilege; END IF;

  -- check_ticket_claims validates canonical fields and the Proof generation.
  PERFORM 1 FROM goal_c_r3_private.intents i
  JOIN goal_c_r3_private.scope b ON (b.uid, b.sid, b.key_id) = (i.uid, i.sid, i.key_id)
  JOIN auth.users a ON a.id = i.uid
  JOIN auth.sessions s ON (s.id, s.user_id) = (i.sid, i.uid)
  JOIN site_private.hosted_session_timebox w ON w.singleton AND w.project_ref = p->>'project'
  WHERE (i.proof_id, i.uid, i.sid, i.epoch, i.key_id) =
    ((p->>'proof_id')::uuid, (p->>'uid')::uuid, (p->>'session_id')::uuid, (p->>'epoch')::bigint, p->>'key_id')
    AND i.valid_from <= (p->>'issued_at')::bigint AND (p->>'expires_at')::bigint <= i.expires_at
    AND extract(epoch FROM now_at) < i.expires_at AND b.approved_until > now_at
    AND a.email_confirmed_at IS NOT NULL AND NOT a.is_anonymous
    AND (a.banned_until IS NULL OR a.banned_until <= now_at)
    AND (s.not_after IS NULL OR s.not_after > now_at)
    AND (w.seconds = 0 OR (w.verified_until > now_at AND s.created_at + make_interval(secs => w.seconds) > now_at))
  FOR SHARE OF b, w;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END;
$intent$;
REVOKE ALL ON FUNCTION goal_c_r3_private.check_bound_intent(jsonb) FROM PUBLIC, anon, authenticated, authenticator, service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_private.check_bound_intent(jsonb) TO ecv_s3_grant_writer;

CREATE POLICY goal_c_r3_registration ON site_private.registered_business_tickets
  FOR INSERT TO ecv_s3_grant_writer WITH CHECK (
    session_user = 'goal_c_r3_probe_registrar' AND current_setting('role', true) = 'none'
    AND proof->>'action' = 'issue'
    AND EXISTS (SELECT FROM goal_c_r3_private.scope b
      WHERE (b.uid, b.sid, b.key_id) =
        (registered_business_tickets.auth_user_id, registered_business_tickets.auth_session_id, registered_business_tickets.key_id)
        AND b.approved_until > clock_timestamp()));
GRANT CREATE ON SCHEMA goal_c_r3_private TO ecv_s3_grant_writer;
SET LOCAL ROLE ecv_s3_grant_writer;
CREATE FUNCTION goal_c_r3_private.authorize_verified_proof(proof jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $authorize$
BEGIN
  IF session_user <> 'goal_c_r3_probe_verifier' OR current_setting('role', true) IS DISTINCT FROM 'none'
  THEN RAISE insufficient_privilege; END IF;
  PERFORM site_private.check_ticket_claims(proof);
  PERFORM goal_c_r3_private.check_bound_intent(proof);
  INSERT INTO goal_c_r3_private.authorizations(proof_id, proof, verifier_login, verifier_pid, authorized_at)
  VALUES ((proof->>'proof_id')::uuid, proof, session_user, pg_backend_pid(), clock_timestamp());
  PERFORM site_private.check_ticket_claims(proof);
  PERFORM goal_c_r3_private.check_bound_intent(proof);
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'PROOF_ALREADY_AUTHORIZED' USING ERRCODE = 'PT409';
END;
$authorize$;
REVOKE ALL ON FUNCTION goal_c_r3_private.authorize_verified_proof(jsonb)
  FROM PUBLIC, anon, authenticated, authenticator, service_role, ecv_s3_proof_registrar;
GRANT EXECUTE ON FUNCTION goal_c_r3_private.authorize_verified_proof(jsonb) TO goal_c_r3_probe_verifier;

CREATE FUNCTION goal_c_r3_private.register(proof jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $register$
DECLARE
  proof_key uuid;
BEGIN
  IF session_user <> 'goal_c_r3_probe_registrar' OR current_setting('role', true) IS DISTINCT FROM 'none'
  THEN RAISE insufficient_privilege; END IF;
  PERFORM site_private.check_ticket_claims(proof);
  PERFORM goal_c_r3_private.check_bound_intent(proof);
  proof_key := (proof->>'proof_id')::uuid;
  UPDATE goal_c_r3_private.authorizations a
    SET registrar_login = session_user, registrar_pid = pg_backend_pid(),
        registration_xid = pg_current_xact_id(), registered_at = clock_timestamp()
    WHERE a.proof_id = proof_key AND a.proof = register.proof AND a.registered_at IS NULL;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  INSERT INTO site_private.registered_business_tickets(proof_id, auth_user_id, auth_session_id, key_id, proof)
  VALUES (proof_key, (proof->>'uid')::uuid, (proof->>'session_id')::uuid, proof->>'key_id', proof);
  PERFORM site_private.check_ticket_claims(proof);
  PERFORM goal_c_r3_private.check_bound_intent(proof);
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'TICKET_ALREADY_REGISTERED' USING ERRCODE = 'PT409';
END;
$register$;
REVOKE ALL ON FUNCTION goal_c_r3_private.register(jsonb)
  FROM PUBLIC, anon, authenticated, authenticator, service_role, ecv_s3_proof_registrar;
GRANT EXECUTE ON FUNCTION goal_c_r3_private.register(jsonb) TO goal_c_r3_probe_registrar;
RESET ROLE;
REVOKE CREATE ON SCHEMA goal_c_r3_private FROM ecv_s3_grant_writer;
REVOKE ecv_s3_owner, ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;

DO $closed$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN
      ('goal_c_r3_probe_verifier', 'goal_c_r3_probe_registrar', 'goal_c_r3_probe_api', 'goal_c_r3_probe_request') AND rolcanlogin)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('goal_c_r3_probe_verifier', 'goal_c_r3_probe_registrar', 'goal_c_r3_probe_api', 'goal_c_r3_probe_request')
      AND pg_has_role(oid, 'authenticated', 'MEMBER'))
    OR EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('site_api', 'site_private', 'public') AND p.prosecdef
        AND (has_function_privilege('goal_c_r3_probe_api', p.oid, 'EXECUTE')
          OR has_function_privilege('goal_c_r3_probe_request', p.oid, 'EXECUTE')))
  THEN RAISE EXCEPTION 'S3_R3_IDENTITY_NOT_CLOSED'; END IF;
END;
$closed$;
COMMIT;
