import assert from 'node:assert/strict';
import { sha256 } from '../j1-a/inputs.mjs';
import { legacySites } from './legacy.mjs';

const gates = ['business','text','outbox','files','history','publication','shareOwner','shareReader','ai'];
const closed = () => Object.fromEntries(gates.map(name => [name, false]));
const syntheticBytes = Buffer.from('%PDF-1.7\n% J2-C synthetic storage bytes\n%%EOF\n');

export function recoveryFixture(tier = 'foundation') {
  assert.ok(tier === 'foundation' || tier === 'joint');
  const [alice, bob] = legacySites;
  const entries = legacySites.map(site => ({ owner: site.uid, site: site.site, record: site.record, revision: 0,
    locales: { zh: site.zh, en: site.en }, request: site.key }));
  const fixture = { tier, gates: closed(), entries, assets: [], history: [], publications: [], outbox: [], shares: [], aiLedger: [] };
  fixture.history = entries.map(entry => ({ site: entry.site, revision: 0, record: entry.record,
    digest: sha256(JSON.stringify(entry.locales)), algorithm: 'fixture-json-v1' }));
  if (tier === 'joint') {
    const object = 'e0000000-0000-4000-8000-000000000001';
    const version = 'e0000000-0000-4000-8000-000000000002';
    const publication = 'e0000000-0000-4000-8000-000000000003';
    const filePath = alice.site + '/' + object + '/' + version;
    fixture.entries[0].file = { object, version };
    fixture.assets.push({ site: alice.site, object, version, filePath, bytes: syntheticBytes.length, sha256: sha256(syntheticBytes) });
    fixture.assets.push({ site: bob.site, object, version, filePath: bob.site + '/' + object + '/' + version,
      bytes: syntheticBytes.length, sha256: sha256(syntheticBytes) });
    fixture.publications.push({ site: alice.site, publication, revision: 1, basis: 0,
      file: { object, version }, record: alice.record });
    fixture.outbox.push({ site: alice.site, publication, revision: 1, state: 'unknown', automaticRedispatch: false });
    fixture.shares.push({ site: alice.site, file: { object, version }, state: 'revoked', credentialRestored: false });
    fixture.aiLedger.push({ site: alice.site, record: alice.record, state: 'unknown', units: 31500, automaticRedispatch: false });
  }
  return { catalog: fixture, files: new Map(fixture.assets.map(file => [file.filePath, Buffer.from(syntheticBytes)])) };
}

export function verifyRecovery({ catalog: before, files: expected }, { catalog: after, files: restored }) {
  assert.deepEqual(after, before, 'J2_RECOVERY_CATALOG_CHANGED');
  assert.deepEqual(after.gates, closed(), 'J2_RECOVERY_GATE_OPEN');
  assert.deepEqual([...restored.keys()].sort(), [...expected.keys()].sort(), 'J2_RECOVERY_FILE_SCOPE');
  for (const asset of after.assets) {
    const bytes = restored.get(asset.filePath);
    assert.ok(Buffer.isBuffer(bytes) && bytes.length === asset.bytes && sha256(bytes) === asset.sha256,
      'J2_RECOVERY_OBJECT_BYTES');
    assert.equal(asset.filePath, asset.site + '/' + asset.object + '/' + asset.version, 'J2_RECOVERY_OBJECT_SCOPE');
  }
  const assetExists = (site, ref) => after.assets.some(row => row.site === site && row.object === ref.object && row.version === ref.version);
  const textExists = (site, record, revision) => after.entries.some(row => row.site === site && row.record === record && row.revision === revision);
  for (const entry of after.entries) if (entry.file) assert.ok(assetExists(entry.site, entry.file), 'J2_RECOVERY_DRAFT_REFERENCE');
  for (const entry of after.history) assert.ok(textExists(entry.site, entry.record, entry.revision), 'J2_RECOVERY_HISTORY_REFERENCE');
  for (const publication of after.publications) {
    assert.ok(textExists(publication.site, publication.record, publication.basis) && assetExists(publication.site, publication.file),
      'J2_RECOVERY_PUBLICATION_REFERENCE');
  }
  for (const entry of after.outbox) assert.ok(entry.state === 'unknown' && !entry.automaticRedispatch &&
    after.publications.some(row => row.site === entry.site && row.revision === entry.revision && row.publication === entry.publication),
  'J2_RECOVERY_OUTBOX_REPLAY');
  for (const share of after.shares) assert.ok(assetExists(share.site, share.file) && share.state === 'revoked' && !share.credentialRestored,
    'J2_RECOVERY_SHARE_AUTHORITY');
  for (const receipt of after.aiLedger) assert.ok(textExists(receipt.site, receipt.record, 0) && receipt.state === 'unknown' &&
    !receipt.automaticRedispatch && receipt.units === 31500, 'J2_RECOVERY_AI_REPLAY');
  return true;
}
