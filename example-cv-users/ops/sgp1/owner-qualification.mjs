import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';
import { clientFingerprint, readCredential, readReceiverCredentials } from './receiver-credentials.mjs';

const project = 'makwjnbubmrmopjhzror';
const host = 'owner-qualification.internal.example-cv.com';
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function configuredRegistrar(value) {
  return typeof value === 'string' && value.length <= 253 && value.includes('.') &&
    value !== host && !isIP(value) && value.split('.').every(label => dnsLabel.test(label));
}

export async function signingKeys(directory) {
  const slots = JSON.parse(await readCredential(directory, 'signing-keys'));
  if (!Array.isArray(slots) || slots.length === 0) throw new Error('QUALIFICATION_SIGNING_KEYS');

  const keys = new Map();
  for (const slot of slots) {
    const { id, notBefore, signUntil, verifyUntil, revoked, material } = slot ?? {};
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || keys.has(id) ||
        Object.keys(slot).length !== 6 || typeof revoked !== 'boolean' ||
        ![notBefore, signUntil, verifyUntil].every(Number.isSafeInteger) ||
        notBefore < 0 || notBefore >= signUntil || signUntil > verifyUntil) {
      throw new Error('QUALIFICATION_SIGNING_KEYS');
    }
    let macKey;
    if (revoked) {
      if (material !== null) throw new Error('QUALIFICATION_SIGNING_KEYS');
    } else {
      if (typeof material !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(material)) {
        throw new Error('QUALIFICATION_SIGNING_KEYS');
      }
      const bytes = Buffer.from(material, 'base64url');
      try {
        if (bytes.length !== 32 || bytes.toString('base64url') !== material) {
          throw new Error('QUALIFICATION_SIGNING_KEYS');
        }
        macKey = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      } finally {
        bytes.fill(0);
      }
    }
    keys.set(id, Object.freeze({ id, project, notBefore, signUntil, verifyUntil, revoked, macKey }));
  }
  const now = Math.floor(Date.now() / 1000);
  if (![...keys.values()].some(key => !key.revoked && key.notBefore <= now && now < key.signUntil)) {
    throw new Error('QUALIFICATION_SIGNING_KEYS');
  }
  return keys;
}

async function loadQualification() {
  const { startOwnerQualificationIngressService } = await import('./qualification/lib/business/owner-qualification-ingress.node.mjs');
  const { createBusinessBinding } = await import('./qualification/lib/business/binding.mjs');
  const require = createRequire(new URL('./qualification/registrar/package.json', import.meta.url));
  return { startOwnerQualificationIngressService, createBusinessBinding, Client: require('pg').Client };
}

export async function openOwnerQualification(directory, load = loadQualification) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('QUALIFICATION_NOT_CONFIGURED');
  const settings = JSON.parse(await readCredential(directory, 'settings'));
  if (settings?.enabled !== true || Object.keys(settings).length !== 4 ||
      typeof settings.preparePrivateWorkspace !== 'boolean' || !clientFingerprint(settings.trustedFingerprint) ||
      !configuredRegistrar(settings.registrarHost)) {
    throw new Error('QUALIFICATION_NOT_CONFIGURED');
  }

  const [{ tls, publishableKey }, keys, ca, cert, key] = await Promise.all([
    readReceiverCredentials(directory, host),
    signingKeys(directory),
    readCredential(directory, 'registrar-ca'),
    readCredential(directory, 'registrar-cert'),
    readCredential(directory, 'registrar-key'),
  ]);
  const registrarTls = Object.freeze({ ca, cert, key });
  createSecureContext(registrarTls);
  const { startOwnerQualificationIngressService, createBusinessBinding, Client } = await load();
  const registrar = Object.freeze({ Client, credentials: () => registrarTls, timeoutMs: 3000 });
  const dispatch = Object.freeze({
    enabled: true,
    registrar,
    lookupSigningKey(id) {
      const key = keys.get(id);
      const now = Math.floor(Date.now() / 1000);
      if (key && !key.revoked && key.notBefore <= now && now < key.signUntil) return key;
    },
    lookupKey(id) {
      const key = keys.get(id);
      if (key && !key.revoked) return key;
    },
  });
  const binding = createBusinessBinding({
    project,
    authIssuer: 'https://' + project + '.supabase.co/auth/v1',
    privateOrigin: 'https://' + host,
    registrarHost: settings.registrarHost,
    socketPath: '/run/ecv-private/postgrest.sock',
  });
  return startOwnerQualificationIngressService({
    enabled: true,
    binding,
    listenHost: '127.0.0.1',
    listenPort: 9441,
    peerPolicy: { uid: 711, gid: 729, access: 'group' },
    tls,
    publishableKey,
    trustedFingerprint: settings.trustedFingerprint,
    preparePrivateWorkspace: settings.preparePrivateWorkspace,
    initial: dispatch,
    renewal: dispatch,
  });
}

if (import.meta.main) {
  let server;
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server?.close();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    if (process.argv.length !== 2) throw new Error('QUALIFICATION_NOT_CONFIGURED');
    server = await openOwnerQualification(process.env.CREDENTIALS_DIRECTORY);
    if (stopping) server.close();
  } catch {
    console.error('Example CV Owner qualification receiver failed to start');
    process.exitCode = 1;
  }
}
