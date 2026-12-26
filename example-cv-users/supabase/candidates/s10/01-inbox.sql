-- R192. Network-disabled, disposable S9 cluster only.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$ BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s10_target',true) IS DISTINCT FROM 'inbox-fixture'
 OR to_regprocedure('site_api.enterprise(jsonb)') IS NULL THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA inbox;
REVOKE ALL ON SCHEMA inbox FROM PUBLIC;
GRANT USAGE ON SCHEMA inbox TO s9_writer;
CREATE TABLE inbox.runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,
 daily_limit integer NOT NULL DEFAULT 10 CHECK(daily_limit BETWEEN 1 AND 50));
INSERT INTO inbox.runtime(singleton) VALUES(true);
CREATE TABLE inbox.preferences(
 recipient uuid PRIMARY KEY REFERENCES hr.people,accepting boolean NOT NULL, badges boolean NOT NULL);
CREATE TABLE inbox.blocked(
 recipient uuid REFERENCES hr.people,org uuid REFERENCES hr.organizations,
 blocked_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(recipient,org));
-- A delivery is only a pointer to an S9 proposal. No résumé, message body or contact coordinates.
CREATE TABLE inbox.deliveries(
 intent uuid PRIMARY KEY REFERENCES hr.intents,recipient uuid NOT NULL REFERENCES hr.people,
 read_at timestamptz,withdrawn_at timestamptz);
CREATE INDEX inbox_recipient ON inbox.deliveries(recipient,intent);
CREATE INDEX inbox_unread ON inbox.deliveries(recipient) WHERE read_at IS NULL;
CREATE INDEX hr_org_time ON hr.intents(org,created DESC,id);
CREATE TABLE inbox.receipts(
 actor uuid REFERENCES hr.people,request_id uuid,op text NOT NULL, fingerprint bytea NOT NULL,
 outcome jsonb NOT NULL,occurred timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor,request_id));
DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY['runtime','preferences','blocked','deliveries','receipts'] LOOP
  EXECUTE format('ALTER TABLE inbox.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('ALTER TABLE inbox.%I FORCE ROW LEVEL SECURITY',rel);
  EXECUTE format('CREATE POLICY service ON inbox.%I TO s9_writer USING(true) WITH CHECK(true)',rel);
 END LOOP;
END $$;
GRANT SELECT ON inbox.runtime TO s9_writer;
GRANT SELECT,INSERT ON inbox.receipts TO s9_writer;
GRANT SELECT,INSERT,UPDATE ON inbox.deliveries,inbox.preferences TO s9_writer;
GRANT SELECT,INSERT,DELETE ON inbox.blocked TO s9_writer;
-- Backfill only still-authorized historical links. Never reconstruct withdrawn data.
-- A pre-S9 recipient can have a live grant without a membership tag.
-- Map only a current projection with a corresponding proposal, never raw users.
INSERT INTO hr.people(uid)
 SELECT DISTINCT s.owner_auth_user_id FROM hr.intents i
 JOIN talent.projection p ON p.id=i.talent_id AND p.revision=i.revision AND p.contact
 JOIN site_data.sites s ON s.id=p.site_id
 WHERE NOT EXISTS(SELECT FROM talent.frozen f WHERE f.site_id=s.id)
 ON CONFLICT(uid) DO NOTHING;
INSERT INTO inbox.deliveries(intent,recipient,read_at)
 SELECT i.id,s.owner_auth_user_id,CASE WHEN i.state<>'PENDING' THEN clock_timestamp() END
 FROM hr.intents i JOIN talent.projection p ON p.id=i.talent_id AND p.revision=i.revision AND p.contact
 JOIN site_data.sites s ON s.id=p.site_id JOIN hr.people u ON u.uid=s.owner_auth_user_id
 JOIN hr.organizations o ON o.id=i.org WHERE o.status='VERIFIED' AND o.valid_until>clock_timestamp()
 AND NOT EXISTS(SELECT FROM talent.frozen f WHERE f.site_id=s.id);
COMMIT;
