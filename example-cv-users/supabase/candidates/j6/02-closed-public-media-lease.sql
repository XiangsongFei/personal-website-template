-- Independent J6 native read path. Read leases bind the current live release and
-- a fixed image version. No permission to read PDF, list objects, or write bytes.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('ecv.j6_target',true) IS DISTINCT FROM 'j6-closed-local-candidate'
    OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled)
    OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
  THEN RAISE EXCEPTION 'J6_CLOSED_MEDIA_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE ROLE ecv_j6_media_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA site_private,site_api,s49_storage_gate TO ecv_j6_media_reader;
GRANT EXECUTE ON FUNCTION site_api.j6_current_public_release(text),site_private.s49_live_auth_session(uuid,uuid) TO ecv_j6_media_reader;

CREATE TABLE site_private.j6_media_runtime (
  singleton boolean PRIMARY KEY CHECK(singleton),
  enabled boolean NOT NULL DEFAULT false,
  reader_uid uuid,
  reader_sid uuid,
  CHECK ((reader_uid IS NULL)=(reader_sid IS NULL) AND (NOT enabled OR reader_uid IS NOT NULL))
);
INSERT INTO site_private.j6_media_runtime(singleton) VALUES(true);
CREATE TABLE site_private.j6_media_read_leases (
  trace_id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  hostname text NOT NULL,
  snapshot_id uuid NOT NULL,
  publication_revision bigint NOT NULL,
  reference_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  native_version uuid NOT NULL,
  object_path text NOT NULL,
  reader_uid uuid NOT NULL,
  reader_sid uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY(site_id,snapshot_id) REFERENCES site_private.j6_release_material(site_id,snapshot_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.j6_media_runtime OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j6_media_read_leases OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j6_media_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_media_read_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_media_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_media_read_leases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j6_media_runtime,site_private.j6_media_read_leases FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,UPDATE(enabled) ON site_private.j6_media_runtime TO ecv_j6_media_reader;
GRANT SELECT,INSERT ON site_private.j6_media_read_leases TO ecv_j6_media_reader;
CREATE POLICY j6_media_config ON site_private.j6_media_runtime FOR SELECT TO ecv_j6_media_reader USING(singleton);
CREATE POLICY j6_media_config_lock ON site_private.j6_media_runtime FOR UPDATE TO ecv_j6_media_reader USING(singleton) WITH CHECK(false);
CREATE POLICY j6_media_lease_read ON site_private.j6_media_read_leases FOR SELECT TO ecv_j6_media_reader USING(true);
CREATE POLICY j6_media_lease_issue ON site_private.j6_media_read_leases FOR INSERT TO ecv_j6_media_reader
  WITH CHECK(session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');

CREATE FUNCTION site_private.j6_live_media(hostname text,target uuid,release_id uuid,published_revision bigint,reference_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE current_release jsonb; selected_slot text; selected jsonb;
BEGIN
  current_release:=site_api.j6_current_public_release(hostname);
  IF (current_release->>'siteId',current_release->>'snapshotId',current_release->>'publicationRevision')
    IS DISTINCT FROM (target::text,release_id::text,published_revision::text)
  THEN RETURN NULL; END IF;
  SELECT item->>'slot' INTO STRICT selected_slot FROM jsonb_array_elements(current_release->'references') item
    WHERE item->>'referenceId'=reference_id::text;
  SELECT item INTO STRICT selected FROM jsonb_array_elements(current_release->'snapshot'->'material'->'files') item
    WHERE item->>'slot'=selected_slot AND item->>'kind' IN ('avatar','image');
  RETURN selected;
EXCEPTION WHEN no_data_found OR SQLSTATE 'PT404' THEN RETURN NULL;
END;
$fn$;

CREATE FUNCTION site_api.j6_public_image_lease(trace_id uuid,hostname text,target uuid,release_id uuid,published_revision bigint,
  reference_id uuid,asset_id uuid,native_version uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE cfg site_private.j6_media_runtime%ROWTYPE; claims jsonb; asset jsonb; name text; expires timestamptz;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses')<>'' OR current_setting('transaction_isolation')<>'read committed'
     OR trace_id IS NULL OR target IS NULL OR release_id IS NULL OR published_revision IS NULL
     OR reference_id IS NULL OR asset_id IS NULL OR native_version IS NULL
  THEN RAISE EXCEPTION 'J6_IMAGE_DENIED' USING ERRCODE='42501'; END IF;
  claims:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  SELECT * INTO cfg FROM site_private.j6_media_runtime WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND OR claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
    OR claims->>'iss' IS DISTINCT FROM 'https://users.auth.example.invalid/auth/v1' OR claims->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR coalesce(claims->>'exp','') !~ '^[0-9]{1,12}$'
    OR claims->>'sub' IS DISTINCT FROM cfg.reader_uid::text OR claims->>'session_id' IS DISTINCT FROM cfg.reader_sid::text
    OR NOT site_private.s49_live_auth_session(cfg.reader_uid,cfg.reader_sid)
  THEN RAISE EXCEPTION 'J6_IMAGE_DENIED' USING ERRCODE='42501'; END IF;
  IF (claims->>'exp')::bigint<=extract(epoch FROM clock_timestamp())
  THEN RAISE EXCEPTION 'J6_IMAGE_DENIED' USING ERRCODE='42501'; END IF;
  asset:=site_private.j6_live_media(hostname,target,release_id,published_revision,reference_id);
  IF (asset->>'assetId',asset->>'nativeVersion') IS DISTINCT FROM (asset_id::text,native_version::text)
  THEN RAISE EXCEPTION 'J6_IMAGE_MISSING' USING ERRCODE='PT404'; END IF;
  name:=target::text||'/'||asset_id::text||'/'||((asset->>'objectVersion')::uuid)::text||'.png';
  expires:=clock_timestamp()+interval '5 seconds';
  INSERT INTO site_private.j6_media_read_leases VALUES (trace_id,target,hostname,release_id,published_revision,reference_id,
    asset_id,native_version,name,cfg.reader_uid,cfg.reader_sid,expires);
  RETURN jsonb_build_object('traceId',trace_id,'objectPath',name,'version',native_version,'expiresAt',floor(extract(epoch FROM expires)*1000));
END;
$fn$;

CREATE FUNCTION s49_storage_gate.allow_j6_public_image(bucket text,object_key text,selected_version text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE cfg site_private.j6_media_runtime%ROWTYPE; lease site_private.j6_media_read_leases%ROWTYPE; claims jsonb; trace text; asset jsonb;
BEGIN
  IF session_user<>'supabase_storage_admin' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('transaction_isolation')<>'read committed' OR bucket IS DISTINCT FROM 'users-site-assets-private'
    OR selected_version IS NULL OR current_setting('storage.operation',true) IS DISTINCT FROM 'storage.object.get_authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'GET'
  THEN RETURN false; END IF;
  claims:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  trace:=nullif(current_setting('request.headers',true),'')::jsonb->>'sb-request-id';
  IF trace IS NULL OR trace !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
    OR claims->>'iss' IS DISTINCT FROM 'https://users.auth.example.invalid/auth/v1' OR claims->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR coalesce(claims->>'exp','') !~ '^[0-9]{1,12}$'
  THEN RETURN false; END IF;
  IF (claims->>'exp')::bigint<=extract(epoch FROM clock_timestamp()) THEN RETURN false; END IF;
  SELECT * INTO cfg FROM site_private.j6_media_runtime WHERE singleton AND enabled;
  IF NOT FOUND OR (claims->>'sub',claims->>'session_id') IS DISTINCT FROM (cfg.reader_uid::text,cfg.reader_sid::text)
    OR NOT site_private.s49_live_auth_session(cfg.reader_uid,cfg.reader_sid)
  THEN RETURN false; END IF;
  SELECT * INTO lease FROM site_private.j6_media_read_leases l WHERE l.trace_id=trace::uuid
    AND (l.reader_uid,l.reader_sid)=(cfg.reader_uid,cfg.reader_sid) AND l.expires_at>clock_timestamp()
    AND (l.object_path,l.native_version::text)=(object_key,selected_version);
  IF NOT FOUND THEN RETURN false; END IF;
  asset:=site_private.j6_live_media(lease.hostname,lease.site_id,lease.snapshot_id,lease.publication_revision,lease.reference_id);
  RETURN (asset->>'assetId',asset->>'nativeVersion') IS NOT DISTINCT FROM (lease.asset_id::text,lease.native_version::text);
EXCEPTION WHEN invalid_text_representation OR no_data_found THEN RETURN false;
END;
$fn$;
ALTER FUNCTION site_private.j6_live_media(text,uuid,uuid,bigint,uuid) OWNER TO ecv_j6_media_reader;
ALTER FUNCTION site_api.j6_public_image_lease(uuid,text,uuid,uuid,bigint,uuid,uuid,uuid) OWNER TO ecv_j6_media_reader;
ALTER FUNCTION s49_storage_gate.allow_j6_public_image(text,text,text) OWNER TO ecv_j6_media_reader;
REVOKE ALL ON FUNCTION site_private.j6_live_media(text,uuid,uuid,bigint,uuid),
  site_api.j6_public_image_lease(uuid,text,uuid,uuid,bigint,uuid,uuid,uuid),s49_storage_gate.allow_j6_public_image(text,text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_storage_gate.allow_j6_public_image(text,text,text) TO authenticated;
CREATE POLICY j6_public_image_read ON storage.objects FOR SELECT TO authenticated
  USING (NOT is_delete_marker AND bucket_id='users-site-assets-private'
    AND s49_storage_gate.allow_j6_public_image(bucket_id,name,version));
COMMIT;
