-- Controlled fields are the only searchable part of the extended projection.
CREATE FUNCTION cv_recruit.detail_ok(d jsonb,publishing boolean) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text;v jsonb;val text;dictionary jsonb:='__PREFERENCES__';
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR octet_length(d::text)>16000 THEN RETURN false;END IF;
 FOR k,v IN SELECT * FROM jsonb_each(d) LOOP
  IF dictionary?k THEN
   IF jsonb_typeof(v)<>'array' THEN RETURN false;END IF;
   IF jsonb_array_length(v) NOT BETWEEN 1 AND (CASE WHEN k IN ('availability','status') THEN 1 ELSE 4 END)
    OR NOT (dictionary->k @> v) OR jsonb_array_length(v)<>(SELECT count(DISTINCT value) FROM jsonb_array_elements_text(v)) THEN RETURN false;END IF;
  ELSE
   IF k NOT IN ('name','title','summary','education','experience','projects') OR jsonb_typeof(v)<>'string' THEN RETURN false;END IF;
   val:=d->>k;
   IF length(btrim(val)) NOT BETWEEN 1 AND (CASE k WHEN 'name' THEN 80 WHEN 'title' THEN 240 ELSE 1200 END)
    OR btrim(val)<>val OR translate(val,chr(9)||chr(10),'')~'[[:cntrl:]]' THEN RETURN false;END IF;
   IF publishing THEN
    val:=replace(normalize(val,NFKC),'Node.js','NodeJS');
    IF NOT d?'name' OR val~*'(@|https?:|www[.]|[a-z0-9_-]+[.][a-z]{2,}([^a-z]|$)|([0-9][[:space:].()+-]*){7}|微信|手机|电话|邮箱|whatsapp|telegram|linkedin|wechat)'
    THEN RETURN false;END IF;
   END IF;
  END IF;
 END LOOP;
 RETURN true;
END $$;

CREATE FUNCTION cv_recruit.source_revision(u uuid,workspace uuid,part text) RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(max(rev),0) FROM cv_product_private.revisions
 WHERE owner_id=u AND site_id=workspace AND section=part AND section IN ('profile','introduction','experience','education','projects','skills')
$$;
CREATE FUNCTION cv_recruit.source_options(u uuid,workspace uuid,part text) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb;result jsonb;v bigint;
BEGIN
 IF NOT coalesce(part IN ('profile','introduction','experience','education','projects','skills'),false)
   THEN RAISE invalid_parameter_value; END IF;
 SELECT rev,content INTO v,item FROM cv_product_private.revisions
 WHERE owner_id=u AND site_id=workspace AND section=part ORDER BY rev DESC LIMIT 1;
 IF NOT FOUND THEN RETURN '{"revision":0,"items":[]}';END IF;
 SELECT coalesce(jsonb_agg(s),'[]') INTO result FROM (
 SELECT locale,left(snippet,CASE WHEN part='profile' THEN 80 ELSE 800 END) AS value FROM (
   SELECT locale,btrim(CASE
     WHEN part='profile' THEN d->>'name'
     WHEN part='skills' THEN d->>'items'
     WHEN part='introduction' AND jsonb_typeof(d)='string' THEN d#>>'{}'
     WHEN part='introduction' THEN d->>'text'
     ELSE concat_ws(' · ',nullif(d->>'title',''),nullif(d->>'program',''),nullif(d->>'organization',''),nullif(d->>'description',''))
     END) snippet,position
   FROM jsonb_array_elements(CASE WHEN part='profile' THEN jsonb_build_array(item) ELSE coalesce(item->'entries','[]') END) WITH ORDINALITY e(row_data,position)
   CROSS JOIN LATERAL jsonb_each(e.row_data->'translations') t(locale,d)
   WHERE locale IN ('zh','en')) words WHERE length(snippet)>0 ORDER BY position,locale LIMIT 24) s;
 RETURN jsonb_build_object('revision',v,'items',result);
END $$;

CREATE FUNCTION cv_recruit.visible_website(person uuid,accepted jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF accepted IS NULL THEN RETURN NULL;END IF;
 IF accepted=cv_recruit.site_link(person) THEN RETURN accepted;END IF;
 RETURN NULL;
END $$;
