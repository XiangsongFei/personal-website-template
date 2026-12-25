-- Read-only. Existing product must remain enabled throughout the S5 rollout.
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL search_path=pg_catalog;
SELECT enabled AS existing_product_enabled,
 to_regprocedure('cv_product_api.read_introduction(uuid)') IS NOT NULL AS introduction,
 to_regprocedure('cv_product_api.read_resume_text(uuid,text)') IS NOT NULL AS resume,
 has_function_privilege('ecv_product_writer','cv_product_private.actor(boolean)','EXECUTE') AS actor_access,
 NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon','authenticator','service_role')
 AND (pg_has_role(oid,'ecv_product_writer','SET') OR pg_has_role(oid,'ecv_product_request','SET'))) AS separated,
 NOT (has_schema_privilege('ecv_product_writer','cv_product_private','CREATE') OR
 has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')) AS restricted,
 (SELECT count(*)=2 AND bool_and(admin_option AND NOT set_option AND NOT inherit_option)
 FROM pg_auth_members WHERE member=current_user::regrole AND roleid IN
 ('ecv_product_writer'::regrole,'ecv_product_request'::regrole)) AS reversible_memberships
FROM cv_product_private.runtime WHERE singleton AND project_ref='makwjnbubmrmopjhzror';
ROLLBACK;
