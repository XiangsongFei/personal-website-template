import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadSql, miniflareDependencyFiles, replaceOnce, sha256, stageWorkerArtifact } from '../scripts/j1-a/inputs.mjs';
import { boundedDispatch } from '../scripts/j1-a/native.mjs';
import { createMeter, flows, limits, totalHttp } from '../scripts/j1-a/plan.mjs';
import { catalog, closeTransport, localBridge, openReadTransport } from '../scripts/j1-a/sql.mjs';
import { executeScope } from '../scripts/j1-a/workflow.mjs';

const code = (status, name) => ({ status, body: { code: name } });
const people = () => ['a','b'].map(label => ({label, key: label}));
function fixture(meter, { fault, cleanupFault } = {}) {
  let last;
  const order = [];
  let owners;
  const step = async (id, result) => meter.step(id, async hop => {
    order.push(id);
    for (const [name, count] of Object.entries(flows[id].hops)) {
      for (let i = 0; i < count; i++) hop(name);
    }
    if (fault === id) throw Error('J1_A_TRANSPORT_UNKNOWN');
    if (cleanupFault === id) throw Error('J1_A_CLOSE');
    return result;
  });
  return {
    order,
    async setup() { meter.sql(); await step('auth-ready'); },
    create: person => step('create-' + person.label),
    async login(person) { await step('login-' + person.label); person.cookie = 'synthetic'; },
    observeIdentities() { meter.sql(); },
    async workerRead(person) {
      if (!person) return step('anonymous-worker', code(401, 'IDENTITY_REQUIRED'));
      const response = await step('worker-' + person.label, code(503, 'NOT_CONFIGURED'));
      last = { name: 'get_my_site', status: 503, code: 'PT503' };
      return response;
    },
    lastRpc: () => last,
    nativeRead: id => step(id, id === 'native-no-token' ? code(401,'PGRST302')
      : id === 'native-wrong-profile' ? code(406,'PGRST106') : code(503,'PT503')),
    observeBusiness() { meter.sql(); },
    revokeTransport() { order.push('revoke'); },
    stopRest() { order.push('stopRest'); },
    logout: person => step('logout-' + person.label),
    stopWorker() { order.push('stopWorker'); },
    findCleanupIdentities() {
      meter.sql();
      for (const p of owners) p.cleanupUid = p.label;
    },
    deleteIdentity: person => step('delete-' + person.label),
    stopAuth() { order.push('stopAuth'); },
    verifyClosed() { meter.sql(); order.push('observeClose'); if (cleanupFault === 'observeClose') throw Error('CLOSE_UNKNOWN'); },
    stopDb() { order.push('stopDb'); },
    verifyListeners() { order.push('verifyListeners'); },
    removeTarget() { order.push('remove'); },
    setPeople(set) { owners = set; },
  };
}

test('complete flow charges maximum per-hop budget, including rollback-only probes and independent closure', async () => {
  const meter = createMeter();
  const actors = people();
  const io = fixture(meter);
  io.setPeople(actors);
  const cases = [];
  const result = await executeScope(io, meter, actors, (...args) => cases.push(args));
  assert.deepEqual(result, { probesPassed:true, closure:true, cleanupErrors:[] });
  assert.equal(cases.length, 9);
  assert.deepEqual(meter.snapshot().counts,
    { startup:9, identity:14, read:19, close:6, auth:27, closeAuth:4, rpc:8, originalKey:2, sql:3, closeSql:2 });
  assert.equal(meter.snapshot().totalHttp, 48);
  assert.equal(totalHttp, 90);
  assert.deepEqual(io.order.slice(-5), ['stopAuth','observeClose','stopDb','verifyListeners','remove']);
});

test('failed login stops remaining requests, reconciles Auth identities and keeps cleanup available', async () => {
  const meter = createMeter();
  const actors = people();
  const io = fixture(meter, { fault: 'login-b' });
  io.setPeople(actors);
  const result = await executeScope(io, meter, actors, () => assert.fail('unexpected business probe'));
  assert.deepEqual(result, { probesPassed:false, closure:true, stopped:'J1_A_TRANSPORT_UNKNOWN', cleanupErrors:[] });
  assert.ok(io.order.includes('delete-b'));
  assert.ok(io.order.includes('logout-a'));
  assert.ok(!io.order.includes('login-b-retry') && !io.order.includes('worker-a'));
});

test('unknown cleanup still stops services and retains the isolated target for verification', async () => {
  const meter = createMeter();
  const actors = people();
  const io = fixture(meter, { cleanupFault: 'observeClose' });
  io.setPeople(actors);
  const result = await executeScope(io, meter, actors, () => {});
  assert.equal(result.closure, false);
  assert.deepEqual(result.cleanupErrors, ['independent-closed-observation']);
  assert.ok(io.order.includes('stopDb') && !io.order.includes('remove'));
});

test('duplicates, unknown operations, post-step callbacks and request after cutoff fail closed', async () => {
  let time = 0, captured;
  const meter = createMeter(() => time);
  await meter.step('create-a', hop => {
    captured = hop;
    hop('create');
    assert.throws(() => hop('create'), /HOP_STOP/);
    assert.throws(() => hop('rpc'), /HOP_STOP/);
  });
  assert.throws(() => captured('create'), /INACTIVE_FLOW/);
  await assert.rejects(meter.step('create-a', () => assert.fail()), /FLOW_STOP/);
  await assert.rejects(meter.step('logout-a', () => assert.fail()), /FLOW_STOP/);
  time = 900_000;
  await assert.rejects(meter.step('create-b', () => assert.fail()), /TIME_STOP/);
  meter.beginClose();
  await meter.step('logout-a', hop => { hop('worker'); hop('logout'); });
  await assert.rejects(meter.step('worker-a', () => assert.fail()), /FLOW_STOP/);
  time += 600_000;
  assert.throws(() => meter.sql(), /TIME_STOP/);
});

test('regular SQL exhaustion does not consume the independent close observation reserve', () => {
  const meter = createMeter();
  for (let i=0; i<limits.sql; i++) meter.sql();
  assert.throws(() => meter.sql(), /BUDGET_STOP/);
  meter.beginClose();
  for (let i=0; i<limits.closeSql; i++) meter.sql();
  assert.throws(() => meter.sql(), /BUDGET_STOP/);
  assert.equal(meter.snapshot().counts.closeSql, limits.closeSql);
});

test('timed-out Worker dispatch aborts outbound I/O and waits for disposal before returning to close', async () => {
  const controller = new AbortController();
  const order = [];
  let stopped;
  const pending = new Set();
  const run = boundedDispatch(signal => {
    const proxy = new Promise(resolve => signal.addEventListener('abort', () => {
      setImmediate(() => { order.push('proxy settled'); resolve(); });
    }, { once: true }));
    pending.add(proxy);
    return new Promise(resolve => signal.addEventListener('abort', () => {
      order.push('dispatch aborted');
      resolve();
    }, { once: true }));
  }, {
    controller, pending, timeout: 5, drainTimeout: 1000,
    quarantine: () => new Promise(resolve => { stopped = resolve; }),
  });
  while (!stopped) await new Promise(resolve => setImmediate(resolve));
  order.push('worker disposed');
  stopped();
  await assert.rejects(run, /J1_A_WORKER_TIMEOUT/);
  assert.deepEqual(order.sort(), ['dispatch aborted', 'proxy settled', 'worker disposed']);
});

test('failed Worker disposal leaves containment unverified after abort', async () => {
  const controller = new AbortController();
  const run = boundedDispatch(() => Promise.reject(Error('dispatch failed')), {
    controller, pending: new Set(), quarantine: async () => { throw Error('Worker still running'); },
  });
  await assert.rejects(run, /J1_A_WORKER_DRAIN_UNKNOWN/);
  assert.equal(controller.signal.aborted, true);
});

test('only verified Worker bytes enter the private runtime directory', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'j1-a-worker-unit-'));
  try {
    const source = join(root, 'source');
    const destination = join(root, 'isolated');
    const original = 'export default "approved"';
    const pins = { 'server/index.js': sha256(original) };
    mkdirSync(join(source, 'server'), { recursive: true });
    const entry = join(source, 'server/index.js');
    writeFileSync(entry, original);
    writeFileSync(join(source, 'unapproved.js'), 'export default "unapproved"');
    assert.equal(stageWorkerArtifact(source, destination, pins), destination);
    writeFileSync(entry, 'export default "substituted"');
    assert.equal(readFileSync(join(destination, 'server/index.js'), 'utf8'), original);
    assert.equal(existsSync(join(destination, 'unapproved.js')), false);
    assert.throws(() => stageWorkerArtifact(source, join(root, 'changed'), pins), /J1_A_FILE_DIGEST/);
  } finally { rmSync(root, { recursive: true }); }
});

test('resolved Miniflare dependency bytes enter the binding even when the installed package version stays the same', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'j1-a-modules-unit-'));
  try {
    const add = (path, value) => {
      const absolute = join(root, path);
      mkdirSync(join(absolute, '..'), { recursive: true });
      writeFileSync(absolute, value);
    };
    const miniflare = 'node_modules/miniflare';
    const nested = miniflare + '/node_modules/test-dependency';
    add(miniflare + '/package.json', JSON.stringify({ name: 'miniflare', version: '1.0.0', dependencies: { 'test-dependency': '1.0.0' } }));
    add(nested + '/package.json', JSON.stringify({ name: 'test-dependency', version: '1.0.0' }));
    add(nested + '/index.js', 'approved executable');
    const initial = miniflareDependencyFiles(root);
    assert.equal(initial[nested + '/index.js'], sha256('approved executable'));
    add(nested + '/index.js', 'substituted executable');
    assert.notEqual(miniflareDependencyFiles(root)[nested + '/index.js'], initial[nested + '/index.js']);
  } finally { rmSync(root, { recursive: true }); }
});

test('missing and changed Text 01 are rejected and literal derivation requires uniqueness', () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'j1-a-unit-'));
  try {
    const wrong = join(dir, '01.sql');
    assert.throws(() => loadSql(wrong), /ENOENT/);
    writeFileSync(wrong, 'BEGIN; COMMIT;');
    assert.throws(() => loadSql(wrong), /J1_A_FILE_DIGEST/);
    assert.throws(() => replaceOnce('ababa','a','z'), /J1_A_REPLACEMENT/);
    assert.equal(replaceOnce('abba','bb','z'), 'aza');
  } finally { rmSync(dir, { recursive: true }); }
});

test('scope SQL and exact frozen inputs remain closed and tolerate portable location', { skip: !process.env.J1_A_TEST_TEXT }, () => {
  const sql = loadSql(process.env.J1_A_TEST_TEXT);
  assert.equal(sql.entries.length, 11);
  assert.equal(sql.entries[6].sha256, 'e8407786a504d39c64b912b4c355310a756b57369698d075d40e1f34be6016f6');
  assert.notEqual(sql.originalM7.sha256, sql.entries[6].sha256);
  for (const entry of sql.entries) assert.equal(entry.sha256, sha256(entry.sql));
  assert.match(localBridge(sql.entries), /J1_A_CLOSED_BRIDGE_SCOPE/);
  assert.doesNotMatch(localBridge(sql.entries), /SET +enabled\s*=|SET +proof_verifier_ready\s*=/i);
  assert.match(closeTransport, /REVOKE EXECUTE ON FUNCTION public\.read_public_text/);
  assert.match(catalog(false), /NO|NOT/);
  const grants = openReadTransport.split('\n').find(s => s.startsWith('GRANT EXECUTE'));
  assert.doesNotMatch(grants, /save|create_site|apply_business_grant|publish/);
});
