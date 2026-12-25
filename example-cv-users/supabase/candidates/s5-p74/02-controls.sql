-- Render with p74Control. Never changes private eligibility, older gates,
-- previous events, addresses, snapshots or the user's data.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='12s';
-- @control
DO $control$
DECLARE
 op text:=current_setting('ecv.s5_control',true);
 arg text:=nullif(current_setting('ecv.s5_subject',true),'');
 subject uuid;
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton
         AND encode(sha256(convert_to(project_ref,'UTF8')),'hex')='efca4f74e2935a612881f0288cb98679b21d0842aabbfd3ba28ca3e9134dfced'
         AND auth_issuer='https://'||project_ref||'.supabase.co/auth/v1')
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 -- Publication must never be enabled while the signed read channel is absent.
 -- Separate existence checks keep a missing relation a controlled denial.
 -- All closing operations remain independent of reader setup or availability.
 IF op IN ('visitor-on','publish-on','first-on') THEN
  IF to_regclass('cv_s5_gate.reader_key') IS NULL
     OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('public.ecv_s5_visit_v1(text,text)')
       AND proowner=to_regrole('ecv_s5_read_auth') AND prosecdef AND proconfig@>ARRAY['search_path=""'])
  THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS(SELECT FROM cv_s5_gate.reader_key WHERE singleton)
     OR NOT has_function_privilege('anon','public.ecv_s5_visit_v1(text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.ecv_s5_visit_v1(text,text)','EXECUTE')
  THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF op IN ('path-on','visitor-on','publish-on','first-on','site-on','account-on') THEN
  IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND private_enabled)
     OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled)
     OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
     OR EXISTS(SELECT FROM pg_roles r WHERE rolname IN ('ecv_product_writer','ecv_product_request','ecv_s5_projection')
        AND (pg_has_role(current_user,r.oid,'SET') OR pg_has_role(current_user,r.oid,'USAGE')))
     OR EXISTS(SELECT FROM cv_product_private.s5_events e
       LEFT JOIN cv_product_private.s5_confirmations c USING(site_id,publication_revision)
       WHERE c.owner_id IS DISTINCT FROM e.owner_id OR c.actor_sid IS DISTINCT FROM e.actor_sid
         OR c.request_id IS DISTINCT FROM e.request_id OR c.request_digest IS DISTINCT FROM e.request_digest
         OR c.version_id IS DISTINCT FROM e.version_id OR c.snapshot_id IS DISTINCT FROM e.snapshot_id
         OR (e.snapshot_id IS NOT NULL AND (c.confirmation->'accept' IS DISTINCT FROM 'true'::jsonb
           OR c.confirmation->>'version' IS DISTINCT FROM e.version_id::text)))
     OR EXISTS(SELECT FROM cv_product_private.s5_addresses a
       LEFT JOIN cv_product_private.s5_domains d USING(owner_id,site_id,slug)
       LEFT JOIN cv_product_private.s5_confirmations c USING(owner_id,site_id,slug,publication_revision)
       WHERE d.site_id IS NULL OR c.route_state IS DISTINCT FROM a.route_state)
  THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF op IN ('site-on','site-off','account-on','account-off') THEN
  subject:=arg::uuid;
  IF subject IS NULL THEN RAISE invalid_parameter_value; END IF;
  IF op='site-off' THEN
    INSERT INTO cv_product_private.s5_site_stops(site_id) VALUES(subject) ON CONFLICT DO NOTHING;
  ELSIF op='site-on' THEN
    DELETE FROM cv_product_private.s5_site_stops WHERE site_id=subject;
  ELSIF op='account-off' THEN
    INSERT INTO cv_product_private.s5_publish_stops(owner_id) VALUES(subject) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM cv_product_private.s5_publish_stops WHERE owner_id=subject;
  END IF;
  IF op IN ('site-off','account-off') THEN
    UPDATE cv_product_private.s5_review_heads SET route_state=NULL
     WHERE CASE WHEN op='site-off' THEN site_id=subject ELSE owner_id=subject END;
  END IF;
 ELSIF op='hourly-publications' THEN
  UPDATE cv_product_private.s5_policy SET hourly_publications=arg::integer WHERE singleton;
 ELSIF op='hourly-addresses' THEN
  UPDATE cv_product_private.s5_policy SET hourly_addresses=arg::integer WHERE singleton;
 ELSIF op='hourly-reviews' THEN
  UPDATE cv_product_private.s5_policy SET hourly_reviews=arg::integer WHERE singleton;
 ELSIF arg IS NOT NULL THEN RAISE invalid_parameter_value;
 ELSIF op IN ('path-on','path-off') THEN
  UPDATE cv_product_private.s5_policy SET path_ready=(op='path-on') WHERE singleton;
 ELSIF op IN ('visitor-on','visitor-off') THEN
  UPDATE cv_product_private.s5_policy SET visitor_enabled=(op='visitor-on') WHERE singleton;
 ELSIF op IN ('first-on','first-off') THEN
  UPDATE cv_product_private.s5_policy SET first_enabled=(op='first-on') WHERE singleton;
 ELSIF op IN ('publish-on','publish-off') THEN
  IF op='publish-on' AND NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND visitor_enabled)
  THEN RAISE insufficient_privilege; END IF;
  UPDATE cv_product_private.s5_policy SET publish_enabled=(op='publish-on'),first_enabled=(op='publish-on') WHERE singleton;
 ELSIF op='stop-public' THEN
  UPDATE cv_product_private.s5_policy SET publish_enabled=false,first_enabled=false,visitor_enabled=false,path_ready=false WHERE singleton;
 ELSE RAISE invalid_parameter_value; END IF;
END $control$;
SELECT private_enabled,publish_enabled,visitor_enabled,first_enabled,path_ready,hourly_publications,hourly_reviews,hourly_addresses
  FROM cv_product_private.s5_policy WHERE singleton;
COMMIT;
