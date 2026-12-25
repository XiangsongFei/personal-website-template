-- Test predecessor for the managed signing gateway. Only a freshly provisioned
-- socket-only PostgreSQL cluster may use this file. No credentials are seeded.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
DO $local$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'ecv_s49_r02'
    OR current_setting('server_version_num')<>'170012' OR current_setting('listen_addresses')<>''
    OR inet_server_addr() IS NOT NULL OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'local-text-only'
    OR to_regclass('cv_product_private.s5_test_sessions') IS NULL
    OR to_regnamespace('cv_product_gate') IS NOT NULL OR to_regnamespace('site_private') IS NOT NULL
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticator' AND rolcanlogin AND NOT rolinherit
       AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole)
    OR NOT pg_has_role('authenticator','anon','SET') OR NOT pg_has_role('authenticator','authenticated','SET')
 THEN RAISE EXCEPTION 'S5_EMPTY_SOCKET_FIXTURE_REQUIRED'; END IF;
END
$local$;

CREATE SCHEMA site_private;
REVOKE ALL ON SCHEMA site_private FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TABLE site_private.business_runtime(
 singleton boolean PRIMARY KEY CHECK(singleton),project_ref text NOT NULL,auth_issuer text NOT NULL
);
INSERT INTO site_private.business_runtime VALUES(true,'isolated-users','https://users.auth.example.invalid/auth/v1');
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO ecv_product_request;
GRANT CONNECT ON DATABASE ecv_s49_r02 TO authenticator;
GRANT USAGE ON SCHEMA public TO anon,authenticated;

-- Match the private signing-key ACL and nonce lease in admin-session/managed.sql.
CREATE SCHEMA cv_product_gate;
REVOKE ALL ON SCHEMA cv_product_gate FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TABLE cv_product_gate.signing_key(
 singleton boolean PRIMARY KEY CHECK(singleton),
 secret text NOT NULL CHECK(secret ~ '^[0-9a-f]{64}$')
);
CREATE TABLE cv_product_gate.seen(nonce uuid PRIMARY KEY,expires_at timestamptz NOT NULL);
CREATE INDEX ON cv_product_gate.seen(expires_at);
ALTER TABLE cv_product_gate.signing_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_gate.signing_key FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_product_gate.seen ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_gate.seen FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA cv_product_gate FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA cv_product_gate TO ecv_product_request;
GRANT SELECT ON cv_product_gate.signing_key TO ecv_product_request;
GRANT SELECT,INSERT,DELETE ON cv_product_gate.seen TO ecv_product_request;
CREATE POLICY key_lookup ON cv_product_gate.signing_key FOR SELECT TO ecv_product_request USING(singleton);
CREATE POLICY nonce_window ON cv_product_gate.seen TO ecv_product_request USING(true) WITH CHECK(true);
COMMIT;
