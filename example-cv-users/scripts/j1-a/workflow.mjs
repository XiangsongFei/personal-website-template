import assert from 'node:assert/strict';

const denied = (response, status, code) => assert.deepEqual([response.status, response.body?.code], [status, code]);
const fakeTarget = '1d080afa-b38c-4b58-b021-b6704a3622c9';
const zeroDigest = '0'.repeat(64);

export async function exercise(io, people, witness) {
  await io.setup();
  for (const person of people) await io.create(person);
  for (const person of people) await io.login(person);
  await io.observeIdentities();

  denied(await io.workerRead(), 401, 'IDENTITY_REQUIRED');
  witness('anonymous-worker', 401, 'IDENTITY_REQUIRED');
  for (const person of people) {
    const sql = io.lastRpc();
    denied(await io.workerRead(person), 503, 'NOT_CONFIGURED');
    const hit = io.lastRpc();
    assert.ok(hit !== sql && hit.name === 'get_my_site' && hit.status === 503 && hit.code === 'PT503',
      'J1_A_WORKER_DID_NOT_REACH_CLOSED_RPC');
    witness('worker-' + person.label, hit.status, hit.code);
  }
  const [a, b] = people;
  const checks = [
    ['native-introduction', 'read_introduction', { target: fakeTarget }, a, 503, 'PT503'],
    ['native-profile', 'read_resume_text', { target: fakeTarget, section_key: 'profile' }, b, 503, 'PT503'],
    ['native-text-key', 'read_resume_text_operation',
      { target: fakeTarget, section_key: 'profile', operation_id: a.key, request_digest: zeroDigest, basis: 0 }, a, 503, 'PT503'],
    ['native-intro-key', 'read_introduction_receipt',
      { target: fakeTarget, operation_id: b.key, request_digest: zeroDigest, basis: 0 }, b, 503, 'PT503'],
    ['native-no-token', 'get_my_site', {}, undefined, 401, 'PGRST302'],
    ['native-wrong-profile', 'get_my_site', {}, a, 406, 'PGRST106', 'public'],
  ];
  for (const [id, name, args, person, status, code, profile] of checks) {
    denied(await io.nativeRead(id, name, args, person, profile), status, code);
    witness(id, status, code);
  }
  await io.observeBusiness();
}

export async function executeScope(io, meter, people, witness) {
  const result = { probesPassed: false, closure: false, cleanupErrors: [] };
  try {
    await exercise(io, people, witness);
    result.probesPassed = true;
  } catch (error) {
    // No service response body, token, or assertion diff enters the receipt.
    result.stopped = /^J1_A_[A-Z_]+$/.test(error?.message) ? error.message : 'J1_A_ASSERTION';
  } finally {
    meter.beginClose();
    const attempt = async (stage, action) => {
      try { await action(); return true; }
      catch { result.cleanupErrors.push(stage); return false; }
    };

    // Revoke the SQL surface first; no protected Worker or REST traffic is allowed here.
    await attempt('revoke-private-transport', io.revokeTransport);
    await attempt('stop-postgrest', io.stopRest);
    for (const person of people) {
      if (person.cookie) await attempt('logout-' + person.label, () => io.logout(person));
    }
    await attempt('stop-worker', io.stopWorker);
    const scoped = await attempt('list-allowed-identities', io.findCleanupIdentities);
    if (scoped) {
      for (const person of people) {
        if (person.cleanupUid) await attempt('delete-' + person.label, () => io.deleteIdentity(person));
      }
    }
    await attempt('stop-auth', io.stopAuth);
    await attempt('independent-closed-observation', io.verifyClosed);
    const stopped = await attempt('stop-postgres', io.stopDb);
    const inaccessible = await attempt('independent-listener-check', io.verifyListeners);
    result.closure = stopped && inaccessible && result.cleanupErrors.length === 0;
    if (result.closure) result.closure = await attempt('remove-run-directory', io.removeTarget);
  }
  return result;
}
