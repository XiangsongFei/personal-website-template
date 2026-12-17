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
export const supportsPhaseOnePostgres = version => version === 170011 || version === 170012;

function protectedOwner(stat) {
  return (stat.uid === 0 || stat.uid === process.getuid()) && (stat.mode & 0o022) === 0;
}

function pinCaFile(path, expectedSha256) {
  if (realpathSync(path) !== path) throw new Error('GOAL_C_HOSTED_CA_PATH');
  // libpq reopens the file by path. Every directory in that path must prevent
  // unrelated local users from replacing the pinned trust bundle.
  for (let directory = dirname(path); ; directory = dirname(directory)) {
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || !protectedOwner(stat)) throw new Error('GOAL_C_HOSTED_CA_PATH');
    if (dirname(directory) === directory) break;
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || !protectedOwner(stat) || stat.size > 65536 || sha(readFileSync(path)) !== expectedSha256)
    throw new Error('GOAL_C_HOSTED_CA_FINGERPRINT');
}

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
  const fields = ['alg', 'crv', 'ext', 'key_ops', 'kid', 'kty', 'use', 'x', 'y'];
  // Hosted may emit Web Crypto's extractable marker on public verification keys.
  // Keep it in the pinned bytes and accept only the observed verify-only profile.
  const validExt = key => !Object.hasOwn(key, 'ext') ||
    (key.ext === true && key.use === 'sig' && Array.isArray(key.key_ops) &&
      key.key_ops.length === 1 && key.key_ops[0] === 'verify');
  if (!Array.isArray(jwks?.keys) || !jwks.keys.length ||
      new Set(jwks.keys.map(key => key?.kid)).size !== jwks.keys.length ||
      jwks.keys.some(key => !key || key.alg !== 'ES256' || key.kty !== 'EC' || key.crv !== 'P-256' ||
        typeof key.kid !== 'string' || !key.kid || !publicCoordinate.test(key.x) || !publicCoordinate.test(key.y) ||
        !validExt(key) || Object.keys(key).some(field => !fields.includes(field))))
    throw new Error('GOAL_C_HOSTED_JWKS_FORMAT');
  for (const key of jwks.keys) createPublicKey({key, format:'jwk'});
  const jwtSecret = JSON.stringify({keys:jwks.keys});
  if (sha(jwtSecret) !== expectedSha256) throw new Error('GOAL_C_HOSTED_JWKS_FINGERPRINT');
  return jwtSecret;
}

export function startGoalCHostedTextPostgrest(options) {
  return startTextServer(options??{},{schema,connectionRole,executionRole,application:'goal-c-hosted-text',
    claim:'.__ecv_r3_db_role'});
}

// Offline until a separately approved product service supplies its own
// credentials, trust pins and authenticated readiness check. No pilot fallback.
export async function startProductTextPostgrest(options) {
  if(options?.projectRef!=='makwjnbubmrmopjhzror'||options.serverVersionNum!==170012||
     options.socketPath!=='/run/ecv-product-api/rpc/postgrest.sock'||options.groupAccess!==true)
    throw Error('PRODUCT_POSTGREST_SCOPE');
  return startTextServer(options,{schema:'cv_product_api',connectionRole:'ecv_product_api',
    executionRole:'ecv_product_request',application:'ecv-product-text',claim:'.__ecv_product_db_role'});
}

async function startTextServer({
  projectRef, authIssuer, serverVersionNum, jwksSha256, binary, password,
  caFile, caSha256, socketPath, identityToken, signal, groupAccess = false,
}, {schema,connectionRole,executionRole,application,claim}) {
  if (!/^[a-z]{20}$/.test(projectRef ?? '') || authIssuer !== 'https://' + projectRef + '.supabase.co/auth/v1' ||
      !supportsPhaseOnePostgres(serverVersionNum) || !hexDigest.test(jwksSha256 ?? '') ||
      typeof password !== 'string' || !password || !isAbsolute(caFile ?? '') || !hexDigest.test(caSha256 ?? ''))
    throw new Error('GOAL_C_HOSTED_TEXT_BINDING');

  pinCaFile(caFile, caSha256);

  const uri = new URL('postgresql://db.' + projectRef + '.supabase.co:5432/postgres');
  uri.username = connectionRole;
  uri.password = encodeURIComponent(password);
  uri.searchParams.set('sslmode', 'verify-full');
  uri.searchParams.set('sslrootcert', caFile);
  uri.searchParams.set('connect_timeout', '5');
  uri.searchParams.set('application_name', application);

  return startPrivatePostgrest({
    binary, socketPath, identityToken, signal, groupAccess,
    databaseUri: uri.href,
    jwtSecret: await readApprovedJwks(authIssuer, jwksSha256, signal),
    audience: 'authenticated',
    schema, connectionRole, executionRole,
    jwtRoleClaimKey: claim,
    identityRpc: 'identity',
    targetFingerprint: sha(projectRef + '/postgres/' + serverVersionNum),
    transactionEnd: 'commit',
    poolSize: 2,
  });
}
