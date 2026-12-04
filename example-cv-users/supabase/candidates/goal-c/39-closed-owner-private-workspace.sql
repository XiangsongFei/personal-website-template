-- Prepare the existing Owner site identity without creating website settings or a domain.
-- Apply only after the frozen 38-stage installation. The application RPC remains closed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_command_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>2
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'PRIVATE_WORKSPACE_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_s3_command_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR to_regprocedure('site_private.accept_publication_invalidation(uuid,uuid,bigint,text,text)') IS NULL
    OR (SELECT count(*) FROM pg_class c WHERE c.oid IN
       ('site_data.sites'::regclass,'site_data.site_members'::regclass,'site_data.site_publications'::regclass,
        'site_data.site_domains'::regclass,'site_data.site_settings'::regclass)
       AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>5
    OR EXISTS(SELECT FROM (VALUES
       ('site_api.create_site(jsonb)','ecv_s3_command_writer','018ada4d6b24342710fe2619f470490a4d253a5e2b626da5b9e649d3f3402fde'),
       ('site_api.get_my_site()','ecv_s3_command_writer','4b842a6e004ea5ba234f2f7a1a17aeeae47171126bf5cd0e6a1a13fa2bc536db'),
       ('site_private.lock_business_qualification()','ecv_s3_grant_writer','325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
     ) expected(signature,owner_name,body_hash)
     WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
        AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash))
 THEN RAISE EXCEPTION 'PRIVATE_WORKSPACE_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
GRANT CREATE ON SCHEMA site_api TO ecv_s3_command_writer;
RESET ROLE;
SET LOCAL ROLE ecv_s3_command_writer;
CREATE FUNCTION site_api.prepare_owner_workspace() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $workspace$
DECLARE
 actor record;
 workspace uuid;
 entry uuid;
 operation_id uuid;
 preparation_key uuid;
 response jsonb;
 baseline jsonb;
BEGIN
 IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE insufficient_privilege; END IF;

 -- The same Owner lock serializes legacy creation and concurrent first-workspace requests.
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 workspace:=(site_api.get_my_site()->'site'->>'id')::uuid;
 IF workspace IS NOT NULL THEN RETURN jsonb_build_object('siteId',workspace); END IF;

 -- Keep the current site_id based drafts, Owner RLS and revision-zero contract.
 -- Formal settings and domain rows are inserted only by the later activation command.
 INSERT INTO site_data.sites(owner_auth_user_id) VALUES(actor.uid) RETURNING id INTO workspace;
 INSERT INTO site_data.site_members(site_id,auth_user_id,role,state) VALUES(workspace,actor.uid,'owner','active');
 INSERT INTO site_data.site_publications(site_id,changed_by) VALUES(workspace,actor.uid);
 INSERT INTO site_data.site_locales(site_id,locale) VALUES(workspace,'zh'),(workspace,'en');
 INSERT INTO site_data.section_state(site_id,section_key) VALUES(workspace,'introduction');
 INSERT INTO site_data.intro_entries(site_id,position) VALUES(workspace,0) RETURNING id INTO entry;
 INSERT INTO site_data.intro_translations(site_id,parent_id,locale,text)
 VALUES(workspace,entry,'zh','请填写个人介绍。'),(workspace,entry,'en','Add your introduction.');

 preparation_key:=gen_random_uuid();
 response:=jsonb_build_object('schema_version',1,'request_id',preparation_key,'site_id',workspace,'persisted',true,
   'publication',jsonb_build_object('state','unpublished','snapshot_id',NULL,'publication_revision',0));
 INSERT INTO site_private.operation_requests(site_id,actor_auth_user_id,actor_session_id,operation,request_id,
   payload_digest,state,result_schema_version,result,expires_at)
 VALUES(workspace,actor.uid,actor.sid,'create_site',preparation_key,
   encode(sha256(convert_to('ecv.private_workspace.v1','UTF8')),'hex'),'succeeded',1,response,
   clock_timestamp()+interval '7 days') RETURNING id INTO operation_id;
 baseline:=jsonb_build_object('schema_version',1,'entries',jsonb_build_array(jsonb_build_object('id',entry,'position',0,
   'translations',jsonb_build_object('zh','请填写个人介绍。','en','Add your introduction.'))));
 INSERT INTO site_data.draft_revisions(site_id,site_revision,section_key,section_revision,schema_version,
   payload,digest,actor_auth_user_id,operation_id)
 VALUES(workspace,0,'introduction',0,1,baseline,encode(extensions.digest(convert_to(baseline::text,'UTF8'),'sha256'),'hex'),actor.uid,operation_id);
 INSERT INTO site_private.site_audit_events(site_id,actor_auth_user_id,action,section,operation_id,result)
 VALUES(workspace,actor.uid,'create_site','introduction',operation_id,'succeeded');
 SET CONSTRAINTS site_data.sites_integrity,site_data.members_integrity,site_data.publications_integrity IMMEDIATE;
 IF NOT site_private.business_site_complete(workspace) THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('siteId',workspace);
END;
$workspace$;
REVOKE ALL ON FUNCTION site_api.prepare_owner_workspace() FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;
SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_api FROM ecv_s3_command_writer;
RESET ROLE;

DO $closed$
DECLARE executor oid:='ecv_s3_command_writer'::regrole;
BEGIN
 IF has_schema_privilege(executor,'site_api','CREATE')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='site_api.prepare_owner_workspace()'::regprocedure AND proowner=executor AND prosecdef)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid='site_api.prepare_owner_workspace()'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'PRIVATE_WORKSPACE_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_s3_owner,ecv_s3_command_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
