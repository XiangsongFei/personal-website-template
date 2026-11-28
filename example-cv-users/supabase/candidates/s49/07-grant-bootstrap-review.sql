-- Closed scaffolding for the original M4/M7/M5 path. Only the separately
-- bound renderer may connect these helpers to the existing three operations.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_database()<>'ecv_s49_r01'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR EXISTS(SELECT FROM site_private.s49_native_runs)
  THEN RAISE insufficient_privilege; END IF;
END;
$guard$;

CREATE SCHEMA s49_bootstrap;
REVOKE ALL ON SCHEMA s49_bootstrap FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TABLE s49_bootstrap.scopes (
  position smallint PRIMARY KEY CHECK(position IN (1,2)),
  run_id uuid NOT NULL,
  owner_uid uuid NOT NULL UNIQUE,
  owner_sid uuid NOT NULL UNIQUE,
  site_request uuid NOT NULL UNIQUE,
  site_slug text NOT NULL UNIQUE CHECK(site_slug IN ('s49-acceptance-alice','s49-acceptance-bob')),
  proof_id uuid NOT NULL UNIQUE,
  project_ref text NOT NULL,
  generation text NOT NULL REFERENCES site_private.proof_generations(key_id) ON DELETE RESTRICT,
  epoch bigint NOT NULL CHECK(epoch BETWEEN 0 AND 9007199254740991),
  opens_at timestamptz NOT NULL,
  activation_deadline timestamptz NOT NULL,
  grant_deadline timestamptz NOT NULL,
  site_id uuid REFERENCES site_data.sites(id) ON DELETE RESTRICT,
  grant_id uuid REFERENCES site_private.business_session_grants(id) ON DELETE RESTRICT,
  site_xid xid8, register_xid xid8, issue_xid xid8,
  closed_at timestamptz,
  CHECK(isfinite(opens_at) AND isfinite(activation_deadline) AND isfinite(grant_deadline)
    AND opens_at<activation_deadline AND activation_deadline<=opens_at+interval '2 minutes'
    AND activation_deadline<grant_deadline AND grant_deadline<=opens_at+interval '30 minutes')
);
CREATE TABLE s49_bootstrap.contexts (
  pid integer NOT NULL,
  effect_xid xid8 NOT NULL,
  position smallint NOT NULL REFERENCES s49_bootstrap.scopes(position) ON DELETE RESTRICT,
  stage text NOT NULL CHECK(stage IN ('site','register','issue')),
  PRIMARY KEY(pid,effect_xid)
);
REVOKE ALL ON ALL TABLES IN SCHEMA s49_bootstrap FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION s49_bootstrap.current_stage() RETURNS text
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT c.stage FROM s49_bootstrap.contexts c JOIN s49_bootstrap.scopes s USING(position)
  WHERE c.pid=pg_backend_pid() AND c.effect_xid=pg_current_xact_id_if_assigned()
    AND s.closed_at IS NULL AND s.grant_id IS NULL AND clock_timestamp()<s.activation_deadline;
$fn$;

CREATE FUNCTION s49_bootstrap.deadline() RETURNS timestamptz
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT s.grant_deadline FROM s49_bootstrap.contexts c JOIN s49_bootstrap.scopes s USING(position)
  WHERE c.pid=pg_backend_pid() AND c.effect_xid=pg_current_xact_id_if_assigned()
    AND s49_bootstrap.current_stage()='issue';
$fn$;

CREATE FUNCTION s49_bootstrap.enter(operation text, payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  selected s49_bootstrap.scopes;
  actor record;
  wall timestamptz;
BEGIN
  IF current_database()<>'ecv_s49_r01' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('transaction_isolation')<>'read committed' OR jsonb_typeof(payload) IS DISTINCT FROM 'object'
    OR NOT coalesce(CASE operation
      WHEN 'site' THEN session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
      WHEN 'register' THEN session_user='ecv_s3_registration_login' AND current_setting('role',true)='none'
      WHEN 'issue' THEN session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
      ELSE false END,false)
  THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock_shared(3303,5);

  IF operation='site' THEN
    SELECT * INTO selected FROM s49_bootstrap.scopes WHERE site_request::text=payload->>'request_id' FOR UPDATE;
  ELSE
    SELECT * INTO selected FROM s49_bootstrap.scopes WHERE proof_id::text=payload->>'proof_id' FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  wall:=clock_timestamp();
  IF selected.closed_at IS NOT NULL OR selected.grant_id IS NOT NULL OR wall<selected.opens_at OR wall>=selected.activation_deadline
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
         AND project_ref=selected.project_ref)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
         WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR NOT EXISTS(SELECT FROM site_private.proof_generations WHERE key_id=selected.generation AND revoked_at IS NULL
         AND not_before<=wall AND sign_until>wall AND verify_until>=selected.grant_deadline)
  THEN RAISE insufficient_privilege; END IF;

  PERFORM 1 FROM auth.users WHERE id=selected.owner_uid AND email_confirmed_at IS NOT NULL
    AND NOT is_anonymous AND (banned_until IS NULL OR banned_until<=wall) FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  PERFORM 1 FROM auth.sessions WHERE id=selected.owner_sid AND user_id=selected.owner_uid
    AND not_after>=selected.grant_deadline FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  PERFORM 1 FROM site_private.user_security_state WHERE auth_user_id=selected.owner_uid AND security_epoch=selected.epoch
    AND business_enabled AND NOT security_hold AND hold_reason='none' FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;

  IF operation<>'register' THEN
    SELECT * INTO STRICT actor FROM site_private.auth_source_identity();
    IF (actor.uid,actor.sid) IS DISTINCT FROM (selected.owner_uid,selected.owner_sid) THEN RAISE insufficient_privilege; END IF;
  END IF;
  IF operation='site' THEN
    IF selected.site_id IS NOT NULL OR payload IS DISTINCT FROM jsonb_build_object(
      'schema_version',1,'request_id',selected.site_request,'slug',selected.site_slug,'default_locale','en')
    THEN RAISE insufficient_privilege; END IF;
  ELSE
    IF selected.site_id IS NULL OR pg_xact_status(selected.site_xid) IS DISTINCT FROM 'committed'
      OR NOT EXISTS(SELECT FROM site_data.sites s JOIN site_data.site_members m ON s.id=m.site_id
          JOIN site_data.site_publications p ON p.site_id=s.id
          WHERE (s.id,s.owner_auth_user_id,s.status)=(selected.site_id,selected.owner_uid,'active')
          AND (m.auth_user_id,m.role,m.state)=(selected.owner_uid,'owner','active')
          AND p.state='unpublished')
      OR ((operation='register') IS DISTINCT FROM (selected.register_xid IS NULL))
      OR (operation='issue' AND pg_xact_status(selected.register_xid) IS DISTINCT FROM 'committed')
      OR (payload->>'project',payload->>'action',payload->>'purpose',payload->>'event',payload->>'uid',payload->>'session_id',
          payload->>'proof_id',payload->>'epoch',payload->>'key_id') IS DISTINCT FROM
         (selected.project_ref,'issue','business','password-login',selected.owner_uid::text,selected.owner_sid::text,
          selected.proof_id::text,selected.epoch::text,selected.generation)
      OR coalesce(payload->>'expires_at','') !~ '^[0-9]{1,12}$'
    THEN RAISE insufficient_privilege; END IF;
    IF to_timestamp((payload->>'expires_at')::bigint)>selected.activation_deadline THEN RAISE insufficient_privilege; END IF;
  END IF;
  INSERT INTO s49_bootstrap.contexts VALUES(pg_backend_pid(),pg_current_xact_id(),selected.position,operation);
END;
$fn$;

CREATE FUNCTION s49_bootstrap.finish(operation text, result_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE selected_position smallint;
BEGIN
  IF s49_bootstrap.current_stage() IS DISTINCT FROM operation OR (result_id IS NULL) IS DISTINCT FROM (operation='register')
  THEN RAISE insufficient_privilege; END IF;
  DELETE FROM s49_bootstrap.contexts WHERE pid=pg_backend_pid() AND effect_xid=pg_current_xact_id()
    RETURNING position INTO STRICT selected_position;
  CASE operation
    WHEN 'site' THEN UPDATE s49_bootstrap.scopes SET site_id=result_id,site_xid=pg_current_xact_id() WHERE position=selected_position;
    WHEN 'register' THEN UPDATE s49_bootstrap.scopes SET register_xid=pg_current_xact_id() WHERE position=selected_position;
    WHEN 'issue' THEN UPDATE s49_bootstrap.scopes SET grant_id=result_id,issue_xid=pg_current_xact_id(),closed_at=clock_timestamp()
      WHERE position=selected_position;
  END CASE;
END;
$fn$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA s49_bootstrap FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA s49_bootstrap TO ecv_s3_grant_writer,ecv_s3_authz_reader,ecv_s3_command_writer;
GRANT EXECUTE ON FUNCTION s49_bootstrap.current_stage() TO ecv_s3_grant_writer,ecv_s3_authz_reader;
GRANT EXECUTE ON FUNCTION s49_bootstrap.deadline() TO ecv_s3_grant_writer;
GRANT EXECUTE ON FUNCTION s49_bootstrap.enter(text,jsonb),s49_bootstrap.finish(text,uuid)
  TO ecv_s3_grant_writer,ecv_s3_command_writer;
COMMIT;
