-- Read-only redacted evidence. A past expiry denies access but is distinct
-- from confirmed explicit shutdown. Session revocation is checked separately.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8s';
SELECT current_setting('server_version_num') AS server_version,
 enabled, opened_at, closes_at, hard_deadline,
 (NOT enabled AND closes_at IS NULL) AS explicitly_stopped,
 (enabled AND opened_at<=clock_timestamp() AND closes_at>clock_timestamp()
  AND closes_at<=hard_deadline AND closes_at<=opened_at+interval '90 minutes'
  AND site_a<>site_b AND seal_a<>seal_b) IS TRUE AS active_strict_window,
 (SELECT count(*) FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request','ecv_s5_public_reader')
    AND NOT pg_has_role(current_user,oid,'SET') AND NOT pg_has_role(current_user,oid,'USAGE')) AS installer_unprivileged_roles,
 NOT EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','authenticator','service_role')
    AND (has_any_column_privilege(r.oid,'cv_product_private.s5_runtime','SELECT,UPDATE,INSERT')
      OR has_function_privilege(r.oid,'cv_product_api.s5_release(uuid,text,jsonb)','EXECUTE')
      OR has_function_privilege(r.oid,'cv_product_api.s5_public(text)','EXECUTE')
      OR has_function_privilege(r.oid,'cv_product_api.s5_appearance(uuid,text,jsonb)','EXECUTE'))) AS no_direct_clients
 FROM cv_product_private.s5_runtime WHERE singleton;
COMMIT;
