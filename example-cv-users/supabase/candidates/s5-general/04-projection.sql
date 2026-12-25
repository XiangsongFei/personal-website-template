-- Closed read path only. This migration never enables publication, creates
-- a login, grants anonymous RPC execution, or changes a domain's status.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='2s';
SET LOCAL createrole_self_grant='';
DO $guard$
BEGIN
 IF session_user<>current_user OR current_user<>'postgres' OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'closed-site-projection'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR to_regrole('ecv_s5_projection') IS NOT NULL
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND NOT visitor_enabled AND NOT publish_enabled)
    OR EXISTS(SELECT FROM cv_product_private.s5_events)
    OR has_table_privilege('ecv_product_writer','cv_product_private.s5_events','INSERT')
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR (SELECT count(*) FROM pg_class WHERE relkind='r' AND relnamespace='cv_product_private'::regnamespace
        AND relname IN ('s5_domains','s5_addresses','s5_events','s5_policy','s5_suspended')
        AND relrowsecurity AND relforcerowsecurity)<>5
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
END $guard$;
CREATE ROLE ecv_s5_projection NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT ecv_s5_projection TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA cv_product_private TO ecv_s5_projection;
GRANT USAGE,CREATE ON SCHEMA cv_s5_gate TO ecv_s5_projection;
GRANT SELECT(singleton,visitor_enabled) ON cv_product_private.s5_policy TO ecv_s5_projection;
CREATE POLICY viewer_control ON cv_product_private.s5_policy FOR SELECT TO ecv_s5_projection USING(singleton);
-- Check suspensions without giving the projection role access to user IDs.
CREATE FUNCTION cv_s5_gate.listed(target uuid,label text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_product_private.s5_domains d
   WHERE d.site_id=target AND d.slug=label AND d.state='verified'
    AND NOT EXISTS(SELECT FROM cv_product_private.s5_suspended b WHERE b.owner_id=d.owner_id))
$$;
REVOKE ALL ON FUNCTION cv_s5_gate.listed(uuid,text) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_writer;
GRANT EXECUTE ON FUNCTION cv_s5_gate.listed(uuid,text) TO ecv_s5_projection;
GRANT SELECT(site_id,slug,publication_revision) ON cv_product_private.s5_addresses TO ecv_s5_projection;
CREATE POLICY viewer_address ON cv_product_private.s5_addresses FOR SELECT TO ecv_s5_projection USING(
  EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND visitor_enabled) AND cv_s5_gate.listed(site_id,slug));
GRANT SELECT(site_id,publication_revision,snapshot_id,snapshot) ON cv_product_private.s5_events TO ecv_s5_projection;
CREATE POLICY viewer_current ON cv_product_private.s5_events FOR SELECT TO ecv_s5_projection USING(
  snapshot_id IS NOT NULL AND EXISTS(SELECT FROM cv_product_private.s5_addresses a
    WHERE (a.site_id,a.publication_revision)=(s5_events.site_id,s5_events.publication_revision)));
SET LOCAL ROLE ecv_s5_projection;
CREATE FUNCTION cv_s5_gate.current_site(label text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $current$
DECLARE published jsonb;
BEGIN
 IF label IS NULL OR label COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' OR label LIKE 'xn--%'
 THEN RAISE SQLSTATE 'PT404'; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 SELECT jsonb_build_object('origin','https://'||a.slug||'.sites.example-cv.com','siteId',e.site_id,'snapshotId',e.snapshot_id,
     'publicationRevision',e.publication_revision,'snapshot',e.snapshot,'references','[]'::jsonb)
 INTO published FROM cv_product_private.s5_addresses a JOIN cv_product_private.s5_events e USING(site_id,publication_revision)
 WHERE a.slug=label AND e.snapshot_id IS NOT NULL;
 IF published IS NULL THEN RAISE SQLSTATE 'PT404'; END IF;
 RETURN published;
END $current$;
REVOKE ALL ON FUNCTION cv_s5_gate.current_site(text) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_writer;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_s5_gate FROM ecv_s5_projection;
REVOKE ecv_s5_projection FROM postgres GRANTED BY postgres RESTRICT;
DO $closed$
BEGIN
 IF pg_has_role('postgres','ecv_s5_projection','SET') OR pg_has_role('postgres','ecv_s5_projection','USAGE')
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','authenticator','service_role')
       AND (pg_has_role(oid,'ecv_s5_projection','SET') OR pg_has_role(oid,'ecv_s5_projection','USAGE')
        OR has_function_privilege(oid,'cv_s5_gate.current_site(text)','EXECUTE')
        OR has_function_privilege(oid,'cv_s5_gate.listed(uuid,text)','EXECUTE')))
    OR EXISTS(SELECT FROM pg_class WHERE relkind='r' AND relnamespace IN
        ('auth'::regnamespace,'cv_product_private'::regnamespace,'cv_product_gate'::regnamespace,'cv_v41_files'::regnamespace)
        AND relname NOT IN ('s5_policy','s5_addresses','s5_events')
        AND has_any_column_privilege('ecv_s5_projection',oid,'SELECT,INSERT,UPDATE,REFERENCES'))
    OR has_column_privilege('ecv_s5_projection','cv_product_private.s5_events','owner_id','SELECT')
    OR has_function_privilege('ecv_s5_projection','cv_product_api.s5_release(uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('ecv_s5_projection','public.ecv_s5_owner_v1(text,text)','EXECUTE')
 THEN RAISE insufficient_privilege; END IF;
END $closed$;
COMMIT;
