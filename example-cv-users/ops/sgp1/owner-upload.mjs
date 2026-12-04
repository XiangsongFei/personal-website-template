import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';
import { clientFingerprint, readCredential, readReceiverCredentials } from './receiver-credentials.mjs';
import { createUploadVerifier } from './upload-verifier.mjs';

const project = 'makwjnbubmrmopjhzror';
const host = 'owner-file-upload.internal.example-cv.com';

async function loadUpload() {
  const { startOwnerUploadService } = await import('./upload/lib/assets/owner-upload-service.node.mjs');
  const { createBusinessBinding } = await import('./upload/lib/business/binding.mjs');
  const require = createRequire(new URL('./upload-verifier-driver/package.json', import.meta.url));
  return {
    Client: require('pg').Client,
    startOwnerUploadService,
    createBusinessBinding,
    loadStorageProvider: () => import('./upload/storage-provider.mjs'),
  };
}

export async function openOwnerUpload(directory, { load = loadUpload, signal } = {}) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('UPLOAD_NOT_CONFIGURED');
  const settings = JSON.parse(await readCredential(directory, 'settings'));
  if (settings?.enabled !== true || Object.keys(settings).length !== 3 ||
      typeof settings.databaseHost !== 'string' || !clientFingerprint(settings.peerFingerprint)) {
    throw new Error('UPLOAD_NOT_CONFIGURED');
  }

  const [{ tls, publishableKey }, ca, password] = await Promise.all([
    readReceiverCredentials(directory, host),
    readCredential(directory, 'verifier-ca'),
    readCredential(directory, 'verifier-password'),
  ]);
  createSecureContext(tls);
  signal?.throwIfAborted();
  const { Client, startOwnerUploadService, createBusinessBinding, loadStorageProvider } = await load();
  const executeVerifier = createUploadVerifier({ Client, host: settings.databaseHost, ca, password });
  if (typeof loadStorageProvider !== 'function') throw new Error('UPLOAD_STORAGE_AUTHORITY_REQUIRED');
  const provider = await loadStorageProvider();
  if (typeof provider?.createUploadStorageBindings !== 'function') throw new Error('UPLOAD_STORAGE_AUTHORITY_REQUIRED');
  signal?.throwIfAborted();
  const authority = await provider.createUploadStorageBindings({ credentialsDirectory: directory });
  if (typeof authority?.lease !== 'function' || typeof authority?.observe !== 'function') {
    throw new Error('UPLOAD_STORAGE_AUTHORITY_REQUIRED');
  }

  const binding = createBusinessBinding({
    project,
    authIssuer: 'https://' + project + '.supabase.co/auth/v1',
    privateOrigin: 'https://' + host,
    registrarHost: host,
    socketPath: '/run/ecv-private/postgrest.sock',
  });
  signal?.throwIfAborted();
  return startOwnerUploadService({
    enabled: true,
    binding,
    listenHost: '127.0.0.1',
    listenPort: 9449,
    peerPolicy: { uid: 711, gid: 729, access: 'group' },
    tls,
    publishableKey,
    trustedFingerprint: settings.peerFingerprint,
    fetcher: globalThis.fetch,
    lease: authority.lease.bind(authority),
    observe: authority.observe.bind(authority),
    executeVerifier,
  });
}

if (import.meta.main) {
  const controller = new AbortController();
  let server;
  const stop = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    server?.close();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    if (process.argv.length !== 2) throw new Error('UPLOAD_NOT_CONFIGURED');
    server = await openOwnerUpload(process.env.CREDENTIALS_DIRECTORY, { signal: controller.signal });
    if (controller.signal.aborted) server.close();
  } catch {
    if (!controller.signal.aborted) {
      console.error('Example CV Owner upload receiver failed to start');
      process.exitCode = 1;
    }
  }
}
