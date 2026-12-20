SELECT set_config('ecv_files.dispatcher_sha256', :'dispatcher_sha256', true);
SELECT set_config('ecv_files.dispatcher_definition_sha256', :'dispatcher_definition_sha256', true);
DO $guard$
DECLARE
  f pg_proc%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM pg_proc
  WHERE oid = 'cv_product_gate.dispatch(text,text)'::regprocedure;
  IF f.proowner <> 'ecv_product_request'::regrole
     OR NOT f.prosecdef OR f.provolatile <> 'v'
     OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']
     OR f.proacl::text IS DISTINCT FROM
        '{ecv_product_request=X/ecv_product_request,authenticated=X/ecv_product_request}'
     OR encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')
        IS DISTINCT FROM current_setting('ecv_files.dispatcher_sha256')
     OR encode(sha256(convert_to(pg_get_functiondef(f.oid),'UTF8')),'hex')
        IS DISTINCT FROM current_setting('ecv_files.dispatcher_definition_sha256')
  THEN
    RAISE EXCEPTION 'V58 file dispatcher preimage or security settings differ';
  END IF;
END $guard$;
