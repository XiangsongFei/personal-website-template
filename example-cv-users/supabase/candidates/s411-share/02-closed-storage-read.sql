BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_database()<>'ecv_s49_r02'
      OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
      OR current_setting('ecv.pdf_share_target',true) IS DISTINCT FROM 's411-share-local-candidate'
      OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)
      OR NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read')
  THEN RAISE insufficient_privilege; END IF;
END;
$guard$;

-- Exposed to Stock Storage's existing authenticated role as a boolean RLS
-- policy only. The private executor is unassumable. No new anon/object ACLs
-- or public bucket settings are introduced.
GRANT USAGE,CREATE ON SCHEMA s49_storage_gate TO ecv_pdf_share_executor;
CREATE FUNCTION s49_storage_gate.allow_pdf_share(bucket text, object_key text, selected_version text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE cfg site_private.pdf_share_runtime; claims jsonb; headers jsonb; trace text;
BEGIN
  IF session_user<>'supabase_storage_admin' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses')<>'' OR current_setting('transaction_isolation')<>'read committed'
     OR bucket IS DISTINCT FROM 'users-site-assets-private' OR selected_version IS NULL
     OR current_setting('storage.operation',true) IS DISTINCT FROM 'storage.object.get_authenticated'
     OR current_setting('request.method',true) IS DISTINCT FROM 'GET'
  THEN RETURN false; END IF;
  claims:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  headers:=nullif(current_setting('request.headers',true),'')::jsonb;
  trace:=headers->>'sb-request-id';
  IF claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
     OR claims->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
     OR coalesce(claims->>'exp','')!~'^[0-9]{1,12}$' OR trace IS NULL OR
     trace!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  THEN RETURN false; END IF;
  IF (claims->>'exp')::bigint<=extract(epoch FROM clock_timestamp()) THEN RETURN false; END IF;
  SELECT * INTO STRICT cfg FROM site_private.pdf_share_runtime WHERE singleton;
  IF NOT cfg.reader_enabled OR claims->>'sub' IS DISTINCT FROM cfg.reader_uid::text
     OR claims->>'session_id' IS DISTINCT FROM cfg.reader_sid::text
     OR NOT site_private.pdf_share_reader_session(cfg.reader_uid,cfg.reader_sid)
  THEN RETURN false; END IF;
  IF NOT EXISTS(
    SELECT FROM site_private.pdf_share_read_leases l JOIN site_private.pdf_shares s ON s.id=l.share_id
    JOIN site_private.s49_files f ON (f.site_id,f.asset_id,f.object_version,f.sha256)=(s.site_id,s.asset_id,s.object_version,s.file_sha256)
    JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version,r.native_version)=
      (s.site_id,s.asset_id,s.object_version,s.native_version)
    WHERE l.trace_id=trace::uuid AND (l.reader_uid,l.reader_sid)=(cfg.reader_uid,cfg.reader_sid)
      AND l.expires_at>clock_timestamp() AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND s.native_version::text=selected_version
      AND object_key=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.pdf'
      AND f.kind IN ('pdf-zh','pdf-en'))
  THEN RETURN false; END IF;
  -- Reuse S4.9's read-only, request-correlated witness. Include only native
  -- service attribution. Token, digest, share ID and user memo stay out.
  RAISE LOG 'S49_NATIVE_SCOPE %',json_build_object('trace',trace,'action','read','key',object_key,
    'bucket',bucket,'version',selected_version,'uid',cfg.reader_uid,'sid',cfg.reader_sid,'sessionUser',session_user,
    'effectiveRole',current_setting('role'),'xid',NULL);
  RETURN true;
EXCEPTION WHEN invalid_text_representation OR no_data_found THEN RETURN false;
END;
$fn$;
ALTER FUNCTION s49_storage_gate.allow_pdf_share(text,text,text) OWNER TO ecv_pdf_share_executor;
REVOKE ALL ON FUNCTION s49_storage_gate.allow_pdf_share(text,text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION s49_storage_gate.allow_pdf_share(text,text,text) TO authenticated;
REVOKE CREATE ON SCHEMA s49_storage_gate FROM ecv_pdf_share_executor;
CREATE POLICY pdf_share_pinned_native_read ON storage.objects FOR SELECT TO authenticated
  USING (NOT is_delete_marker AND bucket_id='users-site-assets-private' AND s49_storage_gate.allow_pdf_share(bucket_id,name,version));
COMMIT;
