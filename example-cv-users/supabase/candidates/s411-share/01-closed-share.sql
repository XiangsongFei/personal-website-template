-- Candidate only. Requires the isolated S4.9 native stack and S4.11 history.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user
     OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses')<>'' OR current_setting('server_version_num')::integer/10000<>17
     OR current_setting('ecv.pdf_share_target',true) IS DISTINCT FROM 's411-share-local-candidate'
     OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
     OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
     OR to_regprocedure('site_private.s49_live_auth_session(uuid,uuid)') IS NULL
  THEN RAISE insufficient_privilege; END IF;
END;
$guard$;

CREATE ROLE ecv_pdf_share_executor NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE ecv_pdf_share_reader_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;

CREATE TABLE site_private.pdf_share_runtime (
  singleton boolean PRIMARY KEY CHECK (singleton),
  owner_enabled boolean NOT NULL DEFAULT false,
  reader_enabled boolean NOT NULL DEFAULT false,
  min_minutes integer NOT NULL DEFAULT 1 CHECK (min_minutes>=1),
  max_minutes integer NOT NULL DEFAULT 129600 CHECK (max_minutes BETWEEN min_minutes AND 525600),
  active_limit integer NOT NULL DEFAULT 30 CHECK (active_limit BETWEEN 1 AND 200),
  total_limit integer NOT NULL DEFAULT 200 CHECK (total_limit BETWEEN active_limit AND 200),
  reader_uid uuid,
  reader_sid uuid,
  CHECK (NOT reader_enabled OR (reader_uid IS NOT NULL AND reader_sid IS NOT NULL))
);
INSERT INTO site_private.pdf_share_runtime(singleton) VALUES(true);

CREATE TABLE site_private.pdf_share_grants (
  site_id uuid NOT NULL,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  grant_id uuid NOT NULL REFERENCES site_private.business_session_grants(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at>granted_at AND expires_at<=granted_at+interval '30 minutes'),
  revoked_at timestamptz,
  PRIMARY KEY(site_id,owner_sid,grant_id),
  FOREIGN KEY(site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);

ALTER TABLE site_private.s49_ready_files ADD CONSTRAINT s49_share_ready_version UNIQUE(site_id,asset_id,object_version,native_version);
CREATE TABLE site_private.pdf_shares (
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
CREATE INDEX pdf_shares_site_time ON site_private.pdf_shares(site_id,created_at DESC);
CREATE TABLE site_private.pdf_share_receipts (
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
  FOREIGN KEY(site_id,share_id) REFERENCES site_private.pdf_shares(site_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
CREATE TABLE site_private.pdf_share_read_leases (
  trace_id uuid PRIMARY KEY,
  share_id uuid NOT NULL REFERENCES site_private.pdf_shares(id) ON DELETE RESTRICT,
  reader_uid uuid NOT NULL,
  reader_sid uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX pdf_share_lease_expiry ON site_private.pdf_share_read_leases(expires_at);

DO $acl$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['pdf_share_runtime','pdf_share_grants','pdf_shares','pdf_share_receipts','pdf_share_read_leases'] LOOP
    EXECUTE format('ALTER TABLE site_private.%I OWNER TO ecv_s3_owner',name);
    EXECUTE format('ALTER TABLE site_private.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE site_private.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON site_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role',name);
    EXECUTE format('GRANT SELECT ON site_private.%I TO ecv_pdf_share_executor',name);
    EXECUTE format('CREATE POLICY pdf_share_executor_read ON site_private.%I FOR SELECT TO ecv_pdf_share_executor USING (true)',name);
  END LOOP;
END;
$acl$;

GRANT USAGE ON SCHEMA site_private,site_data,extensions TO ecv_pdf_share_executor;
GRANT EXECUTE ON FUNCTION extensions.digest(bytea,text) TO ecv_pdf_share_executor;
GRANT EXECUTE ON FUNCTION site_private.lock_business_qualification(),site_private.business_site_complete(uuid),
  site_private.s410_exact_parent_grant(uuid,uuid,uuid),site_private.s49_live_auth_session(uuid,uuid) TO ecv_pdf_share_executor;
GRANT SELECT ON site_private.s49_files,site_private.s49_ready_files TO ecv_pdf_share_executor;
CREATE POLICY pdf_share_file_read ON site_private.s49_files FOR SELECT TO ecv_pdf_share_executor USING (kind IN ('pdf-zh','pdf-en'));
CREATE POLICY pdf_share_ready_read ON site_private.s49_ready_files FOR SELECT TO ecv_pdf_share_executor USING (true);
GRANT INSERT ON site_private.pdf_shares,site_private.pdf_share_receipts,site_private.pdf_share_read_leases TO ecv_pdf_share_executor;
GRANT UPDATE(revoked_at) ON site_private.pdf_shares,site_private.pdf_share_grants TO ecv_pdf_share_executor;
GRANT UPDATE(owner_enabled) ON site_private.pdf_share_runtime TO ecv_pdf_share_executor;
GRANT DELETE ON site_private.pdf_share_read_leases TO ecv_pdf_share_executor;
CREATE POLICY pdf_share_config_lock ON site_private.pdf_share_runtime FOR UPDATE TO ecv_pdf_share_executor USING (singleton) WITH CHECK (false);
CREATE POLICY pdf_share_grant_lock ON site_private.pdf_share_grants FOR UPDATE TO ecv_pdf_share_executor USING (true) WITH CHECK (false);

CREATE POLICY pdf_share_owner_insert ON site_private.pdf_shares FOR INSERT TO ecv_pdf_share_executor
  WITH CHECK(session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');
CREATE POLICY pdf_share_owner_revoke ON site_private.pdf_shares FOR UPDATE TO ecv_pdf_share_executor
  USING (session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated')
  WITH CHECK (revoked_at IS NOT NULL);
CREATE POLICY pdf_share_owner_receipt ON site_private.pdf_share_receipts FOR INSERT TO ecv_pdf_share_executor
  WITH CHECK(session_user='ecv_s3_internal_api_login' AND current_setting('role',true)='authenticated');
CREATE POLICY pdf_share_reader_lease_insert ON site_private.pdf_share_read_leases FOR INSERT TO ecv_pdf_share_executor
  WITH CHECK(session_user='ecv_pdf_share_reader_login');
CREATE POLICY pdf_share_reader_lease_expired ON site_private.pdf_share_read_leases FOR DELETE TO ecv_pdf_share_executor
  USING(session_user='ecv_pdf_share_reader_login' AND expires_at<=clock_timestamp());

-- Administrative candidates are inaccessible through browser roles. The
-- disposable operator must explicitly provision the reader and the Owner RPC.
GRANT CREATE ON SCHEMA site_private,site_api TO ecv_pdf_share_executor;
-- Separate from owner-session verification. The exact tuple comes only from
-- the closed runtime row. A caller cannot use this as an Auth directory.
CREATE FUNCTION site_private.pdf_share_reader_session(actor_uid uuid,actor_sid uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
    AND ((session_user='ecv_pdf_share_reader_login' AND current_setting('role',true)='none')
      OR (session_user='supabase_storage_admin' AND current_setting('role',true)='authenticated'))
    AND EXISTS(SELECT FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
      WHERE (s.id,s.user_id)=(actor_sid,actor_uid) AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
      AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()));
$fn$;
ALTER FUNCTION site_private.pdf_share_reader_session(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION site_private.pdf_share_reader_session(uuid,uuid) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.pdf_share_reader_session(uuid,uuid) TO ecv_pdf_share_executor;
CREATE FUNCTION site_private.pdf_share_summary(s site_private.pdf_shares) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET TimeZone='UTC' AS $fn$
  SELECT jsonb_build_object('shareId',s.id,'id',f.asset_id,'version',s.native_version,'name',f.display_name,
    'language',right(f.kind,2),'createdAt',to_char(s.created_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'expiresAt',to_char(s.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'revokedAt',to_char(s.revoked_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'memo',s.memo)
  FROM site_private.s49_files f WHERE (f.site_id,f.asset_id,f.object_version,f.sha256)=(s.site_id,s.asset_id,s.object_version,s.file_sha256);
$fn$;

CREATE FUNCTION site_api.s411_share_owner(view_key text, command_raw text, fingerprint_arg text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $fn$
DECLARE
  actor record;
  command jsonb;
  cfg site_private.pdf_share_runtime;
  g site_private.pdf_share_grants;
  f site_private.s49_files;
  prior site_private.pdf_share_receipts;
  item site_private.pdf_shares;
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
  SELECT * INTO STRICT cfg FROM site_private.pdf_share_runtime WHERE singleton FOR SHARE;
  IF NOT cfg.owner_enabled THEN RAISE EXCEPTION 'SHARE_DISABLED' USING ERRCODE='PT503'; END IF;
  SELECT * INTO STRICT g FROM site_private.pdf_share_grants candidate
  WHERE (candidate.owner_uid,candidate.owner_sid)=(actor.uid,actor.sid) AND candidate.revoked_at IS NULL
    AND candidate.granted_at<=clock_timestamp() AND candidate.expires_at>clock_timestamp()
    AND site_private.s410_exact_parent_grant(candidate.grant_id,actor.uid,actor.sid)
    AND site_private.business_site_complete(candidate.site_id)
    AND site_private.s49_live_auth_session(actor.uid,actor.sid)
  FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF view_key='list' THEN
    RETURN jsonb_build_object(
      'assets',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',file.asset_id,'version',r.native_version,
        'name',file.display_name,'language',right(file.kind,2)) ORDER BY file.asset_id),'[]'::jsonb)
        FROM site_private.s49_files file JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
        WHERE file.site_id=g.site_id),
      'shares',(SELECT coalesce(jsonb_agg(site_private.pdf_share_summary(s) ORDER BY s.created_at DESC,s.id),'[]'::jsonb)
        FROM site_private.pdf_shares s WHERE s.site_id=g.site_id));
  END IF;
  IF command_raw IS NULL OR octet_length(command_raw)>2048 OR fingerprint_arg IS NULL OR fingerprint_arg!~'^[0-9a-f]{64}$'
  THEN RAISE invalid_parameter_value; END IF;
  command:=command_raw::jsonb;
  IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR
     (view_key='submit' AND fingerprint_arg IS DISTINCT FROM encode(extensions.digest(convert_to(command_raw,'UTF8'),'sha256'),'hex'))
  THEN RAISE invalid_parameter_value; END IF;
  request_key:=(command->>'key')::uuid;
  IF request_key IS NULL THEN RAISE invalid_parameter_value; END IF;

  -- Site serialization makes quotas, receipt lookup and same-key replay
  -- deterministic even when the previous request is still committing.
  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-share:'||g.site_id::text,0));
  now_at:=clock_timestamp();
  IF g.expires_at<=now_at OR NOT site_private.s410_exact_parent_grant(g.grant_id,actor.uid,actor.sid)
     OR NOT site_private.s49_live_auth_session(actor.uid,actor.sid)
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO prior FROM site_private.pdf_share_receipts p WHERE (p.site_id,p.request_id)=(g.site_id,request_key);
  IF FOUND THEN
    IF (prior.owner_uid,prior.owner_sid,prior.grant_id,prior.fingerprint) IS DISTINCT FROM (actor.uid,actor.sid,g.grant_id,fingerprint_arg)
    THEN RAISE EXCEPTION 'SHARE_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF prior.action='abandon' THEN RETURN jsonb_build_object('state','abandoned','key',request_key); END IF;
    SELECT * INTO STRICT item FROM site_private.pdf_shares WHERE id=prior.share_id;
    RETURN jsonb_build_object('state','committed','key',request_key,'action',prior.action,'changed',prior.changed,
      'share',site_private.pdf_share_summary(item));
  END IF;
  IF view_key='receipt' THEN RETURN jsonb_build_object('state','unknown','key',request_key); END IF;
  IF view_key='settle' THEN
    -- Fence a late original submit under the same site lock. A committed
    -- receipt above always wins. Abandoning never changes a share or audit.
    INSERT INTO site_private.pdf_share_receipts VALUES(g.site_id,request_key,NULL,actor.uid,actor.sid,g.grant_id,
      fingerprint_arg,'abandon',now_at,false);
    RETURN jsonb_build_object('state','abandoned','key',request_key);
  END IF;
  action_key:=command->>'action';

  IF action_key='create' THEN
    selected_version:=(command->>'version')::uuid;
    digest_arg:=command->>'digest';
    IF digest_arg IS NULL OR digest_arg!~'^[0-9a-f]{64}$' OR command->>'memo' IS NULL THEN RAISE invalid_parameter_value; END IF;
    SELECT file.* INTO f FROM site_private.s49_files file JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
    WHERE (file.site_id,file.asset_id,r.native_version)=(g.site_id,(command->>'assetId')::uuid,selected_version)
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
    IF (SELECT count(*) FROM site_private.pdf_shares s WHERE s.site_id=g.site_id)>=cfg.total_limit
       OR (SELECT count(*) FROM site_private.pdf_shares s WHERE s.site_id=g.site_id AND s.revoked_at IS NULL AND s.expires_at>now_at)>=cfg.active_limit
    THEN RAISE EXCEPTION 'SHARE_LIMIT' USING ERRCODE='PT429'; END IF;
    INSERT INTO site_private.pdf_shares(site_id,owner_uid,asset_id,object_version,native_version,file_sha256,token_digest,memo,created_at,expires_at)
      VALUES(g.site_id,actor.uid,f.asset_id,f.object_version,selected_version,f.sha256,digest_arg,command->>'memo',now_at,expires)
      RETURNING * INTO item;
  ELSIF action_key='revoke' THEN
    SELECT * INTO item FROM site_private.pdf_shares s WHERE (s.site_id,s.id)=(g.site_id,(command->>'shareId')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION 'SHARE_UNAVAILABLE' USING ERRCODE='PT404'; END IF;
    effect:=item.revoked_at IS NULL AND item.expires_at>now_at;
    IF effect THEN UPDATE site_private.pdf_shares s SET revoked_at=now_at WHERE s.id=item.id RETURNING * INTO item; END IF;
  ELSE RAISE invalid_parameter_value;
  END IF;
  INSERT INTO site_private.pdf_share_receipts VALUES(g.site_id,request_key,item.id,actor.uid,actor.sid,g.grant_id,fingerprint_arg,action_key,now_at,effect);
  RETURN jsonb_build_object('state','committed','key',request_key,'action',action_key,'changed',effect,
    'share',site_private.pdf_share_summary(item));
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE insufficient_privilege;
END;
$fn$;

CREATE FUNCTION site_private.pdf_share_resolve(digest_arg text, trace_key uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $fn$
DECLARE cfg site_private.pdf_share_runtime; item site_private.pdf_shares; f site_private.s49_files; live_until timestamptz;
BEGIN
  IF session_user<>'ecv_pdf_share_reader_login' OR current_setting('role',true) IS DISTINCT FROM 'none' OR digest_arg IS NULL OR digest_arg!~'^[0-9a-f]{64}$'
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT cfg FROM site_private.pdf_share_runtime WHERE singleton;
  IF NOT cfg.reader_enabled OR NOT site_private.pdf_share_reader_session(cfg.reader_uid,cfg.reader_sid)
  THEN RETURN NULL; END IF;
  SELECT * INTO item FROM site_private.pdf_shares s WHERE s.token_digest=digest_arg;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF item.revoked_at IS NOT NULL OR item.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','ended'); END IF;
  SELECT file.* INTO f FROM site_private.s49_files file JOIN site_private.s49_ready_files r USING(site_id,asset_id,object_version)
  WHERE (file.site_id,file.asset_id,file.object_version,r.native_version,file.sha256)=
    (item.site_id,item.asset_id,item.object_version,item.native_version,item.file_sha256) AND file.kind IN ('pdf-zh','pdf-en');
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF trace_key IS NOT NULL THEN
    DELETE FROM site_private.pdf_share_read_leases WHERE expires_at<=clock_timestamp();
    live_until:=least(item.expires_at,clock_timestamp()+interval '30 seconds');
    INSERT INTO site_private.pdf_share_read_leases VALUES(trace_key,item.id,cfg.reader_uid,cfg.reader_sid,live_until);
  END IF;
  RETURN jsonb_build_object('state','ready','shareId',item.id,'id',f.asset_id,'siteId',item.site_id,'name',f.display_name,
    'objectVersion',f.object_version,'nativeVersion',item.native_version,'sha256',f.sha256,'size',f.byte_size,
    'kind',f.kind,'uid',cfg.reader_uid,'sid',cfg.reader_sid,
    'expiresAt',to_char(item.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END;
$fn$;

ALTER FUNCTION site_private.pdf_share_summary(site_private.pdf_shares) OWNER TO ecv_pdf_share_executor;
ALTER FUNCTION site_private.pdf_share_resolve(text,uuid) OWNER TO ecv_pdf_share_executor;
ALTER FUNCTION site_api.s411_share_owner(text,text,text) OWNER TO ecv_pdf_share_executor;
REVOKE ALL ON FUNCTION site_private.pdf_share_summary(site_private.pdf_shares),site_private.pdf_share_resolve(text,uuid),
  site_api.s411_share_owner(text,text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
REVOKE CREATE ON SCHEMA site_private,site_api FROM ecv_pdf_share_executor;
COMMIT;
