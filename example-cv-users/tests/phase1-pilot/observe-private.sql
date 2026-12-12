-- One approved synthetic owner per read-only, repeatable-read snapshot.
-- $1 is the UUID supplied privately by the observer. No session material
-- or original text leaves the database. No rows or missing values are unknown.
WITH target AS (
  SELECT s.id,s.owner_auth_user_id AS owner FROM site_data.sites s
  WHERE s.owner_auth_user_id=$1::uuid
), latest AS (
  SELECT DISTINCT ON (v.site_id,v.section) v.site_id,v.section,v.revision,v.content,r.request_id
  FROM target t JOIN site_private.resume_text_revisions v ON v.site_id=t.id AND v.actor_uid=t.owner
  LEFT JOIN site_private.resume_text_receipts r
    ON (r.site_id,r.section,r.revision,r.request_id,r.actor_uid)
     = (v.site_id,v.section,v.revision,v.request_id,v.actor_uid)
  ORDER BY v.site_id,v.section,v.revision DESC
), sections AS (
  SELECT site_id,section,revision,request_id,
    CASE WHEN section='site-text' THEN content->'navigation'
         WHEN section IN ('profile','contact','links') THEN content->'translations'
         ELSE content#>'{entries,0,translations}' END AS localized,
    CASE section WHEN 'profile' THEN 'name' WHEN 'contact' THEN 'availability'
         WHEN 'links' THEN 'linkedInLabel' WHEN 'site-text' THEN 'experience'
         WHEN 'awards' THEN 'name' WHEN 'skills' THEN 'items' ELSE 'title' END AS field
  FROM latest
  UNION ALL
  SELECT d.site_id,d.section_key,d.section_revision,o.request_id,
    d.payload#>'{entries,0,translations}',NULL::text
  FROM target t JOIN site_data.draft_revisions d ON d.site_id=t.id AND d.actor_auth_user_id=t.owner
  JOIN site_private.operation_requests o ON o.site_id=d.site_id AND o.id=d.operation_id
  WHERE d.section_key='introduction' AND o.operation='save_text_draft' AND o.state='succeeded'
    AND d.site_revision=(SELECT max(v.site_revision) FROM site_data.draft_revisions v WHERE v.site_id=t.id)
)
SELECT encode(sha256(convert_to(t.id::text,'UTF8')),'hex') AS site,
  encode(sha256(convert_to(t.owner::text,'UTF8')),'hex') AS owner,
  (SELECT count(*)::int FROM target) AS workspaces,
  p.state AS publication,p.snapshot_id IS NOT NULL AS has_snapshot,p.publication_revision::int AS publication_revision,
  (SELECT count(*)::int FROM site_data.site_domains WHERE site_id=t.id) AS domains,
  (SELECT count(*)::int FROM site_data.site_settings WHERE site_id=t.id) AS settings,
  (SELECT jsonb_object_agg(section,jsonb_build_object(
    'zh',encode(sha256(convert_to(CASE WHEN field IS NULL THEN localized->>'zh' ELSE localized->'zh'->>field END,'UTF8')),'hex'),
    'en',encode(sha256(convert_to(CASE WHEN field IS NULL THEN localized->>'en' ELSE localized->'en'->>field END,'UTF8')),'hex'),
    'revision',revision,'receipt',encode(sha256(convert_to(request_id::text,'UTF8')),'hex')))
   FROM sections WHERE site_id=t.id) AS stored
FROM target t JOIN site_data.site_publications p ON p.site_id=t.id;
