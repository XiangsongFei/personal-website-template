CREATE FUNCTION cv_recruit.permitted(person uuid,part int) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_recruit.rollout g WHERE g.stage=part AND g.enabled AND
  (g.everyone OR EXISTS(SELECT FROM cv_recruit.cohort c WHERE c.stage=g.stage AND c.account=person)))
$$;
CREATE FUNCTION cv_recruit.spec_ok(data jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text;v jsonb;dictionary jsonb:='__VOCAB__'::jsonb;
BEGIN
 IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR data-ARRAY['skills','roles','type','cities','years','skillMode']<>'{}'
 OR NOT data ?& ARRAY['skills','roles','type','cities','years']
 OR data?'skillMode' AND NOT coalesce(data->>'skillMode' IN ('all','any'),false)
 OR data->'years'<>'null' AND (jsonb_typeof(data->'years')<>'number' OR data->>'years'!~'^([0-9]|[12][0-9]|30)$')
 THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['skills','roles','type','cities'] LOOP
  v:=data->k;
  IF jsonb_typeof(v) IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  IF jsonb_array_length(v)>10 OR NOT dictionary->k @> v
    OR jsonb_array_length(v)<>(SELECT count(DISTINCT term) FROM jsonb_array_elements_text(v) term)
   THEN RETURN false;END IF;
 END LOOP;
 RETURN jsonb_array_length(data->'skills')+jsonb_array_length(data->'roles')>0;
END $$;
CREATE FUNCTION cv_recruit.fits(spec jsonb,facts jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM unnest(ARRAY['skills','roles','cities','type']) AS dim(k)
 WHERE jsonb_array_length(spec->k)>0 AND
 (CASE WHEN k='skills' AND coalesce(spec->>'skillMode','all')='all' THEN facts->k @> (spec->k)
       ELSE (facts->k) ?| ARRAY(SELECT jsonb_array_elements_text(spec->k)) END) IS NOT TRUE)
 AND (spec->'years'='null' OR (facts->>'years')::int>=(spec->>'years')::int)
$$;
CREATE FUNCTION cv_recruit.access(person uuid,company uuid) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN owner_id=person THEN 'owner' ELSE (SELECT access FROM cv_recruit.members
  WHERE org=company AND account=person) END FROM cv_recruit.orgs WHERE id=company AND state<>'disabled' AND NOT EXISTS(SELECT FROM cv_recruit.restrictions WHERE released IS NULL AND (member=person OR org=company))
$$;
CREATE FUNCTION cv_recruit.verified(company uuid) RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM cv_recruit.orgs WHERE id=company AND state='approved'
  AND expires>clock_timestamp() AND cv_recruit.live(owner_id) AND NOT EXISTS(SELECT FROM cv_recruit.restrictions WHERE released IS NULL AND org=company))
$$;
CREATE FUNCTION cv_recruit.invalidate(person uuid,company uuid,as_sender boolean) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 UPDATE cv_recruit.intents SET state='cancelled',seen=true WHERE state='pending'
  AND (company IS NULL OR org=company) AND (person IS NULL OR CASE WHEN as_sender THEN sender ELSE recipient END=person);
 UPDATE cv_recruit.tickets p SET expires=clock_timestamp() FROM cv_recruit.tasks t
  WHERE p.task=t.id AND p.used IS NULL AND p.expires>clock_timestamp() AND (company IS NULL OR t.org=company)
   AND (person IS NULL OR CASE WHEN as_sender THEN p.actor=person ELSE p.handle IN
    (SELECT handle FROM cv_recruit.cards WHERE account=person) END);
END $$;
