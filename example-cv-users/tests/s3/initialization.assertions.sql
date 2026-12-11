-- Shared fixture checks for the ordinary PostgreSQL regression suites.
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_data.sites),'positive fixtures');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_data.site_members m JOIN site_data.sites s ON s.id=m.site_id AND s.owner_auth_user_id=m.auth_user_id),'owner mirrors');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_data.site_publications WHERE state='unpublished' AND snapshot_id IS NULL AND publication_revision=0),'publication initial');
SELECT pg_temp.assert_true((SELECT count(*)=2
 FROM fixture_sites f
 JOIN site_data.site_domains d ON d.site_id=f.id AND d.slug=f.label
 JOIN site_data.site_settings s ON s.site_id=f.id AND s.default_locale='zh'
 JOIN site_data.section_state i ON i.site_id=f.id AND i.section_key='introduction' AND i.revision=0
 WHERE d.hostname_normalized=f.label||'.sites.example.test'
  AND (SELECT array_agg(l.locale ORDER BY l.locale) FROM site_data.site_locales l
       WHERE l.site_id=f.id AND l.enabled)=ARRAY['en','zh']::text[])
 AND (SELECT count(*)=2 FROM site_data.section_state),'initial domain, languages and exactly one introduction per site');
SELECT pg_temp.assert_true((SELECT count(*)=2
 FROM fixture_sites f
 JOIN site_data.sites s ON s.id=f.id
 JOIN site_data.intro_entries e ON e.site_id=s.id AND e.position=0
 JOIN site_data.intro_translations zh ON zh.site_id=s.id AND zh.parent_id=e.id AND zh.locale='zh'
 JOIN site_data.intro_translations en ON en.site_id=s.id AND en.parent_id=e.id AND en.locale='en'
 JOIN site_data.draft_revisions r ON r.site_id=s.id AND r.site_revision=0 AND r.section_revision=0
 JOIN site_private.operation_requests o ON o.id=r.operation_id AND o.site_id=r.site_id
 JOIN site_private.site_audit_events a ON a.operation_id=o.id AND a.site_id=o.site_id
 WHERE zh.text='请填写个人介绍。' AND en.text='Add your introduction.'
  AND r.section_key='introduction' AND r.actor_auth_user_id=s.owner_auth_user_id
  AND r.payload=jsonb_build_object('schema_version',1,'entries',jsonb_build_array(
      jsonb_build_object('id',e.id,'position',0,'translations',jsonb_build_object('zh',zh.text,'en',en.text))))
  AND r.digest=encode(sha256(convert_to(r.payload::text,'UTF8')),'hex')
  AND o.operation='create_site' AND o.actor_auth_user_id=s.owner_auth_user_id
  AND o.payload_digest=encode(sha256(convert_to(
      'ecv.create_site.v1'||chr(10)||f.label||chr(10)||'zh'||chr(10),'UTF8')),'hex')
  AND o.result=jsonb_build_object('schema_version',1,'request_id',o.request_id,'site_id',s.id,'persisted',true,
      'publication',jsonb_build_object('state','unpublished','snapshot_id',NULL,'publication_revision',0))
  AND a.actor_auth_user_id=s.owner_auth_user_id AND a.action='create_site'
  AND a.section='introduction' AND a.result='succeeded'),'bilingual revision zero, canonical digests, receipt and audit');
DO $fixture$
DECLARE
 original site_private.operation_requests%ROWTYPE;
BEGIN
 SELECT o.* INTO STRICT original FROM site_private.operation_requests o
 JOIN fixture_sites f ON f.id=o.site_id WHERE f.label='alice' AND o.operation='create_site';
 PERFORM pg_temp.assert_true(pg_temp.make_site(original.actor_auth_user_id,'alice',original.request_id)=original.site_id,
   'same initialization request returns the original site');
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.make_site(%L::uuid,%L,%L::uuid)',
   original.actor_auth_user_id,'alice-changed',original.request_id),'PT409');
 PERFORM pg_temp.assert_true((SELECT count(*)=1 FROM site_data.draft_revisions WHERE site_id=original.site_id)
   AND (SELECT count(*)=1 FROM site_private.operation_requests WHERE site_id=original.site_id)
   AND (SELECT count(*)=1 FROM site_private.site_audit_events WHERE site_id=original.site_id),
   'replayed initialization creates no extra draft, receipt or audit');
END $fixture$;
SELECT pg_temp.expect_error($q$DO $b$ BEGIN
 PERFORM pg_temp.make_site('a3300000-0000-4000-8000-000000000003','charlie');
 RAISE EXCEPTION 'injected failure' USING ERRCODE='P0001'; END; $b$$q$,'P0001');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_data.sites),'failure leaves no site');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_private.operation_requests),'failure leaves no receipt');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_private.site_audit_events),'failure leaves no audit');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM site_data.site_members)
 AND (SELECT count(*)=2 FROM site_data.site_publications)
 AND (SELECT count(*)=2 FROM site_data.site_domains)
 AND (SELECT count(*)=4 FROM site_data.site_locales)
 AND (SELECT count(*)=2 FROM site_data.site_settings)
 AND (SELECT count(*)=2 FROM site_data.section_state)
 AND (SELECT count(*)=2 FROM site_data.intro_entries)
 AND (SELECT count(*)=4 FROM site_data.intro_translations)
 AND (SELECT count(*)=2 FROM site_data.draft_revisions),'failed initialization rolls back all dependent rows');
