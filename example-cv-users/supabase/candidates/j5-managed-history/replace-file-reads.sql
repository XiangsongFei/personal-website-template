CREATE OR REPLACE FUNCTION cv_v41_files.owner_slots(operation text,args jsonb)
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
   IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled AND history_enabled)
   THEN RAISE SQLSTATE 'PT404'; END IF;
   IF cv_product_private.actor() IS DISTINCT FROM u THEN RAISE insufficient_privilege; END IF;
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
   SELECT coalesce(jsonb_object_agg(f.key,f.value->>'assetId'),'{}'::jsonb) INTO projected
   FROM jsonb_each(state) f
   JOIN cv_v41_files.assets f_asset ON f_asset.owner_id=u AND f_asset.site_id=w AND f_asset.id::text=f.value->>'assetId'
     AND f_asset.native_version::text=f.value->>'nativeVersion' AND f_asset.object_version::text=f.value->>'objectVersion'
     AND f_asset.digest=f.value->>'sha256'
   WHERE cv_v41_files.ordinary_asset(u,w,f_asset.id);
   IF jsonb_array_length(active_projects)>128 THEN RAISE SQLSTATE 'PT503'; END IF;
   RETURN jsonb_build_object('siteId',w,'revision',current_rev,'references',projected,'projectIds',active_projects,
     'capabilities',jsonb_build_object('png',false,'pdf',false,'reference',false),
     'files',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind,'size',size,'sha256',digest,
      'state','ready') ORDER BY ready_at,id) FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND native_version IS NOT NULL
        AND cv_v41_files.ordinary_asset(u,w,id)),'[]'::jsonb));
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
   SELECT * INTO a FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND id=wanted AND kind=k AND native_version IS NOT NULL
     AND cv_v41_files.ordinary_asset(u,w,id);
   IF NOT FOUND THEN RAISE SQLSTATE 'PT404'; END IF;
   state:=state||jsonb_build_object(label,jsonb_build_object('slot',label,'assetId',a.id,'objectVersion',a.object_version,
     'nativeVersion',a.native_version,'sha256',a.digest,'size',a.size,'kind',a.kind,'displayName',a.name));
 END IF;
 INSERT INTO cv_v41_files.slot_versions(owner_id,site_id,rev,actor_sid,request_id,slot,wanted_asset,basis,files)
 VALUES(u,w,b+1,s,req,label,wanted,b,state);
 RETURN jsonb_build_object('requestId',req,'state','ready','revision',b+1);
END $fn$;

CREATE OR REPLACE FUNCTION cv_v41_files.owner_files(operation text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE u uuid:=cv_product_private.actor(); w uuid; s uuid;
 a cv_v41_files.assets%ROWTYPE; request_key uuid; asset_key uuid;
 k text; label text; d text; fp text; bytes integer; row_count bigint; active boolean; pinned boolean;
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

 IF operation IN ('content','resolve') THEN
  pinned:=args ? 'nativeVersion' OR args ? 'objectVersion';
  IF NOT (args ?& ARRAY['assetId','sha256'])
     OR (pinned AND NOT (args ?& ARRAY['nativeVersion','objectVersion']))
     OR (NOT pinned AND operation='content')
     OR (SELECT count(*) FROM jsonb_object_keys(args))<>(CASE WHEN pinned THEN 4 ELSE 2 END)
  THEN RAISE invalid_parameter_value; END IF;
  PERFORM pg_advisory_xact_lock(3304,pg_catalog.hashtext(u::text));
  IF cv_product_private.actor() IS DISTINCT FROM u THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled)
  THEN RAISE SQLSTATE 'PT503'; END IF;
  IF pinned AND NOT EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND enabled AND history_enabled)
  THEN RAISE SQLSTATE 'PT404'; END IF;
  asset_key:=(args->>'assetId')::uuid;
  SELECT * INTO a FROM cv_v41_files.assets WHERE owner_id=u AND site_id=w AND id=asset_key
     AND native_version IS NOT NULL AND r2_claimed
     AND digest=args->>'sha256';
  IF NOT FOUND THEN RAISE SQLSTATE 'PT404'; END IF;
  IF pinned THEN
    IF (a.native_version,a.object_version) IS DISTINCT FROM
       ((args->>'nativeVersion')::uuid,(args->>'objectVersion')::uuid)
       OR NOT EXISTS(
          SELECT FROM cv_v41_files.slot_versions h
          CROSS JOIN LATERAL jsonb_each(h.files) f
          WHERE h.owner_id=u AND h.site_id=w AND f.value @> jsonb_build_object(
             'assetId',a.id,'nativeVersion',a.native_version,'objectVersion',a.object_version,'sha256',a.digest))
    THEN RAISE SQLSTATE 'PT404'; END IF;
  ELSIF NOT cv_v41_files.ordinary_asset(u,w,a.id) THEN
    RAISE SQLSTATE 'PT404';
  END IF;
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
  INSERT INTO cv_v41_files.assets(owner_id,site_id,sid,request_id,kind,name,size,digest,fingerprint,ordinary_source)
   VALUES(u,w,s,request_key,k,label,bytes,d,fp,'owner-upload') RETURNING * INTO a;
  RETURN jsonb_build_object('claim',jsonb_build_object('requestId',request_key,'id',a.id,'siteId',w,'kind',k,
    'size',bytes,'sha256',d,'objectVersion',a.object_version));
 END IF;
 RAISE invalid_parameter_value;
END $fn$;
