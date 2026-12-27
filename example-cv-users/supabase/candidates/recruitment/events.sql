-- Separately reviewed, opt-in candidate for revocation events. The normal
-- install neither attaches triggers nor authorizes an existing deployment.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='12s';
SELECT pg_advisory_xact_lock(3303,5);
DO $gate$
BEGIN
 IF current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
 OR current_setting('ecv.recruit_revocation',true) IS DISTINCT FROM 'reviewed-v1'
 OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled AND retired_at IS NULL AND project_ref='__PROJECT__')
 OR (SELECT count(*) FROM cv_recruit.rollout WHERE NOT enabled AND NOT everyone)<>6
 OR current_setting('server_version_num')<>'170012'
 OR NOT has_table_privilege(current_user,'auth.users','TRIGGER')
 OR NOT has_table_privilege(current_user,'cv_product_private.accounts','TRIGGER')
 OR NOT has_table_privilege(current_user,'cv_product_private.s5_suspended','TRIGGER')
 OR NOT EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid='auth.users'::regclass
  AND t.tgname='ecv_owner_credential_changed' AND t.tgenabled='O' AND NOT t.tgisinternal)
 THEN RAISE insufficient_privilege;END IF;
END $gate$;
-- Access only the resulting account identifier. No credentials, actual
-- contact details, private text or Auth records are copied or mutated.
CREATE FUNCTION cv_recruit.retire_pending() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fence$
DECLARE who uuid;firm uuid;
BEGIN
 IF TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' THEN RAISE insufficient_privilege;END IF;
 IF TG_NAME='recruit_suspension' AND TG_RELID='cv_product_private.s5_suspended'::regclass THEN
  who:=NEW.owner_id;
 ELSIF TG_NAME='recruit_access' AND TG_RELID='cv_product_private.accounts'::regclass THEN
  who:=NEW.uid;
 ELSIF TG_NAME='recruit_identity' AND TG_RELID='auth.users'::regclass THEN
  who:=NEW.id;
 ELSE RAISE insufficient_privilege;END IF;
 IF NOT EXISTS(SELECT FROM cv_recruit.rollout WHERE enabled) THEN RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||who,0));
 -- A member acts under a currently eligible organization. A lapse of its
 -- owner also breaks outstanding delegated authority, even after recovery.
 FOR firm IN SELECT id FROM cv_recruit.orgs WHERE owner_id=who ORDER BY id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('recruit:org:'||firm,0));
  UPDATE cv_recruit.intents SET state='cancelled',seen=true WHERE state='pending' AND org=firm;
  UPDATE cv_recruit.tickets k SET expires=clock_timestamp() FROM cv_recruit.tasks t WHERE t.id=k.task
    AND t.org=firm AND k.used IS NULL AND k.expires>clock_timestamp();
  UPDATE cv_recruit.team_invites SET state='cancelled' WHERE state='pending' AND org=firm;
  UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE org=firm AND expires>clock_timestamp();
 END LOOP;
 UPDATE cv_recruit.intents SET state='cancelled',seen=true WHERE state='pending' AND who IN (recipient,sender);
 UPDATE cv_recruit.tickets SET expires=clock_timestamp() WHERE used IS NULL AND expires>clock_timestamp()
    AND (actor=who OR handle IN (SELECT handle FROM cv_recruit.cards WHERE account=who));
 UPDATE cv_recruit.invite_windows SET expires=clock_timestamp() WHERE account=who AND expires>clock_timestamp();
 UPDATE cv_recruit.membership_requests SET expires=clock_timestamp() WHERE applicant=who AND expires>clock_timestamp();
 UPDATE cv_recruit.team_invites SET state='cancelled' WHERE state='pending' AND who IN (recipient,sender);
 RETURN NEW;
END $fence$;
REVOKE ALL ON FUNCTION cv_recruit.retire_pending() FROM PUBLIC,authenticated,anon,service_role,authenticator,ecv_product_request,ecv_product_writer;
CREATE TRIGGER recruit_suspension AFTER INSERT OR UPDATE OF owner_id ON cv_product_private.s5_suspended
 FOR EACH ROW EXECUTE FUNCTION cv_recruit.retire_pending();
CREATE TRIGGER recruit_access AFTER UPDATE OF security_hold,enabled,invalid_before,epoch ON cv_product_private.accounts
 FOR EACH ROW WHEN (NEW.security_hold OR NOT NEW.enabled OR NEW.invalid_before IS DISTINCT FROM OLD.invalid_before OR NEW.epoch<>OLD.epoch)
 EXECUTE FUNCTION cv_recruit.retire_pending();
CREATE TRIGGER recruit_identity AFTER UPDATE OF banned_until,deleted_at,is_anonymous,email_confirmed_at ON auth.users
 FOR EACH ROW WHEN (NEW.banned_until IS DISTINCT FROM OLD.banned_until OR NEW.deleted_at IS NOT NULL
   OR NEW.is_anonymous IS DISTINCT FROM false OR NEW.email_confirmed_at IS NULL)
 EXECUTE FUNCTION cv_recruit.retire_pending();
DO $$ BEGIN
 IF NOT __EVENT_CONTRACT__ THEN RAISE insufficient_privilege; END IF;
END $$;
COMMIT;
