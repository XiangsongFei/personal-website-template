-- Only the disposable, socket-only S11 harness can install this candidate.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s12_target',true) IS DISTINCT FROM 'local-agent'
 OR to_regprocedure('site_api.match_results(jsonb)') IS NULL THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA recruiting;
REVOKE ALL ON SCHEMA recruiting FROM PUBLIC;
GRANT USAGE ON SCHEMA recruiting TO s9_writer;
CREATE TABLE recruiting.runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO recruiting.runtime(singleton) VALUES(true);
CREATE TABLE recruiting.tasks(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES hr.organizations,
 creator uuid NOT NULL REFERENCES hr.people,job uuid NOT NULL REFERENCES matching.jobs,job_revision int NOT NULL,
 goal text NOT NULL CHECK(length(btrim(goal)) BETWEEN 1 AND 120),jd text NOT NULL CHECK(length(jd) BETWEEN 1 AND 4000),
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','ACTIVE','PAUSED','CANCELLED')),
 revision int NOT NULL DEFAULT 1 CHECK(revision>0),confirmed_by uuid REFERENCES hr.people,
 updated timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(state NOT IN ('ACTIVE','PAUSED') OR confirmed_by IS NOT NULL));
CREATE INDEX task_directory ON recruiting.tasks(org,updated DESC,id);
CREATE TABLE recruiting.proposals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),task uuid NOT NULL REFERENCES recruiting.tasks,
 actor uuid NOT NULL REFERENCES hr.people,basis integer NOT NULL,talent_id uuid NOT NULL,version integer NOT NULL,
 draft text NOT NULL CHECK(length(btrim(draft)) BETWEEN 1 AND 600),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
 sent uuid UNIQUE REFERENCES hr.intents,confirmed_at timestamptz,
 UNIQUE(task,basis),CHECK((sent IS NULL)=(confirmed_at IS NULL)));
CREATE TABLE recruiting.events(
 actor uuid NOT NULL REFERENCES hr.people,request uuid NOT NULL,task uuid NOT NULL REFERENCES recruiting.tasks,
 revision int NOT NULL,operation text NOT NULL,digest bytea NOT NULL,receipt jsonb NOT NULL,
 occurred timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor,request),UNIQUE(task,revision));
DO $$DECLARE rel text;BEGIN
 FOREACH rel IN ARRAY ARRAY['runtime','tasks','proposals','events'] LOOP
 EXECUTE format('ALTER TABLE recruiting.%I ENABLE ROW LEVEL SECURITY',rel);
 EXECUTE format('ALTER TABLE recruiting.%I FORCE ROW LEVEL SECURITY',rel);
 EXECUTE format('CREATE POLICY service ON recruiting.%I TO s9_writer USING(true) WITH CHECK(true)',rel);
 END LOOP;
END $$;
GRANT SELECT ON recruiting.runtime TO s9_writer;
GRANT SELECT,INSERT,UPDATE(jd,state,revision,updated,confirmed_by) ON recruiting.tasks TO s9_writer;
GRANT SELECT,INSERT,UPDATE(sent,confirmed_at) ON recruiting.proposals TO s9_writer;
GRANT SELECT,INSERT ON recruiting.events TO s9_writer;
-- In S12 only local rehearsal operations are available. S13 can meter this hook.
CREATE FUNCTION recruiting.admit(who uuid,company uuid,op text,request_id uuid) RETURNS void
 LANGUAGE plpgsql SET search_path='' AS $$
 BEGIN
 IF NOT EXISTS(SELECT FROM recruiting.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
 END $$;
ALTER FUNCTION recruiting.admit(uuid,uuid,text,uuid) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION recruiting.admit(uuid,uuid,text,uuid) FROM PUBLIC;
COMMIT;
