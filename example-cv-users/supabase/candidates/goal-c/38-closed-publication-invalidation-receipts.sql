-- Add a durable receipt and revision floor for the uncached visitor projection.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE roles oid[]:=ARRAY['ecv_s3_owner'::regrole::oid,'ecv_owner_projection_reader'::regrole::oid];
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_roles WHERE oid=ANY(roles) AND NOT
        (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))<>2
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=ANY(roles))<>2
    OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=ANY(roles)
        AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR EXISTS(SELECT FROM unnest(roles) r(oid)
        WHERE pg_has_role(current_user,r.oid,'USAGE') OR pg_has_role(current_user,r.oid,'SET'))
 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_INSTALL_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner,ecv_owner_projection_reader TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

DO $predecessors$
BEGIN
 IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT outbox_enabled)
    OR NOT EXISTS(SELECT FROM site_private.owner_release_runtime WHERE singleton AND NOT read_enabled AND NOT write_enabled)
    OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid='site_api.read_owner_public_release(text)'::regprocedure
        AND p.proowner='ecv_owner_projection_reader'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='037e9effbb36fa2de222feac9bba434f687ffc7a2495fe4eb19ddeed20a29e79')
    OR (SELECT count(*) FROM pg_class WHERE oid IN ('site_private.publication_outbox'::regclass,
        'site_private.text_publication_runtime'::regclass,'site_data.site_publications'::regclass)
        AND relowner='ecv_s3_owner'::regrole AND relrowsecurity AND relforcerowsecurity)<>3
 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_PREDECESSOR'; END IF;
END;
$predecessors$;

CREATE ROLE ecv_owner_invalidation_recorder NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE ecv_owner_invalidation_login NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ecv_owner_invalidation_recorder TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

SET LOCAL ROLE ecv_s3_owner;
CREATE TABLE site_private.publication_invalidation_receipts(
 event_id uuid PRIMARY KEY REFERENCES site_private.publication_outbox(id) ON DELETE RESTRICT,
 site_id uuid NOT NULL REFERENCES site_data.sites(id) ON DELETE RESTRICT,
 event_revision bigint NOT NULL CHECK(event_revision>0),
 observed_revision bigint NOT NULL CHECK(observed_revision>=event_revision),
 event_type text NOT NULL CHECK(event_type IN ('published','unpublished')),
 body_sha256 text NOT NULL CHECK(body_sha256~'^[0-9a-f]{64}$'),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX publication_invalidation_site_revision
 ON site_private.publication_invalidation_receipts(site_id,observed_revision);
ALTER TABLE site_private.publication_invalidation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_private.publication_invalidation_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON site_private.publication_invalidation_receipts FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER publication_invalidation_receipts_immutable BEFORE UPDATE OR DELETE ON site_private.publication_invalidation_receipts
 FOR EACH ROW EXECUTE FUNCTION site_private.reject_mutation();
CREATE TRIGGER publication_invalidation_receipts_no_truncate BEFORE TRUNCATE ON site_private.publication_invalidation_receipts
 EXECUTE FUNCTION site_private.reject_mutation();

GRANT USAGE ON SCHEMA site_private,site_data TO ecv_owner_invalidation_recorder;
GRANT CREATE ON SCHEMA site_private TO ecv_owner_invalidation_recorder;
GRANT USAGE ON SCHEMA site_private TO ecv_owner_invalidation_login;
GRANT SELECT(singleton,outbox_enabled) ON site_private.text_publication_runtime TO ecv_owner_invalidation_recorder;
GRANT SELECT(id,site_id,publication_revision,event_type,state,dispatch_started_at,lease_until)
 ON site_private.publication_outbox TO ecv_owner_invalidation_recorder;
GRANT SELECT(site_id,publication_revision,state) ON site_data.site_publications TO ecv_owner_invalidation_recorder;
GRANT SELECT,INSERT ON site_private.publication_invalidation_receipts TO ecv_owner_invalidation_recorder;
GRANT SELECT(site_id,observed_revision) ON site_private.publication_invalidation_receipts TO ecv_owner_projection_reader;
GRANT CREATE ON SCHEMA site_api TO ecv_owner_projection_reader;
CREATE POLICY invalidation_gate_read ON site_private.text_publication_runtime FOR SELECT TO ecv_owner_invalidation_recorder USING(singleton);
CREATE POLICY invalidation_dispatch_read ON site_private.publication_outbox FOR SELECT TO ecv_owner_invalidation_recorder
 USING(state='leased' AND dispatch_started_at IS NOT NULL);
CREATE POLICY invalidation_pointer_read ON site_data.site_publications FOR SELECT TO ecv_owner_invalidation_recorder USING(true);
CREATE POLICY invalidation_receipt_read ON site_private.publication_invalidation_receipts FOR SELECT TO ecv_owner_invalidation_recorder USING(true);
CREATE POLICY invalidation_receipt_insert ON site_private.publication_invalidation_receipts FOR INSERT TO ecv_owner_invalidation_recorder
 WITH CHECK(session_user='ecv_owner_invalidation_login');
CREATE POLICY invalidation_floor_read ON site_private.publication_invalidation_receipts FOR SELECT TO ecv_owner_projection_reader USING(true);
RESET ROLE;

SET LOCAL ROLE ecv_owner_invalidation_recorder;
CREATE FUNCTION site_private.accept_publication_invalidation(event_key uuid,site_key uuid,event_rev bigint,event_kind text,body_hash text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE current_rev bigint; current_state text;
BEGIN
 IF session_user<>'ecv_owner_invalidation_login' OR current_setting('role')<>'none'
    OR current_setting('transaction_isolation')<>'read committed' THEN RAISE insufficient_privilege; END IF;
 IF event_key IS NULL OR site_key IS NULL OR event_rev IS NULL OR event_rev NOT BETWEEN 1 AND 9007199254740991
    OR event_kind IS NULL OR event_kind NOT IN ('published','unpublished') OR body_hash IS DISTINCT FROM
      encode(sha256(convert_to(format('{"event_id":"%s","site_id":"%s","publication_revision":%s,"event_type":"%s"}',
        event_key,site_key,event_rev,event_kind),'UTF8')),'hex') THEN RAISE invalid_parameter_value; END IF;
 IF NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND outbox_enabled)
 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_CLOSED' USING ERRCODE='PT503'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('publication-invalidation:'||event_key::text,0));
 IF EXISTS(SELECT FROM site_private.publication_invalidation_receipts
     WHERE (event_id,site_id,event_revision,event_type,body_sha256)=(event_key,site_key,event_rev,event_kind,body_hash))
 THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT FROM site_private.publication_outbox b
     WHERE (b.id,b.site_id,b.publication_revision,b.event_type)=(event_key,site_key,event_rev,event_kind)
       AND b.state='leased' AND b.dispatch_started_at IS NOT NULL AND b.lease_until>clock_timestamp())
 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
 SELECT publication_revision,state INTO current_rev,current_state FROM site_data.site_publications WHERE site_id=site_key;
 IF NOT FOUND OR current_rev<event_rev OR current_rev=event_rev AND current_state<>event_kind
 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_NOT_AVAILABLE' USING ERRCODE='PT404'; END IF;
 INSERT INTO site_private.publication_invalidation_receipts(event_id,site_id,event_revision,observed_revision,event_type,body_sha256)
 VALUES(event_key,site_key,event_rev,current_rev,event_kind,body_hash);
 RETURN true;
END;
$fn$;
REVOKE ALL ON FUNCTION site_private.accept_publication_invalidation(uuid,uuid,bigint,text,text)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION site_private.accept_publication_invalidation(uuid,uuid,bigint,text,text)
 TO ecv_owner_invalidation_login;
RESET ROLE;

SET LOCAL ROLE ecv_owner_projection_reader;
DO $fence$
DECLARE definition text;
 anchor text:=' projection:=release.snapshot;';
BEGIN
 SELECT pg_get_functiondef('site_api.read_owner_public_release(text)'::regprocedure) INTO STRICT definition;
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_PROJECTION'; END IF;
 EXECUTE replace(definition,anchor,$floor$ IF EXISTS(SELECT FROM site_private.publication_invalidation_receipts f
   WHERE f.site_id=release.site_id AND f.observed_revision>release.publication_revision)
 THEN RAISE EXCEPTION 'PUBLIC_NOT_FOUND' USING ERRCODE='PT404'; END IF;
 projection:=release.snapshot;$floor$);
END;
$fence$;
RESET ROLE;
SET LOCAL ROLE ecv_s3_owner;
REVOKE CREATE ON SCHEMA site_private FROM ecv_owner_invalidation_recorder;
REVOKE CREATE ON SCHEMA site_api FROM ecv_owner_projection_reader;
RESET ROLE;

DO $closed$
DECLARE login_role oid:='ecv_owner_invalidation_login'::regrole::oid;
BEGIN
 IF EXISTS(SELECT FROM site_private.publication_invalidation_receipts)
    OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT outbox_enabled)
    OR EXISTS(SELECT FROM pg_roles WHERE oid=login_role AND
       (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
    OR EXISTS(SELECT FROM pg_auth_members WHERE member=login_role OR roleid=login_role
       AND (member<>'postgres'::regrole OR grantor<>10 OR NOT admin_option OR inherit_option OR set_option))
    OR has_table_privilege(login_role,'site_private.publication_invalidation_receipts','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege(login_role,'site_private.publication_outbox','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'PUBLICATION_INVALIDATION_MUST_REMAIN_CLOSED'; END IF;
END;
$closed$;
REVOKE ecv_owner_invalidation_recorder,ecv_owner_projection_reader,ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
