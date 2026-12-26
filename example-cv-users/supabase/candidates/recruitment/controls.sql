CREATE FUNCTION cv_recruit.operations(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op';bucket text:=CASE WHEN company IS NULL THEN 'person:'||u ELSE 'team:'||company END;
 result uuid;cap cv_recruit.limits;
BEGIN
 IF op='usage' THEN
  IF company IS NOT NULL AND cv_recruit.access(u,company) IS DISTINCT FROM 'owner' THEN RAISE insufficient_privilege;END IF;
  SELECT * INTO cap FROM cv_recruit.limits WHERE scope=bucket AND expires>clock_timestamp();
  RETURN jsonb_build_object('provisioned',cap.scope IS NOT NULL,'limit',cap.allowance,'expires',cap.expires,'slots',cap.slots,'revision',cap.rev,
   'active',(SELECT count(*) FROM cv_recruit.tasks WHERE org=company AND state='active'),
   'used',(SELECT count(*) FROM cv_recruit.usage WHERE scope=bucket AND occurred>=date_trunc('month',statement_timestamp(),'UTC')));
 ELSIF op='report' THEN
  IF NOT coalesce(x->>'subject' IN ('access','consent','company','contact'),false) THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO cv_recruit.reports(author,subject) VALUES(u,x->>'subject') RETURNING id INTO result;
  RETURN jsonb_build_object('id',result);
 ELSIF op='reports' THEN
  RETURN (SELECT coalesce(jsonb_agg(r),'[]') FROM (SELECT id,subject,state,created FROM cv_recruit.reports WHERE author=u ORDER BY created DESC LIMIT 50) r);
 END IF;
 IF NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=u AND duty='operations' AND expires>clock_timestamp()) THEN RAISE insufficient_privilege;END IF;
 IF op='desk' THEN
  RETURN jsonb_build_object('cases',(SELECT coalesce(jsonb_agg(r),'[]') FROM
    (SELECT id,subject,state,rev AS revision,created FROM cv_recruit.reports WHERE author<>u ORDER BY created DESC LIMIT 50) r),
    'history',(SELECT coalesce(jsonb_agg(a),'[]') FROM
    (SELECT action,stamp FROM cv_recruit.receipts WHERE action IN ('approve','reject','disableOrg','resolve') ORDER BY stamp DESC LIMIT 50) a));
 ELSIF op='resolve' AND x->'human'='true' AND x->>'decision' IN ('closed','review') THEN
  UPDATE cv_recruit.reports SET rev=rev+1,state=x->>'decision'
    WHERE id=(x->>'id')::uuid AND author<>u AND state<>'closed' AND rev=(x->>'revision')::int;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
  RETURN '{"confirmed":true}';
 END IF;
 RAISE invalid_parameter_value;
END $$;
