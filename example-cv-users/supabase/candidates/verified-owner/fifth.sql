-- One transaction only. Operator SET LOCAL ecv.photo_fifth_action to up/down; admit or stop also requires ecv.photo_owner_slot = four or five.
-- No automatic activation. The three original users and their constraint are immutable.
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);
LOCK TABLE cv_v41_files.runtime IN ACCESS EXCLUSIVE MODE;
LOCK TABLE cv_v41_files.assets IN SHARE ROW EXCLUSIVE MODE;
DO $owner$
DECLARE
 action text:=current_setting('ecv.photo_fifth_action',true);
 seat text:=current_setting('ecv.photo_owner_slot',true);
 person uuid; target uuid; until_time timestamptz;
 r record; src text; definition text; changed text; extension text; fifth text;
 needle constant text:='u=ANY(photo_owners)';
BEGIN
 IF current_user<>'postgres' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR action IS NULL OR action NOT IN ('up','down','admit','stop')
    OR NOT EXISTS(SELECT FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
       AND granted AND mode='ExclusiveLock' AND objsubid=2 AND classid=3303 AND objid=5)
    OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='cv_v41_files.runtime'::regclass
       AND conname='extra_photo_pair' AND convalidated)
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled AND NOT history_enabled)
    OR EXISTS(SELECT FROM cv_v41_files.assets WHERE ready_at IS NULL)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_r2_receipt')
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR pg_has_role(current_user,oid,'SET')
       OR pg_has_role(current_user,oid,'USAGE') OR has_schema_privilege(oid,'cv_v41_files','CREATE')))
    OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole
      AND roleid IN ('ecv_product_writer'::regrole,'ecv_product_r2_receipt'::regrole)
      AND (grantor=current_user::regrole OR set_option OR inherit_option))
 THEN RAISE EXCEPTION 'PHOTO_OWNER_PRECHECK'; END IF;
 IF action='up' THEN
  ALTER TABLE cv_v41_files.runtime
   ADD COLUMN fifth_photo_uid uuid,
   ADD COLUMN fifth_photo_site uuid,
   ADD COLUMN fifth_photo_until timestamptz,
   ADD CONSTRAINT fifth_photo_pair CHECK(
    num_nonnulls(fifth_photo_uid,fifth_photo_site,fifth_photo_until) IN (0,3)
    AND (fifth_photo_uid IS NULL OR (NOT(fifth_photo_uid=ANY(photo_owners))
     AND fifth_photo_uid IS DISTINCT FROM extra_photo_uid
     AND fifth_photo_site IS DISTINCT FROM extra_photo_site))
    AND (fifth_photo_until IS NULL OR isfinite(fifth_photo_until)));
 ELSIF action='down' THEN
  IF EXISTS(SELECT FROM cv_v41_files.runtime WHERE fifth_photo_uid IS NOT NULL)
   THEN RAISE EXCEPTION 'STOP_FIFTH_OWNER_FIRST'; END IF;
 END IF;
 IF action IN ('up','down') THEN
  GRANT ecv_product_writer,ecv_product_r2_receipt TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
  GRANT CREATE ON SCHEMA cv_v41_files TO ecv_product_writer,ecv_product_r2_receipt;
 END IF;
 FOR r IN SELECT * FROM (VALUES
 ('cv_v41_files.owner_files(text,jsonb)','8eaa22cd0f8f0d715b10c74b6effb2b954086a13b0966d2d8053a6b98e0b9ed0','ecv_product_writer','w'),
 ('cv_v41_files.owner_slots(text,jsonb)','7fd8659efc20db5253b2499db9ba24da79e4e551a52372b909d2ccf8d575ce96','ecv_product_writer','w'),
 ('cv_v41_files.r2_receipt(jsonb)','8843d00fd6fd901c412f59c89bfdbb54d8eef18497ee499f9970bef65a26cfb1','ecv_product_r2_receipt','site')
 ) AS v(sig,expected,owner,workspace) LOOP
  SELECT prosrc,pg_get_functiondef(oid) INTO STRICT src,definition FROM pg_proc WHERE oid=to_regprocedure(r.sig)
    AND pg_get_userbyid(proowner)=r.owner AND prosecdef AND proconfig=ARRAY['search_path=""'];
  -- Only the admission and catalog permit new writes. An existing, issued
  -- claim can cross expiry before R2 reserve/seal. The original receipt
  -- still requires an exact match on all nine fields and the live session.
  extension:='(u=ANY(photo_owners) OR (u=extra_photo_uid AND '||r.workspace||'=extra_photo_site'
    ||CASE WHEN r.workspace='site' THEN '' ELSE ' AND statement_timestamp()<extra_photo_until' END||'))';
  fifth:='('||extension||' OR (u=fifth_photo_uid AND '||r.workspace||'=fifth_photo_site'
    ||CASE WHEN r.workspace='site' THEN '' ELSE ' AND statement_timestamp()<fifth_photo_until' END||'))';
  -- Normalize exactly the approved fourth- or fifth-slot extension to
  -- the pinned P1777 body. Any other change must stop the migration.
  IF encode(sha256(convert_to(replace(src,CASE WHEN action='up' THEN extension ELSE fifth END,needle),'UTF8')),'hex')<>r.expected
     OR length(src)-length(replace(src,needle,''))<>length(needle)
     OR strpos(src,extension)=0 OR (strpos(src,fifth)>0) IS DISTINCT FROM (action<>'up')
   THEN RAISE EXCEPTION 'PHOTO_OWNER_BODY_DRIFT'; END IF;
  IF action IN ('up','down') THEN
   changed:=CASE WHEN action='up' THEN replace(src,extension,fifth) ELSE replace(src,fifth,extension) END;
   EXECUTE format('SET LOCAL ROLE %I',r.owner);
   EXECUTE replace(definition,src,changed);
   RESET ROLE;
   IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure(r.sig) AND prosrc=changed
      AND pg_get_userbyid(proowner)=r.owner AND prosecdef AND proconfig=ARRAY['search_path=""'])
    THEN RAISE EXCEPTION 'PHOTO_OWNER_POSTCHECK'; END IF;
  END IF;
 END LOOP;
 IF action IN ('up','down') THEN
  REVOKE CREATE ON SCHEMA cv_v41_files FROM ecv_product_writer,ecv_product_r2_receipt RESTRICT;
  REVOKE ecv_product_writer,ecv_product_r2_receipt FROM postgres GRANTED BY postgres RESTRICT;
  IF EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_r2_receipt')
   AND (pg_has_role(current_user,oid,'SET') OR has_schema_privilege(oid,'cv_v41_files','CREATE')))
   THEN RAISE EXCEPTION 'PHOTO_OWNER_ROLE_DRIFT'; END IF;
  IF action='down' THEN
   ALTER TABLE cv_v41_files.runtime DROP CONSTRAINT fifth_photo_pair,
    DROP COLUMN fifth_photo_uid,DROP COLUMN fifth_photo_site,DROP COLUMN fifth_photo_until;
  END IF;
 ELSE
  IF seat IS NULL OR seat NOT IN ('four','five') THEN RAISE EXCEPTION 'SELECT_ONE_SEAT'; END IF;
  person:=current_setting('ecv.photo_owner_uid')::uuid;
  target:=current_setting('ecv.photo_owner_site')::uuid;
  IF action='admit' THEN
   until_time:=current_setting('ecv.photo_owner_until')::timestamptz;
   IF NOT isfinite(until_time) OR until_time<=clock_timestamp() OR NOT EXISTS(
      SELECT FROM cv_product_private.workspaces w JOIN auth.users a ON a.id=w.owner_id
      WHERE w.owner_id=person AND w.site_id=target AND a.email_confirmed_at IS NOT NULL
       AND a.deleted_at IS NULL AND a.is_anonymous IS FALSE AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp()))
    THEN RAISE EXCEPTION 'PHOTO_OWNER_UNVERIFIED'; END IF;
   IF seat='five' THEN
    UPDATE cv_v41_files.runtime SET fifth_photo_uid=person,fifth_photo_site=target,fifth_photo_until=until_time
     WHERE singleton AND fifth_photo_uid IS NULL AND cardinality(photo_owners)=3
      AND person IS DISTINCT FROM extra_photo_uid AND NOT(person=ANY(photo_owners));
   ELSE
    UPDATE cv_v41_files.runtime SET extra_photo_uid=person,extra_photo_site=target,extra_photo_until=until_time
     WHERE singleton AND extra_photo_uid IS NULL AND cardinality(photo_owners)=3
      AND person IS DISTINCT FROM fifth_photo_uid AND NOT(person=ANY(photo_owners));
   END IF;
  ELSIF seat='five' THEN
   UPDATE cv_v41_files.runtime SET fifth_photo_uid=NULL,fifth_photo_site=NULL,fifth_photo_until=NULL
    WHERE singleton AND fifth_photo_uid=person AND fifth_photo_site=target;
  ELSE
   UPDATE cv_v41_files.runtime SET extra_photo_uid=NULL,extra_photo_site=NULL,extra_photo_until=NULL
    WHERE singleton AND extra_photo_uid=person AND extra_photo_site=target;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'PHOTO_OWNER_CHOICE_CONFLICT'; END IF;
 END IF;
END $owner$;
