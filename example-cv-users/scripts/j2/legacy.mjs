import assert from 'node:assert/strict';
import { sha256 } from '../j1-a/inputs.mjs';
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

// Keep original columns even when a later migration adds a compatibility
// column. Rows are scoped and ordered so extra, missing and changed rows all
// produce a different snapshot.
function ownedRows(table, order, ignored = [], scope = 's.id') {
  const excluded = ignored.length ? ' - ARRAY[' + ignored.map(literal).join(',') + ']::text[]' : '';
  return `(SELECT coalesce(jsonb_agg(to_jsonb(entry)${excluded} ORDER BY ${order}),'[]'::jsonb)
    FROM ${table} entry WHERE entry.site_id=${scope})`;
}

export const legacyObserveSql = `
SELECT coalesce(jsonb_agg(jsonb_build_object('site',s.id,'owner',s.owner_auth_user_id,
  'siteRevision',s.draft_revision,'oldRevision',d.site_revision,'revisionBytes',d.payload::text,'oldDigest',d.digest,
  'digestMatches',d.digest=encode(extensions.digest(convert_to(d.payload::text,'UTF8'),'sha256'),'hex'),
  'request',o.request_id,'requestDigest',o.payload_digest,'ownerMirror',m.auth_user_id,'stableRecord',e.id,
  'zh',zh.text,'en',en.text,'defaultLocale',ss.default_locale,
  'rows',jsonb_build_object(
    'account',(SELECT jsonb_build_object('id',id,'email',email,'confirmed',email_confirmed_at,'anonymous',is_anonymous)
      FROM auth.users WHERE id=s.owner_auth_user_id),
    'site',to_jsonb(s),
    'members',${ownedRows('site_data.site_members', 'entry.auth_user_id')},
    'domains',${ownedRows('site_data.site_domains', 'entry.id')},
    'locales',${ownedRows('site_data.site_locales', 'entry.locale COLLATE "C"')},
    'settings',to_jsonb(ss),
    'section',${ownedRows('site_data.section_state', 'entry.section_key COLLATE "C"')},
    'publication',${ownedRows('site_data.site_publications', 'entry.site_id')},
    'entries',${ownedRows('site_data.intro_entries', 'entry.id')},
    'translations',${ownedRows('site_data.intro_translations', 'entry.parent_id,entry.locale COLLATE "C"')},
    'operations',${ownedRows('site_private.operation_requests', 'entry.id',
      ['digest_encoding','canonical_request','basis_draft_revision','basis_publication_revision'])},
    'history',${ownedRows('site_data.draft_revisions', 'entry.site_revision', ['digest_encoding','previous_revision'])},
    'audit',${ownedRows('site_private.site_audit_events', 'entry.id')}
  )) ORDER BY s.id),'[]'::jsonb)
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
    const original = row.rows;
    assert.ok(original?.account?.confirmed && original.account.id === expected.uid &&
      original.account.email === expected.slug + '@example.invalid' && original.account.anonymous === false, 'J2_LEGACY_ACCOUNT');
    assert.equal(original.site.id, expected.site);
    assert.equal(original.settings.default_locale, expected.locale);
    for (const field of ['members','domains','section','publication','entries','operations','history','audit'])
      assert.equal(original[field].length, 1, 'J2_LEGACY_ROWS_' + field.toUpperCase());
    assert.deepEqual(original.locales.map(entry => [entry.locale, entry.enabled]), [['en', true], ['zh', true]]);
    assert.equal(original.translations.length, 2);
    assert.equal(original.domains[0].slug, expected.slug);
    assert.equal(original.publication[0].state, 'unpublished');
    assert.equal(original.publication[0].publication_revision, 0);
    assert.equal(original.publication[0].snapshot_id, null);
    assert.equal(original.operations[0].id, expected.operation);
    assert.equal(original.operations[0].actor_session_id, expected.sid);
    assert.equal(original.operations[0].state, 'succeeded');
    assert.deepEqual(original.operations[0].result, { schema_version: 1, request_id: expected.key,
      site_id: expected.site, persisted: true, publication: { state: 'unpublished', snapshot_id: null, publication_revision: 0 } });
    assert.equal(original.audit[0].operation_id, expected.operation);
    assert.equal(original.audit[0].result, 'succeeded');
  }
  assert.deepEqual(after, before, 'J2_LEGACY_DATA_CHANGED');
}

export const legacyCompatibilitySql = `SELECT to_json(
  (SELECT count(*) FROM site_data.draft_revisions WHERE site_revision=0 AND section_revision=0
    AND digest_encoding='pg-jsonb-text-v1' AND previous_revision IS NULL)=2
  AND (SELECT count(*) FROM site_private.operation_requests WHERE operation='create_site'
    AND digest_encoding='ecv-create-site-lines-v1' AND canonical_request IS NULL
    AND basis_draft_revision IS NULL AND basis_publication_revision IS NULL)=2
  AND NOT EXISTS(SELECT FROM site_private.text_digest_mappings));`;

const fixtureAsset = '30000000-0000-4000-8000-000000000031';
const fileVersion = '30000000-0000-4000-8000-000000000032';
const nativeVersion = '30000000-0000-4000-8000-000000000033';
const fakeGrant = '30000000-0000-4000-8000-000000000034';
const uploadKey = '30000000-0000-4000-8000-000000000035';
const referenceKey = '30000000-0000-4000-8000-000000000036';

export const legacyFileEvidence = Object.freeze(legacySites.map((site, index) => Object.freeze({
  site: site.site, owner: site.uid, asset: fixtureAsset, version: fileVersion, nativeVersion,
  uploadKey, referenceKey, kind: index === 0 ? 'pdf-zh' : 'pdf-en',
  digest: sha256('isolated J2-B metadata fixture ' + site.site),
})));

// Old S3 introduction did not contain Storage paths. The file compatibility
// fixture uses the earliest S4.9 schema before any later file migrations.
export function legacyFileSql(run) {
  assert.match(run, /^j2-b-[a-f0-9]{16}$/);
  const sql = legacyFileEvidence.map((asset, index) => {
    const [site, uid, sid, kind, digest] = [asset.site, asset.owner, legacySites[index].sid, asset.kind, asset.digest].map(literal);
    const [id, version, native, grant, upload, reference] = [fixtureAsset, fileVersion, nativeVersion, fakeGrant, uploadKey, referenceKey].map(literal);
    return `
INSERT INTO site_private.s49_files(site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
  VALUES(${site},${id},${version},${kind},'synthetic.pdf',29,${digest});
INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,asset_id,fingerprint)
  VALUES(${site},${upload},${uid},${sid},${grant},'upload',${id},${digest}),
        (${site},${reference},${uid},${sid},${grant},'reference',NULL,${digest});
INSERT INTO site_private.s49_ready_files(site_id,asset_id,object_version,native_version,verifier_sha256,upload_request_id)
  VALUES(${site},${id},${version},${native},${digest},${upload});
INSERT INTO site_private.s49_file_revisions(site_id,revision,request_id,slot,asset_id)
  VALUES(${site},1,${reference},${kind},${id});
INSERT INTO site_private.s49_file_audit(site_id,request_id,revision) VALUES(${site},${reference},1);`;
  }).join('\n');
  return `BEGIN; SET LOCAL search_path=pg_catalog;
DO $guard$ BEGIN IF session_user<>'supabase_admin' OR current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
  OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
  OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE NOT enabled)
  OR to_regclass('site_private.s49_native_runs') IS NOT NULL
  OR EXISTS(SELECT FROM site_private.s49_files)
  THEN RAISE EXCEPTION 'J2_LEGACY_FILE_TARGET'; END IF; END $guard$;
${sql}
COMMIT;`;
}

export const legacyFileObserveSql = `
SELECT coalesce(jsonb_agg(jsonb_build_object('site',f.site_id,'owner',s.owner_auth_user_id,'asset',f.asset_id,
  'version',f.object_version,'nativeVersion',rf.native_version,'uploadKey',rf.upload_request_id,
  'referenceKey',r.request_id,'kind',r.slot,'digest',f.sha256,
  'rows',jsonb_build_object(
    'files',${ownedRows('site_private.s49_files', 'entry.asset_id')},
    'readyFiles',${ownedRows('site_private.s49_ready_files', 'entry.asset_id')},
    'operations',${ownedRows('site_private.s49_file_operations', 'entry.kind COLLATE "C",entry.request_id')},
    'receipts',${ownedRows('site_private.s49_file_receipts', 'entry.request_id')},
    'revisions',${ownedRows('site_private.s49_file_revisions', 'entry.revision')},
    'audit',${ownedRows('site_private.s49_file_audit', 'entry.request_id')},
    'snapshotFiles',${ownedRows('site_private.s49_snapshot_files', 'entry.snapshot_id,entry.asset_id')}
  )) ORDER BY f.site_id),'[]'::jsonb)
FROM site_private.s49_files f
JOIN site_data.sites s ON s.id=f.site_id
JOIN site_private.s49_ready_files rf USING(site_id,asset_id,object_version)
JOIN site_private.s49_file_revisions r USING(site_id,asset_id)
JOIN site_private.s49_file_audit a ON a.site_id=r.site_id AND a.request_id=r.request_id AND a.revision=r.revision
WHERE r.revision=1 AND rf.verifier_sha256=f.sha256 AND r.slot=f.kind;`;

export function verifyLegacyFiles(before, after) {
  assert.equal(before.length, legacyFileEvidence.length, 'J2_LEGACY_FILE_FIXTURE');
  for (const [index, { rows, ...reference }] of before.entries()) {
    const expected = legacyFileEvidence[index];
    assert.deepEqual(reference, expected, 'J2_LEGACY_FILE_FIXTURE');
    for (const field of ['files','readyFiles','revisions','audit'])
      assert.equal(rows[field].length, 1, 'J2_LEGACY_FILE_ROWS_' + field.toUpperCase());
    assert.equal(rows.operations.length, 2);
    assert.deepEqual(rows.receipts, []);
    assert.deepEqual(rows.snapshotFiles, []);
    assert.deepEqual([rows.files[0].display_name, rows.files[0].byte_size], ['synthetic.pdf', 29]);
    for (const [operation, kind, key] of [[rows.operations[0], 'reference', referenceKey], [rows.operations[1], 'upload', uploadKey]]) {
      assert.deepEqual([operation.kind, operation.request_id, operation.actor_uid, operation.actor_sid,
        operation.grant_id, operation.fingerprint, operation.asset_id], [kind, key, expected.owner, legacySites[index].sid,
        fakeGrant, expected.digest, kind === 'upload' ? expected.asset : null]);
    }
  }
  assert.deepEqual(after, before, 'J2_LEGACY_FILE_CHANGED');
}
