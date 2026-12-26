BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR current_setting('ecv.s13_target',true) IS DISTINCT FROM 'demo-only'
 OR NOT EXISTS(SELECT FROM platform.runtime WHERE NOT enabled) THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE FUNCTION platform.desk() RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT jsonb_build_object('people',(SELECT jsonb_agg(jsonb_build_object('tag',p.tag,'frozen',f.site_id IS NOT NULL,
  'managed',EXISTS(SELECT FROM platform.suspensions WHERE site_id=s.id),'protected',p.uid IN (
  (SELECT operator_id FROM platform.runtime),(SELECT reviewer FROM hr.runtime))) ORDER BY p.tag)
  FROM hr.people p JOIN site_data.sites s ON s.owner_auth_user_id=p.uid LEFT JOIN talent.frozen f ON f.site_id=s.id),
 'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'revision',o.revision,'zh',o.profile->>'zh',
  'en',o.profile->>'en','status',CASE WHEN o.status='VERIFIED' AND o.valid_until<=statement_timestamp() THEN 'EXPIRED' ELSE o.status END) ORDER BY updated DESC),'[]') FROM hr.organizations o),
 'history',(SELECT coalesce(jsonb_agg(x ORDER BY x.occurred DESC),'[]') FROM (
  SELECT * FROM (
    SELECT operation,category,ref,occurred,'OPS' AS authority FROM platform.audit
    UNION ALL
    SELECT operation,'MANUAL',left(org::text,8),stamp,CASE WHEN operation='disable' THEN 'OWNER' ELSE 'REVIEW' END
    FROM hr.events WHERE operation IN ('approve','reject','disable')
  ) actions ORDER BY occurred DESC LIMIT 50) x),
 'tickets',(SELECT coalesce(jsonb_agg(x ORDER BY x.created DESC),'[]') FROM
  (SELECT id,subject,state,details,response,created,revision FROM platform.cases ORDER BY created DESC LIMIT 100) x),
 'plans',(SELECT jsonb_agg(p ORDER BY price) FROM platform.plans p),
 'metrics',jsonb_build_object(
  'members',(SELECT count(*) FROM hr.people),
  'organizations',(SELECT count(*) FROM hr.organizations),
  'verified',(SELECT count(*) FROM hr.organizations WHERE status='VERIFIED' AND valid_until>statement_timestamp()),
  'pending',(SELECT count(*) FROM hr.organizations WHERE status='PENDING'),
  'openCases',(SELECT count(*) FROM platform.cases WHERE state IN ('OPEN','REVIEW')),
  'tasks',(SELECT count(*) FROM recruiting.tasks),
  'units',(SELECT coalesce(sum(units),0) FROM platform.usage),
  'points',(SELECT coalesce(sum(demo_points),0) FROM platform.usage),
  'paid',(SELECT count(*) FROM platform.orders WHERE state='PAID'),
  'refunds',(SELECT count(*) FROM platform.orders WHERE state='REFUNDED'),
  'subscriptions',(SELECT count(*) FROM platform.subscriptions WHERE ended_at IS NULL AND expires>statement_timestamp())
 ))
$$;

CREATE FUNCTION platform.operate(who uuid,cmd jsonb) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=cmd->>'op'; target uuid:=(cmd->>'id')::uuid; version_no int:=(cmd->>'revision')::int;
BEGIN
 IF NOT EXISTS(SELECT FROM platform.runtime WHERE enabled AND operator_id=who)
  OR cmd->'human' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
 IF op IN ('freeze','restore') THEN
  SELECT s.id INTO target FROM hr.people p JOIN site_data.sites s ON s.owner_auth_user_id=p.uid
    WHERE tag=cmd->>'tag' AND p.uid<>who AND p.uid<>(SELECT reviewer FROM hr.runtime);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF op='freeze' THEN
   INSERT INTO talent.frozen(site_id) VALUES(target);
   INSERT INTO platform.suspensions VALUES(target,who);
  ELSE
   DELETE FROM platform.suspensions WHERE site_id=target AND operator_id=who;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   DELETE FROM talent.frozen WHERE site_id=target;
  END IF;
 ELSIF op='disableOrg' THEN
  UPDATE hr.organizations SET status='DISABLED',rejection_reason=NULL,valid_until=NULL,revision=revision+1,updated=clock_timestamp()
   WHERE id=target AND status<>'DISABLED' AND revision=version_no AND owner_id<>who;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  UPDATE hr.invites SET state='CANCELLED' WHERE org=target AND state='PENDING';
  UPDATE hr.intents SET state='CANCELLED' WHERE org=target AND state='PENDING';
 ELSIF op='configure' THEN
  UPDATE platform.plans SET price=(cmd->>'price')::int,allowance=(cmd->>'allowance')::int,
   slots=(cmd->>'slots')::int,unit_points=(cmd->>'unitPoints')::int,revision=revision+1
   WHERE code=cmd->>'plan' AND revision=version_no;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 ELSIF op='resolve' THEN
  IF cmd->>'state' NOT IN ('REVIEW','RESOLVED','DISMISSED') OR length(btrim(cmd->>'response')) NOT BETWEEN 1 AND 500
   THEN RAISE invalid_parameter_value; END IF;
  UPDATE platform.cases SET state=cmd->>'state',response=cmd->>'response',revision=revision+1
   WHERE id=target AND reporter<>who AND revision=version_no AND state IN ('OPEN','REVIEW');
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
 ELSE RAISE invalid_parameter_value; END IF;
 -- Older direct rehearsal calls used manual approval without a reason code.
 -- The synthetic HTTP adapter requires an explicit selection.
 INSERT INTO platform.audit(operation,category,ref)
 VALUES(op,coalesce(cmd->>'category','MANUAL'),left(coalesce(target::text,cmd->>'plan'),8));
END $$;
ALTER FUNCTION platform.desk() OWNER TO s9_writer;
ALTER FUNCTION platform.operate(uuid,jsonb) OWNER TO s9_writer;
REVOKE ALL ON FUNCTION platform.desk(),platform.operate(uuid,jsonb) FROM PUBLIC;
COMMIT;
