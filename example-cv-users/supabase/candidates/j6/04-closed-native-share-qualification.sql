-- J6-C-only adapter. The original PDF share transaction retains its own
-- specialist grant, token, version, audit and idempotency checks.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

DO $target$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user OR current_database()<>'ecv_s49_r02'
    OR current_setting('server_version_num')<>'170012' OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('j1a.run',true) !~ '^j6-c-[a-f0-9]{16}$'
    OR current_setting('ecv.j6_target',true) IS DISTINCT FROM 'j6-closed-local-candidate'
    OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled AND closes_at IS NULL)
    OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled
       AND reader_uid IS NULL AND reader_sid IS NULL)
    OR EXISTS(SELECT FROM site_private.j6_release_contexts)
    OR EXISTS(SELECT FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
      WHERE has_function_privilege(r,'site_api.s411_share_owner(text,text,text)','EXECUTE'))
  THEN RAISE EXCEPTION 'J6_C_CLOSED_SHARE_TARGET' USING ERRCODE='42501'; END IF;
END;
$target$;

GRANT EXECUTE ON FUNCTION site_api.s411_share_owner(text,text,text) TO ecv_s3_command_writer;

CREATE FUNCTION site_private.j6_assert_share_site(target uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor record;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR target IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
  PERFORM 1 FROM site_private.pdf_share_grants g
    WHERE (g.site_id,g.owner_uid,g.owner_sid)=(target,actor.uid,actor.sid)
      AND g.revoked_at IS NULL AND g.granted_at<=clock_timestamp() AND g.expires_at>clock_timestamp()
      AND site_private.s410_exact_parent_grant(g.grant_id,actor.uid,actor.sid) FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END;
$fn$;

ALTER FUNCTION site_private.j6_assert_share_site(uuid) OWNER TO ecv_pdf_share_executor;
REVOKE ALL ON FUNCTION site_private.j6_assert_share_site(uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.j6_assert_share_site(uuid) TO ecv_s3_command_writer;

CREATE FUNCTION site_api.j6_share_owner(target uuid,view_key text,command_raw text,fingerprint_arg text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE result jsonb;
BEGIN
  PERFORM site_private.j6_enter_release(target);
  PERFORM site_private.j6_assert_share_site(target);
  result:=site_api.s411_share_owner(view_key,command_raw,fingerprint_arg);
  PERFORM site_private.j6_assert_share_site(target);
  IF NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND owner_enabled AND closes_at>clock_timestamp())
  THEN RAISE EXCEPTION 'J6_C_SHARE_WINDOW_CLOSED' USING ERRCODE='PT503'; END IF;
  DELETE FROM site_private.j6_release_contexts WHERE (pid,xid,site_id)=(pg_backend_pid(),pg_current_xact_id(),target);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN result;
END;
$fn$;

ALTER FUNCTION site_api.j6_share_owner(uuid,text,text,text) OWNER TO ecv_s3_command_writer;
REVOKE ALL ON FUNCTION site_api.j6_share_owner(uuid,text,text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
