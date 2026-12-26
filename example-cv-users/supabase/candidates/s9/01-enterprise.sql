-- Disposable S8 rehearsal database only. No production entry points.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_user<>'postgres'
 OR current_setting('ecv.s9_target',true) IS DISTINCT FROM 'isolated-organizations'
 OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
 OR to_regprocedure('site_api.talent(jsonb)') IS NULL THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA hr;
CREATE ROLE s9_writer NOLOGIN NOINHERIT;
REVOKE ALL ON SCHEMA hr FROM PUBLIC;
GRANT USAGE ON SCHEMA site_data,site_private,site_api,talent,hr TO s9_writer;
GRANT USAGE ON SCHEMA hr TO s8_search;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification(),site_private.request_uid() TO s9_writer;
GRANT SELECT(id,owner_auth_user_id) ON site_data.sites TO s9_writer;
GRANT SELECT ON talent.runtime,talent.frozen,talent.projection TO s9_writer;
CREATE POLICY hr_current ON talent.projection FOR SELECT TO s9_writer USING (
 (SELECT enabled FROM talent.runtime WHERE singleton) AND
 NOT EXISTS(SELECT FROM talent.frozen f WHERE f.site_id=projection.site_id));
CREATE TABLE hr.runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,
 reviewer uuid REFERENCES site_data.sites(owner_auth_user_id));
INSERT INTO hr.runtime(singleton) VALUES(true);
CREATE TABLE hr.people(uid uuid PRIMARY KEY REFERENCES site_data.sites(owner_auth_user_id),
 tag text UNIQUE NOT NULL DEFAULT gen_random_uuid()::text);
CREATE TABLE hr.organizations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES hr.people,
 profile jsonb NOT NULL CHECK(jsonb_typeof(profile)='object' AND octet_length(profile::text)<=8192),
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PENDING','VERIFIED','REJECTED','DISABLED')),
 revision int NOT NULL DEFAULT 1 CHECK(revision>0), valid_until timestamptz,
 updated timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((status='VERIFIED')=(valid_until IS NOT NULL))
);
-- Ownership is a non-null immutable column. No membership mutation can remove it.
CREATE TABLE hr.members(org uuid REFERENCES hr.organizations,uid uuid REFERENCES hr.people,
 role text NOT NULL CHECK(role IN ('ADMIN','HR','VIEWER')),PRIMARY KEY(org,uid));
CREATE INDEX member_home ON hr.members(uid,org);
CREATE TABLE hr.invites(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES hr.organizations,
 recipient uuid NOT NULL REFERENCES hr.people,sender uuid NOT NULL REFERENCES hr.people,
 role text NOT NULL CHECK(role IN ('ADMIN','HR','VIEWER')),
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','ACCEPTED','DECLINED','CANCELLED','EXPIRED')),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '24 hours');
CREATE UNIQUE INDEX pending_member ON hr.invites(org,recipient) WHERE state='PENDING';
CREATE INDEX invitation_inbox ON hr.invites(recipient,state);
CREATE TABLE hr.bookmarks(org uuid REFERENCES hr.organizations,talent_id uuid,added timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,talent_id));
CREATE TABLE hr.intents(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES hr.organizations,
 sender uuid NOT NULL REFERENCES hr.people,talent_id uuid NOT NULL,revision integer NOT NULL,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','ACCEPTED','DECLINED','IGNORED','CANCELLED')),
 created timestamptz NOT NULL DEFAULT clock_timestamp(),expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 day');
CREATE INDEX contact_guard ON hr.intents(org,talent_id,created DESC);
CREATE TABLE hr.events(
 uid uuid NOT NULL,request_id uuid NOT NULL,org uuid NOT NULL REFERENCES hr.organizations,
 operation text NOT NULL,stamp timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(uid,request_id));
GRANT SELECT ON hr.runtime TO s9_writer;
GRANT SELECT,INSERT ON hr.people,hr.events TO s9_writer;
GRANT SELECT,INSERT,UPDATE ON hr.organizations,hr.invites,hr.intents TO s9_writer;
GRANT SELECT,INSERT,UPDATE,DELETE ON hr.members TO s9_writer;
GRANT SELECT,INSERT,DELETE ON hr.bookmarks TO s9_writer;
DO $$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['runtime','people','organizations','members','invites','bookmarks','intents','events'] LOOP
  EXECUTE format('ALTER TABLE hr.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('ALTER TABLE hr.%I FORCE ROW LEVEL SECURITY',rel);
  EXECUTE format('CREATE POLICY service ON hr.%I TO s9_writer USING(true) WITH CHECK(true)',rel);
 END LOOP;
END $$;

CREATE FUNCTION hr.actor() RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid;
BEGIN
 SELECT uid INTO STRICT who FROM site_private.lock_business_qualification();
 IF NOT EXISTS(SELECT FROM hr.runtime WHERE enabled)
 OR NOT EXISTS(SELECT FROM talent.runtime WHERE enabled)
 OR NOT EXISTS(SELECT FROM site_data.sites s WHERE owner_auth_user_id=who AND NOT EXISTS(
  SELECT FROM talent.frozen f WHERE f.site_id=s.id)) THEN RAISE insufficient_privilege; END IF;
 RETURN who;
END $$;
CREATE FUNCTION hr.role_for(target uuid,who uuid) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN owner_id=who THEN 'OWNER' ELSE (SELECT role FROM hr.members WHERE org=target AND uid=who) END
 FROM hr.organizations WHERE id=target
$$;
CREATE FUNCTION hr.directory() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid:=hr.actor(); target uuid:=nullif(current_setting('ecv.s9_org',true),'')::uuid;
BEGIN
 PERFORM FROM hr.organizations WHERE id=target AND status='VERIFIED' AND valid_until>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR hr.role_for(target,who) IS NULL THEN RAISE insufficient_privilege; END IF;
 RETURN true;
END $$;
CREATE FUNCTION hr.saved(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT hr.directory() AND EXISTS(SELECT FROM hr.bookmarks WHERE org=current_setting('ecv.s9_org')::uuid AND talent_id=target)
$$;
ALTER FUNCTION hr.actor() OWNER TO s9_writer;
ALTER FUNCTION hr.role_for(uuid,uuid) OWNER TO s9_writer;
ALTER FUNCTION hr.directory() OWNER TO s9_writer;
ALTER FUNCTION hr.saved(uuid) OWNER TO s9_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA hr FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr.directory(),hr.saved(uuid) TO s8_search;
-- Even the old simulator DB role must now pass organization checks.
CREATE POLICY require_org ON talent.projection AS RESTRICTIVE FOR SELECT TO s8_search
 USING ((SELECT hr.directory()));
COMMIT;
