-- Filters cannot address identity, source records, contact status or arbitrary text.
CREATE FUNCTION cv_recruit.valid_filters(f jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text;v jsonb;dictionary jsonb:='__VOCAB__'::jsonb||'__PREFERENCES__'::jsonb;
BEGIN
 IF jsonb_typeof(f) IS DISTINCT FROM 'object' OR octet_length(f::text)>2400 THEN RETURN false;END IF;
 FOR k,v IN SELECT * FROM jsonb_each(f) LOOP
  IF k IN ('min','max') THEN
   IF jsonb_typeof(v)<>'number' OR v::text!~'^([0-9]|[12][0-9]|30)$' THEN RETURN false;END IF;
  ELSE
   IF jsonb_typeof(v)<>'array' THEN RETURN false;END IF;
   IF jsonb_array_length(v)=0 OR jsonb_array_length(v)<>(SELECT count(DISTINCT value) FROM jsonb_array_elements_text(v)) THEN RETURN false; END IF;
   IF k='keywords' THEN
    IF jsonb_array_length(v)>24 OR EXISTS(SELECT FROM jsonb_array_elements_text(v) token
     WHERE token!~'^(roles|skills):[a-z]+$' OR NOT ((dictionary->split_part(token,':',1))?split_part(token,':',2)))
      THEN RETURN false; END IF;
   ELSIF NOT dictionary?k OR jsonb_array_length(v)>10 OR NOT (dictionary->k @> v) THEN RETURN false; END IF;
  END IF;
 END LOOP;
 RETURN coalesce((f->>'min')::int,0)<=coalesce((f->>'max')::int,30);
END $$;
CREATE FUNCTION cv_recruit.matches_filters(f jsonb,facts jsonb,details jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT (NOT (f?'min' OR f?'max') OR (facts->>'years')::int BETWEEN coalesce((f->>'min')::int,0) AND coalesce((f->>'max')::int,30))
 AND (NOT f?'keywords' OR EXISTS(SELECT FROM jsonb_array_elements_text(f->'keywords') token
   WHERE facts->split_part(token,':',1)?split_part(token,':',2)))
 AND NOT EXISTS(SELECT FROM jsonb_each(f-ARRAY['min','max','keywords']) dim(k,v)
  WHERE ((coalesce(facts->k,details->k)) ?| ARRAY(SELECT jsonb_array_elements_text(v))) IS NOT TRUE)
$$;
