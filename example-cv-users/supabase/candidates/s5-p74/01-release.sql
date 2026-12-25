-- Render with p74Install. No existing review is a release authorization.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
-- @pins
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'p74-self-publishing'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
         AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='efca4f74e2935a612881f0288cb98679b21d0842aabbfd3ba28ca3e9134dfced'
         AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM cv_product_private.ai_runtime WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
         AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.actor_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.dispatch(text,text)'::regprocedure
         AND proowner='ecv_product_request'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d808c7ad2008d97e9f33c6357eff3afebee035a0fac958678de756ae651f27b3')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_api.s5_release(uuid,text,jsonb)'::regprocedure
         AND proowner='ecv_product_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d219c4e38f317ad6da42dec13ea2e6be806b1100efbf900e4b9b5183d07f59d6')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_lock(uuid)'::regprocedure
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='efca0dfc6eeb90d0545555efb74096386d8847a8b9d501a181525b4e31b3e007')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_address(uuid,text,jsonb)'::regprocedure
         AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b2c8797c4d9e53a986df852866d5f42175711316801f52d5947679dc7e39f05e')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.current_site(text)'::regprocedure
         AND proowner='ecv_s5_projection'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""'])
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 IF to_regclass('cv_product_private.s5_confirmations') IS NOT NULL
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled AND NOT publish_enabled AND NOT visitor_enabled)
    OR NOT EXISTS(SELECT FROM pg_roles r JOIN pg_auth_members m ON r.oid=m.roleid
       WHERE r.rolname='ecv_product_writer' AND member=current_user::regrole AND grantor='supabase_admin'::regrole
         AND admin_option AND NOT inherit_option AND NOT set_option)
    OR (SELECT count(*) FROM pg_roles r WHERE rolname IN ('ecv_product_writer','ecv_product_request','ecv_s5_projection')
       AND NOT (rolcanlogin OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication OR rolsuper OR rolbypassrls)
       AND NOT pg_has_role(current_user,r.oid,'SET') AND NOT pg_has_role(current_user,r.oid,'USAGE'))<>3
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api']) c
      WHERE pg_has_role(c,'ecv_product_writer','SET') OR pg_has_role(c,'ecv_product_request','SET')
       OR has_function_privilege(c,'cv_product_api.s5_release(uuid,text,jsonb)','EXECUTE')
       OR has_function_privilege(c,'public.ecv_s5_owner_v1(text,text)','EXECUTE') IS DISTINCT FROM (c='authenticated'))
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR has_any_column_privilege('ecv_product_writer','cv_product_private.s5_events','INSERT,UPDATE')
    OR has_any_column_privilege('ecv_product_writer','cv_product_private.s5_addresses','INSERT,UPDATE')
    OR (SELECT count(*) FROM pg_class WHERE relnamespace='cv_product_private'::regnamespace
       AND relname IN ('s5_addresses','s5_events','s5_reviews','s5_policy','s5_domains','s5_suspended','s5_appearances')
       AND relkind='r' AND relrowsecurity AND relforcerowsecurity)<>7
 THEN RAISE insufficient_privilege; END IF;
END $guard$;

-- Permit the table owner to check the empty cutover even under FORCE RLS.
CREATE POLICY p74_check_events ON cv_product_private.s5_events FOR SELECT TO postgres USING(true);
CREATE POLICY p74_check_addresses ON cv_product_private.s5_addresses FOR SELECT TO postgres USING(true);
DO $$ BEGIN
 IF EXISTS(SELECT FROM cv_product_private.s5_events) OR EXISTS(SELECT FROM cv_product_private.s5_addresses)
 THEN RAISE insufficient_privilege; END IF;
END $$;
ALTER TABLE cv_product_private.s5_policy
 ADD COLUMN path_ready boolean NOT NULL DEFAULT false,
 ADD COLUMN first_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN hourly_publications int NOT NULL DEFAULT 12 CHECK(hourly_publications BETWEEN 1 AND 120),
 ADD COLUMN hourly_addresses int NOT NULL DEFAULT 60 CHECK(hourly_addresses BETWEEN 1 AND 300);
ALTER TABLE cv_product_private.s5_addresses ADD COLUMN route_state text NOT NULL CHECK(route_state IN ('verified','reserved'));
GRANT SELECT(path_ready) ON cv_product_private.s5_policy TO ecv_s5_projection;
GRANT SELECT(route_state) ON cv_product_private.s5_addresses TO ecv_s5_projection;

CREATE TABLE cv_product_private.s5_site_stops(
 site_id uuid PRIMARY KEY REFERENCES cv_product_private.workspaces(site_id) ON DELETE CASCADE,
 stopped_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE cv_product_private.s5_publish_stops(
 owner_id uuid PRIMARY KEY REFERENCES cv_product_private.accounts(uid) ON DELETE CASCADE,
 stopped_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE cv_product_private.s5_lookup_windows(
 owner_id uuid PRIMARY KEY REFERENCES cv_product_private.accounts(uid) ON DELETE CASCADE,
 since_at timestamptz NOT NULL, attempts int NOT NULL CHECK(attempts>0)
);
-- A single current cursor per site. Older reviews remain immutable and
-- private. Opening another review replaces the cursor, never public data.
CREATE TABLE cv_product_private.s5_review_heads(
 owner_id uuid NOT NULL,site_id uuid PRIMARY KEY,version_id uuid NOT NULL,
 route_state text CHECK(route_state IN ('verified','reserved')),
 policy_generation xid NOT NULL,domain_generation xid NOT NULL,
 FOREIGN KEY(owner_id,site_id,version_id) REFERENCES cv_product_private.s5_reviews ON DELETE CASCADE
);
CREATE TABLE cv_product_private.s5_confirmations(
 owner_id uuid NOT NULL,site_id uuid NOT NULL,actor_sid uuid NOT NULL,request_id uuid NOT NULL,
 publication_revision bigint NOT NULL,version_id uuid,snapshot_id uuid,slug text NOT NULL,
 route_state text NOT NULL CHECK(route_state IN ('verified','reserved')),
 confirmation jsonb,request_digest text NOT NULL,
 accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 accepted_in xid8 NOT NULL DEFAULT pg_current_xact_id(),
 PRIMARY KEY(owner_id,request_id),UNIQUE(site_id,publication_revision),
 CHECK((confirmation IS NULL)=(version_id IS NULL) AND (version_id IS NULL)=(snapshot_id IS NULL)),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,site_id,version_id) REFERENCES cv_product_private.s5_reviews ON DELETE CASCADE,
 FOREIGN KEY(site_id,publication_revision) REFERENCES cv_product_private.s5_events(site_id,publication_revision)
   ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX s5_confirmation_rate ON cv_product_private.s5_confirmations(owner_id,accepted_at) WHERE version_id IS NOT NULL;
DO $acl$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['s5_site_stops','s5_publish_stops','s5_lookup_windows','s5_review_heads','s5_confirmations'] LOOP
  EXECUTE format('ALTER TABLE cv_product_private.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE cv_product_private.%I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON cv_product_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request,ecv_product_writer,ecv_s5_projection',tab);
  EXECUTE format('CREATE POLICY operator ON cv_product_private.%I TO postgres USING(true) WITH CHECK(true)',tab);
  EXECUTE format('GRANT SELECT ON cv_product_private.%I TO ecv_product_writer',tab);
  IF tab='s5_site_stops' THEN
   EXECUTE format('CREATE POLICY owned ON cv_product_private.%I FOR SELECT TO ecv_product_writer USING(EXISTS(
     SELECT FROM cv_product_private.workspaces w WHERE w.site_id=%I.site_id AND w.owner_id=cv_product_private.actor(false)))',tab,tab);
  ELSE
   EXECUTE format('CREATE POLICY owned ON cv_product_private.%I TO ecv_product_writer
     USING(owner_id=(SELECT cv_product_private.actor(false)))
     WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)))',tab);
  END IF;
 END LOOP;
END $acl$;
GRANT INSERT(owner_id,since_at,attempts),UPDATE(since_at,attempts) ON cv_product_private.s5_lookup_windows TO ecv_product_writer;
GRANT INSERT(owner_id,site_id,version_id,route_state,policy_generation,domain_generation),
 UPDATE(version_id,route_state,policy_generation,domain_generation) ON cv_product_private.s5_review_heads TO ecv_product_writer;
GRANT INSERT(owner_id,site_id,actor_sid,request_id,publication_revision,version_id,snapshot_id,slug,route_state,confirmation,request_digest)
 ON cv_product_private.s5_confirmations TO ecv_product_writer;
GRANT INSERT(owner_id,site_id,publication_revision,actor_sid,request_id,request_digest,version_id,snapshot_id,snapshot)
 ON cv_product_private.s5_events TO ecv_product_writer;
GRANT INSERT(owner_id,site_id,slug,publication_revision,route_state),UPDATE(publication_revision)
 ON cv_product_private.s5_addresses TO ecv_product_writer;

-- Same owner policy as the draft store, plus mandatory request-scoped
-- checks. A replay reads its receipt before this point and never writes.
CREATE POLICY p74_confirm ON cv_product_private.s5_confirmations AS RESTRICTIVE FOR INSERT TO ecv_product_writer
 WITH CHECK(session_user='authenticator' AND current_setting('role',true)='authenticated'
  AND current_setting('request.method',true)='POST'
  AND actor_sid=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid
  AND accepted_in=pg_current_xact_id()
  AND (version_id IS NULL OR EXISTS(
    SELECT FROM cv_product_private.s5_review_heads h JOIN cv_product_private.s5_reviews r USING(owner_id,site_id,version_id)
    JOIN cv_product_private.s5_domains d USING(owner_id,site_id) CROSS JOIN cv_product_private.s5_policy p
     WHERE h.site_id=s5_confirmations.site_id AND h.version_id=s5_confirmations.version_id
       AND r.actor_sid=s5_confirmations.actor_sid AND r.publication_revision+1=s5_confirmations.publication_revision
       AND h.route_state=s5_confirmations.route_state AND d.state=h.route_state AND d.slug=s5_confirmations.slug
       AND d.xmin=h.domain_generation AND p.xmin=h.policy_generation
       AND r.created_at>clock_timestamp()-interval '15 minutes' AND r.created_at<=clock_timestamp()
       AND p.singleton AND p.private_enabled AND p.publish_enabled AND p.visitor_enabled
       AND (d.state='verified' OR (d.state='reserved' AND p.path_ready))
       AND NOT EXISTS(SELECT FROM cv_product_private.s5_publish_stops b WHERE b.owner_id=h.owner_id)
       AND NOT EXISTS(SELECT FROM cv_product_private.s5_site_stops s WHERE s.site_id=h.site_id)
       AND s5_confirmations.confirmation=jsonb_build_object('version',r.version_id,'accept',true,
          'languages',jsonb_build_array('zh','en'),'notice','public-link-noindex-v1',
          'contact',r.contact,'email',r.email,'links',r.links,'slug',r.slug,'routeState',h.route_state)
  )));
CREATE POLICY p74_event ON cv_product_private.s5_events AS RESTRICTIVE FOR INSERT TO ecv_product_writer
 WITH CHECK(EXISTS(SELECT FROM cv_product_private.s5_confirmations c
  WHERE c.accepted_in=pg_current_xact_id() AND c.site_id=s5_events.site_id AND c.owner_id=s5_events.owner_id
    AND c.actor_sid=s5_events.actor_sid AND c.request_id=s5_events.request_id
    AND c.publication_revision=s5_events.publication_revision AND c.request_digest=s5_events.request_digest
    AND c.version_id IS NOT DISTINCT FROM s5_events.version_id AND c.snapshot_id IS NOT DISTINCT FROM s5_events.snapshot_id));
CREATE POLICY p74_address ON cv_product_private.s5_addresses AS RESTRICTIVE FOR INSERT TO ecv_product_writer
 WITH CHECK(EXISTS(SELECT FROM cv_product_private.s5_confirmations c
  WHERE c.accepted_in=pg_current_xact_id() AND c.site_id=s5_addresses.site_id AND c.owner_id=s5_addresses.owner_id
    AND c.slug=s5_addresses.slug AND c.route_state=s5_addresses.route_state
    AND c.publication_revision=s5_addresses.publication_revision AND c.version_id IS NOT NULL));
CREATE POLICY p74_pointer ON cv_product_private.s5_addresses AS RESTRICTIVE FOR UPDATE TO ecv_product_writer
 USING(true) WITH CHECK(EXISTS(SELECT FROM cv_product_private.s5_confirmations c
  WHERE c.accepted_in=pg_current_xact_id() AND c.site_id=s5_addresses.site_id AND c.owner_id=s5_addresses.owner_id
    AND c.slug=s5_addresses.slug AND c.route_state=s5_addresses.route_state
    AND c.publication_revision=s5_addresses.publication_revision));

-- Domain state maintenance must serialize with the shared publication gate.
CREATE FUNCTION cv_product_private.s5_domain_interlock() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(3303,55);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION cv_product_private.s5_domain_interlock() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER domain_interlock BEFORE UPDATE ON cv_product_private.s5_domains
 FOR EACH STATEMENT EXECUTE FUNCTION cv_product_private.s5_domain_interlock();

GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
-- @release
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $sealed$
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled AND NOT publish_enabled
       AND NOT first_enabled AND NOT visitor_enabled AND NOT path_ready)
    OR EXISTS(SELECT FROM cv_product_private.s5_events) OR EXISTS(SELECT FROM cv_product_private.s5_addresses)
    OR EXISTS(SELECT FROM cv_product_private.s5_confirmations)
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR pg_has_role('postgres','ecv_product_writer','SET') OR pg_has_role('postgres','ecv_product_writer','USAGE')
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid='ecv_product_writer'::regrole AND member='postgres'::regrole)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='ecv_product_writer'::regrole AND member='postgres'::regrole
       AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option)
    OR has_table_privilege('ecv_product_writer','cv_product_private.s5_events','INSERT,UPDATE,DELETE')
    OR has_any_column_privilege('ecv_product_writer','cv_product_private.s5_events','UPDATE')
    OR has_column_privilege('ecv_product_writer','cv_product_private.s5_addresses','slug','UPDATE')
    OR EXISTS(SELECT FROM pg_class c CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role',
       'ecv_product_request','ecv_product_api']) u WHERE c.relnamespace='cv_product_private'::regnamespace
       AND left(c.relname,3)='s5_' AND c.relkind='r' AND
       (NOT c.relrowsecurity OR NOT c.relforcerowsecurity OR has_any_column_privilege(u,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
         OR has_table_privilege(u,c.oid,'DELETE,TRUNCATE,TRIGGER')))
 THEN RAISE insufficient_privilege; END IF;
END $sealed$;
COMMIT;
