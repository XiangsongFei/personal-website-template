-- Extends the closed S4.10 history reader after S4.11 01-03.
-- History keeps its independent Owner/Session/Grant checks and its existing cursor.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
    OR current_database()<>'ecv_s411_local'
    OR current_setting('ecv.s411_target',true) IS DISTINCT FROM 's411-local-candidate'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')::integer / 10000<>17
    OR NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
    OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
        WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR to_regprocedure('site_private.s410_publication_events(uuid,boolean)') IS NULL
    OR to_regprocedure('site_private.s410_publication_detail(uuid,bigint)') IS NULL
    OR has_schema_privilege('ecv_s3_command_writer','site_private','CREATE')
  THEN RAISE EXCEPTION 'S411_CLOSED_LOCAL_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION site_private.s410_publication_events(target uuid, activity boolean)
RETURNS TABLE(row_id text,row_at timestamptz,row_action text,row_revision bigint,related text)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  WITH trusted AS (
    SELECT p.publication_revision,p.snapshot_id,p.state,p.changed_at,previous.state AS previous_state,
      min(p.publication_revision) OVER (PARTITION BY p.snapshot_id) AS first_snapshot_revision
    FROM site_private.publication_revisions p
    JOIN site_private.text_publication_audit a ON (a.site_id,a.operation_id,a.publication_revision)=
      (p.site_id,p.operation_id,p.publication_revision)
    LEFT JOIN site_private.publication_revisions previous ON (previous.site_id,previous.publication_revision)=
      (p.site_id,p.previous_revision)
    WHERE p.site_id=target AND site_private.s410_site_granted(target)
      AND a.action=CASE p.state WHEN 'published' THEN 'publish_site' ELSE 'unpublish_site' END
  )
  SELECT CASE WHEN activity THEN 'publication-event:' ELSE 'publication:' END||t.publication_revision,
    t.changed_at,
    CASE WHEN t.state='unpublished' THEN 'unpublish' WHEN t.previous_state IS NULL THEN 'publish'
      WHEN t.previous_state='unpublished' THEN 'republish' ELSE 'update-publication' END,
    t.publication_revision,
    CASE WHEN t.snapshot_id IS NOT NULL THEN 'publication:'||t.first_snapshot_revision END
  FROM trusted t
  WHERE activity OR (t.snapshot_id IS NOT NULL AND t.publication_revision=t.first_snapshot_revision);
$fn$;

CREATE OR REPLACE FUNCTION site_private.s410_publication_detail(target uuid, requested bigint)
RETURNS TABLE(row_at timestamptz, body jsonb)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT e.row_at,site_private.s411_project_public_snapshot(x.public_text,n.payload,n.source_draft_revision)
  FROM site_private.s410_publication_events(target,false) e
  JOIN site_private.publication_revisions p ON (p.site_id,p.publication_revision)=(target,e.row_revision)
  JOIN site_data.published_snapshots n ON (n.site_id,n.id)=(target,p.snapshot_id)
  LEFT JOIN site_private.s411_snapshot_text x ON (x.site_id,x.snapshot_id)=(target,n.id)
  WHERE e.row_revision=requested AND (NOT n.s411_extended OR x.public_text IS NOT NULL);
$fn$;

REVOKE ALL ON FUNCTION site_private.s410_publication_events(uuid,boolean),site_private.s410_publication_detail(uuid,bigint)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
