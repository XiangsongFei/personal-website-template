-- Independent J5 development candidate. Existing J2/J4 install plans do not include it.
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

COMMIT;
