-- Private V70 extension candidate. Not installed by the normal migration runner.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);
DO $pre$
BEGIN
 IF current_setting('ecv.recruit_install',true) IS DISTINCT FROM 'v70-closed-v1'
 OR current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
 OR current_setting('server_version_num')<>'170012'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled AND retired_at IS NULL
  AND project_ref='__PROJECT__' AND auth_issuer='https://__PROJECT__.supabase.co/auth/v1')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure
  AND prosecdef AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']
  AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='__ACTOR__')
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname IN ('talent','hr','inbox','matching','recruiting','platform','cv_recruit','site_data'))
 OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton)
 OR EXISTS(SELECT FROM pg_auth_members WHERE grantor='postgres'::regrole AND member='postgres'::regrole
    AND roleid IN ('ecv_product_writer'::regrole,'ecv_product_request'::regrole))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request') AND (rolcanlogin OR rolsuper OR rolbypassrls))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role','postgres')
  AND (pg_has_role(oid,'ecv_product_writer','SET') OR pg_has_role(oid,'ecv_product_request','SET')))
 OR (SELECT count(*) FROM pg_class WHERE oid IN ('cv_product_private.workspaces'::regclass,'cv_product_private.s5_suspended'::regclass,
   'cv_product_private.accounts'::regclass,'cv_product_gate.signing_key'::regclass,'cv_product_gate.seen'::regclass)
   AND relrowsecurity AND relforcerowsecurity)<>5
 THEN RAISE insufficient_privilege; END IF;
END $pre$;
CREATE SCHEMA cv_recruit;
REVOKE ALL ON SCHEMA cv_recruit FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT USAGE,CREATE ON SCHEMA cv_recruit TO ecv_product_writer,ecv_product_request;
CREATE TABLE cv_recruit.rollout(stage smallint PRIMARY KEY CHECK(stage BETWEEN 8 AND 13),
 enabled boolean NOT NULL DEFAULT false, everyone boolean NOT NULL DEFAULT false, generation bigint NOT NULL DEFAULT 1);
CREATE FUNCTION cv_recruit.fence_rollout() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(3303,5);
 IF OLD.stage BETWEEN 8 AND 10 AND OLD.enabled AND
   (NOT NEW.enabled OR OLD.everyone AND NOT NEW.everyone) THEN
  UPDATE cv_recruit.intents SET state='cancelled',seen=true WHERE state='pending';
 END IF;
 IF OLD.stage=9 AND OLD.enabled AND (NOT NEW.enabled OR OLD.everyone AND NOT NEW.everyone) THEN
  UPDATE cv_recruit.invite_windows SET expires=clock_timestamp() WHERE expires>clock_timestamp();
  UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE expires>clock_timestamp();
  UPDATE cv_recruit.team_invites SET state='cancelled' WHERE state='pending';
 END IF;
 NEW.generation:=OLD.generation+1;
 RETURN NEW;
END $$;
CREATE TRIGGER change_fence BEFORE UPDATE ON cv_recruit.rollout FOR EACH ROW EXECUTE FUNCTION cv_recruit.fence_rollout();
INSERT INTO cv_recruit.rollout(stage) SELECT generate_series(8,13);
CREATE TABLE cv_recruit.cohort(stage smallint REFERENCES cv_recruit.rollout,account uuid REFERENCES cv_product_private.accounts,
 PRIMARY KEY(stage,account));
CREATE TABLE cv_recruit.staff(account uuid PRIMARY KEY REFERENCES cv_product_private.accounts,
 duty text NOT NULL CHECK(duty IN ('review','operations')),expires timestamptz NOT NULL);
CREATE TABLE cv_recruit.drafts(
 account uuid PRIMARY KEY, site uuid NOT NULL UNIQUE, handle uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 FOREIGN KEY(account,site) REFERENCES cv_product_private.workspaces(owner_id,site_id),
 rev integer NOT NULL CHECK(rev>0), state text NOT NULL CHECK(state IN ('draft','active','paused','withdrawn')),
 data jsonb NOT NULL CHECK(octet_length(data::text)<=4096),updated timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE cv_recruit.cards(handle uuid PRIMARY KEY REFERENCES cv_recruit.drafts(handle), account uuid UNIQUE NOT NULL REFERENCES cv_recruit.drafts(account),
 rev integer NOT NULL, facts jsonb NOT NULL, contact boolean NOT NULL, approved timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX recent_cards ON cv_recruit.cards(approved DESC,handle);
CREATE INDEX card_facts ON cv_recruit.cards USING gin(facts);
CREATE TABLE cv_recruit.consents(account uuid REFERENCES cv_product_private.accounts,rev integer,
 version integer NOT NULL,action text NOT NULL,search boolean NOT NULL,contact boolean NOT NULL,
 fields text[] NOT NULL,digest bytea NOT NULL,stamp timestamptz DEFAULT clock_timestamp(),PRIMARY KEY(account,rev));
CREATE TABLE cv_recruit.orgs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL REFERENCES cv_product_private.accounts,
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 90),rev integer NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','pending','approved','rejected','disabled')),
 reason text CHECK(length(reason)<=240),expires timestamptz,CHECK((state='approved')=(expires IS NOT NULL)));
CREATE INDEX owner_org ON cv_recruit.orgs(owner_id);
CREATE TABLE cv_recruit.members(id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),org uuid REFERENCES cv_recruit.orgs, account uuid REFERENCES cv_product_private.accounts,
 access text NOT NULL CHECK(access IN ('admin','hr','viewer')),PRIMARY KEY(org,account));
CREATE INDEX memberships ON cv_recruit.members(account);
CREATE TABLE cv_recruit.membership_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid REFERENCES cv_recruit.orgs,
 applicant uuid NOT NULL REFERENCES cv_product_private.accounts,expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 day',
 UNIQUE(org,applicant));
CREATE TABLE cv_recruit.saved(org uuid REFERENCES cv_recruit.orgs, handle uuid REFERENCES cv_recruit.drafts(handle),
 PRIMARY KEY(org,handle));
CREATE TABLE cv_recruit.prefs(account uuid PRIMARY KEY REFERENCES cv_product_private.accounts,accepting boolean NOT NULL,badge boolean NOT NULL);
CREATE TABLE cv_recruit.blocked(account uuid REFERENCES cv_product_private.accounts,org uuid REFERENCES cv_recruit.orgs,PRIMARY KEY(account,org));
CREATE TABLE cv_recruit.intents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES cv_recruit.orgs,
 sender uuid NOT NULL REFERENCES cv_product_private.accounts,recipient uuid NOT NULL REFERENCES cv_product_private.accounts,
 handle uuid NOT NULL,rev integer NOT NULL, state text NOT NULL CHECK(state IN ('pending','accepted','declined','ignored','cancelled','expired')),
 created timestamptz NOT NULL DEFAULT clock_timestamp(),expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 day',
 seen boolean NOT NULL DEFAULT false,CHECK(sender<>recipient));
CREATE INDEX received ON cv_recruit.intents(recipient,created DESC);
CREATE INDEX sent ON cv_recruit.intents(org,created DESC);
CREATE UNIQUE INDEX once_pending ON cv_recruit.intents(org,recipient) WHERE state='pending';
CREATE TABLE cv_recruit.jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES cv_recruit.orgs,
 rev integer NOT NULL DEFAULT 1,title text NOT NULL CHECK(length(title) BETWEEN 1 AND 80),spec jsonb NOT NULL,updated timestamptz DEFAULT clock_timestamp(),UNIQUE(org,id));
CREATE INDEX job_history ON cv_recruit.jobs(org,updated DESC);
CREATE TABLE cv_recruit.tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL, job uuid NOT NULL,
 FOREIGN KEY(org,job) REFERENCES cv_recruit.jobs(org,id),job_rev integer NOT NULL,owner_id uuid NOT NULL REFERENCES cv_product_private.accounts,
 state text NOT NULL CHECK(state IN ('draft','active','paused','cancelled')),rev integer NOT NULL DEFAULT 1,
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 120),jd text NOT NULL CHECK(length(jd) BETWEEN 1 AND 4000));
CREATE INDEX task_scope ON cv_recruit.tasks(org,owner_id);
CREATE TABLE cv_recruit.tickets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),task uuid NOT NULL REFERENCES cv_recruit.tasks,
 basis integer NOT NULL,actor uuid NOT NULL REFERENCES cv_product_private.accounts,handle uuid NOT NULL,rev integer NOT NULL,
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '10 minutes', used uuid UNIQUE REFERENCES cv_recruit.intents,
 generations bigint[] NOT NULL,UNIQUE(task,basis));
CREATE INDEX active_tickets ON cv_recruit.tickets(handle,actor) WHERE used IS NULL;
-- No orders, example prices, automatic entitlements, payment adapters or synthetic staff.
CREATE TABLE cv_recruit.limits(scope text PRIMARY KEY, allowance integer NOT NULL CHECK(allowance>=0),
 slots integer NOT NULL CHECK(slots>=0),expires timestamptz NOT NULL,rev integer NOT NULL CHECK(rev>0));
CREATE TABLE cv_recruit.usage(scope text,request uuid,actor uuid REFERENCES cv_product_private.accounts,action text,
 occurred timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor,request));
CREATE INDEX usage_scope ON cv_recruit.usage(scope,occurred);
CREATE TABLE cv_recruit.reports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),author uuid REFERENCES cv_product_private.accounts,
 subject text NOT NULL CHECK(subject IN ('access','consent','company','contact')),state text NOT NULL DEFAULT 'open'
 CHECK(state IN ('open','review','closed')),rev integer NOT NULL DEFAULT 1,created timestamptz DEFAULT clock_timestamp());
CREATE TABLE cv_recruit.receipts(actor uuid,request uuid,stage smallint NOT NULL,org uuid,action text NOT NULL,
 fingerprint bytea NOT NULL,result jsonb NOT NULL,stamp timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor,request));
CREATE INDEX by_stage ON cv_recruit.receipts(stage,stamp DESC);

DO $acl$
DECLARE rel text;
BEGIN
 FOR rel IN SELECT tablename FROM pg_tables WHERE schemaname='cv_recruit' LOOP
  EXECUTE format('ALTER TABLE cv_recruit.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('ALTER TABLE cv_recruit.%I FORCE ROW LEVEL SECURITY',rel);
  EXECUTE format('REVOKE ALL ON cv_recruit.%I FROM PUBLIC,anon,authenticated,authenticator,service_role',rel);
  IF rel IN ('drafts','consents','prefs','blocked') THEN
   EXECUTE format('CREATE POLICY personal ON cv_recruit.%I TO ecv_product_writer USING(account=(SELECT cv_product_private.actor(false))) WITH CHECK(account=(SELECT cv_product_private.actor(false)))',rel);
  ELSE
   EXECUTE format('CREATE POLICY internal ON cv_recruit.%I TO ecv_product_writer USING(cv_product_private.actor(false) IS NOT NULL) WITH CHECK(cv_product_private.actor(false) IS NOT NULL)',rel);
  END IF;
  EXECUTE format('GRANT SELECT ON cv_recruit.%I TO ecv_product_writer',rel);
  IF rel NOT IN ('rollout','staff','limits','cohort') THEN
   EXECUTE format('GRANT INSERT ON cv_recruit.%I TO ecv_product_writer',rel);
  END IF;
 END LOOP;
END $acl$;
GRANT UPDATE ON cv_recruit.drafts,cv_recruit.cards,cv_recruit.orgs,cv_recruit.members,cv_recruit.membership_requests,
 cv_recruit.intents,cv_recruit.jobs,cv_recruit.tasks,cv_recruit.tickets,cv_recruit.prefs,cv_recruit.reports TO ecv_product_writer;
GRANT DELETE ON cv_recruit.cards,cv_recruit.members,cv_recruit.membership_requests,cv_recruit.blocked,cv_recruit.saved TO ecv_product_writer;
-- A revoked cohort membership cannot be resurrected by a later admission.
-- The management role already owns these tables. No extra application grants.
CREATE FUNCTION cv_recruit.leave_cohort() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(3303,5);
 IF OLD.stage BETWEEN 8 AND 12 AND EXISTS(SELECT FROM cv_recruit.rollout WHERE stage=OLD.stage AND NOT everyone) THEN
  UPDATE cv_recruit.tickets SET expires=clock_timestamp() WHERE used IS NULL AND expires>clock_timestamp()
    AND (actor=OLD.account OR handle IN (SELECT handle FROM cv_recruit.cards WHERE account=OLD.account));
  IF OLD.stage=9 THEN
   UPDATE cv_recruit.invite_windows SET expires=clock_timestamp() WHERE account=OLD.account AND expires>clock_timestamp();
   UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE applicant=OLD.account AND expires>clock_timestamp();
   UPDATE cv_recruit.team_invites SET state='cancelled' WHERE state='pending' AND OLD.account IN (sender,recipient);
  END IF;
  IF OLD.stage<=10 THEN
   UPDATE cv_recruit.intents SET state='cancelled',seen=true WHERE state='pending' AND OLD.account IN (recipient,sender);
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cohort_revocation BEFORE DELETE OR UPDATE ON cv_recruit.cohort
 FOR EACH ROW EXECUTE FUNCTION cv_recruit.leave_cohort();
-- Private boolean checks only. Never expose another user's draft, settings, suspension or account.
CREATE FUNCTION cv_recruit.live(person uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_product_private.accounts a WHERE a.uid=person AND a.enabled AND NOT a.security_hold)
  AND NOT EXISTS(SELECT FROM cv_product_private.s5_suspended WHERE owner_id=person)
  AND EXISTS(SELECT FROM auth.users u WHERE u.id=person AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND NOT u.is_anonymous AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()))
$$;
CREATE FUNCTION cv_recruit.contactable(person uuid,company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM cv_recruit.prefs WHERE account=person AND NOT accepting)
  AND NOT EXISTS(SELECT FROM cv_recruit.blocked WHERE account=person AND org=company)
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cv_recruit FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv_recruit.live(uuid),cv_recruit.contactable(uuid,uuid) TO ecv_product_writer;
-- @columns
SET LOCAL ROLE ecv_product_writer;
-- @routines
RESET ROLE;
-- @entry
REVOKE CREATE ON SCHEMA cv_recruit FROM ecv_product_writer,ecv_product_request;
REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_class t WHERE t.relnamespace='cv_recruit'::regnamespace AND t.relkind='r' AND
    (has_table_privilege('authenticated',t.oid,'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('anon',t.oid,'SELECT,INSERT,UPDATE,DELETE')))
 OR EXISTS(SELECT FROM cv_recruit.rollout WHERE enabled OR everyone)
 THEN RAISE insufficient_privilege; END IF;
END $$;
COMMIT;
