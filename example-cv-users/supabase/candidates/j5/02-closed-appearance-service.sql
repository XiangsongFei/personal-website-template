-- Local J5 candidate, applied after the closed draft metadata tables.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';

DO $target$
BEGIN
  IF current_database() <> 'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses') <> ''
    OR current_setting('ecv.j5_target', true) IS DISTINCT FROM 'j5-closed-local-candidate'
    OR NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS (SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
    OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  THEN RAISE EXCEPTION 'J5_CLOSED_TARGET_REQUIRED' USING ERRCODE = '42501'; END IF;
END;
$target$;

GRANT SELECT, INSERT ON site_private.j5_appearance_revisions TO ecv_s3_command_writer;
CREATE POLICY j5_appearance_read ON site_private.j5_appearance_revisions FOR SELECT TO ecv_s3_command_writer
  USING (site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j5_appearance_append ON site_private.j5_appearance_revisions FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (actor_uid = site_private.request_uid()
    AND site_private.business_site_complete(site_id) AND site_private.business_qualified());

CREATE FUNCTION site_private.j5_appearance_snapshot(target uuid, row_data site_private.j5_appearance_revisions)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $fn$
  SELECT jsonb_build_object('siteId', target, 'revision', coalesce(row_data.revision, 0),
    'appearance', CASE WHEN row_data.revision IS NULL THEN NULL ELSE jsonb_build_object(
      'palette', row_data.palette, 'font', row_data.font, 'layout', row_data.layout, 'hidden', row_data.hidden_sections,
      'customColors', jsonb_build_object('background', row_data.background, 'accent', row_data.accent),
      'customFonts', jsonb_build_object('zh', row_data.chinese_font, 'en', row_data.english_font, 'heading', row_data.heading_font)
    ) END);
$fn$;

CREATE FUNCTION site_api.j5_owner_appearance(target uuid, action text, command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  who record;
  prior site_private.j5_appearance_revisions%ROWTYPE;
  appearance jsonb;
  key_value uuid;
  basis bigint;
  current_revision bigint;
  digest text;
BEGIN
  SELECT * INTO STRICT who FROM site_private.resume_text_authorize(target,'profile') AS q(uid uuid,sid uuid);
  IF action = 'read' THEN
    IF command IS NOT NULL THEN RAISE EXCEPTION 'J5_APPEARANCE_INVALID' USING ERRCODE = '22023'; END IF;
    SELECT * INTO prior FROM site_private.j5_appearance_revisions r
      WHERE r.site_id = target ORDER BY revision DESC LIMIT 1;
    PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
    RETURN site_private.j5_appearance_snapshot(target, prior);
  END IF;
  IF action IS NULL OR action NOT IN ('save','receipt') OR jsonb_typeof(command) IS DISTINCT FROM 'object'
    OR octet_length(command::text) > 4096 OR NOT command ?& ARRAY['requestId','expectedRevision','appearance']
    OR command - ARRAY['requestId','expectedRevision','appearance'] <> '{}'::jsonb
    OR jsonb_typeof(command->'requestId') IS DISTINCT FROM 'string'
    OR (command->>'requestId') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(command->'expectedRevision') IS DISTINCT FROM 'number'
    OR (command->>'expectedRevision') !~ '^[0-9]{1,16}$'
  THEN RAISE EXCEPTION 'J5_APPEARANCE_INVALID' USING ERRCODE = '22023'; END IF;
  appearance := command->'appearance';
  IF jsonb_typeof(appearance) IS DISTINCT FROM 'object'
    OR NOT appearance ?& ARRAY['palette','font','layout','hidden','customColors','customFonts']
    OR appearance - ARRAY['palette','font','layout','hidden','customColors','customFonts'] <> '{}'::jsonb
    OR jsonb_typeof(appearance->'hidden') IS DISTINCT FROM 'array'
    OR jsonb_typeof(appearance->'customColors') IS DISTINCT FROM 'object'
    OR jsonb_typeof(appearance->'customFonts') IS DISTINCT FROM 'object'
    OR NOT (appearance->'customColors') ?& ARRAY['background','accent']
    OR (appearance->'customColors') - ARRAY['background','accent'] <> '{}'::jsonb
    OR NOT (appearance->'customFonts') ?& ARRAY['zh','en','heading']
    OR (appearance->'customFonts') - ARRAY['zh','en','heading'] <> '{}'::jsonb
    OR EXISTS (SELECT FROM jsonb_array_elements(appearance->'hidden') AS item(value)
      WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'string')
  THEN RAISE EXCEPTION 'J5_APPEARANCE_INVALID' USING ERRCODE = '22023'; END IF;
  key_value := (command->>'requestId')::uuid;
  basis := (command->>'expectedRevision')::bigint;
  IF basis >= 9007199254740991 THEN RAISE EXCEPTION 'J5_APPEARANCE_INVALID' USING ERRCODE = '22023'; END IF;
  digest := encode(extensions.digest(convert_to(command::text,'UTF8'),'sha256'),'hex');

  IF action = 'save' THEN PERFORM 1 FROM site_data.sites WHERE id = target FOR UPDATE; END IF;
  PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
  SELECT * INTO prior FROM site_private.j5_appearance_revisions r WHERE (r.site_id,r.request_id) = (target,key_value);
  IF FOUND THEN
    IF (prior.actor_uid,prior.actor_sid) IS DISTINCT FROM (who.uid,who.sid)
    THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE = '42501'; END IF;
    IF prior.request_digest IS DISTINCT FROM digest
    THEN RAISE EXCEPTION 'REQUEST_CONFLICT' USING ERRCODE = 'PT409'; END IF;
  ELSIF action = 'receipt' THEN
    RETURN jsonb_build_object('state','unknown');
  ELSE
    SELECT coalesce(max(r.revision),0) INTO current_revision
      FROM site_private.j5_appearance_revisions r WHERE r.site_id = target;
    IF current_revision <> basis THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE = 'PT409'; END IF;
    INSERT INTO site_private.j5_appearance_revisions (
      site_id,revision,request_id,actor_uid,actor_sid,request_digest,palette,font,layout,background,accent,
      chinese_font,english_font,heading_font,hidden_sections
    ) VALUES (target,basis+1,key_value,who.uid,who.sid,digest,appearance->>'palette',appearance->>'font',
      appearance->>'layout',appearance->'customColors'->>'background',appearance->'customColors'->>'accent',
      appearance->'customFonts'->>'zh',appearance->'customFonts'->>'en',appearance->'customFonts'->>'heading',
      ARRAY(SELECT jsonb_array_elements_text(appearance->'hidden'))) RETURNING * INTO prior;
  END IF;
  PERFORM site_private.resume_text_authorize(target,'profile');
  PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
  RETURN jsonb_build_object('state','saved','requestId',key_value,'snapshot',site_private.j5_appearance_snapshot(target,prior));
END;
$fn$;

ALTER FUNCTION site_private.j5_appearance_snapshot(uuid,site_private.j5_appearance_revisions) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j5_owner_appearance(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.j5_appearance_snapshot(uuid,site_private.j5_appearance_revisions),
  site_api.j5_owner_appearance(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, authenticator, service_role;

COMMIT;
