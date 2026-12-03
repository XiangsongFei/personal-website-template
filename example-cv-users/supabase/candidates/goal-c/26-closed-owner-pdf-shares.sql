-- J9 closed candidate for the ordinary Owner fixed-version PDF share transaction.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_s3_grant_writer'::regrole::oid,'ecv_s3_authz_reader'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>3
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>3
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'OWNER_PDF_SHARE_INSTALL_SCOPE'; END IF;
END;
$install$;

GRANT ecv_s3_owner,ecv_s3_grant_writer,ecv_s3_authz_reader TO postgres
 WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
     AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR (SELECT count(*) FROM pg_class WHERE oid IN
        (to_regclass('site_private.s49_files'),to_regclass('site_private.s49_ready_files'),
         to_regclass('site_private.business_session_grants'),to_regclass('site_private.owner_qualification_runtime'),
         to_regclass('site_data.sites'))
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>5
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('site_private.lock_business_qualification()')
       AND proowner='ecv_s3_grant_writer'::regrole AND prosecdef AND proconfig=ARRAY['search_path=""']
       AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='325f872316c35321a81ba343321dfda9143074fa035b9f4132e7937fb6aa3db3')
 THEN RAISE EXCEPTION 'OWNER_PDF_SHARE_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_share_writer NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_share_writer TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;
GRANT USAGE ON SCHEMA extensions TO ecv_owner_share_writer;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification(),site_private.request_uid(),
  site_private.business_site_complete(uuid),site_private.business_qualified() TO ecv_owner_share_writer;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.owner_pdf_share_runtime(
 singleton boolean PRIMARY KEY CHECK(singleton),
 owner_enabled boolean NOT NULL DEFAULT false,
 reader_ready boolean NOT NULL DEFAULT false,
 min_minutes integer NOT NULL DEFAULT 1 CHECK(min_minutes>=1),
 max_minutes integer NOT NULL DEFAULT 129600 CHECK(max_minutes BETWEEN min_minutes AND 525600),
 active_limit integer NOT NULL DEFAULT 30 CHECK(active_limit BETWEEN 1 AND 200),
 total_limit integer NOT NULL DEFAULT 200 CHECK(total_limit BETWEEN active_limit AND 200)
);
INSERT INTO site_private.owner_pdf_share_runtime(singleton) VALUES(true);

ALTER TABLE site_private.s49_ready_files ADD CONSTRAINT owner_pdf_ready_version
 UNIQUE(site_id,asset_id,object_version,native_version);
CREATE TABLE site_private.owner_pdf_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL,
  owner_uid uuid NOT NULL,
  asset_id uuid NOT NULL,
  object_version uuid NOT NULL,
  native_version uuid NOT NULL,
  file_sha256 text NOT NULL CHECK(file_sha256~'^[0-9a-f]{64}$'),
  token_digest text NOT NULL UNIQUE CHECK(token_digest~'^[0-9a-f]{64}$'),
  memo text NOT NULL CHECK(char_length(memo)<=120 AND octet_length(memo)<=480 AND memo!~'[[:cntrl:]]'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
  revoked_at timestamptz CHECK(revoked_at>=created_at),
  FOREIGN KEY(site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT,
  FOREIGN KEY(site_id,asset_id,object_version,native_version)
    REFERENCES site_private.s49_ready_files(site_id,asset_id,object_version,native_version) ON DELETE RESTRICT,
  UNIQUE(site_id,id)
);
CREATE INDEX owner_pdf_shares_site_time ON site_private.owner_pdf_shares(site_id,created_at DESC);
CREATE TABLE site_private.owner_pdf_share_receipts (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL,
  share_id uuid,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  grant_id uuid NOT NULL,
  fingerprint text NOT NULL CHECK(fingerprint~'^[0-9a-f]{64}$'),
  action text NOT NULL CHECK(action IN ('create','revoke','abandon')),
  occurred_at timestamptz NOT NULL,
  changed boolean NOT NULL,
  CHECK((action='abandon')=(share_id IS NULL) AND (action<>'abandon' OR NOT changed)),
  PRIMARY KEY(site_id,request_id),
  FOREIGN KEY(site_id,share_id) REFERENCES site_private.owner_pdf_shares(site_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.owner_pdf_share_runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_pdf_share_runtime FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_pdf_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_pdf_shares FORCE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_pdf_share_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.owner_pdf_share_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.owner_pdf_share_runtime,site_private.owner_pdf_shares,site_private.owner_pdf_share_receipts
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT USAGE ON SCHEMA site_private,site_data,site_api TO ecv_owner_share_writer;
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_owner_share_writer;
GRANT SELECT,UPDATE(owner_enabled) ON site_private.owner_pdf_share_runtime TO ecv_owner_share_writer;
GRANT SELECT,INSERT ON site_private.owner_pdf_shares,site_private.owner_pdf_share_receipts TO ecv_owner_share_writer;
GRANT UPDATE(revoked_at) ON site_private.owner_pdf_shares TO ecv_owner_share_writer;
GRANT SELECT(id,owner_auth_user_id,status) ON site_data.sites TO ecv_owner_share_writer;
GRANT SELECT(id,auth_user_id,auth_session_id,revoked_at,expires_at,absolute_expires_at)
 ON site_private.business_session_grants TO ecv_owner_share_writer;
GRANT SELECT(site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
 ON site_private.s49_files TO ecv_owner_share_writer;
GRANT SELECT(site_id,asset_id,object_version,native_version) ON site_private.s49_ready_files TO ecv_owner_share_writer;

CREATE POLICY owner_pdf_share_config ON site_private.owner_pdf_share_runtime FOR SELECT TO ecv_owner_share_writer USING(singleton);
CREATE POLICY owner_pdf_share_config_lock ON site_private.owner_pdf_share_runtime FOR UPDATE TO ecv_owner_share_writer
 USING(singleton) WITH CHECK(false);
CREATE POLICY owner_pdf_share_site ON site_data.sites FOR SELECT TO ecv_owner_share_writer
 USING(owner_auth_user_id=(SELECT site_private.request_uid()) AND status='active');
CREATE POLICY owner_pdf_share_grant ON site_private.business_session_grants FOR SELECT TO ecv_owner_share_writer
 USING(auth_user_id=(SELECT site_private.request_uid()) AND site_private.business_qualified());
CREATE POLICY owner_pdf_share_files ON site_private.s49_files FOR SELECT TO ecv_owner_share_writer
 USING(kind IN ('pdf-zh','pdf-en') AND site_private.business_site_complete(site_id));
CREATE POLICY owner_pdf_share_ready ON site_private.s49_ready_files FOR SELECT TO ecv_owner_share_writer
 USING(site_private.business_site_complete(site_id));
CREATE POLICY owner_pdf_share_list ON site_private.owner_pdf_shares FOR SELECT TO ecv_owner_share_writer
 USING(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_pdf_share_add ON site_private.owner_pdf_shares FOR INSERT TO ecv_owner_share_writer
 WITH CHECK(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_pdf_share_revoke ON site_private.owner_pdf_shares FOR UPDATE TO ecv_owner_share_writer
 USING(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id) AND revoked_at IS NULL)
 WITH CHECK(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id) AND revoked_at IS NOT NULL);
CREATE POLICY owner_pdf_share_receipt_read ON site_private.owner_pdf_share_receipts FOR SELECT TO ecv_owner_share_writer
 USING(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE POLICY owner_pdf_share_receipt_add ON site_private.owner_pdf_share_receipts FOR INSERT TO ecv_owner_share_writer
 WITH CHECK(owner_uid=(SELECT site_private.request_uid()) AND site_private.business_site_complete(site_id));
CREATE TRIGGER owner_pdf_share_receipt_immutable BEFORE UPDATE OR DELETE ON site_private.owner_pdf_share_receipts
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER owner_pdf_share_receipt_no_truncate BEFORE TRUNCATE ON site_private.owner_pdf_share_receipts
 EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER owner_pdf_share_no_delete BEFORE DELETE ON site_private.owner_pdf_shares
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER owner_pdf_share_no_truncate BEFORE TRUNCATE ON site_private.owner_pdf_shares
 EXECUTE FUNCTION site_private.reject_mutation();
RESET ROLE;

SET LOCAL ROLE ecv_owner_share_writer;
CREATE FUNCTION site_private.owner_pdf_share_summary(s site_private.owner_pdf_shares) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET TimeZone='UTC' AS $fn$
  SELECT jsonb_build_object('shareId',s.id,'id',f.asset_id,'version',s.native_version,'name',f.display_name,
    'language',right(f.kind,2),'createdAt',to_char(s.created_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'expiresAt',to_char(s.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'revokedAt',to_char(s.revoked_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'memo',s.memo)
  FROM site_private.s49_files f WHERE (f.site_id,f.asset_id,f.object_version,f.sha256)=(s.site_id,s.asset_id,s.object_version,s.file_sha256);
$fn$;

CREATE FUNCTION site_api.owner_pdf_share(view_key text, command_raw text, fingerprint_arg text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $fn$
DECLARE
  actor record;
  command jsonb;
  cfg site_private.owner_pdf_share_runtime;
  target uuid;
  active_grant uuid;
  refreshed_actor record;
  f site_private.s49_files;
  prior site_private.owner_pdf_share_receipts;
  item site_private.owner_pdf_shares;
  selected_version uuid;
  request_key uuid;
  digest_arg text;
  expires timestamptz;
  now_at timestamptz;
  action_key text;
  effect boolean:=true;
  relative_minutes integer;
BEGIN
  IF session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
     OR view_key IS NULL OR view_key NOT IN ('list','submit','receipt','settle')
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT actor FROM site_private.lock_business_qualification();
  SELECT * INTO STRICT cfg FROM site_private.owner_pdf_share_runtime WHERE singleton FOR SHARE;
  IF NOT cfg.owner_enabled AND view_key<>'receipt' THEN RAISE EXCEPTION 'SHARE_DISABLED' USING ERRCODE='PT503'; END IF;
  SELECT id INTO target FROM site_data.sites WHERE owner_auth_user_id=actor.uid AND status='active';
  IF target IS NULL OR NOT site_private.business_site_complete(target) THEN RAISE insufficient_privilege; END IF;
  SELECT id INTO STRICT active_grant FROM site_private.business_session_grants
  WHERE (auth_user_id,auth_session_id)=(actor.uid,actor.sid) AND revoked_at IS NULL
    AND least(expires_at,absolute_expires_at)>clock_timestamp();
  IF view_key='list' THEN
    IF command_raw IS NOT NULL OR fingerprint_arg IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
    RETURN jsonb_build_object(
      'assets',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',file.asset_id,'version',r.native_version,
        'name',file.display_name,'language',right(file.kind,2)) ORDER BY file.asset_id),'[]'::jsonb)
        FROM site_private.s49_files file JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
        WHERE file.site_id=target),
      'shares',(SELECT coalesce(jsonb_agg(site_private.owner_pdf_share_summary(s) ORDER BY s.created_at DESC,s.id),'[]'::jsonb)
        FROM site_private.owner_pdf_shares s WHERE s.site_id=target));
  END IF;
  IF command_raw IS NULL OR octet_length(command_raw)>2048 OR fingerprint_arg IS NULL OR fingerprint_arg!~'^[0-9a-f]{64}$'
  THEN RAISE invalid_parameter_value; END IF;
  command:=command_raw::jsonb;
  IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR
     (view_key='submit' AND fingerprint_arg IS DISTINCT FROM encode(extensions.digest(convert_to(command_raw,'UTF8'),'sha256'),'hex'))
  THEN RAISE invalid_parameter_value; END IF;
  IF coalesce(command->>'key','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR
    (view_key IN ('receipt','settle') AND command-ARRAY['key']<>'{}'::jsonb)
  THEN RAISE invalid_parameter_value; END IF;
  request_key:=(command->>'key')::uuid;

  -- Site serialization makes quotas, receipt lookup and same-key replay
  -- deterministic even when the previous request is still committing.
  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-share:'||target::text,0));
  now_at:=clock_timestamp();
  SELECT * INTO STRICT refreshed_actor FROM site_private.lock_business_qualification();
  IF (refreshed_actor.uid,refreshed_actor.sid) IS DISTINCT FROM (actor.uid,actor.sid)
     OR NOT site_private.business_site_complete(target)
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO prior FROM site_private.owner_pdf_share_receipts p WHERE (p.site_id,p.request_id)=(target,request_key);
  IF FOUND THEN
    IF (prior.owner_uid,prior.owner_sid,prior.grant_id,prior.fingerprint) IS DISTINCT FROM (actor.uid,actor.sid,active_grant,fingerprint_arg)
    THEN RAISE EXCEPTION 'SHARE_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF prior.action='abandon' THEN RETURN jsonb_build_object('state','abandoned','key',request_key); END IF;
    SELECT * INTO STRICT item FROM site_private.owner_pdf_shares WHERE id=prior.share_id;
    RETURN jsonb_build_object('state','committed','key',request_key,'action',prior.action,'changed',prior.changed,
      'share',site_private.owner_pdf_share_summary(item));
  END IF;
  IF view_key='receipt' THEN RETURN jsonb_build_object('state','unknown','key',request_key); END IF;
  IF view_key='settle' THEN
    -- Fence a late original submit under the same site lock. A committed
    -- receipt above always wins. Abandoning never changes a share or audit.
    INSERT INTO site_private.owner_pdf_share_receipts VALUES(target,request_key,NULL,actor.uid,actor.sid,active_grant,
      fingerprint_arg,'abandon',now_at,false);
    RETURN jsonb_build_object('state','abandoned','key',request_key);
  END IF;
  action_key:=command->>'action';

  IF action_key='create' THEN
    IF NOT cfg.reader_ready THEN RAISE EXCEPTION 'SHARE_READER_CLOSED' USING ERRCODE='PT503'; END IF;
    IF NOT command ?& ARRAY['action','key','assetId','version','digest','expiry','memo']
       OR command-ARRAY['action','key','assetId','version','digest','expiry','memo']<>'{}'::jsonb
       OR jsonb_typeof(command->'memo') IS DISTINCT FROM 'string'
       OR jsonb_typeof(command->'expiry') IS DISTINCT FROM 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(command->'expiry'))<>1
    THEN RAISE invalid_parameter_value; END IF;
    selected_version:=(command->>'version')::uuid;
    digest_arg:=command->>'digest';
    IF digest_arg IS NULL OR digest_arg!~'^[0-9a-f]{64}$' OR command->>'memo' IS NULL THEN RAISE invalid_parameter_value; END IF;
    SELECT file.* INTO f FROM site_private.s49_files file JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
    WHERE (file.site_id,file.asset_id,r.native_version)=(target,(command->>'assetId')::uuid,selected_version)
      AND file.kind IN ('pdf-zh','pdf-en');
    IF NOT FOUND THEN RAISE EXCEPTION 'PDF_UNAVAILABLE' USING ERRCODE='PT404'; END IF;

    IF (command->'expiry')?'minutes' AND jsonb_typeof(command->'expiry'->'minutes')='number' THEN
      relative_minutes:=(command->'expiry'->>'minutes')::integer;
      IF relative_minutes NOT BETWEEN cfg.min_minutes AND cfg.max_minutes THEN RAISE invalid_parameter_value; END IF;
      expires:=now_at+make_interval(mins=>relative_minutes);
    ELSIF (command->'expiry'->>'at')~'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$' THEN
      expires:=(command->'expiry'->>'at')::timestamptz;
      IF expires<now_at+make_interval(mins=>cfg.min_minutes) OR expires>now_at+make_interval(mins=>cfg.max_minutes)
      THEN RAISE invalid_parameter_value; END IF;
    ELSE RAISE invalid_parameter_value;
    END IF;
    IF (SELECT count(*) FROM site_private.owner_pdf_shares s WHERE s.site_id=target)>=cfg.total_limit
       OR (SELECT count(*) FROM site_private.owner_pdf_shares s WHERE s.site_id=target AND s.revoked_at IS NULL AND s.expires_at>now_at)>=cfg.active_limit
    THEN RAISE EXCEPTION 'SHARE_LIMIT' USING ERRCODE='PT429'; END IF;
    INSERT INTO site_private.owner_pdf_shares(site_id,owner_uid,asset_id,object_version,native_version,file_sha256,token_digest,memo,created_at,expires_at)
      VALUES(target,actor.uid,f.asset_id,f.object_version,selected_version,f.sha256,digest_arg,command->>'memo',now_at,expires)
      RETURNING * INTO item;
  ELSIF action_key='revoke' THEN
    IF NOT command ? 'shareId' OR command-ARRAY['action','key','shareId']<>'{}'::jsonb THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO item FROM site_private.owner_pdf_shares s WHERE (s.site_id,s.id)=(target,(command->>'shareId')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION 'SHARE_UNAVAILABLE' USING ERRCODE='PT404'; END IF;
    effect:=item.revoked_at IS NULL AND item.expires_at>now_at;
    IF effect THEN UPDATE site_private.owner_pdf_shares s SET revoked_at=now_at WHERE s.id=item.id RETURNING * INTO item; END IF;
  ELSE RAISE invalid_parameter_value;
  END IF;
  IF NOT site_private.business_qualified() OR NOT site_private.business_site_complete(target) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO site_private.owner_pdf_share_receipts VALUES(target,request_key,item.id,actor.uid,actor.sid,active_grant,fingerprint_arg,action_key,now_at,effect);
  RETURN jsonb_build_object('state','committed','key',request_key,'action',action_key,'changed',effect,
    'share',site_private.owner_pdf_share_summary(item));
EXCEPTION
 WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
 WHEN unique_violation THEN RAISE EXCEPTION 'SHARE_CONFLICT' USING ERRCODE='PT409';
END;
$fn$;

REVOKE ALL ON FUNCTION site_private.owner_pdf_share_summary(site_private.owner_pdf_shares),
  site_api.owner_pdf_share(text,text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
DO $closed$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.owner_pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_ready)
    OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       WHERE p.oid='site_api.owner_pdf_share(text,text,text)'::regprocedure AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'OWNER_PDF_SHARE_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
RESET ROLE;

SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_owner_share_writer;
RESET ROLE;
REVOKE ecv_owner_share_writer,ecv_s3_owner,ecv_s3_grant_writer,ecv_s3_authz_reader FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
