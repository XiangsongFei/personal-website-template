-- Archive exactly one stopped predecessor before P2. No body, password,
-- credential or signing slot is copied. The live singleton remains disabled.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $verify$
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'isolated-p2-checkpoint'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled
        AND project_ref=current_setting('ecv.s5_project',true)
        AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'
        AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
        AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.s5_actor_sha256',true))
    OR to_regclass('cv_s5_gate.p2_checkpoint') IS NOT NULL
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,5);
 PERFORM pg_advisory_xact_lock(3303,55);
 IF EXISTS(SELECT FROM cv_product_gate.signing_key)
    OR EXISTS(SELECT FROM cv_product_private.sessions WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM auth.sessions)
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM cv_s5_gate.pilot p CROSS JOIN cv_product_private.s5_runtime w
        WHERE p.singleton AND NOT p.enabled AND w.singleton AND NOT w.enabled AND w.closes_at IS NULL
          AND p.starts_at<=w.opened_at AND w.opened_at<p.ends_at
          AND w.seal_a=sha256(uuid_send(p.uid_a)||uuid_send(w.site_a))
          AND w.seal_b=sha256(uuid_send(p.uid_b)||uuid_send(w.site_b))
          AND (SELECT count(*) FROM auth.users u WHERE u.id IN(p.uid_a,p.uid_b)
               AND u.banned_until>clock_timestamp())=2 FOR UPDATE OF p,w)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_request','ecv_product_writer','ecv_s5_public_reader')
       AND (pg_has_role(current_user,oid,'SET') OR pg_has_role(current_user,oid,'USAGE')))
 THEN RAISE insufficient_privilege; END IF;
END $verify$;
CREATE TABLE cv_s5_gate.p2_checkpoint(
 singleton boolean PRIMARY KEY CHECK(singleton),
 archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 previous_pair cv_s5_gate.pilot NOT NULL,
 previous_window cv_product_private.s5_runtime NOT NULL
);
ALTER TABLE cv_s5_gate.p2_checkpoint ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_s5_gate.p2_checkpoint FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_s5_gate.p2_checkpoint FROM PUBLIC,anon,authenticated,authenticator,service_role,
 ecv_product_api,ecv_product_request,ecv_product_writer,ecv_s5_public_reader;
CREATE POLICY seal_initial ON cv_s5_gate.p2_checkpoint FOR INSERT TO postgres WITH CHECK(singleton);
CREATE POLICY inspect_checkpoint ON cv_s5_gate.p2_checkpoint FOR SELECT TO postgres USING(singleton);
INSERT INTO cv_s5_gate.p2_checkpoint(singleton,previous_pair,previous_window)
 SELECT true,p,w FROM cv_s5_gate.pilot p CROSS JOIN cv_product_private.s5_runtime w WHERE p.singleton AND w.singleton;
DO $closed$
BEGIN
 IF (SELECT count(*) FROM cv_s5_gate.p2_checkpoint)<>1
  OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role',
      'ecv_product_api','ecv_product_request','ecv_product_writer','ecv_s5_public_reader')
      AND has_any_column_privilege(oid,'cv_s5_gate.p2_checkpoint','SELECT,INSERT,UPDATE,REFERENCES'))
 THEN RAISE insufficient_privilege; END IF;
END $closed$;
COMMIT;
