CREATE FUNCTION cv_recruit.profile(u uuid,site_id uuid,x jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE op text:=x->>'op'; p cv_recruit.drafts;card cv_recruit.cards; facts jsonb; disclosure text[];
 extras jsonb:=coalesce(x->'details','{}');refs jsonb:=coalesce(x->'sources','{}');published jsonb; website_ref jsonb;
 consent_no int:=1;changed text[];
BEGIN
 SELECT * INTO p FROM cv_recruit.drafts WHERE account=u;
 IF op='source' THEN RETURN cv_recruit.source_options(u,site_id,x->>'section');END IF;
 IF op='website' THEN RETURN jsonb_build_object('link',cv_recruit.site_link(u));END IF;
 IF op='consentLog' THEN
  RETURN (SELECT coalesce(jsonb_agg(r),'[]') FROM (SELECT rev,version,action,search,contact,fields,stamp
    FROM cv_recruit.consents WHERE account=u ORDER BY rev DESC LIMIT 20) r);
 END IF;
 changed:=ARRAY(SELECT key FROM jsonb_each_text(p.sources) WHERE cv_recruit.source_revision(u,site_id,key)<>value::bigint);
 IF op='self' THEN
  SELECT * INTO card FROM cv_recruit.cards WHERE account=u;
  RETURN jsonb_build_object('state',coalesce(p.state,'not_joined'),'revision',coalesce(p.rev,0),'draft',p.data,
   -- Every profile revision after the last publication is either another
   -- private save or a consent event. A contact-only revocation does not
   -- approve outstanding edits, even if the public handle revision advances.
   'draftPending',card.handle IS NOT NULL AND EXISTS(
     SELECT FROM (SELECT max(rev) AS basis FROM cv_recruit.consents
       WHERE account=u AND action='publishCard') last_grant
     WHERE basis IS NULL OR p.rev-basis>(SELECT count(*) FROM cv_recruit.consents
       WHERE account=u AND rev>basis)),
   'details',p.details,'sources',p.sources,'changed',changed,'disclosure',card.disclosure,
   'website',cv_recruit.visible_website(u,card.website),'approved',card.facts,'approvedRevision',card.rev,'updated',p.updated,'contact',coalesce(card.contact,false));
 END IF;
 IF coalesce(p.rev,0) IS DISTINCT FROM (x->>'revision')::int THEN RAISE SQLSTATE 'PT409';END IF;
 IF op='saveDraft' THEN
  IF NOT cv_recruit.spec_ok(x->'spec') OR (x->'spec')?'skillMode' OR NOT cv_recruit.detail_ok(extras,false)
     OR jsonb_typeof(refs) IS DISTINCT FROM 'object' OR refs-ARRAY['profile','introduction','experience','education','projects','skills']<>'{}'
    THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_each_text(refs) WHERE value!~'^[1-9][0-9]{0,14}$' OR jsonb_typeof(refs->key)<>'number') THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_each_text(refs) WHERE cv_recruit.source_revision(u,site_id,key)<>value::bigint) THEN RAISE SQLSTATE 'PT409';END IF;
  IF jsonb_typeof(extras) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO cv_recruit.drafts(account,site,rev,state,data,details,sources) VALUES(u,site_id,1,'draft',x->'spec',extras,refs)
    ON CONFLICT(account) DO UPDATE SET rev=cv_recruit.drafts.rev+1,data=excluded.data,details=excluded.details,sources=excluded.sources,updated=clock_timestamp()
    RETURNING * INTO p;
  RETURN jsonb_build_object('revision',p.rev);
 END IF;
 IF p.account IS NULL THEN RAISE insufficient_privilege; END IF;
 IF op='publishCard' THEN
  IF x->'agree' IS DISTINCT FROM 'true'::jsonb OR x->'search' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(x->'contact') IS DISTINCT FROM 'boolean' OR NOT coalesce(x->'consentVersion' IN ('1','2'),false)
    OR jsonb_typeof(x->'show') IS DISTINCT FROM 'array' OR NOT '["roles","skills","years","type","cities","name","title","summary","education","experience","projects","industry","remote","languages","availability","status","website"]'::jsonb @> (x->'show')
   THEN RAISE invalid_parameter_value; END IF;
  disclosure:=ARRAY(SELECT DISTINCT jsonb_array_elements_text(x->'show'));
  consent_no:=(x->>'consentVersion')::int;
  IF cardinality(changed)>0 THEN RAISE SQLSTATE 'PT409'; END IF;
  IF cardinality(disclosure)<>jsonb_array_length(x->'show') THEN RAISE invalid_parameter_value;END IF;
  SELECT coalesce(jsonb_object_agg(k,v),'{}') INTO published FROM jsonb_each(p.details) d(k,v) WHERE k=ANY(disclosure);
  IF published IS DISTINCT FROM coalesce(x->'disclosure','{}') OR NOT cv_recruit.detail_ok(published,true)
    OR (consent_no<2 AND (published<>'{}' OR x?'website'))
    OR EXISTS(SELECT FROM unnest(disclosure) k WHERE NOT p.data?k AND NOT p.details?k AND k<>'website') THEN RAISE invalid_parameter_value;END IF;
  IF 'website'=ANY(disclosure) THEN
    website_ref:=cv_recruit.site_link(u);
    IF website_ref IS NULL OR NOT published?'name' OR website_ref IS DISTINCT FROM x->'website' THEN RAISE invalid_parameter_value;END IF;
  ELSIF x?'website' THEN RAISE invalid_parameter_value; END IF;
  SELECT jsonb_object_agg(k,CASE WHEN k=ANY(disclosure) THEN v WHEN k='years' THEN 'null'::jsonb ELSE '[]'::jsonb END)
   INTO facts FROM jsonb_each(p.data) d(k,v);
  IF NOT cv_recruit.spec_ok(facts) OR facts IS DISTINCT FROM x->'preview' THEN RAISE invalid_parameter_value; END IF;
  PERFORM cv_recruit.invalidate(u,NULL,false);
  -- A new public approval starts a new identity cycle. Stored bookmarks
  -- are revocable pointers only and must never join the next disclosure.
  DELETE FROM cv_recruit.saved WHERE handle=p.handle;
  DELETE FROM cv_recruit.cards WHERE account=u;
  UPDATE cv_recruit.drafts SET handle=gen_random_uuid() WHERE account=u RETURNING handle INTO p.handle;
  INSERT INTO cv_recruit.cards(handle,account,rev,facts,contact,disclosure,website)
   VALUES(p.handle,u,p.rev+1,facts,(x->>'contact')::boolean,published,website_ref)
   RETURNING * INTO card;
  p.state:='active';
 ELSIF op IN ('pause','withdraw','revokeContact') THEN
  IF (op<>'withdraw' AND p.state<>'active') OR (op='withdraw' AND x->'agree' IS DISTINCT FROM 'true'::jsonb)
   THEN RAISE invalid_parameter_value; END IF;
  PERFORM cv_recruit.invalidate(u,NULL,false);
  IF op='revokeContact' THEN
   UPDATE cv_recruit.cards SET contact=false,rev=p.rev+1 WHERE account=u RETURNING * INTO card;
   consent_no:=2;
   disclosure:=ARRAY(SELECT k FROM jsonb_each(card.facts||card.disclosure) d(k,v) WHERE v NOT IN ('[]','null'));
   IF card.website IS NOT NULL THEN disclosure:=array_append(disclosure,'website');END IF;
  ELSE
   DELETE FROM cv_recruit.saved WHERE handle=p.handle;
   DELETE FROM cv_recruit.cards WHERE account=u;
   p.state:=CASE WHEN op='pause' THEN 'paused' ELSE 'withdrawn' END;disclosure:='{}';
  END IF;
 ELSE RAISE invalid_parameter_value;END IF;
 UPDATE cv_recruit.drafts SET rev=p.rev+1,state=p.state,updated=clock_timestamp() WHERE account=u;
 INSERT INTO cv_recruit.consents VALUES(u,p.rev+1,consent_no,op,p.state='active',coalesce(card.contact,false),disclosure,
 sha256(convert_to(jsonb_build_array(card.facts,card.disclosure,card.website)::text,'UTF8')),clock_timestamp());
 RETURN jsonb_build_object('revision',p.rev+1,'state',p.state);
END $$;
