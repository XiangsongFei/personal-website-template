-- Reviewed file objects only. Account admission, existing schemas and secrets remain outside these changes.
CREATE SCHEMA cv_v41_files;
REVOKE ALL ON SCHEMA cv_v41_files FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api;
GRANT CREATE ON SCHEMA cv_v41_files TO ecv_product_writer;
GRANT USAGE ON SCHEMA cv_v41_files TO ecv_product_writer,ecv_product_request;
REVOKE ALL ON SCHEMA cv_v41_files FROM PUBLIC;
CREATE TABLE cv_v41_files.runtime (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO cv_v41_files.runtime(singleton) VALUES(true);
ALTER TABLE cv_v41_files.runtime ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_v41_files.runtime FORCE ROW LEVEL SECURITY;
GRANT SELECT ON cv_v41_files.runtime TO ecv_product_writer;
CREATE POLICY runtime_read ON cv_v41_files.runtime FOR SELECT TO ecv_product_writer USING(singleton);

CREATE TABLE cv_v41_files.assets (
 owner_id uuid NOT NULL, site_id uuid NOT NULL, sid uuid NOT NULL, request_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(), object_version uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('image','avatar','pdf-zh','pdf-en')),
 name text NOT NULL CHECK(octet_length(name) BETWEEN 1 AND 240),
 size integer NOT NULL CHECK(size BETWEEN 1 AND CASE WHEN kind IN ('image','avatar') THEN 65536 ELSE 5242880 END),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 native_version uuid, ready_at timestamptz,
 PRIMARY KEY(owner_id,request_id),
 UNIQUE (id), UNIQUE(object_version),
 FOREIGN KEY(owner_id, site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id),
 CHECK ((native_version IS NULL) = (ready_at IS NULL))
);
ALTER TABLE cv_v41_files.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_v41_files.assets FORCE ROW LEVEL SECURITY;
GRANT SELECT ON cv_v41_files.assets TO ecv_product_writer;
CREATE POLICY own_assets ON cv_v41_files.assets TO ecv_product_writer
 USING(owner_id=(SELECT cv_product_private.actor(false)))
 WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)));

CREATE TABLE cv_v41_files.slot_versions(
 owner_id uuid NOT NULL, site_id uuid NOT NULL, rev bigint NOT NULL CHECK(rev BETWEEN 1 AND 9007199254740991),
 actor_sid uuid NOT NULL, request_id uuid NOT NULL, slot text NOT NULL, wanted_asset uuid,
 basis bigint NOT NULL CHECK(basis=rev-1), files jsonb NOT NULL CHECK(jsonb_typeof(files)='object'),
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,site_id,rev), UNIQUE(owner_id,request_id),
 FOREIGN KEY(owner_id,site_id) REFERENCES cv_product_private.workspaces(owner_id,site_id)
);
ALTER TABLE cv_v41_files.slot_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_v41_files.slot_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON cv_v41_files.slot_versions FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request;
GRANT SELECT,INSERT ON cv_v41_files.slot_versions TO ecv_product_writer;
CREATE POLICY own_slot_versions ON cv_v41_files.slot_versions TO ecv_product_writer
 USING (owner_id=(SELECT cv_product_private.actor(false)))
 WITH CHECK (owner_id=(SELECT cv_product_private.actor(false)));

CREATE FUNCTION cv_v41_files.owner_slots(operation text,args jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE u uuid:=cv_product_private.actor(); s uuid; w uuid; k text; label text; p uuid; req uuid; wanted uuid; b bigint;
 current_rev bigint; prior cv_v41_files.slot_versions%ROWTYPE; active_projects jsonb; state jsonb; projected jsonb;
 a cv_v41_files.assets%ROWTYPE;
BEGIN
 s:=(current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid;
 IF u IS NULL OR s IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT site_id INTO STRICT w FROM cv_product_private.workspaces WHERE owner_id=u;
 IF jsonb_typeof(args) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
 IF operation='status' AND args='{}'::jsonb THEN
   RETURN jsonb_build_object('enabled',EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled));
 END IF;
 IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled) THEN RAISE SQLSTATE 'PT503'; END IF;
 -- Serialize with V41 section saves and other slot updates, so project eligibility cannot change mid-commit.
 PERFORM pg_advisory_xact_lock(3304,pg_catalog.hashtext(u::text));
 IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled) THEN RAISE SQLSTATE 'PT503'; END IF;

 IF operation='receipt' AND args ? 'requestId' AND (SELECT count(*) FROM jsonb_object_keys(args))=1 THEN
   req:=(args->>'requestId')::uuid;
   IF req IS NULL THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO prior FROM cv_v41_files.slot_versions WHERE owner_id=u AND site_id=w AND actor_sid=s AND request_id=req;
   IF NOT FOUND THEN RETURN jsonb_build_object('requestId',req,'state','unknown'); END IF;
   RETURN jsonb_build_object('requestId',req,'state','ready','revision',prior.rev);
 END IF;

 IF operation='history' AND args ? 'revision' AND (SELECT count(*) FROM jsonb_object_keys(args))=1 THEN
   b:=(args->>'revision')::bigint;
   IF b IS NULL OR b<1 OR b>9007199254740991 THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO prior FROM cv_v41_files.slot_versions WHERE owner_id=u AND site_id=w AND rev=b;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404'; END IF;
   RETURN jsonb_build_object('siteId',w,'revision',prior.rev,'files',
      (SELECT coalesce(jsonb_agg(value ORDER BY key),'[]'::jsonb) FROM jsonb_each(prior.files)));
 END IF;

 SELECT coalesce(jsonb_agg(x->>'id' ORDER BY x->>'id'),'[]'::jsonb) INTO active_projects
 FROM jsonb_array_elements(coalesce((SELECT content->'entries' FROM cv_product_private.revisions
    WHERE owner_id=u AND site_id=w AND section='projects' ORDER BY rev DESC LIMIT 1),'[]'::jsonb)) x;
 SELECT * INTO prior FROM cv_v41_files.slot_versions WHERE owner_id=u AND site_id=w ORDER BY rev DESC LIMIT 1;
 current_rev:=coalesce(prior.rev,0);
 state:=coalesce(prior.files,'{}'::jsonb);
 -- Orphaned project slots must never appear current; old historical snapshots remain immutable.
 SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO state FROM jsonb_each(state)
 WHERE left(key,8)<>'project:' OR active_projects ? substr(key,9);

 IF operation='catalog' AND args='{}'::jsonb THEN
   SELECT coalesce(jsonb_object_agg(key,value->>'assetId'),'{}'::jsonb) INTO projected FROM jsonb_each(state);
   IF jsonb_array_length(active_projects)>128 THEN RAISE SQLSTATE 'PT503'; END IF;
   RETURN jsonb_build_object('siteId',w,'revision',current_rev,'references',projected,'projectIds',active_projects,
     'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false),
     'files',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind,'size',size,'sha256',digest,
      'state','ready') ORDER BY ready_at,id) FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND native_version IS NOT NULL),'[]'::jsonb));
 END IF;
 IF operation<>'reference' OR NOT(args ?& ARRAY['requestId','expectedRevision','slot','assetId'])
    OR (SELECT count(*) FROM jsonb_object_keys(args))<>4 THEN RAISE invalid_parameter_value; END IF;
 req:=(args->>'requestId')::uuid; b:=(args->>'expectedRevision')::bigint; label:=args->>'slot'; wanted:=(args->>'assetId')::uuid;
 IF req IS NULL OR b IS NULL OR b<0 OR b>=9007199254740991 OR jsonb_typeof(args->'expectedRevision') IS DISTINCT FROM 'number'
    OR label IS NULL OR jsonb_typeof(args->'assetId') NOT IN ('null','string') THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO prior FROM cv_v41_files.slot_versions WHERE owner_id=u AND site_id=w AND request_id=req;
 IF FOUND THEN
   IF (prior.actor_sid,prior.basis,prior.slot,prior.wanted_asset) IS DISTINCT FROM (s,b,label,wanted)
   THEN RAISE SQLSTATE 'PT409'; END IF;
   RETURN jsonb_build_object('requestId',req,'state','ready','revision',prior.rev);
 END IF;
 IF EXISTS(SELECT FROM cv_v41_files.assets WHERE owner_id=u AND request_id=req) THEN RAISE SQLSTATE 'PT409'; END IF;
 IF b<>current_rev THEN RAISE SQLSTATE 'PT409'; END IF;
 IF label IN ('avatar','pdf-en','pdf-zh') THEN k:=label;
 ELSIF label ~ '^project:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
   p:=substr(label,9)::uuid;
   IF NOT(active_projects ? p::text) THEN RAISE SQLSTATE 'PT404'; END IF;
   k:='image';
 ELSE RAISE invalid_parameter_value; END IF;
 IF wanted IS NULL THEN state:=state-label;
 ELSE
   SELECT * INTO a FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND id=wanted AND kind=k AND native_version IS NOT NULL;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404'; END IF;
   state:=state||jsonb_build_object(label,jsonb_build_object('slot',label,'assetId',a.id,'objectVersion',a.object_version,
     'nativeVersion',a.native_version,'sha256',a.digest,'size',a.size,'kind',a.kind,'displayName',a.name));
 END IF;
 INSERT INTO cv_v41_files.slot_versions(owner_id,site_id,rev,actor_sid,request_id,slot,wanted_asset,basis,files)
 VALUES(u,w,b+1,s,req,label,wanted,b,state);
 RETURN jsonb_build_object('requestId',req,'state','ready','revision',b+1);
END $fn$;
ALTER FUNCTION cv_v41_files.owner_slots(text,jsonb) OWNER TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
REVOKE ALL ON FUNCTION cv_v41_files.owner_slots(text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_request;
GRANT EXECUTE ON FUNCTION cv_v41_files.owner_slots(text,jsonb) TO ecv_product_request;
RESET ROLE;
GRANT INSERT(owner_id,site_id,sid,request_id,kind,name,size,digest,fingerprint) ON cv_v41_files.assets TO ecv_product_writer;
ALTER TABLE cv_v41_files.assets ADD COLUMN r2_claimed boolean NOT NULL DEFAULT false;
CREATE FUNCTION cv_v41_files.owner_files(operation text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE u uuid:=cv_product_private.actor(); w uuid; s uuid;
 a cv_v41_files.assets%ROWTYPE; request_key uuid; asset_key uuid;
 k text; label text; d text; fp text; bytes integer; row_count bigint; active boolean;
BEGIN
 s:=(current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid;
 IF u IS NULL OR s IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT site_id INTO w FROM cv_product_private.workspaces WHERE owner_id=u;
 IF w IS NULL THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(args) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
 IF operation='status' AND args='{}'::jsonb THEN
  SELECT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled) INTO active;
  RETURN jsonb_build_object('siteId',w,'png',active,'pdf',active);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM cv_v41_files.runtime WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'FILES_CLOSED' USING ERRCODE='PT503'; END IF;

 IF ((operation='content' AND args ?& ARRAY['assetId','nativeVersion','objectVersion','sha256']
        AND (SELECT count(*) FROM jsonb_object_keys(args))=4) OR
        (operation='resolve' AND args ?& ARRAY['assetId','sha256']
        AND (SELECT count(*) FROM jsonb_object_keys(args))=2)) THEN
  asset_key:=(args->>'assetId')::uuid;
  SELECT * INTO a FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND id=asset_key
     AND native_version IS NOT NULL AND r2_claimed AND (operation='resolve' OR
       (native_version=(args->>'nativeVersion')::uuid AND object_version=(args->>'objectVersion')::uuid))
     AND digest=args->>'sha256';
  IF NOT FOUND THEN RAISE EXCEPTION 'FILE_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
  RETURN jsonb_build_object('version',2,'backend','r2','uid',u,'sessionId',s,'siteId',w,'assetId',a.id,'kind',a.kind,
    'size',a.size,'sha256',a.digest,'nativeVersion',a.native_version,'objectVersion',a.object_version);
 ELSIF operation='receipt' AND args ? 'requestId' AND (SELECT count(*) FROM jsonb_object_keys(args))=1 THEN
  request_key:=(args->>'requestId')::uuid;
  IF request_key IS NULL THEN RAISE invalid_parameter_value; END IF;
  SELECT * INTO a FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND sid=s AND request_id=request_key;
  IF NOT FOUND THEN RETURN jsonb_build_object('requestId',request_key,'state','unknown'); END IF;
  RETURN jsonb_build_object('requestId',request_key,'assetId',a.id,
    'state',CASE WHEN a.native_version IS NULL THEN 'pending' ELSE 'ready' END);
 ELSIF operation='reconcile' AND args ? 'requestId' AND (SELECT count(*) FROM jsonb_object_keys(args))=1 THEN
  request_key:=(args->>'requestId')::uuid;
  IF request_key IS NULL THEN RAISE invalid_parameter_value; END IF;
  SELECT * INTO a FROM cv_v41_files.assets
   WHERE owner_id=u AND site_id=w AND sid=s AND request_id=request_key;
  IF NOT FOUND THEN
   RETURN jsonb_build_object('receipt',jsonb_build_object('requestId',request_key,'state','unknown'));
  END IF;
  IF a.native_version IS NOT NULL OR NOT a.r2_claimed THEN
   RETURN jsonb_build_object('receipt',jsonb_build_object('requestId',request_key,'assetId',a.id,
     'state',CASE WHEN a.native_version IS NULL THEN 'pending' ELSE 'ready' END));
  END IF;
  RETURN jsonb_build_object('claim',jsonb_build_object('id',a.id,'requestId',a.request_id,
    'siteId',a.site_id,'objectVersion',a.object_version,'kind',a.kind,'size',a.size,'sha256',a.digest));
 ELSIF operation='prepare' AND args ?& ARRAY['requestId','kind','name','size','digest','fingerprint']
       AND (SELECT count(*) FROM jsonb_object_keys(args))=6 THEN
  request_key:=(args->>'requestId')::uuid; k:=args->>'kind'; label:=args->>'name';
  d:=args->>'digest'; fp:=args->>'fingerprint'; bytes:=(args->>'size')::integer;
  IF request_key IS NULL OR k IS NULL OR k NOT IN ('image','avatar','pdf-zh','pdf-en') OR
     label IS NULL OR label<>normalize(btrim(label),NFC) OR label IN ('.','..') OR octet_length(label) NOT BETWEEN 1 AND 240
     OR label ~ '[[:cntrl:]/]' OR strpos(label,chr(92))>0 OR label ~ U&'[\202A-\202E\2066-\2069]'
     OR coalesce(d,'') !~ '^[0-9a-f]{64}$' OR coalesce(fp,'') !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(args->'size') IS DISTINCT FROM 'number' OR bytes IS NULL
     OR bytes < 1 OR bytes > (CASE WHEN k IN ('image','avatar') THEN 65536 ELSE 5242880 END)
  THEN RAISE invalid_parameter_value; END IF;
  PERFORM pg_advisory_xact_lock(3304,pg_catalog.hashtext(u::text));
  -- A closure made while this request waited must still stop new claims.
  IF NOT EXISTS (SELECT 1 FROM cv_v41_files.runtime WHERE singleton AND enabled)
    THEN RAISE EXCEPTION 'FILES_CLOSED' USING ERRCODE='PT503'; END IF;
  IF EXISTS(SELECT FROM cv_v41_files.slot_versions WHERE owner_id=u AND request_id=request_key)
  THEN RAISE SQLSTATE 'PT409'; END IF;
  SELECT * INTO a FROM cv_v41_files.assets WHERE owner_id=u AND request_id=request_key;
  IF FOUND THEN
   IF (a.site_id,a.sid,a.kind,a.name,a.size,a.digest,a.fingerprint) IS DISTINCT FROM (w,s,k,label,bytes,d,fp)
      THEN RAISE EXCEPTION 'FILE_REQUEST_CONFLICT' USING ERRCODE='PT409'; END IF;
   RETURN jsonb_build_object('receipt',jsonb_build_object('requestId',request_key,'assetId',a.id,
     'state',CASE WHEN a.native_version IS NULL THEN 'pending' ELSE 'ready' END));
  END IF;
  SELECT count(*) INTO row_count FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w;
  IF row_count>=64 THEN RAISE EXCEPTION 'FILE_LIMIT' USING ERRCODE='PT409'; END IF;
  INSERT INTO cv_v41_files.assets(owner_id,site_id,sid,request_id,kind,name,size,digest,fingerprint)
   VALUES(u,w,s,request_key,k,label,bytes,d,fp) RETURNING * INTO a;
  RETURN jsonb_build_object('claim',jsonb_build_object('requestId',request_key,'id',a.id,'siteId',w,'kind',k,
    'size',bytes,'sha256',d,'objectVersion',a.object_version));
 END IF;
 RAISE invalid_parameter_value;
END $fn$;
ALTER FUNCTION cv_v41_files.owner_files(text,jsonb) OWNER TO ecv_product_writer;
SET LOCAL ROLE ecv_product_writer;
REVOKE ALL ON FUNCTION cv_v41_files.owner_files(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION cv_v41_files.owner_files(text,jsonb) FROM anon,authenticated,authenticator,service_role,ecv_product_api;
GRANT EXECUTE ON FUNCTION cv_v41_files.owner_files(text,jsonb) TO ecv_product_request;
RESET ROLE;

REVOKE CREATE ON SCHEMA cv_v41_files FROM ecv_product_writer;
-- The wrapper restores the temporary writer membership and checks its prior state.
REVOKE ALL ON ALL TABLES IN SCHEMA cv_v41_files FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_api,ecv_product_request;

SET LOCAL createrole_self_grant='';
-- Only the signed Worker dispatcher may reach this NOLOGIN function role.
CREATE ROLE ecv_product_r2_receipt NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA cv_v41_files,cv_product_private TO ecv_product_r2_receipt;
GRANT EXECUTE ON FUNCTION cv_product_private.actor(boolean) TO ecv_product_r2_receipt;
GRANT SELECT ON cv_v41_files.runtime,cv_v41_files.assets TO ecv_product_r2_receipt;
GRANT UPDATE(r2_claimed,native_version,ready_at) ON cv_v41_files.assets TO ecv_product_r2_receipt;
CREATE POLICY r2_closed_state_read ON cv_v41_files.runtime FOR SELECT TO ecv_product_r2_receipt USING(singleton);
CREATE POLICY r2_receipt_owner_read ON cv_v41_files.assets FOR SELECT TO ecv_product_r2_receipt
  USING(owner_id=(SELECT cv_product_private.actor(false)));
CREATE POLICY r2_receipt_owner_pending ON cv_v41_files.assets FOR UPDATE TO ecv_product_r2_receipt
  USING(owner_id=(SELECT cv_product_private.actor(false)) AND native_version IS NULL)
  WITH CHECK(owner_id=(SELECT cv_product_private.actor(false)) AND r2_claimed);

GRANT ecv_product_r2_receipt TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_v41_files TO ecv_product_r2_receipt;
SET LOCAL ROLE ecv_product_r2_receipt;
CREATE FUNCTION cv_v41_files.r2_receipt(input jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $receipt$
DECLARE
  u uuid; actor_sid uuid; site uuid; req uuid; asset uuid; obj uuid; ver uuid;
  d text; n int; action text; k text; a cv_v41_files.assets%ROWTYPE;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
  action:=input->>'action';
  IF action IS NULL OR action NOT IN ('reserve','seal')
    OR NOT(input ?& ARRAY['action','uid','sid','siteId','requestId','assetId','objectVersion','kind','size','sha256'])
    OR (SELECT count(*) FROM jsonb_object_keys(input))<>(CASE WHEN action='seal' THEN 11 ELSE 10 END)
    OR ((input ? 'nativeVersion') IS DISTINCT FROM (action='seal'))
    OR jsonb_typeof(input->'size') IS DISTINCT FROM 'number' THEN RAISE invalid_parameter_value; END IF;
  u:=(input->>'uid')::uuid;
  actor_sid:=(input->>'sid')::uuid;
  site:=(input->>'siteId')::uuid;
  req:=(input->>'requestId')::uuid;
  asset:=(input->>'assetId')::uuid;
  obj:=(input->>'objectVersion')::uuid;
  ver:=(input->>'nativeVersion')::uuid;
  d:=input->>'sha256'; n:=(input->>'size')::int; k:=input->>'kind';
  IF u IS NULL OR actor_sid IS NULL OR site IS NULL OR req IS NULL OR asset IS NULL OR obj IS NULL
    OR (action='seal' AND ver IS NULL) OR coalesce(d,'') !~ '^[a-f0-9]{64}$'
    OR k IS NULL OR k NOT IN ('avatar','image','pdf-zh','pdf-en') OR n IS NULL
    OR n NOT BETWEEN 1 AND (CASE WHEN k IN ('avatar','image') THEN 65536 ELSE 5242880 END)
  THEN RAISE invalid_parameter_value; END IF;
  -- Dispatcher holds the existing global lock; repeat the actual native Actor
  -- check after waiting for the per-owner advisory lock, in both transactions.
  PERFORM pg_advisory_xact_lock(3304,pg_catalog.hashtext(u::text));
  IF cv_product_private.actor(false) IS DISTINCT FROM u
    OR (current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid IS DISTINCT FROM actor_sid
    THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled)
    THEN RAISE SQLSTATE 'PT503'; END IF;
  IF action='reserve' THEN
    UPDATE cv_v41_files.assets f SET r2_claimed=true
    WHERE (f.owner_id,f.site_id,f.sid,f.request_id,f.id,f.object_version,f.digest,f.size,f.kind)
          =(u,site,actor_sid,req,asset,obj,d,n,k)
      AND NOT f.r2_claimed AND f.native_version IS NULL RETURNING f.* INTO a;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  ELSE
    UPDATE cv_v41_files.assets f SET native_version=ver,ready_at=clock_timestamp()
    WHERE (f.owner_id,f.site_id,f.sid,f.request_id,f.id,f.object_version,f.digest,f.size,f.kind)
          =(u,site,actor_sid,req,asset,obj,d,n,k)
      AND f.r2_claimed AND f.native_version IS NULL RETURNING f.* INTO a;
    IF NOT FOUND THEN
      SELECT * INTO a FROM cv_v41_files.assets f
      WHERE (f.owner_id,f.site_id,f.sid,f.request_id,f.id,f.object_version,f.digest,f.size,f.kind)
            =(u,site,actor_sid,req,asset,obj,d,n,k)
        AND f.r2_claimed AND f.native_version=ver;
      IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('requestId',a.request_id,'assetId',a.id,'state',
    CASE WHEN a.native_version IS NULL THEN 'pending' ELSE 'ready' END);
END
$receipt$;
REVOKE ALL ON FUNCTION cv_v41_files.r2_receipt(jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role,ecv_product_writer,ecv_product_api;
GRANT EXECUTE ON FUNCTION cv_v41_files.r2_receipt(jsonb) TO ecv_product_request;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_v41_files FROM ecv_product_r2_receipt;
REVOKE ecv_product_r2_receipt FROM postgres GRANTED BY postgres RESTRICT;
