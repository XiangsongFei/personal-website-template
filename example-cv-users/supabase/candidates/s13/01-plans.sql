-- Isolated demonstration points only. No provider, payment credentials or live entitlements.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s13_target',true) IS DISTINCT FROM 'demo-only'
 OR to_regprocedure('site_api.recruiting(jsonb)') IS NULL THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA platform;
REVOKE ALL ON SCHEMA platform FROM PUBLIC;
GRANT USAGE ON SCHEMA platform TO s9_writer;
CREATE TABLE platform.runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,
 operator_id uuid REFERENCES hr.people);
INSERT INTO platform.runtime(singleton) VALUES(true);
CREATE TABLE platform.plans(
 code text PRIMARY KEY CHECK(code IN ('free','pro','enterprise')),
 price int NOT NULL CHECK(price BETWEEN 0 AND 100000 AND (code='free')=(price=0)),
 allowance int NOT NULL CHECK(allowance BETWEEN 1 AND 1000),slots int NOT NULL CHECK(slots BETWEEN 1 AND 25),
 breakdown boolean NOT NULL,unit_points int NOT NULL CHECK(unit_points BETWEEN 1 AND 100));
INSERT INTO platform.plans VALUES('free',0,4,1,false,2),('pro',30,20,3,true,2),('enterprise',120,80,8,true,1);
ALTER TABLE platform.plans ADD COLUMN revision integer NOT NULL DEFAULT 1;
CREATE TABLE platform.orders(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),scope text NOT NULL, purchaser uuid NOT NULL REFERENCES hr.people,
 plan text NOT NULL REFERENCES platform.plans,amount integer NOT NULL CHECK(amount>0),
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','PAID','REFUNDED','VOID')),
 created timestamptz NOT NULL DEFAULT clock_timestamp(),paid_at timestamptz,refunded_at timestamptz,
 CHECK((state IN ('PAID','REFUNDED'))=(paid_at IS NOT NULL)),CHECK((state='REFUNDED')=(refunded_at IS NOT NULL)));
ALTER TABLE platform.orders ADD COLUMN quote_version integer NOT NULL CHECK(quote_version>0);
CREATE UNIQUE INDEX one_unpaid ON platform.orders(scope) WHERE state='PENDING';
CREATE INDEX scope_orders ON platform.orders(scope,created DESC);
CREATE TABLE platform.subscriptions(
 scope text PRIMARY KEY, source_id uuid NOT NULL UNIQUE REFERENCES platform.orders,expires timestamptz NOT NULL,
 ending boolean NOT NULL DEFAULT false,ended_at timestamptz);
CREATE TABLE platform.usage(
 actor uuid REFERENCES hr.people,request uuid,scope text NOT NULL,operation text NOT NULL,units int NOT NULL CHECK(units>=0),
 demo_points int NOT NULL CHECK(demo_points>=0),created timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor,request));
CREATE INDEX usage_window ON platform.usage(scope,created);
CREATE TABLE platform.receipts(
 actor uuid REFERENCES hr.people,request uuid,operation text NOT NULL,digest bytea NOT NULL,receipt jsonb NOT NULL,
 occurred timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor,request));
CREATE TABLE platform.cases(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),reporter uuid NOT NULL REFERENCES hr.people,
 subject text NOT NULL CHECK(subject IN ('CONTACT','COMPANY','ACCESS','BILLING','OTHER')),
 details text NOT NULL CHECK(length(btrim(details)) BETWEEN 1 AND 500),
 state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','REVIEW','RESOLVED','DISMISSED')),
 response text NOT NULL DEFAULT '',revision integer NOT NULL DEFAULT 1,created timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX reports_by_user ON platform.cases(reporter,created DESC);
-- Enumerated decisions only. No message body, review text, JD or credentials.
CREATE TABLE platform.audit(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),operation text NOT NULL CHECK(operation IN
 ('freeze','restore','disableOrg','resolve','configure')),
 category text NOT NULL CHECK(category IN ('ACCESS','SAFETY','CONFIG','CASE','MANUAL')),
 ref text NOT NULL CHECK(length(ref) BETWEEN 1 AND 10),
 occurred timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX operations_recent ON platform.audit(occurred DESC);
CREATE TABLE platform.suspensions(site_id uuid PRIMARY KEY REFERENCES site_data.sites, operator_id uuid NOT NULL REFERENCES hr.people);
DO $$DECLARE rel text;BEGIN
 FOREACH rel IN ARRAY ARRAY['runtime','plans','orders','subscriptions','usage','receipts','cases','audit','suspensions'] LOOP
  EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY',rel);
  EXECUTE format('CREATE POLICY service ON platform.%I TO s9_writer USING(true) WITH CHECK(true)',rel);
 END LOOP;
END $$;
GRANT SELECT ON platform.runtime,platform.plans TO s9_writer;
GRANT UPDATE(price,allowance,slots,unit_points,revision) ON platform.plans TO s9_writer;
GRANT SELECT,INSERT ON platform.receipts,platform.usage,platform.audit TO s9_writer;
GRANT SELECT,INSERT,UPDATE(state,paid_at,refunded_at) ON platform.orders TO s9_writer;
GRANT SELECT,INSERT,UPDATE(source_id,expires,ending,ended_at) ON platform.subscriptions TO s9_writer;
GRANT SELECT,INSERT,UPDATE(state,response,revision) ON platform.cases TO s9_writer;
GRANT SELECT,INSERT,DELETE ON platform.suspensions TO s9_writer;
GRANT INSERT,DELETE ON talent.frozen TO s9_writer;

CREATE FUNCTION platform.current_plan(bucket text) RETURNS platform.plans LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT p FROM platform.plans p WHERE p.code=coalesce((
  SELECT o.plan FROM platform.subscriptions s JOIN platform.orders o ON o.id=s.source_id AND o.scope=s.scope
  WHERE s.scope=bucket AND s.ended_at IS NULL AND s.expires>statement_timestamp() AND o.state='PAID'
 ),'free')
$$;
CREATE FUNCTION platform.charge(who uuid,bucket text,op text,rid uuid,company uuid) RETURNS void
 LANGUAGE plpgsql SET search_path='' AS $$
DECLARE plan platform.plans;active_count int;units_now int:=CASE WHEN op IN ('prepare','create','practice') THEN 1 ELSE 0 END;
BEGIN
 IF NOT EXISTS(SELECT FROM platform.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('plan:'||bucket,0));
 SELECT * INTO STRICT plan FROM platform.current_plan(bucket);
 SELECT count(*) INTO active_count FROM recruiting.tasks WHERE org=company AND state='ACTIVE';
 IF (op IN ('confirm','resume') AND active_count>=plan.slots)
  OR (op IN ('prepare','execute') AND active_count>plan.slots)
  OR ((units_now>0 OR op IN ('execute','resume','confirm')) AND (SELECT coalesce(sum(units),0) FROM platform.usage WHERE scope=bucket
    AND created>=date_trunc('month',statement_timestamp(),'UTC'))+units_now>plan.allowance)
 THEN RAISE SQLSTATE 'P0013'; END IF;
 INSERT INTO platform.usage VALUES(who,rid,bucket,op,units_now,units_now*plan.unit_points,clock_timestamp());
END $$;
ALTER FUNCTION platform.current_plan(text) OWNER TO s9_writer;
ALTER FUNCTION platform.charge(uuid,text,text,uuid,uuid) OWNER TO s9_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
CREATE OR REPLACE FUNCTION recruiting.admit(who uuid,company uuid,op text,request_id uuid) RETURNS void
 LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM recruiting.runtime WHERE enabled) THEN RAISE insufficient_privilege; END IF;
 IF op NOT IN ('pause','cancel') THEN PERFORM platform.charge(who,'team:'||company,op,request_id,company); END IF;
END $$;
COMMIT;
