import assert from 'node:assert/strict';
import { literal } from '../j1-a/sql.mjs';

export const legacySites = Object.freeze([
  { uid: '20000000-0000-4000-8000-000000000011', sid: '20000000-0000-4000-8000-000000000012',
    site: '20000000-0000-4000-8000-000000000013', record: '20000000-0000-4000-8000-000000000014',
    operation: '20000000-0000-4000-8000-000000000015', key: '20000000-0000-4000-8000-000000000016',
    slug: 'j2-legacy-alice', locale: 'zh', zh: '合成甲站旧内容', en: 'Legacy fixture A' },
  { uid: '20000000-0000-4000-8000-000000000021', sid: '20000000-0000-4000-8000-000000000022',
    site: '20000000-0000-4000-8000-000000000023', record: '20000000-0000-4000-8000-000000000024',
    operation: '20000000-0000-4000-8000-000000000025', key: '20000000-0000-4000-8000-000000000026',
    slug: 'j2-legacy-bob', locale: 'en', zh: '合成乙站旧内容', en: 'Legacy fixture B' },
].map(Object.freeze));

// These are joined old rows, inserted with the gate closed in a dedicated
// synthetic legacy target. PostgreSQL computes the original jsonb digest.
export function legacySeedSql(run) {
  assert.match(run, /^j2-b-[a-f0-9]{16}$/);
  const sql = legacySites.map(Object.entries).map(fields => {
    const v = Object.fromEntries(fields.map(([key, value]) => [key, literal(value)]));
    const content = `jsonb_build_object('schema_version',1,'entries',jsonb_build_array(
      jsonb_build_object('id',${v.record}::uuid,'position',0,'translations',jsonb_build_object('zh',${v.zh},'en',${v.en}))))`;
    return `
INSERT INTO auth.users(id,email,email_confirmed_at,is_anonymous)
  VALUES(${v.uid},${v.slug}||'@example.invalid',clock_timestamp(),false);
INSERT INTO site_data.sites(id,owner_auth_user_id) VALUES(${v.site},${v.uid});
INSERT INTO site_data.site_members(site_id,auth_user_id,role,state) VALUES(${v.site},${v.uid},'owner','active');
INSERT INTO site_data.site_publications(site_id,changed_by) VALUES(${v.site},${v.uid});
INSERT INTO site_data.site_domains(site_id,slug,hostname_normalized) VALUES(${v.site},${v.slug},${v.slug}||'.sites.example.test');
INSERT INTO site_data.site_locales(site_id,locale) VALUES(${v.site},'zh'),(${v.site},'en');
INSERT INTO site_data.site_settings(site_id,default_locale) VALUES(${v.site},${v.locale});
INSERT INTO site_data.section_state(site_id,section_key) VALUES(${v.site},'introduction');
INSERT INTO site_data.intro_entries(site_id,id,position) VALUES(${v.site},${v.record},0);
INSERT INTO site_data.intro_translations(site_id,parent_id,locale,text)
  VALUES(${v.site},${v.record},'zh',${v.zh}),(${v.site},${v.record},'en',${v.en});
INSERT INTO site_private.operation_requests(id,site_id,actor_auth_user_id,actor_session_id,operation,request_id,
  payload_digest,state,result_schema_version,result,expires_at)
  VALUES(${v.operation},${v.site},${v.uid},${v.sid},'create_site',${v.key},
    encode(extensions.digest(convert_to('ecv.create_site.v1'||chr(10)||${v.slug}||chr(10)||${v.locale}||chr(10),'UTF8'),'sha256'),'hex'),
    'succeeded',1,jsonb_build_object('schema_version',1,'request_id',${v.key}::uuid,'site_id',${v.site}::uuid,'persisted',true,
    'publication',jsonb_build_object('state','unpublished','snapshot_id',NULL,'publication_revision',0)),clock_timestamp()+interval '7 days');
INSERT INTO site_data.draft_revisions(site_id,site_revision,section_key,section_revision,schema_version,
  payload,digest,actor_auth_user_id,operation_id)
  SELECT ${v.site},0,'introduction',0,1,basis,encode(extensions.digest(convert_to(basis::text,'UTF8'),'sha256'),'hex'),${v.uid},${v.operation}
  FROM (SELECT ${content} AS basis) original;
INSERT INTO site_private.site_audit_events(site_id,actor_auth_user_id,action,section,operation_id,result)
  VALUES(${v.site},${v.uid},'create_site','introduction',${v.operation},'succeeded');`;
  }).join('\n');
  return `BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$ BEGIN IF session_user<>'supabase_admin' OR pg_catalog.current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
 OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
 OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
 OR to_regclass('site_private.text_publication_runtime') IS NOT NULL
 OR EXISTS(SELECT FROM site_data.sites) OR EXISTS(SELECT FROM auth.users)
 THEN RAISE EXCEPTION 'J2_LEGACY_TARGET'; END IF; END $guard$;
${sql}
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;`;
}

export const legacyObserveSql = `
SELECT coalesce(jsonb_agg(jsonb_build_object('site',s.id,'owner',s.owner_auth_user_id,
  'siteRevision',s.draft_revision,'oldRevision',d.site_revision,'revisionBytes',d.payload::text,'oldDigest',d.digest,
  'digestMatches',d.digest=encode(extensions.digest(convert_to(d.payload::text,'UTF8'),'sha256'),'hex'),
  'request',o.request_id,'requestDigest',o.payload_digest,'ownerMirror',m.auth_user_id,'stableRecord',e.id,
  'zh',zh.text,'en',en.text,'defaultLocale',ss.default_locale) ORDER BY s.id),'[]'::jsonb)
FROM site_data.sites s
JOIN site_data.site_members m ON m.site_id=s.id AND m.role='owner' AND m.state='active'
JOIN site_data.draft_revisions d ON d.site_id=s.id AND d.site_revision=0
JOIN site_private.operation_requests o ON o.id=d.operation_id AND o.site_id=s.id
JOIN site_data.site_settings ss ON ss.site_id=s.id
JOIN site_data.intro_entries e ON e.site_id=s.id AND e.position=0
JOIN site_data.intro_translations zh ON zh.site_id=s.id AND zh.parent_id=e.id AND zh.locale='zh'
JOIN site_data.intro_translations en ON en.site_id=s.id AND en.parent_id=e.id AND en.locale='en';`;

export function verifyLegacyUpgrade(before, after) {
  assert.equal(before.length, legacySites.length, 'J2_LEGACY_CARDINALITY');
  for (const [index, row] of before.entries()) {
    const expected = legacySites[index];
    assert.deepEqual([row.site,row.owner,row.ownerMirror,row.siteRevision,row.oldRevision,row.stableRecord,row.zh,row.en,row.defaultLocale,row.request],
      [expected.site,expected.uid,expected.uid,0,0,expected.record,expected.zh,expected.en,expected.locale,expected.key]);
    assert.ok(row.digestMatches && /^[a-f0-9]{64}$/.test(row.oldDigest) && /^[a-f0-9]{64}$/.test(row.requestDigest));
    const content = JSON.parse(row.revisionBytes);
    assert.deepEqual(content.entries, [{ id: expected.record, position: 0, translations: { zh: expected.zh, en: expected.en } }]);
  }
  assert.deepEqual(after, before, 'J2_LEGACY_DATA_CHANGED');
}
