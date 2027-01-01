-- SELECT-only. Run inside BEGIN READ ONLY with the three settings shown in
-- scripts/host/FIVE-OWNERS.md. Never returns an identity, address or file.
WITH input AS (
 SELECT current_setting('ecv.photo_owner_slot',true) AS seat,
        nullif(current_setting('ecv.photo_owner_uid',true),'')::uuid AS person,
        nullif(current_setting('ecv.photo_owner_site',true),'')::uuid AS target
), checks AS (
 SELECT i.*, to_jsonb(r) AS shape,
   (current_setting('transaction_read_only')='on'
    AND current_user='postgres' AND session_user=current_user AND current_database()='postgres'
    AND current_setting('server_version_num')='170012'
    AND EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    AND r.enabled AND NOT r.history_enabled
    AND cardinality(r.photo_owners)=3 AND NOT (i.person=ANY(r.photo_owners))
    AND i.seat IN ('four','five')) AS environment_ok,
   NOT EXISTS(SELECT FROM cv_v41_files.assets WHERE ready_at IS NULL) AS drained,
   EXISTS(SELECT FROM cv_product_private.workspaces w JOIN auth.users a ON a.id=w.owner_id
     WHERE w.owner_id=i.person AND w.site_id=i.target AND a.email_confirmed_at IS NOT NULL
       AND a.deleted_at IS NULL AND a.is_anonymous IS FALSE
       AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp())) AS owns_site,
   EXISTS(SELECT FROM pg_constraint WHERE conrelid='cv_v41_files.runtime'::regclass AND convalidated AND conname='extra_photo_pair') AS fourth,
   EXISTS(SELECT FROM pg_constraint WHERE conrelid='cv_v41_files.runtime'::regclass AND convalidated AND conname='fifth_photo_pair') AS fifth
 FROM input i CROSS JOIN cv_v41_files.runtime r WHERE r.singleton
), state AS (
 SELECT c.*, CASE seat WHEN 'four' THEN 'extra_photo_' WHEN 'five' THEN 'fifth_photo_' END AS prefix,
    CASE seat WHEN 'four' THEN 'fifth_photo_' WHEN 'five' THEN 'extra_photo_' END AS other
 FROM checks c
)
SELECT jsonb_build_object(
 'environment',environment_ok IS TRUE,'drained',drained,'ownership',owns_site,
 'schema',CASE WHEN fourth AND fifth THEN 'five' WHEN fourth THEN 'four' WHEN NOT fifth THEN 'baseline' ELSE 'invalid' END,
 'publicGrant',false,
 'decision', CASE
   WHEN environment_ok IS NOT TRUE OR NOT owns_site OR NOT drained THEN 'HOLD'
   WHEN fourth IS DISTINCT FROM (shape ? 'extra_photo_uid') OR fifth IS DISTINCT FROM (shape ? 'fifth_photo_uid')
     OR (fifth AND NOT fourth) THEN 'HOLD'
   WHEN NOT fourth THEN 'NEED_FOUR_SCHEMA'
   WHEN seat='five' AND NOT fifth THEN 'NEED_FIVE_SCHEMA'
   WHEN shape->>(other||'uid')=person::text OR shape->>(other||'site')=target::text THEN 'HOLD'
   WHEN shape->>(prefix||'uid') IS NULL THEN 'EMPTY_REVIEW_ONLY'
   WHEN shape->>(prefix||'uid') IS DISTINCT FROM person::text
     OR shape->>(prefix||'site') IS DISTINCT FROM target::text THEN 'HOLD'
   WHEN (shape->>(prefix||'until'))::timestamptz>statement_timestamp() THEN 'ACTIVE_VERIFY_UPLOAD'
   ELSE 'EXPIRED_STOP_FIRST' END
)::text FROM state;
