-- Online successor to the V60 private gate. No public or file capability.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'workspace-private-v1'
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE enabled AND singleton
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton)
    OR EXISTS(SELECT FROM cv_product_private.s5_private_admission WHERE ends_at>clock_timestamp())
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure AND prosecdef
      AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=current_setting('ecv.actor_hash',true))
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_s5_gate.dispatch(text,text)'::regprocedure AND prosecdef
      AND proowner='ecv_product_request'::regrole AND proconfig=ARRAY['search_path=""']
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d808c7ad2008d97e9f33c6357eff3afebee035a0fac958678de756ae651f27b3')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_api.s5_release(uuid,text,jsonb)'::regprocedure
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='26c209d1ae7c968b31ea0e531cc499b1759b0fe4a44be6e338da94752a21dba3')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.s5_lock(uuid)'::regprocedure
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='6047bd9bdea96656cdc3d5840f5d188f44ff4d902a63f0922f634d0393d0aa9b')
    OR EXISTS(SELECT FROM cv_product_private.s5_addresses) OR EXISTS(SELECT FROM cv_product_private.s5_events)
    OR to_regclass('cv_product_private.s5_policy') IS NOT NULL
    OR (SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON m.roleid=r.oid
       WHERE r.rolname IN ('ecv_product_request','ecv_product_writer') AND member=current_user::regrole
       AND grantor='supabase_admin'::regrole AND admin_option AND NOT inherit_option AND NOT set_option
       AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication))<>2
    OR EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('ecv_product_request','ecv_product_writer')
        AND (pg_has_role(current_user,r.oid,'SET') OR pg_has_role(current_user,r.oid,'USAGE')))
    OR has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
END $guard$;
GRANT ecv_product_request,ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
CREATE TABLE cv_product_private.s5_policy(
 singleton boolean PRIMARY KEY CHECK(singleton), private_enabled boolean NOT NULL DEFAULT false,
 publish_enabled boolean NOT NULL DEFAULT false, visitor_enabled boolean NOT NULL DEFAULT false,
 hourly_reviews int NOT NULL DEFAULT 20 CHECK(hourly_reviews BETWEEN 1 AND 120),
 hourly_styles int NOT NULL DEFAULT 40 CHECK(hourly_styles BETWEEN 1 AND 240),
 review_budget bigint NOT NULL DEFAULT 4194304 CHECK(review_budget BETWEEN 100000 AND 20000000)
);
CREATE TABLE cv_product_private.s5_suspended(
 owner_id uuid PRIMARY KEY REFERENCES cv_product_private.accounts(uid) ON DELETE CASCADE,
 blocked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE cv_product_private.s5_domains(
 owner_id uuid NOT NULL UNIQUE,site_id uuid PRIMARY KEY,
 slug text COLLATE "C" UNIQUE NOT NULL CHECK(slug ~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$'
   AND slug NOT LIKE 'xn--%' AND slug NOT IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets',
     'login','register','dashboard','account','sites','cdn','security','billing','root','status','help')),
 reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','dns','certificate','verified','unavailable')),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
DO $acl$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['s5_policy','s5_suspended','s5_domains'] LOOP
  EXECUTE format('ALTER TABLE cv_product_private.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE cv_product_private.%I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON cv_product_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request,ecv_product_writer',tab);
  EXECUTE format('CREATE POLICY operator ON cv_product_private.%I TO postgres USING(true) WITH CHECK(true)',tab);
  EXECUTE format('GRANT SELECT ON cv_product_private.%I TO ecv_product_writer',tab);
 END LOOP;
END $acl$;
INSERT INTO cv_product_private.s5_policy(singleton) VALUES(true);
-- The previous sole address is the only pre-existing DNS mapping. Do not
-- enroll any other account until that account explicitly reserves a slug.
INSERT INTO cv_product_private.s5_domains(owner_id,site_id,slug,state)
 SELECT owner_id,site_id,'xiangsongfei','verified' FROM cv_product_private.s5_private_admission
 WHERE singleton AND hostname='xiangsongfei.sites.example-cv.com';
CREATE POLICY read_policy ON cv_product_private.s5_policy FOR SELECT TO ecv_product_writer USING(singleton);
CREATE POLICY read_block ON cv_product_private.s5_suspended FOR SELECT TO ecv_product_writer
 USING(owner_id=(SELECT cv_product_private.actor(false)));
CREATE POLICY mine ON cv_product_private.s5_domains TO ecv_product_writer
 USING(owner_id=(SELECT cv_product_private.actor(false)))
 WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)) AND state='reserved' AND slug<>'xiangsongfei');
GRANT INSERT(owner_id,site_id,slug) ON cv_product_private.s5_domains TO ecv_product_writer;

-- A fixed existence predicate is the only cross-account view of reservations.
-- No workspace, identity or contact can be returned through it.
CREATE FUNCTION cv_product_private.s5_slug_exists(candidate text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path='' AS $$
 SELECT candidate COLLATE "C"='xiangsongfei' OR EXISTS(
   SELECT FROM cv_product_private.s5_domains WHERE slug=candidate)
$$;
REVOKE ALL ON FUNCTION cv_product_private.s5_slug_exists(text) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api;
GRANT EXECUTE ON FUNCTION cv_product_private.s5_slug_exists(text) TO ecv_product_writer;

GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
CREATE OR REPLACE FUNCTION cv_product_private.s5_lock(target uuid) RETURNS uuid
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $lock$
DECLARE
 u uuid:=cv_product_private.actor(false);
 c jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 PERFORM pg_advisory_xact_lock(3304,hashtext(u::text));
 IF target IS NULL OR u IS NULL OR u IS DISTINCT FROM cv_product_private.actor(false)
    OR c->>'sub' IS DISTINCT FROM u::text OR c->>'role' IS DISTINCT FROM 'authenticated'
    OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method'='password'
      AND jsonb_typeof(a->'timestamp')='number' AND (a->>'timestamp')::bigint BETWEEN 1 AND (c->>'iat')::bigint)
    OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') a WHERE a->>'method' IN ('recovery','otp'))
    OR NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled)
    OR EXISTS(SELECT FROM cv_product_private.s5_suspended WHERE owner_id=u)
    OR NOT EXISTS(SELECT FROM cv_product_private.workspaces WHERE owner_id=u AND site_id=target)
 THEN RAISE insufficient_privilege; END IF;
 RETURN u;
END $lock$;
CREATE OR REPLACE FUNCTION cv_product_private.s5_taken(candidate text) RETURNS boolean
 LANGUAGE sql SECURITY INVOKER VOLATILE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM cv_product_private.s5_domains d WHERE d.slug=candidate AND d.state<>'unavailable')
$$;
CREATE FUNCTION cv_product_private.s5_address(target uuid,action text,command jsonb) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $address$
DECLARE u uuid:=cv_product_private.s5_lock(target); available boolean; desired text; row_ cv_product_private.s5_domains%ROWTYPE;
BEGIN
 SELECT * INTO row_ FROM cv_product_private.s5_domains WHERE owner_id=u AND site_id=target;
 IF action IN ('check','reserve') THEN
   desired:=command->>'slug';
   IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR command-'slug'<>'{}'::jsonb
     OR jsonb_typeof(command->'slug') IS DISTINCT FROM 'string'
     OR desired COLLATE "C" !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$' OR desired LIKE 'xn--%'
     OR desired IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets',
       'login','register','dashboard','account','sites','cdn','security','billing','root','status','help')
   THEN RAISE invalid_parameter_value; END IF;
   available:=row_.slug IS NULL AND NOT cv_product_private.s5_slug_exists(desired);
   IF action='reserve' AND row_.slug IS DISTINCT FROM desired THEN
     IF NOT available THEN RAISE SQLSTATE 'PT409'; END IF;
     INSERT INTO cv_product_private.s5_domains(owner_id,site_id,slug) VALUES(u,target,desired)
       ON CONFLICT DO NOTHING RETURNING * INTO row_;
     IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
   END IF;
 ELSIF action IS DISTINCT FROM 'address' OR command IS NOT NULL THEN RAISE invalid_parameter_value;
 END IF;
 RETURN jsonb_build_object('slug',row_.slug,'state',coalesce(row_.state,'unclaimed'),
   'available',CASE WHEN action='check' THEN available ELSE NULL END);
END $address$;
REVOKE ALL ON FUNCTION cv_product_private.s5_address(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE FUNCTION cv_product_private.s5_write_budget() RETURNS trigger
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $budget$
DECLARE cfg cv_product_private.s5_policy%ROWTYPE;
BEGIN
 IF NEW.owner_id IS DISTINCT FROM cv_product_private.s5_lock(NEW.site_id) THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO STRICT cfg FROM cv_product_private.s5_policy WHERE singleton;
 IF TG_TABLE_NAME='s5_reviews' THEN
   IF (SELECT count(*)>=cfg.hourly_reviews OR coalesce(sum(pg_column_size(snapshot)),0)+pg_column_size(NEW.snapshot)>cfg.review_budget
      FROM cv_product_private.s5_reviews WHERE owner_id=NEW.owner_id AND created_at>clock_timestamp()-interval '1 hour')
   THEN RAISE SQLSTATE 'PT429'; END IF;
 ELSIF TG_TABLE_NAME='s5_appearances' THEN
   IF (SELECT count(*) FROM cv_product_private.s5_appearances WHERE owner_id=NEW.owner_id
       AND saved_at>clock_timestamp()-interval '1 hour')>=cfg.hourly_styles THEN RAISE SQLSTATE 'PT429'; END IF;
 ELSE RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $budget$;
REVOKE ALL ON FUNCTION cv_product_private.s5_write_budget() FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION cv_product_private.s5_write_budget() TO postgres;
