import assert from 'node:assert/strict';
import {nativeWorkspaceRun} from '../j5/native-target.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, checkedFile, loadSql, privateRoot, sha256 } from '../j1-a/inputs.mjs';
import {j6NativeRun} from '../j6/native-target.mjs';

const jointRuntime = join(app, '.runtime/s3-s4-joint');
const candidates = 'supabase/candidates/';
const outboxSource = 's36-text-only/02-text-outbox.sql';
export const outboxDigest = 'c6747937f2ea3624b246eea3d004b8f4142f02d52861e9e8a4476aecb38a2d88';
const sourcePins = [
  ['s49/01-private-assets-closed.sql', '0b264d419da84c566de74caecdfdcff152ffed43eed77146a104d35876851a7e'],
  ['s49/02-native-binding-review.sql', '5ea7d7b026d1e211809d8a533b6dd3ed3bf6cf69fe1065af5ab8e7dba2b8d09f'],
  ['s49/03-native-storage-policy-review.sql', 'ea4bd2a10a851de081af39e104ae917d6e0cb27e073a8e7ecbedfc4458aef946'],
  ['s49/04-owner-repository-review.sql', '2d476d46c074f30056bdbcb3da9bf8cabbd78fcc0d78b9c72dda24b44259d6fe'],
  ['s49/05-verifier-seal-review.sql', '4103f84ed64d2535f99773b7793253b87adad3c094c2c900c325a4c26a6e0ad3'],
  ['s49/06-owner-read-reference-review.sql', '1582058d04637027e76dbee3168500ecc423ecabe9e48d04dab75f8de668a579'],
  ['s49/07-grant-bootstrap-review.sql', '3b0364d3a34a0c06648fcb5f3fb9abb665277ef80b75eeda75fc0c31bc3284b1'],
  ['s49/08-private-text-bridge-review.sql', '786cbb0a81a5e4381a24f6d0b4b7edd97ee72e9a9bef9db5a051b955a6273e3f'],
  ['s410/01-owner-history-read.sql', '358885b978995bb818b970255e9e6f78a9d00b2547f7b9013a177d2faba48ac6'],
  ['s411/01-closed-publication-basis.sql', '6253da02c01791f80e5287671d71a330eec13f77558ac54a007fa55e5a366a51'],
  ['s411/02-closed-publication-transaction.sql', '46c3005d44e6c557495629fa8a329c6396afad48739a20cb9d1744c21713c606'],
  ['s411/03-closed-publication-projection.sql', '5b8189d07ae4213d81416e8f09f4706f7627ca07a88fee7a728ef48f7d662451'],
  ['s411/04-closed-publication-history.sql', '1ee80102b755147ecbe4f2bb7ae833d0bdfc7900e44f4e5c7b81f1fdd919df99'],
  ['s411-share/01-closed-share.sql', '120d9495933897e7eade9c0f578d3920fe1d0adc6fb4179e17e8ca830207ba53'],
  ['s411-share/02-closed-storage-read.sql', '851322814be1ab315e2e117ab3c966ed58ac933600e6945aa344c04ae55d6ecf'],
  ['s411-share/03-closed-history-events.sql', 'c6005535b005c2c4babd4d2dc0ac7dbf861bb18741019e0670a8bb24e8c1db86'],
  ['s412/01-closed-ai-admission.sql', 'cc50f01d3a501db53127482f094fbb68bbd67f2f411d4457cdd579bf05c94a54'],
];

const installContext = {
  s49: ['ecv_s49_r02', {}],
  s410: ['ecv_s49_r02', { 'ecv.s410_target': 's410-local-candidate' }],
  s411: ['ecv_s411_local', { 'ecv.s411_target': 's411-local-candidate' }],
  's411-share': ['ecv_s49_r02', { 'ecv.pdf_share_target': 's411-share-local-candidate' }],
  s412: ['ecv_s49_r02', { 'ecv.ai_target': 's412-ai-local-candidate' }],
};

function installEntry(source, role, database, settings, pin, requires) {
  assert.equal(sha256(pin.sql), pin.sha256, source);
  assert.match(pin.sql, /^\s*(?:--[^\n]*\n\s*)*BEGIN;/i, source);
  assert.match(pin.sql, /\bCOMMIT;\s*$/i, source);
  return { id: pin.name, source, role, database, settings, sha256: pin.sha256, requires, sql: pin.sql };
}

export function loadInstallPlan({ text = join(privateRoot, '01-text-publication.sql'),
  outbox = join(jointRuntime, 'J2/02-text-outbox.sql') } = {}) {
  const base = loadSql(text);
  const entries = [];
  let prior = 'auth-bootstrap';
  function add(source, role, database, settings, pin, alsoRequires = []) {
    entries.push(installEntry(source, role, database, settings, pin, [prior, ...alsoRequires]));
    prior = pin.name;
  }
  for (const [index, entry] of base.entries.entries()) {
    const source = index < 7 ? 'supabase/migrations/' + entry.name.split(':')[0]
      : index === 7 ? 's36-text-only/01-text-publication.sql' : candidates + 's47/' + entry.name;
    add(source, 'postgres', 'postgres', {}, entry, index === 7 ? ['local-auth-bridge'] : []);
    if (index === 7) {
      const sql = checkedFile(outbox, outboxDigest).toString('utf8');
      add(outboxSource, 'postgres', 'postgres', {}, { name: 'S3.6 Outbox 02', sha256: outboxDigest, sql });
    }
  }
  for (const [path, digest] of sourcePins) {
    const [database, settings] = installContext[path.split('/')[0]];
    const source = candidates + path;
    const sql = checkedFile(join(app, source), digest).toString('utf8');
    add(source, 'supabase_admin', database, settings, { name: path, sha256: digest, sql },
      path.startsWith('s49/03-') ? ['stock-storage-schema'] : []);
  }
  const pg17 = JSON.parse(readFileSync(join(app, 'docs/s3/S3.6-HOSTED-TARGET-MANIFEST.PG17.12.json'))).m7Adaptation;
  const originalM7 = { source: 'supabase/migrations/' + base.originalM7.name,
    sha256: base.originalM7.sha256, derivation: { before: pg17.before, after: pg17.after, sha256: pg17.newSha256 } };
  const manifest = { originalM7, entries: entries.map(({ id, source, role, database, settings, sha256, requires }) =>
    ({ id, source, role, database, settings, sha256, requires })) };
  return { manifest, sha256: sha256(JSON.stringify(manifest)), entries };
}

// The driver owns an isolated cluster and meters its operations. This function
// deliberately has no CLI or ambient database connection.
export async function applyInstallPlan(plan, driver, { legacy = false, j4Target, j5Target = false, j6aTarget = false } = {}) {
  assert.ok(j4Target===undefined||!legacy&&['source','restore'].includes(j4Target),'J4_FOUNDATION_PROFILE');
  assert.ok(!j5Target||!legacy&&j4Target===undefined,'J5_FOUNDATION_PROFILE');
  assert.ok(!j6aTarget||!legacy&&!j5Target&&j4Target===undefined,'J6_A_FOUNDATION_PROFILE');
  let database = 'postgres';
  const initial = await driver.pin(database);
  assert.equal(initial.database, database);
  assert.match(initial.identity, /^[a-f0-9]{64}$/);
  const pattern=j6aTarget?j6NativeRun:j5Target?nativeWorkspaceRun:{source:/^j4-[0-9a-f]{16}$/,restore:/^j4-[0-9a-f]{16}-restore$/}[j4Target]??
    (legacy?/^j2-b-[0-9a-f]{16}$/:/^j2-a-[0-9a-f]{16}$/);
  assert.match(initial.run,pattern,'J2_RUN_PROFILE');
  assert.equal(initial.local, true);
  const completed = new Set();
  async function expectPin() {
    assert.deepEqual(await driver.pin(database), { ...initial, database }, 'J2_CLUSTER_OR_DATABASE_CHANGED');
  }
  async function checkpoint(id) {
    await driver.checkpoint(id);
    completed.add(id);
  }
  await driver.bootstrapAuth();
  await checkpoint('auth-bootstrap');
  for (const entry of plan.entries) {
    if (database !== entry.database) {
      await expectPin();
      assert.equal(await driver.activeClients(database), 0, 'J2_RENAME_ACTIVE_CLIENTS');
      await driver.rename(database, entry.database, initial);
      database = entry.database;
      await expectPin();
    }
    if (entry.requires.includes('local-auth-bridge')) {
      await driver.installLocalAuthBridge(plan.entries.slice(0, 7));
      await checkpoint('local-auth-bridge');
      if (legacy) {
        await driver.seedLegacySites();
        await checkpoint('legacy-sites-before-upgrade');
        await driver.observeUpgrade?.('legacy-baseline');
      }
    }
    if (entry.requires.includes('stock-storage-schema')) {
      await driver.installStockStorage();
      await checkpoint('stock-storage-schema');
      if (legacy) await driver.observeUpgrade?.('stock-storage-schema');
    }
    assert.ok(entry.requires.every(dependency => completed.has(dependency)), 'J2_INSTALL_NOT_ORDERED');
    await expectPin();
    assert.equal(sha256(entry.sql), entry.sha256, entry.id);
    await driver.install(entry);
    if (entry.id.startsWith('20261107180504_')) await driver.grantFoundationUsage();
    if (entry.id.startsWith('20261109104800_')) await driver.grantRuntimeObservation();
    if (legacy && completed.has('legacy-sites-before-upgrade')) await driver.observeUpgrade?.(entry.id);
    if (entry.id === '03-introduction-receipt.sql') {
      await driver.closeFoundationTransport();
      if (legacy) await driver.observeUpgrade?.('close-foundation-transport');
    }
    await checkpoint(entry.id);
    if (legacy && entry.id.startsWith('s49/01-')) {
      await driver.seedLegacyFileReferences();
      await checkpoint('legacy-file-references-before-upgrade');
      await driver.observeUpgrade?.('legacy-file-references');
    }
  }
  await expectPin();
  await driver.observeClosed(database);
  if (legacy) {
    await driver.observeUpgrade?.('closed-directory');
    await driver.verifyLegacyEvidence();
    await checkpoint('legacy-preservation');
  }
  await checkpoint('closed-catalog');
  return { database, completed: [...completed] };
}

export function resolveRename({ from, to, identity }, observed) {
  assert.ok(Array.isArray(observed) && observed.length === 1, 'J2_RENAME_UNRESOLVED');
  const [row] = observed;
  assert.ok((row.database === from || row.database === to) && row.identity === identity, 'J2_RENAME_UNRESOLVED');
  return row.database;
}
