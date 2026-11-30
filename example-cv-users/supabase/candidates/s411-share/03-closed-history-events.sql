BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_database()<>'ecv_s49_r02'
     OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR current_setting('ecv.pdf_share_target',true) IS DISTINCT FROM 's411-share-local-candidate'
     OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)
     OR NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
  THEN RAISE insufficient_privilege; END IF;
END;
$guard$;

-- Only the existing, independently authorized S4.10 history query can see
-- these successful effects. No recipient telemetry, memo, digest or token.
GRANT SELECT(site_id,request_id,owner_uid,action,occurred_at,changed) ON site_private.pdf_share_receipts TO ecv_s3_command_writer;
CREATE POLICY pdf_share_history_receipt ON site_private.pdf_share_receipts FOR SELECT TO ecv_s3_command_writer
  USING (changed AND session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND owner_uid=site_private.request_uid() AND site_private.business_site_complete(site_id));

-- Reuse the installed S4.10 authorization, keyset pagination and existing
-- activity union. Refuse a different upstream function body. The replacement
-- preserves its signature, owner, ACL and all other query branches.
DO $history$
DECLARE body text; original text;
BEGIN
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,original FROM pg_proc
    WHERE oid='site_api.s410_read_history(text,jsonb)'::regprocedure;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'6bdac3c2411e88ddb90547f8b4727e8f561f4b71b3a78dd848f48e2a9cd81131'
  THEN RAISE EXCEPTION 'S411_SHARE_HISTORY_SOURCE_CHANGED'; END IF;
  original:=replace(original,$search$WHEN 'unpublish' THEN '撤回发布 withdrew publication' ELSE '上传文件 uploaded file'$search$,
    $terms$WHEN 'unpublish' THEN '撤回发布 withdrew publication'
          WHEN 'create-share' THEN '创建简历分享 created résumé share'
          WHEN 'revoke-share' THEN '撤销简历分享 revoked résumé share' ELSE '上传文件 uploaded file'$terms$);
  EXECUTE replace(original,$anchor$      FROM site_private.s410_publication_events(target,view_key='activity') e WHERE include_publication$anchor$,
$replacement$      FROM site_private.s410_publication_events(target,view_key='activity') e WHERE include_publication
      UNION ALL
      SELECT 'share-event:'||r.request_id,r.occurred_at,
        CASE WHEN r.action='create' THEN 'create-share' ELSE 'revoke-share' END,'files',NULL,NULL,NULL
      FROM site_private.pdf_share_receipts r WHERE view_key='activity' AND r.site_id=target AND r.changed$replacement$);
END;
$history$;
COMMIT;
