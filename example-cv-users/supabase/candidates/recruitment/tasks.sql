CREATE FUNCTION cv_recruit.assist(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op';task_id uuid:=(x->>'task')::uuid;task_row cv_recruit.tasks; job cv_recruit.jobs;
 approval cv_recruit.tickets;card cv_recruit.cards; sent uuid; can_manage boolean:=cv_recruit.access(u,company) IN ('admin','owner');
 reuse boolean:=false;versions bigint[];cap cv_recruit.limits;bucket text:='team:'||company;
BEGIN
 IF op='tasks' THEN
  RETURN (SELECT coalesce(jsonb_agg(q),'[]') FROM (SELECT t.id,t.title,t.rev AS revision,t.state,t.job,t.job_rev AS basis,
   t.job_rev=j.rev AS current_job,(SELECT count(*) FROM cv_recruit.tickets k WHERE k.task=t.id AND used IS NOT NULL) AS executed
   FROM cv_recruit.tasks t JOIN cv_recruit.jobs j ON j.id=t.job
   WHERE t.org=company AND (can_manage OR t.owner_id=u) ORDER BY t.id LIMIT 100) q);
 END IF;
 IF op='taskDetail' THEN
  SELECT * INTO task_row FROM cv_recruit.tasks WHERE id=task_id AND org=company AND (can_manage OR owner_id=u);
  IF NOT FOUND THEN RAISE insufficient_privilege;END IF;
  IF task_row.rev IS DISTINCT FROM (x->>'revision')::int THEN RAISE SQLSTATE 'PT409';END IF;
  RETURN jsonb_build_object('jd',task_row.jd,'revision',task_row.rev,
    'history',(SELECT coalesce(jsonb_agg(h ORDER BY h.revision DESC),'[]') FROM (
     SELECT action,min(stamp) AS stamp,(result->>'revision')::int AS revision FROM cv_recruit.receipts
      WHERE stage=12 AND org=company AND result->>'task'=task_id::text
      GROUP BY action,(result->>'revision')::int ORDER BY revision DESC LIMIT 20) h),
    'responses',CASE WHEN cv_recruit.permitted(u,10) THEN
      (SELECT coalesce(jsonb_object_agg(groups.state,groups.amount),'{}') FROM (
       SELECT cv_recruit.current_contact(i) AS state,count(*) AS amount FROM cv_recruit.tickets k
        JOIN cv_recruit.intents i ON i.id=k.used AND k.task=task_id WHERE i.org=company GROUP BY 1) groups)
     END,'executed',
    (SELECT count(*) FROM cv_recruit.tickets WHERE task=task_id AND used IS NOT NULL));
 END IF;
 IF op='newTask' THEN
  SELECT * INTO job FROM cv_recruit.jobs WHERE id=(x->>'job')::uuid AND org=company AND rev=(x->>'jobRevision')::int;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
 ELSE
  SELECT * INTO task_row FROM cv_recruit.tasks WHERE id=task_id AND org=company AND (can_manage OR owner_id=u);
  IF NOT FOUND THEN RAISE insufficient_privilege;END IF;
  IF task_row.rev IS DISTINCT FROM (x->>'revision')::int OR task_row.state='cancelled' THEN RAISE SQLSTATE 'PT409';END IF;
  SELECT * INTO job FROM cv_recruit.jobs WHERE id=task_row.job AND org=company AND rev=task_row.job_rev;
  IF NOT FOUND AND op NOT IN ('stopTask','cancelTask') THEN RAISE SQLSTATE 'PT409';END IF;
 END IF;
 IF op='arm' AND task_row.state='active' AND x->'human'='true' THEN
    SELECT * INTO card FROM cv_recruit.cards WHERE handle=(x->>'id')::uuid AND rev=(x->>'version')::int;
    IF NOT FOUND OR card.account=u THEN RAISE insufficient_privilege;END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||card.account,0));
    IF NOT EXISTS(SELECT FROM cv_recruit.cards c WHERE c.handle=card.handle AND c.rev=card.rev AND c.contact
     AND cv_recruit.live(c.account) AND cv_recruit.permitted(c.account,8) AND cv_recruit.permitted(c.account,10)
     AND cv_recruit.contactable(c.account,company)) THEN RAISE insufficient_privilege; END IF;
    PERFORM cv_recruit.check_contact_window(company,card.account);
    SELECT * INTO approval FROM cv_recruit.tickets WHERE task=task_id AND basis=task_row.rev
      AND actor=u AND handle=card.handle AND rev=card.rev AND used IS NULL AND expires>clock_timestamp()
      AND generations=(SELECT array_agg(generation ORDER BY stage) FROM cv_recruit.rollout WHERE stage BETWEEN 8 AND 12);
    reuse:=FOUND;
 END IF;
 IF op NOT IN ('stopTask','cancelTask','editTask') THEN
  -- No default rights or fabricated subscriptions. Explicitly provisioned
  -- service limits persist if the independent operations UI is turned off.
  SELECT * INTO cap FROM cv_recruit.limits WHERE scope=bucket AND expires>clock_timestamp();
  IF NOT FOUND OR (op IN ('activate','resumeTask') AND
    (SELECT count(*) FROM cv_recruit.tasks WHERE org=company AND state='active')>=cap.slots)
   OR (op IN ('arm','execute') AND
    (SELECT count(*) FROM cv_recruit.tasks WHERE org=company AND state='active')>cap.slots)
   OR (SELECT count(*) FROM cv_recruit.usage WHERE scope=bucket AND occurred>=date_trunc('month',clock_timestamp(),'UTC'))+
      (CASE WHEN op IN ('newTask','arm') AND NOT reuse THEN 1 ELSE 0 END)>cap.allowance
  THEN RAISE SQLSTATE 'PT429';END IF;
 END IF;
 IF op='newTask' THEN
  IF (SELECT count(*) FROM cv_recruit.tasks WHERE org=company)>=100 THEN RAISE SQLSTATE 'PT429';END IF;
  INSERT INTO cv_recruit.tasks(org,job,job_rev,owner_id,state,title,jd) VALUES(company,job.id,job.rev,u,'draft',btrim(x->>'title'),btrim(x->>'jd'))
    RETURNING * INTO task_row;
 ELSE
  IF op='editTask' AND task_row.state='draft' THEN task_row.jd:=btrim(x->>'jd');
  ELSIF op='activate' AND task_row.state='draft' AND x->'human'='true' THEN task_row.state:='active';
  ELSIF op='stopTask' AND task_row.state='active' THEN task_row.state:='paused';
  ELSIF op='resumeTask' AND task_row.state='paused' THEN task_row.state:='active';
  ELSIF op='cancelTask' AND x->'human'='true' THEN task_row.state:='cancelled';
  ELSIF op IN ('arm','execute') AND task_row.state='active' AND x->'human'='true' THEN
   SELECT array_agg(generation ORDER BY stage) INTO versions FROM cv_recruit.rollout WHERE stage BETWEEN 8 AND 12;
   IF op='arm' THEN
    IF reuse THEN
      -- Same human, task, card and rollout. Do not extend its lifetime.
      IF approval.expires<=clock_timestamp() OR NOT cv_recruit.verified(company)
        OR cv_product_private.actor(false) IS DISTINCT FROM u THEN RAISE SQLSTATE 'PT409';END IF;
      RETURN jsonb_build_object('task',task_id,'revision',task_row.rev,'state',task_row.state,
        'ticket',approval.id,'expires',approval.expires);
    END IF;
    INSERT INTO cv_recruit.tickets(task,basis,actor,handle,rev,generations) VALUES(task_id,task_row.rev+1,u,card.handle,card.rev,versions)
     RETURNING * INTO approval;
   ELSE
    SELECT * INTO approval FROM cv_recruit.tickets WHERE id=(x->>'ticket')::uuid AND task=task_id AND actor=u
     AND expires>clock_timestamp() AND basis=task_row.rev AND used IS NULL AND generations=versions;
    IF NOT FOUND OR approval.handle IS DISTINCT FROM (x->>'id')::uuid OR approval.rev IS DISTINCT FROM (x->>'version')::int THEN RAISE insufficient_privilege;END IF;
    sent:=cv_recruit.issue(u,company,approval.handle,approval.rev);
    UPDATE cv_recruit.tickets SET used=sent WHERE id=approval.id AND expires>clock_timestamp() AND used IS NULL;
    IF NOT FOUND THEN RAISE insufficient_privilege;END IF;
   END IF;
  ELSE RAISE invalid_parameter_value;END IF;
  UPDATE cv_recruit.tasks SET rev=rev+1,jd=task_row.jd,state=task_row.state WHERE id=task_id RETURNING * INTO task_row;
 END IF;
 IF op NOT IN ('stopTask','cancelTask','editTask') THEN
  -- A lock wait or slow delivery can cross a limit change or expiry.
  -- Raising here also rolls back the contact, approval and task revision.
  IF NOT EXISTS(SELECT FROM cv_recruit.limits WHERE scope=bucket AND rev=cap.rev
       AND expires=cap.expires AND allowance=cap.allowance AND slots=cap.slots AND expires>clock_timestamp())
   THEN RAISE SQLSTATE 'PT429'; END IF;
  IF NOT cv_recruit.verified(company) OR NOT cv_recruit.live(u) OR cv_product_private.actor(false) IS DISTINCT FROM u
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF op IN ('newTask','arm') THEN
  INSERT INTO cv_recruit.usage(scope,actor,request,action) VALUES(bucket,u,(x->>'request')::uuid,op);
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('task',task_row.id,'revision',task_row.rev,'state',task_row.state,
  'ticket',CASE WHEN op='arm' THEN approval.id END,'expires',CASE WHEN op='arm' THEN approval.expires END,'intent',sent));
END $$;
