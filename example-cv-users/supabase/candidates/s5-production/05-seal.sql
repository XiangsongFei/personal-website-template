REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
DO $closed$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['ecv_product_request','ecv_product_writer'] LOOP
   IF pg_has_role(current_user,r,'SET') OR pg_has_role(current_user,r,'USAGE')
      OR (SELECT count(*) FROM pg_auth_members WHERE roleid=r::regrole)<>1
      OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=r::regrole AND member=current_user::regrole
         AND grantor='supabase_admin'::regrole AND admin_option AND NOT set_option AND NOT inherit_option)
   THEN RAISE insufficient_privilege; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM cv_product_private.s5_private_admission)
  OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT FROM cv_product_private.ai_runtime WHERE singleton AND enabled)
  OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
  OR NOT has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE')
  OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
  OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
  OR has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE')
  OR (SELECT count(*) FROM pg_class c WHERE c.relkind='r' AND relrowsecurity AND relforcerowsecurity AND
     (relnamespace='cv_s5_gate'::regnamespace OR (relnamespace='cv_product_private'::regnamespace AND
      relname IN ('s5_private_admission','s5_appearances','s5_reviews','s5_events','s5_addresses'))))<>6
  OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api']) AS u(name)
      WHERE has_function_privilege(u.name,'public.ecv_s5_owner_v1(text,text)','EXECUTE') IS DISTINCT FROM (u.name='authenticated')
         OR has_function_privilege(u.name,'cv_s5_gate.dispatch(text,text)','EXECUTE') IS DISTINCT FROM (u.name='authenticated')
         OR EXISTS(SELECT FROM pg_class c WHERE c.relkind='r' AND
           (relnamespace='cv_s5_gate'::regnamespace OR (relnamespace='cv_product_private'::regnamespace AND
            relname IN ('s5_private_admission','s5_appearances','s5_reviews','s5_events','s5_addresses')))
           AND (has_any_column_privilege(u.name,c.oid,'SELECT,UPDATE,INSERT,REFERENCES')
               OR has_table_privilege(u.name,c.oid,'DELETE,TRUNCATE,TRIGGER'))))
 THEN RAISE insufficient_privilege; END IF;
END $closed$;
COMMIT;
