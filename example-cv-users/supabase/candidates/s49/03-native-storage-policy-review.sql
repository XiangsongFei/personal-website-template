-- Isolated candidate. Installs closed policies. No run, grant, lease,
-- worker-token provisioning, native object, or role membership is created.
BEGIN;
SET LOCAL search_path=pg_catalog;

DO $guard$
BEGIN
  IF current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses')<>''
     OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
       WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
     OR EXISTS(SELECT FROM site_private.s49_native_runs)
     OR EXISTS(SELECT FROM storage.objects)
     OR EXISTS(SELECT FROM storage.buckets WHERE id<>'users-site-assets-private' OR public IS DISTINCT FROM false)
     OR (SELECT count(*) FROM pg_class WHERE relrowsecurity AND oid IN ('storage.buckets'::regclass,'storage.objects'::regclass))<>2
     OR EXISTS(SELECT FROM pg_policy WHERE polrelid IN ('storage.buckets'::regclass,'storage.objects'::regclass))
     OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='supabase_storage_admin' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
     OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
     OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ecv_s49_storage_service' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
     OR NOT pg_has_role('supabase_storage_admin','ecv_s49_storage_service','SET')
     OR pg_has_role('authenticated','ecv_s49_storage_service','SET')
     OR pg_has_role('authenticator','ecv_s49_storage_service','SET')
  THEN RAISE EXCEPTION 'S49_CLOSED_STORAGE_POLICY_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE ROLE ecv_s49_scope_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE ecv_s49_witness_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE SCHEMA s49_storage_gate AUTHORIZATION ecv_s49_scope_reader;
REVOKE ALL ON SCHEMA s49_storage_gate FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA s49_storage_gate TO authenticated,ecv_s49_storage_service;
GRANT USAGE ON SCHEMA site_private,site_data TO ecv_s49_scope_reader;

-- Only this unassumable role can read policy inputs. The Storage request
-- role receives one boolean function and no access to these relations.
GRANT EXECUTE ON FUNCTION site_private.s49_live_auth_session(uuid,uuid) TO ecv_s49_scope_reader;
GRANT SELECT ON site_private.s49_native_runs,site_private.s49_native_permits,site_private.s49_native_commands,
  site_private.s49_native_leases,site_private.s49_files,site_private.s49_file_operations,site_private.s49_ready_files,
  site_private.business_runtime,site_private.text_publication_runtime,site_private.business_session_grants,
  site_private.user_security_state,site_private.proof_generations,site_private.grant_proofs,
  site_data.sites,site_data.site_members,site_data.site_publications TO ecv_s49_scope_reader;
GRANT EXECUTE ON FUNCTION site_private.s49_native_lease_scope(text,text,text,text,text) TO ecv_s49_scope_reader;

DO $input_policies$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'site_private.s49_native_runs'::regclass,'site_private.s49_native_permits'::regclass,'site_private.s49_native_commands'::regclass,
    'site_private.s49_native_leases'::regclass,'site_private.s49_files'::regclass,'site_private.s49_file_operations'::regclass,
    'site_private.s49_ready_files'::regclass,'site_private.business_runtime'::regclass,'site_private.text_publication_runtime'::regclass,
    'site_private.business_session_grants'::regclass,'site_private.user_security_state'::regclass,'site_private.proof_generations'::regclass,
    'site_private.grant_proofs'::regclass,'site_data.sites'::regclass,'site_data.site_members'::regclass,'site_data.site_publications'::regclass
  ] LOOP
    EXECUTE format(
      'CREATE POLICY s49_storage_scope_input ON %s FOR SELECT TO ecv_s49_scope_reader USING '
      || '(session_user = ''supabase_storage_admin'' AND current_setting(''role'',true) IN (''authenticated'',''ecv_s49_storage_service''))',
      relation);
  END LOOP;
END;
$input_policies$;

CREATE FUNCTION s49_storage_gate.allow_object(bucket text, object_key text, selected_version text, writing boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  action text;
  trace text;
  claims jsonb;
  xid_text text;
BEGIN
  IF session_user<>'supabase_storage_admin' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR bucket IS DISTINCT FROM 'users-site-assets-private' OR writing IS NULL
  THEN RETURN false; END IF;

  IF writing THEN
    IF NOT site_private.s49_native_lease_scope(bucket,object_key,NULL,'create') THEN RETURN false; END IF;
    action:='create';
    xid_text:=pg_current_xact_id()::text;
  ELSIF site_private.s49_native_lease_scope(bucket,object_key,selected_version,'verify') THEN
    action:='verify';
  ELSIF site_private.s49_native_lease_scope(bucket,object_key,selected_version,'read') THEN
    action:='read';
  ELSE
    RETURN false;
  END IF;

  -- Upload authorization is checked twice by upstream Storage. The first
  -- XID is a rolled-back probe. The final probe's parent XID must match the
  -- committed registry row before the observer can attest the actual write.
  -- PostgreSQL emits this evidence even if a probe's savepoint rolls back.
  trace:=current_setting('request.headers')::jsonb->>'sb-request-id';
  claims:=current_setting('request.jwt.claims')::jsonb;
  RAISE LOG 'S49_NATIVE_SCOPE %', json_build_object(
    'trace',trace,'action',action,'key',object_key,'bucket',bucket,'version',selected_version,
    'uid',claims->>'sub','sid',claims->>'session_id','sessionUser',session_user,
    'effectiveRole',current_setting('role'),'xid',xid_text);
  RETURN true;
END;
$fn$;
ALTER FUNCTION s49_storage_gate.allow_object(text,text,text,boolean) OWNER TO ecv_s49_scope_reader;
REVOKE ALL ON FUNCTION s49_storage_gate.allow_object(text,text,text,boolean)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_storage_gate.allow_object(text,text,text,boolean) TO authenticated;

-- Only stock Storage's internal scope may query private bucket settings or
-- complete a create-only registry write. Byte reads and both upload probes
-- continue to run under the ordinary authenticated caller's policies.
CREATE FUNCTION s49_storage_gate.allow_registry_create(bucket text, object_key text, registry_owner text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT registry_owner IS NOT NULL
    AND site_private.s49_native_lease_scope(bucket,object_key,NULL,'create',registry_owner);
$fn$;
ALTER FUNCTION s49_storage_gate.allow_registry_create(text,text,text) OWNER TO ecv_s49_scope_reader;
REVOKE ALL ON FUNCTION s49_storage_gate.allow_registry_create(text,text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_storage_gate.allow_registry_create(text,text,text) TO ecv_s49_storage_service;

-- A registry role decision is separate from the caller's rolled-back probes.
-- The witness only accepts this record if both roles share the same XID and
-- an independent read finds the version in that committed transaction.
CREATE FUNCTION s49_storage_gate.attest_registry_insert(bucket text, object_key text, registry_owner text, native_version text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
  IF current_user<>'ecv_s49_storage_service'
     OR NOT s49_storage_gate.allow_registry_create(bucket,object_key,registry_owner)
  THEN RETURN false; END IF;

  RAISE LOG 'S49_NATIVE_REGISTRY %', json_build_object(
    'trace',current_setting('request.headers')::jsonb->>'sb-request-id',
    'key',object_key,'bucket',bucket,'version',native_version,'uid',registry_owner,
    'sessionUser',session_user,'effectiveRole',current_user,'xid',pg_current_xact_id()::text);
  RETURN true;
END;
$fn$;
REVOKE ALL ON FUNCTION s49_storage_gate.attest_registry_insert(text,text,text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_storage_gate.attest_registry_insert(text,text,text,text) TO ecv_s49_storage_service;

CREATE FUNCTION s49_storage_gate.allow_bucket_settings(bucket text, public_bucket boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT coalesce(
    session_user='supabase_storage_admin' AND current_user='ecv_s49_storage_service'
    AND bucket='users-site-assets-private' AND NOT public_bucket AND (
      (current_setting('storage.operation',true),current_setting('request.method',true))=
        ('storage.object.upload','POST') AND starts_with(current_setting('request.path',true),'/object/'||bucket||'/')
      OR (current_setting('storage.operation',true),current_setting('request.method',true))=
        ('storage.object.get_authenticated','GET') AND starts_with(current_setting('request.path',true),'/object/authenticated/'||bucket||'/')
    ),false);
$fn$;
REVOKE ALL ON FUNCTION s49_storage_gate.allow_bucket_settings(text,boolean)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_storage_gate.allow_bucket_settings(text,boolean) TO ecv_s49_storage_service;

-- Stock migrations use DB_SERVICE_ROLE as a grant target. Retain only the
-- explicit privileges this disposable private file workflow uses.
REVOKE ALL ON ALL TABLES IN SCHEMA storage FROM ecv_s49_storage_service;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA storage FROM ecv_s49_storage_service;
REVOKE ALL ON ALL ROUTINES IN SCHEMA storage FROM ecv_s49_storage_service;
GRANT USAGE ON SCHEMA storage TO ecv_s49_storage_service;
GRANT SELECT(id,public,file_size_limit,allowed_mime_types,versioning_status),UPDATE(versioning_status)
  ON storage.buckets TO ecv_s49_storage_service;
GRANT SELECT,INSERT,UPDATE(archived_at) ON storage.objects TO ecv_s49_storage_service;
CREATE POLICY s49_bucket_settings ON storage.buckets FOR SELECT TO ecv_s49_storage_service
  USING (s49_storage_gate.allow_bucket_settings(id,public));
-- SELECT FOR SHARE needs UPDATE permission and an UPDATE row policy.
-- WITH CHECK false permits the lock but blocks changes.
CREATE POLICY s49_bucket_lock ON storage.buckets FOR UPDATE TO ecv_s49_storage_service
  USING (s49_storage_gate.allow_bucket_settings(id,public)) WITH CHECK (false);
CREATE POLICY s49_registry_current ON storage.objects FOR SELECT TO ecv_s49_storage_service
  USING (archived_at IS NULL AND s49_storage_gate.allow_registry_create(bucket_id,name,owner_id));
CREATE POLICY s49_registry_lock ON storage.objects FOR UPDATE TO ecv_s49_storage_service
  USING (archived_at IS NULL AND s49_storage_gate.allow_registry_create(bucket_id,name,owner_id)) WITH CHECK (false);
CREATE POLICY s49_registry_insert ON storage.objects FOR INSERT TO ecv_s49_storage_service
  WITH CHECK (archived_at IS NULL AND is_versioned AND NOT is_delete_marker
    AND owner::text=owner_id AND version~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND s49_storage_gate.attest_registry_insert(bucket_id,name,owner_id,version));

-- Start from a closed object ACL in this empty, single-bucket candidate.
-- Upstream may have populated privileges for its installation role defaults.
REVOKE ALL ON storage.objects FROM PUBLIC,anon,authenticated,authenticator;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT,INSERT ON storage.objects TO authenticated;
GRANT USAGE ON SCHEMA storage TO ecv_s49_witness_login;
GRANT SELECT ON storage.objects TO ecv_s49_witness_login;
CREATE POLICY s49_committed_registry_read ON storage.objects
  FOR SELECT TO ecv_s49_witness_login USING (
    bucket_id='users-site-assets-private' AND session_user='ecv_s49_witness_login'
    AND current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL
    AND current_setting('transaction_read_only')='on'
  );
CREATE POLICY s49_native_create ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id='users-site-assets-private' AND s49_storage_gate.allow_object(bucket_id,name,NULL,true));
CREATE POLICY s49_native_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='users-site-assets-private' AND s49_storage_gate.allow_object(bucket_id,name,version,false));
COMMIT;
