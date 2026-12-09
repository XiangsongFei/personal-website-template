import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startGoalCHostedTextPostgrest } from '../scripts/s36-hosted/goal-c-text-postgrest.mjs';

const ref = 'kkrunaccewquetvuhzxe';
const issuer = 'https://' + ref + '.supabase.co/auth/v1';
test('Hosted text binds JWKS to the exact project and refuses a changed key set', async t => {
  const fixture = mkdtempSync(join(realpathSync(homedir()), '.ecv-text-ca-'));
  t.after(() => rmSync(fixture,{recursive:true,force:true}));
  const ca = 'synthetic CA bytes';
  const caFile = join(fixture, 'server-ca.pem');
  writeFileSync(caFile,ca,{mode:0o600});
  const settings = {
    projectRef: ref, authIssuer: issuer, serverVersionNum: 170012,
    jwksSha256: 'a'.repeat(64), caFile, caSha256: createHash('sha256').update(ca).digest('hex'),
    password: 'synthetic%yes:@/credential',
  };
  const { publicKey } = generateKeyPairSync('ec', { namedCurve:'prime256v1' });
  const jwks = {keys:[{...publicKey.export({format:'jwk'}), kid:'test', alg:'ES256'}]};
  const read = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, issuer + '/.well-known/jwks.json');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers, undefined);
    return Response.json(jwks);
  });
  await assert.rejects(startGoalCHostedTextPostgrest({...settings,authIssuer:'https://wrong.invalid/auth/v1'}),
    /GOAL_C_HOSTED_TEXT_BINDING/);
  await assert.rejects(startGoalCHostedTextPostgrest({...settings,serverVersionNum:170010}),
    /GOAL_C_HOSTED_TEXT_BINDING/);
  await assert.rejects(startGoalCHostedTextPostgrest({...settings,caSha256:'a'.repeat(64)}),
    /GOAL_C_HOSTED_CA_FINGERPRINT/);
  chmodSync(fixture,0o770);
  try {
    await assert.rejects(startGoalCHostedTextPostgrest(settings), /GOAL_C_HOSTED_CA_PATH/);
  } finally {
    chmodSync(fixture,0o700);
  }
  assert.equal(read.mock.callCount(), 0);
  await assert.rejects(startGoalCHostedTextPostgrest(settings), /GOAL_C_HOSTED_JWKS_FINGERPRINT/);
  const jwksSha256 = createHash('sha256').update(JSON.stringify(jwks)).digest('hex');
  // An approved key set reaches the supervisor. Intentionally omit the binary and socket.
  await assert.rejects(startGoalCHostedTextPostgrest({...settings,jwksSha256}), /PRIVATE_POSTGREST_OPTIONS/);
  await assert.rejects(startGoalCHostedTextPostgrest({...settings,jwksSha256,serverVersionNum:170011}),
    /PRIVATE_POSTGREST_OPTIONS/);
  assert.equal(read.mock.callCount(), 3);
});
