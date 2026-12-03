-- J9 candidate for the reviewed J5 appearance and project method pair contracts.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,
                           'ecv_s3_grant_writer'::regrole::oid,'ecv_s3_command_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
       (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolbypassrls))<>4
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>4
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
         AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
         WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'DRAFT_METADATA_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
   OR NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
   OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
   OR (SELECT count(*) FROM pg_class c WHERE c.oid IN
      (to_regclass('site_private.resume_text_revisions'),to_regclass('site_private.owner_setup_runtime'))
      AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>2
   OR EXISTS(SELECT FROM (VALUES
      ('site_private.resume_text_authorize(uuid,text)','40b64078267961f21c089306155c500f32ead2525835ca4455e186cf826edec2'),
      ('site_private.s36_assert_authority(uuid,uuid,uuid)','b6d1bbf2c9bb881becb1bf8ed72c1ee4a75bd844b154176aa366a446c7fc920d')
     ) expected(signature,hash)
     WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
       AND p.proowner='ecv_s3_command_writer'::regrole AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.hash))
 THEN RAISE EXCEPTION 'DRAFT_METADATA_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.j5_appearance_revisions (
  site_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  previous_revision bigint GENERATED ALWAYS AS (nullif(revision - 1, 0)) STORED,
  request_id uuid NOT NULL,
  actor_uid uuid NOT NULL,
  actor_sid uuid NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  palette text NOT NULL CHECK (palette IN ('default','evergreen','indigo','white','custom')),
  font text NOT NULL CHECK (font IN ('default','reading','custom')),
  layout text NOT NULL CHECK (layout IN ('default','compact')),
  background text NOT NULL CHECK (background ~ '^#[0-9a-f]{6}$'),
  accent text NOT NULL CHECK (accent ~ '^#[0-9a-f]{6}$'),
  chinese_font text NOT NULL CHECK (chinese_font IN ('system','song','kai')),
  english_font text NOT NULL CHECK (english_font IN ('system','arial','georgia','times')),
  heading_font text NOT NULL CHECK (heading_font IN ('sans','serif')),
  hidden_sections text[] NOT NULL CHECK (hidden_sections = array_remove(ARRAY[
    CASE WHEN 'introduction' = ANY(hidden_sections) THEN 'introduction' END,
    CASE WHEN 'education' = ANY(hidden_sections) THEN 'education' END,
    CASE WHEN 'experience' = ANY(hidden_sections) THEN 'experience' END,
    CASE WHEN 'projects' = ANY(hidden_sections) THEN 'projects' END,
    CASE WHEN 'skills' = ANY(hidden_sections) THEN 'skills' END,
    CASE WHEN 'awards' = ANY(hidden_sections) THEN 'awards' END
  ]::text[], NULL)),
  PRIMARY KEY (site_id, revision),
  UNIQUE (site_id, request_id),
  FOREIGN KEY (site_id, actor_uid) REFERENCES site_data.sites(id, owner_auth_user_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id, previous_revision) REFERENCES site_private.j5_appearance_revisions(site_id, revision) ON DELETE RESTRICT
);

CREATE TABLE site_private.j5_method_pair_ids (
  pair_id uuid PRIMARY KEY,
  site_id uuid NOT NULL REFERENCES site_data.sites(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL
);
CREATE INDEX j5_method_pair_ids_site ON site_private.j5_method_pair_ids(site_id);

CREATE TABLE site_private.j5_method_pair_revisions (
  site_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  previous_revision bigint GENERATED ALWAYS AS (nullif(revision - 1, 0)) STORED,
  project_section text GENERATED ALWAYS AS ('projects'::text) STORED,
  project_revision bigint NOT NULL CHECK (project_revision > 0),
  request_id uuid NOT NULL,
  actor_uid uuid NOT NULL,
  actor_sid uuid NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  pairs jsonb NOT NULL CHECK (jsonb_typeof(pairs) = 'array' AND octet_length(pairs::text) <= 400000),
  PRIMARY KEY (site_id, revision),
  UNIQUE (site_id, request_id),
  FOREIGN KEY (site_id, actor_uid) REFERENCES site_data.sites(id, owner_auth_user_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id, previous_revision) REFERENCES site_private.j5_method_pair_revisions(site_id, revision) ON DELETE RESTRICT,
  FOREIGN KEY (site_id, project_section, project_revision)
    REFERENCES site_private.resume_text_revisions(site_id, section, revision) ON DELETE RESTRICT
);
CREATE INDEX j5_method_pair_revisions_project
  ON site_private.j5_method_pair_revisions(site_id, project_section, project_revision);

CREATE FUNCTION site_private.j5_verify_method_pairs() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $verify$
DECLARE
  payload jsonb;
  keys text[] := ARRAY['id','projectId','zhMethodId','enMethodId'];
  uuid_pattern text := '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
BEGIN
  SELECT content INTO payload FROM site_private.resume_text_revisions
    WHERE (site_id, section, revision) = (NEW.site_id, 'projects', NEW.project_revision);
  IF NOT FOUND OR jsonb_typeof(payload->'entries') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'J5_PROJECT_REVISION_REQUIRED' USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT FROM jsonb_array_elements(NEW.pairs) AS item(value)
    WHERE CASE WHEN jsonb_typeof(item.value) <> 'object' THEN true ELSE
      NOT (item.value ?& keys) OR item.value - keys <> '{}'::jsonb OR
      EXISTS (SELECT FROM jsonb_each(item.value) AS field
        WHERE jsonb_typeof(field.value) <> 'string' OR (field.value #>> '{}') !~ uuid_pattern)
    END)
    OR EXISTS (SELECT FROM jsonb_array_elements(NEW.pairs) AS item(value)
      HAVING count(DISTINCT item.value->>'id') < count(*)
        OR count(DISTINCT item.value->>'zhMethodId') < count(*)
        OR count(DISTINCT item.value->>'enMethodId') < count(*))
  THEN RAISE EXCEPTION 'J5_METHOD_PAIR_SHAPE' USING ERRCODE = '23514'; END IF;

  IF EXISTS (SELECT FROM jsonb_array_elements(NEW.pairs) AS item(value)
    WHERE (item.value->>'zhMethodId') = (item.value->>'enMethodId')
      OR NOT EXISTS (SELECT FROM site_private.j5_method_pair_ids AS identity
        WHERE (identity.pair_id, identity.site_id, identity.project_id) =
          ((item.value->>'id')::uuid, NEW.site_id, (item.value->>'projectId')::uuid))
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(payload->'entries') AS project(value)
        WHERE project.value->>'id' = item.value->>'projectId'
          AND project.value->'methods'->'zh' @> jsonb_build_array(jsonb_build_object('id', item.value->>'zhMethodId'))
          AND project.value->'methods'->'en' @> jsonb_build_array(jsonb_build_object('id', item.value->>'enMethodId'))))
  THEN RAISE EXCEPTION 'J5_METHOD_PAIR_MEMBERSHIP' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END;
$verify$;

CREATE TRIGGER j5_method_pair_membership
  AFTER INSERT ON site_private.j5_method_pair_revisions
  FOR EACH ROW EXECUTE FUNCTION site_private.j5_verify_method_pairs();

ALTER TABLE site_private.j5_appearance_revisions OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_method_pair_ids OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_method_pair_revisions OWNER TO ecv_s3_owner;
ALTER FUNCTION site_private.j5_verify_method_pairs() OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j5_appearance_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_appearance_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_method_pair_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_method_pair_ids FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_method_pair_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j5_method_pair_revisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE site_private.j5_appearance_revisions, site_private.j5_method_pair_ids, site_private.j5_method_pair_revisions
  FROM PUBLIC, anon, authenticated, authenticator, service_role, ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.j5_verify_method_pairs()
  FROM PUBLIC, anon, authenticated, authenticator, service_role, ecv_s3_command_writer;

DO $acl$
BEGIN
  IF EXISTS (SELECT FROM pg_class AS relation
    CROSS JOIN LATERAL aclexplode(coalesce(relation.relacl, acldefault('r', relation.relowner))) AS entry
    WHERE relation.oid IN ('site_private.j5_appearance_revisions'::regclass,
      'site_private.j5_method_pair_ids'::regclass, 'site_private.j5_method_pair_revisions'::regclass)
      AND entry.grantee <> relation.relowner)
    OR EXISTS (SELECT FROM pg_proc AS fn
      CROSS JOIN LATERAL aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) AS entry
      WHERE fn.oid = 'site_private.j5_verify_method_pairs()'::regprocedure AND entry.grantee <> fn.proowner)
  THEN RAISE EXCEPTION 'J5_UNEXPECTED_ACL' USING ERRCODE = '42501'; END IF;
END;
$acl$;

GRANT SELECT, INSERT ON site_private.j5_appearance_revisions TO ecv_s3_command_writer;
CREATE POLICY j5_appearance_read ON site_private.j5_appearance_revisions FOR SELECT TO ecv_s3_command_writer
  USING (site_private.business_site_complete(site_id) AND site_private.business_qualified());
CREATE POLICY j5_appearance_append ON site_private.j5_appearance_revisions FOR INSERT TO ecv_s3_command_writer
  WITH CHECK (actor_uid = site_private.request_uid()
    AND site_private.business_site_complete(site_id) AND site_private.business_qualified());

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

GRANT CREATE ON SCHEMA site_private,site_api TO ecv_s3_command_writer;
RESET ROLE;

SET LOCAL ROLE ecv_s3_command_writer;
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
RESET ROLE;

REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_s3_command_writer;
DO $boundary$
DECLARE writer oid:='ecv_s3_command_writer'::regrole;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid IN ('site_private.j5_appearance_snapshot(uuid,site_private.j5_appearance_revisions)'::regprocedure,
       'site_api.j5_owner_appearance(uuid,text,jsonb)'::regprocedure,
       'site_private.j5_active_method_pairs(jsonb,jsonb)'::regprocedure,
       'site_api.j5_owner_method_pairs(uuid,text,jsonb)'::regprocedure)
     AND (p.proowner<>writer OR a.grantee<>writer))
 OR EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   WHERE c.oid IN ('site_private.j5_appearance_revisions'::regclass,'site_private.j5_method_pair_ids'::regclass,
       'site_private.j5_method_pair_revisions'::regclass)
     AND a.grantee<>c.relowner AND NOT(a.grantee=writer AND NOT a.is_grantable AND a.privilege_type IN ('SELECT','INSERT')))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_data','site_private','site_api')
   AND has_schema_privilege(writer,n.oid,'CREATE'))
 THEN RAISE EXCEPTION 'DRAFT_METADATA_ACL_SCOPE'; END IF;
END;
$boundary$;

REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_s3_command_writer
 FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
BEGIN
 IF EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
            WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer','ecv_s3_command_writer')
              AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'DRAFT_METADATA_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
