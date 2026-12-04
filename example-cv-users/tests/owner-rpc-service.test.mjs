import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openOwnerRpc } from '../ops/sgp1/owner-rpc.mjs';

const pin = Array(32).fill('A1').join(':');
const publishableKey = 'sb_publishable_LOCAL_OWNER_RPC_FIXTURE';
const setupHost = 'owner-setup.internal.example-cv.com';

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'ecv-owner-rpc-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

async function credentials(t, hosts = [setupHost]) {
  const path = await directory(t);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=Owner RPC local fixture', '-addext', 'subjectAltName=' + hosts.map(host => 'DNS:' + host).join(','),
    '-keyout', join(path, 'tls-key'), '-out', join(path, 'tls-cert')], { stdio: 'ignore' });
  await Promise.all([
    writeFile(join(path, 'settings'), JSON.stringify({ enabled: true, trustedFingerprint: pin })),
    writeFile(join(path, 'tls-ca'), await readFile(join(path, 'tls-cert'))),
    writeFile(join(path, 'publishable-key'), publishableKey + '\n'),
  ]);
  return path;
}

const dontLoad = () => assert.fail('Receiver bundle must stay closed');

test('unconfigured unit, unsupported service and closed settings cannot load the receiver bundle', async t => {
  const path = await directory(t);
  await writeFile(join(path, 'settings'), JSON.stringify({ enabled: false, trustedFingerprint: pin }));
  await assert.rejects(openOwnerRpc('owner-setup', undefined, dontLoad), /NOT_CONFIGURED/);
  await assert.rejects(openOwnerRpc('owner-qualification', path, dontLoad), /NOT_CONFIGURED/);
  await assert.rejects(openOwnerRpc('constructor', path, dontLoad), /NOT_CONFIGURED/);
  await assert.rejects(openOwnerRpc('owner-setup', path, dontLoad), /SERVICE_CLOSED/);
  const cli = fileURLToPath(new URL('../ops/sgp1/owner-rpc.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [cli, 'owner-setup'], {
    env: { CREDENTIALS_DIRECTORY: path }, encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.equal(run.stderr.trim(), 'Example CV private RPC failed to start');
});

test('each systemd instance starts the exact matching receiver with the group socket policy', async t => {
  const expected = {
    'owner-setup': [9442, 'startOwnerSetupRpcService'],
    'owner-draft-text': [9443, 'startOwnerTextRpcService'],
    'owner-draft-metadata': [9444, 'startOwnerMetadataRpcService'],
    'owner-history': [9445, 'startOwnerHistoryRpcService'],
    'owner-file-catalog': [9446, 'startOwnerCatalogRpcService'],
    'owner-file-reference': [9447, 'startOwnerReferenceRpcService'],
    'owner-fixed-assets': [9448, 'startOwnerFixedAssetRpcService'],
    'owner-ai': [9450, 'startOwnerAiRpcService'],
    'owner-site-release': [9451, 'startOwnerSiteReleaseRpcService'],
    'owner-pdf-share': [9452, 'startOwnerPdfShareRpcService'],
  };
  const directory = await credentials(t, Object.keys(expected).map(name => name + '.internal.example-cv.com'));
  for (const [service, [port, name]] of Object.entries(expected)) {
    const host = service + '.internal.example-cv.com';
    const handle = {};
    const load = async () => ({
      createBusinessBinding(scope) {
        assert.deepEqual(scope, {
          project: 'makwjnbubmrmopjhzror',
          authIssuer: 'https://makwjnbubmrmopjhzror.supabase.co/auth/v1',
          privateOrigin: 'https://' + host, registrarHost: host,
          socketPath: '/run/ecv-private/postgrest.sock',
        });
        return handle;
      },
      [name](config) {
        assert.equal(config.enabled, true);
        assert.equal(config.binding, handle);
        assert.equal(config.listenHost, '127.0.0.1');
        assert.equal(config.listenPort, port);
        assert.deepEqual(config.peerPolicy, { uid: 711, gid: 729, access: 'group' });
        assert.equal(config.trustedFingerprint, pin);
        assert.equal(config.publishableKey, publishableKey);
        assert.match(config.tls.cert, /BEGIN CERTIFICATE/);
        assert.match(config.tls.key, /BEGIN PRIVATE KEY/);
        return config;
      },
    });
    assert.equal((await openOwnerRpc(service, directory, load)).listenPort, port);
  }
});

test('wrong server name or credential path and oversized material close before runtime import', async t => {
  const path = await credentials(t);
  await assert.rejects(openOwnerRpc('owner-draft-text', path, dontLoad), /CREDENTIAL_SCOPE/);
  const links = await directory(t);
  await symlink(join(path, 'settings'), join(links, 'settings'));
  await assert.rejects(openOwnerRpc('owner-setup', links, dontLoad), { code: 'ELOOP' });
  await rm(join(links, 'settings'));
  await mkdir(join(links, 'settings'));
  await assert.rejects(openOwnerRpc('owner-setup', links, dontLoad), /CREDENTIAL_FILE|EISDIR/);
  await writeFile(join(path, 'publishable-key'), Buffer.alloc(64 * 1024 + 1));
  await assert.rejects(openOwnerRpc('owner-setup', path, dontLoad), /CREDENTIAL_FILE/);
});
