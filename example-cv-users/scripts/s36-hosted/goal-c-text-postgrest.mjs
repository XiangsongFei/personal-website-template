import { createHash, createPublicKey } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { startPrivatePostgrest } from '../shared/private-postgrest.node.mjs';

const schema = 'goal_c_r3_api';
const connectionRole = 'goal_c_r3_probe_api';
const executionRole = 'goal_c_r3_probe_request';
const hexDigest = /^[a-f0-9]{64}$/;
const publicCoordinate = /^[A-Za-z0-9_-]{43}$/;
const sha = value => createHash('sha256').update(value).digest('hex');

// Match the approved key set before starting an authenticated database transport.
// Operators approve each signing-key change and restart within the connection budget.
async function readApprovedJwks(issuer, expectedSha256, signal) {
  const response = await fetch(issuer + '/.well-known/jwks.json', {
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])]),
  });
  if (!response.ok || response.redirected || !response.body) throw new Error('GOAL_C_HOSTED_JWKS_UNAVAILABLE');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) throw new Error('GOAL_C_HOSTED_JWKS_OVERSIZE');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const jwks = JSON.parse(Buffer.concat(chunks));
  const fields = ['alg', 'crv', 'key_ops', 'kid', 'kty', 'use', 'x', 'y'];
  if (!Array.isArray(jwks?.keys) || !jwks.keys.length ||
      new Set(jwks.keys.map(key => key?.kid)).size !== jwks.keys.length ||
      jwks.keys.some(key => !key || key.alg !== 'ES256' || key.kty !== 'EC' || key.crv !== 'P-256' ||
        typeof key.kid !== 'string' || !key.kid || !publicCoordinate.test(key.x) || !publicCoordinate.test(key.y) ||
        Object.keys(key).some(field => !fields.includes(field))))
    throw new Error('GOAL_C_HOSTED_JWKS_FORMAT');
  for (const key of jwks.keys) createPublicKey({key, format:'jwk'});
  const jwtSecret = JSON.stringify({keys:jwks.keys});
  if (sha(jwtSecret) !== expectedSha256) throw new Error('GOAL_C_HOSTED_JWKS_FINGERPRINT');
  return jwtSecret;
}

export async function startGoalCHostedTextPostgrest({
  projectRef, authIssuer, serverVersionNum, jwksSha256, binary, password,
  caFile, caSha256, socketPath, identityToken, signal,
} = {}) {
  if (!/^[a-z]{20}$/.test(projectRef ?? '') || authIssuer !== 'https://' + projectRef + '.supabase.co/auth/v1' ||
      serverVersionNum !== 170012 || !hexDigest.test(jwksSha256 ?? '') ||
      typeof password !== 'string' || !password || !isAbsolute(caFile ?? '') || !hexDigest.test(caSha256 ?? ''))
    throw new Error('GOAL_C_HOSTED_TEXT_BINDING');

  if (realpathSync(caFile) !== caFile) throw new Error('GOAL_C_HOSTED_CA_PATH');
  const caStat = lstatSync(caFile);
  if (!caStat.isFile() || caStat.size > 65536 || (caStat.mode & 0o022) !== 0 ||
      ![0, process.getuid()].includes(caStat.uid) || (lstatSync(dirname(caFile)).mode & 0o022) !== 0 ||
      sha(readFileSync(caFile)) !== caSha256) throw new Error('GOAL_C_HOSTED_CA_FINGERPRINT');

  const uri = new URL('postgresql://db.' + projectRef + '.supabase.co:5432/postgres');
  uri.username = connectionRole;
  uri.password = encodeURIComponent(password);
  uri.searchParams.set('sslmode', 'verify-full');
  uri.searchParams.set('sslrootcert', caFile);
  uri.searchParams.set('connect_timeout', '5');
  uri.searchParams.set('application_name', 'goal-c-hosted-text');

  return startPrivatePostgrest({
    binary, socketPath, identityToken, signal,
    databaseUri: uri.href,
    jwtSecret: await readApprovedJwks(authIssuer, jwksSha256, signal),
    audience: 'authenticated',
    schema, connectionRole, executionRole,
    jwtRoleClaimKey: '.__ecv_r3_db_role',
    identityRpc: 'identity',
    targetFingerprint: sha(projectRef + '/postgres/' + serverVersionNum),
    transactionEnd: 'commit',
    poolSize: 2,
  });
}
