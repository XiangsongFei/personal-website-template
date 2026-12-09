-- Operator read-only admission/restore evidence. Run on the explicitly approved target.
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='15s';
SELECT current_database() AS database,
 current_setting('server_version_num') AS version,
 inet_server_addr() AS server_address,
 inet_client_addr() AS client_address,
 (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls,
 (SELECT project_ref FROM site_private.business_runtime WHERE singleton)='__GOAL_C_PROJECT_REF__' AS expected_project,
 (SELECT NOT enabled AND NOT proof_verifier_ready FROM site_private.business_runtime WHERE singleton) AS business_closed,
 NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE enabled) AS text_closed,
 NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE write_enabled OR public_read_enabled OR outbox_enabled) AS publication_closed,
 NOT EXISTS(SELECT FROM goal_c_r3_private.scope) AS sessions_unscoped,
 NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('goal_c_r3_probe_api','goal_c_r3_probe_verifier','goal_c_r3_probe_registrar')
     AND rolcanlogin) AS logins_closed,
 NOT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database()
     AND usename IN ('goal_c_r3_probe_api','goal_c_r3_probe_verifier','goal_c_r3_probe_registrar')) AS backends_closed,
 EXISTS(SELECT FROM goal_c_r3_private.credential_fence WHERE singleton) AS watermark_ever_activated;
ROLLBACK;
