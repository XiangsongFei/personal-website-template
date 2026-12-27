-- Optional fragment of cv_recruit.run. Reached after the signed actor,
-- workspace, suspension and three revocation events were checked.
 IF op IN ('newTask','arm') AND NOT cv_recruit.permitted(u,13) THEN
  RAISE insufficient_privilege;
 END IF;
 IF op='taskAccess' THEN
  IF company IS NULL OR x - ARRAY['op','org','revision'] <> '{}'
    OR jsonb_typeof(x->'revision') IS DISTINCT FROM 'number' THEN RAISE invalid_parameter_value; END IF;
  access_role:=cv_recruit.access(u,company);
  IF NOT coalesce(access_role IN ('admin','hr'),false)
    OR NOT cv_recruit.verified(company)
    OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=u)
    OR NOT (cv_recruit.permitted(u,9) AND cv_recruit.permitted(u,11)
      AND cv_recruit.permitted(u,12) AND cv_recruit.permitted(u,13))
  THEN RAISE insufficient_privilege; END IF;
  DECLARE
   bucket text:='team:'||company;
   cap record;
   moment timestamptz:=clock_timestamp();
   allotted boolean; active_plan boolean; can_spend boolean;
   contact boolean:=cv_recruit.permitted(u,8) AND cv_recruit.permitted(u,10);
  BEGIN
   IF NOT EXISTS(SELECT FROM cv_recruit.orgs o WHERE o.id=company AND o.rev=(x->>'revision')::int)
     THEN RAISE SQLSTATE 'PT409'; END IF;
   -- One statement snapshot for the three counters and the allocation.
   SELECT l.scope,l.allowance,l.expires,l.slots, (SELECT count(*) FROM cv_recruit.usage z
     WHERE z.scope=bucket AND z.occurred>=date_trunc('month',moment,'UTC')) AS used_units,
     q.running, q.total_tasks
   INTO STRICT cap
   FROM (SELECT count(*) FILTER (WHERE t.state='active') AS running,count(*) AS total_tasks
     FROM cv_recruit.tasks t WHERE t.org=company) q
   LEFT JOIN cv_recruit.limits l ON l.scope=bucket;
   allotted:=cap.scope IS NOT NULL AND cap.expires>clock_timestamp();
   active_plan:=allotted AND cap.used_units<=cap.allowance;
   can_spend:=active_plan AND cap.used_units<cap.allowance;
   out_data:=jsonb_build_object(
    'validUntil',least(moment+interval '10 seconds',
      CASE WHEN allotted THEN cap.expires END,
      (SELECT expires FROM cv_recruit.orgs WHERE id=company)),
    'create',can_spend AND cap.total_tasks<100,
    'activate',active_plan AND cap.running<cap.slots,
    'prepare',can_spend AND cap.slots>0 AND cap.running<=cap.slots AND contact,
    'execute',active_plan AND cap.slots>0 AND cap.running<=cap.slots AND contact,
    'taskLimitReached',cap.total_tasks>=100,
    'slotsFull',allotted AND cap.running>=cap.slots,
    'expired',cap.scope IS NOT NULL AND NOT allotted,
    'contactOwner',NOT can_spend OR cap.running>=cap.slots OR cap.total_tasks>=100,
    'reason',CASE WHEN cap.scope IS NULL THEN 'unallocated'
      WHEN NOT allotted THEN 'expired'
      WHEN NOT active_plan THEN 'unavailable'
      WHEN NOT can_spend THEN 'exhausted'
      WHEN cap.total_tasks>=100 THEN 'task_limit'
      WHEN cap.running>=cap.slots THEN 'slots_full'
      ELSE 'ready' END);
   -- Dropped privileges must invalidate even a delayed capacity response.
   IF cv_product_private.actor(false) IS DISTINCT FROM u OR NOT cv_recruit.live(u)
     OR cv_recruit.access(u,company) IS DISTINCT FROM access_role
     OR NOT cv_recruit.verified(company) OR EXISTS(SELECT FROM cv_recruit.staff WHERE account=u)
     OR NOT (cv_recruit.permitted(u,9) AND cv_recruit.permitted(u,11)
       AND cv_recruit.permitted(u,12) AND cv_recruit.permitted(u,13))
   THEN RAISE insufficient_privilege; END IF;
   IF NOT EXISTS(SELECT FROM cv_recruit.orgs o WHERE o.id=company AND o.rev=(x->>'revision')::int)
     THEN RAISE SQLSTATE 'PT409'; END IF;
   RETURN out_data;
  END;
 END IF;
