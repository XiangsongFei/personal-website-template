-- Closed candidate for the independent verifier. The login remains disabled
-- and is never the Storage caller, the Owner RPC login, or a platform admin.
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
  THEN RAISE EXCEPTION 'S49_CLOSED_VERIFIER_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE ROLE ecv_s49_verifier_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE ecv_s49_verifier_writer NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE TABLE site_private.s49_native_creations (
  permit_id uuid PRIMARY KEY REFERENCES site_private.s49_native_permits(id) ON DELETE RESTRICT,
  create_lease uuid NOT NULL UNIQUE REFERENCES site_private.s49_native_leases(id) ON DELETE RESTRICT,
  native_version uuid NOT NULL,
  registry_xid xid8 NOT NULL
);
ALTER TABLE site_private.s49_native_creations ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.s49_native_creations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.s49_native_creations FROM PUBLIC,anon,authenticated,authenticator,service_role;

GRANT USAGE ON SCHEMA site_private TO ecv_s49_verifier_login;
GRANT USAGE ON SCHEMA site_private,site_data,auth,storage TO ecv_s49_verifier_writer;
GRANT SELECT (id,user_id,not_after) ON auth.sessions TO ecv_s49_verifier_writer;
GRANT SELECT (id,email_confirmed_at,is_anonymous,banned_until) ON auth.users TO ecv_s49_verifier_writer;
GRANT SELECT ON storage.objects TO ecv_s49_verifier_writer;
CREATE POLICY s49_verifier_registry_query ON storage.objects FOR SELECT TO ecv_s49_verifier_writer
  USING(bucket_id='users-site-assets-private' AND session_user='ecv_s49_verifier_login' AND current_setting('role',true)='none');
GRANT SELECT ON site_private.s49_native_runs,site_private.s49_native_permits,site_private.s49_native_commands,
  site_private.s49_native_leases,site_private.s49_native_creations,site_private.s49_files,site_private.s49_file_operations,
  site_private.s49_file_receipts,site_private.s49_ready_files,site_private.s49_run_owners,
  site_private.business_runtime,site_private.text_publication_runtime,site_private.business_session_grants,
  site_private.user_security_state,site_private.proof_generations,site_private.grant_proofs,
  site_data.sites,site_data.site_members,site_data.site_publications TO ecv_s49_verifier_writer;
GRANT INSERT ON site_private.s49_native_commands,site_private.s49_native_leases,site_private.s49_native_creations,
  site_private.s49_file_receipts,site_private.s49_ready_files TO ecv_s49_verifier_writer;

DO $policy$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'site_private.s49_native_runs'::regclass,'site_private.s49_native_permits'::regclass,'site_private.s49_native_commands'::regclass,
    'site_private.s49_native_leases'::regclass,'site_private.s49_native_creations'::regclass,'site_private.s49_files'::regclass,
    'site_private.s49_file_operations'::regclass,'site_private.s49_file_receipts'::regclass,'site_private.s49_ready_files'::regclass,
    'site_private.s49_run_owners'::regclass,'site_private.business_runtime'::regclass,'site_private.text_publication_runtime'::regclass,
    'site_private.business_session_grants'::regclass,'site_private.user_security_state'::regclass,'site_private.proof_generations'::regclass,
    'site_private.grant_proofs'::regclass,'site_data.sites'::regclass,'site_data.site_members'::regclass,'site_data.site_publications'::regclass
  ] LOOP
    EXECUTE format('CREATE POLICY s49_verifier_input ON %s FOR SELECT TO ecv_s49_verifier_writer USING '
      || '(session_user = ''ecv_s49_verifier_login'' AND current_setting(''role'',true) = ''none'')',relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY[
    'site_private.s49_native_commands'::regclass,'site_private.s49_native_leases'::regclass,'site_private.s49_native_creations'::regclass,
    'site_private.s49_file_receipts'::regclass,'site_private.s49_ready_files'::regclass
  ] LOOP
    EXECUTE format('CREATE POLICY s49_verifier_append ON %s FOR INSERT TO ecv_s49_verifier_writer WITH CHECK '
      || '(session_user = ''ecv_s49_verifier_login'' AND current_setting(''role'',true) = ''none'')',relation);
  END LOOP;
END;
$policy$;

CREATE FUNCTION site_private.s49_verifier_permit(permit_key uuid) RETURNS site_private.s49_native_permits
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE
  p site_private.s49_native_permits;
  wall timestamptz;
BEGIN
  IF session_user<>'ecv_s49_verifier_login' OR current_setting('role',true) IS DISTINCT FROM 'none'
     OR current_database()<>'ecv_s49_r01' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
     OR permit_key IS NULL
  THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('s49.permit:'||permit_key::text,0));
  wall:=clock_timestamp();
  SELECT permit.* INTO p FROM site_private.s49_native_permits permit
  JOIN site_private.s49_run_owners o ON (o.run_id,o.site_id,o.owner_uid,o.owner_sid,o.grant_id,o.issued_proof_id)=
      (permit.run_id,permit.site_id,permit.owner_uid,permit.owner_sid,permit.grant_id,permit.issued_proof_id)
  JOIN site_private.s49_native_runs r ON r.id=permit.run_id
  JOIN site_private.s49_file_operations req ON (req.site_id,req.request_id,req.asset_id)=(permit.site_id,permit.prepare_key,permit.asset_id)
  JOIN site_private.business_runtime b ON b.singleton
  JOIN site_private.text_publication_runtime t ON t.singleton
  JOIN site_private.business_session_grants g ON g.id=o.grant_id
  JOIN site_private.grant_proofs proof ON proof.proof_id=o.issued_proof_id
  JOIN site_private.user_security_state u ON u.auth_user_id=o.owner_uid
  JOIN site_private.proof_generations gen ON gen.key_id=r.generation
  JOIN site_data.sites site ON (site.id,site.owner_auth_user_id)=(o.site_id,o.owner_uid)
  JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(o.site_id,o.owner_uid)
  JOIN site_data.site_publications pub ON pub.site_id=o.site_id AND pub.state='unpublished'
  JOIN auth.sessions a ON (a.id,a.user_id)=(o.owner_sid,o.owner_uid)
  JOIN auth.sessions w ON (w.id,w.user_id)=(r.worker_sid,r.worker_uid)
  JOIN auth.users owner ON owner.id=o.owner_uid
  JOIN auth.users worker ON worker.id=r.worker_uid
  WHERE permit.id=permit_key AND permit.revoked_at IS NULL AND r.closed_at IS NULL AND r.opens_at<=wall
    AND wall<least(permit.expires_at,r.expires_at,g.expires_at,g.absolute_expires_at,gen.verify_until)
    AND r.project_ref=b.project_ref AND r.auth_issuer=b.auth_issuer AND gen.not_before<=wall AND gen.revoked_at IS NULL
    AND NOT b.enabled AND NOT b.proof_verifier_ready AND NOT t.write_enabled AND NOT t.public_read_enabled AND NOT t.outbox_enabled
    AND g.revoked_at IS NULL AND g.purpose='business' AND greatest(g.issued_at,g.last_renewed_at)<=wall
    AND g.issuer_version='r3-ticket-v1:'||r.generation AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none'
    AND (g.auth_user_id,g.auth_session_id,g.security_epoch)=(o.owner_uid,o.owner_sid,u.security_epoch)
    AND proof.action='issue' AND proof.consumed_at IS NOT NULL AND proof.grant_result->>'grant_id'=g.id::text
    AND (proof.auth_user_id,proof.auth_session_id,proof.security_epoch,proof.project_ref,proof.key_id)=
      (o.owner_uid,o.owner_sid,u.security_epoch,r.project_ref,r.generation)
    AND (req.actor_uid,req.actor_sid,req.grant_id,req.kind)=(o.owner_uid,o.owner_sid,o.grant_id,'upload')
    AND r.worker_uid<>o.owner_uid AND r.worker_sid<>o.owner_sid
    AND site.status='active' AND site.deleted_at IS NULL AND m.role='owner' AND m.state='active'
    AND (a.not_after IS NULL OR a.not_after>wall) AND (w.not_after IS NULL OR w.not_after>wall)
    AND owner.email_confirmed_at IS NOT NULL AND NOT owner.is_anonymous AND (owner.banned_until IS NULL OR owner.banned_until<=wall)
    AND worker.email_confirmed_at IS NOT NULL AND NOT worker.is_anonymous AND (worker.banned_until IS NULL OR worker.banned_until<=wall);
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN p;
END;
$fn$;

CREATE FUNCTION site_private.s49_authorize_verify(
  permit_key uuid, operation_key uuid, upload_trace uuid, selected_version uuid, committed_xid xid8, verify_trace uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  p site_private.s49_native_permits;
  f site_private.s49_files;
  r site_private.s49_native_runs;
  created site_private.s49_native_leases;
  lease_uuid uuid;
  object_key text;
BEGIN
  p:=site_private.s49_verifier_permit(permit_key);
  IF p.authorize_verify_key IS DISTINCT FROM operation_key OR upload_trace IS NULL OR selected_version IS NULL
     OR verify_trace IS NULL OR verify_trace=upload_trace OR committed_xid IS NULL
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT f FROM site_private.s49_files file WHERE (file.site_id,file.asset_id)=(p.site_id,p.asset_id);
  SELECT * INTO STRICT r FROM site_private.s49_native_runs run WHERE run.id=p.run_id;
  SELECT * INTO created FROM site_private.s49_native_leases c
    WHERE (c.permit_id,c.trace_id,c.operation)=(p.id,upload_trace,'create');
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM site_private.s49_native_commands c
    WHERE (c.permit_id,c.action,c.request_id)=(p.id,'claim',p.claim_key) AND pg_xact_status(c.effect_xid)='committed'
  ) THEN RAISE insufficient_privilege; END IF;
  object_key:=p.site_id::text||'/'||p.asset_id::text||'/'||f.object_version::text||
    CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END;

  IF pg_xact_status(committed_xid) IS DISTINCT FROM 'committed' OR NOT EXISTS(
    SELECT FROM storage.objects obj WHERE obj.bucket_id='users-site-assets-private' AND obj.name=object_key
      AND obj.version=selected_version::text AND obj.owner_id=r.worker_uid::text
      AND obj.xmin::text=(committed_xid::text::numeric % 4294967296)::text
      AND obj.archived_at IS NULL AND NOT obj.is_delete_marker
  ) THEN RAISE insufficient_privilege; END IF;
  IF EXISTS(SELECT FROM site_private.s49_native_creations c WHERE c.permit_id=p.id)
  THEN RAISE EXCEPTION 'S49_ALREADY_AUTHORIZED_FOR_VERIFY' USING ERRCODE='PT409'; END IF;

  INSERT INTO site_private.s49_native_creations(permit_id,create_lease,native_version,registry_xid)
    VALUES(p.id,created.id,selected_version,committed_xid);
  INSERT INTO site_private.s49_native_commands(permit_id,action,request_id,intent_sha256)
    VALUES(p.id,'authorize-verify',operation_key,
      encode(sha256(convert_to(jsonb_build_array(p.id,operation_key,upload_trace,selected_version,verify_trace)::text,'UTF8')),'hex'));
  lease_uuid:=gen_random_uuid();
  INSERT INTO site_private.s49_native_leases(id,permit_id,trace_id,operation,native_version,expires_at)
    VALUES(lease_uuid,p.id,verify_trace,'verify',selected_version,least(p.expires_at,clock_timestamp()+interval '60 seconds'));
  RETURN jsonb_build_object('id',lease_uuid,'traceId',verify_trace,'uid',r.worker_uid,'sid',r.worker_sid,
    'role','authenticated','objectKey',object_key,'nativeVersion',selected_version);
END;
$fn$;

CREATE FUNCTION site_private.s49_seal_verified_file(
  permit_key uuid, original_key uuid, verify_trace uuid, selected_version uuid,
  verified_size integer, verified_sha256 text, proof_sha256 text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  p site_private.s49_native_permits;
  f site_private.s49_files;
  settled site_private.s49_ready_files;
BEGIN
  p:=site_private.s49_verifier_permit(permit_key);
  SELECT * INTO STRICT f FROM site_private.s49_files file WHERE (file.site_id,file.asset_id)=(p.site_id,p.asset_id);
  IF p.prepare_key IS DISTINCT FROM original_key OR verify_trace IS NULL OR selected_version IS NULL
     OR (f.byte_size,f.sha256) IS DISTINCT FROM (verified_size,verified_sha256)
     OR proof_sha256 IS NULL OR proof_sha256 !~ '^[0-9a-f]{64}$'
     OR NOT EXISTS(
       SELECT FROM site_private.s49_native_creations native
       JOIN site_private.s49_native_leases l ON l.permit_id=native.permit_id AND l.native_version=native.native_version
       JOIN site_private.s49_native_commands cmd ON cmd.permit_id=native.permit_id AND cmd.action='authorize-verify'
       WHERE native.permit_id=p.id AND l.operation='verify' AND l.trace_id=verify_trace AND l.native_version=selected_version
         AND l.expires_at>clock_timestamp() AND cmd.request_id=p.authorize_verify_key AND pg_xact_status(cmd.effect_xid)='committed'
     )
  THEN RAISE insufficient_privilege; END IF;

  SELECT * INTO settled FROM site_private.s49_ready_files ready WHERE (ready.site_id,ready.asset_id)=(p.site_id,p.asset_id);
  IF FOUND THEN
    IF (settled.native_version,settled.verifier_sha256,settled.upload_request_id)
       IS DISTINCT FROM (selected_version,proof_sha256,original_key)
    THEN RAISE EXCEPTION 'ASSET_CONFLICT' USING ERRCODE='PT409'; END IF;
  ELSE
    INSERT INTO site_private.s49_ready_files(site_id,asset_id,object_version,native_version,verifier_sha256,upload_request_id)
      VALUES(p.site_id,p.asset_id,f.object_version,selected_version,proof_sha256,original_key);
    INSERT INTO site_private.s49_file_receipts(site_id,request_id,asset_id,state)
      VALUES(p.site_id,original_key,p.asset_id,'ready');
  END IF;
  RETURN jsonb_build_object('requestId',original_key,'state','ready','assetId',p.asset_id);
END;
$fn$;

DO $acl$
DECLARE signature regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'site_private.s49_verifier_permit(uuid)'::regprocedure,
    'site_private.s49_authorize_verify(uuid,uuid,uuid,uuid,xid8,uuid)'::regprocedure,
    'site_private.s49_seal_verified_file(uuid,uuid,uuid,uuid,integer,text,text)'::regprocedure
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO ecv_s49_verifier_writer',signature);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,authenticator,service_role',signature);
  END LOOP;
END;
$acl$;
GRANT EXECUTE ON FUNCTION site_private.s49_authorize_verify(uuid,uuid,uuid,uuid,xid8,uuid),
  site_private.s49_seal_verified_file(uuid,uuid,uuid,uuid,integer,text,text) TO ecv_s49_verifier_login;
COMMIT;
