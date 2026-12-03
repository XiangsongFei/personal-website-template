-- Include full releases and PDF share activity in ordinary Owner history.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_owner_history_reader'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>2
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_RELEASE_HISTORY_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_owner_history_reader TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
     AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.owner_history_runtime'),to_regclass('site_private.publication_revisions'),
         to_regclass('site_private.owner_release_material'),to_regclass('site_private.owner_pdf_share_receipts'),
         to_regclass('site_data.published_snapshots'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>5
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('site_api.owner_read_history(text,jsonb)')
       AND proowner='ecv_owner_history_reader'::regrole AND prosecdef
       AND proconfig=ARRAY['search_path=""','TimeZone=UTC']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='7aea9e07e9fbe6033fb1da043f43a239137840e1535bcf5a30717e7c4768b959')
 THEN RAISE EXCEPTION 'OWNER_RELEASE_HISTORY_PREDECESSOR'; END IF;
END;
$predecessors$;

SET LOCAL ROLE ecv_s3_owner;
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_owner_history_reader;
GRANT SELECT(publication_revision) ON site_private.text_publication_audit TO ecv_owner_history_reader;
GRANT SELECT(site_id,publication_revision,previous_revision,snapshot_id,operation_id,state,changed_at)
 ON site_private.publication_revisions TO ecv_owner_history_reader;
GRANT SELECT(site_id,snapshot_id,snapshot) ON site_private.owner_release_material TO ecv_owner_history_reader;
GRANT SELECT(site_id,id,payload,source_draft_revision) ON site_data.published_snapshots TO ecv_owner_history_reader;
GRANT SELECT(site_id,request_id,occurred_at,action,changed) ON site_private.owner_pdf_share_receipts TO ecv_owner_history_reader;

CREATE POLICY owner_history_release_read ON site_private.publication_revisions FOR SELECT TO ecv_owner_history_reader
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_history_release_material_read ON site_private.owner_release_material FOR SELECT TO ecv_owner_history_reader
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_history_release_snapshot_read ON site_data.published_snapshots FOR SELECT TO ecv_owner_history_reader
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_history_pdf_events ON site_private.owner_pdf_share_receipts FOR SELECT TO ecv_owner_history_reader
 USING(site_private.business_site_complete(site_id) AND changed AND action IN ('create','revoke'));
RESET ROLE;

SET LOCAL ROLE ecv_owner_history_reader;
CREATE FUNCTION site_private.owner_history_publication_events(target uuid,is_activity boolean)
RETURNS TABLE(id text,at timestamptz,action text,revision bigint,related text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 WITH trusted AS (
   SELECT p.publication_revision,p.snapshot_id,p.state,p.changed_at,previous.state AS previous_state,
     min(p.publication_revision) OVER(PARTITION BY p.snapshot_id) AS first_snapshot_revision
   FROM site_private.publication_revisions p
   JOIN site_private.text_publication_audit a ON (a.site_id,a.operation_id,a.publication_revision)=
      (p.site_id,p.operation_id,p.publication_revision)
   LEFT JOIN site_private.publication_revisions previous ON (previous.site_id,previous.publication_revision)=
      (p.site_id,p.previous_revision)
   WHERE p.site_id=target AND a.action=CASE p.state WHEN 'published' THEN 'publish_site' ELSE 'unpublish_site' END
 )
 SELECT (CASE WHEN is_activity THEN 'publication-event:' ELSE 'publication:' END)||t.publication_revision,
   t.changed_at,CASE WHEN t.state='unpublished' THEN 'unpublish'
      WHEN t.previous_state IS NULL THEN 'publish'
      WHEN t.previous_state='unpublished' THEN 'republish' ELSE 'update-publication' END,
   t.publication_revision,
   CASE WHEN t.snapshot_id IS NOT NULL THEN 'publication:'||t.first_snapshot_revision END
 FROM trusted t
 WHERE is_activity OR (t.snapshot_id IS NOT NULL AND t.publication_revision=t.first_snapshot_revision);
$fn$;

CREATE FUNCTION site_private.owner_history_publication_detail(target uuid,requested bigint)
RETURNS TABLE(at timestamptz,content jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT e.at, (
   SELECT jsonb_object_agg(lang,jsonb_build_object(
     'name',coalesce(m.snapshot#>>ARRAY['material','sections','profile','translations',lang,'name'],''),
     'introduction',CASE WHEN coalesce(m.snapshot#>'{material,appearance,hidden}'?'introduction',false) THEN ''
       WHEN m.snapshot IS NOT NULL AND n.source_draft_revision=0
         AND n.payload#>>'{entries,0,translations,zh}'='请填写个人介绍。'
         AND n.payload#>>'{entries,0,translations,en}'='Add your introduction.' THEN ''
       ELSE coalesce(n.payload#>>ARRAY['entries','0','translations',lang],'') END))
   FROM unnest(ARRAY['zh','en']) AS locale(lang))
 FROM site_private.owner_history_publication_events(target,false) e
 JOIN site_private.publication_revisions p ON (p.site_id,p.publication_revision)=(target,e.revision)
 JOIN site_data.published_snapshots n ON (n.site_id,n.id)=(target,p.snapshot_id)
 LEFT JOIN site_private.owner_release_material m ON (m.site_id,m.snapshot_id)=(target,p.snapshot_id)
 WHERE e.revision=requested;
$fn$;

CREATE OR REPLACE FUNCTION site_api.owner_read_history(view_key text,args jsonb) RETURNS jsonb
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
  include_publication boolean;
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

  IF args?'include_publication' AND args->'include_publication' IS DISTINCT FROM '"yes"'::jsonb THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
  END IF;
  include_publication:=coalesce(args->>'include_publication'='yes',false);
  IF view_key='version' THEN
    IF NOT args?'id' OR (args-ARRAY['id','include_publication'])<>'{}'::jsonb OR
      coalesce(args->>'id','') !~ '^(profile|introduction|education|experience|projects|skills|awards|contact|links|site-text|files|publication):[1-9][0-9]{0,15}$'
    THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    selected_section:=split_part(args->>'id',':',1);
    revision_no:=split_part(args->>'id',':',2)::bigint;
    IF revision_no>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;

    IF selected_section='publication' THEN
      IF NOT include_publication THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
      SELECT p.at,p.content INTO row_at,content FROM site_private.owner_history_publication_detail(target,revision_no) p;
    ELSIF selected_section='introduction' THEN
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
      'kind',CASE selected_section WHEN 'publication' THEN 'published' ELSE 'revision' END,'section',selected_section,'number',revision_no),'content',content,'current',saved);
  ELSE
    IF EXISTS(SELECT FROM jsonb_object_keys(args) AS k(key) WHERE k.key NOT IN ('section','action','search','from','through','cursor','include_publication'))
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
      UNION ALL
      SELECT p.id,p.at,p.action,'publication',p.revision,NULL,p.related
      FROM site_private.owner_history_publication_events(target,view_key='activity') p
      WHERE include_publication
      UNION ALL
      SELECT 'share-event:'||r.request_id,r.occurred_at,
        CASE r.action WHEN 'create' THEN 'create-share' ELSE 'revoke-share' END,'files',NULL,NULL,NULL
      FROM site_private.owner_pdf_share_receipts r
      WHERE view_key='activity' AND r.site_id=target AND r.changed AND r.action IN ('create','revoke')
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
          WHEN 'unpublish' THEN '撤回发布 withdrew publication'
          WHEN 'create-share' THEN '创建简历分享 created résumé share' WHEN 'revoke-share' THEN '撤销简历分享 revoked résumé share' ELSE '上传文件 uploaded file' END)),term)>0)
      ORDER BY e.at DESC,e.id DESC LIMIT 7
    ), page AS (
      SELECT * FROM candidates ORDER BY at DESC,id DESC LIMIT 6
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(
      CASE WHEN view_key='activity' THEN jsonb_strip_nulls(jsonb_build_object('id',id,'at',at,'section',section,'action',action,
        'slot',slot,'revision',revision,'versionId',related))
      ELSE jsonb_build_object('id',id,'at',at,'section',section,
        'kind',CASE section WHEN 'publication' THEN 'published' ELSE 'revision' END,'number',revision) END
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

REVOKE ALL ON FUNCTION site_private.owner_history_publication_events(uuid,boolean),
 site_private.owner_history_publication_detail(uuid,bigint),site_api.owner_read_history(text,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_history_runtime WHERE singleton AND NOT read_enabled)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid IN ('site_api.owner_read_history(text,jsonb)'::regprocedure,
           'site_private.owner_history_publication_events(uuid,boolean)'::regprocedure,
           'site_private.owner_history_publication_detail(uuid,bigint)'::regprocedure)
           AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_RELEASE_HISTORY_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_owner_history_reader;
RESET ROLE;
REVOKE ecv_s3_owner,ecv_owner_history_reader FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
