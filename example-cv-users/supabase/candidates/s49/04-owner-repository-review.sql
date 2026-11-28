-- Local candidate. Declares the Owner repository and its persistent prepare
-- and claim operations. Installation creates no active run, owner, or lease.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF current_database()<>'ecv_s49_r01' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
       WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
     OR EXISTS(SELECT FROM site_private.s49_native_runs)
  THEN RAISE EXCEPTION 'S49_CLOSED_REPOSITORY_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE ROLE ecv_s49_owner_repository NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE TABLE site_private.s49_run_owners (
  run_id uuid NOT NULL REFERENCES site_private.s49_native_runs(id) ON DELETE RESTRICT,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  site_id uuid NOT NULL,
  grant_id uuid NOT NULL REFERENCES site_private.business_session_grants(id) ON DELETE RESTRICT,
  issued_proof_id uuid NOT NULL REFERENCES site_private.grant_proofs(proof_id) ON DELETE RESTRICT,
  PRIMARY KEY (run_id,owner_uid),
  UNIQUE (run_id,owner_sid),
  FOREIGN KEY (site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.s49_run_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s49_run_owners FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.s49_run_owners FROM PUBLIC,anon,authenticated,authenticator,service_role;

GRANT USAGE ON SCHEMA auth,site_data,site_private,site_api TO ecv_s49_owner_repository;
GRANT SELECT (id,user_id,not_after) ON auth.sessions TO ecv_s49_owner_repository;
GRANT SELECT (id,email_confirmed_at,banned_until,is_anonymous) ON auth.users TO ecv_s49_owner_repository;
GRANT EXECUTE ON FUNCTION site_private.auth_source_identity() TO ecv_s49_owner_repository;
GRANT EXECUTE ON FUNCTION site_private.resume_text_ids(text,jsonb) TO ecv_s49_owner_repository;
GRANT SELECT ON site_private.s49_run_owners,site_private.s49_native_runs,site_private.s49_native_permits,
  site_private.s49_native_commands,site_private.s49_native_leases,site_private.s49_files,site_private.s49_ready_files,
  site_private.s49_file_operations,site_private.s49_file_receipts,site_private.s49_file_revisions,
  site_private.business_runtime,site_private.text_publication_runtime,site_private.business_session_grants,
  site_private.user_security_state,site_private.proof_generations,site_private.grant_proofs,
  site_private.resume_text_revisions,site_data.sites,site_data.site_members,site_data.site_publications TO ecv_s49_owner_repository;
GRANT INSERT ON site_private.s49_files,site_private.s49_file_operations,site_private.s49_native_permits,
  site_private.s49_native_commands,site_private.s49_native_leases TO ecv_s49_owner_repository;
DO $input_policies$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'site_private.s49_run_owners'::regclass,'site_private.s49_native_runs'::regclass,'site_private.s49_native_permits'::regclass,
    'site_private.s49_native_commands'::regclass,'site_private.s49_native_leases'::regclass,'site_private.s49_files'::regclass,
    'site_private.s49_ready_files'::regclass,'site_private.s49_file_operations'::regclass,'site_private.s49_file_receipts'::regclass,
    'site_private.s49_file_revisions'::regclass,'site_private.business_runtime'::regclass,'site_private.text_publication_runtime'::regclass,
    'site_private.business_session_grants'::regclass,'site_private.user_security_state'::regclass,'site_private.proof_generations'::regclass,
    'site_private.grant_proofs'::regclass,'site_private.resume_text_revisions'::regclass,
    'site_data.sites'::regclass,'site_data.site_members'::regclass,'site_data.site_publications'::regclass
  ] LOOP
    EXECUTE format('CREATE POLICY s49_repository_input ON %s FOR SELECT TO ecv_s49_owner_repository USING '
      || '(session_user = ''ecv_s3_internal_api_login'' AND current_setting(''role'',true) = ''authenticated'')',relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY[
    'site_private.s49_files'::regclass,'site_private.s49_file_operations'::regclass,'site_private.s49_native_permits'::regclass,
    'site_private.s49_native_commands'::regclass,'site_private.s49_native_leases'::regclass
  ] LOOP
    EXECUTE format('CREATE POLICY s49_repository_append ON %s FOR INSERT TO ecv_s49_owner_repository WITH CHECK '
      || '(session_user = ''ecv_s3_internal_api_login'' AND current_setting(''role'',true) = ''authenticated'')',relation);
  END LOOP;
END;
$input_policies$;

CREATE FUNCTION site_private.s49_current_owner() RETURNS site_private.s49_run_owners
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE
  who record;
  found_owner site_private.s49_run_owners;
  wall timestamptz;
BEGIN
  IF current_database()<>'ecv_s49_r01' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR session_user<>'ecv_s3_internal_api_login' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT who FROM site_private.auth_source_identity();
  wall:=clock_timestamp();
  SELECT o.* INTO found_owner
  FROM site_private.s49_run_owners o
  JOIN site_private.s49_native_runs r ON r.id=o.run_id
  JOIN site_private.business_runtime b ON b.singleton
  JOIN site_private.text_publication_runtime t ON t.singleton
  JOIN site_private.proof_generations gen ON gen.key_id=r.generation
  JOIN site_private.business_session_grants g ON g.id=o.grant_id
  JOIN site_private.grant_proofs proof ON proof.proof_id=o.issued_proof_id
  JOIN site_private.user_security_state u ON u.auth_user_id=o.owner_uid
  JOIN site_data.sites s ON (s.id,s.owner_auth_user_id)=(o.site_id,o.owner_uid)
  JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(o.site_id,o.owner_uid)
  JOIN site_data.site_publications pub ON pub.site_id=o.site_id
  JOIN auth.sessions w ON (w.id,w.user_id)=(r.worker_sid,r.worker_uid)
  JOIN auth.users worker ON worker.id=r.worker_uid
  WHERE (o.owner_uid,o.owner_sid)=(who.uid,who.sid) AND r.closed_at IS NULL AND r.opens_at<=wall
    AND r.project_ref=b.project_ref AND r.auth_issuer=b.auth_issuer
    AND NOT b.enabled AND NOT b.proof_verifier_ready AND NOT t.write_enabled AND NOT t.public_read_enabled AND NOT t.outbox_enabled
    AND wall<least(r.expires_at,gen.verify_until,g.expires_at,g.absolute_expires_at)
    AND gen.not_before<=wall AND gen.revoked_at IS NULL AND g.revoked_at IS NULL AND g.purpose='business'
    AND greatest(g.issued_at,g.last_renewed_at)<=wall AND g.issuer_version='r3-ticket-v1:'||gen.key_id
    AND (g.auth_user_id,g.auth_session_id,g.security_epoch)=(o.owner_uid,o.owner_sid,u.security_epoch)
    AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none'
    AND proof.action='issue' AND proof.consumed_at IS NOT NULL AND proof.grant_result->>'grant_id'=g.id::text
    AND (proof.auth_user_id,proof.auth_session_id,proof.security_epoch,proof.project_ref,proof.key_id)=
        (o.owner_uid,o.owner_sid,u.security_epoch,r.project_ref,gen.key_id)
    AND s.status='active' AND s.deleted_at IS NULL AND m.role='owner' AND m.state='active' AND pub.state='unpublished'
    AND r.worker_uid<>o.owner_uid AND r.worker_sid<>o.owner_sid
    AND worker.email_confirmed_at IS NOT NULL AND NOT worker.is_anonymous
    AND (worker.banned_until IS NULL OR worker.banned_until<=wall) AND (w.not_after IS NULL OR w.not_after>wall);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN found_owner;
END;
$fn$;
ALTER FUNCTION site_private.s49_current_owner() OWNER TO ecv_s49_owner_repository;
REVOKE ALL ON FUNCTION site_private.s49_current_owner() FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_api.s49_file_authority() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE o site_private.s49_run_owners;
BEGIN
  o:=site_private.s49_current_owner();
  RETURN jsonb_build_object('uid',o.owner_uid,'sid',o.owner_sid,'siteId',o.site_id,'grantId',o.grant_id);
END;
$fn$;

CREATE FUNCTION site_api.s49_file_operation(operation_key uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  o site_private.s49_run_owners;
  result jsonb;
BEGIN
  o:=site_private.s49_current_owner();
  SELECT jsonb_strip_nulls(jsonb_build_object('requestId',req.request_id,
    'state',coalesce(r.state,'pending'),'assetId',coalesce(r.asset_id,req.asset_id),'revision',r.revision))
  INTO result
  FROM site_private.s49_file_operations req LEFT JOIN site_private.s49_file_receipts r USING (site_id,request_id)
  WHERE (req.site_id,req.request_id,req.actor_uid,req.actor_sid,req.grant_id)=
        (o.site_id,operation_key,o.owner_uid,o.owner_sid,o.grant_id);
  RETURN coalesce(result,jsonb_build_object('requestId',operation_key,'state','unknown'));
END;
$fn$;

CREATE FUNCTION site_api.s49_prepare_upload(
  operation_key uuid, kind_arg text, display_arg text, size_arg integer, digest_arg text, fingerprint_arg text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  o site_private.s49_run_owners;
  prior site_private.s49_file_operations;
  permit site_private.s49_native_permits;
  asset_uuid uuid;
  object_uuid uuid;
  deadline timestamptz;
BEGIN
  o:=site_private.s49_current_owner();
  IF operation_key IS NULL OR kind_arg IS NULL OR kind_arg NOT IN ('avatar','image','pdf-zh','pdf-en')
     OR display_arg IS NULL OR octet_length(display_arg) NOT BETWEEN 1 AND 240 OR display_arg IN ('.','..')
     OR strpos(display_arg,'/')<>0 OR strpos(display_arg,chr(92))<>0 OR display_arg ~ '[[:cntrl:]]'
     OR size_arg IS NULL OR size_arg NOT BETWEEN 1 AND (CASE WHEN kind_arg IN ('avatar','image') THEN 65536 ELSE 5242880 END)
     OR digest_arg IS NULL OR digest_arg !~ '^[0-9a-f]{64}$' OR fingerprint_arg IS NULL OR fingerprint_arg !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'S49_INVALID_FILE' USING ERRCODE='22023'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('s49.prepare:'||o.site_id::text,0));
  o:=site_private.s49_current_owner();
  SELECT * INTO prior FROM site_private.s49_file_operations req WHERE (req.site_id,req.request_id)=(o.site_id,operation_key);
  IF FOUND THEN
    IF (prior.actor_uid,prior.actor_sid,prior.grant_id,prior.kind,prior.fingerprint)
       IS DISTINCT FROM (o.owner_uid,o.owner_sid,o.grant_id,'upload',fingerprint_arg)
    THEN RAISE EXCEPTION 'ASSET_CONFLICT' USING ERRCODE='PT409'; END IF;
    RETURN jsonb_build_object('receipt',site_api.s49_file_operation(operation_key));
  END IF;

  IF (SELECT count(*) FROM site_private.s49_files f WHERE f.site_id=o.site_id)>=64
  THEN RAISE EXCEPTION 'S49_FILE_LIMIT' USING ERRCODE='PT409'; END IF;
  -- The named run lock bounds permit issuance across both Owners.
  PERFORM pg_advisory_xact_lock(hashtextextended('s49.permits:'||o.run_id::text,0));
  o:=site_private.s49_current_owner();
  IF (SELECT count(*) FROM site_private.s49_native_permits p WHERE p.run_id=o.run_id)>=6
  THEN RAISE EXCEPTION 'S49_PERMIT_LIMIT' USING ERRCODE='PT409'; END IF;

  SELECT least(r.expires_at,g.expires_at,g.absolute_expires_at) INTO STRICT deadline
  FROM site_private.s49_native_runs r CROSS JOIN site_private.business_session_grants g
  WHERE r.id=o.run_id AND g.id=o.grant_id;
  asset_uuid:=gen_random_uuid();
  object_uuid:=gen_random_uuid();
  INSERT INTO site_private.s49_files (site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
    VALUES (o.site_id,asset_uuid,object_uuid,kind_arg,display_arg,size_arg,digest_arg);
  INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,asset_id,fingerprint)
    VALUES (o.site_id,operation_key,o.owner_uid,o.owner_sid,o.grant_id,'upload',asset_uuid,fingerprint_arg);
  INSERT INTO site_private.s49_native_permits
    (id,run_id,site_id,asset_id,owner_uid,owner_sid,grant_id,issued_proof_id,prepare_key,claim_key,authorize_verify_key,expires_at)
    VALUES(gen_random_uuid(),o.run_id,o.site_id,asset_uuid,o.owner_uid,o.owner_sid,o.grant_id,o.issued_proof_id,
      operation_key,gen_random_uuid(),gen_random_uuid(),deadline)
    RETURNING * INTO permit;
  INSERT INTO site_private.s49_native_commands(permit_id,action,request_id,intent_sha256)
    VALUES(permit.id,'prepare',operation_key,fingerprint_arg);
  RETURN jsonb_build_object('claim',jsonb_build_object(
    'id',asset_uuid,'siteId',o.site_id,'objectVersion',object_uuid,'kind',kind_arg,
    'size',size_arg,'sha256',digest_arg,'permitId',permit.id,
    'requestId',operation_key,'claimKey',permit.claim_key,'authorizeVerifyKey',permit.authorize_verify_key));
END;
$fn$;

CREATE FUNCTION site_api.s49_claim_upload(permit_key uuid, operation_key uuid, trace_key uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  o site_private.s49_run_owners;
  p site_private.s49_native_permits;
  f site_private.s49_files;
  r site_private.s49_native_runs;
  lease_uuid uuid;
BEGIN
  o:=site_private.s49_current_owner();
  IF permit_key IS NULL OR operation_key IS NULL OR trace_key IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('s49.permit:'||permit_key::text,0));
  o:=site_private.s49_current_owner();
  SELECT * INTO p FROM site_private.s49_native_permits permit
  WHERE (permit.id,permit.run_id,permit.site_id,permit.owner_uid,permit.owner_sid,permit.grant_id,permit.claim_key)=
        (permit_key,o.run_id,o.site_id,o.owner_uid,o.owner_sid,o.grant_id,operation_key)
    AND permit.revoked_at IS NULL AND permit.expires_at>clock_timestamp();
  IF NOT FOUND OR NOT EXISTS(SELECT FROM site_private.s49_native_commands c
      WHERE (c.permit_id,c.action,c.request_id)=(p.id,'prepare',p.prepare_key) AND pg_xact_status(c.effect_xid)='committed')
  THEN RAISE insufficient_privilege; END IF;
  IF EXISTS(SELECT FROM site_private.s49_native_commands c WHERE (c.permit_id,c.action)=(p.id,'claim'))
  THEN RAISE EXCEPTION 'S49_ALREADY_CLAIMED' USING ERRCODE='PT409'; END IF;

  SELECT * INTO STRICT f FROM site_private.s49_files file WHERE (file.site_id,file.asset_id)=(p.site_id,p.asset_id);
  SELECT * INTO STRICT r FROM site_private.s49_native_runs run WHERE run.id=p.run_id;
  lease_uuid:=gen_random_uuid();
  INSERT INTO site_private.s49_native_commands(permit_id,action,request_id,intent_sha256)
    VALUES(p.id,'claim',operation_key,encode(sha256(convert_to(jsonb_build_array(p.id,operation_key,trace_key)::text,'UTF8')),'hex'));
  INSERT INTO site_private.s49_native_leases(id,permit_id,trace_id,operation,expires_at)
    VALUES(lease_uuid,p.id,trace_key,'create',least(p.expires_at,clock_timestamp()+interval '60 seconds'));
  RETURN jsonb_build_object('id',lease_uuid,'traceId',trace_key,'uid',r.worker_uid,'sid',r.worker_sid,
    'role','authenticated','objectKey',p.site_id::text||'/'||p.asset_id::text||'/'||f.object_version::text||
    CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END);
END;
$fn$;

DO $rpc$
DECLARE signature regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'site_api.s49_file_authority()'::regprocedure,'site_api.s49_file_operation(uuid)'::regprocedure,
    'site_api.s49_prepare_upload(uuid,text,text,integer,text,text)'::regprocedure,
    'site_api.s49_claim_upload(uuid,uuid,uuid)'::regprocedure
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO ecv_s49_owner_repository',signature);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,authenticator,service_role',signature);
  END LOOP;
END;
$rpc$;
COMMIT;
