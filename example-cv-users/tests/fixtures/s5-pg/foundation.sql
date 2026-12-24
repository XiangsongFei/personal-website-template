-- Disposable, Unix-only integration schema for the existing J5/J6 candidates.
-- This fixture supplies the local identity and text data normally owned by S3/S4.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$
BEGIN
 IF current_database()<>'ecv_s49_r02' OR current_setting('listen_addresses')<>''
    OR inet_server_addr() IS NOT NULL OR current_setting('ecv.s5_target',true) IS DISTINCT FROM 'local-text-only'
    OR current_setting('server_version_num')<>'170012' OR to_regnamespace('site_private') IS NOT NULL
 THEN RAISE EXCEPTION 'S5_REQUIRES_EMPTY_LOCAL_DATABASE'; END IF;
END $$;
CREATE ROLE ecv_s3_owner NOLOGIN;
CREATE ROLE ecv_s3_command_writer NOLOGIN;
CREATE ROLE ecv_s36_public_reader NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE authenticator NOLOGIN;
CREATE ROLE s5_gateway LOGIN NOINHERIT;
CREATE ROLE s5_visitor LOGIN NOINHERIT;
CREATE ROLE s5_identity LOGIN NOINHERIT;
CREATE ROLE s5_session_guard NOLOGIN NOINHERIT;
REVOKE ALL ON DATABASE ecv_s49_r02 FROM PUBLIC;
GRANT CONNECT ON DATABASE ecv_s49_r02 TO s5_gateway,s5_identity,s5_visitor;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA site_data AUTHORIZATION ecv_s3_owner;
CREATE SCHEMA site_private AUTHORIZATION ecv_s3_owner;
CREATE SCHEMA site_api AUTHORIZATION ecv_s3_owner;
GRANT USAGE ON SCHEMA site_api TO s5_gateway,s5_visitor,s5_identity;
GRANT USAGE ON SCHEMA extensions,site_data,site_private,site_api TO ecv_s3_command_writer,ecv_s36_public_reader;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE TABLE site_private.business_runtime(singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean, proof_verifier_ready boolean);
CREATE TABLE site_private.text_publication_runtime(singleton boolean PRIMARY KEY CHECK(singleton),write_enabled boolean,public_read_enabled boolean,outbox_enabled boolean);
CREATE TABLE site_private.resume_text_runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean);
CREATE TABLE site_private.s411_publication_runtime(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean);
INSERT INTO site_private.business_runtime VALUES(true,false,false);
INSERT INTO site_private.text_publication_runtime VALUES(true,false,false,false);
INSERT INTO site_private.resume_text_runtime VALUES(true,false);
INSERT INTO site_private.s411_publication_runtime VALUES(true,false);
CREATE TABLE site_data.sites(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_auth_user_id uuid NOT NULL UNIQUE,
 draft_revision bigint NOT NULL DEFAULT 0, UNIQUE(id,owner_auth_user_id)
);
CREATE TABLE site_private.local_sessions(
 uid uuid REFERENCES site_data.sites(owner_auth_user_id),sid uuid PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE TABLE site_private.resume_text_revisions(
 site_id uuid NOT NULL REFERENCES site_data.sites,section text NOT NULL,revision bigint NOT NULL CHECK(revision>0),
 content jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(site_id,section,revision)
);
CREATE TABLE site_private.resume_text_receipts(
 site_id uuid NOT NULL,request_id uuid NOT NULL,actor_sid uuid NOT NULL,section text NOT NULL,
 basis bigint NOT NULL,revision bigint NOT NULL,digest text NOT NULL,PRIMARY KEY(site_id,request_id),
 FOREIGN KEY(site_id,section,revision) REFERENCES site_private.resume_text_revisions
);
CREATE TABLE site_private.resume_text_record_ids(record_id uuid PRIMARY KEY, site_id uuid NOT NULL REFERENCES site_data.sites,
 section text NOT NULL,record_scope text NOT NULL);
-- J5 text version shape. No asset tables, storage emulation or attachment access.
CREATE TABLE site_private.j5_site_versions(
 site_id uuid NOT NULL,version_id uuid NOT NULL DEFAULT gen_random_uuid(),name text NOT NULL,
 actor_uid uuid NOT NULL,actor_sid uuid NOT NULL,request_id uuid NOT NULL,request_digest text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),basis jsonb NOT NULL,material jsonb NOT NULL,
 PRIMARY KEY(site_id,version_id),UNIQUE(site_id,request_id),
 FOREIGN KEY(site_id,actor_uid) REFERENCES site_data.sites(id,owner_auth_user_id)
);
CREATE TABLE site_data.site_domains(site_id uuid PRIMARY KEY REFERENCES site_data.sites,hostname_normalized text UNIQUE NOT NULL,
 state text NOT NULL,is_primary boolean NOT NULL,verified_at timestamptz NOT NULL);
CREATE TABLE site_data.published_snapshots(site_id uuid REFERENCES site_data.sites,id uuid DEFAULT gen_random_uuid(),
 source_draft_revision bigint,schema_version bigint,payload jsonb,digest text,digest_encoding text,
 published_by uuid,created_at timestamptz,s411_extended boolean,PRIMARY KEY(site_id,id));
CREATE TABLE site_data.site_publications(site_id uuid PRIMARY KEY REFERENCES site_data.sites,
 publication_revision bigint NOT NULL DEFAULT 0,state text NOT NULL DEFAULT 'unpublished',snapshot_id uuid,
 changed_at timestamptz,changed_by uuid,FOREIGN KEY(site_id,snapshot_id) REFERENCES site_data.published_snapshots,
 CHECK((state='published')=(snapshot_id IS NOT NULL)));
CREATE TABLE site_private.s411_snapshot_text(site_id uuid,snapshot_id uuid,basis jsonb,material jsonb,public_text jsonb,
 PRIMARY KEY(site_id,snapshot_id),UNIQUE(site_id,basis),FOREIGN KEY(site_id,snapshot_id) REFERENCES site_data.published_snapshots);
CREATE TABLE site_private.operation_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),site_id uuid REFERENCES site_data.sites,
 actor_auth_user_id uuid,actor_session_id uuid,operation text,request_id uuid,payload_digest text,state text,
 result_schema_version bigint,result jsonb,expires_at timestamptz,digest_encoding text,canonical_request text,
 basis_draft_revision bigint,basis_publication_revision bigint,created_at timestamptz DEFAULT clock_timestamp(),UNIQUE(site_id,request_id));
CREATE TABLE site_private.publication_revisions(site_id uuid,publication_revision bigint,previous_revision bigint,state text,
 snapshot_id uuid,operation_id uuid UNIQUE REFERENCES site_private.operation_requests,changed_at timestamptz,changed_by uuid,
 PRIMARY KEY(site_id,publication_revision),FOREIGN KEY(site_id,snapshot_id) REFERENCES site_data.published_snapshots);
CREATE TABLE site_private.text_publication_audit(site_id uuid,operation_id uuid PRIMARY KEY,actor_auth_user_id uuid,
 actor_session_id uuid,action text,draft_revision bigint,publication_revision bigint,created_at timestamptz);
CREATE TABLE site_private.publication_outbox(site_id uuid,publication_revision bigint,operation_id uuid,event_type text,
 next_attempt_at timestamptz,created_at timestamptz,updated_at timestamptz,PRIMARY KEY(site_id,publication_revision));

GRANT SELECT ON site_private.business_runtime,site_private.s411_publication_runtime,
 site_private.text_publication_runtime,site_private.resume_text_runtime,site_private.local_sessions TO ecv_s3_command_writer;
GRANT SELECT,UPDATE(draft_revision) ON site_data.sites TO ecv_s3_command_writer;
GRANT SELECT,UPDATE ON site_data.site_publications TO ecv_s3_command_writer;
GRANT SELECT,INSERT,UPDATE(state) ON site_data.site_domains TO ecv_s3_command_writer;
GRANT SELECT,INSERT ON site_private.resume_text_revisions,site_private.resume_text_receipts,site_private.resume_text_record_ids,
 site_private.j5_site_versions,site_private.s411_snapshot_text,site_private.operation_requests,site_data.published_snapshots,
 site_private.publication_revisions,site_private.text_publication_audit,site_private.publication_outbox TO ecv_s3_command_writer;
GRANT SELECT ON site_data.site_publications,site_data.site_domains,site_private.text_publication_runtime TO ecv_s36_public_reader;
GRANT USAGE ON SCHEMA site_private TO s5_identity;
GRANT INSERT ON site_private.local_sessions TO s5_identity;
GRANT DELETE,SELECT(sid,uid) ON site_private.local_sessions TO s5_identity;
CREATE FUNCTION site_private.request_uid() RETURNS uuid LANGUAGE sql STABLE AS
 $$ SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
CREATE FUNCTION site_private.business_qualified() RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT FROM site_private.local_sessions s,site_private.business_runtime b
   WHERE b.enabled AND s.uid=site_private.request_uid() AND s.expires_at>clock_timestamp()
     AND s.sid=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid)
$$;
CREATE FUNCTION site_private.business_site_complete(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM site_data.sites WHERE id=target AND owner_auth_user_id=site_private.request_uid())
$$;
-- Serialize revocation with saves/releases without granting the writer any
-- mutation rights on session rows. This role has no login or membership.
GRANT USAGE ON SCHEMA site_private TO s5_session_guard;
GRANT SELECT,UPDATE(expires_at) ON site_private.local_sessions TO s5_session_guard;
GRANT SELECT ON site_private.business_runtime TO s5_session_guard;
GRANT EXECUTE ON FUNCTION site_private.request_uid(),site_private.business_qualified() TO s5_session_guard;
CREATE FUNCTION site_private.lock_business_qualification() RETURNS TABLE(uid uuid,sid uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT site_private.business_qualified() THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT s.uid,s.sid FROM site_private.local_sessions s
    WHERE s.uid=site_private.request_uid() AND s.sid=(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid
      AND s.expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END $$;
ALTER FUNCTION site_private.lock_business_qualification() OWNER TO s5_session_guard;
REVOKE EXECUTE ON FUNCTION site_private.lock_business_qualification() FROM PUBLIC;
CREATE FUNCTION site_private.s36_assert_authority(target uuid,u uuid,s uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF NOT site_private.business_site_complete(target) OR NOT site_private.business_qualified()
   OR (u,s) IS DISTINCT FROM (site_private.request_uid(),(current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid)
 THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE FUNCTION site_private.resume_text_authorize(target uuid,k text) RETURNS record LANGUAGE plpgsql AS $$
DECLARE who record;
BEGIN
 SELECT * INTO STRICT who FROM site_private.lock_business_qualification();
 PERFORM site_private.s36_assert_authority(target,who.uid,who.sid);
 IF NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE enabled) THEN RAISE SQLSTATE 'PT503'; END IF;
 RETURN who;
END $$;
CREATE FUNCTION site_private.s411_assert_publication(target uuid,u uuid,s uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM site_private.s36_assert_authority(target,u,s);
 IF NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE enabled) THEN RAISE SQLSTATE 'PT503'; END IF;
END $$;
CREATE FUNCTION site_private.s36_uint(v jsonb) RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR v::text !~ '^[0-9]{1,16}$' OR v::text::bigint>9007199254740991
 THEN RAISE invalid_parameter_value; END IF;
 RETURN v::text::bigint;
END $$;
CREATE FUNCTION site_private.s36_history_js(target uuid,rev bigint) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN rev=0 THEN '{"schema_version":1,"entries":[]}' ELSE
 (SELECT content::text FROM site_private.resume_text_revisions WHERE site_id=target AND section='introduction' AND revision=rev) END
$$;
CREATE FUNCTION site_private.s411_public_text(data jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_build_object('introduction',data#>'{introduction,entries,0,translations}',
   'zh',data#>'{sections,profile,content,translations,zh,name}','en',data#>'{sections,profile,content,translations,en,name}')
$$;
CREATE FUNCTION site_private.s36_public_site_visible(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE public_read_enabled)
 AND EXISTS(SELECT FROM site_data.site_publications WHERE site_id=target AND state='published')
$$;
CREATE FUNCTION site_private.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE insufficient_privilege; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA site_private TO ecv_s3_command_writer;
GRANT EXECUTE ON FUNCTION site_private.s36_public_site_visible(uuid) TO ecv_s36_public_reader;
DO $$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['resume_text_revisions','resume_text_receipts','resume_text_record_ids','j5_site_versions',
    's411_snapshot_text','operation_requests','publication_revisions','text_publication_audit','publication_outbox'] LOOP
  EXECUTE format('ALTER TABLE site_private.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('ALTER TABLE site_private.%I FORCE ROW LEVEL SECURITY',rel);
  EXECUTE format('CREATE POLICY own ON site_private.%I TO ecv_s3_command_writer USING
    (site_private.business_site_complete(site_id) AND site_private.business_qualified())',rel);
 END LOOP;
END $$;
COMMIT;
