import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';
import { checkServerName, clientFingerprint, readCredential, readTlsCredentials } from './receiver-credentials.mjs';
import { createVisitorQuery } from './visitor-query.mjs';

const projectionRole = 'ecv_owner_projection_login';
const profiles = new Map([
  ['site-projection', { port: 9453, role: projectionRole }],
  ['site-media', { port: 9454, role: projectionRole, storage: true }],
  ['pdf-share-reader', { port: 9455, role: 'ecv_owner_pdf_recipient_login', storage: true }],
]);

async function loadVisitor(instance) {
  const require = createRequire(new URL('./visitor-driver/package.json', import.meta.url));
  const { Client } = require('pg');
  switch (instance) {
    case 'site-projection': {
      const { startOwnerPublicProjectionService: start } = await import(
        './visitor-media/lib/publication/owner-public-projection.node.mjs'
      );
      return { Client, start };
    }
    case 'site-media': {
      const { startOwnerPublicMediaService: start } = await import(
        './visitor-media/lib/publication/owner-public-media.node.mjs'
      );
      return { Client, start, loadStorageProvider: () => import('./visitor-media/storage-provider.mjs') };
    }
    case 'pdf-share-reader': {
      const { startOwnerPdfRecipientService: start } = await import(
        './visitor-pdf/lib/pdf-share/owner-pdf-recipient.node.mjs'
      );
      return { Client, start, loadStorageProvider: () => import('./visitor-pdf/storage-provider.mjs') };
    }
  }
}

export async function openVisitor(instance, directory, { load = loadVisitor, signal } = {}) {
  const profile = profiles.get(instance);
  if (!profile || typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('VISITOR_NOT_CONFIGURED');

  const settings = JSON.parse(await readCredential(directory, 'settings'));
  if (settings?.enabled !== true || Object.keys(settings).length !== 3 ||
      typeof settings.databaseHost !== 'string' || !clientFingerprint(settings.peerFingerprint)) {
    throw new Error('VISITOR_NOT_CONFIGURED');
  }

  const [tls, ca, password] = await Promise.all([
    readTlsCredentials(directory),
    readCredential(directory, 'db-ca'),
    readCredential(directory, 'db-password'),
  ]);
  checkServerName(tls.cert, instance + '.internal.example-cv.com');
  createSecureContext(tls);
  signal?.throwIfAborted();
  const { Client, start, loadStorageProvider } = await load(instance);
  const queryReadOnly = createVisitorQuery({ Client, host: settings.databaseHost, role: profile.role, ca, password });

  let storage;
  if (profile.storage) {
    if (typeof loadStorageProvider !== 'function') {
      throw new Error('VISITOR_STORAGE_AUTHORITY_REQUIRED');
    }
    const publishableKey = (await readCredential(directory, 'storage-publishable-key')).trim();
    if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) throw new Error('VISITOR_STORAGE_NOT_CONFIGURED');
    signal?.throwIfAborted();
    const storageProvider = await loadStorageProvider();
    if (typeof storageProvider?.createScopedStorageBindings !== 'function') {
      throw new Error('VISITOR_STORAGE_AUTHORITY_REQUIRED');
    }
    signal?.throwIfAborted();
    const authority = await storageProvider.createScopedStorageBindings({ credentialsDirectory: directory });
    if (typeof authority?.leaseVersion !== 'function' || typeof authority?.observe !== 'function') {
      throw new Error('VISITOR_STORAGE_AUTHORITY_REQUIRED');
    }
    storage = {
      publishableKey,
      fetcher: globalThis.fetch,
      leaseVersion: authority.leaseVersion.bind(authority),
      observe: authority.observe.bind(authority),
    };
  }

  signal?.throwIfAborted();
  return start({
    enabled: true,
    tls,
    trustedFingerprint: settings.peerFingerprint,
    listenHost: '127.0.0.1',
    listenPort: profile.port,
    queryReadOnly,
    ...(storage && { storage }),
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
    if (process.argv.length !== 3) throw new Error('VISITOR_NOT_CONFIGURED');
    server = await openVisitor(process.argv[2], process.env.CREDENTIALS_DIRECTORY, { signal: controller.signal });
    if (controller.signal.aborted) server.close();
  } catch {
    if (!controller.signal.aborted) {
      console.error('Example CV visitor receiver failed to start');
      process.exitCode = 1;
    }
  }
}
