import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';
import { checkServerName, clientFingerprint, readCredential, readTlsCredentials } from './receiver-credentials.mjs';

const recipientHost = 'outbox-invalidation.internal.example-cv.com';
const recipientOrigin = 'https://' + recipientHost + ':9460';

async function loadOutbox(instance) {
  const require = createRequire(new URL('./outbox-driver/package.json', import.meta.url));
  const { Client } = require('pg');
  if (instance === 'sender') {
    const { startOwnerOutboxScheduler } = await import('./outbox-sender/lib/publication/owner-outbox-consumer.node.mjs');
    return { Client, startOwnerOutboxScheduler };
  }
  const { startPublicationInvalidationRecipient } = await import(
    './outbox-invalidation/lib/publication/owner-outbox-recipient.node.mjs'
  );
  return { Client, startPublicationInvalidationRecipient };
}

export async function openOutbox(instance, directory, { load = loadOutbox, signal, report } = {}) {
  if ((instance !== 'sender' && instance !== 'invalidation') ||
      typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('OUTBOX_NOT_CONFIGURED');

  const settings = JSON.parse(await readCredential(directory, 'settings'));
  if (settings?.enabled !== true || Object.keys(settings).length !== 3 ||
      typeof settings.databaseHost !== 'string' || !clientFingerprint(settings.peerFingerprint)) {
    throw new Error('OUTBOX_NOT_CONFIGURED');
  }

  const [tls, ca, password] = await Promise.all([
    readTlsCredentials(directory),
    readCredential(directory, 'db-ca'),
    readCredential(directory, 'db-password'),
  ]);
  createSecureContext(tls);
  if (instance === 'invalidation') checkServerName(tls.cert, recipientHost);

  const runtime = await load(instance);
  const database = { Client: runtime.Client, host: settings.databaseHost, ca, readPassword: () => password, timeoutMs: 3000 };
  signal?.throwIfAborted();

  if (instance === 'sender') {
    return runtime.startOwnerOutboxScheduler({
      enabled: true,
      database,
      recipient: { origin: recipientOrigin, recipientFingerprint: settings.peerFingerprint, tls },
      intervalMs: 15_000,
      batchSize: 5,
      report,
    });
  }

  const server = await runtime.startPublicationInvalidationRecipient({
    enabled: true,
    database,
    origin: recipientOrigin,
    listenHost: '127.0.0.1',
    listenPort: 9456,
    trustedFingerprint: settings.peerFingerprint,
    tls,
  });
  const done = new Promise(resolve => server.once('close', resolve));
  return { done, stop: () => server.close() };
}

if (import.meta.main) {
  const controller = new AbortController();
  let service;
  const stop = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    service?.stop();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    if (process.argv.length !== 3) throw new Error('OUTBOX_NOT_CONFIGURED');
    service = await openOutbox(process.argv[2], process.env.CREDENTIALS_DIRECTORY, {
      signal: controller.signal,
      report({ state, outcomes }) {
        console.info(JSON.stringify({ service: 'outbox-sender', state, outcomes }));
      },
    });
    if (controller.signal.aborted) service.stop();
    await service.done;
  } catch {
    if (!controller.signal.aborted) {
      console.error('Example CV Outbox service failed');
      process.exitCode = 1;
    }
  }
}
