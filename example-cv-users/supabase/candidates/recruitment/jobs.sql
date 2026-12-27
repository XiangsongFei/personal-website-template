CREATE FUNCTION cv_recruit.directory(u uuid,company uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op'; k uuid:=(x->>'id')::uuid; rec cv_recruit.jobs; wanted jsonb; no int:=coalesce((x->>'page')::int,0);
 basis uuid:=(x->>'job')::uuid; recipient uuid;permit boolean;results jsonb;f jsonb:=coalesce(x->'filters','{}');oldest boolean:=x->>'sort'='oldest';
BEGIN
 IF op='jobs' THEN
  RETURN (SELECT coalesce(jsonb_agg(j),'[]') FROM (SELECT id,title,spec,rev AS revision,updated FROM cv_recruit.jobs WHERE org=company ORDER BY updated DESC,id LIMIT 50) j);
 ELSIF op='saveJob' THEN
  IF NOT cv_recruit.spec_ok(x->'spec') OR length(btrim(coalesce(x->>'title',''))) NOT BETWEEN 1 AND 80 THEN RAISE invalid_parameter_value;END IF;
  IF k IS NULL AND x->'revision'='0' THEN
   IF (SELECT count(*) FROM cv_recruit.jobs WHERE org=company)>=50 THEN RAISE SQLSTATE 'PT429';END IF;
   INSERT INTO cv_recruit.jobs(org,title,spec) VALUES(company,btrim(x->>'title'),x->'spec') RETURNING * INTO rec;
  ELSE
   UPDATE cv_recruit.jobs SET title=btrim(x->>'title'),spec=x->'spec',rev=rev+1,updated=clock_timestamp()
    WHERE id=k AND org=company AND rev=(x->>'revision')::int RETURNING * INTO rec;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
   UPDATE cv_recruit.tickets SET expires=clock_timestamp() WHERE used IS NULL AND expires>clock_timestamp()
    AND task IN (SELECT id FROM cv_recruit.tasks WHERE job=k);
  END IF;
  RETURN jsonb_build_object('id',rec.id,'revision',rec.rev);
 ELSIF op='compare' THEN
  IF NOT cv_recruit.spec_ok(x->'spec') THEN RAISE invalid_parameter_value;END IF;
  RETURN jsonb_build_object('current',(SELECT facts FROM cv_recruit.cards WHERE account=u));
 END IF;
 IF NOT cv_recruit.permitted(u,8) THEN RAISE insufficient_privilege;END IF;
 IF op IN ('star','unstar') THEN
  IF op='star' THEN
   SELECT account INTO recipient FROM cv_recruit.cards WHERE handle=k;
   IF NOT FOUND THEN RAISE insufficient_privilege;END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('recruit:user:'||recipient,0));
   IF NOT EXISTS(SELECT FROM cv_recruit.cards WHERE handle=k AND rev=(x->>'revision')::int AND cv_recruit.live(account)
      AND cv_recruit.permitted(account,8)) THEN RAISE insufficient_privilege;END IF;
   INSERT INTO cv_recruit.saved VALUES(company,k) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM cv_recruit.saved WHERE org=company AND handle=k; END IF;
  RETURN '{"confirmed":true}';
 END IF;
 IF op NOT IN ('browse','match','inspect') OR no NOT BETWEEN 0 AND 1000 THEN RAISE invalid_parameter_value;END IF;
 IF NOT cv_recruit.valid_filters(f) OR (x?'sort' AND NOT coalesce(x->>'sort' IN ('newest','oldest'),false)) THEN RAISE invalid_parameter_value;END IF;
 IF op='match' THEN
  SELECT * INTO rec FROM cv_recruit.jobs WHERE org=company AND id=basis AND rev=(x->>'jobRevision')::int;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409';END IF;
  wanted:=rec.spec;
  IF x?'only' THEN
   IF jsonb_typeof(x->'only')<>'array' OR NOT '["skills","roles","cities","type","years"]'::jsonb @> (x->'only')
    THEN RAISE invalid_parameter_value; END IF;
   SELECT jsonb_object_agg(field,CASE WHEN field='skillMode' OR (x->'only')?field THEN val
    WHEN field='years' THEN 'null'::jsonb ELSE '[]'::jsonb END) INTO wanted FROM jsonb_each(rec.spec) dims(field,val);
  END IF;
 ELSIF op='inspect' AND (k IS NULL OR x->>'revision' IS NULL) THEN RAISE invalid_parameter_value;
 ELSIF op='browse' AND x?'spec' THEN
  IF NOT cv_recruit.spec_ok(x->'spec') THEN RAISE invalid_parameter_value;END IF;
  wanted:=x->'spec';
 END IF;
 permit:=cv_recruit.access(u,company)<>'viewer' AND cv_recruit.permitted(u,10);
 -- Read the current stage scope once, with the same default-deny logic as
 -- permitted(account,8). Neither a missing stage nor an absent cohort matches.
 WITH audience AS MATERIALIZED (
    SELECT everyone FROM cv_recruit.rollout WHERE stage=8 AND enabled
  ) SELECT coalesce(jsonb_agg(r.row ORDER BY CASE WHEN oldest THEN stamp END,stamp DESC,id),'[]')
  INTO results FROM (SELECT id,stamp,jsonb_build_object(
   'id',id,'revision',version_no,'facts',facts,'saved',saved,'updated',stamp,
   'disclosure',CASE WHEN op='inspect' THEN details ELSE details-ARRAY['projects','education','experience'] END,
   'website',cv_recruit.visible_website(person,website_ref),
   'contact',permit AND contact AND person<>u AND cv_recruit.permitted(person,10) AND cv_recruit.contactable(person,company)) AS row
    FROM (SELECT c.handle AS id,c.rev AS version_no,c.facts,c.disclosure AS details,c.website AS website_ref,c.account AS person,c.approved AS stamp,c.contact,s.handle IS NOT NULL AS saved
      FROM cv_recruit.cards c LEFT JOIN cv_recruit.saved s ON s.handle=c.handle AND s.org=company
       WHERE cv_recruit.live(c.account)
       AND EXISTS(SELECT FROM audience g WHERE g.everyone OR
         EXISTS(SELECT FROM cv_recruit.cohort a WHERE a.stage=8 AND a.account=c.account))
       AND (op<>'inspect' OR (c.handle=k AND c.rev=(x->>'revision')::int))
       AND (x->'saved' IS DISTINCT FROM 'true'::jsonb OR s.handle IS NOT NULL)
       AND (f='{}' OR cv_recruit.matches_filters(f,c.facts,c.disclosure))
       AND (wanted IS NULL OR cv_recruit.fits(wanted,c.facts))
      ORDER BY CASE WHEN oldest THEN c.approved END,c.approved DESC,c.handle LIMIT 11 OFFSET no*10) hits) r;
 -- A route lookup may have waited on a concurrent S5 operation. Use a
 -- fresh statement snapshot for every returned handle and the lookahead.
 -- Reject the whole page on revocation rather than reporting a stale count.
 IF op='match' AND NOT EXISTS(
     SELECT FROM cv_recruit.jobs j WHERE j.id=basis AND j.org=company AND j.rev=rec.rev)
 OR EXISTS(
   SELECT FROM jsonb_array_elements(results) hit
    LEFT JOIN cv_recruit.cards c ON c.handle=(hit->>'id')::uuid AND c.rev=(hit->>'revision')::integer
    LEFT JOIN cv_recruit.saved b ON b.org=company AND b.handle=c.handle
    WHERE c.handle IS NULL OR (b.handle IS NOT NULL) IS DISTINCT FROM (hit->>'saved')::boolean
     OR NOT cv_recruit.live(c.account) OR NOT cv_recruit.permitted(c.account,8)
     OR hit->'contact'='true' AND (NOT c.contact OR NOT cv_recruit.permitted(c.account,10)
       OR NOT cv_recruit.contactable(c.account,company)))
 THEN RAISE SQLSTATE 'PT409';END IF;
 RETURN jsonb_build_object('items',results-10,'more',jsonb_array_length(results)>10);
END $$;
