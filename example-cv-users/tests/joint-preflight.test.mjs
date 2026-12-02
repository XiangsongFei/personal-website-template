import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { limits as grantLimits, runProgram } from '../scripts/j1-b/program.mjs';
import { applyInstallPlan, loadInstallPlan, resolveRename } from '../scripts/j2/install-plan.mjs';
import { legacyFileEvidence, legacyFileSql, legacySeedSql, legacySites, verifyLegacyFiles, verifyLegacyUpgrade } from '../scripts/j2/legacy.mjs';
import { backupShape, stageVerifiedBackup } from '../scripts/j2/native-recovery.mjs';
import { recoveryFixture, verifyRecovery } from '../scripts/j2/recovery.mjs';

function syntheticGrantDriver(fault) {
  const identities = { alice: randomUUID(), bob: randomUUID() };
  const users = { alice: randomUUID(), bob: randomUUID() };
  const grant = new Map(), receipts = new Map(), session = new Map();
  const events = [];
  const parent = actor => actor.startsWith('alice') ? 'alice' : 'bob';
  const count = (hop, kind, n) => { for (let i = 0; i < n; i++) hop(kind); };
  const denied = { status: 403, body: { code: '42501' } };
  const conflict = { status: 409, body: { code: 'PT409' } };
  const ok = body => ({ status: 200, body });
  let open = false;
  return {
    events,
    start(hop) { count(hop, 'readiness', 9); count(hop, 'sql', 15); },
    createAccount(hop) { hop('auth'); },
    login(hop, actor) {
      count(hop, 'auth', 2);
      const uid = identities[parent(actor)], sid = randomUUID();
      session.set(actor, { uid, sid, usable: true });
      return { uid, sid, emailVerified: true };
    },
    openIsolatedGate(hop) { hop('sql'); open = true; },
    qualification(hop, actor) {
      hop('sql');
      return { gate: open, identity: session.get(actor).usable, eligible: true, grant: grant.has(actor) };
    },
    grant(hop, actor, action) {
      hop('auth'); hop('grant', 'sql'); hop('rpc');
      const key = action === 'issue' ? randomUUID() : grant.get(actor);
      if (action === 'issue') grant.set(actor, key);
      else grant.delete(actor);
      return { grant_id: key, status: action === 'issue' ? 'active' : 'revoked' };
    },
    rpc(hop, actor, name, args, options) {
      hop('rpc', ...(options.originalKey ? ['originalKey'] : []));
      events.push([actor, name, args.input?.request_id]);
      if (actor === 'anonymous') return { status: 401, body: { code: 'PGRST302' } };
      if (actor === 'wrong-token') return { status: 401 };
      if (!open || !grant.has(actor) || !session.get(actor).usable) return denied;
      const user = parent(actor);
      const persisted = Array.from(receipts.values()).find(entry => entry.user === user);
      if (name === 'get_my_site') return ok({ site: persisted ? { id: users[user], draft_revision: 0 } : null });
      if (name === 'read_introduction') return args.target === users[user] ? ok({ site_id: users[user] }) : denied;
      const input = args.input;
      const row = receipts.get(input.request_id);
      if (name === 'read_create_operation') {
        if (row?.user !== user) return ok({ status: 'not_observed' });
        return row.input.default_locale !== input.default_locale ? conflict : ok({ status: 'succeeded', result: row.result });
      }
      if (row) return row.user === user ? ok(row.result) : conflict;
      if (persisted) return conflict;
      const result = { schema_version: 1, request_id: input.request_id, site_id: users[user], persisted: true,
        publication: { state: 'unpublished', snapshot_id: null, publication_revision: 0 } };
      receipts.set(input.request_id, { input, user, result });
      if (fault === 'lost-create' && actor === 'bob') throw Error('lost reply after commit');
      return ok(result);
    },
    observeOwnerMirrors(hop) { hop('sql'); return true; },
    observeCreateAtomicity(hop) { hop('sql'); return true; },
    ordinaryDirectAccessDenied(hop) { hop('sql'); return true; },
    invalidateOldSession(hop, actor) { hop('auth'); session.get(actor).usable = false; },
    expireSession(hop, actor) { hop('sql'); session.get(actor).usable = false; },
    takeBackendWitness(hop) { hop('sql'); return 1; },
    finishBackendWitness(hop) { hop('sql'); return { pid: 847, started: 'synthetic' }; },
    emergencyClose(hop) { hop('sql'); events.push('close-authority'); open = false; return true; },
    closeSessions(hop) { count(hop, 'auth', 4); hop('sql'); events.push('close-sessions'); return true; },
    reconcileOriginalKeys(hop, dispatched) {
      events.push(['reconcile', dispatched.map(entry => [entry.actor, entry.input.request_id, entry.reply])]);
      count(hop, 'sql', dispatched.length);
      count(hop, 'originalKey', dispatched.length);
      return true;
    },
    observeIndependentClosure(hop) { hop('sql'); events.push('close-observe'); return fault !== 'close'; },
    closeOwnedResources(_hop, remove) { events.push(remove ? 'destroy' : 'retain'); return true; },
  };
}

test('J1-B replay exercises the five Grant operations, live negatives and original keys within fixed distinct reserves', async () => {
  const fixture = syntheticGrantDriver();
  const keys = { alice: randomUUID(), bob: randomUUID(), aliceConflict: randomUUID() };
  const output = await runProgram(fixture, keys);
  assert.equal(output.success, true);
  assert.equal(output.checks.length, 9);
  assert.deepEqual(output.counts, { normal: { readiness: 9, sql: 36, auth: 16, rpc: 32, grant: 5, originalKey: 4 },
    close: { sql: 6, auth: 4, originalKey: 3 } });
  for (const [phase, counts] of Object.entries(output.counts))
    for (const [kind, used] of Object.entries(counts)) assert.ok(used <= grantLimits[phase][kind]);
  assert.equal(fixture.events.at(-1), 'destroy');
});

test('J1-B lost reply stops dispatch after the exact write and preserves independent emergency and observation order', async () => {
  const fixture = syntheticGrantDriver('lost-create');
  const keys = { alice: randomUUID(), bob: randomUUID(), aliceConflict: randomUUID() };
  const output = await runProgram(fixture, keys);
  assert.equal(output.success, false);
  assert.deepEqual(output.failure, { step: 'two-owner-creates', status: 'UNKNOWN' });
  assert.deepEqual(fixture.events.slice(-5), ['close-authority', 'close-sessions', ['reconcile',
    [['alice', keys.alice, 'PERSISTED'], ['bob', keys.bob, 'UNKNOWN']]], 'close-observe', 'retain']);
  assert.equal(fixture.events.filter(event => Array.isArray(event) && event[2] === keys.bob).length, 1);
});

test('J1-B keeps the isolated stopped target if cleanup cannot be independently confirmed', async () => {
  const fixture = syntheticGrantDriver('close');
  const output = await runProgram(fixture, { alice: randomUUID(), bob: randomUUID(), aliceConflict: randomUUID() });
  assert.equal(output.success, false);
  assert.equal(output.cleanup.observed, false);
  assert.equal(fixture.events.at(-1), 'retain');
});

function installFixture(fault, legacy = false) {
  const events = [];
  let database = 'postgres';
  const report = id => { events.push(id); };
  return {
    events,
    pin(db) {
      assert.equal(db, database);
      return { database, identity: fault === 'rename-pin' && database === 'ecv_s411_local' ? 'a'.repeat(64) : 'b'.repeat(64),
        run: (legacy ? 'j2-b-' : 'j2-a-') + '0123456789abcdef', local: true };
    },
    bootstrapAuth: () => report('native-auth'),
    checkpoint: id => report('checkpoint ' + id),
    installLocalAuthBridge: () => report('bridge'),
    installStockStorage: () => report('stock-storage'),
    grantFoundationUsage: () => report('foundation-usage'),
    grantRuntimeObservation: () => report('runtime-observer'),
    closeFoundationTransport: () => report('close-foundation'),
    seedLegacySites: () => report('seed legacy sites'),
    seedLegacyFileReferences: () => report('seed legacy file references'),
    verifyLegacyEvidence: () => report('verify legacy before/after'),
    activeClients: () => fault === 'connected' ? 1 : 0,
    rename(from, to) { report(from + ' -> ' + to); database = to; },
    install(entry) {
      report('install ' + entry.id);
      if (fault === entry.id) throw Error('lost install acknowledgment');
    },
    observeClosed: () => report('observe-closed'),
  };
}

const text = process.env.J2_TEST_TEXT;
const outbox = process.env.J2_TEST_OUTBOX;
test('J2 pins the 29 ordered SQL inputs and keeps original guards at every transition', { skip: !text || !outbox }, async () => {
  const plan = loadInstallPlan({ text, outbox });
  const io = installFixture();
  const result = await applyInstallPlan(plan, io);
  assert.equal(plan.entries.length, 29);
  assert.equal(plan.sha256, '232e19b07b54138eda7547cbbbe6323e6586f80a6309a99c3237dc623aa932b5');
  assert.deepEqual(io.events.filter(event => event.includes(' -> ')), [
    'postgres -> ecv_s49_r02', 'ecv_s49_r02 -> ecv_s411_local', 'ecv_s411_local -> ecv_s49_r02',
  ]);
  assert.ok(io.events.indexOf('bridge') < io.events.indexOf('install S3.6 Text 01'));
  assert.ok(io.events.indexOf('stock-storage') < io.events.indexOf('install s49/03-native-storage-policy-review.sql'));
  assert.equal(result.completed.at(-1), 'closed-catalog');
  assert.equal(result.database, 'ecv_s49_r02');
});

test('J2 stops on a connection, a renamed identity mismatch or lost SQL acknowledgement', { skip: !text || !outbox }, async () => {
  const plan = loadInstallPlan({ text, outbox });
  const clients = installFixture('connected');
  const identity = installFixture('rename-pin');
  const failure = installFixture('S3.6 Outbox 02');
  await assert.rejects(applyInstallPlan(plan, clients), /J2_RENAME_ACTIVE_CLIENTS/);
  assert.ok(!clients.events.some(event => event.includes(' -> ')));
  await assert.rejects(applyInstallPlan(plan, identity), /J2_CLUSTER_OR_DATABASE_CHANGED/);
  assert.ok(!identity.events.some(event => event.startsWith('install s411/')));
  await assert.rejects(applyInstallPlan(plan, failure), /lost install acknowledgment/);
  assert.equal(failure.events.at(-1), 'install S3.6 Outbox 02');
});

test('J2-B seeds the original revision-zero fixture and the earliest file-reference schema in distinct stages', { skip: !text || !outbox }, async () => {
  const plan = loadInstallPlan({ text, outbox });
  const io = installFixture(undefined, true);
  await assert.rejects(applyInstallPlan(plan, io), /J2_RUN_PROFILE/);
  const result = await applyInstallPlan(plan, io, { legacy: true });
  assert.ok(io.events.indexOf('seed legacy sites') < io.events.indexOf('install S3.6 Text 01'));
  assert.ok(io.events.indexOf('install s49/01-private-assets-closed.sql') < io.events.indexOf('seed legacy file references'));
  assert.ok(io.events.indexOf('seed legacy file references') < io.events.indexOf('install s49/02-native-binding-review.sql'));
  assert.deepEqual(result.completed.slice(-2), ['legacy-preservation', 'closed-catalog']);
  assert.match(legacyFileSql('j2-b-0123456789abcdef'), /s49_file_revisions/);
  const rows = legacyFileEvidence.map((ref, index) => {
    const operation = (kind, request_id, asset_id) => ({ kind, request_id, asset_id, actor_uid: ref.owner,
      actor_sid: legacySites[index].sid, grant_id: '30000000-0000-4000-8000-000000000034', fingerprint: ref.digest });
    return { ...ref, rows: { files: [{ display_name: 'synthetic.pdf', byte_size: 29 }], readyFiles: [{}], revisions: [{}],
      audit: [{}], receipts: [], snapshotFiles: [],
      operations: [operation('reference', ref.referenceKey, null), operation('upload', ref.uploadKey, ref.asset)] } };
  });
  verifyLegacyFiles(rows, structuredClone(rows));
  const changed = structuredClone(rows);
  changed[0].rows.operations[0].actor_sid = legacySites[1].sid;
  assert.throws(() => verifyLegacyFiles(rows, changed), /J2_LEGACY_FILE_CHANGED/);
  const resized = structuredClone(rows);
  resized[0].rows.files[0].byte_size = 28;
  assert.throws(() => verifyLegacyFiles(rows, resized), /J2_LEGACY_FILE_CHANGED/);
});

test('legacy upgrade comparison fails on owner mirror, historical bytes or bilingual record drift', () => {
  const rows = legacySites.map(site => ({ site: site.site, owner: site.uid, ownerMirror: site.uid, siteRevision: 0,
    oldRevision: 0, stableRecord: site.record, zh: site.zh, en: site.en, defaultLocale: site.locale, request: site.key,
    digestMatches: true, oldDigest: 'ab'.repeat(32), requestDigest: 'cd'.repeat(32),
    revisionBytes: JSON.stringify({ entries: [{ id: site.record, position: 0, translations: { zh: site.zh, en: site.en } }] }),
    rows: { account: { confirmed: 'synthetic', id: site.uid, email: site.slug + '@example.invalid', anonymous: false },
      site: { id: site.site }, settings: { default_locale: site.locale }, members: [{}], section: [{ revision: 0 }],
      entries: [{}], history: [{}], domains: [{ slug: site.slug }], translations: [{ locale: 'en' }, { locale: 'zh' }],
      locales: [{ locale: 'en', enabled: true }, { locale: 'zh', enabled: true }],
      publication: [{ state: 'unpublished', publication_revision: 0, snapshot_id: null }],
      operations: [{ id: site.operation, actor_session_id: site.sid, state: 'succeeded', result: { schema_version: 1, request_id: site.key,
        site_id: site.site, persisted: true, publication: { state: 'unpublished', snapshot_id: null, publication_revision: 0 } } }],
      audit: [{ operation_id: site.operation, result: 'succeeded' }] } }));
  verifyLegacyUpgrade(rows, structuredClone(rows));
  for (const key of ['ownerMirror', 'revisionBytes', 'stableRecord']) {
    const changed = structuredClone(rows);
    changed[1][key] = 'changed';
    assert.throws(() => verifyLegacyUpgrade(rows, changed), /J2_LEGACY_DATA_CHANGED/);
  }
  for (const field of ['domains', 'locales', 'section', 'publication', 'operations', 'audit']) {
    const changed = structuredClone(rows);
    changed[1].rows[field].pop();
    assert.throws(() => verifyLegacyUpgrade(rows, changed), /J2_LEGACY_DATA_CHANGED/);
  }
  assert.match(legacySeedSql('j2-b-0123456789abcdef'), /business_runtime WHERE singleton AND NOT enabled/);
  assert.throws(() => legacySeedSql('j2-a-0123456789abcdef'));
});

test('closed recovery checks the basis, tenant-qualified references, exact object bytes and unknown-work quarantine', () => {
  for (const tier of ['foundation', 'joint'])
    assert.equal(verifyRecovery(recoveryFixture(tier), recoveryFixture(tier)), true);
  const baseline = recoveryFixture('joint');
  const changed = recoveryFixture('joint');
  const [first] = changed.files.keys();
  changed.files.set(first, Buffer.from('corrupt'));
  assert.throws(() => verifyRecovery(baseline, changed), /J2_RECOVERY_OBJECT_BYTES/);
  const rebound = recoveryFixture('joint');
  rebound.catalog.publications[0].site = rebound.catalog.entries[1].site;
  assert.throws(() => verifyRecovery(rebound, rebound), /J2_RECOVERY_PUBLICATION_REFERENCE/);
  const replay = recoveryFixture('joint');
  replay.catalog.outbox[0].automaticRedispatch = true;
  assert.throws(() => verifyRecovery(replay, replay), /J2_RECOVERY_OUTBOX_REPLAY/);
});

test('foundation backup staging rejects changed bytes and refuses an existing restore input', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ecv-j2-backup-unit-'));
  try {
    const archive = join(root, 'archive');
    const restore = join(root, 'restore');
    writeFileSync(archive, 'PGDMP verified fixture');
    const expected = backupShape(archive);
    stageVerifiedBackup(archive, expected, restore);
    assert.equal(readFileSync(restore, 'utf8'), 'PGDMP verified fixture');
    assert.throws(() => stageVerifiedBackup(archive, expected, restore), /EEXIST/);
    writeFileSync(archive, 'PGDMP modified fixture');
    assert.throws(() => stageVerifiedBackup(archive, expected, join(root, 'other')), /J2_RECOVERY_BACKUP_CHANGED/);
  } finally { rmSync(root, { recursive: true }); }
});

test('a lost rename acknowledgement is settled only by a unique matching database identity', () => {
  const rename = { from: 'postgres', to: 'ecv_s49_r02', identity: 'f'.repeat(64) };
  assert.equal(resolveRename(rename, [{ database: rename.from, identity: rename.identity }]), rename.from);
  assert.equal(resolveRename(rename, [{ database: rename.to, identity: rename.identity }]), rename.to);
  assert.throws(() => resolveRename(rename, [{ database: rename.to, identity: 'b'.repeat(64) }]), /J2_RENAME_UNRESOLVED/);
  assert.throws(() => resolveRename(rename, [{ database: rename.from, identity: rename.identity },
    { database: rename.to, identity: rename.identity }]), /J2_RENAME_UNRESOLVED/);
});
