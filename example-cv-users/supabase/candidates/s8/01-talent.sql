-- Development candidate for the V70 S5 Unix-only fixture. Not a Hosted installer.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
DO $$
BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres'
    OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('ecv.s8_target',true) IS DISTINCT FROM 'synthetic-only'
    OR to_regprocedure('site_private.lock_business_qualification()') IS NULL
 THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA talent;
REVOKE ALL ON SCHEMA talent FROM PUBLIC;
CREATE ROLE s8_search LOGIN NOINHERIT;
GRANT CONNECT ON DATABASE ecv_s49_r02 TO s8_search;
GRANT USAGE ON SCHEMA talent TO s8_search,ecv_s3_command_writer;
CREATE TABLE talent.runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO talent.runtime(singleton) VALUES(true);
CREATE TABLE talent.frozen(site_id uuid PRIMARY KEY REFERENCES site_data.sites);
CREATE TABLE talent.profiles(
 site_id uuid PRIMARY KEY,owner_id uuid NOT NULL UNIQUE,
 FOREIGN KEY(site_id,owner_id) REFERENCES site_data.sites(id,owner_auth_user_id),
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 status text NOT NULL CHECK(status IN ('DRAFT','ACTIVE','PAUSED','WITHDRAWN')),
 revision integer NOT NULL CHECK(revision>0),
 draft jsonb NOT NULL CHECK(jsonb_typeof(draft)='object' AND octet_length(draft::text)<=32000),
 confirmed integer, changed timestamptz NOT NULL, withdrawn timestamptz,
 CHECK((status='ACTIVE')=(confirmed IS NOT NULL))
);
CREATE TABLE talent.events(
 site_id uuid REFERENCES talent.profiles, revision integer, request_id uuid NOT NULL,
 fingerprint bytea NOT NULL, action text NOT NULL, state text NOT NULL, occurred timestamptz NOT NULL,
 scope text[] NOT NULL, searchable boolean NOT NULL, contact boolean NOT NULL,
 PRIMARY KEY(site_id,revision), UNIQUE(site_id,request_id)
);
CREATE TABLE talent.versions(
 site_id uuid, revision integer, fields jsonb NOT NULL, searchable boolean NOT NULL,
 contact boolean NOT NULL, published timestamptz NOT NULL,
 PRIMARY KEY(site_id,revision), FOREIGN KEY(site_id,revision) REFERENCES talent.events
);
ALTER TABLE talent.profiles ADD FOREIGN KEY(site_id,confirmed) REFERENCES talent.versions DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE talent.projection(
 id uuid PRIMARY KEY REFERENCES talent.profiles(id), site_id uuid NOT NULL UNIQUE,
 revision integer NOT NULL, fields jsonb NOT NULL, contact boolean NOT NULL,
 updated timestamptz NOT NULL, FOREIGN KEY(site_id,revision) REFERENCES talent.versions
);
CREATE INDEX talent_order ON talent.projection(updated DESC,id);
CREATE FUNCTION talent.words(data jsonb) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path='' AS $$
 SELECT lower(normalize(string_agg(value,' ' ORDER BY key),NFKC)) FROM jsonb_each_text(data)
$$;
CREATE FUNCTION talent.terms(data jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path='' AS $$
 SELECT array_agg(key||':'||btrim(word) ORDER BY key,word)
 FROM jsonb_each_text(data),regexp_split_to_table(lower(normalize(value,NFKC)),'[,、]') word
 WHERE key IN ('roles','cities','skills','type','industry','remote','availability','languages','status')
$$;
REVOKE ALL ON FUNCTION talent.words(jsonb),talent.terms(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION talent.words(jsonb),talent.terms(jsonb) TO s8_search,ecv_s3_command_writer;
-- Materialize only normalized authorized terms. Avoid reparsing every JSON row
-- when RLS or selectivity leads the planner to prefer a sequential scan.
ALTER TABLE talent.projection ADD COLUMN facets text[] GENERATED ALWAYS AS (talent.terms(fields)) STORED,
 ADD COLUMN keywords text GENERATED ALWAYS AS (talent.words(fields)) STORED;
CREATE INDEX talent_facets ON talent.projection USING gin(facets);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['profiles','events','versions','projection'] LOOP
  EXECUTE format('ALTER TABLE talent.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE talent.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY own ON talent.%I TO ecv_s3_command_writer USING
   (site_private.business_site_complete(site_id) AND site_private.business_qualified())',t);
 END LOOP;
END $$;
GRANT SELECT ON talent.runtime,talent.frozen TO ecv_s3_command_writer,s8_search;
GRANT SELECT,INSERT ON talent.events,talent.versions TO ecv_s3_command_writer;
GRANT SELECT,INSERT,UPDATE ON talent.profiles TO ecv_s3_command_writer;
GRANT SELECT,INSERT,DELETE ON talent.projection TO ecv_s3_command_writer;
CREATE POLICY simulator ON talent.projection FOR SELECT TO s8_search USING (
 (SELECT enabled FROM talent.runtime WHERE singleton)
 AND NOT EXISTS(SELECT FROM talent.frozen f WHERE f.site_id=projection.site_id));
GRANT SELECT(id,revision,fields,contact,updated,facets,keywords) ON talent.projection TO s8_search;

CREATE FUNCTION site_api.talent(cmd jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
<<talent_op>>
DECLARE
 actor record; target uuid; p talent.profiles; v talent.versions; prev talent.events;
 op text:=cmd->>'action'; rid uuid; stamp timestamptz; fp bytea;
 source jsonb; visible jsonb; allow_search boolean; allow_contact boolean;
 next_state text; rev integer; draft jsonb; authorized text[];
BEGIN
 SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
 SELECT id INTO STRICT target FROM site_data.sites WHERE owner_auth_user_id=actor.uid FOR UPDATE;
 PERFORM site_private.s36_assert_authority(target,actor.uid,actor.sid);
 IF NOT EXISTS(SELECT FROM talent.runtime WHERE enabled)
    OR EXISTS(SELECT FROM talent.frozen WHERE site_id=target)
    OR (op<>'read' AND (cmd->>'site')::uuid IS DISTINCT FROM target)
 THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO p FROM talent.profiles WHERE site_id=target;
 SELECT * INTO v FROM talent.versions WHERE site_id=target AND revision=p.confirmed;
 IF op='read' THEN
  RETURN jsonb_build_object('site',target,'status',coalesce(p.status,'NOT_JOINED'),
   'revision',coalesce(p.revision,0),'draft',p.draft,'updated',p.changed,'withdrawn',p.withdrawn,
   'confirmed',p.confirmed,'fields',v.fields,'search',coalesce(v.searchable,false),
   'contact',coalesce(v.contact,false),'published',v.published,'source',
   (SELECT jsonb_object_agg(section,revision) FROM (SELECT section,max(revision) revision
     FROM site_private.resume_text_revisions WHERE site_id=target AND section IN
      ('profile','introduction','experience','projects','education','skills') GROUP BY section) r));
 END IF;
 IF op='sources' THEN
  SELECT jsonb_object_agg(section,jsonb_build_object('content',content,'revision',revision)) INTO source
  FROM (SELECT DISTINCT ON(section) section,revision,content FROM site_private.resume_text_revisions
    WHERE site_id=target AND section IN ('profile','introduction','experience','projects','education','skills')
    ORDER BY section,revision DESC) s;
  RETURN coalesce(source,'{}');
 END IF;
 rid:=(cmd->>'request')::uuid;
 fp:=sha256(convert_to(cmd::text,'UTF8'));
 SELECT * INTO prev FROM talent.events WHERE site_id=target AND request_id=rid;
 IF FOUND THEN
  IF fp<>prev.fingerprint THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN to_jsonb(prev.revision);
 END IF;
 rev:=coalesce(p.revision,0)+1;
 IF (cmd->>'revision')::integer IS DISTINCT FROM rev-1 THEN RAISE SQLSTATE 'PT409'; END IF;
 stamp:=clock_timestamp();
 draft:=p.draft;
 next_state:=p.status;
 IF op='save' THEN
  draft:=cmd->'draft';
  next_state:=coalesce(p.status,'DRAFT');
 ELSIF op='confirm' AND p.revision IS NOT NULL AND cmd->'agree'='true'
    AND jsonb_typeof(cmd->'search')='boolean' AND jsonb_typeof(cmd->'contact')='boolean' THEN
  SELECT jsonb_object_agg(key,value) INTO visible FROM jsonb_each_text(draft->'values')
    WHERE (draft->'show') ? key AND value<>'' AND key=ANY(ARRAY['name','title','summary','education',
     'experience','projects','skills','website','cities','roles','type','industry','remote','availability','status','languages','years']);
  IF visible IS NULL OR NOT (visible ?| ARRAY['title','roles','skills']) OR
    (NOT visible ? 'name' AND visible ?| ARRAY['website','summary','education','experience','projects'])
  THEN RAISE invalid_parameter_value; END IF;
  allow_search:=(cmd->>'search')::boolean;
  allow_contact:=(cmd->>'contact')::boolean;
  next_state:='ACTIVE';
 ELSIF op='revoke' AND v.contact THEN
  visible:=v.fields; allow_search:=v.searchable; allow_contact:=false;
 ELSIF op='pause' AND p.status='ACTIVE' THEN next_state:='PAUSED';
 ELSIF op='withdraw' AND p.status IN ('ACTIVE','PAUSED','DRAFT') THEN next_state:='WITHDRAWN';
 ELSE RAISE invalid_parameter_value; END IF;
 IF p.revision IS NULL THEN
  INSERT INTO talent.profiles(site_id,owner_id,status,revision,draft,changed)
   VALUES(target,actor.uid,next_state,rev,draft,stamp);
 ELSE
  UPDATE talent.profiles SET status=next_state,revision=rev,draft=talent_op.draft,changed=stamp,
   withdrawn=CASE WHEN op='withdraw' THEN stamp ELSE withdrawn END,
   confirmed=CASE WHEN op='save' THEN confirmed WHEN next_state='ACTIVE' THEN rev END
   WHERE site_id=target;
 END IF;
 IF op='save' THEN
  visible:=v.fields; allow_search:=v.searchable; allow_contact:=v.contact;
 ELSE
  DELETE FROM talent.projection WHERE site_id=target;
 END IF;
 authorized:=ARRAY(SELECT jsonb_object_keys(visible));
 INSERT INTO talent.events VALUES(target,rev,rid,fp,op,next_state,stamp,authorized,
   coalesce(allow_search,false),coalesce(allow_contact,false));
 IF op IN ('confirm','revoke') THEN
  INSERT INTO talent.versions VALUES(target,rev,visible,allow_search,allow_contact,stamp);
  IF allow_search THEN INSERT INTO talent.projection VALUES(p.id,target,rev,visible,allow_contact,stamp); END IF;
 END IF;
 RETURN to_jsonb(rev);
END $$;
ALTER FUNCTION site_api.talent(jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.talent(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.talent(jsonb) TO s5_gateway;
COMMIT;
