-- J9 review candidate. Preserve original create commands and their receipts.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,
                           'ecv_s3_grant_writer'::regrole::oid,'ecv_s3_command_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
       (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>4
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>4
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_SETUP_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
   OR (SELECT count(*) FROM pg_class c WHERE c.oid IN
       (to_regclass('site_data.sites'),to_regclass('site_data.site_settings'),to_regclass('site_data.site_domains'),
        to_regclass('site_private.owner_ai_runtime'))
       AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>4
   OR EXISTS(SELECT FROM (VALUES
       ('site_api.create_site(jsonb)','ecv_s3_command_writer','018ada4d6b24342710fe2619f470490a4d253a5e2b626da5b9e649d3f3402fde'),
       ('site_api.get_my_site()','ecv_s3_command_writer','4b842a6e004ea5ba234f2f7a1a17aeeae47171126bf5cd0e6a1a13fa2bc536db'),
       ('site_private.auth_source_identity()','postgres','ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2'),
       ('site_private.lock_business_qualification()','ecv_s3_grant_writer','325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
     ) expected(signature,owner_name,hash)
     WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
       AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.hash))
 THEN RAISE EXCEPTION 'OWNER_SETUP_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_setup_executor NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT ecv_owner_setup_executor TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_setup_executor;
GRANT EXECUTE ON FUNCTION site_private.request_uid(),site_private.business_site_complete(uuid),
 site_private.lock_business_qualification(),site_api.get_my_site(),site_api.create_site(jsonb) TO ecv_owner_setup_executor;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_setup_runtime (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.owner_setup_runtime(singleton) VALUES(true);
-- Separate metadata keeps legacy sites and their original request digests usable.
CREATE TABLE site_private.owner_setup_names (
 owner_uid uuid PRIMARY KEY,
 site_id uuid NOT NULL UNIQUE,
 request_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 name text NOT NULL CHECK(name=btrim(name) AND char_length(name) BETWEEN 1 AND 80 AND name !~ '[[:cntrl:]]'
     AND name !~ U&'[\202A-\202E\2066-\2069]'),
 FOREIGN KEY(site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id)
);
ALTER TABLE site_private.owner_setup_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_setup_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_setup_names ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_setup_names FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_setup_runtime,site_private.owner_setup_names
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.owner_setup_runtime,site_private.owner_setup_names TO ecv_owner_setup_executor;
GRANT UPDATE(enabled) ON site_private.owner_setup_runtime TO ecv_owner_setup_executor;
GRANT INSERT ON site_private.owner_setup_names TO ecv_owner_setup_executor;
CREATE POLICY owner_setup_runtime_read ON site_private.owner_setup_runtime FOR SELECT TO ecv_owner_setup_executor USING(singleton);
CREATE POLICY owner_setup_runtime_lock ON site_private.owner_setup_runtime FOR UPDATE TO ecv_owner_setup_executor
 USING(singleton) WITH CHECK(false);
CREATE POLICY owner_setup_name_read ON site_private.owner_setup_names FOR SELECT TO ecv_owner_setup_executor
 USING(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_setup_name_insert ON site_private.owner_setup_names FOR INSERT TO ecv_owner_setup_executor
 WITH CHECK(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
GRANT SELECT(site_id,slug,is_primary) ON site_data.site_domains TO ecv_owner_setup_executor;
GRANT SELECT(site_id,default_locale) ON site_data.site_settings TO ecv_owner_setup_executor;
CREATE POLICY owner_setup_domain_read ON site_data.site_domains FOR SELECT TO ecv_owner_setup_executor
 USING(is_primary AND site_private.business_site_complete(site_id));
CREATE POLICY owner_setup_locale_read ON site_data.site_settings FOR SELECT TO ecv_owner_setup_executor
 USING(site_private.business_site_complete(site_id));
GRANT CREATE ON SCHEMA site_api TO ecv_owner_setup_executor;
RESET ROLE;

SET LOCAL ROLE ecv_owner_setup_executor;
CREATE FUNCTION site_api.owner_site_setup(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $owner_setup$
DECLARE
 actor record;
 existing uuid;
 prior site_private.owner_setup_names;
 site_name text;
 slug text;
 locale text;
 request_key uuid;
 request_fingerprint text;
 reply jsonb;
 enabled_now boolean;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR action IS NULL OR action NOT IN ('status','create','resolve')
 THEN RAISE invalid_parameter_value; END IF;
 IF action='status' THEN
   IF args<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
 ELSE
   IF jsonb_typeof(args->'requestId') IS DISTINCT FROM 'string'
      OR coalesce(args->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
   THEN RAISE invalid_parameter_value; END IF;
   request_key:=(args->>'requestId')::uuid;
 END IF;
 IF action='create' THEN
   IF NOT(args ?& ARRAY['requestId','name','slug','contentLanguage'])
      OR (SELECT count(*) FROM jsonb_object_keys(args))<>4
      OR jsonb_typeof(args->'name') IS DISTINCT FROM 'string'
      OR jsonb_typeof(args->'slug') IS DISTINCT FROM 'string'
      OR coalesce(args->>'slug','') !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$'
      OR args->>'slug' IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets')
      OR coalesce(args->>'contentLanguage','') NOT IN ('zh','en')
   THEN RAISE invalid_parameter_value; END IF;
   site_name:=args->>'name';
   IF site_name<>btrim(site_name) OR char_length(site_name) NOT BETWEEN 1 AND 80
       OR site_name ~ '[[:cntrl:]]' OR site_name ~ U&'[\202A-\202E\2066-\2069]'
   THEN RAISE invalid_parameter_value; END IF;
   request_fingerprint:=encode(sha256(convert_to('ecv.owner_setup.v1'||chr(10)||site_name||chr(10)
       ||(args->>'slug')||chr(10)||(args->>'contentLanguage')||chr(10),'UTF8')),'hex');
 ELSIF action='resolve' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(args))<>2
       OR jsonb_typeof(args->'fingerprint') IS DISTINCT FROM 'string'
       OR coalesce(args->>'fingerprint','') !~ '^[a-f0-9]{64}$'
   THEN RAISE invalid_parameter_value; END IF;
   request_fingerprint:=args->>'fingerprint';
 END IF;

 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 SELECT enabled INTO STRICT enabled_now FROM site_private.owner_setup_runtime WHERE singleton FOR SHARE;
 existing:=(site_api.get_my_site()->'site'->>'id')::uuid;

 IF existing IS NOT NULL THEN
   SELECT n.* INTO prior FROM site_private.owner_setup_names n WHERE n.site_id=existing AND n.owner_uid=actor.uid;
   SELECT d.slug,s.default_locale INTO STRICT slug,locale
     FROM site_data.site_domains d JOIN site_data.site_settings s USING(site_id)
    WHERE d.site_id=existing AND d.is_primary;
   IF action='status' THEN
     RETURN jsonb_build_object('state','ready','siteId',existing,'name',prior.name,'slug',slug,'contentLanguage',locale);
   END IF;
   IF prior.request_id IS DISTINCT FROM request_key THEN
     RETURN jsonb_build_object('state',CASE WHEN action='resolve' THEN 'unknown' ELSE 'conflict' END);
   END IF;
   IF prior.fingerprint IS DISTINCT FROM request_fingerprint
   THEN RETURN jsonb_build_object('state','conflict'); END IF;
   RETURN jsonb_build_object('state','created','siteId',existing,'requestId',request_key);
 END IF;

 IF action='status' THEN RETURN jsonb_build_object('state','empty','creationEnabled',enabled_now); END IF;
 IF action='resolve' THEN RETURN jsonb_build_object('state','unknown'); END IF;
 IF NOT enabled_now THEN RETURN jsonb_build_object('state','closed'); END IF;
 reply:=site_api.create_site(jsonb_build_object('schema_version',1,'request_id',request_key,
      'slug',args->>'slug','default_locale',args->>'contentLanguage'));
 existing:=(reply->>'site_id')::uuid;
 IF reply->'persisted' IS DISTINCT FROM 'true'::jsonb OR reply->>'request_id' IS DISTINCT FROM request_key::text
    OR existing IS NULL OR NOT site_private.business_site_complete(existing)
 THEN RAISE insufficient_privilege; END IF;
 INSERT INTO site_private.owner_setup_names(owner_uid,site_id,request_id,fingerprint,name)
 VALUES(actor.uid,existing,request_key,request_fingerprint,site_name);
 RETURN jsonb_build_object('state','created','siteId',existing,'requestId',request_key);
END;
$owner_setup$;
REVOKE ALL ON FUNCTION site_api.owner_site_setup(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_setup_executor;
DO $boundary$
DECLARE executor oid:='ecv_owner_setup_executor'::regrole;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid='site_api.owner_site_setup(text,jsonb)'::regprocedure
   AND proowner=executor AND prosecdef)
 OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid='site_api.owner_site_setup(text,jsonb)'::regprocedure AND a.grantee<>executor)
 OR EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   WHERE c.oid IN ('site_private.owner_setup_runtime'::regclass,'site_private.owner_setup_names'::regclass)
      AND a.grantee<>c.relowner AND NOT(a.grantee=executor AND NOT a.is_grantable AND
        (a.privilege_type='SELECT' OR (a.privilege_type='INSERT' AND c.relname='owner_setup_names'))))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_data','site_private','site_api')
   AND has_schema_privilege(executor,n.oid,'CREATE'))
 THEN RAISE EXCEPTION 'OWNER_SETUP_ACL_SCOPE'; END IF;
END;
$boundary$;

REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer,ecv_owner_setup_executor
 FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
DECLARE executor oid:='ecv_owner_setup_executor'::regrole;
BEGIN
 IF (SELECT count(*) FROM pg_auth_members WHERE roleid=executor OR member=executor)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=executor AND member='postgres'::regrole
                   AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
               WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer',
                                  'ecv_s3_command_writer','ecv_owner_setup_executor')
                AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'OWNER_SETUP_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
