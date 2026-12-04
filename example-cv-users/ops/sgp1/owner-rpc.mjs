import { isAbsolute } from 'node:path';
import { clientFingerprint, readCredential, readReceiverCredentials } from './receiver-credentials.mjs';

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

// The receiver bundle is sealed independently from the host launcher. No module
// path, project, socket or listener can be selected by service credentials.
export async function openOwnerRpc(service, directory, loadReceivers = () => import('./owner-private-rpc.mjs')) {
  const entry = rpcServices.get(service);
  if (!entry || typeof directory !== 'string' || !isAbsolute(directory)) {
    throw new Error('OWNER_RPC_SERVICE_NOT_CONFIGURED');
  }

  const settings = JSON.parse(await readCredential(directory, 'settings'));
  if (settings?.enabled !== true || Object.keys(settings).length !== 2 ||
      !clientFingerprint(settings.trustedFingerprint)) {
    throw new Error('OWNER_RPC_SERVICE_CLOSED');
  }

  const host = service + '.internal.example-cv.com';
  const { tls, publishableKey } = await readReceiverCredentials(directory, host);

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
    tls,
    publishableKey,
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
