-- P48 standalone rehearsal, never loaded by the product or release installer.
-- No authenticated API, new login, automatic approval, or paid entitlement.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $scope$
BEGIN
 IF current_user <> 'postgres' OR current_user <> session_user
    OR current_setting('ecv.management_trial',true) IS DISTINCT FROM 'isolated-p48'
    OR NOT EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS (SELECT FROM cv_product_private.runtime WHERE singleton AND enabled AND retired_at IS NULL)
    OR EXISTS (SELECT FROM pg_namespace WHERE nspname='cv_management_trial')
 THEN RAISE insufficient_privilege; END IF;
END $scope$;

CREATE SCHEMA cv_management_trial;
REVOKE ALL ON SCHEMA cv_management_trial FROM PUBLIC,anon,authenticated,service_role,authenticator,ecv_product_request,ecv_product_writer;
CREATE TABLE cv_management_trial.budget (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 authorized_until timestamptz,
 max_teams integer NOT NULL DEFAULT 0 CHECK(max_teams>=0),
 CHECK(NOT enabled OR (authorized_until IS NOT NULL AND isfinite(authorized_until) AND max_teams>0))
);
INSERT INTO cv_management_trial.budget(singleton) VALUES(true);
CREATE TABLE cv_management_trial.issued (
 org uuid PRIMARY KEY REFERENCES cv_recruit.orgs(id),
 owner_id uuid NOT NULL,
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(expires_at=issued_at+interval '2160 hours')
);
ALTER TABLE cv_management_trial.budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_management_trial.budget FORCE ROW LEVEL SECURITY;
ALTER TABLE cv_management_trial.issued ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_management_trial.issued FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA cv_management_trial FROM PUBLIC,anon,authenticated,service_role,authenticator,ecv_product_request,ecv_product_writer;

-- Check the same live owner, verification and rollout predicates directly.
-- The request role's internal routines are not granted to the installer.
CREATE FUNCTION cv_management_trial.eligible(company uuid, owner_uid uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $eligible$
 SELECT EXISTS(SELECT FROM cv_recruit.orgs o WHERE o.id=company AND o.owner_id=owner_uid
    AND o.state='approved' AND o.expires>clock_timestamp())
    AND cv_recruit.live(owner_uid)
    AND NOT EXISTS(SELECT FROM cv_recruit.restrictions WHERE released IS NULL
                   AND (org=company OR member=owner_uid))
    AND NOT EXISTS(SELECT FROM cv_recruit.staff s WHERE s.account=owner_uid OR EXISTS
       (SELECT FROM cv_recruit.members m WHERE m.org=company AND m.account=s.account))
    AND (SELECT count(*) FROM cv_recruit.rollout r WHERE stage IN (9,12,13) AND enabled
        AND (everyone OR EXISTS(SELECT FROM cv_recruit.cohort c WHERE c.stage=r.stage AND c.account=owner_uid)))=3
$eligible$;

-- Serialized with existing signed requests. A rejected issue cannot mutate
-- an allocation, consume a slot, reset usage or change approval duration.
CREATE FUNCTION cv_management_trial.issue(company uuid, cost_confirmed boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $issue$
DECLARE owner_uid uuid; moment timestamptz; cap cv_management_trial.budget;
BEGIN
 IF current_user <> 'postgres' OR current_user <> session_user OR cost_confirmed IS NOT TRUE
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(3303,5);
 SELECT * INTO STRICT cap FROM cv_management_trial.budget WHERE singleton FOR UPDATE;
 IF NOT cap.enabled OR cap.authorized_until<=clock_timestamp()
    OR (SELECT count(*) FROM cv_management_trial.issued)>=cap.max_teams
    OR EXISTS (SELECT FROM cv_management_trial.issued WHERE org=company)
 THEN RETURN false; END IF;
 SELECT owner_id INTO owner_uid FROM cv_recruit.orgs WHERE id=company FOR UPDATE;
 IF NOT FOUND OR NOT cv_management_trial.eligible(company,owner_uid)
    OR EXISTS (SELECT FROM cv_recruit.limits WHERE scope='team:'||company)
    OR EXISTS (SELECT FROM cv_recruit.usage WHERE scope='team:'||company)
 THEN RETURN false; END IF;
 moment:=clock_timestamp();
 INSERT INTO cv_recruit.limits(scope,allowance,slots,expires,rev)
 VALUES('team:'||company,20,2,moment+interval '2160 hours',1)
 ON CONFLICT(scope) DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO cv_management_trial.issued(org,owner_id,issued_at,expires_at)
 VALUES(company,owner_uid,moment,moment+interval '2160 hours');
 IF cap.authorized_until<=clock_timestamp() OR NOT cv_management_trial.eligible(company,owner_uid)
 THEN RAISE insufficient_privilege; END IF;
 RETURN true;
END $issue$;

-- Only retire this exact allocation. Another issuer's revision is a conflict.
CREATE FUNCTION cv_management_trial.revoke_trial(company uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $stop$
DECLARE original cv_management_trial.issued; moment timestamptz;
BEGIN
 IF current_user <> 'postgres' OR current_user <> session_user THEN RAISE insufficient_privilege;END IF;
 PERFORM pg_advisory_xact_lock(3303,5);
 SELECT * INTO original FROM cv_management_trial.issued WHERE org=company FOR UPDATE;
 IF NOT FOUND OR original.revoked_at IS NOT NULL THEN RETURN false; END IF;
 moment:=clock_timestamp();
 UPDATE cv_recruit.limits SET expires=least(expires,moment),rev=rev+1
 WHERE scope='team:'||company AND allowance=20 AND slots=2 AND rev=1
   AND expires=original.expires_at AND EXISTS
   (SELECT FROM cv_recruit.orgs WHERE id=company AND owner_id=original.owner_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'Trial allocation changed' USING ERRCODE='PT409'; END IF;
 UPDATE cv_recruit.tickets k SET expires=moment FROM cv_recruit.tasks t
 WHERE k.task=t.id AND t.org=company AND k.used IS NULL AND k.expires>moment;
 UPDATE cv_management_trial.issued SET revoked_at=moment WHERE org=company;
 RETURN true;
END $stop$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cv_management_trial FROM PUBLIC,anon,authenticated,service_role,authenticator,ecv_product_request,ecv_product_writer;
COMMIT;
