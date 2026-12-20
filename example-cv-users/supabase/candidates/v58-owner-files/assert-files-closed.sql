DO $files$
DECLARE
  receipt oid := 'cv_v41_files.r2_receipt(jsonb)'::regprocedure;
BEGIN
  IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled)
     OR EXISTS (
       SELECT FROM unnest(ARRAY['runtime','assets','slot_versions']) t(table_name)
       LEFT JOIN pg_class c ON c.oid=to_regclass('cv_v41_files.'||t.table_name)
       WHERE c.relrowsecurity IS DISTINCT FROM true OR c.relforcerowsecurity IS DISTINCT FROM true
     )
     OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=receipt AND prosecdef
       AND proowner='ecv_product_r2_receipt'::regrole AND proconfig=ARRAY['search_path=""'])
     OR EXISTS (
       SELECT FROM unnest(ARRAY['cv_v41_files.owner_slots(text,jsonb)'::regprocedure,
         'cv_v41_files.owner_files(text,jsonb)'::regprocedure]) helper(fn)
       LEFT JOIN pg_proc p ON p.oid=helper.fn
       WHERE p.proowner IS DISTINCT FROM 'ecv_product_writer'::regrole::oid
          OR p.prosecdef IS DISTINCT FROM true
          OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']
          OR NOT has_function_privilege('ecv_product_request',helper.fn,'EXECUTE')
          OR EXISTS (
            SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api']) r
            WHERE has_function_privilege(r,helper.fn,'EXECUTE')
          )
     )
     OR NOT has_function_privilege('ecv_product_request',receipt,'EXECUTE')
     OR EXISTS (
       SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_writer','ecv_product_api']) r
       WHERE has_function_privilege(r,receipt,'EXECUTE') OR pg_has_role(r,'ecv_product_r2_receipt','SET')
         OR pg_has_role(r,'ecv_product_r2_receipt','USAGE')
     )
     OR EXISTS (
       SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_request']) r
       CROSS JOIN unnest(ARRAY['runtime','assets','slot_versions']) t
       WHERE has_table_privilege(r,'cv_v41_files.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     )
     OR has_schema_privilege('ecv_product_r2_receipt','cv_v41_files','CREATE')
     OR has_table_privilege('ecv_product_r2_receipt','cv_v41_files.assets','INSERT,UPDATE,DELETE,TRUNCATE')
     OR pg_has_role('postgres','ecv_product_r2_receipt','SET')
     OR pg_has_role('postgres','ecv_product_r2_receipt','USAGE')
  THEN RAISE EXCEPTION 'V58 file closed state or role boundary differs';
  END IF;
END $files$;
