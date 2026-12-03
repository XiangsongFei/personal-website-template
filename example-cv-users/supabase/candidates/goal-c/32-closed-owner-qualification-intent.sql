-- Reserve one ordinary R3 Proof per authenticated password login or Grant window.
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
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_INTENT_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_grant_writer TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM pg_class WHERE oid=to_regclass('site_private.owner_qualification_runtime')
         AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)
    OR EXISTS(SELECT FROM (VALUES
       ('site_api.read_owner_renewal_context()','f3b921e72d6465029bb181f6f9bb72fc0c59f1584423a59bd7ab2db6c01b3a92'),
       ('site_api.read_owner_qualification_receipt(uuid)','a4d3a1344d1bcff45b875232cd711a8426b4995274e1ba0f7a2ed7b2fc03e90d')
    ) expected(signature,body_hash)
    WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
        AND p.proowner='ecv_s3_grant_writer'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_INTENT_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
ALTER TABLE site_private.owner_qualification_runtime
 ADD COLUMN intents_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN issuing_key_id text CHECK(issuing_key_id ~ '^[a-zA-Z0-9_-]{1,40}$'),
 ADD CHECK(NOT intents_enabled OR issuing_key_id IS NOT NULL);
CREATE TABLE site_private.owner_qualification_intents (
 event_key text PRIMARY KEY CHECK(event_key ~ '^[a-f0-9]{64}$'),
 actor_uid uuid NOT NULL,
 actor_sid uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('issue','renew')),
 epoch bigint NOT NULL CHECK(epoch BETWEEN 0 AND 9007199254740991),
 proof_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 key_id text NOT NULL CHECK(key_id ~ '^[a-zA-Z0-9_-]{1,40}$'),
 grant_id uuid,
 grant_expiry_ms bigint,
 valid_from bigint NOT NULL,
 expires_at bigint NOT NULL,
 CHECK(valid_from>0 AND expires_at>valid_from AND expires_at-valid_from<=60),
 CHECK((action='issue' AND grant_id IS NULL AND grant_expiry_ms IS NULL)
    OR (action='renew' AND grant_id IS NOT NULL AND grant_expiry_ms IS NOT NULL
        AND expires_at*1000<=grant_expiry_ms))
);
CREATE UNIQUE INDEX owner_qualification_one_issue
 ON site_private.owner_qualification_intents(actor_uid,actor_sid) WHERE action='issue';
CREATE UNIQUE INDEX owner_qualification_one_renew
 ON site_private.owner_qualification_intents(grant_id,grant_expiry_ms) WHERE action='renew';
ALTER TABLE site_private.owner_qualification_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_qualification_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_qualification_intents FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT ON site_private.owner_qualification_intents TO ecv_s3_grant_writer;
GRANT SELECT(singleton,intents_enabled,issuing_key_id),UPDATE(intents_enabled)
 ON site_private.owner_qualification_runtime TO ecv_s3_grant_writer;
GRANT CREATE ON SCHEMA site_api TO ecv_s3_grant_writer;
CREATE POLICY owner_qualification_intent_gate_read ON site_private.owner_qualification_runtime
 FOR SELECT TO ecv_s3_grant_writer USING(singleton);
CREATE POLICY owner_qualification_intent_gate_lock ON site_private.owner_qualification_runtime
 FOR UPDATE TO ecv_s3_grant_writer USING(singleton) WITH CHECK(false);
CREATE POLICY owner_qualification_intent_read ON site_private.owner_qualification_intents
 FOR SELECT TO ecv_s3_grant_writer USING(actor_uid=site_private.request_uid());
CREATE POLICY owner_qualification_intent_insert ON site_private.owner_qualification_intents
 FOR INSERT TO ecv_s3_grant_writer WITH CHECK(actor_uid=site_private.request_uid());
CREATE TRIGGER owner_qualification_intents_immutable BEFORE UPDATE OR DELETE ON site_private.owner_qualification_intents
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER owner_qualification_intents_no_truncate BEFORE TRUNCATE ON site_private.owner_qualification_intents
 EXECUTE FUNCTION site_private.reject_mutation();
RESET ROLE;
SET LOCAL ROLE ecv_s3_grant_writer;

CREATE FUNCTION site_api.reserve_owner_qualification_intent(event_action text,expected_event_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 project constant text:='makwjnbubmrmopjhzror';
 actor record;
 verified record;
 security record;
 gate record;
 prior uuid;
 auth_claims jsonb;
 renewal jsonb;
 event_parts jsonb;
 login_at bigint;
 issued_at bigint;
 grant_scope uuid;
 grant_expiry bigint;
 selected_key text;
 key_end bigint;
 now_at timestamptz;
 starts bigint;
 deadline bigint;
 reserved uuid;
BEGIN
 IF coalesce(event_action,'') NOT IN ('issue','renew') OR coalesce(expected_event_key,'') !~ '^[a-f0-9]{64}$'
 THEN RAISE invalid_parameter_value; END IF;
 PERFORM site_private.lock_proof_configuration();
 SELECT * INTO STRICT actor FROM site_private.business_identity();
 SELECT s.security_epoch,s.business_enabled,s.security_hold,s.hold_reason INTO STRICT security
 FROM site_private.user_security_state s WHERE s.auth_user_id=actor.uid FOR UPDATE;
 SELECT * INTO STRICT verified FROM site_private.business_identity();
 IF (actor.uid,actor.sid) IS DISTINCT FROM (verified.uid,verified.sid) OR NOT security.business_enabled
   OR security.security_hold OR security.hold_reason<>'none' THEN RAISE insufficient_privilege; END IF;

 -- Existing intents remain queryable after the reservation gate is shut. Only
 -- the transaction that creates the row receives a signing window.
 SELECT i.proof_id INTO prior FROM site_private.owner_qualification_intents i
 WHERE (i.event_key,i.actor_uid,i.actor_sid,i.action,i.epoch)=
   (expected_event_key,actor.uid,actor.sid,event_action,security.security_epoch);
 IF FOUND THEN RETURN jsonb_build_object('state','existing','proofId',prior); END IF;

 SELECT intents_enabled,issuing_key_id INTO STRICT gate FROM site_private.owner_qualification_runtime WHERE singleton FOR SHARE;
 IF NOT gate.intents_enabled THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_INTENT_CLOSED' USING ERRCODE='PT503'; END IF;
 auth_claims:=current_setting('request.jwt.claims',true)::jsonb;
 IF auth_claims ? 'client_id' THEN RAISE insufficient_privilege; END IF;
 now_at:=clock_timestamp();
 starts:=floor(extract(epoch FROM now_at))::bigint;

 IF event_action='issue' THEN
   IF jsonb_typeof(auth_claims->'iat') IS DISTINCT FROM 'number'
      OR coalesce(auth_claims->>'iat','') !~ '^[0-9]{1,12}$'
      OR EXISTS(SELECT FROM jsonb_array_elements(auth_claims->'amr') a
          WHERE a->>'method'='token_refresh' OR a->>'method'='password' AND
           (jsonb_typeof(a->'timestamp') IS DISTINCT FROM 'number' OR coalesce(a->>'timestamp','') !~ '^[0-9]{1,12}$'))
   THEN RAISE insufficient_privilege; END IF;
   issued_at:=(auth_claims->>'iat')::bigint;
   SELECT max((a->>'timestamp')::bigint) INTO login_at
    FROM jsonb_array_elements(auth_claims->'amr') a WHERE a->>'method'='password';
   IF login_at IS NULL OR NOT (starts-60<=login_at AND login_at<=issued_at AND issued_at<=starts)
      OR EXISTS(SELECT FROM site_private.business_session_grants g
        WHERE (g.auth_user_id,g.auth_session_id)=(actor.uid,actor.sid))
   THEN RAISE insufficient_privilege; END IF;
   event_parts:=jsonb_build_array('owner-qualification-v1',project,'login',actor.uid,actor.sid,login_at);
   selected_key:=gate.issuing_key_id;
 ELSE
   renewal:=site_api.read_owner_renewal_context();
   IF renewal->>'state' IS DISTINCT FROM 'due' OR renewal->>'uid' IS DISTINCT FROM actor.uid::text
      OR renewal->>'sessionId' IS DISTINCT FROM actor.sid::text
      OR renewal->>'epoch' IS DISTINCT FROM security.security_epoch::text THEN RAISE insufficient_privilege; END IF;
   grant_scope:=(renewal->>'grantId')::uuid;
   grant_expiry:=(renewal->>'expiresAt')::bigint;
   selected_key:=renewal->>'keyId';
   event_parts:=jsonb_build_array('owner-qualification-v1',project,'refresh',actor.uid,actor.sid,grant_scope,grant_expiry);
 END IF;

 -- These array components are fixed ASCII labels, UUIDs and integers.
 IF encode(sha256(convert_to(replace(event_parts::text,', ',','),'UTF8')),'hex')<>expected_event_key
 THEN RAISE insufficient_privilege; END IF;
 SELECT floor(extract(epoch FROM verify_until))::bigint INTO STRICT key_end
  FROM site_private.proof_generations
  WHERE key_id=selected_key AND revoked_at IS NULL AND not_before<=now_at AND sign_until>now_at;
 deadline:=least(starts+60,key_end,(auth_claims->>'exp')::bigint,grant_expiry/1000);
 IF deadline<=starts THEN RAISE insufficient_privilege; END IF;
 INSERT INTO site_private.owner_qualification_intents(event_key,actor_uid,actor_sid,action,epoch,key_id,
  grant_id,grant_expiry_ms,valid_from,expires_at)
 VALUES(expected_event_key,actor.uid,actor.sid,event_action,security.security_epoch,selected_key,
  grant_scope,grant_expiry,starts,deadline) RETURNING proof_id INTO reserved;
 RETURN jsonb_build_object('state','claimed','proofId',reserved,'uid',actor.uid,'sessionId',actor.sid,
  'epoch',security.security_epoch::text,'keyId',selected_key,'validFrom',starts,'expiresAt',deadline);
EXCEPTION
 WHEN unique_violation THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_INTENT_ALREADY_RESERVED' USING ERRCODE='PT409';
 WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END;
$fn$;
REVOKE ALL ON FUNCTION site_api.reserve_owner_qualification_intent(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_s3_grant_writer;
RESET ROLE;
DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_qualification_runtime
      WHERE singleton AND NOT intents_enabled AND issuing_key_id IS NULL)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid='site_api.reserve_owner_qualification_intent(text,text)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_QUALIFICATION_INTENT_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_s3_grant_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
