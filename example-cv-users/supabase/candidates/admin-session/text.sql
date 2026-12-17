-- Offline only. Independent private drafts for the empty admin target.
-- No pilot data, login authorization, opening, publication or direct REST grants.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL createrole_self_grant='';
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl IS TRUE)
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled
        AND project_ref='makwjnbubmrmopjhzror' AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND NOT enabled)
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_api','ecv_product_request','ecv_product_writer')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication))<>3
 THEN RAISE EXCEPTION 'PRODUCT_NOT_CLOSED'; END IF;
END
$guard$;
CREATE TABLE cv_product_private.workspaces(
 owner_id uuid PRIMARY KEY REFERENCES cv_product_private.accounts(uid) ON DELETE CASCADE,
 site_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 UNIQUE(owner_id,site_id)
);
CREATE TABLE cv_product_private.revisions(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, section text NOT NULL CHECK(section IN
 ('introduction','profile','contact','links','site-text','education','experience','projects','skills','awards')),
 rev bigint NOT NULL CHECK(rev BETWEEN 1 AND 9007199254740991), content jsonb NOT NULL,
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor_sid uuid NOT NULL,
 PRIMARY KEY(owner_id,site_id,section,rev),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
CREATE TABLE cv_product_private.receipts(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, section text NOT NULL, request_id uuid NOT NULL,
 actor_sid uuid NOT NULL, digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 basis bigint NOT NULL CHECK(basis>=0), rev bigint NOT NULL,
 CHECK(rev=basis+1 OR (section='introduction' AND rev=basis)),
 PRIMARY KEY(owner_id,request_id),
 FOREIGN KEY(owner_id,site_id,section,rev) REFERENCES cv_product_private.revisions(owner_id,site_id,section,rev) ON DELETE CASCADE
);
-- Keep record ownership even after an entry disappears from the latest draft.
CREATE TABLE cv_product_private.record_owners(
 record_id uuid PRIMARY KEY, owner_id uuid NOT NULL, site_id uuid NOT NULL,
 section text NOT NULL, kind text NOT NULL,
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id) ON DELETE CASCADE
);
DO $rls$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['workspaces','revisions','receipts','record_owners'] LOOP
   EXECUTE format('ALTER TABLE cv_product_private.%I ENABLE ROW LEVEL SECURITY',tab);
   EXECUTE format('ALTER TABLE cv_product_private.%I FORCE ROW LEVEL SECURITY',tab);
   EXECUTE format('REVOKE ALL ON cv_product_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request,ecv_product_api',tab);
   EXECUTE format('GRANT SELECT,INSERT ON cv_product_private.%I TO ecv_product_writer',tab);
   EXECUTE format('CREATE POLICY own ON cv_product_private.%I TO ecv_product_writer
     USING(owner_id=(SELECT cv_product_private.actor(false)))
     WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)))',tab);
 END LOOP;
END
$rls$;
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
GRANT USAGE ON SCHEMA cv_product_api TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE FUNCTION cv_product_api.prepare_private_workspace() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE u uuid; site uuid;
BEGIN
 u:=cv_product_private.actor(true);
 INSERT INTO cv_product_private.workspaces(owner_id) VALUES(u) ON CONFLICT(owner_id) DO NOTHING;
 SELECT site_id INTO STRICT site FROM cv_product_private.workspaces WHERE owner_id=u;
 IF u IS DISTINCT FROM cv_product_private.actor() THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('siteId',site);
END
$fn$;

CREATE FUNCTION cv_product_api.get_my_site() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE u uuid:=cv_product_private.actor(); site uuid; revision bigint;
BEGIN
 SELECT site_id INTO site FROM cv_product_private.workspaces WHERE owner_id=u;
 SELECT coalesce(max(rev),0) INTO revision FROM cv_product_private.revisions
 WHERE owner_id=u AND site_id=site AND section='introduction';
 RETURN jsonb_build_object('schema_version',1,'site',CASE WHEN site IS NOT NULL THEN
   jsonb_build_object('id',site,'draft_revision',revision) END,
   'capabilities',jsonb_build_object('read',true,'edit',false,'publish',false));
END
$fn$;

CREATE FUNCTION cv_product_private.read_section(target uuid,k text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE u uuid:=cv_product_private.actor(); v bigint; data jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.workspaces WHERE owner_id=u AND site_id=target)
 THEN RAISE insufficient_privilege; END IF;
 SELECT rev,content INTO v,data FROM cv_product_private.revisions
 WHERE owner_id=u AND site_id=target AND section=k ORDER BY rev DESC LIMIT 1;
 v:=coalesce(v,0);
 IF k='introduction' THEN
   RETURN jsonb_build_object('schema_version',1,'site_id',target,'draft_revision',v,
      'section_revision',v,'entries',coalesce(data->'entries','[]'::jsonb));
 END IF;
 RETURN jsonb_build_object('siteId',target,'section',k,'revision',v,'content',data);
END
$fn$;

CREATE FUNCTION cv_product_api.read_introduction(target uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT cv_product_private.read_section(target,'introduction');
$fn$;
CREATE FUNCTION cv_product_api.read_resume_text(target uuid,section_key text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT cv_product_private.read_section(target,section_key) WHERE section_key IN ('profile','education','experience','projects','skills','awards','contact','links','site-text');
$fn$;

CREATE FUNCTION cv_product_private.receipt(target uuid,k text,key_id uuid,d text,b bigint,form text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE u uuid:=cv_product_private.actor(); r record; result jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.workspaces WHERE owner_id=u AND site_id=target)
 THEN RAISE insufficient_privilege; END IF;
 IF k IS NULL OR k NOT IN ('profile','introduction','education','experience','projects','skills','awards','contact','links','site-text')
    OR key_id IS NULL OR b IS NULL OR b<0 OR d IS NULL OR d !~ '^[0-9a-f]{64}$'
 THEN RAISE invalid_parameter_value; END IF;
 SELECT a.*,v.content INTO r FROM cv_product_private.receipts a
 JOIN cv_product_private.revisions v USING(owner_id,site_id,section,rev)
 WHERE a.owner_id=u AND a.request_id=key_id AND a.actor_sid=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 IF NOT FOUND THEN
   IF form='save' THEN RAISE insufficient_privilege; END IF;
   RETURN CASE WHEN form='operation' THEN '{"status":"not_observed"}'::jsonb ELSE '{"state":"unknown"}'::jsonb END;
 END IF;
 IF (r.site_id,r.section,r.digest,r.basis) IS DISTINCT FROM (target,k,d,b)
 THEN RAISE SQLSTATE 'PT409'; END IF;
 IF u IS DISTINCT FROM cv_product_private.actor() THEN RAISE insufficient_privilege; END IF;
 IF k<>'introduction' THEN
   RETURN jsonb_build_object('state','saved','requestId',key_id,'digest',d,'snapshot',
     jsonb_build_object('siteId',target,'section',k,'revision',r.rev,'content',r.content));
 END IF;
 IF form='draft' THEN
   RETURN jsonb_build_object('state','saved','requestId',key_id,'digest',d,'draft',
     jsonb_build_object('state','ready','siteId',target,'revision',r.rev,'record',r.content->'entries'->0));
 END IF;
 result:=jsonb_build_object('schema_version',1,'request_id',key_id,'site_id',target,'changed',r.rev<>b,'draft_revision',r.rev);
 RETURN CASE WHEN form='operation' THEN jsonb_build_object('status','succeeded','result',result) ELSE result END;
END
$fn$;

CREATE FUNCTION cv_product_private.save(target uuid,k text,key_id uuid,b bigint,data jsonb,canonical text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE
 u uuid:=cv_product_private.actor(); s uuid; v bigint; prior jsonb; d text; ids uuid[]; kinds text[];
BEGIN
 IF k IS NULL OR key_id IS NULL OR b IS NULL OR b<0 OR data IS NULL OR jsonb_typeof(data)<>'object'
    OR canonical IS NULL OR octet_length(canonical)>180000
 THEN RAISE invalid_parameter_value; END IF;
 s:=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
 d:=encode(sha256(convert_to(canonical,'UTF8')),'hex');
 PERFORM pg_catalog.pg_advisory_xact_lock(3304,pg_catalog.hashtext(u::text));
 IF u IS DISTINCT FROM cv_product_private.actor() OR NOT EXISTS(
    SELECT FROM cv_product_private.workspaces WHERE owner_id=u AND site_id=target)
 THEN RAISE insufficient_privilege; END IF;
 IF EXISTS(SELECT FROM cv_product_private.receipts WHERE owner_id=u AND request_id=key_id) THEN
   IF NOT EXISTS(SELECT FROM cv_product_private.receipts WHERE owner_id=u AND request_id=key_id AND actor_sid=s)
   THEN RAISE insufficient_privilege; END IF;
   RETURN cv_product_private.receipt(target,k,key_id,d,b,'save');
 END IF;
 SELECT rev,content INTO v,prior FROM cv_product_private.revisions
   WHERE owner_id=u AND site_id=target AND section=k ORDER BY rev DESC LIMIT 1;
 v:=coalesce(v,0);
 IF v<>b THEN RAISE SQLSTATE 'PT409'; END IF;
 IF k='introduction' AND (jsonb_array_length(data->'entries') IS DISTINCT FROM 1
    OR data#>>'{entries,0,id}' IS DISTINCT FROM coalesce(prior#>>'{entries,0,id}',key_id::text)
    OR data#>'{entries,0,position}' IS DISTINCT FROM '0'::jsonb
    OR jsonb_typeof(data#>'{entries,0,translations}') IS DISTINCT FROM 'object'
    OR data#>'{entries,0,translations}'='{}'::jsonb)
 THEN RAISE invalid_parameter_value; END IF;
 SELECT array_agg(id ORDER BY id),array_agg(kind ORDER BY id) INTO ids,kinds FROM (
   SELECT (x->>'id')::uuid AS id,'row' AS kind FROM jsonb_array_elements(data->'entries') x
   UNION ALL SELECT (x->>'id')::uuid,t FROM unnest(ARRAY['focus','status']) t, jsonb_array_elements(data->t) x
   UNION ALL SELECT (m->>'id')::uuid,'method:'||(x->>'id')||':'||lang
     FROM jsonb_array_elements(data->'entries') x,unnest(ARRAY['zh','en']) lang,
          jsonb_array_elements(x->'methods'->lang) m WHERE k='projects'
 ) incoming;
 IF ids IS NOT NULL THEN
   IF cardinality(ids)<>(SELECT count(DISTINCT id) FROM unnest(ids) id) THEN RAISE invalid_parameter_value; END IF;
   INSERT INTO cv_product_private.record_owners(record_id,owner_id,site_id,section,kind)
     SELECT id,u,target,k,category FROM unnest(ids,kinds) incoming(id,category) ORDER BY id
     ON CONFLICT DO NOTHING;
   IF cardinality(ids)<>(SELECT count(*) FROM unnest(ids,kinds) incoming(id,category)
      JOIN cv_product_private.record_owners o ON o.record_id=incoming.id AND o.kind=incoming.category
      WHERE o.owner_id=u AND o.site_id=target AND o.section=k)
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF k<>'introduction' OR prior IS DISTINCT FROM data THEN
   v:=v+1;
   INSERT INTO cv_product_private.revisions(owner_id,site_id,section,rev,content,actor_sid)
     VALUES(u,target,k,v,data,s);
 END IF;
 INSERT INTO cv_product_private.receipts(owner_id,site_id,section,request_id,actor_sid,digest,basis,rev)
 VALUES(u,target,k,key_id,s,d,b,v);
 RETURN cv_product_private.receipt(target,k,key_id,d,b,'save');
END
$fn$;

CREATE FUNCTION cv_product_api.save_text_draft(target uuid,input jsonb,canonical_request text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF canonical_request::jsonb IS DISTINCT FROM (input||'{"operation":"save_text_draft"}'::jsonb)
    OR input->'schema_version' IS DISTINCT FROM '1'::jsonb OR octet_length(canonical_request)>66000
 THEN RAISE invalid_parameter_value; END IF;
 RETURN cv_product_private.save(target,'introduction',(input->>'request_id')::uuid,
    (input->>'expected_draft_revision')::bigint,input->'payload',canonical_request);
END
$fn$;
CREATE FUNCTION cv_product_api.read_text_publication_operation(target uuid,operation text,input jsonb,canonical_request text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF operation IS DISTINCT FROM 'save_text_draft' OR canonical_request::jsonb IS DISTINCT FROM
    (input||'{"operation":"save_text_draft"}'::jsonb) THEN RAISE invalid_parameter_value; END IF;
 RETURN cv_product_private.receipt(target,'introduction',(input->>'request_id')::uuid,
   encode(sha256(convert_to(canonical_request,'UTF8')),'hex'),(input->>'expected_draft_revision')::bigint,'operation');
END
$fn$;
CREATE FUNCTION cv_product_api.read_introduction_receipt(target uuid,operation_id uuid,request_digest text,basis bigint)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT cv_product_private.receipt(target,'introduction',operation_id,request_digest,basis,'draft');
$fn$;
CREATE FUNCTION cv_product_api.save_resume_text(input jsonb,canonical text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF canonical::jsonb IS DISTINCT FROM input OR input->>'section'='introduction'
 THEN RAISE invalid_parameter_value; END IF;
 RETURN cv_product_private.save((input->>'siteId')::uuid,input->>'section',(input->>'requestId')::uuid,
    (input->>'expectedRevision')::bigint,input->'content',canonical);
END
$fn$;
CREATE FUNCTION cv_product_api.read_resume_text_operation(target uuid,section_key text,operation_id uuid,request_digest text,basis bigint)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT cv_product_private.receipt(target,section_key,operation_id,request_digest,basis,'draft') WHERE section_key<>'introduction';
$fn$;
GRANT EXECUTE ON FUNCTION cv_product_api.prepare_private_workspace(),cv_product_api.get_my_site(),
 cv_product_api.read_introduction(uuid),cv_product_api.save_text_draft(uuid,jsonb,text),
 cv_product_api.read_text_publication_operation(uuid,text,jsonb,text),
 cv_product_api.read_introduction_receipt(uuid,uuid,text,bigint),cv_product_api.read_resume_text(uuid,text),
 cv_product_api.save_resume_text(jsonb,text),cv_product_api.read_resume_text_operation(uuid,text,uuid,text,bigint)
 TO ecv_product_request;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
DO $closed$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('cv_product_private','cv_product_api') AND (
      p.proconfig IS DISTINCT FROM ARRAY['search_path=""']
      OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api']) r
         WHERE has_function_privilege(r,p.oid,'EXECUTE'))
      OR has_function_privilege('ecv_product_request',p.oid,'EXECUTE') IS DISTINCT FROM (n.nspname='cv_product_api')))
    OR (SELECT count(*) FROM pg_proc WHERE pronamespace='cv_product_api'::regnamespace)<>10
    OR EXISTS(SELECT FROM pg_class t WHERE t.relnamespace='cv_product_private'::regnamespace
         AND t.relkind='r'
         AND (NOT t.relrowsecurity OR NOT t.relforcerowsecurity))
 THEN RAISE EXCEPTION 'PRODUCT_ACL_MISMATCH'; END IF;
END
$closed$;
COMMIT;
