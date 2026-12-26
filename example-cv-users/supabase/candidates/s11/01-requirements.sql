-- Developer-only S10 extension, gated at install and at each operation.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
DO $$ BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02'
 OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
 OR current_setting('ecv.s11_target',true) IS DISTINCT FROM 'offline-match'
 OR to_regprocedure('site_api.notifications(jsonb)') IS NULL THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA matching;
REVOKE ALL ON SCHEMA matching FROM PUBLIC;
GRANT USAGE ON SCHEMA matching TO s9_writer;
CREATE TABLE matching.runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO matching.runtime(singleton) VALUES(true);
CREATE TABLE matching.terms(kind text NOT NULL CHECK(kind IN ('skills','roles','cities','type')),
 code text NOT NULL CHECK(code ~ '^[a-z]+$'),aliases text[] NOT NULL CHECK(cardinality(aliases)>0), PRIMARY KEY(kind,code));
CREATE TABLE matching.jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES hr.organizations,
 name text NOT NULL DEFAULT '' CHECK(char_length(name)<=80 AND name !~ '[[:cntrl:]]'),revision integer NOT NULL CHECK(revision>0),spec jsonb NOT NULL CHECK(jsonb_typeof(spec)='object' AND octet_length(spec::text)<=2048),
 updated timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX matching_org_time ON matching.jobs(org,updated DESC,id);
CREATE TABLE matching.revisions(job uuid REFERENCES matching.jobs,revision integer,editor uuid NOT NULL REFERENCES hr.people,
 request uuid NOT NULL,digest bytea NOT NULL,changed timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(job,revision),UNIQUE(editor,request));
DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY['runtime','terms','jobs','revisions'] LOOP
  EXECUTE format('ALTER TABLE matching.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('ALTER TABLE matching.%I FORCE ROW LEVEL SECURITY',rel);
  EXECUTE format('CREATE POLICY restricted_service ON matching.%I TO s9_writer USING(true) WITH CHECK(true)',rel);
 END LOOP;
END $$;
GRANT SELECT ON matching.runtime,matching.terms TO s9_writer;
GRANT SELECT,INSERT,UPDATE(name,spec,revision,updated) ON matching.jobs TO s9_writer;
GRANT SELECT,INSERT ON matching.revisions TO s9_writer;
CREATE FUNCTION matching.validate_spec(input jsonb) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE field text; a jsonb;
BEGIN
 IF jsonb_typeof(input) IS DISTINCT FROM 'object' OR NOT input ?& ARRAY['roles','skills','cities','type','years']
 OR input-ARRAY['roles','skills','cities','type','years','skillMode']<>'{}'::jsonb
 OR (input ? 'skillMode' AND NOT coalesce(input->>'skillMode' IN ('all','any'),false))
 OR (input->'years'<>'null' AND (jsonb_typeof(input->'years')<>'number' OR input->>'years' !~ '^([0-9]|[12][0-9]|30)$'))
 THEN RAISE invalid_parameter_value; END IF;
 FOREACH field IN ARRAY ARRAY['roles','skills','cities','type'] LOOP
  a:=input->field;
  IF jsonb_typeof(a) IS DISTINCT FROM 'array' THEN RAISE invalid_parameter_value; END IF;
  IF jsonb_array_length(a)>10 OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(a))<>jsonb_array_length(a)
    OR EXISTS(SELECT FROM jsonb_array_elements_text(a) x WHERE NOT EXISTS(
      SELECT FROM matching.terms t WHERE t.kind=field AND t.code=x.value)) THEN RAISE invalid_parameter_value; END IF;
 END LOOP;
 IF input->'skills'='[]' AND input->'roles'='[]' THEN RAISE invalid_parameter_value; END IF;
END $$;
ALTER FUNCTION matching.validate_spec(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION matching.validate_spec(jsonb) FROM PUBLIC;
COMMIT;
