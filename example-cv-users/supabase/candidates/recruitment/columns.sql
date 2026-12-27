-- Additive changes. Pre-existing cards remain anonymous and gain no fields.
ALTER TABLE cv_recruit.drafts
 ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(details::text)<=16000),
 ADD COLUMN sources jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(sources::text)<=512);
ALTER TABLE cv_recruit.cards
 ADD COLUMN disclosure jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(disclosure::text)<=16000),
 ADD COLUMN website jsonb;
-- Resolve the current approved address only. No S5 document or private site
-- identifier crosses this boundary, and no permission is added to the S5 role.
CREATE FUNCTION cv_recruit.site_link(person uuid) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $site$
DECLARE link jsonb;
BEGIN
 IF to_regclass('cv_product_private.s5_addresses') IS NULL OR
    to_regprocedure('cv_s5_gate.is_current_route(uuid,text,text,bigint)') IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 SELECT jsonb_build_object('url',CASE a.route_state
   WHEN 'verified' THEN 'https://'||a.slug||'.sites.example-cv.com'
   WHEN 'reserved' THEN 'https://sites.example-cv.com/'||a.slug END,'revision',a.publication_revision)
 INTO link FROM cv_product_private.s5_addresses a
 WHERE a.owner_id=person AND a.route_state IN ('verified','reserved')
  AND cv_s5_gate.is_current_route(a.site_id,a.slug,a.route_state,a.publication_revision);
 RETURN link;
END $site$;
REVOKE ALL ON FUNCTION cv_recruit.site_link(uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION cv_recruit.site_link(uuid) TO ecv_product_writer;
ALTER TABLE cv_recruit.orgs ADD COLUMN profile jsonb NOT NULL DEFAULT '{}'
 CHECK(jsonb_typeof(profile)='object' AND octet_length(profile::text)<=5200);
CREATE TABLE cv_recruit.invite_windows(account uuid PRIMARY KEY REFERENCES cv_product_private.accounts,
 ref uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),expires timestamptz NOT NULL);
CREATE TABLE cv_recruit.team_invites(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org uuid NOT NULL REFERENCES cv_recruit.orgs,
 sender uuid NOT NULL REFERENCES cv_product_private.accounts,recipient uuid NOT NULL REFERENCES cv_product_private.accounts,
 access text NOT NULL CHECK(access IN ('admin','hr','viewer')),created timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 day',state text NOT NULL DEFAULT 'pending'
 CHECK(state IN ('pending','joined','declined','cancelled','expired')),CHECK(sender<>recipient));
CREATE UNIQUE INDEX unique_team_pending ON cv_recruit.team_invites(org,recipient) WHERE state='pending';
CREATE INDEX team_received ON cv_recruit.team_invites(recipient,created DESC);
ALTER TABLE cv_recruit.invite_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_recruit.invite_windows FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_recruit.team_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_recruit.team_invites FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_recruit.invite_windows,cv_recruit.team_invites FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT,UPDATE ON cv_recruit.invite_windows,cv_recruit.team_invites TO ecv_product_writer;
GRANT DELETE ON cv_recruit.invite_windows TO ecv_product_writer;
CREATE POLICY window_scope ON cv_recruit.invite_windows TO ecv_product_writer
 USING((SELECT cv_product_private.actor(false)) IS NOT NULL) WITH CHECK((SELECT cv_product_private.actor(false)) IS NOT NULL);
CREATE POLICY invitation_scope ON cv_recruit.team_invites TO ecv_product_writer
 USING((SELECT cv_product_private.actor(false)) IS NOT NULL) WITH CHECK((SELECT cv_product_private.actor(false)) IS NOT NULL);

ALTER TABLE cv_recruit.prefs ADD COLUMN rev integer NOT NULL DEFAULT 1 CHECK(rev>0);
CREATE INDEX unread_requests ON cv_recruit.intents(recipient) WHERE NOT seen AND state='pending';
CREATE INDEX task_timeline ON cv_recruit.receipts(org,(result->>'task'),stamp DESC) WHERE stage=12;
ALTER TABLE cv_recruit.reports ADD COLUMN intent uuid REFERENCES cv_recruit.intents,
 ADD COLUMN note text CHECK(length(note)<=300), ADD COLUMN response text CHECK(length(response)<=300);
CREATE UNIQUE INDEX unique_contact_report ON cv_recruit.reports(author,intent) WHERE intent IS NOT NULL;
CREATE INDEX current_reports ON cv_recruit.reports(author,created DESC);
CREATE TABLE cv_recruit.restrictions(
 report uuid PRIMARY KEY REFERENCES cv_recruit.reports, authority uuid NOT NULL REFERENCES cv_product_private.accounts,
 member uuid REFERENCES cv_product_private.accounts, org uuid REFERENCES cv_recruit.orgs,
 reason text NOT NULL CHECK(reason IN ('safety','verification','consent')),
 imposed timestamptz NOT NULL DEFAULT clock_timestamp(),released timestamptz,
 CHECK((member IS NULL)<>(org IS NULL)));
CREATE INDEX held_recruiters ON cv_recruit.restrictions(member) WHERE released IS NULL;
CREATE INDEX held_organizations ON cv_recruit.restrictions(org) WHERE released IS NULL;
ALTER TABLE cv_recruit.restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_recruit.restrictions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_recruit.restrictions FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT,UPDATE(released) ON cv_recruit.restrictions TO ecv_product_writer;
CREATE POLICY case_control ON cv_recruit.restrictions TO ecv_product_writer USING((SELECT cv_product_private.actor(false)) IS NOT NULL)
 WITH CHECK((SELECT cv_product_private.actor(false)) IS NOT NULL);

-- Change only the original caller check. A local policy adjustment requires
-- explicit review instead of replacement by this installer.
DO $policies$
BEGIN
 IF (SELECT count(*) FROM pg_policy p WHERE p.polrelid IN ('cv_recruit.cards'::regclass,
    'cv_recruit.saved'::regclass,'cv_recruit.cohort'::regclass) AND p.polname='internal'
    AND p.polcmd='*' AND p.polpermissive AND p.polroles=ARRAY['ecv_product_writer'::regrole::oid]
    AND pg_get_expr(p.polqual,p.polrelid)='(cv_product_private.actor(false) IS NOT NULL)'
    AND pg_get_expr(p.polwithcheck,p.polrelid)='(cv_product_private.actor(false) IS NOT NULL)')<>3
  THEN RAISE insufficient_privilege;END IF;
END $policies$;

-- Actor verification concerns the signed caller, not the current card.
-- Resolve it once per statement as on the private draft policy. Keep the
-- original write checks, per-person eligibility, and final caller check.
ALTER POLICY internal ON cv_recruit.cards
 USING ((SELECT cv_product_private.actor(false)) IS NOT NULL);
ALTER POLICY internal ON cv_recruit.saved
 USING ((SELECT cv_product_private.actor(false)) IS NOT NULL);
ALTER POLICY internal ON cv_recruit.cohort
 USING ((SELECT cv_product_private.actor(false)) IS NOT NULL);

-- Personnel changes serialize against signed requests on the existing
-- rollout lock. Retire pending delegation permanently, including during a
-- short assignment. This hook belongs only to the private staff table.
CREATE FUNCTION cv_recruit.retire_delegation() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $duty$
DECLARE who uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(3303,5);
 IF TG_OP='UPDATE' AND NEW.account IS DISTINCT FROM OLD.account THEN
   RAISE invalid_parameter_value;
 END IF;
 who:=CASE WHEN TG_OP='DELETE' THEN OLD.account ELSE NEW.account END;
 UPDATE cv_recruit.intents SET state='cancelled',seen=true WHERE sender=who AND state='pending';
 UPDATE cv_recruit.team_invites SET state='cancelled' WHERE who IN (sender,recipient) AND state='pending';
 UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE applicant=who AND expires>clock_timestamp();
 UPDATE cv_recruit.invite_windows SET expires=clock_timestamp() WHERE account=who AND expires>clock_timestamp();
 UPDATE cv_recruit.tickets SET expires=clock_timestamp() WHERE actor=who AND used IS NULL AND expires>clock_timestamp();
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 RETURN NEW;
END $duty$;
REVOKE ALL ON FUNCTION cv_recruit.retire_delegation() FROM PUBLIC,anon,authenticated,service_role,authenticator;
CREATE TRIGGER retire_delegation BEFORE INSERT OR UPDATE OR DELETE ON cv_recruit.staff
 FOR EACH ROW EXECUTE FUNCTION cv_recruit.retire_delegation();

-- Expiration is effective even if the inbox has only been read. Subsequent
-- withdrawal, suspension or stage closure must not relabel a terminal row.
CREATE FUNCTION cv_recruit.keep_expired_intent() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $expiry$
BEGIN
 IF OLD.expires<=clock_timestamp() THEN
  IF NEW.state IN ('accepted','declined','ignored') THEN RAISE insufficient_privilege;END IF;
  NEW.state:='expired';
 END IF;
 RETURN NEW;
END $expiry$;
REVOKE ALL ON FUNCTION cv_recruit.keep_expired_intent() FROM PUBLIC,anon,authenticated,service_role,authenticator;
CREATE TRIGGER keep_expired_intent BEFORE UPDATE OF state ON cv_recruit.intents
 FOR EACH ROW WHEN (OLD.state='pending' AND NEW.state<>'pending')
 EXECUTE FUNCTION cv_recruit.keep_expired_intent();
