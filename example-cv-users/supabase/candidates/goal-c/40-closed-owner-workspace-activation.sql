-- Confirm real website settings on the existing private workspace. Publishing stays separate.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_owner_setup_executor'::regrole::oid,
 'ecv_s3_command_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
       (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>3
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'WORKSPACE_ACTIVATION_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_owner_setup_executor,ecv_s3_command_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR has_schema_privilege('ecv_owner_setup_executor','site_api','CREATE')
    OR has_schema_privilege('ecv_s3_command_writer','site_api','CREATE')
    OR NOT EXISTS(SELECT FROM site_private.owner_setup_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.owner_release_runtime
        WHERE singleton AND NOT write_enabled AND NOT read_enabled AND NOT media_enabled)
    OR (SELECT count(*) FROM pg_class c WHERE c.oid IN
       ('site_data.site_domains'::regclass,'site_data.site_settings'::regclass,'site_private.owner_setup_names'::regclass)
       AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>3
    OR EXISTS(SELECT FROM (VALUES
      ('site_api.owner_site_setup(text,jsonb)','ecv_owner_setup_executor','ae7fd991511212eef203b70b062755e7946616dcc57423047f660ac0b855d54a'),
      ('site_api.prepare_owner_workspace()','ecv_s3_command_writer','bd6bebde0e47d6d980ada39b206c43ef8e8881982a648a477f2a5bcf25828d66'),
      ('site_api.create_site(jsonb)','ecv_s3_command_writer','018ada4d6b24342710fe2619f470490a4d253a5e2b626da5b9e649d3f3402fde')
     ) expected(signature,owner_name,body_hash)
     WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
        AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'WORKSPACE_ACTIVATION_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
-- The original suffix and kind stay valid for historical sites. The platform
-- kind uses the real platform suffix and shares the same slug namespace.
DO $domain_checks$
DECLARE
 domain_tab regclass:='site_data.site_domains'::regclass;
 kind_check name;
 hostname_check name;
BEGIN
 SELECT conname INTO STRICT kind_check FROM pg_constraint
 WHERE conrelid=domain_tab AND contype='c' AND pg_get_expr(conbin,conrelid)='(kind = ''test''::text)';
 SELECT conname INTO STRICT hostname_check FROM pg_constraint
 WHERE conrelid=domain_tab AND contype='c'
   AND pg_get_expr(conbin,conrelid)='(hostname_normalized = (slug || ''.sites.example.test''::text))';
 EXECUTE format('ALTER TABLE site_data.site_domains DROP CONSTRAINT %I, DROP CONSTRAINT %I',kind_check,hostname_check);
END;
$domain_checks$;
ALTER TABLE site_data.site_domains ADD CONSTRAINT owner_site_bound_hostname CHECK (
 (kind='test' AND hostname_normalized=slug||'.sites.example.test')
 OR (kind='platform' AND hostname_normalized=slug||'.sites.example-cv.com'));
CREATE UNIQUE INDEX owner_site_slug_key ON site_data.site_domains(slug);
GRANT INSERT(site_id,slug,hostname_normalized,kind) ON site_data.site_domains TO ecv_owner_setup_executor;
GRANT INSERT(site_id,default_locale) ON site_data.site_settings TO ecv_owner_setup_executor;
CREATE POLICY owner_workspace_activate_domain ON site_data.site_domains FOR INSERT TO ecv_owner_setup_executor
 WITH CHECK(kind='platform' AND state='reserved' AND verified_at IS NULL AND is_primary
  AND site_private.business_site_complete(site_id)
  AND EXISTS(SELECT FROM site_private.owner_setup_runtime WHERE singleton AND enabled));
CREATE POLICY owner_workspace_activate_settings ON site_data.site_settings FOR INSERT TO ecv_owner_setup_executor
 WITH CHECK(site_private.business_site_complete(site_id)
  AND EXISTS(SELECT FROM site_private.owner_setup_runtime WHERE singleton AND enabled));
GRANT CREATE ON SCHEMA site_api TO ecv_owner_setup_executor,ecv_s3_command_writer;
RESET ROLE;

-- The legacy setup route must still report a slug collision after a new
-- workspace claims that slug under the real platform hostname.
SET LOCAL ROLE ecv_s3_command_writer;
DO $legacy_slug$
DECLARE
 definition text:=pg_get_functiondef('site_api.create_site(jsonb)'::regprocedure);
 before text:=$old$'site_domains_hostname_normalized_key','create_site_request_key'$old$;
 after text:=$new$'site_domains_hostname_normalized_key','owner_site_slug_key','create_site_request_key'$new$;
BEGIN
 IF length(definition)-length(replace(definition,before,''))<>length(before)
 THEN RAISE EXCEPTION 'WORKSPACE_ACTIVATION_LEGACY_SLUG'; END IF;
 EXECUTE replace(definition,before,after);
END;
$legacy_slug$;
RESET ROLE;
SET LOCAL ROLE ecv_owner_setup_executor;

CREATE FUNCTION site_api.owner_workspace_setup(action text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $activation$
DECLARE
 actor record;
 workspace uuid;
 has_domain boolean;
 has_settings boolean;
 enabled_now boolean;
 site_name text;
 slug text;
 locale text;
 request_key uuid;
 request_fingerprint text;
 conflict_name text;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR action IS NULL OR action NOT IN ('status','create','resolve')
    OR (action='status' AND args<>'{}'::jsonb)
 THEN RAISE invalid_parameter_value; END IF;

 -- Serialize preparation, legacy setup and activation for this Owner. The
 -- global slug index arbitrates competing activations by different Owners.
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 workspace:=(site_api.get_my_site()->'site'->>'id')::uuid;
 IF workspace IS NULL THEN
   IF action='status' THEN RETURN jsonb_build_object('state','empty','creationEnabled',false); END IF;
   RETURN jsonb_build_object('state',CASE WHEN action='resolve' THEN 'unknown' ELSE 'closed' END);
 END IF;
 SELECT EXISTS(SELECT FROM site_data.site_domains d WHERE d.site_id=workspace AND d.is_primary),
        EXISTS(SELECT FROM site_data.site_settings s WHERE s.site_id=workspace)
 INTO has_domain,has_settings;
 IF has_domain AND has_settings THEN
   RETURN site_api.owner_site_setup(action,args);
 END IF;
 IF has_domain<>has_settings OR EXISTS(SELECT FROM site_private.owner_setup_names n WHERE n.site_id=workspace)
 THEN RAISE EXCEPTION 'WORKSPACE_SETTINGS_INCOMPLETE' USING ERRCODE='PT503'; END IF;

 SELECT enabled INTO STRICT enabled_now FROM site_private.owner_setup_runtime WHERE singleton FOR SHARE;
 IF action='status' THEN
   RETURN jsonb_build_object('state','private','siteId',workspace,'creationEnabled',enabled_now);
 END IF;
 IF action='resolve' THEN RETURN jsonb_build_object('state','unknown'); END IF;
 IF NOT enabled_now THEN RETURN jsonb_build_object('state','closed'); END IF;

 IF NOT(args ?& ARRAY['requestId','name','slug','contentLanguage']) OR (SELECT count(*) FROM jsonb_object_keys(args))<>4
    OR jsonb_typeof(args->'requestId') IS DISTINCT FROM 'string'
    OR coalesce(args->>'requestId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(args->'name') IS DISTINCT FROM 'string'
    OR jsonb_typeof(args->'slug') IS DISTINCT FROM 'string'
    OR coalesce(args->>'slug','') !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]$'
    OR args->>'slug' IN ('admin','cms-admin','www','api','auth','hr','mail','support','static','assets')
    OR coalesce(args->>'contentLanguage','') NOT IN ('zh','en')
 THEN RAISE invalid_parameter_value; END IF;
 site_name:=args->>'name';
 slug:=args->>'slug';
 locale:=args->>'contentLanguage';
 request_key:=(args->>'requestId')::uuid;
 IF site_name<>btrim(site_name) OR char_length(site_name) NOT BETWEEN 1 AND 80
    OR site_name ~ '[[:cntrl:]]' OR site_name ~ U&'[\202A-\202E\2066-\2069]'
 THEN RAISE invalid_parameter_value; END IF;
 request_fingerprint:=encode(sha256(convert_to('ecv.owner_setup.v1'||chr(10)||site_name||chr(10)
   ||slug||chr(10)||locale||chr(10),'UTF8')),'hex');

 INSERT INTO site_data.site_domains(site_id,slug,hostname_normalized,kind)
 VALUES(workspace,slug,slug||'.sites.example-cv.com','platform');
 INSERT INTO site_data.site_settings(site_id,default_locale) VALUES(workspace,locale);
 INSERT INTO site_private.owner_setup_names(owner_uid,site_id,request_id,fingerprint,name)
 VALUES(actor.uid,workspace,request_key,request_fingerprint,site_name);
 RETURN jsonb_build_object('state','created','siteId',workspace,'requestId',request_key);
EXCEPTION WHEN unique_violation THEN
 GET STACKED DIAGNOSTICS conflict_name=CONSTRAINT_NAME;
 IF conflict_name IN ('owner_site_slug_key','site_domains_hostname_normalized_key')
 THEN RETURN jsonb_build_object('state','conflict'); END IF;
 RAISE;
END;
$activation$;
REVOKE ALL ON FUNCTION site_api.owner_workspace_setup(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;
SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_setup_executor,ecv_s3_command_writer;
RESET ROLE;

DO $closed$
DECLARE executor oid:='ecv_owner_setup_executor'::regrole;
BEGIN
 IF has_schema_privilege(executor,'site_api','CREATE')
    OR has_schema_privilege('ecv_s3_command_writer','site_api','CREATE')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='site_api.owner_workspace_setup(text,jsonb)'::regprocedure AND proowner=executor AND prosecdef)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid='site_api.owner_workspace_setup(text,jsonb)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'WORKSPACE_ACTIVATION_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_owner_setup_executor,ecv_s3_command_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
