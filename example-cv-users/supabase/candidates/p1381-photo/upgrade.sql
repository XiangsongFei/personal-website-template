-- Candidate for the installed J5 owner functions only. Supplied transaction
-- must run with uploads stopped. No role, grant, file or account is created.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SET LOCAL search_path=pg_catalog;
LOCK TABLE cv_v41_files.runtime IN ACCESS EXCLUSIVE MODE;
DO $check$
DECLARE c name; r record; body text; statement text;
BEGIN
 IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled AND NOT history_enabled)
 THEN RAISE EXCEPTION 'WRITE_STOP_REQUIRED'; END IF;
 IF EXISTS (SELECT FROM cv_v41_files.assets WHERE ready_at IS NULL) THEN RAISE EXCEPTION 'PENDING_ASSET'; END IF;
 SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid='cv_v41_files.assets'::regclass
  AND contype='c' AND convalidated AND pg_get_constraintdef(oid) LIKE '%size%' AND pg_get_constraintdef(oid) LIKE '%65536%';
 ALTER TABLE cv_v41_files.runtime ADD COLUMN photo_owners uuid[] NOT NULL DEFAULT '{}' CHECK(cardinality(photo_owners)<=3 AND array_position(photo_owners,NULL) IS NULL);
 ALTER TABLE cv_v41_files.assets ADD CONSTRAINT size_png_v2 CHECK(size BETWEEN 1 AND CASE kind WHEN 'avatar' THEN 262144 WHEN 'image' THEN 819200 ELSE 5242880 END);
 EXECUTE format('ALTER TABLE cv_v41_files.assets DROP CONSTRAINT %I',c);
 FOR r IN SELECT * FROM (VALUES
 ('cv_v41_files.owner_files(text,jsonb)','848e085fcdc825fb2bee0235170b27bc46d836bc220a7b13c0dbf9a67e906d6c','ecv_product_writer','CASE WHEN k IN (''image'',''avatar'') THEN 65536 ELSE 5242880 END'),
 ('cv_v41_files.r2_receipt(jsonb)','21f9e7df76e4cb6fa415103fbc29858f59b8f3ab8753d82e58729b6da78b91bc','ecv_product_r2_receipt','CASE WHEN k IN (''avatar'',''image'') THEN 65536 ELSE 5242880 END')
 ) AS v(sig,expected,owner,needle) LOOP
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,statement FROM pg_proc WHERE oid=to_regprocedure(r.sig)
  AND pg_get_userbyid(proowner)=r.owner AND prosecdef AND proconfig=ARRAY['search_path=""'];
  IF encode(sha256(convert_to(body,'UTF8')),'hex')<>r.expected OR strpos(body,r.needle)=0 THEN RAISE EXCEPTION 'PREIMAGE_CHANGED'; END IF;
  EXECUTE replace(statement,r.needle,
    'CASE WHEN k NOT IN (''avatar'',''image'') THEN 5242880 WHEN EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled AND u=ANY(photo_owners)) THEN CASE k WHEN ''avatar'' THEN 262144 ELSE 819200 END ELSE 65536 END');
 END LOOP;
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,statement FROM pg_proc
 WHERE oid=to_regprocedure('cv_v41_files.owner_slots(text,jsonb)') AND pg_get_userbyid(proowner)='ecv_product_writer'
 AND prosecdef AND proconfig=ARRAY['search_path=""'];
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'2626ec492d1a211be1fa2897826bc8fc4613751f2aeb32718e63651c663e98a8' THEN RAISE EXCEPTION 'SLOT_PREIMAGE_CHANGED'; END IF;
    IF strpos(statement,$old$'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false)$old$)=0 THEN
      RAISE EXCEPTION 'CATALOG_PREIMAGE_CHANGED';
    END IF;
    statement:=replace(statement,$old$'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false)$old$,
      $new$'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false,
        'legacyWriteOnly',NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled AND u=ANY(photo_owners)))$new$);
 EXECUTE statement;

END $check$;
COMMIT;
