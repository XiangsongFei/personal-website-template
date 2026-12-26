-- Only empty, disabled S11 fixtures can be removed. No CASCADE.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s11_target',true) IS DISTINCT FROM 'offline-match'
 THEN RAISE insufficient_privilege; END IF;
 LOCK TABLE matching.runtime,matching.jobs,matching.revisions IN ACCESS EXCLUSIVE MODE NOWAIT;
 IF EXISTS(SELECT FROM matching.runtime WHERE enabled) OR EXISTS(SELECT FROM matching.jobs) OR EXISTS(SELECT FROM matching.revisions)
 THEN RAISE insufficient_privilege; END IF;
END $$;
DROP FUNCTION IF EXISTS site_api.match_results(jsonb);
DROP FUNCTION IF EXISTS site_api.matching(jsonb);
DROP FUNCTION IF EXISTS matching.facts(text[],text);
DROP FUNCTION IF EXISTS matching.keep(jsonb,jsonb,jsonb);
DROP FUNCTION IF EXISTS matching.require_role(uuid,uuid,boolean);
DROP FUNCTION matching.validate_spec(jsonb);
DROP TABLE matching.revisions,matching.jobs,matching.terms,matching.runtime;
DROP SCHEMA matching;
COMMIT;
