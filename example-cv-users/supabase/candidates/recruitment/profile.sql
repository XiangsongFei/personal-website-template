CREATE FUNCTION cv_recruit.profile(u uuid,site_id uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op'; p cv_recruit.drafts;card cv_recruit.cards; facts jsonb; disclosure text[];
BEGIN
 SELECT * INTO p FROM cv_recruit.drafts WHERE account=u;
 IF op='self' THEN
  SELECT * INTO card FROM cv_recruit.cards WHERE account=u;
  RETURN jsonb_build_object('state',coalesce(p.state,'not_joined'),'revision',coalesce(p.rev,0),'draft',p.data,
   'approved',card.facts,'approvedRevision',card.rev,'updated',p.updated,'contact',coalesce(card.contact,false));
 END IF;
 IF coalesce(p.rev,0) IS DISTINCT FROM (x->>'revision')::int THEN RAISE SQLSTATE 'PT409';END IF;
 IF op='saveDraft' THEN
  IF NOT cv_recruit.spec_ok(x->'spec') OR (x->'spec')?'skillMode' THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO cv_recruit.drafts(account,site,rev,state,data) VALUES(u,site_id,1,'draft',x->'spec')
    ON CONFLICT(account) DO UPDATE SET rev=cv_recruit.drafts.rev+1,data=excluded.data,updated=clock_timestamp()
    RETURNING * INTO p;
  RETURN jsonb_build_object('revision',p.rev);
 END IF;
 IF p.account IS NULL THEN RAISE insufficient_privilege; END IF;
 IF op='publishCard' THEN
  IF x->'agree' IS DISTINCT FROM 'true'::jsonb OR x->'search' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(x->'contact') IS DISTINCT FROM 'boolean' OR x->'consentVersion' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(x->'show') IS DISTINCT FROM 'array' OR NOT '["roles","skills","years","type","cities"]'::jsonb @> (x->'show')
   THEN RAISE invalid_parameter_value; END IF;
  disclosure:=ARRAY(SELECT DISTINCT jsonb_array_elements_text(x->'show'));
  SELECT jsonb_object_agg(k,CASE WHEN k=ANY(disclosure) THEN v WHEN k='years' THEN 'null'::jsonb ELSE '[]'::jsonb END)
   INTO facts FROM jsonb_each(p.data) d(k,v);
  IF NOT cv_recruit.spec_ok(facts) OR facts IS DISTINCT FROM x->'preview' THEN RAISE invalid_parameter_value; END IF;
  PERFORM cv_recruit.invalidate(u,NULL,false);
  INSERT INTO cv_recruit.cards(handle,account,rev,facts,contact)
   VALUES(p.handle,u,p.rev+1,facts,(x->>'contact')::boolean)
   ON CONFLICT(handle) DO UPDATE SET rev=excluded.rev,facts=excluded.facts,contact=excluded.contact,approved=clock_timestamp()
   RETURNING * INTO card;
  p.state:='active';
 ELSIF op IN ('pause','withdraw','revokeContact') THEN
  IF (op<>'withdraw' AND p.state<>'active') OR (op='withdraw' AND x->'agree' IS DISTINCT FROM 'true'::jsonb)
   THEN RAISE invalid_parameter_value; END IF;
  PERFORM cv_recruit.invalidate(u,NULL,false);
  IF op='revokeContact' THEN
   UPDATE cv_recruit.cards SET contact=false,rev=p.rev+1 WHERE account=u RETURNING * INTO card;
   disclosure:=ARRAY(SELECT k FROM jsonb_each(card.facts) d(k,v) WHERE v NOT IN ('[]','null'));
  ELSE
   DELETE FROM cv_recruit.cards WHERE account=u;
   p.state:=CASE WHEN op='pause' THEN 'paused' ELSE 'withdrawn' END;disclosure:='{}';
  END IF;
 ELSE RAISE invalid_parameter_value;END IF;
 UPDATE cv_recruit.drafts SET rev=p.rev+1,state=p.state,updated=clock_timestamp() WHERE account=u;
 INSERT INTO cv_recruit.consents VALUES(u,p.rev+1,1,op,p.state='active',coalesce(card.contact,false),disclosure,
 sha256(convert_to(coalesce(card.facts::text,'{}'),'UTF8')),clock_timestamp());
 RETURN jsonb_build_object('revision',p.rev+1,'state',p.state);
END $$;
