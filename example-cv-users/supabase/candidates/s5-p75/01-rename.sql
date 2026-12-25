-- Candidate only. Install under a separately approved change window.
-- Closed by default. Existing publication events, consent and snapshots are immutable.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
SELECT pg_advisory_xact_lock(3303,55);
-- @pins
DO $guard$
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR to_regclass('cv_product_private.s5_address_changes') IS NOT NULL
    OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='cv_product_private.s5_policy'::regclass AND attname='rename_enabled' AND NOT attisdropped)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure AND proowner='postgres'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.actor_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.dispatch(text,text)'::regprocedure AND proowner='ecv_product_request'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d808c7ad2008d97e9f33c6357eff3afebee035a0fac958678de756ae651f27b3')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_api.s5_release(uuid,text,jsonb)'::regprocedure AND proowner='ecv_product_writer'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.release_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.is_current_route(uuid,text,text,bigint)'::regprocedure AND proowner='postgres'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.route_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_slug_exists(text)'::regprocedure AND proowner='postgres'::regrole
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.slug_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_lock(uuid)'::regprocedure
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='efca0dfc6eeb90d0545555efb74096386d8847a8b9d501a181525b4e31b3e007')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_address(uuid,text,jsonb)'::regprocedure
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b2c8797c4d9e53a986df852866d5f42175711316801f52d5947679dc7e39f05e')
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_product_writer'::regrole AND member='postgres'::regrole
      AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,'ecv_product_writer','SET') OR pg_has_role(current_user,'ecv_product_writer','USAGE')
    OR EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_product_writer'
      AND (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE') OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR has_column_privilege('ecv_product_writer','cv_product_private.s5_domains','slug','UPDATE')
    OR has_column_privilege('ecv_product_writer','cv_product_private.s5_addresses','slug','UPDATE')
    OR EXISTS(SELECT FROM pg_class WHERE oid IN ('cv_product_private.s5_domains'::regclass,'cv_product_private.s5_addresses'::regclass,
      'cv_product_private.s5_events'::regclass,'cv_product_private.s5_confirmations'::regclass) AND NOT(relrowsecurity AND relforcerowsecurity))
    OR NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='cv_product_private.s5_addresses'::regclass AND polname='p74_pointer'
      AND NOT polpermissive AND polcmd='w' AND polroles=ARRAY['ecv_product_writer'::regrole::oid]
      AND encode(sha256(convert_to(pg_get_expr(polwithcheck,polrelid),'UTF8')),'hex')='bf7266bd0a9fc81a12c5278e38478a7ca045a9622941ab649c8c6f00d08e40cf')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_domain_interlock()'::regprocedure
       AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='2e3a1d4617ab3ce4da4d398802cd8f1c8d018c3ceaee33555ee3987280eb1449')
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='cv_product_private.s5_domains'::regclass
      AND tgname='domain_interlock' AND tgfoid='cv_product_private.s5_domain_interlock()'::regprocedure
      AND tgtype=18 AND tgenabled='O' AND NOT tgisinternal)
 THEN RAISE insufficient_privilege; END IF;
END $guard$;
ALTER TABLE cv_product_private.s5_policy ADD COLUMN rename_enabled boolean NOT NULL DEFAULT false;

-- Permanent retired names (including never-published reservations). No
-- cascading FK may return a retired address to the pool after account deletion.
-- The audit stores only identifiers and the already-public pointer, not content.
CREATE TABLE cv_product_private.s5_address_changes(
 owner_id uuid NOT NULL,site_id uuid NOT NULL,actor_sid uuid NOT NULL,request_id uuid NOT NULL,
 old_slug text COLLATE "C" PRIMARY KEY,old_state text NOT NULL CHECK(old_state IN ('reserved','verified')),
 new_slug text COLLATE "C" NOT NULL CHECK(new_slug ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' AND new_slug<>old_slug),
 publication_revision bigint NOT NULL CHECK(publication_revision BETWEEN 0 AND 9007199254740991),
 snapshot_id uuid,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 accepted_in xid8 NOT NULL DEFAULT pg_current_xact_id(),
 UNIQUE(owner_id,request_id),CHECK(publication_revision>0 OR snapshot_id IS NULL)
);
CREATE INDEX s5_address_changes_rate ON cv_product_private.s5_address_changes(owner_id,changed_at);
CREATE INDEX s5_address_changes_current ON cv_product_private.s5_address_changes(site_id,new_slug,publication_revision);
ALTER TABLE cv_product_private.s5_address_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_product_private.s5_address_changes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_product_private.s5_address_changes FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request,ecv_product_writer,ecv_s5_projection;
CREATE POLICY operator ON cv_product_private.s5_address_changes TO postgres USING(true) WITH CHECK(true);
GRANT SELECT ON cv_product_private.s5_address_changes TO ecv_product_writer;
CREATE POLICY read_mine ON cv_product_private.s5_address_changes FOR SELECT TO ecv_product_writer USING(owner_id=(SELECT cv_product_private.actor(false)));
GRANT INSERT(owner_id,site_id,actor_sid,request_id,old_slug,old_state,new_slug,publication_revision,snapshot_id,request_digest)
 ON cv_product_private.s5_address_changes TO ecv_product_writer;
CREATE POLICY append_mine ON cv_product_private.s5_address_changes FOR INSERT TO ecv_product_writer WITH CHECK(
 owner_id=(SELECT cv_product_private.actor(false)) AND session_user='authenticator'
 AND current_setting('role',true)='authenticated' AND current_setting('request.method',true)='POST'
 AND actor_sid=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid AND accepted_in=pg_current_xact_id()
 AND EXISTS(SELECT FROM cv_product_private.s5_policy p WHERE p.singleton AND p.rename_enabled AND p.private_enabled AND p.path_ready
   AND p.publish_enabled AND p.visitor_enabled)
 AND EXISTS(SELECT FROM cv_product_private.s5_domains d WHERE d.site_id=s5_address_changes.site_id
   AND d.owner_id=s5_address_changes.owner_id AND d.slug=s5_address_changes.old_slug AND d.state=s5_address_changes.old_state)
 AND (publication_revision=0 AND NOT EXISTS(SELECT FROM cv_product_private.s5_addresses a WHERE a.site_id=s5_address_changes.site_id)
      OR EXISTS(SELECT FROM cv_product_private.s5_addresses a JOIN cv_product_private.s5_events e USING(site_id,publication_revision)
       WHERE a.site_id=s5_address_changes.site_id AND a.owner_id=s5_address_changes.owner_id
         AND a.slug=s5_address_changes.old_slug AND a.route_state=s5_address_changes.old_state
         AND a.publication_revision=s5_address_changes.publication_revision AND e.snapshot_id IS NOT DISTINCT FROM s5_address_changes.snapshot_id))
);

-- Existing reservations also consult the retired-name registry.
CREATE OR REPLACE FUNCTION cv_product_private.s5_slug_exists(candidate text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path='' AS $$
 SELECT candidate COLLATE "C"='xiangsongfei' OR EXISTS(
   SELECT FROM cv_product_private.s5_domains WHERE slug=candidate)
   OR EXISTS(SELECT FROM cv_product_private.s5_address_changes WHERE old_slug=candidate)
$$;

-- The two mutable address columns can change only in the same transaction as
-- a matching authenticated receipt. No write permission on events or consent.
GRANT UPDATE(slug,state) ON cv_product_private.s5_domains TO ecv_product_writer;
GRANT UPDATE(slug,route_state) ON cv_product_private.s5_addresses TO ecv_product_writer;
CREATE POLICY p75_domain_rename ON cv_product_private.s5_domains AS RESTRICTIVE FOR UPDATE TO ecv_product_writer
 USING(true) WITH CHECK(state='reserved' AND EXISTS(SELECT FROM cv_product_private.s5_address_changes r
   WHERE r.accepted_in=pg_current_xact_id() AND r.site_id=s5_domains.site_id AND r.owner_id=s5_domains.owner_id AND r.new_slug=s5_domains.slug));
ALTER POLICY p74_pointer ON cv_product_private.s5_addresses USING(true) WITH CHECK(
 EXISTS(SELECT FROM cv_product_private.s5_confirmations c
  WHERE c.accepted_in=pg_current_xact_id() AND c.site_id=s5_addresses.site_id AND c.owner_id=s5_addresses.owner_id
    AND c.slug=s5_addresses.slug AND c.route_state=s5_addresses.route_state
    AND c.publication_revision=s5_addresses.publication_revision)
 OR (route_state='reserved' AND EXISTS(SELECT FROM cv_product_private.s5_address_changes r
   WHERE r.accepted_in=pg_current_xact_id() AND r.site_id=s5_addresses.site_id AND r.owner_id=s5_addresses.owner_id
     AND r.new_slug=s5_addresses.slug AND r.publication_revision=s5_addresses.publication_revision))
);

-- The read-only visitor accepts the moved pointer only when its ORIGINAL
-- publication consent and exact public snapshot still match the rename receipt.
-- No redirect, no extra route and no fallback to a private draft.
-- @route
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
-- @operation
-- @release
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $sealed$
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND NOT rename_enabled)
    OR pg_has_role('postgres','ecv_product_writer','SET') OR pg_has_role('postgres','ecv_product_writer','USAGE')
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE') OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR has_any_column_privilege('ecv_product_writer','cv_product_private.s5_address_changes','UPDATE')
    OR has_table_privilege('ecv_product_writer','cv_product_private.s5_address_changes','DELETE,TRUNCATE,TRIGGER')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_request','ecv_product_api','ecv_s5_projection']) r
      WHERE has_any_column_privilege(r,'cv_product_private.s5_address_changes','SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(r,'cv_product_private.s5_address_changes','DELETE,TRUNCATE,TRIGGER')
        OR has_function_privilege(r,'cv_product_private.s5_rename_address(uuid,text,jsonb)','EXECUTE'))
 THEN RAISE insufficient_privilege; END IF;
END $sealed$;
COMMIT;
