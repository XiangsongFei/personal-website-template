-- Independent local candidate, applied after the closed J5 metadata tables.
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

GRANT SELECT, INSERT ON site_private.j5_method_pair_ids, site_private.j5_method_pair_revisions TO ecv_s3_command_writer;
CREATE POLICY j5_pair_id_read ON site_private.j5_method_pair_ids FOR SELECT TO ecv_s3_command_writer
  USING (site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j5_pair_id_append ON site_private.j5_method_pair_ids FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j5_pair_revision_read ON site_private.j5_method_pair_revisions FOR SELECT TO ecv_s3_command_writer
  USING (site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j5_pair_revision_append ON site_private.j5_method_pair_revisions FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (actor_uid = site_private.request_uid()
    AND site_private.business_site_complete(site_id) AND site_private.business_qualified());

CREATE FUNCTION site_private.j5_active_method_pairs(links jsonb, project_payload jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $fn$
  SELECT coalesce(jsonb_agg(link.value ORDER BY link.ordinality),'[]'::jsonb)
  FROM jsonb_array_elements(links) WITH ORDINALITY AS link(value,ordinality)
  WHERE EXISTS (
    SELECT FROM jsonb_array_elements(project_payload->'entries') AS project(value)
    WHERE project.value->>'id' = link.value->>'projectId'
      AND project.value->'methods'->'zh' @> jsonb_build_array(jsonb_build_object('id',link.value->>'zhMethodId'))
      AND project.value->'methods'->'en' @> jsonb_build_array(jsonb_build_object('id',link.value->>'enMethodId'))
  );
$fn$;

CREATE FUNCTION site_api.j5_owner_method_pairs(target uuid, action text, command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  who record;
  prior site_private.j5_method_pair_revisions%ROWTYPE;
  projects site_private.resume_text_revisions%ROWTYPE;
  links jsonb;
  key_value uuid;
  basis bigint;
  project_basis bigint;
  current_revision bigint;
  digest text;
  uuid_pattern constant text := '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
BEGIN
  SELECT * INTO STRICT who FROM site_private.resume_text_authorize(target,'projects') AS q(uid uuid,sid uuid);
  IF action = 'read' THEN
    IF command IS NOT NULL THEN RAISE EXCEPTION 'J5_PAIRS_INVALID' USING ERRCODE = '22023'; END IF;
    PERFORM 1 FROM site_data.sites WHERE id = target FOR SHARE;
    PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
    SELECT * INTO projects FROM site_private.resume_text_revisions p
      WHERE p.site_id = target AND p.section = 'projects' ORDER BY revision DESC LIMIT 1;
    SELECT * INTO prior FROM site_private.j5_method_pair_revisions p
      WHERE p.site_id = target ORDER BY revision DESC LIMIT 1;
    PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
    RETURN jsonb_build_object('siteId',target,'revision',coalesce(prior.revision,0),
      'projectRevision',coalesce(projects.revision,0),'pairs',site_private.j5_active_method_pairs(prior.pairs,projects.content));
  END IF;
  IF action IS NULL OR action NOT IN ('save','receipt') OR jsonb_typeof(command) IS DISTINCT FROM 'object'
    OR octet_length(command::text) > 405000 OR NOT command ?& ARRAY['requestId','expectedRevision','projectRevision','pairs']
    OR command - ARRAY['requestId','expectedRevision','projectRevision','pairs'] <> '{}'::jsonb
    OR jsonb_typeof(command->'requestId') IS DISTINCT FROM 'string' OR (command->>'requestId') !~ uuid_pattern
    OR jsonb_typeof(command->'expectedRevision') IS DISTINCT FROM 'number' OR (command->>'expectedRevision') !~ '^[0-9]{1,16}$'
    OR jsonb_typeof(command->'projectRevision') IS DISTINCT FROM 'number' OR (command->>'projectRevision') !~ '^[0-9]{1,16}$'
    OR jsonb_typeof(command->'pairs') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'J5_PAIRS_INVALID' USING ERRCODE = '22023'; END IF;
  basis := (command->>'expectedRevision')::bigint;
  project_basis := (command->>'projectRevision')::bigint;
  IF basis >= 9007199254740991 OR project_basis NOT BETWEEN 1 AND 9007199254740991
  THEN RAISE EXCEPTION 'J5_PAIRS_INVALID' USING ERRCODE = '22023'; END IF;
  links := command->'pairs';
  IF EXISTS (SELECT FROM jsonb_array_elements(links) AS link(value)
    WHERE jsonb_typeof(link.value) IS DISTINCT FROM 'object'
      OR NOT link.value ?& ARRAY['id','projectId','zhMethodId','enMethodId']
      OR link.value - ARRAY['id','projectId','zhMethodId','enMethodId'] <> '{}'::jsonb
      OR (link.value->>'id') IS NULL OR (link.value->>'id') !~ uuid_pattern
      OR (link.value->>'projectId') IS NULL OR (link.value->>'projectId') !~ uuid_pattern
      OR (link.value->>'zhMethodId') IS NULL OR (link.value->>'zhMethodId') !~ uuid_pattern
      OR (link.value->>'enMethodId') IS NULL OR (link.value->>'enMethodId') !~ uuid_pattern
      OR (link.value->>'zhMethodId') = (link.value->>'enMethodId'))
    OR EXISTS (SELECT FROM jsonb_array_elements(links) AS link(value)
      HAVING count(DISTINCT link.value->>'id') < count(*)
        OR count(DISTINCT link.value->>'zhMethodId') < count(*)
        OR count(DISTINCT link.value->>'enMethodId') < count(*))
  THEN RAISE EXCEPTION 'J5_PAIRS_INVALID' USING ERRCODE = '22023'; END IF;
  key_value := (command->>'requestId')::uuid;
  digest := encode(extensions.digest(convert_to(command::text,'UTF8'),'sha256'),'hex');
  IF action = 'save' THEN PERFORM 1 FROM site_data.sites WHERE id = target FOR UPDATE; END IF;
  PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
  SELECT * INTO prior FROM site_private.j5_method_pair_revisions p WHERE (p.site_id,p.request_id) = (target,key_value);
  IF FOUND THEN
    IF (prior.actor_uid,prior.actor_sid) IS DISTINCT FROM (who.uid,who.sid)
    THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE = '42501'; END IF;
    IF prior.request_digest IS DISTINCT FROM digest
    THEN RAISE EXCEPTION 'REQUEST_CONFLICT' USING ERRCODE = 'PT409'; END IF;
  ELSIF action = 'receipt' THEN
    RETURN jsonb_build_object('state','unknown');
  ELSE
    SELECT * INTO projects FROM site_private.resume_text_revisions p
      WHERE p.site_id = target AND p.section = 'projects' ORDER BY revision DESC LIMIT 1;
    SELECT coalesce(max(p.revision),0) INTO current_revision
      FROM site_private.j5_method_pair_revisions p WHERE p.site_id = target;
    IF current_revision <> basis OR projects.revision IS DISTINCT FROM project_basis
    THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE = 'PT409'; END IF;
    IF site_private.j5_active_method_pairs(links,projects.content) IS DISTINCT FROM links
    THEN RAISE EXCEPTION 'J5_PAIRS_INVALID' USING ERRCODE = '22023'; END IF;
    INSERT INTO site_private.j5_method_pair_ids(pair_id,site_id,project_id)
      SELECT (link.value->>'id')::uuid,target,(link.value->>'projectId')::uuid
      FROM jsonb_array_elements(links) AS link(value) ORDER BY link.value->>'id' ON CONFLICT (pair_id) DO NOTHING;
    IF EXISTS (SELECT FROM jsonb_array_elements(links) AS link(value)
      WHERE NOT EXISTS (SELECT FROM site_private.j5_method_pair_ids i
        WHERE (i.pair_id,i.site_id,i.project_id) = ((link.value->>'id')::uuid,target,(link.value->>'projectId')::uuid)))
    THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE = '42501'; END IF;
    INSERT INTO site_private.j5_method_pair_revisions
      (site_id,revision,project_revision,request_id,actor_uid,actor_sid,request_digest,pairs)
      VALUES(target,basis+1,project_basis,key_value,who.uid,who.sid,digest,links) RETURNING * INTO prior;
  END IF;
  PERFORM site_private.resume_text_authorize(target,'projects');
  PERFORM site_private.s36_assert_authority(target, who.uid, who.sid);
  RETURN jsonb_build_object('state','saved','requestId',key_value,'snapshot',jsonb_build_object(
    'siteId',target,'revision',prior.revision,'projectRevision',prior.project_revision,'pairs',prior.pairs));
END;
$fn$;

ALTER FUNCTION site_private.j5_active_method_pairs(jsonb,jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j5_owner_method_pairs(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.j5_active_method_pairs(jsonb,jsonb),site_api.j5_owner_method_pairs(uuid,text,jsonb)
  FROM PUBLIC, anon, authenticated, authenticator, service_role;

COMMIT;
