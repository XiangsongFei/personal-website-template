-- Closed local candidate. This file adds no login, ACL, Storage policy or
-- activation. It is not a replacement for the three qualified commands.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses')<>''
     OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
     OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime
       WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  THEN RAISE EXCEPTION 'S49_CLOSED_ISOLATED_TARGET_REQUIRED' USING ERRCODE='42501'; END IF;
END;
$guard$;

CREATE TABLE site_private.s49_native_runs (
  id uuid PRIMARY KEY,
  project_ref text NOT NULL,
  auth_issuer text NOT NULL,
  opens_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  closed_at timestamptz,
  generation text NOT NULL REFERENCES site_private.proof_generations(key_id) ON DELETE RESTRICT,
  worker_uid uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  worker_sid uuid NOT NULL,
  CHECK (isfinite(opens_at) AND isfinite(expires_at) AND opens_at<expires_at AND expires_at<=opens_at+interval '20 minutes')
);
CREATE UNIQUE INDEX s49_single_native_window ON site_private.s49_native_runs ((closed_at IS NULL))
  WHERE closed_at IS NULL;

-- All original keys and the complete scope are immutable in the lease path.
-- A native request trace is reserved before Storage's first RLS evaluation.
CREATE TABLE site_private.s49_native_permits (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES site_private.s49_native_runs(id) ON DELETE RESTRICT,
  site_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  owner_uid uuid NOT NULL,
  owner_sid uuid NOT NULL,
  grant_id uuid NOT NULL REFERENCES site_private.business_session_grants(id) ON DELETE RESTRICT,
  issued_proof_id uuid NOT NULL REFERENCES site_private.grant_proofs(proof_id) ON DELETE RESTRICT,
  prepare_key uuid NOT NULL,
  claim_key uuid NOT NULL UNIQUE,
  authorize_verify_key uuid NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  revoked_at timestamptz,
  UNIQUE (run_id,site_id,asset_id),
  CHECK (prepare_key<>claim_key AND prepare_key<>authorize_verify_key AND claim_key<>authorize_verify_key),
  FOREIGN KEY (site_id,prepare_key,asset_id)
    REFERENCES site_private.s49_file_operations(site_id,request_id,asset_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id,owner_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
-- The qualified command path records the originally dispatched command and
-- its transaction, never a retry under another key.
CREATE TABLE site_private.s49_native_commands (
  permit_id uuid NOT NULL REFERENCES site_private.s49_native_permits(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('prepare','claim','authorize-verify')),
  request_id uuid NOT NULL UNIQUE,
  effect_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (permit_id,action)
);

CREATE TABLE site_private.s49_native_leases (
  id uuid PRIMARY KEY,
  permit_id uuid NOT NULL REFERENCES site_private.s49_native_permits(id) ON DELETE RESTRICT,
  trace_id uuid NOT NULL UNIQUE,
  operation text NOT NULL CHECK (operation IN ('create','verify','read')),
  native_version uuid,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  CHECK ((operation='create')=(native_version IS NULL))
);
CREATE UNIQUE INDEX s49_one_create_or_verify_per_permit ON site_private.s49_native_leases(permit_id,operation)
  WHERE operation IN ('create','verify');

DO $deny$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['s49_native_runs','s49_native_permits','s49_native_commands','s49_native_leases'] LOOP
    EXECUTE format('ALTER TABLE site_private.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE site_private.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON TABLE site_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role',name);
  END LOOP;
END;
$deny$;

-- Exact Storage-side scope. Deliberately not usable by PostgREST, or by a
-- general authenticated SQL login. Authorization includes the current native
-- JWT, both current sessions, prepared asset, issued Grant and proof.
-- GoTrue owns these RLS-enabled relations. Use the existing trusted identity
-- owner for this boolean probe. No Auth policy, role or ACL is changed.
CREATE FUNCTION site_private.s49_live_auth_session(actor_uid uuid,actor_sid uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $auth$
BEGIN
  IF current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR actor_uid IS NULL OR actor_sid IS NULL
    OR NOT coalesce(CASE session_user
      WHEN 'ecv_s3_internal_api_login' THEN current_setting('role',true)='authenticated'
      WHEN 'supabase_storage_admin' THEN current_setting('role',true)='authenticated'
        OR (current_setting('role',true)='ecv_s49_storage_service'
          AND current_setting('storage.operation',true)='storage.object.upload'
          AND current_setting('request.method',true)='POST')
      WHEN 'ecv_s49_verifier_login' THEN current_setting('role',true)='none'
      ELSE false END,false)
  THEN RETURN false; END IF;
  RETURN EXISTS(
    SELECT FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
    WHERE (s.id,s.user_id)=(actor_sid,actor_uid)
      AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
      AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
      AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
  );
END;
$auth$;
ALTER FUNCTION site_private.s49_live_auth_session(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION site_private.s49_live_auth_session(uuid,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION site_private.s49_native_lease_scope(
  storage_bucket text, storage_name text, selected_version text, expected_operation text, registry_owner text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $scope$
DECLARE
  c jsonb;
  h jsonb;
  wall timestamptz;
  native_operation text;
  execution_role text:=current_setting('role',true);
  registry boolean:=registry_owner IS NOT NULL;
BEGIN
  IF session_user<>'supabase_storage_admin'
     OR execution_role IS DISTINCT FROM (CASE WHEN registry THEN 'ecv_s49_storage_service' ELSE 'authenticated' END)
     OR (registry AND (expected_operation IS DISTINCT FROM 'create'
       OR current_setting('request.path',true) IS DISTINCT FROM '/object/'||storage_bucket||'/'||storage_name))
     OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses')<>'' OR current_setting('transaction_isolation')<>'read committed'
     OR storage_bucket IS DISTINCT FROM 'users-site-assets-private'
     OR expected_operation IS NULL OR expected_operation NOT IN ('create','verify','read')
  THEN RETURN false; END IF;

  BEGIN
    c:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
    h:=nullif(current_setting('request.headers',true),'')::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN RETURN false;
  END;
  IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR jsonb_typeof(h) IS DISTINCT FROM 'object'
    THEN RETURN false; END IF;

  wall:=clock_timestamp();
  IF registry THEN
    -- The stock service scope carries only its internal role. The upload
    -- lease was bound by the caller and the stock uploader probes that
    -- caller's RLS again inside the final transaction.
    IF c IS DISTINCT FROM jsonb_build_object('role',execution_role) THEN RETURN false; END IF;
  ELSE
    IF c->>'aud' IS DISTINCT FROM 'authenticated' OR c->>'role' IS DISTINCT FROM 'authenticated'
       OR c->'is_anonymous' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(c->'amr') IS DISTINCT FROM 'array'
       OR coalesce(c->>'exp','') !~ '^[0-9]{1,12}$'
       OR NOT EXISTS(SELECT FROM jsonb_array_elements(c->'amr') v WHERE v->>'method'='password')
       OR EXISTS(SELECT FROM jsonb_array_elements(c->'amr') v WHERE v->>'method' IN ('otp','recovery'))
    THEN RETURN false; END IF;
    IF (c->>'exp')::bigint<=extract(epoch FROM wall) THEN RETURN false; END IF;
  END IF;

  native_operation:=current_setting('storage.operation',true);
  IF expected_operation='create' THEN
    IF native_operation IS DISTINCT FROM 'storage.object.upload' OR current_setting('request.method',true) IS DISTINCT FROM 'POST'
      OR h->>'x-upsert' IS DISTINCT FROM 'false' OR selected_version IS NOT NULL
    THEN RETURN false; END IF;
  ELSIF native_operation IS DISTINCT FROM 'storage.object.get_authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'GET' OR selected_version IS NULL
  THEN RETURN false; END IF;

  RETURN EXISTS (
    SELECT FROM site_private.s49_native_leases l
    JOIN site_private.s49_native_permits p ON p.id=l.permit_id
    JOIN site_private.s49_native_runs r ON r.id=p.run_id
    JOIN site_private.s49_native_commands prep ON (prep.permit_id,prep.action,prep.request_id)=(p.id,'prepare',p.prepare_key)
    JOIN site_private.s49_native_commands claim ON (claim.permit_id,claim.action,claim.request_id)=(p.id,'claim',p.claim_key)
    JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(p.site_id,p.asset_id)
    JOIN site_private.s49_file_operations o ON (o.site_id,o.request_id,o.asset_id)=(p.site_id,p.prepare_key,p.asset_id)
    JOIN site_private.business_runtime b ON b.singleton
    JOIN site_private.text_publication_runtime t ON t.singleton
    JOIN site_private.business_session_grants g ON g.id=p.grant_id
    JOIN site_private.user_security_state u ON u.auth_user_id=p.owner_uid
    JOIN site_private.proof_generations gen ON gen.key_id=r.generation
    JOIN site_private.grant_proofs proof ON proof.proof_id=p.issued_proof_id
    JOIN site_data.sites site ON (site.id,site.owner_auth_user_id)=(p.site_id,p.owner_uid)
    JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(p.site_id,p.owner_uid)
    JOIN site_data.site_publications pub ON pub.site_id=p.site_id AND pub.state='unpublished'
    WHERE l.trace_id::text=h->>'sb-request-id' AND l.operation=expected_operation
      AND l.native_version::text IS NOT DISTINCT FROM selected_version
      AND prep.effect_xid<>claim.effect_xid AND pg_xact_status(prep.effect_xid)='committed'
      AND pg_xact_status(claim.effect_xid)='committed'
      AND (expected_operation<>'verify' OR EXISTS (
        SELECT FROM site_private.s49_native_commands verify
        WHERE (verify.permit_id,verify.action,verify.request_id)=(p.id,'authorize-verify',p.authorize_verify_key)
          AND verify.effect_xid NOT IN (prep.effect_xid,claim.effect_xid)
          AND pg_xact_status(verify.effect_xid)='committed'))
      AND r.closed_at IS NULL AND p.revoked_at IS NULL AND r.opens_at<=wall
      AND wall<least(r.expires_at,p.expires_at,l.expires_at,gen.verify_until,g.expires_at,g.absolute_expires_at)
      AND gen.revoked_at IS NULL AND gen.not_before<=wall
      AND p.owner_uid<>r.worker_uid AND p.owner_sid<>r.worker_sid
      AND NOT b.enabled AND NOT b.proof_verifier_ready AND NOT t.write_enabled AND NOT t.public_read_enabled AND NOT t.outbox_enabled
      AND r.project_ref=b.project_ref AND r.auth_issuer=b.auth_issuer AND (registry OR c->>'iss'=r.auth_issuer)
      AND (g.auth_user_id,g.auth_session_id,g.security_epoch)=(p.owner_uid,p.owner_sid,u.security_epoch)
      AND g.purpose='business' AND g.revoked_at IS NULL AND greatest(g.issued_at,g.last_renewed_at)<=wall
      AND g.issuer_version='r3-ticket-v1:'||r.generation AND u.business_enabled AND NOT u.security_hold AND u.hold_reason='none'
      AND proof.action='issue' AND proof.consumed_at IS NOT NULL AND proof.grant_result->>'grant_id'=g.id::text
      AND (proof.auth_user_id,proof.auth_session_id,proof.security_epoch,proof.project_ref,proof.key_id)=
          (p.owner_uid,p.owner_sid,u.security_epoch,r.project_ref,r.generation)
      AND site.status='active' AND site.deleted_at IS NULL AND m.role='owner' AND m.state='active'
      AND (o.actor_uid,o.actor_sid,o.grant_id,o.kind)=(p.owner_uid,p.owner_sid,p.grant_id,'upload')
      AND site_private.s49_live_auth_session(p.owner_uid,p.owner_sid)
      AND site_private.s49_live_auth_session(r.worker_uid,r.worker_sid)
      AND storage_name=p.site_id::text||'/'||p.asset_id::text||'/'||f.object_version::text||
        CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END
      AND (
        (expected_operation='read' AND (c->>'sub',c->>'session_id')=(p.owner_uid::text,p.owner_sid::text)
          AND EXISTS(SELECT FROM site_private.s49_ready_files ready
            WHERE (ready.site_id,ready.asset_id,ready.native_version)=(p.site_id,p.asset_id,l.native_version)))
        OR (expected_operation IN ('create','verify')
          AND ((registry AND registry_owner=r.worker_uid::text AND NOT EXISTS(
            SELECT FROM site_private.s49_native_creations created WHERE created.permit_id=p.id))
            OR (NOT registry AND (c->>'sub',c->>'session_id')=(r.worker_uid::text,r.worker_sid::text))))
      )
  );
END;
$scope$;
REVOKE ALL ON FUNCTION site_private.s49_native_lease_scope(text,text,text,text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
