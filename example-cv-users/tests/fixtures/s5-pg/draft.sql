-- Test backend for the existing private text protocol. One append-only history
-- for the ten sections, with the same site lock used by J5 and J6.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_setting('listen_addresses')<>''
  OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'local-text-only' OR inet_server_addr() IS NOT NULL
 THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE FUNCTION site_private.s5_section(target uuid,k text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN k='introduction' THEN jsonb_build_object(
  'schema_version',1,'site_id',target,'draft_revision',coalesce(revision,0),'section_revision',coalesce(revision,0),
  'entries',coalesce(content->'entries','[]'::jsonb))
 ELSE jsonb_build_object('siteId',target,'section',k,'revision',coalesce(revision,0),'content',content) END
 FROM (VALUES (true)) q(x) LEFT JOIN LATERAL
  (SELECT revision,content FROM site_private.resume_text_revisions
   WHERE site_id=target AND section=k ORDER BY revision DESC LIMIT 1) latest ON true
$$;

CREATE FUNCTION site_api.s5_draft(op text,a jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 who record; target uuid; item record; r site_private.resume_text_receipts%ROWTYPE;
 k text; body jsonb:=a->'input'; data jsonb; prior jsonb; result jsonb; canonical text;
 key_id uuid; basis bigint; v bigint; d text; intro boolean; saving boolean;
 sections text[]:=ARRAY['profile','links','contact','site-text','education','experience','projects','skills','awards'];
BEGIN
 SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
 SELECT id INTO STRICT target FROM site_data.sites WHERE owner_auth_user_id=who.uid;
 PERFORM site_private.resume_text_authorize(target,'profile');
 IF a ? 'target' AND (a->>'target')::uuid IS DISTINCT FROM target THEN RAISE insufficient_privilege; END IF;
 IF op='get_my_site' THEN
  RETURN jsonb_build_object('schema_version',1,'site',jsonb_build_object('id',target,'draft_revision',
   (SELECT draft_revision FROM site_data.sites WHERE id=target)),
   'capabilities',jsonb_build_object('read',true,'edit',false,'publish',false));
 ELSIF op='read_resume_text_preview' THEN
  RETURN jsonb_build_object('siteId',target,'introduction',site_private.s5_section(target,'introduction'),
   'sections',(SELECT jsonb_agg(site_private.s5_section(target,s)) FROM unnest(sections) s));
 ELSIF op='read_introduction' THEN RETURN site_private.s5_section(target,'introduction');
 ELSIF op IN ('read_my_resume_text','read_resume_text') AND a->>'section_key'=ANY(sections) THEN
  RETURN site_private.s5_section(target,a->>'section_key');
 END IF;
 IF op IS NULL OR op NOT IN ('save_text_draft','save_resume_text','read_text_publication_operation',
  'read_resume_text_operation','read_introduction_receipt') THEN RAISE invalid_parameter_value; END IF;
 saving:=op IN ('save_text_draft','save_resume_text');
 intro:=op IN ('save_text_draft','read_text_publication_operation','read_introduction_receipt');
 IF saving OR op='read_text_publication_operation' THEN
  IF intro THEN
   k:='introduction'; data:=body->'payload'; canonical:=a->>'canonical_request';
   key_id:=(body->>'request_id')::uuid; basis:=site_private.s36_uint(body->'expected_draft_revision');
   IF canonical::jsonb IS DISTINCT FROM body||'{"operation":"save_text_draft"}'::jsonb
    OR jsonb_array_length(data->'entries') IS DISTINCT FROM 1 THEN RAISE invalid_parameter_value; END IF;
  ELSE
   k:=body->>'section'; data:=body->'content'; canonical:=a->>'canonical';
   key_id:=(body->>'requestId')::uuid; basis:=site_private.s36_uint(body->'expectedRevision');
   IF (body->>'siteId')::uuid IS DISTINCT FROM target THEN RAISE insufficient_privilege; END IF;
   IF canonical::jsonb IS DISTINCT FROM body THEN RAISE invalid_parameter_value; END IF;
  END IF;
  d:=encode(sha256(convert_to(canonical,'UTF8')),'hex');
 ELSE
  k:=CASE WHEN intro THEN 'introduction' ELSE a->>'section_key' END;
  key_id:=(a->>'operation_id')::uuid; basis:=site_private.s36_uint(a->'basis'); d:=a->>'request_digest';
 END IF;
 IF key_id IS NULL OR k IS NULL OR NOT (intro OR k=ANY(sections)) OR d IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
 PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
 SELECT * INTO r FROM site_private.resume_text_receipts WHERE site_id=target AND request_id=key_id;
 IF FOUND THEN
  IF r.actor_sid<>who.sid THEN RAISE insufficient_privilege; END IF;
  IF (r.section,r.basis,r.digest) IS DISTINCT FROM (k,basis,d) THEN RAISE SQLSTATE 'PT409'; END IF;
  v:=r.revision;
  SELECT content INTO STRICT data FROM site_private.resume_text_revisions WHERE site_id=target AND section=k AND revision=v;
 ELSIF NOT saving THEN
  RETURN CASE WHEN op='read_text_publication_operation' THEN '{"status":"not_observed"}'::jsonb ELSE '{"state":"unknown"}'::jsonb END;
 ELSE
  SELECT revision,content INTO v,prior FROM site_private.resume_text_revisions
   WHERE site_id=target AND section=k ORDER BY revision DESC LIMIT 1;
  v:=coalesce(v,0);
  IF v<>basis THEN RAISE SQLSTATE 'PT409'; END IF;
  IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR (intro AND
    data#>>'{entries,0,id}' IS DISTINCT FROM coalesce(prior#>>'{entries,0,id}',key_id::text))
  THEN RAISE invalid_parameter_value; END IF;
  FOR item IN SELECT * FROM (
   SELECT (x->>'id')::uuid AS id,'row' AS kind FROM jsonb_array_elements(data->'entries') x
   UNION ALL SELECT (x->>'id')::uuid,t FROM unnest(ARRAY['focus','status']) t,jsonb_array_elements(data->t) x
   UNION ALL SELECT (m->>'id')::uuid,'method:'||(x->>'id')||':'||lang
     FROM jsonb_array_elements(data->'entries') x,unnest(ARRAY['zh','en']) lang,
     jsonb_array_elements(x->'methods'->lang) m WHERE k='projects'
  ) incoming ORDER BY id LOOP
   INSERT INTO site_private.resume_text_record_ids VALUES(item.id,target,k,item.kind) ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT FROM site_private.resume_text_record_ids WHERE
     (record_id,site_id,section,record_scope)=(item.id,target,k,item.kind)) THEN RAISE insufficient_privilege; END IF;
  END LOOP;
  IF NOT intro OR prior IS DISTINCT FROM data THEN
   v:=v+1;
   INSERT INTO site_private.resume_text_revisions(site_id,section,revision,content) VALUES(target,k,v,data);
   IF intro THEN UPDATE site_data.sites SET draft_revision=v WHERE id=target; END IF;
  END IF;
  INSERT INTO site_private.resume_text_receipts VALUES(target,key_id,who.sid,k,basis,v,d);
 END IF;
 IF NOT intro THEN
  RETURN jsonb_build_object('state','saved','requestId',key_id,'digest',d,'snapshot',
   jsonb_build_object('siteId',target,'section',k,'revision',v,'content',data));
 ELSIF op='read_introduction_receipt' THEN
  RETURN jsonb_build_object('state','saved','requestId',key_id,'digest',d,'draft',
    jsonb_build_object('state','ready','siteId',target,'revision',v,'record',data#>'{entries,0}'));
 END IF;
 result:=jsonb_build_object('schema_version',1,'request_id',key_id,'site_id',target,'changed',v<>basis,'draft_revision',v);
 RETURN CASE WHEN op='read_text_publication_operation' THEN jsonb_build_object('status','succeeded','result',result) ELSE result END;
END $$;
ALTER FUNCTION site_api.s5_draft(text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.s5_draft(text,jsonb),site_private.s5_section(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_private.s5_section(uuid,text) TO ecv_s3_command_writer;
GRANT EXECUTE ON FUNCTION site_api.s5_draft(text,jsonb),site_api.j5_owner_appearance(uuid,text,jsonb) TO s5_gateway;
COMMIT;
