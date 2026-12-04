import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openOwnerQualification } from '../ops/sgp1/owner-qualification.mjs';

const pin = Array(32).fill('B1').join(':');
const registrarHost = 'registered-postgres.example.invalid';
const settings = { enabled: true, preparePrivateWorkspace: true, trustedFingerprint: pin, registrarHost };

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'ecv-r3-unit-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const write = (name, value) => writeFile(join(path, name), JSON.stringify(value));
  await write('settings', settings);
  const now = Math.floor(Date.now() / 1000);
  const material = Buffer.alloc(32, 47).toString('base64url');
  const active = { id: 'active-key', notBefore: now - 60, signUntil: now + 60, verifyUntil: now + 120,
    revoked: false, material };
  await write('signing-keys', [
    active,
    { ...active, id: 'verify-only', signUntil: now - 1 },
    { ...active, id: 'revoked', revoked: true, material: null },
  ]);
  for (const [prefix, name] of [['tls', 'owner-qualification.internal.example-cv.com'], ['registrar', registrarHost]]) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=' + name, '-addext', 'subjectAltName=DNS:' + name,
      '-keyout', join(path, prefix + '-key'), '-out', join(path, prefix + '-cert')], { stdio: 'ignore' });
    await copyFile(join(path, prefix + '-cert'), join(path, prefix + '-ca'));
  }
  await writeFile(join(path, 'publishable-key'), 'sb_publishable_R3_LOCAL_FIXTURE');
  return { path, write, active };
}

test('R3 binds the existing dispatchers, certificate-only registrar and scoped non-extractable keys', async t => {
  const { path } = await fixture(t);
  const Client = class { constructor() { assert.fail('startup does not connect to the registrar'); } };
  const result = await openOwnerQualification(path, async () => ({
    Client,
    createBusinessBinding(value) { return value; },
    startOwnerQualificationIngressService(value) { return value; },
  }));
  assert.equal(result.listenHost, '127.0.0.1');
  assert.equal(result.listenPort, 9441);
  assert.equal(result.enabled, true);
  assert.deepEqual(result.peerPolicy, { uid: 711, gid: 729, access: 'group' });
  assert.equal(result.trustedFingerprint, pin);
  assert.equal(result.preparePrivateWorkspace, true);
  assert.deepEqual(result.binding, {
    project: 'makwjnbubmrmopjhzror',
    authIssuer: 'https://makwjnbubmrmopjhzror.supabase.co/auth/v1',
    privateOrigin: 'https://owner-qualification.internal.example-cv.com',
    registrarHost,
    socketPath: '/run/ecv-private/postgrest.sock',
  });
  assert.equal(result.initial, result.renewal);
  assert.equal(result.initial.enabled, true);
  assert.equal(result.initial.registrar.Client, Client);
  assert.equal(result.initial.registrar.timeoutMs, 3000);
  const registrarTls = result.initial.registrar.credentials();
  assert.deepEqual(Object.keys(registrarTls).sort(), ['ca', 'cert', 'key']);
  assert.notEqual(registrarTls.cert, result.tls.cert);
  const key = result.initial.lookupSigningKey('active-key');
  assert.equal(key.project, result.binding.project);
  assert.equal(key.macKey.extractable, false);
  assert.equal(key.macKey.algorithm.length, 256);
  assert.equal(result.initial.lookupKey('active-key'), key);
  assert.equal(result.renewal.lookupSigningKey('verify-only'), undefined);
  assert.equal(result.renewal.lookupKey('verify-only').id, 'verify-only');
  assert.equal(result.initial.lookupKey('revoked'), undefined);
  assert.equal(result.initial.lookupSigningKey('missing'), undefined);
});

test('closed, misdirected or ambiguous signing configuration stops before loading the sealed receiver', async t => {
  const { path, write, active } = await fixture(t);
  const noLoad = () => assert.fail('qualification receiver must stay closed');
  for (const changes of [{ enabled: false }, { registrarHost: 'https://wrong.example' },
    { registrarHost: '127.0.0.1' }, { registrarHost: 'owner-qualification.internal.example-cv.com' }]) {
    await write('settings', { ...settings, ...changes });
    await assert.rejects(openOwnerQualification(path, noLoad), /QUALIFICATION_NOT_CONFIGURED/);
  }
  const cli = fileURLToPath(new URL('../ops/sgp1/owner-qualification.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli], { env: { CREDENTIALS_DIRECTORY: path }, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'Example CV Owner qualification receiver failed to start');
  await write('settings', settings);
  for (const slots of [[active, active], [{ ...active, material: 'bad' }],
    [{ ...active, signUntil: active.notBefore + 1 }], [{ ...active, revoked: true }]]) {
    await write('signing-keys', slots);
    await assert.rejects(openOwnerQualification(path, noLoad), /QUALIFICATION_SIGNING_KEYS/);
  }
});
