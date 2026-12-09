BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $baseline$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
   OR current_setting('server_version_num')<>'170012'
   OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton
     AND project_ref='__GOAL_C_PROJECT_REF__' AND NOT enabled AND NOT proof_verifier_ready)
   OR EXISTS(SELECT FROM goal_c_r3_private.scope)
   OR EXISTS(SELECT FROM pg_roles WHERE rolname LIKE 'goal_c_r3_probe_%' AND rolcanlogin)
   OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed')
 THEN RAISE EXCEPTION 'PHASE1_ADMISSION_NOT_CLOSED'; END IF;
END
$baseline$;

-- Only the operator can approve two existing users. No API can add a pilot account.
CREATE TABLE goal_c_r3_private.pilot (
  slot smallint PRIMARY KEY CHECK(slot IN (1,2)),
  uid uuid NOT NULL UNIQUE,
  key_id text NOT NULL CHECK(key_id ~ '^goal-c-s3-r3-[a-f0-9]{16}$'),
  approved_until timestamptz NOT NULL CHECK(isfinite(approved_until)),
  last_sid uuid,
  last_session_started timestamptz,
  last_activity timestamptz,
  activity_enabled boolean NOT NULL DEFAULT false,
  CHECK((last_sid IS NULL)=(last_session_started IS NULL))
);
CREATE TABLE goal_c_r3_private.credential_fence (
  singleton boolean PRIMARY KEY CHECK(singleton),
  activated_at timestamptz NOT NULL CHECK(isfinite(activated_at))
);
REVOKE ALL ON goal_c_r3_private.pilot,goal_c_r3_private.credential_fence
 FROM PUBLIC, anon, authenticated, authenticator, service_role;

CREATE FUNCTION goal_c_r3_private.live_credential(uid uuid, started timestamptz) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $credential$
 SELECT $2 IS NOT NULL
   AND EXISTS(SELECT FROM goal_c_r3_private.credential_fence f WHERE f.singleton AND $2>f.activated_at)
   AND EXISTS(SELECT FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_attribute a ON a.attrelid=t.tgrelid
     WHERE t.tgrelid='auth.users'::pg_catalog.regclass AND t.tgname='ecv_owner_credential_changed'
       AND t.tgfoid='site_private.owner_record_credential_change()'::pg_catalog.regprocedure
       AND t.tgenabled='O' AND t.tgtype=17 AND t.tgattr::text=a.attnum::text
       AND a.attname='encrypted_password' AND NOT a.attisdropped
       AND pg_catalog.pg_get_triggerdef(t.oid) ~ 'WHEN [(]+[(]old[.]encrypted_password[)]::text IS DISTINCT FROM [(]new[.]encrypted_password[)]::text[)]+ EXECUTE FUNCTION site_private[.]owner_record_credential_change[(][)]$')
   AND NOT EXISTS(SELECT FROM site_credential.owner_credential_watermarks w
     WHERE w.auth_user_id=$1 AND $2<=w.changed_at);
$credential$;
REVOKE ALL ON FUNCTION goal_c_r3_private.live_credential(uuid,timestamptz)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- The renderer derives these guarded bodies from the reviewed Hosted SQL.
__GOAL_C_SESSION_AND_PROOF_BODIES__

GRANT SELECT, UPDATE(last_sid,last_session_started,last_activity) ON goal_c_r3_private.pilot TO ecv_s3_grant_writer;
GRANT INSERT, UPDATE(sid, key_id, approved_until) ON goal_c_r3_private.scope TO ecv_s3_grant_writer;
GRANT EXECUTE ON FUNCTION goal_c_r3_private.session_actor(boolean) TO ecv_s3_grant_writer;
GRANT EXECUTE ON FUNCTION goal_c_r3_private.live_credential(uuid,timestamptz) TO ecv_s3_grant_writer;
GRANT ecv_s3_grant_writer TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT USAGE, CREATE ON SCHEMA goal_c_r3_api TO ecv_s3_grant_writer;
SET LOCAL ROLE ecv_s3_grant_writer;
CREATE FUNCTION goal_c_r3_api.prepare_owner_qualification() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $prepare$
DECLARE who record;
        pilot_account record;
        actor_epoch bigint;
BEGIN
 PERFORM site_private.lock_proof_configuration();
 SELECT * INTO STRICT who FROM goal_c_r3_private.session_actor(false);
 SELECT p.* INTO STRICT pilot_account FROM goal_c_r3_private.pilot p WHERE p.uid=who.uid FOR UPDATE;
 IF pilot_account.approved_until <= pg_catalog.clock_timestamp()
   OR (pilot_account.last_sid IS DISTINCT FROM who.sid AND pilot_account.last_session_started>=who.started)
 THEN RAISE insufficient_privilege; END IF;
 INSERT INTO goal_c_r3_private.scope(slot,uid,sid,key_id,approved_until)
 VALUES(pilot_account.slot,who.uid,who.sid,pilot_account.key_id,pilot_account.approved_until)
 ON CONFLICT(slot) DO UPDATE SET sid=excluded.sid, key_id=excluded.key_id, approved_until=excluded.approved_until
 WHERE scope.uid=excluded.uid;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 UPDATE goal_c_r3_private.pilot SET last_sid=who.sid,last_session_started=who.started,
   last_activity=CASE WHEN last_sid=who.sid THEN last_activity END WHERE uid=who.uid;
 PERFORM goal_c_r3_private.prepare_initial_security_state();
 SELECT u.security_epoch INTO STRICT actor_epoch FROM site_private.user_security_state u
 WHERE u.auth_user_id=who.uid AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none';
 RETURN jsonb_build_object('state','eligible','uid',who.uid,'sessionId',who.sid,'epoch',actor_epoch::text);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END
$prepare$;

CREATE FUNCTION goal_c_r3_api.reserve_owner_qualification_intent(event_action text,expected_event_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $reserve$
DECLARE who record;
        event_timestamp bigint;
        event_bytes text;
BEGIN
 IF event_action IS DISTINCT FROM 'issue' OR expected_event_key IS NULL OR expected_event_key !~ '^[a-f0-9]{64}$'
 THEN RAISE insufficient_privilege; END IF;
 PERFORM site_private.lock_proof_configuration();
 SELECT * INTO STRICT who FROM goal_c_r3_private.session_actor(false);
 event_timestamp:=who.password_at;
 event_bytes:=format('["owner-qualification-v1","__GOAL_C_PROJECT_REF__","login","%s","%s",%s]',
   who.uid, who.sid, event_timestamp);
 IF encode(sha256(convert_to(event_bytes,'UTF8')),'hex') IS DISTINCT FROM expected_event_key
 THEN RAISE insufficient_privilege; END IF;
 RETURN goal_c_r3_api.reserve_owner_qualification_intent();
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END
$reserve$;
-- Only renew activity of an existing qualified Session. No Proof or grant is issued.
CREATE FUNCTION goal_c_r3_api.record_owner_activity() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $activity$
DECLARE
 who record;
 checked_at timestamptz;
 prior timestamptz;
BEGIN
 PERFORM site_private.lock_proof_configuration();
 SELECT * INTO STRICT who FROM goal_c_r3_private.session_actor(true);
 SELECT greatest(p.last_session_started,p.last_activity) INTO STRICT prior
   FROM goal_c_r3_private.pilot p WHERE (p.uid,p.last_sid)=(who.uid,who.sid) AND p.activity_enabled FOR UPDATE;
 PERFORM site_private.lock_business_qualification();
 checked_at:=pg_catalog.clock_timestamp();
 IF prior<=checked_at-interval '5 minutes' OR NOT site_private.business_qualified()
 THEN RAISE insufficient_privilege; END IF;
 IF prior<=checked_at-interval '1 minute' THEN
   UPDATE goal_c_r3_private.pilot SET last_activity=checked_at
   WHERE (uid,last_sid)=(who.uid,who.sid) AND approved_until>checked_at
     AND last_session_started>checked_at-interval '30 minutes';
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 END IF;
 RETURN jsonb_build_object('state','active');
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END
$activity$;
REVOKE ALL ON FUNCTION goal_c_r3_api.record_owner_activity() FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.record_owner_activity() TO goal_c_r3_probe_request;

REVOKE EXECUTE ON FUNCTION goal_c_r3_api.reserve_owner_qualification_intent() FROM goal_c_r3_probe_request;
REVOKE ALL ON FUNCTION goal_c_r3_api.prepare_owner_qualification(),goal_c_r3_api.reserve_owner_qualification_intent(text,text)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION goal_c_r3_api.prepare_owner_qualification(),goal_c_r3_api.reserve_owner_qualification_intent(text,text)
 TO goal_c_r3_probe_request;
RESET ROLE;
REVOKE CREATE ON SCHEMA goal_c_r3_api FROM ecv_s3_grant_writer;
REVOKE ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;

-- Readiness proves the dedicated login, effective role and post-fence Auth session
-- before an approved session has attempted to reserve its first Proof.
CREATE OR REPLACE FUNCTION goal_c_r3_api.identity() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $identity$
DECLARE who record;
        observed text;
BEGIN
 SELECT * INTO STRICT who FROM goal_c_r3_private.session_actor(false);
 IF NOT EXISTS(SELECT FROM goal_c_r3_private.pilot p WHERE p.uid=who.uid AND p.approved_until>clock_timestamp())
 THEN RAISE insufficient_privilege; END IF;
 SELECT concat_ws('/',project_ref,current_database(),current_setting('server_version_num'))
 INTO STRICT observed FROM site_private.business_runtime WHERE singleton;
 IF observed IS DISTINCT FROM '__GOAL_C_PROJECT_REF__/postgres/170012' THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('connection_role',session_user,'execution_role',current_setting('role',true),
   'target_fingerprint',encode(sha256(convert_to(observed,'UTF8')),'hex'));
END
$identity$;
COMMIT;
