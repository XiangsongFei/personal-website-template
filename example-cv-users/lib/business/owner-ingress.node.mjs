import { lstat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { businessBinding } from './binding.mjs';
import { createOwnerAuth } from './owner-auth.node.mjs';
import { privateRpcPreflight } from './private-ingress.node.mjs';
import { deny } from './protocol.mjs';

export async function ownerRpcPreflight(options = {}, inspect = lstat) {
  const { identity, auth, publishableKey } = options;
  const withAuth = config => identity === undefined && auth === undefined && publishableKey !== undefined
    ? Object.freeze({ ...config, ...createOwnerAuth({ publishableKey }) })
    : config;
  if (options.peerPolicy?.access === undefined || options.peerPolicy.access === 'group') {
    return withAuth(await privateRpcPreflight(options, inspect));
  }
  const { enabled, binding, peerPolicy, listenHost, listenPort, trustedFingerprint, tls } = options;
  const { uid, gid, access } = peerPolicy;
  const groupReadOnly = access === 'phase1-group-readonly';
  const scope = businessBinding(binding);
  if (enabled !== true || (access !== 'owner-only' && !groupReadOnly) || !scope ||
      !Number.isSafeInteger(uid) || uid < 0 || (groupReadOnly ? !process.getgroups?.().includes(gid) : uid !== process.geteuid?.()) ||
      !Number.isSafeInteger(gid) || gid < 0 || typeof listenHost !== 'string' ||
      !Number.isSafeInteger(listenPort) || listenPort < 1024 || listenPort > 65535) {
    return deny('NOT_CONFIGURED', 503);
  }

  const config = Object.freeze({
    binding, listenHost, listenPort, identity, trustedFingerprint,
    peerPolicy: Object.freeze({ uid, gid, access }),
    tls: tls && Object.freeze({ ca: tls.ca, cert: tls.cert, key: tls.key }),
  });
  const directory = dirname(scope.socketPath);
  const owned = (stat, mode) => stat.uid === uid && stat.gid === gid && (stat.mode & 0o7777) === mode;
  let parent, socket, finalParent, finalSocket;
  try {
    parent = await inspect(directory);
    socket = await inspect(scope.socketPath);
    finalParent = await inspect(directory);
    finalSocket = await inspect(scope.socketPath);
  } catch {
    return deny('PRIVATE_SOCKET_UNSAFE', 503);
  }
  if (![parent, finalParent].every(stat => stat.isDirectory() && owned(stat, groupReadOnly ? 0o750 : 0o700)) ||
      ![socket, finalSocket].every(stat => stat.isSocket() && owned(stat, groupReadOnly ? 0o660 : 0o600)) ||
      parent.dev !== finalParent.dev || parent.ino !== finalParent.ino ||
      socket.dev !== finalSocket.dev || socket.ino !== finalSocket.ino) {
    return deny('PRIVATE_SOCKET_UNSAFE', 503);
  }
  return withAuth(config);
}
