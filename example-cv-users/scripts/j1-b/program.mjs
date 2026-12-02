import assert from 'node:assert/strict';
import { validateResult, uuid } from '../../lib/business/protocol.mjs';

const allowance = Object.freeze({
  normal: Object.freeze({ readiness: 9, auth: 18, rpc: 36, sql: 42, grant: 5, originalKey: 4 }),
  close: Object.freeze({ auth: 8, sql: 12, originalKey: 3 }),
});
export const limits = allowance;
const duration = { normal: 900_000, close: 600_000 };
const sessions = ['alice-old', 'alice', 'bob-expiring', 'bob'];

function meter(clock) {
  const counts = { normal: {}, close: {} };
  let phase = 'normal';
  let started = clock();
  return {
    hop(...kinds) {
      assert.ok(clock() - started < duration[phase], 'J1_B_TIME_STOP');
      const used = counts[phase];
      assert.ok(kinds.every(kind => (used[kind] ?? 0) < allowance[phase][kind]), 'J1_B_BUDGET_STOP');
      for (const kind of kinds) used[kind] = (used[kind] ?? 0) + 1;
    },
    close() { phase = 'close'; started = clock(); },
    snapshot() { return structuredClone(counts); },
  };
}

function result(response, status, code) {
  assert.equal(response?.status, status, 'J1_B_HTTP_STATUS');
  if (code) assert.equal(response.body?.code, code, 'J1_B_SQLSTATE');
  return response.body;
}
const denied = response => result(response, 403, '42501');

export async function runProgram(io, keys, clock = () => performance.now(), checkpoint = () => {}) {
  assert.ok(uuid(keys.alice) && uuid(keys.bob) && uuid(keys.aliceConflict) && new Set(Object.values(keys)).size === 3,
    'J1_B_RESERVED_ORIGINAL_KEYS');
  const budget = meter(clock);
  const invoke = (method, ...args) => io[method]((...kinds) => budget.hop(...kinds), ...args);
  const checks = [];
  const input = (name, requestId) => ({ schema_version: 1, request_id: requestId, slug: 'j1-b-' + name, default_locale: 'en' });
  const alice = input('alice', keys.alice);
  const bob = input('bob', keys.bob);
  const dispatched = [];
  const created = {};
  const grants = {};
  let activeStep = 'startup', failure = null;
  async function step(name, run) {
    activeStep = name;
    checkpoint({ activeStep });
    await run();
    checks.push(name);
  }
  const rpc = (session, name, args = {}, options = {}) => invoke('rpc', session, name, args, options);
  const readCreate = (actor, request) => rpc(actor, 'read_create_operation', { input: request }, { originalKey: true });
  async function sendCreate(actor, request) {
    let entry = dispatched.find(row => row.actor === actor && row.input.request_id === request.request_id);
    if (!entry) {
      entry = { actor, input: request, reply: 'UNKNOWN' };
      dispatched.push(entry);
    }
    entry.reply = 'UNKNOWN';
    checkpoint({ writeInFlight: { actor, requestId: request.request_id } });
    const response = await rpc(actor, 'create_site', { input: request });
    if (response?.status === 409 && response.body?.code === 'PT409') entry.reply = 'CONFLICT';
    if (response?.status === 200) {
      validateResult(response.body, request);
      entry.reply = 'PERSISTED';
    }
    if (entry.reply !== 'UNKNOWN') checkpoint({ writeInFlight: null });
    return response;
  }
  async function dispatchGrant(actor, action) {
    const response = await invoke('grant', actor, action);
    assert.ok(uuid(response?.grant_id) && response.status === (action === 'issue' ? 'active' : 'revoked'), 'J1_B_GRANT_RESPONSE');
    return response.grant_id;
  }
  const requireSite = async (session, site) => {
    assert.deepEqual(result(await rpc(session, 'get_my_site'), 200)?.site, { id: site, draft_revision: 0 });
  };
  try {
    await step('native-startup', () => invoke('start'));
    await step('verified-identity-and-distinct-sessions', async () => {
      await invoke('createAccount', 'alice');
      await invoke('createAccount', 'bob');
      const claims = {};
      for (const session of sessions) {
        claims[session] = await invoke('login', session);
        assert.ok(uuid(claims[session].uid) && uuid(claims[session].sid) && claims[session].emailVerified === true);
      }
      assert.equal(new Set(Object.values(claims).map(item => item.sid)).size, sessions.length);
      assert.equal(claims.alice.uid, claims['alice-old'].uid);
      assert.equal(claims.bob.uid, claims['bob-expiring'].uid);
      assert.notEqual(claims.alice.uid, claims.bob.uid);
    });
    await step('gate-open-no-grant', async () => {
      await invoke('openIsolatedGate');
      assert.deepEqual(await invoke('qualification', 'alice'), { gate: true, identity: true, eligible: true, grant: false });
      denied(await rpc('alice', 'get_my_site'));
    });
    await step('registered-grant-and-qualified-positive', async () => {
      for (const actor of sessions) grants[actor] = await dispatchGrant(actor, 'issue');
      assert.equal(new Set(Object.values(grants)).size, sessions.length);
      assert.deepEqual(await invoke('qualification', 'alice'), { gate: true, identity: true, eligible: true, grant: true });
      assert.equal(result(await rpc('alice', 'get_my_site'), 200)?.site, null);
    });
    await step('two-owner-creates', async () => {
      for (const [actor, request] of Object.entries({ alice, bob })) {
        created[actor] = validateResult(result(await sendCreate(actor, request), 200), request);
        assert.equal(created[actor].persisted, true);
      }
      assert.notEqual(created.alice.site_id, created.bob.site_id);
      assert.equal(await invoke('observeOwnerMirrors', created), true);
    });
    await step('original-key-idempotency-and-atomicity', async () => {
      assert.deepEqual(result(await readCreate('alice', alice), 200), { status: 'succeeded', result: created.alice });
      assert.deepEqual(result(await readCreate('bob', alice), 200), { status: 'not_observed' });
      assert.deepEqual(result(await sendCreate('alice', alice), 200), created.alice);
      result(await readCreate('alice', { ...alice, default_locale: 'zh' }), 409, 'PT409');
      const conflict = input('alice-extra', keys.aliceConflict);
      result(await sendCreate('alice', conflict), 409, 'PT409');
      assert.deepEqual(result(await readCreate('alice', conflict), 200), { status: 'not_observed' });
      assert.equal(await invoke('observeCreateAtomicity', created, keys), true);
    });
    await step('owner-and-cross-tenant-controls', async () => {
      for (const [owner, stranger] of [['alice', 'bob'], ['bob', 'alice']]) {
        const target = created[owner].site_id;
        await requireSite(owner, target);
        assert.equal(result(await rpc(owner, 'read_introduction', { target }), 200)?.site_id, target);
        assert.deepEqual(await invoke('qualification', stranger), { gate: true, identity: true, eligible: true, grant: true });
        denied(await rpc(stranger, 'read_introduction', { target }));
      }
      result(await rpc('anonymous', 'get_my_site'), 401, 'PGRST302');
      result(await rpc('wrong-token', 'get_my_site'), 401);
      assert.equal(await invoke('ordinaryDirectAccessDenied'), true);
    });
    await step('old-and-expired-session-controls', async () => {
      for (const [stale, current, method] of [
        ['alice-old', 'alice', 'invalidateOldSession'], ['bob-expiring', 'bob', 'expireSession'],
      ]) {
        await requireSite(stale, created[current].site_id);
        await invoke(method, stale);
        assert.deepEqual(await invoke('qualification', stale), { gate: true, identity: false, eligible: true, grant: true });
        denied(await rpc(stale, 'get_my_site'));
        await requireSite(current, created[current].site_id);
      }
    });
    await step('grant-revocation-rechecks-same-backend', async () => {
      const before = await invoke('takeBackendWitness');
      await requireSite('alice', created.alice.site_id);
      const positive = await invoke('finishBackendWitness', before);
      assert.equal(await dispatchGrant('alice', 'revoke'), grants.alice);
      assert.deepEqual(await invoke('qualification', 'alice'), { gate: true, identity: true, eligible: true, grant: false });
      const after = await invoke('takeBackendWitness');
      denied(await rpc('alice', 'get_my_site'));
      const negative = await invoke('finishBackendWitness', after);
      assert.ok(Number.isSafeInteger(positive?.pid) && positive.pid > 0 && positive.started, 'J1_B_BACKEND_REUSE_UNPROVEN');
      assert.deepEqual(positive, negative, 'J1_B_BACKEND_REUSE_UNPROVEN');
      await requireSite('bob', created.bob.site_id);
    });
  } catch (error) {
    failure = { step: activeStep, status: error?.status === 'UNKNOWN' || dispatched.some(row => row.reply === 'UNKNOWN')
      ? 'UNKNOWN' : 'STOP' };
  } finally {
    budget.close();
  }
  const cleanup = {};
  for (const [id, method, args] of [
    ['authority', 'emergencyClose', []],
    ['sessions', 'closeSessions', []],
    ['reconciliation', 'reconcileOriginalKeys', [dispatched, created]],
    ['observed', 'observeIndependentClosure', []],
  ]) {
    try { cleanup[id] = await invoke(method, ...args) === true; }
    catch { cleanup[id] = false; }
  }
  try { cleanup.resources = await invoke('closeOwnedResources', failure === null && Object.values(cleanup).every(Boolean)) === true; }
  catch { cleanup.resources = false; }
  return { checks, failure, cleanup, counts: budget.snapshot(),
    success: failure === null && Object.values(cleanup).every(Boolean) };
}
