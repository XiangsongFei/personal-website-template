-- Compose the closed native business identity and the J6 publication scope.
-- Install after Owner bootstrap restores the original bridge definitions.
SET LOCAL search_path=pg_catalog;
DO $target$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user OR current_database()<>'ecv_s49_r02'
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('j1a.run',true) !~ '^j6-[abc]-[a-f0-9]{16}$'
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled)
    OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM site_private.s411_publication_grants WHERE revoked_at IS NULL)
  THEN RAISE insufficient_privilege; END IF;
END;
$target$;

CREATE TABLE site_private.j6_release_contexts (
  pid integer NOT NULL,
  xid xid8 NOT NULL,
  site_id uuid NOT NULL,
  PRIMARY KEY(pid,xid)
);
ALTER TABLE site_private.j6_release_contexts OWNER TO ecv_s3_owner;
ALTER TABLE site_private.j6_release_contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.j6_release_contexts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.j6_release_contexts FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT SELECT,INSERT,DELETE ON site_private.j6_release_contexts TO ecv_s3_command_writer;
GRANT SELECT ON site_private.j6_release_contexts TO ecv_s3_authz_reader,ecv_s3_grant_writer;
CREATE POLICY j6_release_context_write ON site_private.j6_release_contexts TO ecv_s3_command_writer
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND (pid,xid)=(pg_backend_pid(),pg_current_xact_id_if_assigned()))
  WITH CHECK (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND (pid,xid)=(pg_backend_pid(),pg_current_xact_id_if_assigned()));
CREATE POLICY j6_release_context_read ON site_private.j6_release_contexts FOR SELECT TO ecv_s3_authz_reader,ecv_s3_grant_writer
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated'
    AND (pid,xid)=(pg_backend_pid(),pg_current_xact_id_if_assigned()));

-- A release reads the immutable version for its current site independently
-- of interactive history. Version creation and the old history grant stay closed.
CREATE POLICY j6_release_version_read ON site_private.j5_site_versions FOR SELECT TO ecv_s3_command_writer
  USING (EXISTS(SELECT FROM site_private.j6_release_contexts c
    WHERE (c.pid,c.xid,c.site_id)=(pg_backend_pid(),pg_current_xact_id_if_assigned(),j5_site_versions.site_id))
    AND EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp()));

DO $integrity$
DECLARE item record; body text; definition text;
  guard constant text:='AND s49_text_bridge.current_site() IS NULL THEN';
  scoped constant text:='AND s49_text_bridge.current_site() IS NULL AND NOT EXISTS(SELECT FROM site_private.j6_release_contexts
     WHERE (pid,xid)=(pg_backend_pid(),pg_current_xact_id_if_assigned())) THEN';
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('site_private.business_identity()','2b0ec3bcf2b29072913b2c43b7b3659901318942df8c721aa1f13bbe57dd3406'),
    ('site_private.lock_proof_configuration()','00e7d7cca2de749508eaaa1804de8d868d7409cef4086038bf82f271a0e904dc')
  ) AS patch(signature,sha) LOOP
    SELECT p.prosrc,pg_get_functiondef(p.oid) INTO STRICT body,definition
      FROM pg_proc p WHERE p.oid=to_regprocedure(item.signature);
    IF encode(sha256(convert_to(body,'UTF8')),'hex')<>item.sha OR strpos(body,guard)=0
      OR strpos(split_part(body,guard,2),guard)>0
    THEN RAISE EXCEPTION 'J6_RELEASE_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
    EXECUTE replace(definition,guard,scoped);
  END LOOP;
END;
$integrity$;

ALTER FUNCTION site_api.j6_owner_release(uuid,text,jsonb) RENAME TO j6_release_transaction;

CREATE FUNCTION site_private.j6_enter_release(target uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE who record;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('transaction_isolation')<>'read committed' OR target IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock_shared(3303,5);
  PERFORM 1 FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'J6_PUBLISH_CLOSED' USING ERRCODE='PT503'; END IF;
  INSERT INTO site_private.j6_release_contexts VALUES (pg_backend_pid(),pg_current_xact_id(),target);
  -- No application data is read until the native identity validates the
  -- live GoTrue subject, and the publication gate locks its exact grant.
  SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
  PERFORM site_private.s411_assert_publication(target,who.uid,who.sid);
END;
$fn$;

CREATE FUNCTION site_api.j6_owner_release(target uuid,view_key text,command jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  IF target IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM site_private.j6_enter_release(target);
  result:=site_api.j6_release_transaction(target,view_key,command);
  DELETE FROM site_private.j6_release_contexts WHERE (pid,xid)=(pg_backend_pid(),pg_current_xact_id());
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN result;
END;
$fn$;

CREATE FUNCTION site_api.j6_release_site(target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  PERFORM site_private.j6_enter_release(target);
  result:=site_api.get_my_site();
  IF result->'site'->>'id' IS DISTINCT FROM target::text THEN RAISE insufficient_privilege; END IF;
  DELETE FROM site_private.j6_release_contexts WHERE (pid,xid)=(pg_backend_pid(),pg_current_xact_id());
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN result;
END;
$fn$;

CREATE FUNCTION site_api.j6_release_versions(target uuid,after_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE cursor_at timestamptz; result jsonb;
BEGIN
  PERFORM site_private.j6_enter_release(target);
  IF after_id IS NOT NULL THEN
    SELECT occurred_at INTO cursor_at FROM site_private.j5_site_versions WHERE (site_id,version_id)=(target,after_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'J6_VERSION_CURSOR' USING ERRCODE='22023'; END IF;
  END IF;
  WITH page AS (
    SELECT version_id,occurred_at,name,row_number() OVER (ORDER BY occurred_at DESC,version_id DESC) AS position
    FROM site_private.j5_site_versions WHERE site_id=target AND (after_id IS NULL OR (occurred_at,version_id)<(cursor_at,after_id))
    ORDER BY occurred_at DESC,version_id DESC LIMIT 21
  )
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',version_id,'createdAt',occurred_at,'name',name)
    ORDER BY position) FILTER(WHERE position<=20),'[]'::jsonb),
    'next',CASE WHEN count(*)=21 THEN (array_agg(version_id) FILTER(WHERE position=20))[1] END)
  INTO result FROM page;
  IF NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp())
  THEN RAISE EXCEPTION 'J6_PUBLISH_CLOSED' USING ERRCODE='PT503'; END IF;
  DELETE FROM site_private.j6_release_contexts WHERE (pid,xid)=(pg_backend_pid(),pg_current_xact_id());
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN result;
END;
$fn$;

ALTER FUNCTION site_private.j6_enter_release(uuid) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j6_owner_release(uuid,text,jsonb) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j6_release_site(uuid) OWNER TO ecv_s3_command_writer;
ALTER FUNCTION site_api.j6_release_versions(uuid,uuid) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_private.j6_enter_release(uuid),site_api.j6_owner_release(uuid,text,jsonb),site_api.j6_release_site(uuid),
  site_api.j6_release_versions(uuid,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
