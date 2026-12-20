DO $baseline$
BEGIN
  IF session_user <> 'postgres' OR current_user <> session_user
     OR current_database() <> 'postgres'
     OR current_setting('server_version_num') <> '170012'
     OR NOT EXISTS (
       SELECT FROM cv_product_private.runtime
       WHERE singleton AND project_ref='makwjnbubmrmopjhzror'
         AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1'
     )
  THEN RAISE EXCEPTION 'V58 production target identity or PG version differs';
  END IF;

  IF EXISTS (
    SELECT FROM (VALUES
      ('public.ecv_account_text_v1(text,text)',
       '2f922439a501723fd2096621f69e339357d67cee215e2612bdc230db62e87579',
       'postgres',false,'{postgres=X/postgres,authenticated=X/postgres}'),
      ('cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid)',
       '769a6513da2d5c5ffad71e8a05fd20982f7eaefb35f0016881768b0dcddd8154',
       'ecv_product_writer',true,'{ecv_product_writer=X/ecv_product_writer,ecv_product_request=X/ecv_product_writer}'),
      ('cv_product_private.save(uuid,text,uuid,bigint,jsonb,text)',
       'a664dc8108952f6f18a217cc3fddc696fedec6db9e5efdd12a1325d84fa501e9',
       'ecv_product_writer',false,'{ecv_product_writer=X/ecv_product_writer}'),
      ('cv_product_private.actor(boolean)',
       'a6828f87c30b8b598e7f1abaea0d2b7c5e53f64e92c3e0b3a917add0f5afbe72',
       'postgres',true,CASE WHEN to_regnamespace('cv_v41_files') IS NOT NULL
        THEN '{postgres=X/postgres,ecv_product_writer=X/postgres,ecv_product_r2_receipt=X/postgres}'
        ELSE '{postgres=X/postgres,ecv_product_writer=X/postgres}' END),
      ('cv_product_private.receipt(uuid,text,uuid,text,bigint,text)',
       'f87e84514943710a4fa83c0f381509f2262301e55021713ce32a7a87c7d8441c',
       'ecv_product_writer',false,'{ecv_product_writer=X/ecv_product_writer}')
    ) AS expected(signature,sha,owner_name,definer,acl)
    LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.signature)
    WHERE encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') IS DISTINCT FROM expected.sha
       OR pg_get_userbyid(p.proowner) IS DISTINCT FROM expected.owner_name
       OR p.prosecdef IS DISTINCT FROM expected.definer
       OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']
       OR p.proacl::text IS DISTINCT FROM expected.acl
  ) THEN RAISE EXCEPTION 'A V58 text, history or Owner function differs';
  END IF;

  IF EXISTS (
    SELECT FROM unnest(ARRAY['workspaces','revisions','record_owners','receipts','restore_activity']) n(table_name)
    LEFT JOIN pg_class c ON c.oid=to_regclass('cv_product_private.'||n.table_name)
    WHERE c.relrowsecurity IS DISTINCT FROM true OR c.relforcerowsecurity IS DISTINCT FROM true
       OR (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid)<>1
       OR NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='own'
         AND p.polcmd='*' AND p.polpermissive
         AND p.polroles=ARRAY['ecv_product_writer'::regrole::oid]
         AND encode(sha256(convert_to(pg_get_expr(p.polqual,p.polrelid),'UTF8')),'hex')
             ='48c91eeb9e85b93c5c45e8ecf73dbdf0624646ba8db3075ccd15bc17d5ae86e9'
         AND encode(sha256(convert_to(pg_get_expr(p.polwithcheck,p.polrelid),'UTF8')),'hex')
             ='48c91eeb9e85b93c5c45e8ecf73dbdf0624646ba8db3075ccd15bc17d5ae86e9')
  ) THEN RAISE EXCEPTION 'V58 private table Owner policies differ';
  END IF;

  IF EXISTS (
    SELECT FROM pg_roles r
    WHERE r.rolname IN ('ecv_product_request','ecv_product_writer')
      AND (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole
           OR r.rolcreatedb OR r.rolinherit OR r.rolreplication)
  ) OR EXISTS (
    SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','postgres']) caller
    CROSS JOIN unnest(ARRAY['ecv_product_request','ecv_product_writer']) app_role
    WHERE pg_has_role(caller,app_role,'USAGE') OR pg_has_role(caller,app_role,'SET')
  ) OR EXISTS (
    SELECT FROM pg_auth_members
    WHERE roleid IN ('ecv_product_request'::regrole,'ecv_product_writer'::regrole)
      AND member='postgres'::regrole AND grantor='postgres'::regrole
  ) OR has_schema_privilege('ecv_product_request','cv_product_gate','CREATE')
  THEN RAISE EXCEPTION 'V58 role or temporary membership boundary differs';
  END IF;
END $baseline$;
