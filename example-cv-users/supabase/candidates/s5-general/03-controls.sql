-- Operator only. No operation in this script can enable publication or traffic.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='10s';
DO $control$
DECLARE op text:=current_setting('ecv.s5_control',true);
 subject uuid:=nullif(current_setting('ecv.s5_subject',true),'')::uuid;
BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton
      AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 IF op='enable-private' THEN
   IF NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled)
      OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
      OR EXISTS(SELECT FROM cv_product_private.s5_private_admission WHERE ends_at>clock_timestamp())
      OR EXISTS(SELECT FROM cv_product_private.s5_events)
      OR has_table_privilege('ecv_product_writer','cv_product_private.s5_events','INSERT')
   THEN RAISE insufficient_privilege; END IF;
   UPDATE cv_product_private.s5_policy SET private_enabled=true WHERE singleton AND NOT publish_enabled AND NOT visitor_enabled;
 ELSIF op='stop' THEN
   UPDATE cv_product_private.s5_policy SET private_enabled=false,publish_enabled=false,visitor_enabled=false WHERE singleton;
 ELSIF op='stop-public' THEN
   UPDATE cv_product_private.s5_policy SET publish_enabled=false,visitor_enabled=false WHERE singleton;
 ELSIF op='suspend' AND subject IS NOT NULL THEN
   INSERT INTO cv_product_private.s5_suspended(owner_id) VALUES(subject) ON CONFLICT DO NOTHING;
 ELSIF op='resume' AND subject IS NOT NULL THEN
   DELETE FROM cv_product_private.s5_suspended WHERE owner_id=subject;
 ELSE RAISE invalid_parameter_value; END IF;
END $control$;
SELECT private_enabled,publish_enabled,visitor_enabled FROM cv_product_private.s5_policy WHERE singleton;
COMMIT;
