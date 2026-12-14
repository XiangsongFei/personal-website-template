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

test('Hosted pins the entire extractable public verification JWK and rejects other profiles', async t => {
  const dir = mkdtempSync(join(realpathSync(homedir()), '.ecv-jwks-ca-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const caFile = join(dir, 'test.pem');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  writeFileSync(caFile, 'test CA', {mode:0o600});
  const {publicKey} = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
  const base = {...publicKey.export({format:'jwk'}), kid:'one', alg:'ES256', use:'sig', key_ops:['verify']};
  const key = {...base, ext:true};
  const digest = keys => sha(JSON.stringify({keys}));
  let keys = [key];
  t.mock.method(globalThis, 'fetch', async () => Response.json({keys}));
  const start = (jwksSha256 = digest(keys)) => startGoalCHostedTextPostgrest({
    projectRef:ref, authIssuer:issuer, serverVersionNum:170012,
    caFile, caSha256:sha('test CA'), jwksSha256, password:'fixture',
  });
  // No binary or socket: valid pins reach the supervisor without launching a process.
  await assert.rejects(start(), /PRIVATE_POSTGREST_OPTIONS/);
  await assert.rejects(start(digest([base])), /GOAL_C_HOSTED_JWKS_FINGERPRINT/);
  for (const bad of [
    {ext:'true'}, {ext:false}, {ext:null}, {use:'enc'}, {use:undefined},
    {key_ops:undefined}, {key_ops:'verify'}, {key_ops:['verify','sign']},
    {d:'private-field'}, {unexpected:true}, {alg:'ES384'},
  ]) {
    keys = [key, {...key, kid:'two', ...bad}];
    await assert.rejects(start(digest(JSON.parse(JSON.stringify(keys)))), /GOAL_C_HOSTED_JWKS_FORMAT/);
  }
});
