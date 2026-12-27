CREATE FUNCTION cv_recruit.operations(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op';bucket text:=CASE WHEN company IS NULL THEN 'person:'||u ELSE 'team:'||company END;
 result uuid;cap cv_recruit.limits; page_no int:=coalesce((x->>'page')::int,0); reports jsonb;
 support_limit CONSTANT int:=10; support_start timestamptz:=clock_timestamp()-interval '24 hours';
BEGIN
 IF page_no NOT BETWEEN 0 AND 1000 THEN RAISE invalid_parameter_value; END IF;
 IF op='usage' THEN
  IF company IS NOT NULL AND cv_recruit.access(u,company) IS DISTINCT FROM 'owner' THEN RAISE insufficient_privilege;END IF;
  SELECT * INTO cap FROM cv_recruit.limits WHERE scope=bucket;
  RETURN jsonb_build_object('provisioned',cap.scope IS NOT NULL AND cap.expires>clock_timestamp(),
   'support',CASE WHEN company IS NULL THEN jsonb_build_object('limit',support_limit,
      'used',(SELECT count(*) FROM cv_recruit.reports WHERE author=u AND created>support_start)) END,
   'limit',cap.allowance,'expires',cap.expires,'slots',cap.slots,'revision',cap.rev,
   'active',(SELECT count(*) FROM cv_recruit.tasks WHERE org=company AND state='active'),
   'ledger',(SELECT coalesce(jsonb_agg(p),'[]') FROM
     (SELECT occurred,action FROM cv_recruit.usage WHERE scope=bucket ORDER BY occurred DESC LIMIT 20) p),
   'used',(SELECT count(*) FROM cv_recruit.usage WHERE scope=bucket AND occurred>=date_trunc('month',statement_timestamp(),'UTC')));
 ELSIF op='report' THEN
  IF NOT coalesce(x->>'subject' IN ('access','consent','company','contact'),false)
   OR (x?'note' AND (jsonb_typeof(x->'note')<>'string' OR length(btrim(x->>'note')) NOT BETWEEN 1 AND 300))
   THEN RAISE invalid_parameter_value; END IF;
  IF x?'id' AND (x->>'subject'<>'contact' OR NOT cv_recruit.permitted(u,10) OR
      NOT EXISTS(SELECT FROM cv_recruit.intents WHERE id=(x->>'id')::uuid AND recipient=u))
   THEN RAISE insufficient_privilege;END IF;
  IF (SELECT count(*) FROM cv_recruit.reports WHERE author=u AND created>support_start)>=support_limit
   THEN RAISE SQLSTATE 'PT429';END IF;
  INSERT INTO cv_recruit.reports(author,subject,note,intent) VALUES(u,x->>'subject',x->>'note',(x->>'id')::uuid) RETURNING id INTO result;
  RETURN jsonb_build_object('id',result);
 ELSIF op='reports' THEN
  RETURN (SELECT coalesce(jsonb_agg(r),'[]') FROM (SELECT id,subject,state,created,note,response FROM cv_recruit.reports
    WHERE author=u ORDER BY created DESC,id LIMIT 25 OFFSET page_no*25) r);
 END IF;
 IF NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND duty='operations' AND expires>clock_timestamp()) THEN RAISE insufficient_privilege;END IF;
 IF op='desk' THEN
  SELECT coalesce(jsonb_agg(q),'[]') INTO reports FROM
    (SELECT r.id,r.subject,r.state,r.rev AS revision,r.created,r.note,r.response,r.intent IS NOT NULL AS linked,
      CASE WHEN h.released IS NOT NULL THEN 'released' WHEN h.member IS NOT NULL THEN 'member' WHEN h.org IS NOT NULL THEN 'organization' END AS restriction
      FROM cv_recruit.reports r LEFT JOIN cv_recruit.restrictions h ON h.report=r.id
      WHERE cv_recruit.case_allowed(u,r) ORDER BY r.created DESC,r.id LIMIT 21 OFFSET page_no*20) q;
  RETURN jsonb_build_object('cases',reports-20,'more',jsonb_array_length(reports)>20,
    'metrics',jsonb_build_object('open',(SELECT count(*) FROM cv_recruit.reports r WHERE state<>'closed' AND cv_recruit.case_allowed(u,r)),
       'onHold',(SELECT count(*) FROM cv_recruit.restrictions WHERE released IS NULL),
       'approved',(SELECT count(*) FROM cv_recruit.orgs WHERE state='approved' AND expires>clock_timestamp() AND cv_recruit.verified(id))),
    'history',(SELECT coalesce(jsonb_agg(a),'[]') FROM
    (SELECT action,stamp,receipt.result->>'reason' AS category,left(request::text,8) AS ref FROM cv_recruit.receipts receipt
      WHERE action IN ('approve','reject','disableOrg','resolve','holdSender','holdOrg','releaseHold')
      ORDER BY stamp DESC LIMIT 50) a));
 ELSIF op IN ('holdOrg','holdSender','releaseHold') THEN RETURN cv_recruit.moderate(u,x);
 ELSIF op='resolve' AND x->'human'='true' AND x->>'decision' IN ('closed','review') THEN
  IF x?'response' AND (jsonb_typeof(x->'response')<>'string' OR length(btrim(x->>'response')) NOT BETWEEN 1 AND 300)
    THEN RAISE invalid_parameter_value;END IF;
  IF NOT EXISTS(SELECT FROM cv_recruit.reports r WHERE r.id=(x->>'id')::uuid AND cv_recruit.case_allowed(u,r))
   THEN RAISE insufficient_privilege; END IF;
  UPDATE cv_recruit.reports AS r SET rev=rev+1,state=x->>'decision',response=coalesce(x->>'response',response)
    WHERE id=(x->>'id')::uuid AND cv_recruit.case_allowed(u,r) AND state<>'closed' AND rev=(x->>'revision')::int;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
  RETURN '{"confirmed":true}';
 END IF;
 RAISE invalid_parameter_value;
END $$;
