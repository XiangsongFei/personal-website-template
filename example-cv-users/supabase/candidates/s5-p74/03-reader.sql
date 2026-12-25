-- Install after the publishing migration, with both public switches off.
-- The public entry accepts only short-lived signatures from the un-routed
-- reader. An anonymous session cannot execute the projection directly.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='18s';
SET LOCAL createrole_self_grant='';
DO $guard$
BEGIN
 IF current_user<>session_user OR current_user<>'postgres' OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'signed-read-v1-closed'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
         AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled
         AND NOT publish_enabled AND NOT visitor_enabled AND NOT path_ready)
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM cv_product_private.s5_events) OR EXISTS(SELECT FROM cv_product_private.s5_addresses)
    OR to_regrole('ecv_s5_read_auth') IS NOT NULL OR to_regclass('cv_s5_gate.reader_key') IS NOT NULL
    OR to_regprocedure('public.ecv_s5_visit_v1(text,text)') IS NOT NULL
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.current_site(text)'::regprocedure
        AND proowner='ecv_s5_projection'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='dbe7efdabae4ce39c8dcae4a9b8ac27c4ad68c459cad2e50e48f873fa5c686ed')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.listed(uuid,text)'::regprocedure
        AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='7b9ece4467ed9a4f5b984b949d08b35e2c43e3e62452b9e97587fdf732b5607b')
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_s5_projection'::regrole AND member=current_user::regrole
       AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,'ecv_s5_projection','SET') OR pg_has_role(current_user,'ecv_s5_projection','USAGE')
    OR has_schema_privilege('ecv_s5_projection','cv_s5_gate','CREATE')
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
END $guard$;

CREATE ROLE ecv_s5_read_auth NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT ecv_s5_projection,ecv_s5_read_auth TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
CREATE TABLE cv_s5_gate.reader_key(
 singleton boolean PRIMARY KEY CHECK(singleton),secret text NOT NULL CHECK(secret ~ '^[a-f0-9]{64}$'));
ALTER TABLE cv_s5_gate.reader_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_s5_gate.reader_key FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_s5_gate.reader_key FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_s5_projection,ecv_product_writer,ecv_product_request;
CREATE POLICY signer ON cv_s5_gate.reader_key TO postgres USING(singleton) WITH CHECK(singleton);
CREATE POLICY verify ON cv_s5_gate.reader_key FOR SELECT TO ecv_s5_read_auth USING(singleton);
GRANT USAGE ON SCHEMA extensions,cv_s5_gate TO ecv_s5_read_auth;
GRANT SELECT ON cv_s5_gate.reader_key TO ecv_s5_read_auth;

-- The route frozen in the published pointer must still match the verified
-- mapping. Never switch an already approved address on a DNS state change.
CREATE FUNCTION cv_s5_gate.is_current_route(target uuid,label text,route text,revision bigint)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_product_private.s5_domains d CROSS JOIN cv_product_private.s5_policy p
   WHERE p.singleton AND p.visitor_enabled AND d.site_id=target AND d.slug=label AND d.state=route
    AND (route='verified' OR route='reserved' AND p.path_ready)
    AND EXISTS(SELECT FROM cv_product_private.s5_confirmations c
        WHERE c.site_id=d.site_id AND c.owner_id=d.owner_id AND c.slug=d.slug
          AND c.publication_revision=revision AND c.route_state=route
          AND c.version_id IS NOT NULL AND c.snapshot_id IS NOT NULL
          AND c.confirmation->'accept'='true'::jsonb AND c.confirmation->>'notice'='public-link-noindex-v1')
    AND NOT EXISTS(SELECT FROM cv_product_private.s5_suspended b WHERE b.owner_id=d.owner_id)
    AND NOT EXISTS(SELECT FROM cv_product_private.s5_site_stops b WHERE b.site_id=d.site_id))
$$;
REVOKE ALL ON FUNCTION cv_s5_gate.is_current_route(uuid,text,text,bigint) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_writer;
GRANT EXECUTE ON FUNCTION cv_s5_gate.is_current_route(uuid,text,text,bigint) TO ecv_s5_projection;
ALTER POLICY viewer_address ON cv_product_private.s5_addresses USING(
  EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND visitor_enabled)
  AND cv_s5_gate.is_current_route(site_id,slug,route_state,publication_revision));
REVOKE EXECUTE ON FUNCTION cv_s5_gate.listed(uuid,text) FROM ecv_s5_projection;
GRANT CREATE ON SCHEMA cv_s5_gate TO ecv_s5_projection;
SET LOCAL ROLE ecv_s5_projection;
CREATE OR REPLACE FUNCTION cv_s5_gate.current_site(label text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $current$
DECLARE published jsonb;
BEGIN
 IF label IS NULL OR label COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' OR label LIKE 'xn--%'
 THEN RAISE SQLSTATE 'PT404'; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 SELECT jsonb_build_object('origin',CASE a.route_state WHEN 'verified' THEN 'https://'||a.slug||'.sites.example-cv.com'
     WHEN 'reserved' THEN 'https://sites.example-cv.com/'||a.slug END,
     'siteId',e.site_id,'snapshotId',e.snapshot_id,'publicationRevision',e.publication_revision,
     'snapshot',e.snapshot,'references','[]'::jsonb)
 INTO published FROM cv_product_private.s5_addresses a JOIN cv_product_private.s5_events e USING(site_id,publication_revision)
 WHERE a.slug=label AND e.snapshot_id IS NOT NULL;
 IF published IS NULL THEN RAISE SQLSTATE 'PT404'; END IF;
 RETURN published;
END $current$;
GRANT EXECUTE ON FUNCTION cv_s5_gate.current_site(text) TO ecv_s5_read_auth;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_s5_gate FROM ecv_s5_projection;

GRANT CREATE ON SCHEMA public TO ecv_s5_read_auth;
SET LOCAL ROLE ecv_s5_read_auth;
CREATE FUNCTION public.ecv_s5_visit_v1(payload text,proof text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' SET lock_timeout='900ms' SET statement_timeout='3s' AS $read$
DECLARE
 expected bytea;
 msg jsonb;
 label text;
 address text;
 snapshot jsonb;
BEGIN
 IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'anon'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
    OR current_setting('transaction_isolation')<>'read committed'
    OR payload IS NULL OR octet_length(payload)>512 OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$'
    OR payload IS NOT JSON OBJECT WITH UNIQUE KEYS THEN RAISE insufficient_privilege; END IF;
 SELECT extensions.hmac(convert_to(payload,'UTF8'),convert_to(secret,'UTF8'),'sha256')
   INTO expected FROM cv_s5_gate.reader_key WHERE singleton;
 IF expected IS NULL OR sha256(expected) IS DISTINCT FROM sha256(decode(proof,'hex'))
 THEN RAISE insufficient_privilege; END IF;
 msg:=payload::jsonb;label:=msg->>'label';address:=msg->>'origin';
 IF msg-ARRAY['label','origin','at','nonce','aud']<>'{}'::jsonb OR msg->>'aud' IS DISTINCT FROM 'site-reader-v1'
    OR jsonb_typeof(msg->'label') IS DISTINCT FROM 'string' OR jsonb_typeof(msg->'origin') IS DISTINCT FROM 'string'
    OR jsonb_typeof(msg->'at') IS DISTINCT FROM 'number' OR msg->>'at' !~ '^[0-9]{10}$'
    OR coalesce(msg->>'nonce','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR label COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' OR label LIKE 'xn--%'
    OR address NOT IN ('https://'||label||'.sites.example-cv.com','https://sites.example-cv.com/'||label)
    OR (msg->>'at')::bigint NOT BETWEEN extract(epoch FROM clock_timestamp())-15 AND extract(epoch FROM clock_timestamp())+4
 THEN RAISE insufficient_privilege; END IF;
 -- A retry can only re-read current visibility. No nonce or user-controlled
 -- payload is persisted, and an old publication is never addressable.
 snapshot:=cv_s5_gate.current_site(label);
 IF snapshot->>'origin' IS DISTINCT FROM address OR octet_length(snapshot::text)>2000000
    OR (msg->>'at')::bigint<extract(epoch FROM clock_timestamp())-15 THEN RAISE SQLSTATE 'PT404'; END IF;
 RETURN snapshot;
END $read$;
REVOKE ALL ON FUNCTION public.ecv_s5_visit_v1(text,text) FROM PUBLIC,authenticated,authenticator,service_role,ecv_product_request,ecv_product_writer;
GRANT EXECUTE ON FUNCTION public.ecv_s5_visit_v1(text,text) TO anon;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM ecv_s5_read_auth;
REVOKE ecv_s5_projection,ecv_s5_read_auth FROM postgres GRANTED BY postgres RESTRICT;
DO $seal$
BEGIN
 IF NOT has_function_privilege('anon','public.ecv_s5_visit_v1(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.ecv_s5_visit_v1(text,text)','EXECUTE')
    OR has_schema_privilege('ecv_s5_read_auth','public','CREATE')
    OR has_function_privilege('ecv_s5_read_auth','public.ecv_s5_owner_v1(text,text)','EXECUTE')
    OR EXISTS(SELECT FROM pg_class c WHERE c.relkind='r' AND c.relnamespace IN ('auth'::regnamespace,
        'cv_product_private'::regnamespace,'cv_product_gate'::regnamespace,'cv_v41_files'::regnamespace)
      AND has_any_column_privilege('ecv_s5_read_auth',c.oid,'SELECT,UPDATE,INSERT,REFERENCES'))
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) u(name)
       WHERE has_any_column_privilege(u.name,'cv_s5_gate.reader_key','SELECT,UPDATE,INSERT,REFERENCES')
          OR has_function_privilege(u.name,'cv_s5_gate.current_site(text)','EXECUTE'))
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_s5_projection','ecv_s5_read_auth')
       AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication
          OR pg_has_role(current_user,oid,'SET') OR pg_has_role(current_user,oid,'USAGE')))
 THEN RAISE insufficient_privilege; END IF;
END $seal$;
COMMIT;
