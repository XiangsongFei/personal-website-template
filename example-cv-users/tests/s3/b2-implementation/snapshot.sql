-- Independent observer only. Supply the two original identifiers in memory.
-- Requires proven visibility for the isolated run before interpreting empty arrays.
WITH target AS (
  SELECT s.id,s.owner_auth_user_id AS uid,g.auth_session_id AS sid
  FROM site_data.sites s JOIN site_private.business_session_grants g
    ON g.auth_user_id=s.owner_auth_user_id
  WHERE s.owner_auth_user_id=$1::uuid AND g.auth_session_id=$2::uuid
), revisions AS (
  SELECT d.site_id,'intro' AS section,d.site_revision AS revision,to_jsonb(d) AS entry
  FROM site_data.draft_revisions d JOIN target t ON t.id=d.site_id
  UNION ALL
  SELECT v.site_id,v.section,v.revision,to_jsonb(v)
  FROM site_private.resume_text_revisions v JOIN target t ON t.id=v.site_id
), history AS (
  SELECT site_id,count(*)::int AS revisions,
    encode(sha256(convert_to(jsonb_agg(entry ORDER BY section,revision)::text,'UTF8')),'hex') AS digest
  FROM revisions GROUP BY site_id
), bilingual AS (
  SELECT i.site_id,
    encode(sha256(convert_to(jsonb_agg(jsonb_build_array(e.id,e.position,i.locale,i.text)
      ORDER BY e.position,i.locale)::text,'UTF8')),'hex') AS digest
  FROM site_data.intro_translations i JOIN target t ON t.id=i.site_id
  JOIN site_data.intro_entries e ON (e.id,e.site_id)=(i.parent_id,i.site_id)
  GROUP BY i.site_id
  HAVING count(DISTINCT i.locale) FILTER (WHERE i.locale IN ('zh','en') AND length(i.text)>0)=2
)
SELECT encode(sha256(convert_to(t.id::text,'UTF8')),'hex') AS site,
  encode(sha256(convert_to(t.uid::text,'UTF8')),'hex') AS owner,
  encode(sha256(convert_to(t.sid::text,'UTF8')),'hex') AS session,
  (SELECT count(*)::int FROM site_data.sites WHERE owner_auth_user_id=t.uid) AS "siteCount",
  (SELECT o.payload_digest FROM site_private.operation_requests o JOIN site_data.draft_revisions d
    ON o.site_id=d.site_id AND d.operation_id=o.id
    WHERE o.site_id=t.id AND o.actor_auth_user_id=t.uid AND o.operation='create_site'
      AND o.state='succeeded' AND d.site_revision=0) AS provenance,
  h.revisions,h.digest AS history,b.digest AS "bilingualDrafts",
  jsonb_build_object('state',p.state,'snapshot',encode(sha256(convert_to(p.snapshot_id::text,'UTF8')),'hex'),
    'revision',p.publication_revision) AS publication,
  jsonb_build_object(
    'domains',ARRAY(SELECT jsonb_build_object('site',encode(sha256(convert_to(d.site_id::text,'UTF8')),'hex'),
      'slug',d.slug,'hostname',d.hostname_normalized,'primary',d.is_primary,'verified',d.verified_at IS NOT NULL,
      'kind',d.kind,'state',d.state) FROM site_data.site_domains d WHERE d.site_id=t.id ORDER BY d.slug),
    'settings',ARRAY(SELECT jsonb_build_object('site',encode(sha256(convert_to(s.site_id::text,'UTF8')),'hex'),
      'defaultLocale',s.default_locale) FROM site_data.site_settings s WHERE s.site_id=t.id),
    'receipts',ARRAY(SELECT jsonb_build_object('site',encode(sha256(convert_to(r.site_id::text,'UTF8')),'hex'),
      'owner',encode(sha256(convert_to(r.owner_uid::text,'UTF8')),'hex'),
      'session',encode(sha256(convert_to(r.original_sid::text,'UTF8')),'hex'),
      'requestId',r.request_id,'fingerprint',r.fingerprint)
      FROM site_private.staging_setup_receipts r WHERE r.site_id=t.id)) AS setup
FROM target t JOIN site_data.site_publications p ON p.site_id=t.id
JOIN history h ON h.site_id=t.id JOIN bilingual b ON b.site_id=t.id
WHERE EXISTS (SELECT FROM site_data.draft_revisions d WHERE d.site_id=t.id AND d.section_key='introduction'
  AND d.section_revision>0);
