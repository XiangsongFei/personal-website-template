-- Independent J5 development candidate. Apply only after closed J5 metadata and S4.10 history.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';

DO $target$
BEGIN
  IF current_database() <> 'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses') <> ''
    OR current_setting('ecv.j5_target',true) IS DISTINCT FROM 'j5-closed-local-candidate'
    OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS (SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
    OR EXISTS (SELECT FROM site_private.s410_history_runtime WHERE read_enabled)
  THEN RAISE EXCEPTION 'J5_CLOSED_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$target$;

CREATE TABLE site_private.j5_site_versions (
  site_id uuid NOT NULL,
  version_id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120 AND name !~ '[[:cntrl:]]'),
  actor_uid uuid NOT NULL,
  actor_sid uuid NOT NULL,
  request_id uuid NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  basis jsonb NOT NULL,
  material jsonb NOT NULL,
  PRIMARY KEY (site_id,version_id),
  UNIQUE (site_id,request_id),
  FOREIGN KEY (site_id,actor_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
CREATE INDEX j5_site_version_order ON site_private.j5_site_versions (site_id,occurred_at DESC,version_id DESC);
CREATE TABLE site_private.j5_version_files (
  site_id uuid NOT NULL,
  version_id uuid NOT NULL,
  slot text NOT NULL,
  asset_id uuid NOT NULL,
  PRIMARY KEY (site_id,version_id,slot),
  FOREIGN KEY (site_id,version_id) REFERENCES site_private.j5_site_versions(site_id,version_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id,asset_id) REFERENCES site_private.s49_ready_files(site_id,asset_id) ON DELETE RESTRICT
);

ALTER TABLE site_private.j5_site_versions OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_version_files OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_site_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_version_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_site_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_version_files FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j5_site_versions,site_private.j5_version_files FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT, INSERT ON site_private.j5_site_versions TO ecv_s3_command_writer;
GRANT INSERT ON site_private.j5_version_files TO ecv_s3_command_writer;
GRANT SELECT (kind,byte_size,sha256) ON site_private.s49_files TO ecv_s3_command_writer;
GRANT SELECT (site_id,asset_id,object_version,native_version) ON site_private.s49_ready_files TO ecv_s3_command_writer;
CREATE POLICY j5_version_ready_read ON site_private.s49_ready_files FOR SELECT TO ecv_s3_command_writer
  USING (site_private.s410_site_granted(site_id));
CREATE POLICY j5_version_read ON site_private.j5_site_versions FOR SELECT TO ecv_s3_command_writer
  USING (site_private.s410_site_granted(site_id));
CREATE POLICY j5_version_append ON site_private.j5_site_versions FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (actor_uid=site_private.request_uid() AND site_private.s410_site_granted(site_id));
CREATE POLICY j5_version_file_append ON site_private.j5_version_files FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (site_private.s410_site_granted(site_id));

-- Retain the site lock and S4.9's native reference lock until COMMIT.
-- Read the ten sections and file projections at one statement snapshot.
CREATE FUNCTION site_private.j5_locked_version_material(target uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  WITH draft AS (
    SELECT d.payload AS introduction,d.section_revision AS intro_revision
    FROM site_data.sites s JOIN site_data.draft_revisions d
      ON d.site_id=s.id AND d.site_revision=s.draft_revision AND d.section_revision=s.draft_revision
    JOIN site_data.section_state t ON (t.site_id,t.section_key,t.revision)=(s.id,'introduction',d.section_revision)
    WHERE s.id=target AND d.section_key='introduction'
  ), text_basis AS (
    SELECT
      jsonb_object_agg(k.section,coalesce(r.revision,0)) AS revisions,
      jsonb_object_agg(k.section,r.content) AS items
    FROM unnest(ARRAY['profile','contact','links','site-text','education','experience','projects','skills','awards']) AS k(section)
    LEFT JOIN LATERAL (
      SELECT p.revision,p.content FROM site_private.resume_text_revisions p
      WHERE p.site_id=target AND p.section=k.section ORDER BY p.revision DESC LIMIT 1
    ) r ON true
  ), ref_basis AS (
    SELECT coalesce(max(revision),0) AS revision FROM site_private.s49_file_revisions WHERE site_id=target
  ), current_refs AS (
    SELECT DISTINCT ON (p.slot) p.slot,p.asset_id FROM site_private.s49_file_revisions p
    WHERE p.site_id=target ORDER BY p.slot,p.revision DESC
  ), visible_refs AS (
    SELECT p.slot,p.asset_id FROM current_refs p CROSS JOIN text_basis t
    WHERE p.asset_id IS NOT NULL AND (p.slot NOT LIKE 'project:%' OR EXISTS (
      SELECT FROM jsonb_array_elements(coalesce(nullif(t.items->'projects'->'entries','null'::jsonb),'[]'::jsonb)) e(value)
      WHERE e.value->>'id'=substring(p.slot from 9)))
  ), files AS (
    SELECT coalesce(jsonb_agg(jsonb_build_object('slot',p.slot,'assetId',p.asset_id,'objectVersion',f.object_version,
      'nativeVersion',r.native_version,'size',f.byte_size,'sha256',f.sha256,'kind',f.kind,'displayName',f.display_name) ORDER BY p.slot),'[]'::jsonb) AS refs
    FROM visible_refs p
    JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(target,p.asset_id)
    JOIN site_private.s49_ready_files r ON (r.site_id,r.asset_id,r.object_version)=(f.site_id,f.asset_id,f.object_version)
  )
  SELECT jsonb_build_object(
    'basis',jsonb_build_object('siteId',target,'introduction',d.intro_revision,'sections',t.revisions,
      'appearance',a->'revision','methodPairs',m->'revision','files',b.revision),
    'material',jsonb_build_object('introduction',d.introduction,'sections',t.items,'appearance',a->'appearance',
      'methodPairs',m->'pairs','files',f.refs))
  FROM draft d CROSS JOIN text_basis t CROSS JOIN ref_basis b CROSS JOIN files f
  CROSS JOIN LATERAL site_api.j5_owner_appearance(target,'read',NULL) a
  CROSS JOIN LATERAL site_api.j5_owner_method_pairs(target,'read',NULL) m
  WHERE jsonb_array_length(f.refs)=(SELECT count(*) FROM visible_refs);
$fn$;

CREATE FUNCTION site_api.j5_owner_site_version(target uuid, action text, command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  who record;
  previous site_private.j5_site_versions%ROWTYPE;
  captured jsonb;
  request_key uuid;
  request_hash text;
  version_name text;
  result jsonb;
  oldest uuid;
BEGIN
  SELECT * INTO STRICT who FROM site_private.resume_text_authorize(target,'projects') AS q(uid uuid,sid uuid);
  IF NOT site_private.s410_site_granted(target)
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  IF action='current' AND command IS NULL THEN
    PERFORM 1 FROM site_data.sites WHERE id=target FOR SHARE;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('s49.reference:'||target::text,0));
    captured:=site_private.j5_locked_version_material(target);
    IF captured IS NULL THEN RAISE EXCEPTION 'J5_DRAFT_UNAVAILABLE' USING ERRCODE='PT503'; END IF;
    result:=captured;
  ELSIF action='list' AND (command IS NULL OR (jsonb_typeof(command)='object' AND command-'after'='{}'::jsonb
    AND command->>'after' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
  THEN
    IF command IS NOT NULL THEN
      oldest:=(command->>'after')::uuid;
      SELECT * INTO previous FROM site_private.j5_site_versions v WHERE (v.site_id,v.version_id)=(target,oldest);
      IF NOT FOUND THEN RAISE EXCEPTION 'J5_VERSION_CURSOR' USING ERRCODE='22023'; END IF;
    END IF;
    WITH page AS (
      SELECT v.version_id,v.occurred_at,v.name,
        row_number() OVER (ORDER BY v.occurred_at DESC,v.version_id DESC) AS n
      FROM site_private.j5_site_versions v WHERE v.site_id=target AND
        (oldest IS NULL OR (v.occurred_at,v.version_id)<(previous.occurred_at,previous.version_id))
      ORDER BY v.occurred_at DESC,v.version_id DESC LIMIT 21
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',version_id,'createdAt',occurred_at,'name',name)
      ORDER BY n) FILTER(WHERE n<=20),'[]'::jsonb),
      'next',CASE WHEN count(*)=21 THEN (array_agg(version_id) FILTER(WHERE n=20))[1] END)
    INTO result FROM page;
  ELSIF action='version' AND jsonb_typeof(command)='object' AND (command-'id')='{}'::jsonb
    AND command->>'id' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  THEN
    SELECT * INTO previous FROM site_private.j5_site_versions v WHERE v.site_id=target AND v.version_id=(command->>'id')::uuid;
    result:=CASE WHEN NOT FOUND THEN jsonb_build_object('state','missing') ELSE
      jsonb_build_object('siteId',target,'id',previous.version_id,'name',previous.name,
        'basis',previous.basis,'material',previous.material,'createdAt',previous.occurred_at) END;
  ELSIF action IN ('create','receipt') AND jsonb_typeof(command)='object'
    AND octet_length(command::text)<=4096 AND command ?& ARRAY['requestId','name','expected']
    AND command-ARRAY['requestId','name','expected']='{}'::jsonb
    AND command->>'requestId' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND jsonb_typeof(command->'name')='string' AND jsonb_typeof(command->'expected')='object'
  THEN
    version_name:=btrim(command->>'name');
    IF length(version_name) NOT BETWEEN 1 AND 120 OR command->>'name' ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'J5_VERSION_INVALID' USING ERRCODE='22023'; END IF;
    request_key:=(command->>'requestId')::uuid;
    request_hash:=encode(extensions.digest(convert_to((command||jsonb_build_object('name',version_name))::text,'UTF8'),'sha256'),'hex');
    IF action='create' THEN
      PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
      PERFORM pg_advisory_xact_lock(hashtextextended('s49.reference:'||target::text,0));
    END IF;
    SELECT * INTO previous FROM site_private.j5_site_versions v WHERE (v.site_id,v.request_id)=(target,request_key);
    IF FOUND THEN
      IF (previous.actor_uid,previous.actor_sid) IS DISTINCT FROM (who.uid,who.sid)
      THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
      IF previous.request_digest <> request_hash THEN RAISE EXCEPTION 'REQUEST_CONFLICT' USING ERRCODE='PT409'; END IF;
    ELSIF action='create' THEN
      captured:=site_private.j5_locked_version_material(target);
      IF captured IS NULL THEN RAISE EXCEPTION 'J5_DRAFT_UNAVAILABLE' USING ERRCODE='PT503'; END IF;
      IF captured->'basis' IS DISTINCT FROM command->'expected' THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='PT409'; END IF;
      INSERT INTO site_private.j5_site_versions (site_id,name,actor_uid,actor_sid,request_id,request_digest,basis,material)
        VALUES (target,version_name,who.uid,who.sid,request_key,request_hash,captured->'basis',captured->'material')
        RETURNING * INTO previous;
      INSERT INTO site_private.j5_version_files (site_id,version_id,slot,asset_id)
        SELECT target,previous.version_id,f.value->>'slot',(f.value->>'assetId')::uuid
        FROM jsonb_array_elements(previous.material->'files') f(value);
    END IF;
    result:=CASE WHEN previous.version_id IS NULL THEN jsonb_build_object('state','unknown')
      ELSE jsonb_build_object('state','confirmed','siteId',target,'requestId',request_key,
        'versionId',previous.version_id,'basis',previous.basis) END;
  ELSE
    RAISE EXCEPTION 'J5_VERSION_INVALID' USING ERRCODE='22023';
  END IF;
  IF NOT site_private.s410_site_granted(target)
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  PERFORM site_private.resume_text_authorize(target,'projects');
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
  RETURN result;
END;
$fn$;

ALTER FUNCTION site_private.j5_locked_version_material(uuid) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j5_owner_site_version(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.j5_locked_version_material(uuid),site_api.j5_owner_site_version(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
