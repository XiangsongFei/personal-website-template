-- Synthetic predecessor only. Install on a fresh socket-only S5 Docker cluster.
-- No production migration is rewritten or run. This file never goes to Hosted.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012' OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR to_regnamespace('cv_product_private') IS NOT NULL
 THEN RAISE insufficient_privilege; END IF;
END $guard$;
CREATE ROLE s5_gateway LOGIN NOINHERIT;
CREATE ROLE s5_visitor LOGIN NOINHERIT;
CREATE ROLE s5_identity LOGIN NOINHERIT;
CREATE ROLE ecv_product_writer NOLOGIN NOINHERIT;
CREATE ROLE ecv_product_request NOLOGIN NOINHERIT;
CREATE ROLE ecv_product_api NOLOGIN NOINHERIT;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE authenticator LOGIN NOINHERIT;
GRANT authenticated,anon TO authenticator;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA cv_product_private;
CREATE SCHEMA cv_product_api;
REVOKE ALL ON SCHEMA cv_product_private,cv_product_api FROM PUBLIC;
GRANT USAGE ON SCHEMA cv_product_private TO ecv_product_writer,s5_identity;
GRANT USAGE ON SCHEMA cv_product_api TO ecv_product_request,ecv_product_writer,s5_gateway,s5_visitor;
CREATE TABLE cv_product_private.accounts(uid uuid PRIMARY KEY);
CREATE TABLE cv_product_private.s5_test_sessions(
 sid uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES cv_product_private.accounts(uid),
 enabled boolean NOT NULL
);
CREATE FUNCTION cv_product_private.actor(enroll boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $actor$
DECLARE c jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb; u uuid; s uuid;
BEGIN
 u:=(c->>'sub')::uuid;
 s:=(c->>'session_id')::uuid;
 IF NOT (session_user='s5_gateway' OR (session_user='authenticator' AND current_setting('role',true)='authenticated'))
    OR current_setting('transaction_isolation')<>'read committed'
    OR c->>'role' IS DISTINCT FROM 'authenticated' OR c->>'is_anonymous'='true'
    OR (c ? 'exp' AND (c->>'exp')::bigint<=extract(epoch FROM clock_timestamp()))
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method' IN ('recovery','otp'))
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_test_sessions t
         WHERE t.sid=s AND t.owner_id=u AND t.enabled FOR SHARE)
 THEN RAISE insufficient_privilege; END IF;
 IF enroll THEN PERFORM pg_advisory_xact_lock(3304,hashtext(u::text)); END IF;
 RETURN u;
END $actor$;
REVOKE ALL ON FUNCTION cv_product_private.actor(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv_product_private.actor(boolean) TO ecv_product_writer;
CREATE TABLE cv_product_private.workspaces(
 owner_id uuid PRIMARY KEY REFERENCES cv_product_private.accounts(uid) ON DELETE CASCADE,
 site_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 UNIQUE(owner_id,site_id)
);
CREATE TABLE cv_product_private.revisions(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, section text NOT NULL CHECK(section IN
 ('introduction','profile','contact','links','site-text','education','experience','projects','skills','awards')),
 rev bigint NOT NULL CHECK(rev BETWEEN 1 AND 9007199254740991), content jsonb NOT NULL,
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor_sid uuid NOT NULL,
 fixture_action text, fixture_source bigint,
 CHECK ((fixture_action IS NULL AND fixture_source IS NULL) OR
        (fixture_action IS NOT NULL AND ((fixture_action='save' AND fixture_source IS NULL) OR
         (fixture_action='restore' AND fixture_source IS NOT NULL AND fixture_source BETWEEN 1 AND rev-1)))),
 PRIMARY KEY(owner_id,site_id,section,rev),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
CREATE TABLE cv_product_private.receipts(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, section text NOT NULL, request_id uuid NOT NULL,
 actor_sid uuid NOT NULL, digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 basis bigint NOT NULL CHECK(basis>=0), rev bigint NOT NULL,
 CHECK(rev=basis+1 OR (section='introduction' AND rev=basis)),
 PRIMARY KEY(owner_id,request_id),
 FOREIGN KEY(owner_id,site_id,section,rev) REFERENCES cv_product_private.revisions(owner_id,site_id,section,rev) ON DELETE CASCADE
);
-- Keep record ownership even after an entry disappears from the latest draft.
CREATE TABLE cv_product_private.record_owners(
 record_id uuid PRIMARY KEY, owner_id uuid NOT NULL, site_id uuid NOT NULL,
 section text NOT NULL, kind text NOT NULL,
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
DO $rls$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['workspaces','revisions','receipts','record_owners'] LOOP
   EXECUTE format('ALTER TABLE cv_product_private.%I ENABLE ROW LEVEL SECURITY',tab);
   EXECUTE format('ALTER TABLE cv_product_private.%I FORCE ROW LEVEL SECURITY',tab);
   EXECUTE format('REVOKE ALL ON cv_product_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api',tab);
   EXECUTE format('GRANT SELECT,INSERT ON cv_product_private.%I TO ecv_product_writer',tab);
   EXECUTE format('CREATE POLICY own ON cv_product_private.%I TO ecv_product_writer
     USING(owner_id=(SELECT cv_product_private.actor(false)))
     WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)))',tab);
 END LOOP;
END
$rls$;

CREATE FUNCTION cv_product_private.s5_test_session(uid uuid,sid uuid,enabled boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $test$
DECLARE target uuid;
BEGIN
 IF session_user<>'s5_identity' OR uid IS NULL OR sid IS NULL OR enabled IS NULL THEN RAISE insufficient_privilege; END IF;
 IF enabled THEN
   INSERT INTO cv_product_private.accounts VALUES(uid) ON CONFLICT DO NOTHING;
   INSERT INTO cv_product_private.workspaces(owner_id) VALUES(uid) ON CONFLICT DO NOTHING;
   INSERT INTO cv_product_private.s5_test_sessions VALUES(sid,uid,true) ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT FROM cv_product_private.s5_test_sessions t WHERE t.sid=$2 AND t.owner_id=$1 AND t.enabled)
     THEN RAISE insufficient_privilege; END IF;
 ELSE
   UPDATE cv_product_private.s5_test_sessions t SET enabled=false WHERE t.sid=$2 AND t.owner_id=$1;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 END IF;
 SELECT site_id INTO STRICT target FROM cv_product_private.workspaces w WHERE w.owner_id=$1;
 RETURN target;
END $test$;
REVOKE ALL ON FUNCTION cv_product_private.s5_test_session(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv_product_private.s5_test_session(uuid,uuid,boolean) TO s5_identity;
COMMIT;
