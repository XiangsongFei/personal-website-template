-- Forward candidate for the dedicated S4.10 local target. Install closed after
-- M1–M7, S3.6, S4.7 and the S4.9 read/reference candidates. S4.9 bridge is
-- required only for joint qualification. Installation grants no callable RPC.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
    OR current_database() NOT IN ('ecv_s410_local','ecv_s49_r02')
    OR current_setting('ecv.s410_target',true) IS DISTINCT FROM 's410-local-candidate'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR
    NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready) OR
    NOT EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled) OR
    NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled) OR
    NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled) OR
    EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
  THEN RAISE EXCEPTION 'S410_CLOSED_LOCAL_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE TABLE site_private.s410_history_runtime (
  singleton boolean PRIMARY KEY CHECK (singleton),
  read_enabled boolean NOT NULL,
  joint_qualification boolean NOT NULL
);
INSERT INTO site_private.s410_history_runtime VALUES (true,false,false);

-- An independent, operator-issued history qualification. The native business
-- grant/epoch and Auth session must also still pass on each new request.
CREATE TABLE site_private.s410_history_grants (
  site_id uuid NOT NULL,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  business_grant_id uuid NOT NULL REFERENCES site_private.business_session_grants(id) ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at>opened_at AND expires_at<=opened_at+interval '30 minutes'),
  revoked_at timestamptz,
  PRIMARY KEY (site_id,owner_sid,business_grant_id),
  FOREIGN KEY (site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
CREATE INDEX s410_history_subject ON site_private.s410_history_grants(owner_uid,owner_sid);

ALTER TABLE site_private.s410_history_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s410_history_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.s410_history_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s410_history_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.s410_history_runtime,site_private.s410_history_grants FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT ON site_private.s410_history_runtime,site_private.s410_history_grants TO ecv_s3_command_writer;
CREATE POLICY s410_config_read ON site_private.s410_history_runtime FOR SELECT TO ecv_s3_command_writer USING (true);
CREATE POLICY s410_grant_read ON site_private.s410_history_grants FOR SELECT TO ecv_s3_command_writer
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');

GRANT CREATE ON SCHEMA site_private,site_api TO ecv_s3_command_writer;
GRANT CREATE ON SCHEMA site_private TO ecv_s3_authz_reader;

CREATE FUNCTION site_private.s410_exact_parent_grant(grant_key uuid, owner_uid uuid, owner_sid uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT EXISTS(
    SELECT FROM site_private.business_session_grants g
    JOIN site_private.user_security_state u ON (u.auth_user_id,u.security_epoch)=(g.auth_user_id,g.security_epoch)
    CROSS JOIN site_private.business_identity() a
    WHERE (g.id,g.auth_user_id,g.auth_session_id)=(grant_key,owner_uid,owner_sid)
      AND (a.uid,a.sid)=(owner_uid,owner_sid) AND g.purpose='business'
      AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none'
      AND g.revoked_at IS NULL AND greatest(g.issued_at,g.last_renewed_at)<=clock_timestamp()
      AND least(g.expires_at,g.absolute_expires_at)>clock_timestamp()
  );
$fn$;
ALTER FUNCTION site_private.s410_exact_parent_grant(uuid,uuid,uuid) OWNER TO ecv_s3_authz_reader;
REVOKE ALL ON FUNCTION site_private.s410_exact_parent_grant(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.s410_exact_parent_grant(uuid,uuid,uuid) TO ecv_s3_command_writer;

-- S4.9 tables already enforce FORCE RLS. The new read policy uses a live
-- owner/site check and an independent history grant. No file bytes, path,
-- native lease, or direct asset access is handed to the caller.
CREATE FUNCTION site_private.s410_site_granted(target uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND read_enabled)
    AND site_private.business_site_complete(target)
    AND site_private.business_qualified()
    AND EXISTS(SELECT FROM site_private.s410_history_grants h
      CROSS JOIN site_private.business_identity() a
      WHERE (h.site_id,h.owner_uid,h.owner_sid)=(target,a.uid,a.sid)
        AND h.revoked_at IS NULL AND h.opened_at<=clock_timestamp() AND h.expires_at>clock_timestamp()
        AND site_private.s410_exact_parent_grant(h.business_grant_id,h.owner_uid,h.owner_sid));
$fn$;
ALTER FUNCTION site_private.s410_site_granted(uuid) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s410_site_granted(uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;

GRANT SELECT (site_id,operation_id,action)
  ON site_private.text_publication_audit TO ecv_s3_command_writer;
CREATE POLICY s410_owner_intro_audit ON site_private.text_publication_audit FOR SELECT TO ecv_s3_command_writer
  USING (site_private.s410_site_granted(site_id));

GRANT SELECT (site_id,request_id,asset_id,revision,state,received_at)
  ON site_private.s49_file_receipts TO ecv_s3_command_writer;
GRANT SELECT (site_id,request_id,asset_id,kind)
  ON site_private.s49_file_operations TO ecv_s3_command_writer;
GRANT SELECT (site_id,asset_id,object_version,display_name)
  ON site_private.s49_files TO ecv_s3_command_writer;
GRANT SELECT (site_id,revision,request_id,occurred_at)
  ON site_private.s49_file_audit TO ecv_s3_command_writer;
GRANT SELECT (site_id,revision,request_id,slot,asset_id,changed_at)
  ON site_private.s49_file_revisions TO ecv_s3_command_writer;

DO $acl$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['s49_file_receipts','s49_file_operations','s49_files','s49_file_audit','s49_file_revisions'] LOOP
    EXECUTE format('CREATE POLICY s410_owner_metadata ON site_private.%I FOR SELECT TO ecv_s3_command_writer USING (site_private.s410_site_granted(site_id))',relation);
  END LOOP;
END;
$acl$;

CREATE FUNCTION site_private.s410_file_projection(target uuid,basis bigint) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT coalesce(jsonb_agg(jsonb_build_object('slot',p.slot,'name',f.display_name,'version',f.object_version) ORDER BY p.slot),'[]'::jsonb)
  FROM (
    SELECT DISTINCT ON (r.slot) r.slot,r.asset_id
    FROM site_private.s49_file_revisions r WHERE r.site_id=target AND r.revision<=basis ORDER BY r.slot,r.revision DESC
  ) p JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(target,p.asset_id);
$fn$;
ALTER FUNCTION site_private.s410_file_projection(uuid,bigint) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s410_file_projection(uuid,bigint) FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- S4.11 may install this source independently. Before it is installed,
-- the history endpoint keeps its existing activities and version set.
CREATE FUNCTION site_private.s410_publication_events(target uuid, activity boolean)
RETURNS TABLE(row_id text,row_at timestamptz,row_action text,row_revision bigint,related text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT NULL::text,NULL::timestamptz,NULL::text,NULL::bigint,NULL::text WHERE false;
$fn$;
ALTER FUNCTION site_private.s410_publication_events(uuid,boolean) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s410_publication_events(uuid,boolean) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_private.s410_publication_detail(target uuid, requested bigint)
RETURNS TABLE(row_at timestamptz, body jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT NULL::timestamptz,NULL::jsonb WHERE false;
$fn$;
ALTER FUNCTION site_private.s410_publication_detail(uuid,bigint) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.s410_publication_detail(uuid,bigint) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_api.s410_read_history(view_key text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $fn$
DECLARE
  actor record;
  target uuid;
  joint boolean;
  selected_grant uuid;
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
  -- Lock in the same order on every path. Emergency close takes the matching
  -- exclusive transaction advisory lock before changing the runtime row.
  PERFORM pg_advisory_xact_lock_shared(3410,1);
  SELECT r.joint_qualification INTO joint FROM site_private.s410_history_runtime r WHERE r.singleton AND r.read_enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'HISTORY_NOT_CONFIGURED' USING ERRCODE='PT503'; END IF;

  IF joint THEN
    IF to_regprocedure('s49_text_bridge.enter(uuid)') IS NULL THEN
      RAISE EXCEPTION 'HISTORY_JOINT_NOT_CONFIGURED' USING ERRCODE='PT503';
    END IF;
    -- Enter obtains the currently bound native Owner, Site, grant and generation.
    -- Existing S4.9 qualification functions remain authoritative.
    SELECT s49_text_bridge.enter(NULL::uuid) INTO target;
  END IF;
  SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
  SELECT h.site_id,h.business_grant_id INTO STRICT target,selected_grant
    FROM site_private.s410_history_grants h
    WHERE (h.owner_uid,h.owner_sid)=(actor.uid,actor.sid) AND h.revoked_at IS NULL
      AND h.opened_at<=clock_timestamp() AND h.expires_at>clock_timestamp()
      AND site_private.s410_exact_parent_grant(h.business_grant_id,actor.uid,actor.sid)
      AND site_private.business_site_complete(h.site_id)
      AND (NOT joint OR h.site_id=target);
  IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR octet_length(args::text)>1600
    OR view_key IS NULL OR view_key NOT IN ('activity','versions','version') THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
  END IF;

  IF args?'include_publication' AND args->'include_publication' IS DISTINCT FROM '"yes"'::jsonb
    THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
  include_publication:=coalesce(args->>'include_publication'='yes',false);

  IF view_key='version' THEN
    IF NOT args?'id' OR (args-'id'-'include_publication')<>'{}'::jsonb OR
      coalesce(args->>'id','') !~ '^(profile|introduction|education|experience|projects|skills|awards|contact|links|site-text|files|publication):[1-9][0-9]{0,15}$'
    THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    selected_section:=split_part(args->>'id',':',1);
    revision_no:=split_part(args->>'id',':',2)::bigint;
    IF revision_no>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;

    IF selected_section='publication' THEN
      IF NOT include_publication THEN RAISE insufficient_privilege; END IF;
      SELECT d.row_at,d.body INTO row_at,content FROM site_private.s410_publication_detail(target,revision_no) d;
    ELSIF selected_section='introduction' THEN
      SELECT h.created_at,h.payload INTO row_at,content FROM site_data.draft_revisions h
        WHERE h.site_id=target AND h.section_key='introduction' AND h.section_revision=revision_no;
      IF FOUND THEN SELECT h.payload INTO saved FROM site_data.draft_revisions h WHERE h.site_id=target AND h.section_key='introduction' ORDER BY h.section_revision DESC LIMIT 1; END IF;
    ELSIF selected_section='files' THEN
      SELECT r.changed_at INTO row_at FROM site_private.s49_file_revisions r WHERE r.site_id=target AND r.revision=revision_no;
      IF FOUND THEN
        SELECT max(r.revision) INTO current_no FROM site_private.s49_file_revisions r WHERE r.site_id=target;
        content:=site_private.s410_file_projection(target,revision_no);
        saved:=site_private.s410_file_projection(target,current_no);
      END IF;
    ELSE
      SELECT v.occurred_at,v.content INTO row_at,content FROM site_private.resume_text_revisions v
        WHERE (v.site_id,v.section,v.revision)=(target,selected_section,revision_no);
      IF FOUND THEN SELECT v.content INTO saved FROM site_private.resume_text_revisions v WHERE (v.site_id,v.section)=(target,selected_section) ORDER BY v.revision DESC LIMIT 1; END IF;
    END IF;
    IF row_at IS NULL OR content IS NULL THEN RAISE insufficient_privilege; END IF;
    response:=jsonb_build_object('version',jsonb_build_object('id',args->>'id','at',row_at,
      'kind',CASE WHEN selected_section='publication' THEN 'published' ELSE 'revision' END,'section',selected_section,'number',revision_no),'content',content,'current',saved);
  ELSE
    IF EXISTS(SELECT FROM jsonb_object_keys(args) AS k(key) WHERE k.key NOT IN ('section','action','search','from','through','cursor','include_publication'))
      OR EXISTS(SELECT FROM jsonb_each(args) AS e(key,value) WHERE jsonb_typeof(e.value)<>'string')
      OR length(coalesce(args->>'search',''))>80
      OR (view_key='versions' AND args?'action') THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    since:=(args->>'from')::date;
    until_day:=(args->>'through')::date;
    IF since>until_day THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
    term:=lower(btrim(coalesce(args->>'search','')));
    query_key:=encode(sha256(convert_to(view_key||':'||(args-'cursor')::text,'UTF8')),'hex');
    IF args?'cursor' THEN
      cursor_payload:=convert_from(decode(args->>'cursor','base64'),'UTF8')::jsonb;
      IF cursor_payload->>'query' IS DISTINCT FROM query_key THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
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
      SELECT e.row_id,e.row_at,e.row_action,'publication',e.row_revision,NULL,e.related
      FROM site_private.s410_publication_events(target,view_key='activity') e WHERE include_publication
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
      ELSE jsonb_build_object('id',id,'at',at,'section',section,'kind',CASE WHEN section='publication' THEN 'published' ELSE 'revision' END,'number',revision) END
      ORDER BY at DESC,id DESC),'[]'::jsonb),'next',
      CASE WHEN (SELECT count(*) FROM candidates)=7 THEN (SELECT replace(encode(convert_to(
        jsonb_build_object('at',at,'id',id,'query',query_key)::text,'UTF8'),'base64'),chr(10),'') FROM page ORDER BY at,id LIMIT 1)
      END)
    INTO response FROM page;
  END IF;
  -- Recheck a wall-clock expiry or revocation after assembling private data.
  PERFORM site_private.lock_business_qualification();
  IF NOT site_private.s410_site_granted(target) OR NOT EXISTS (
    SELECT FROM site_private.s410_history_grants h
    WHERE (h.site_id,h.owner_uid,h.owner_sid,h.business_grant_id)=(target,actor.uid,actor.sid,selected_grant)
    AND h.revoked_at IS NULL AND h.expires_at>clock_timestamp()
    AND site_private.s410_exact_parent_grant(h.business_grant_id,h.owner_uid,h.owner_sid)
  ) THEN RAISE insufficient_privilege; END IF;
  IF joint THEN PERFORM s49_text_bridge.finish(); END IF;
  RETURN response;
EXCEPTION
  WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
  WHEN invalid_text_representation OR invalid_parameter_value OR invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
END;
$fn$;
ALTER FUNCTION site_api.s410_read_history(text,jsonb) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.s410_read_history(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_s3_command_writer;
REVOKE CREATE ON SCHEMA site_private FROM ecv_s3_authz_reader;
COMMIT;
