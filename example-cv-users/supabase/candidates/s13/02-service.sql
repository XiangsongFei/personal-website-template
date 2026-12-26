BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s13_target',true) IS DISTINCT FROM 'demo-only'
 OR NOT EXISTS(SELECT FROM platform.runtime WHERE NOT enabled) THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE FUNCTION platform.summary(who uuid,bucket text,company uuid,can_manage boolean) RETURNS jsonb
 LANGUAGE plpgsql SET search_path='' AS $$
DECLARE active_plan platform.plans; sub platform.subscriptions; detail jsonb; month_start timestamptz:=date_trunc('month',statement_timestamp(),'UTC');
BEGIN
 SELECT * INTO STRICT active_plan FROM platform.current_plan(bucket);
 SELECT * INTO sub FROM platform.subscriptions WHERE scope=bucket;
 IF active_plan.breakdown THEN
  SELECT coalesce(jsonb_agg(d ORDER BY d.operation),'[]') INTO detail FROM (
   SELECT operation,count(*) AS calls,sum(units) AS units,sum(demo_points) AS points FROM platform.usage
   WHERE scope=bucket AND created>=month_start GROUP BY operation) d;
 END IF;
 RETURN jsonb_build_object(
  'plan',active_plan.code,'manage',can_manage,'until',sub.expires,
  'state',CASE WHEN sub.scope IS NULL OR sub.ended_at IS NOT NULL THEN 'FREE' WHEN sub.expires<=statement_timestamp() THEN 'EXPIRED'
   WHEN sub.ending THEN 'ENDING' ELSE 'ACTIVE' END,
  'plans',(SELECT jsonb_agg(p ORDER BY price) FROM platform.plans p WHERE company IS NOT NULL OR code<>'enterprise'),
  'ledger',CASE WHEN can_manage THEN (SELECT coalesce(jsonb_agg(u ORDER BY u.created DESC),'[]') FROM (
   SELECT operation,units,demo_points,created FROM platform.usage WHERE scope=bucket AND units>0
   ORDER BY created DESC LIMIT 20) u) ELSE '[]'::jsonb END,
  'orders',CASE WHEN can_manage THEN (SELECT coalesce(jsonb_agg(o ORDER BY o.created DESC),'[]') FROM (
   SELECT id,plan,amount,state,created,paid_at,refunded_at,quote_version,id=sub.source_id AS current_order FROM platform.orders WHERE scope=bucket ORDER BY (id=sub.source_id) DESC,created DESC,id LIMIT 25) o)
   ELSE '[]'::jsonb END,
  'units',(SELECT coalesce(sum(units),0) FROM platform.usage WHERE scope=bucket AND created>=month_start),
  'active',(SELECT count(*) FROM recruiting.tasks WHERE org=company AND state='ACTIVE'),
  'points',(SELECT coalesce(sum(demo_points),0) FROM platform.usage WHERE scope=bucket AND created>=month_start),
  'detail',detail);
END $$;
ALTER FUNCTION platform.summary(uuid,text,uuid,boolean) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION platform.summary(uuid,text,uuid,boolean) FROM PUBLIC;

CREATE FUNCTION site_api.platform(cmd jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 who uuid:=hr.actor();op text:=cmd->>'op';company uuid:=(cmd->>'org')::uuid;item uuid:=(cmd->>'id')::uuid;
 bucket text:=CASE WHEN company IS NULL THEN 'personal:'||who ELSE 'team:'||company END;
 rid uuid:=(cmd->>'request')::uuid;fingerprint bytea:=sha256(convert_to(cmd::text,'UTF8'));prior platform.receipts;
 manager boolean:=company IS NULL;staff boolean;is_reviewer boolean;chosen platform.plans;payment platform.orders;
 sub platform.subscriptions;answer jsonb;is_admin_op boolean:=op IN ('desk','freeze','restore','disableOrg','resolve','configure');
BEGIN
 SELECT operator_id=who INTO staff FROM platform.runtime WHERE enabled;
 IF NOT FOUND OR staff IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT rt.reviewer=who INTO is_reviewer FROM hr.runtime rt WHERE rt.singleton;
 IF is_admin_op AND NOT staff THEN RAISE insufficient_privilege; END IF;
 IF op='identity' THEN RETURN jsonb_build_object('operations',staff,'reviewer',is_reviewer); END IF;
 IF op='desk' THEN RETURN platform.desk(); END IF;
 IF op='cases' THEN
  RETURN (SELECT coalesce(jsonb_agg(r ORDER BY r.created DESC),'[]') FROM (
   SELECT id,subject,details,state,response,revision,created FROM platform.cases WHERE reporter=who ORDER BY created DESC LIMIT 50) r);
 END IF;
 IF company IS NOT NULL THEN
  manager:=matching.require_role(who,company,op<>'summary')='OWNER';
 END IF;
 IF op='summary' THEN RETURN platform.summary(who,bucket,company,manager); END IF;
 IF NOT manager OR rid IS NULL OR op IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('platform:'||who||':'||rid,0));
 SELECT * INTO prior FROM platform.receipts WHERE actor=who AND request=rid;
 IF FOUND THEN
  IF prior.digest<>fingerprint THEN RAISE SQLSTATE 'PT409'; END IF;
  RETURN prior.receipt;
 END IF;
 answer:=jsonb_build_object('confirmed',true);
 IF is_admin_op THEN
  PERFORM platform.operate(who,cmd);
 ELSIF op='report' THEN
  IF cmd->>'subject' NOT IN ('CONTACT','COMPANY','ACCESS','BILLING','OTHER')
   OR length(btrim(cmd->>'details')) NOT BETWEEN 1 AND 500 THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO platform.cases(reporter,subject,details) VALUES(who,cmd->>'subject',cmd->>'details') RETURNING id INTO item;
  answer:=answer||jsonb_build_object('id',item);
 ELSIF op='practice' AND company IS NULL THEN
  PERFORM platform.charge(who,bucket,'practice',rid,NULL);
  answer:=answer||jsonb_build_object('state','PRACTICED');
 ELSE
  IF cmd->'human' IS DISTINCT FROM 'true'::jsonb THEN RAISE invalid_parameter_value; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('plan:'||bucket,0));
  SELECT * INTO sub FROM platform.subscriptions WHERE scope=bucket FOR UPDATE;
  IF op='order' THEN
   SELECT * INTO chosen FROM platform.plans WHERE code=cmd->>'plan' AND price>0 AND (company IS NOT NULL OR code<>'enterprise') FOR SHARE;
   IF NOT FOUND OR chosen.code=(platform.current_plan(bucket)).code THEN RAISE invalid_parameter_value; END IF;
   IF cmd ? 'planRevision' AND (cmd->>'planRevision')::int IS DISTINCT FROM chosen.revision THEN RAISE SQLSTATE 'PT409'; END IF;
   INSERT INTO platform.orders(scope,purchaser,plan,amount,quote_version) VALUES(bucket,who,chosen.code,chosen.price,chosen.revision) RETURNING * INTO payment;
  ELSIF op IN ('pay','refund','void') THEN
   SELECT * INTO payment FROM platform.orders WHERE id=item AND scope=bucket AND purchaser=who FOR UPDATE;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   IF op='pay' AND payment.state='PENDING' THEN
    UPDATE platform.orders SET state='PAID',paid_at=clock_timestamp() WHERE id=item RETURNING * INTO payment;
    INSERT INTO platform.subscriptions(scope,source_id,expires) VALUES(bucket,item,clock_timestamp()+interval '30 days')
     ON CONFLICT(scope) DO UPDATE SET source_id=excluded.source_id,expires=excluded.expires,ending=false,ended_at=NULL;
   ELSIF op='refund' AND payment.state='PAID' THEN
    UPDATE platform.orders SET state='REFUNDED',refunded_at=clock_timestamp() WHERE id=item RETURNING * INTO payment;
    UPDATE platform.subscriptions SET ended_at=clock_timestamp(),ending=false WHERE scope=bucket AND source_id=item AND ended_at IS NULL;
   ELSIF op='void' AND payment.state='PENDING' THEN
    UPDATE platform.orders SET state='VOID' WHERE id=item RETURNING * INTO payment;
   ELSIF NOT ((op='pay' AND payment.state='PAID') OR (op='refund' AND payment.state='REFUNDED') OR (op='void' AND payment.state='VOID'))
   THEN RAISE SQLSTATE 'PT409'; END IF;
  ELSIF op IN ('end','resume','downgrade') THEN
   IF sub.scope IS NULL OR sub.source_id IS DISTINCT FROM item OR sub.ended_at IS NOT NULL OR sub.expires<=clock_timestamp()
    THEN RAISE SQLSTATE 'PT409'; END IF;
   UPDATE platform.subscriptions SET ending=op='end',ended_at=CASE WHEN op='downgrade' THEN clock_timestamp() END WHERE scope=bucket;
  ELSE RAISE invalid_parameter_value; END IF;
  IF payment.id IS NOT NULL THEN answer:=answer||jsonb_build_object('id',payment.id,'state',payment.state); END IF;
 END IF;
 INSERT INTO platform.receipts VALUES(who,rid,op,fingerprint,answer,clock_timestamp());
 RETURN answer;
END $$;
ALTER FUNCTION site_api.platform(jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION site_api.platform(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_api.platform(jsonb) TO s5_gateway;
COMMIT;
