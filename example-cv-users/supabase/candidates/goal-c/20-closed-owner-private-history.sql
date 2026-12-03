-- J9 candidate for read-only ordinary Owner revision and file history.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $deployment_scope$
DECLARE prior_roles oid[]:=ARRAY[
  'ecv_s3_owner'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR NOT EXISTS (SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(prior_roles)
        AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(prior_roles))<>3
    OR EXISTS (SELECT FROM pg_auth_members WHERE roleid=ANY(prior_roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS (SELECT FROM unnest(prior_roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_HISTORY_DEPLOYMENT_SCOPE'; END IF;
END;
$deployment_scope$;

GRANT ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer TO postgres
  WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton
        AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='site_private' AND c.relname IN ('s49_files','s49_file_revisions','s49_file_receipts','s49_file_operations','s49_file_audit',
          'resume_text_revisions','resume_text_receipts','text_publication_audit')
          AND c.relowner='ecv_s3_owner'::regrole AND c.relrowsecurity AND c.relforcerowsecurity)<>8
    OR EXISTS (
       SELECT FROM (VALUES
        ('site_private.auth_source_identity()', 'postgres', 'ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2'),
        ('site_private.lock_business_qualification()', 'ecv_s3_grant_writer', '325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3'),
        ('site_private.business_site_complete(uuid)', 'ecv_s3_authz_reader', '5870afd7011b08d2cf83ca4c1ab1b2da5dcb5b52fecf81dccb216325576aa469'),
        ('site_private.request_uid()', 'ecv_s3_authz_reader', 'c047de1153332029c1159103240ad3faec15c725bc1f35d05b429d2a140e74b9')
       ) expected(signature,owner_name,body_sha256)
       WHERE NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature)
          AND p.proowner=to_regrole(expected.owner_name) AND p.prosecdef
          AND p.proconfig=ARRAY['search_path=""']
          AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_sha256))
 THEN RAISE EXCEPTION 'OWNER_HISTORY_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_history_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT ecv_owner_history_reader TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_history_reader;
GRANT EXECUTE ON FUNCTION site_private.request_uid(),site_private.business_site_complete(uuid),
 site_private.lock_business_qualification() TO ecv_owner_history_reader;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_history_runtime (
 singleton boolean PRIMARY KEY CHECK(singleton),
 read_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO site_private.owner_history_runtime(singleton) VALUES(true);
ALTER TABLE site_private.owner_history_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_history_runtime FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_history_runtime FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,UPDATE(read_enabled) ON site_private.owner_history_runtime TO ecv_owner_history_reader;
CREATE POLICY owner_history_runtime_read ON site_private.owner_history_runtime FOR SELECT TO ecv_owner_history_reader USING(singleton);
CREATE POLICY owner_history_runtime_lock ON site_private.owner_history_runtime FOR UPDATE TO ecv_owner_history_reader
 USING(singleton) WITH CHECK(false);
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_owner_history_reader;
CREATE POLICY owner_history_site_read ON site_data.sites FOR SELECT TO ecv_owner_history_reader
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
GRANT SELECT(site_id,section_key,section_revision,created_at,payload,operation_id)
 ON site_data.draft_revisions TO ecv_owner_history_reader;
CREATE POLICY owner_history_introduction_read ON site_data.draft_revisions FOR SELECT TO ecv_owner_history_reader
 USING(section_key='introduction' AND site_private.business_site_complete(site_id));
GRANT SELECT(site_id,operation_id,action) ON site_private.text_publication_audit TO ecv_owner_history_reader;
GRANT SELECT(site_id,section,revision,request_id,occurred_at,content)
 ON site_private.resume_text_revisions TO ecv_owner_history_reader;
GRANT SELECT(site_id,section,revision,request_id) ON site_private.resume_text_receipts TO ecv_owner_history_reader;
GRANT SELECT(site_id,request_id,asset_id,state,received_at) ON site_private.s49_file_receipts TO ecv_owner_history_reader;
GRANT SELECT(site_id,request_id,asset_id,kind) ON site_private.s49_file_operations TO ecv_owner_history_reader;
GRANT SELECT(site_id,asset_id,object_version,display_name) ON site_private.s49_files TO ecv_owner_history_reader;
GRANT SELECT(site_id,revision,request_id,occurred_at) ON site_private.s49_file_audit TO ecv_owner_history_reader;
GRANT SELECT(site_id,revision,request_id,slot,asset_id,changed_at)
 ON site_private.s49_file_revisions TO ecv_owner_history_reader;
DO $policies$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['text_publication_audit','resume_text_revisions','resume_text_receipts','s49_file_receipts',
     's49_file_operations','s49_files','s49_file_audit','s49_file_revisions']
 LOOP
   EXECUTE format('CREATE POLICY owner_history_read ON site_private.%I FOR SELECT TO ecv_owner_history_reader
     USING(site_private.business_site_complete(site_id))',relation);
 END LOOP;
END;
$policies$;
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_owner_history_reader;
RESET ROLE;

SET LOCAL ROLE ecv_owner_history_reader;
CREATE FUNCTION site_private.owner_history_file_projection(target uuid,basis bigint) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT coalesce(jsonb_agg(jsonb_build_object('slot',p.slot,'name',f.display_name,'version',f.object_version) ORDER BY p.slot),'[]'::jsonb)
  FROM (
    SELECT DISTINCT ON (r.slot) r.slot,r.asset_id
    FROM site_private.s49_file_revisions r WHERE r.site_id=target AND r.revision<=basis ORDER BY r.slot,r.revision DESC
  ) p JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(target,p.asset_id);
$fn$;
ALTER FUNCTION site_private.owner_history_file_projection(uuid,bigint) OWNER TO ecv_owner_history_reader;
REVOKE ALL ON FUNCTION site_private.owner_history_file_projection(uuid,bigint) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_api.owner_read_history(view_key text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $fn$
DECLARE
  actor record;
  target uuid;
  enabled_now boolean;
  current_actor record;
  before_at timestamptz;
  before_id text;
  since date;
  until_day date;
  term text;
  query_key text;
  cursor_payload jsonb;
  revision_no bigint;
  current_no bigint;
  selected_section text;
  row_at timestamptz;
  content jsonb;
  saved jsonb;
  response jsonb;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR current_setting('transaction_isolation')<>'read committed' THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
  SELECT read_enabled INTO STRICT enabled_now FROM site_private.owner_history_runtime WHERE singleton FOR SHARE;
  IF NOT enabled_now THEN RAISE EXCEPTION 'OWNER_HISTORY_DISABLED' USING ERRCODE='PT503'; END IF;
  SELECT s.id INTO target FROM site_data.sites s WHERE s.owner_auth_user_id=actor.uid AND s.status='active';
  IF target IS NULL OR NOT site_private.business_site_complete(target) THEN RAISE insufficient_privilege; END IF;
  IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR octet_length(args::text)>1600
    OR view_key IS NULL OR view_key NOT IN ('activity','versions','version') THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
  END IF;

  IF view_key='version' THEN
    IF NOT args?'id' OR (args-'id')<>'{}'::jsonb OR
      coalesce(args->>'id','') !~ '^(profile|introduction|education|experience|projects|skills|awards|contact|links|site-text|files):[1-9][0-9]{0,15}$'
    THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    selected_section:=split_part(args->>'id',':',1);
    revision_no:=split_part(args->>'id',':',2)::bigint;
    IF revision_no>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;

    IF selected_section='introduction' THEN
      SELECT h.created_at,h.payload INTO row_at,content FROM site_data.draft_revisions h
        WHERE h.site_id=target AND h.section_key='introduction' AND h.section_revision=revision_no;
      IF FOUND THEN SELECT h.payload INTO saved FROM site_data.draft_revisions h WHERE h.site_id=target AND h.section_key='introduction' ORDER BY h.section_revision DESC LIMIT 1; END IF;
    ELSIF selected_section='files' THEN
      SELECT r.changed_at INTO row_at FROM site_private.s49_file_revisions r WHERE r.site_id=target AND r.revision=revision_no;
      IF FOUND THEN
        SELECT max(r.revision) INTO current_no FROM site_private.s49_file_revisions r WHERE r.site_id=target;
        content:=site_private.owner_history_file_projection(target,revision_no);
        saved:=site_private.owner_history_file_projection(target,current_no);
      END IF;
    ELSE
      SELECT v.occurred_at,v.content INTO row_at,content FROM site_private.resume_text_revisions v
        WHERE (v.site_id,v.section,v.revision)=(target,selected_section,revision_no);
      IF FOUND THEN SELECT v.content INTO saved FROM site_private.resume_text_revisions v WHERE (v.site_id,v.section)=(target,selected_section) ORDER BY v.revision DESC LIMIT 1; END IF;
    END IF;
    IF row_at IS NULL OR content IS NULL THEN RAISE insufficient_privilege; END IF;
    response:=jsonb_build_object('version',jsonb_build_object('id',args->>'id','at',row_at,
      'kind','revision','section',selected_section,'number',revision_no),'content',content,'current',saved);
  ELSE
    IF EXISTS(SELECT FROM jsonb_object_keys(args) AS k(key) WHERE k.key NOT IN ('section','action','search','from','through','cursor'))
      OR EXISTS(SELECT FROM jsonb_each(args) AS e(key,value) WHERE jsonb_typeof(e.value)<>'string')
      OR length(coalesce(args->>'search',''))>80
      OR (view_key='versions' AND args?'action') THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    since:=(args->>'from')::date;
    until_day:=(args->>'through')::date;
    IF since>until_day THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    term:=lower(btrim(coalesce(args->>'search','')));
    query_key:=encode(sha256(convert_to(target::text||':'||view_key||':'||(args-'cursor')::text,'UTF8')),'hex');
    IF args?'cursor' THEN
      cursor_payload:=convert_from(decode(args->>'cursor','base64'),'UTF8')::jsonb;
      IF jsonb_typeof(cursor_payload) IS DISTINCT FROM 'object'
        OR NOT(cursor_payload ?& ARRAY['at','id','query']) OR cursor_payload-ARRAY['at','id','query']<>'{}'::jsonb
        OR cursor_payload->>'query' IS DISTINCT FROM query_key
      THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
      before_at:=(cursor_payload->>'at')::timestamptz;
      before_id:=cursor_payload->>'id';
      IF before_at IS NULL OR before_id IS NULL OR length(before_id)>100 THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
      END IF;
    END IF;
    WITH events AS (
      SELECT v.section||':'||v.revision AS id,v.occurred_at AS at,'save' AS action,v.section,v.revision,NULL::text AS slot,v.section||':'||v.revision AS related
      FROM site_private.resume_text_revisions v
      JOIN site_private.resume_text_receipts d USING(site_id,section,revision,request_id)
      WHERE v.site_id=target
      UNION ALL
      SELECT 'introduction:'||h.section_revision,h.created_at,'save','introduction',h.section_revision,NULL,'introduction:'||h.section_revision
      FROM site_data.draft_revisions h
      JOIN site_private.text_publication_audit a ON (a.site_id,a.operation_id)=(h.site_id,h.operation_id)
      WHERE h.site_id=target AND h.section_key='introduction' AND h.section_revision>0 AND a.action='save_text_draft'
      UNION ALL
      SELECT 'files:'||r.revision,a.occurred_at,CASE WHEN r.asset_id IS NULL THEN 'remove' ELSE 'assign' END,'files',r.revision,r.slot,'files:'||r.revision
      FROM site_private.s49_file_revisions r JOIN site_private.s49_file_audit a USING(site_id,revision,request_id)
      WHERE r.site_id=target
      UNION ALL
      SELECT 'upload:'||r.request_id,r.received_at,'upload','files',NULL,NULL,NULL
      FROM site_private.s49_file_receipts r JOIN site_private.s49_file_operations o USING(site_id,request_id)
      WHERE view_key='activity' AND r.site_id=target AND r.state='ready' AND o.kind='upload' AND r.asset_id=o.asset_id
    ), candidates AS (
      SELECT * FROM events e WHERE (args->>'section' IS NULL OR e.section=args->>'section')
        AND (args->>'action' IS NULL OR e.action=args->>'action')
        AND (since IS NULL OR e.at>=since::timestamp AT TIME ZONE 'UTC')
        AND (until_day IS NULL OR e.at<(until_day+1)::timestamp AT TIME ZONE 'UTC')
        AND (before_at IS NULL OR (e.at,e.id)<(before_at,before_id))
        AND (term='' OR strpos(lower(concat_ws(' ',e.section,e.action,e.slot,e.revision,
          CASE e.section WHEN 'profile' THEN '个人资料' WHEN 'introduction' THEN '个人介绍' WHEN 'education' THEN '教育经历'
          WHEN 'experience' THEN '工作经历' WHEN 'projects' THEN '项目经历' WHEN 'skills' THEN '技能' WHEN 'awards' THEN '荣誉奖项'
          WHEN 'contact' THEN '联系信息' WHEN 'links' THEN '链接' WHEN 'site-text' THEN '网站文字 website text' WHEN 'publication' THEN '网站发布 website publication' ELSE '文件' END,
          CASE e.action WHEN 'save' THEN '保存 saved' WHEN 'assign' THEN '更新文件引用 updated file reference'
          WHEN 'remove' THEN '移除文件引用 removed file reference' WHEN 'publish' THEN '发布 published'
          WHEN 'update-publication' THEN '更新发布 updated publication' WHEN 'republish' THEN '重新发布 republished'
          WHEN 'unpublish' THEN '撤回发布 withdrew publication' ELSE '上传文件 uploaded file' END)),term)>0)
      ORDER BY e.at DESC,e.id DESC LIMIT 7
    ), page AS (
      SELECT * FROM candidates ORDER BY at DESC,id DESC LIMIT 6
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(
      CASE WHEN view_key='activity' THEN jsonb_strip_nulls(jsonb_build_object('id',id,'at',at,'section',section,'action',action,
        'slot',slot,'revision',revision,'versionId',related))
      ELSE jsonb_build_object('id',id,'at',at,'section',section,'kind','revision','number',revision) END
      ORDER BY at DESC,id DESC),'[]'::jsonb),'next',
      CASE WHEN (SELECT count(*) FROM candidates)=7 THEN (SELECT replace(encode(convert_to(
        jsonb_build_object('at',at,'id',id,'query',query_key)::text,'UTF8'),'base64'),chr(10),'') FROM page ORDER BY at,id LIMIT 1)
      END)
    INTO response FROM page;
  END IF;
  SELECT * INTO STRICT current_actor FROM site_private.lock_business_qualification();
  IF (current_actor.uid,current_actor.sid) IS DISTINCT FROM (actor.uid,actor.sid)
    OR NOT site_private.business_site_complete(target) THEN RAISE insufficient_privilege; END IF;
  RETURN response;
EXCEPTION
  WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
  WHEN invalid_text_representation OR invalid_parameter_value OR invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
END;
$fn$;
ALTER FUNCTION site_api.owner_read_history(text,jsonb) OWNER TO ecv_owner_history_reader;
REVOKE ALL ON FUNCTION site_api.owner_read_history(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
RESET ROLE;

REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_owner_history_reader;
DO $permissions$
DECLARE reader oid:='ecv_owner_history_reader'::regrole;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid IN ('site_api.owner_read_history(text,jsonb)'::regprocedure,
       'site_private.owner_history_file_projection(uuid,bigint)'::regprocedure)
     AND (p.proowner<>reader OR a.grantee<>reader))
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('site_private','site_data','site_api')
             AND has_schema_privilege(reader,n.oid,'CREATE'))
 OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('site_private','site_data','site_api') AND c.relkind IN ('r','p')
     AND (has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
       OR has_any_column_privilege(reader,c.oid,'INSERT,REFERENCES')
       OR (c.oid<>'site_private.owner_history_runtime'::regclass AND has_any_column_privilege(reader,c.oid,'UPDATE'))))
 THEN RAISE EXCEPTION 'OWNER_HISTORY_ACL_SCOPE'; END IF;
END;
$permissions$;

REVOKE ecv_s3_owner,ecv_s3_authz_reader,ecv_s3_grant_writer,ecv_owner_history_reader FROM postgres GRANTED BY postgres RESTRICT;
DO $cleanup$
DECLARE reader oid:='ecv_owner_history_reader'::regrole;
BEGIN
 IF (SELECT count(*) FROM pg_auth_members WHERE roleid=reader OR member=reader)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=reader AND member='postgres'::regrole
                   AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
       WHERE r.rolname IN ('ecv_s3_owner','ecv_s3_authz_reader','ecv_s3_grant_writer','ecv_owner_history_reader')
         AND m.member='postgres'::regrole AND m.grantor=m.member)
 THEN RAISE EXCEPTION 'OWNER_HISTORY_ROLE_CLEANUP'; END IF;
END;
$cleanup$;
COMMIT;
