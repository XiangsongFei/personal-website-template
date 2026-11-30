-- Closed public DTO candidate for the verified isolated domain only.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
    OR current_database()<>'ecv_s411_local'
    OR current_setting('ecv.s411_target',true) IS DISTINCT FROM 's411-local-candidate'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')::integer / 10000<>17
    OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
        WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR has_function_privilege('anon','public.read_public_text(text,text)','EXECUTE')
    OR has_schema_privilege('ecv_s36_public_reader','public','CREATE')
    OR has_schema_privilege('ecv_s36_public_reader','site_private','CREATE')
  THEN RAISE EXCEPTION 'S411_CLOSED_LOCAL_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

GRANT SELECT(site_id,snapshot_id,public_text) ON site_private.s411_snapshot_text TO ecv_s36_public_reader;
GRANT SELECT(s411_extended,source_draft_revision) ON site_data.published_snapshots TO ecv_s36_public_reader;
GRANT SELECT(is_primary) ON site_data.site_domains TO ecv_s36_public_reader;
CREATE POLICY s411_current_public_material ON site_private.s411_snapshot_text
  FOR SELECT TO ecv_s36_public_reader USING (
    site_private.s36_public_site_visible(site_id)
    AND EXISTS(SELECT FROM site_data.site_publications p
      WHERE (p.site_id,p.snapshot_id)=(s411_snapshot_text.site_id,s411_snapshot_text.snapshot_id)
        AND p.state='published'));

GRANT CREATE ON SCHEMA public TO ecv_s36_public_reader;
GRANT CREATE ON SCHEMA site_private TO ecv_s36_public_reader;
CREATE FUNCTION site_private.s411_project_public_snapshot(approved jsonb,legacy jsonb,draft_revision bigint) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT jsonb_build_object(
      'zh',jsonb_build_object('name',coalesce(approved #>> '{zh,name}',''),
        'introduction',coalesce(approved #>> '{zh,introduction}',
          CASE WHEN draft_revision=0 AND legacy #>> '{entries,0,translations,zh}'='请填写个人介绍。'
            AND legacy #>> '{entries,0,translations,en}'='Add your introduction.' THEN ''
          ELSE legacy #>> '{entries,0,translations,zh}' END,'')),
      'en',jsonb_build_object('name',coalesce(approved #>> '{en,name}',''),
        'introduction',coalesce(approved #>> '{en,introduction}',
          CASE WHEN draft_revision=0 AND legacy #>> '{entries,0,translations,zh}'='请填写个人介绍。'
            AND legacy #>> '{entries,0,translations,en}'='Add your introduction.' THEN ''
          ELSE legacy #>> '{entries,0,translations,en}' END,'')));
$fn$;
ALTER FUNCTION site_private.s411_project_public_snapshot(jsonb,jsonb,bigint) OWNER TO ecv_s36_public_reader;
REVOKE ALL ON FUNCTION site_private.s411_project_public_snapshot(jsonb,jsonb,bigint) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.s411_project_public_snapshot(jsonb,jsonb,bigint) TO ecv_s3_command_writer;
REVOKE CREATE ON SCHEMA site_private FROM ecv_s36_public_reader;

CREATE FUNCTION public.s411_public_snapshot(hostname text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  IF hostname IS NULL OR hostname !~ '^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$'
  THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;
  -- Join to the live pointer each time. A withdrawn or remapped site immediately
  -- loses access through this lookup, regardless of pending delivery state.
  SELECT site_private.s411_project_public_snapshot(x.public_text,n.payload,n.source_draft_revision)
    INTO result
    FROM site_data.site_domains d
    JOIN site_data.site_publications p ON p.site_id=d.site_id AND p.state='published'
    JOIN site_data.published_snapshots n ON (n.site_id,n.id)=(p.site_id,p.snapshot_id)
    LEFT JOIN site_private.s411_snapshot_text x ON (x.site_id,x.snapshot_id)=(p.site_id,p.snapshot_id)
    WHERE d.hostname_normalized=hostname AND d.is_primary AND d.state='active' AND d.verified_at IS NOT NULL
      AND (NOT n.s411_extended OR x.public_text IS NOT NULL)
      AND site_private.s36_public_site_visible(d.site_id);
  IF result IS NULL THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;
  RETURN result;
END;
$fn$;
ALTER FUNCTION public.s411_public_snapshot(text) OWNER TO ecv_s36_public_reader;
REVOKE ALL ON FUNCTION public.s411_public_snapshot(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
REVOKE CREATE ON SCHEMA public FROM ecv_s36_public_reader;
COMMIT;
