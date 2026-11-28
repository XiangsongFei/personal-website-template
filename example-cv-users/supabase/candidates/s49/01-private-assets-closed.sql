-- Review-only additive contract. Install while business/text/public/outbox are closed.
-- Existing S3.5 lifecycle and platform Storage must be qualified independently.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
     OR NOT EXISTS (SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  THEN RAISE EXCEPTION 'S49_CLOSED_INSTALL_REQUIRED'; END IF;
END;
$guard$;

CREATE TABLE site_private.s49_asset_runtime (
  singleton boolean PRIMARY KEY CHECK (singleton),
  enabled boolean NOT NULL CHECK (NOT enabled)
);
INSERT INTO site_private.s49_asset_runtime VALUES (true,false);

CREATE TABLE site_private.s49_files (
  site_id uuid NOT NULL REFERENCES site_data.sites(id) ON DELETE RESTRICT,
  asset_id uuid NOT NULL,
  object_version uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('avatar','image','pdf-zh','pdf-en')),
  display_name text NOT NULL CHECK (octet_length(display_name) BETWEEN 1 AND 240),
  byte_size integer NOT NULL CHECK (byte_size > 0 AND
    byte_size <= CASE WHEN kind IN ('avatar','image') THEN 65536 ELSE 5242880 END),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (site_id,asset_id),
  UNIQUE (site_id,asset_id,object_version)
);
-- Only an independently verified, version-qualified read can introduce a ready row.
-- No UPDATE/DELETE privilege is introduced for immutable metadata or evidence.
CREATE TABLE site_private.s49_ready_files (
  site_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  object_version uuid NOT NULL,
  native_version uuid NOT NULL,
  verifier_sha256 text NOT NULL CHECK (verifier_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (site_id,asset_id),
  FOREIGN KEY (site_id,asset_id,object_version)
    REFERENCES site_private.s49_files(site_id,asset_id,object_version) ON DELETE RESTRICT
);
CREATE TABLE site_private.s49_file_operations (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL,
  actor_uid uuid NOT NULL,
  actor_sid uuid NOT NULL,
  grant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('upload','reference')),
  asset_id uuid CHECK ((kind='upload')=(asset_id IS NOT NULL)),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (site_id,request_id),
  UNIQUE (site_id,request_id,asset_id),
  FOREIGN KEY (site_id,asset_id) REFERENCES site_private.s49_files(site_id,asset_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id,actor_uid) REFERENCES site_data.sites(id,owner_auth_user_id) ON DELETE RESTRICT
);
ALTER TABLE site_private.s49_ready_files
  ADD COLUMN upload_request_id uuid NOT NULL,
  ADD FOREIGN KEY (site_id,upload_request_id,asset_id)
    REFERENCES site_private.s49_file_operations(site_id,request_id,asset_id) ON DELETE RESTRICT;
CREATE TABLE site_private.s49_file_receipts (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL,
  asset_id uuid,
  revision bigint CHECK (revision BETWEEN 0 AND 9007199254740991),
  state text NOT NULL CHECK (state IN ('ready','failed')),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (site_id,request_id),
  FOREIGN KEY (site_id,request_id)
    REFERENCES site_private.s49_file_operations(site_id,request_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id,asset_id) REFERENCES site_private.s49_files(site_id,asset_id) ON DELETE RESTRICT
);
-- A revision is an append-only slot event. A NULL asset removes the active
-- reference while previous rows retain their FK to the immutable ready asset.
CREATE TABLE site_private.s49_file_revisions (
  site_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  request_id uuid NOT NULL,
  slot text NOT NULL CHECK (slot IN ('avatar','pdf-zh','pdf-en') OR
    slot ~ '^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  asset_id uuid,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (site_id,revision),
  UNIQUE (site_id,request_id),
  FOREIGN KEY (site_id,request_id)
    REFERENCES site_private.s49_file_operations(site_id,request_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id,asset_id) REFERENCES site_private.s49_ready_files(site_id,asset_id) ON DELETE RESTRICT
);
CREATE TABLE site_private.s49_file_audit (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL,
  revision bigint NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (site_id,request_id),
  FOREIGN KEY (site_id,revision) REFERENCES site_private.s49_file_revisions(site_id,revision) ON DELETE RESTRICT,
  FOREIGN KEY (site_id,request_id) REFERENCES site_private.s49_file_operations(site_id,request_id) ON DELETE RESTRICT
);
-- Future snapshot FK only. No publishing API, policies or privileges are added.
CREATE TABLE site_private.s49_snapshot_files (
  site_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  PRIMARY KEY (site_id,snapshot_id,asset_id),
  FOREIGN KEY (site_id,asset_id) REFERENCES site_private.s49_ready_files(site_id,asset_id) ON DELETE RESTRICT
);

DO $acl$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    's49_asset_runtime','s49_files','s49_ready_files','s49_file_operations',
    's49_file_receipts','s49_file_revisions','s49_file_audit','s49_snapshot_files'
  ] LOOP
    EXECUTE format('ALTER TABLE site_private.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE site_private.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON TABLE site_private.%I FROM PUBLIC,anon,authenticated,authenticator,service_role',name);
  END LOOP;
END;
$acl$;

-- Database-side reference transaction core. The eventual scoped writer must
-- lock current native qualification and use this function under a separately
-- reviewed private role. This candidate grants no client execution or RLS policy.
CREATE FUNCTION site_private.s49_reference_asset(
  target uuid, request_key uuid, basis bigint, slot_key text, desired uuid,
  intent_hash text, current_grant uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE
  who record;
  prior site_private.s49_file_operations%ROWTYPE;
  result site_private.s49_file_receipts%ROWTYPE;
  expected_kind text;
  current_revision bigint;
  current_asset uuid;
BEGIN
  SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
  IF NOT EXISTS (SELECT FROM site_private.s49_asset_runtime WHERE singleton AND enabled)
  THEN RAISE EXCEPTION 'S49_FILES_DISABLED' USING ERRCODE='PT503'; END IF;
  IF target IS NULL OR current_grant IS NULL OR NOT site_private.business_site_complete(target)
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  IF basis IS NULL OR basis NOT BETWEEN 0 AND 9007199254740991
     OR request_key IS NULL OR intent_hash IS NULL OR intent_hash !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
  -- Share the S4.7 site lock so attaching media cannot race project removal.
  PERFORM 1 FROM site_data.sites WHERE id=target FOR UPDATE;
  PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
  IF NOT EXISTS (SELECT FROM site_private.business_session_grants g
    WHERE g.id=current_grant AND g.auth_user_id=who.uid AND g.auth_session_id=who.sid
      AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'BUSINESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO prior FROM site_private.s49_file_operations o WHERE o.site_id=target AND o.request_id=request_key;
  IF FOUND THEN
    IF (prior.actor_uid,prior.actor_sid,prior.kind,prior.fingerprint)
      IS DISTINCT FROM (who.uid,who.sid,'reference',intent_hash)
    THEN RAISE EXCEPTION 'ASSET_CONFLICT' USING ERRCODE='PT409'; END IF;
    SELECT * INTO STRICT result FROM site_private.s49_file_receipts r WHERE r.site_id=target AND r.request_id=request_key;
    RETURN jsonb_strip_nulls(jsonb_build_object('requestId',request_key,'state',result.state,'assetId',result.asset_id,'revision',result.revision));
  END IF;
  SELECT coalesce(max(v.revision),0) INTO current_revision FROM site_private.s49_file_revisions v WHERE v.site_id=target;
  IF basis IS DISTINCT FROM current_revision
  THEN RAISE EXCEPTION 'ASSET_CONFLICT' USING ERRCODE='PT409'; END IF;

  IF slot_key IN ('avatar','pdf-zh','pdf-en') THEN
    expected_kind:=slot_key;
  ELSIF slot_key ~ '^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    expected_kind:='image';
    IF NOT EXISTS (
      SELECT FROM (SELECT v.content FROM site_private.resume_text_revisions v
        WHERE v.site_id=target AND v.section='projects' ORDER BY v.revision DESC LIMIT 1) latest
        CROSS JOIN LATERAL site_private.resume_text_ids('projects',latest.content) item
        WHERE item.record_scope='row' AND item.record_id=substr(slot_key,9)::uuid
    ) THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
  ELSE RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
  END IF;
  IF desired IS NOT NULL AND NOT EXISTS (
    SELECT FROM site_private.s49_files f JOIN site_private.s49_ready_files r USING (site_id,asset_id)
    WHERE f.site_id=target AND f.asset_id=desired AND f.kind=expected_kind
  ) THEN RAISE EXCEPTION 'ASSET_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
  INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,fingerprint)
    VALUES (target,request_key,who.uid,who.sid,current_grant,'reference',intent_hash);
  SELECT v.asset_id INTO current_asset FROM site_private.s49_file_revisions v WHERE v.site_id=target AND v.slot=slot_key ORDER BY v.revision DESC LIMIT 1;
  IF current_asset IS DISTINCT FROM desired THEN
    current_revision:=current_revision+1;
    INSERT INTO site_private.s49_file_revisions (site_id,revision,request_id,slot,asset_id)
      VALUES (target,current_revision,request_key,slot_key,desired);
    INSERT INTO site_private.s49_file_audit(site_id,request_id,revision) VALUES (target,request_key,current_revision);
  END IF;
  INSERT INTO site_private.s49_file_receipts (site_id,request_id,asset_id,revision,state)
    VALUES (target,request_key,desired,current_revision,'ready');
  RETURN jsonb_strip_nulls(jsonb_build_object('requestId',request_key,'state','ready','assetId',desired,'revision',current_revision));
END;
$fn$;
REVOKE ALL ON FUNCTION site_private.s49_reference_asset(uuid,uuid,bigint,text,uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
COMMIT;
