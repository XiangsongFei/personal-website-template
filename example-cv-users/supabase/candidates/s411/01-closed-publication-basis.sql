-- Internal S4.11 candidate. Apply only to an approved, closed isolated target.
-- Installs no exposed RPC, anonymous projection or operational capability.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
     OR current_database()<>'ecv_s411_local'
     OR current_setting('ecv.s411_target',true) IS DISTINCT FROM 's411-local-candidate'
     OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR current_setting('server_version_num')::integer / 10000 <> 17
     OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime
                    WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
     OR NOT EXISTS (SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS (SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS (SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
     OR has_schema_privilege('ecv_s3_command_writer','site_private','CREATE')
     OR to_regprocedure('site_private.s410_exact_parent_grant(uuid,uuid,uuid)') IS NULL
  THEN RAISE EXCEPTION 'S411_CLOSED_LOCAL_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

GRANT CREATE ON SCHEMA site_private TO ecv_s3_command_writer;
CREATE TABLE site_private.s411_publication_runtime (
  singleton boolean PRIMARY KEY CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.s411_publication_runtime VALUES (true,false);
CREATE TABLE site_private.s411_publication_grants (
  site_id uuid NOT NULL,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  business_grant_id uuid NOT NULL REFERENCES site_private.business_session_grants(id) ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at>opened_at AND expires_at<=opened_at+interval '30 minutes'),
  revoked_at timestamptz,
  PRIMARY KEY (site_id,owner_sid,business_grant_id),
  FOREIGN KEY (site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.s411_publication_runtime OWNER TO ecv_s3_owner;
ALTER TABLE site_private.s411_publication_grants OWNER TO ecv_s3_owner;
ALTER TABLE site_private.s411_publication_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s411_publication_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.s411_publication_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s411_publication_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.s411_publication_runtime,site_private.s411_publication_grants
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.s411_publication_runtime,site_private.s411_publication_grants TO ecv_s3_command_writer;
CREATE POLICY s411_config_read ON site_private.s411_publication_runtime FOR SELECT TO ecv_s3_command_writer USING (true);
CREATE POLICY s411_subject_read ON site_private.s411_publication_grants FOR SELECT TO ecv_s3_command_writer
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
         AND owner_uid=site_private.request_uid());

-- Column UPDATE privilege permits SELECT FOR SHARE. The policies reject
-- UPDATE itself. Operator revocation and shutdown acquire conflicting locks.
GRANT UPDATE(enabled) ON site_private.s411_publication_runtime TO ecv_s3_command_writer;
GRANT UPDATE(revoked_at) ON site_private.s411_publication_grants TO ecv_s3_command_writer;
CREATE POLICY s411_config_lock ON site_private.s411_publication_runtime FOR UPDATE TO ecv_s3_command_writer
  USING (singleton) WITH CHECK (false);
CREATE POLICY s411_subject_lock ON site_private.s411_publication_grants FOR UPDATE TO ecv_s3_command_writer
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
         AND owner_uid=site_private.request_uid()) WITH CHECK (false);

CREATE FUNCTION site_private.s411_assert_publication(target uuid, owner_uid uuid, owner_sid uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR NOT site_private.business_site_complete(target)
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM site_private.s411_publication_runtime WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PUBLICATION_DISABLED' USING ERRCODE='PT503'; END IF;
  PERFORM 1 FROM site_private.s411_publication_grants g
    WHERE (g.site_id,g.owner_uid,g.owner_sid)=(target,s411_assert_publication.owner_uid,s411_assert_publication.owner_sid)
      AND g.revoked_at IS NULL AND g.opened_at<=clock_timestamp() AND g.expires_at>clock_timestamp()
      AND site_private.s410_exact_parent_grant(g.business_grant_id,g.owner_uid,g.owner_sid)
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
END;
$fn$;

-- S3.6 Introduction and S4.7 text writers take this same site lock. The vector
-- and payload are read in one SQL statement after acquiring it. The writer must
-- validate this basis and persist the snapshot before releasing the lock.
CREATE FUNCTION site_private.s411_capture_publication_basis(target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE who record; capture jsonb;
BEGIN
  SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('siteId',s.id,'draftRevision',s.draft_revision,
    'publicationRevision',p.publication_revision,'snapshotId',p.snapshot_id,'publicationState',p.state,
    'introduction',d.payload,'sections',sections.items)
    INTO STRICT capture
    FROM site_data.sites s
    JOIN site_data.site_publications p ON p.site_id=s.id
    JOIN site_data.draft_revisions d ON d.site_id=s.id AND d.site_revision=s.draft_revision
      AND d.section_key='introduction' AND d.section_revision=s.draft_revision
    JOIN site_data.section_state t ON t.site_id=s.id AND t.section_key='introduction' AND t.revision=d.section_revision
    CROSS JOIN LATERAL (
      SELECT jsonb_object_agg(k.section,jsonb_build_object('revision',coalesce(v.revision,0),'content',v.content)) AS items
      FROM unnest(ARRAY['profile','contact','links','site-text','education','experience','projects','skills','awards']) AS k(section)
      LEFT JOIN LATERAL (
        SELECT r.revision,r.content FROM site_private.resume_text_revisions r
        WHERE r.site_id=s.id AND r.section=k.section ORDER BY r.revision DESC LIMIT 1
      ) v ON true
    ) sections
    WHERE s.id=target;
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
  RETURN capture;
END;
$fn$;
ALTER FUNCTION site_private.s411_assert_publication(uuid,uuid,uuid) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_private.s411_capture_publication_basis(uuid) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s411_assert_publication(uuid,uuid,uuid),site_private.s411_capture_publication_basis(uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
REVOKE CREATE ON SCHEMA site_private FROM ecv_s3_command_writer;
COMMIT;
