-- Independent activation for the pre-approved *.sites.example-cv.com route.
-- Requires verified DNS, TLS and Worker routing. Verify while all release lanes are closed.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL createrole_self_grant='';
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

DO $install$
DECLARE owner_role oid:='ecv_s3_owner'::regrole::oid;
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
    OR current_setting('server_version_num')<>'170011'
    OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin' AND rolsuper)
    OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls AND NOT rolsuper)
    OR (SELECT count(*) FROM pg_auth_members WHERE roleid=owner_role)<>1
    OR NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid=owner_role
        AND member='postgres'::regrole AND grantor=10 AND admin_option AND NOT inherit_option AND NOT set_option)
    OR pg_has_role(current_user,owner_role,'USAGE') OR pg_has_role(current_user,owner_role,'SET')
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_ACTIVATION_SCOPE'; END IF;
END;
$install$;
GRANT ecv_s3_owner TO postgres WITH ADMIN FALSE,INHERIT TRUE,SET TRUE GRANTED BY postgres;

-- Serialize activation and backfill with all primary domain inserts.
LOCK TABLE site_data.site_domains IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE site_private.owner_release_addresses IN SHARE ROW EXCLUSIVE MODE;

DO $predecessors$
BEGIN
 PERFORM 1 FROM site_private.owner_release_runtime WHERE singleton AND default_address_verified_at IS NULL
        AND NOT write_enabled AND NOT read_enabled AND NOT media_enabled FOR UPDATE;
 IF NOT FOUND
    OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
        AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1')
    OR NOT EXISTS(SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
        WHERE t.tgrelid='site_data.site_domains'::regclass AND t.tgname='owner_default_address'
        AND t.tgenabled='O' AND t.tgtype=5 AND NOT t.tgisinternal AND t.tgnargs=0
        AND p.oid=to_regprocedure('site_private.owner_assign_default_address()')
        AND p.proowner='ecv_s3_owner'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='7af0634fd6f4171ed18ba223663038dfe9c684b021480e2b2f3af5ec67e9b032')
    OR EXISTS(SELECT FROM site_private.owner_release_addresses a
       JOIN site_data.site_domains d ON (d.site_id,d.id)=(a.site_id,a.domain_id)
       WHERE NOT d.is_primary OR a.hostname IS DISTINCT FROM d.slug||'.sites.example-cv.com')
 THEN RAISE EXCEPTION 'OWNER_DEFAULT_ADDRESS_ACTIVATION_PREDECESSOR'; END IF;
END;
$predecessors$;

WITH verified AS (
 UPDATE site_private.owner_release_runtime SET default_address_verified_at=clock_timestamp()
 WHERE singleton RETURNING default_address_verified_at
)
INSERT INTO site_private.owner_release_addresses(site_id,domain_id,hostname,verified_at,enabled,automatic)
SELECT d.site_id,d.id,d.slug||'.sites.example-cv.com',v.default_address_verified_at,true,true
FROM verified v
CROSS JOIN site_data.site_domains d
JOIN site_data.sites s ON s.id=d.site_id AND s.status='active'
JOIN site_data.site_members u
 ON u.site_id=s.id AND u.auth_user_id=s.owner_auth_user_id AND u.role='owner' AND u.state='active'
WHERE d.is_primary
ON CONFLICT(site_id) DO NOTHING;

REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;
