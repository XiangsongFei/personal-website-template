import { X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const project = 'makwjnbubmrmopjhzror';
const rpcServices = new Map([
  ['owner-setup', [9442, 'startOwnerSetupRpcService']],
  ['owner-draft-text', [9443, 'startOwnerTextRpcService']],
  ['owner-draft-metadata', [9444, 'startOwnerMetadataRpcService']],
  ['owner-history', [9445, 'startOwnerHistoryRpcService']],
  ['owner-file-catalog', [9446, 'startOwnerCatalogRpcService']],
  ['owner-file-reference', [9447, 'startOwnerReferenceRpcService']],
  ['owner-fixed-assets', [9448, 'startOwnerFixedAssetRpcService']],
  ['owner-ai', [9450, 'startOwnerAiRpcService']],
  ['owner-site-release', [9451, 'startOwnerSiteReleaseRpcService']],
  ['owner-pdf-share', [9452, 'startOwnerPdfShareRpcService']],
]);
const fingerprint = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

async function readCredential(directory, name) {
  const file = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 64 * 1024) {
      throw new Error('OWNER_RPC_CREDENTIAL_FILE');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size) throw new Error('OWNER_RPC_CREDENTIAL_CHANGED');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}

// The receiver bundle is sealed independently from the host launcher. No module
// path, project, socket or listener can be selected by service credentials.
export async function openOwnerRpc(service, directory, loadReceivers = () => import('./owner-private-rpc.mjs')) {
  const entry = rpcServices.get(service);
  if (!entry || typeof directory !== 'string' || !isAbsolute(directory)) {
    throw new Error('OWNER_RPC_SERVICE_NOT_CONFIGURED');
  }

  const settings = JSON.parse(await readCredential(directory, 'settings'));
  if (settings?.enabled !== true || Object.keys(settings).length !== 2 ||
      typeof settings.trustedFingerprint !== 'string' || !fingerprint.test(settings.trustedFingerprint)) {
    throw new Error('OWNER_RPC_SERVICE_CLOSED');
  }

  const [ca, cert, key, publishableKey] = await Promise.all(
    ['tls-ca', 'tls-cert', 'tls-key', 'publishable-key'].map(name => readCredential(directory, name)),
  );
  const host = service + '.internal.example-cv.com';
  const leaf = new X509Certificate(cert);
  const now = Date.now();
  if (!leaf.checkHost(host, { subject: 'never', wildcards: false }) || now < Date.parse(leaf.validFrom) ||
      now >= Date.parse(leaf.validTo) || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey.trim())) {
    throw new Error('OWNER_RPC_CREDENTIAL_SCOPE');
  }

  const [listenPort, starter] = entry;
  const receivers = await loadReceivers();
  const binding = receivers.createBusinessBinding({
    project,
    authIssuer: 'https://' + project + '.supabase.co/auth/v1',
    privateOrigin: 'https://' + host,
    registrarHost: host,
    socketPath: '/run/ecv-private/postgrest.sock',
  });
  return receivers[starter]({
    enabled: true,
    binding,
    listenHost: '127.0.0.1',
    listenPort,
    peerPolicy: { uid: 711, gid: 729, access: 'group' },
    trustedFingerprint: settings.trustedFingerprint,
    tls: { ca, cert, key },
    publishableKey: publishableKey.trim(),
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
    if (process.argv.length !== 3) throw new Error('OWNER_RPC_SERVICE_NOT_CONFIGURED');
    server = await openOwnerRpc(process.argv[2], process.env.CREDENTIALS_DIRECTORY);
    if (stopping) server.close();
  } catch {
    console.error('Example CV private RPC failed to start');
    process.exitCode = 1;
  }
}
