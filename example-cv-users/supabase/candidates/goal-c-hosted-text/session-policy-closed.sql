BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
DO $guard$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton
      AND project_ref='__GOAL_C_PROJECT_REF__' AND NOT enabled AND NOT proof_verifier_ready)
 THEN RAISE EXCEPTION 'HOSTED_TEST_SCOPE'; END IF;
END $guard$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
CREATE TABLE site_private.hosted_session_timebox(
  singleton boolean PRIMARY KEY CHECK(singleton),
  project_ref text NOT NULL CHECK(project_ref='__GOAL_C_PROJECT_REF__'),
  seconds int NOT NULL CHECK(seconds IN (0,300)),
  verified_until timestamptz,
  CHECK((seconds=0 AND verified_until IS NULL) OR (seconds>0 AND verified_until IS NOT NULL AND isfinite(verified_until)))
);
REVOKE ALL ON site_private.hosted_session_timebox FROM PUBLIC, anon, authenticated, authenticator, service_role;
INSERT INTO site_private.hosted_session_timebox VALUES(true,'__GOAL_C_PROJECT_REF__',300,clock_timestamp()-interval '1 second');
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
