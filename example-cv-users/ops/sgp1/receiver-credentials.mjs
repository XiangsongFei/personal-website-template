import { X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';

const fingerprint = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

export function clientFingerprint(value) {
  return typeof value === 'string' && fingerprint.test(value);
}

export async function readCredential(directory, name) {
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

export async function readTlsCredentials(directory, prefix = '') {
  const [ca, cert, key] = await Promise.all(
    ['tls-ca', 'tls-cert', 'tls-key'].map(name => readCredential(directory, prefix + name)),
  );
  return { ca, cert, key };
}

export function checkServerName(certificate, host) {
  const leaf = new X509Certificate(certificate);
  const now = Date.now();
  if (!leaf.checkHost(host, { subject: 'never', wildcards: false }) || now < Date.parse(leaf.validFrom) ||
      now >= Date.parse(leaf.validTo)) throw new Error('OWNER_RPC_CREDENTIAL_SCOPE');
}

export async function readReceiverCredentials(directory, host, prefix = '') {
  const [tls, key] = await Promise.all([readTlsCredentials(directory, prefix), readCredential(directory, prefix + 'publishable-key')]);
  checkServerName(tls.cert, host);
  const publishableKey = key.trim();
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    throw new Error('OWNER_RPC_CREDENTIAL_SCOPE');
  }
  return { tls, publishableKey };
}
