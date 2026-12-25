-- Candidate only. Empty means closed. No public RPC, new grants or shared runtime changes.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='5s';
DO $$
BEGIN
 IF current_user <> 'postgres' OR session_user<>current_user OR NOT EXISTS(
 SELECT FROM cv_product_private.runtime WHERE singleton AND enabled AND
 ((project_ref='makwjnbubmrmopjhzror' AND current_database()='postgres'
 AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1'
 AND EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl))
 OR (project_ref='isolated-users' AND current_database()='ecv_s49_r02'
 AND inet_server_addr() IS NULL AND current_setting('listen_addresses')='')))
 THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE TABLE cv_product_private.s5_private_admission(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 owner_id uuid NOT NULL, site_id uuid NOT NULL,
 hostname text NOT NULL CHECK(hostname COLLATE "C"='xiangsongfei.sites.example-cv.com'),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND ends_at>starts_at AND ends_at<=starts_at+interval '1 hour')
);
ALTER TABLE cv_product_private.s5_private_admission ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.s5_private_admission FORCE ROW LEVEL SECURITY;
CREATE POLICY installer ON cv_product_private.s5_private_admission TO postgres USING(true) WITH CHECK(true);
REVOKE ALL ON cv_product_private.s5_private_admission FROM PUBLIC,anon,authenticated,service_role;
-- Internal predicate only. Caller must verify actor, password AMR and session before use.
CREATE FUNCTION cv_product_private.s5_private_allowed(actor_id uuid,target_id uuid,host_name text,password_at timestamptz)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_product_private.s5_private_admission a
 JOIN cv_product_private.workspaces w USING(owner_id,site_id)
 WHERE a.owner_id=actor_id AND a.site_id=target_id AND a.hostname COLLATE "C"=host_name
 AND password_at>=a.starts_at AND password_at<=clock_timestamp() AND clock_timestamp()<a.ends_at)
$$;
REVOKE ALL ON FUNCTION cv_product_private.s5_private_allowed(uuid,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
