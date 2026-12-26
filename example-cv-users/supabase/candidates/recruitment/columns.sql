-- Additive changes. Pre-existing cards remain anonymous and gain no fields.
ALTER TABLE cv_recruit.drafts
 ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(details::text)<=16000),
 ADD COLUMN sources jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(sources::text)<=512);
ALTER TABLE cv_recruit.cards
 ADD COLUMN disclosure jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(disclosure::text)<=16000),
 ADD COLUMN website jsonb;
-- Resolve the current approved address only. No S5 document or private site
-- identifier crosses this boundary, and no permission is added to the S5 role.
CREATE FUNCTION cv_recruit.site_link(person uuid) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $site$
DECLARE link jsonb;
BEGIN
 IF to_regclass('cv_product_private.s5_addresses') IS NULL OR
    to_regprocedure('cv_s5_gate.is_current_route(uuid,text,text,bigint)') IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock_shared(3303,55);
 SELECT jsonb_build_object('url',CASE a.route_state
   WHEN 'verified' THEN 'https://'||a.slug||'.sites.example-cv.com'
   WHEN 'reserved' THEN 'https://sites.example-cv.com/'||a.slug END,'revision',a.publication_revision)
 INTO link FROM cv_product_private.s5_addresses a
 WHERE a.owner_id=person AND a.route_state IN ('verified','reserved')
  AND cv_s5_gate.is_current_route(a.site_id,a.slug,a.route_state,a.publication_revision);
 RETURN link;
END $site$;
REVOKE ALL ON FUNCTION cv_recruit.site_link(uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION cv_recruit.site_link(uuid) TO ecv_product_writer;
