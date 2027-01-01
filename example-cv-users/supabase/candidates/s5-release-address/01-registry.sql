-- P3481. A personal path only. Never enable a workspace or scan old names.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
SELECT pg_advisory_xact_lock(3303,55);
-- @preflight

-- Per-site opt-in. Recovery must rotate the external epoch before readmission.
CREATE TABLE cv_product_private.s5_release_scope(
 site_id uuid PRIMARY KEY, epoch uuid NOT NULL, enabled boolean NOT NULL DEFAULT false,
 protected boolean NOT NULL DEFAULT false, disputed boolean NOT NULL DEFAULT false
);
CREATE TABLE cv_product_private.s5_release_log(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id uuid NOT NULL, site_id uuid NOT NULL, slug text COLLATE "C" NOT NULL,
 request_id uuid NOT NULL, actor_sid uuid, epoch uuid NOT NULL, expected text NOT NULL,
 op text NOT NULL CHECK(op IN ('release','cancel','reclaim','freeze')),
 revision bigint NOT NULL CHECK(revision>=0), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz, UNIQUE(owner_id,request_id),
 CHECK((op='release')=(expires_at IS NOT NULL))
);
CREATE INDEX s5_release_by_site ON cv_product_private.s5_release_log(site_id,seq DESC);
DO $policies$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['s5_release_scope','s5_release_log'] LOOP
  EXECUTE format('ALTER TABLE cv_product_private.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE cv_product_private.%I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON cv_product_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request,ecv_product_writer,ecv_s5_projection',tab);
  EXECUTE format('CREATE POLICY operator ON cv_product_private.%I TO postgres USING(true) WITH CHECK(true)',tab);
  EXECUTE format('GRANT SELECT ON cv_product_private.%I TO ecv_product_writer',tab);
 END LOOP;
END $policies$;
CREATE POLICY own_scope ON cv_product_private.s5_release_scope FOR SELECT TO ecv_product_writer
 USING(EXISTS(SELECT FROM cv_product_private.workspaces w WHERE w.site_id=s5_release_scope.site_id
   AND w.owner_id=(SELECT cv_product_private.actor(false))));
CREATE POLICY own_log ON cv_product_private.s5_release_log FOR SELECT TO ecv_product_writer
 USING(owner_id=(SELECT cv_product_private.actor(false)));
CREATE POLICY append_log ON cv_product_private.s5_release_log FOR INSERT TO ecv_product_writer
 WITH CHECK(op IN ('release','cancel') AND owner_id=(SELECT cv_product_private.actor(false))
  AND actor_sid=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid
  AND session_user='authenticator' AND current_setting('role',true)='authenticated'
  AND current_setting('request.method',true)='POST'
  AND EXISTS(SELECT FROM cv_product_private.s5_domains d WHERE d.site_id=s5_release_log.site_id
   AND d.owner_id=s5_release_log.owner_id AND d.slug=s5_release_log.slug AND d.state='reserved'));
GRANT INSERT(owner_id,site_id,slug,request_id,actor_sid,epoch,expected,op,revision,expires_at)
 ON cv_product_private.s5_release_log TO ecv_product_writer;
-- A pending release remains reserved even if its workspace is later removed.
CREATE OR REPLACE FUNCTION cv_product_private.s5_slug_exists(candidate text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path='' AS $$
 SELECT candidate COLLATE "C" IN ('xiangsongfei','ops','company') OR EXISTS(
   SELECT FROM cv_product_private.s5_domains WHERE slug=candidate)
   OR EXISTS(SELECT FROM cv_product_private.s5_address_changes WHERE old_slug=candidate)
   OR EXISTS(SELECT FROM cv_product_private.s5_release_log l WHERE l.slug=candidate AND l.op IN ('release','freeze')
    AND NOT EXISTS(SELECT FROM cv_product_private.s5_release_log newer WHERE newer.site_id=l.site_id AND newer.seq>l.seq))
$$;
-- Only the installer can detach a withdrawn pointer. The immutable event chain
-- survives and is reattached (still withdrawn) to this same site on reservation.
CREATE POLICY reclaim_pointer ON cv_product_private.s5_addresses FOR DELETE TO postgres USING(true);
CREATE POLICY reattach_pointer ON cv_product_private.s5_addresses FOR INSERT TO postgres WITH CHECK(true);
CREATE FUNCTION cv_product_private.s5_reattach_withdrawn() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE previous cv_product_private.s5_events%ROWTYPE;
BEGIN
 SELECT * INTO previous FROM cv_product_private.s5_events e
  WHERE e.site_id=NEW.site_id AND e.owner_id=NEW.owner_id ORDER BY publication_revision DESC LIMIT 1;
 IF FOUND THEN
  IF previous.snapshot_id IS NOT NULL OR
   (SELECT l.op FROM cv_product_private.s5_release_log l WHERE l.site_id=NEW.site_id ORDER BY seq DESC LIMIT 1)
    IS DISTINCT FROM 'reclaim' THEN RAISE insufficient_privilege; END IF;
  INSERT INTO cv_product_private.s5_addresses(owner_id,site_id,slug,publication_revision,route_state)
   VALUES(NEW.owner_id,NEW.site_id,NEW.slug,previous.publication_revision,'reserved');
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION cv_product_private.s5_reattach_withdrawn() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER s5_after_reclaim AFTER INSERT ON cv_product_private.s5_domains
 FOR EACH ROW EXECUTE FUNCTION cv_product_private.s5_reattach_withdrawn();

-- @review

GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
-- @operation
-- @history
-- @release
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $seal$
BEGIN
 IF EXISTS(SELECT FROM cv_product_private.s5_release_scope)
   OR pg_has_role('postgres','ecv_product_writer','SET')
   OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
   OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
   OR has_table_privilege('ecv_product_writer','cv_product_private.s5_release_log','UPDATE,DELETE,TRUNCATE')
   OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api','ecv_product_request','ecv_s5_projection']) r
      WHERE has_any_column_privilege(r,'cv_product_private.s5_release_log','SELECT,INSERT,UPDATE,REFERENCES')
        OR has_function_privilege(r,'cv_product_private.s5_address_lifecycle(uuid,text,jsonb)','EXECUTE'))
 THEN RAISE insufficient_privilege; END IF;
END $seal$;
COMMIT;
