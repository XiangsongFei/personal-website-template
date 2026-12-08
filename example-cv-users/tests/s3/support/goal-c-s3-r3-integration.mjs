import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { checkServerIdentity } from 'node:tls';
import pg from '../../../scripts/s36-hosted/node_modules/pg/lib/index.js';
import { createBusinessBinding } from '../../../lib/business/binding.mjs';
import { createIdentityAdapter, withCredential } from '../../../lib/business/identity.mjs';
import { createS3AcceptanceProofVerifier } from '../../../scripts/s36-hosted/goal-c-r3-verifier.mjs';
import { grantBytes, proofBytes, sha256 } from '../../../lib/business/protocol.mjs';
import { startPrivatePostgrest } from '../../../scripts/shared/private-postgrest.node.mjs';

const project = 'vellypyadcxkvqftsbrg';
const issuer = 'https://' + project + '.supabase.co/auth/v1';
const run = process.env.GOAL_C_R3_DEV_ROOT;
assert.match(run ?? '', /^\/run\/user\/[0-9]+\/ecv-s3-r3\.[A-Za-z0-9]+$/);
assert.equal(realpathSync(run), run);
const directory = statSync(run);
assert.equal(directory.mode & 0o777, 0o700);
assert.equal(directory.uid, process.getuid());
const [pgPort, authPort] = readFileSync(join(run, 'ports'), 'utf8').trim().split(' ').map(Number);
assert.ok([pgPort, authPort].every(port => Number.isInteger(port) && port >= 1024 && port <= 65535));
const binaries = JSON.parse(readFileSync(process.env.GOAL_C_R3_DEV_TOOLS, 'utf8'));
const authEnvironment = JSON.parse(readFileSync(join(run, 'auth-env.json'), 'utf8'));
const authDsn = new URL(authEnvironment.DATABASE_URL);
assert.equal(authDsn.hostname, 'localhost');
assert.equal(authDsn.searchParams.get('host'), join(run, 'sock'));
assert.equal(authDsn.port, String(pgPort));
assert.equal(authEnvironment.GOTRUE_API_HOST, '127.0.0.1');
assert.equal(authEnvironment.PORT, String(authPort));
const authOrigin = 'http://127.0.0.1:' + authPort;
const verifierRole = 'goal_c_r3_probe_verifier';
const registrarRole = 'goal_c_r3_probe_registrar';
const apiRole = 'goal_c_r3_probe_api';
const requestRole = 'goal_c_r3_probe_request';
const auth = spawn(binaries.auth.path, ['serve'], { env: { PATH: '/usr/bin:/bin', ...authEnvironment }, stdio: 'ignore' });
const admin = new pg.Client({ host: join(run, 'sock'), port: pgPort, user: 'supabase_admin', database: 'postgres' });
const passwords = new Map([verifierRole, registrarRole, apiRole].map(role => [role, randomBytes(32).toString('hex')]));
const caPath = join(run, 'localhost.crt');
const ca = readFileSync(caPath);
const verifiedTls = { ca, rejectUnauthorized: true, servername: 'localhost',
  checkServerIdentity: (_, cert) => checkServerIdentity('localhost', cert) };
const key = randomBytes(32);
const keyId = 'goal-c-s3-r3-' + randomBytes(8).toString('hex');
const keyMac = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const identity = createIdentityAdapter({ issuer, auth: {
  async signInWithPassword(credentials) {
    const { access_token: accessToken, user } = await authJson('/token?grant_type=password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
    });
    return { data: { session: { access_token: accessToken, user }, user } };
  },
  async verifyTokenAndUser(token) {
    const user = await authJson('/user', { headers: { Authorization: 'Bearer ' + token } });
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    return { data: { user, claims } };
  },
} });
const binding = createBusinessBinding({ project, authIssuer: issuer, privateOrigin: 'https://localhost',
  registrarHost: 'db.' + project + '.supabase.co', testOnly: true });
let postgrest;
let registrar;
let verifier;
let enabled = false;
let evidence;

async function authJson(path, options) {
  const response = await fetch(authOrigin + path, { ...options, signal: AbortSignal.timeout(3000) });
  assert.ok(response.ok, 'GoTrue ' + path + ' HTTP ' + response.status);
  if (response.status !== 204) return response.json();
}

async function login(label) {
  const email = label + '-' + randomUUID() + '@s3-r3.invalid';
  const password = randomBytes(24).toString('hex');
  const credentials = JSON.stringify({ email, password });
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: credentials };
  await authJson('/signup', options);
  const passwordLogin = await identity.passwordLogin({ email, password });
  const token = withCredential(passwordLogin.handle, value => value);
  assert.match(token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  assert.equal(claims.iss, issuer);
  assert.ok(claims.amr.some(item => item.method === 'password'));
  return { token, uid: claims.sub, sid: claims.session_id, passwordLogin };
}

function rpc(name, token, payload, { discardReply = false } = {}) {
  return new Promise((resolve, reject) => {
    const call = request({ socketPath: postgrest.socketPath, method: 'POST', path: '/rpc/' + name,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      signal: AbortSignal.timeout(3000) }, async reply => {
      try {
        if (discardReply) {
          for await (const part of reply) void part;
          resolve();
          return;
        }
        const parts = [];
        for await (const part of reply) parts.push(part);
        resolve({ status: reply.statusCode, body: JSON.parse(Buffer.concat(parts)) });
      } catch (error) { reject(error); }
    });
    call.on('error', reject);
    call.end(JSON.stringify(payload ?? {}));
  });
}

async function signedProof(intent) {
  const proof = {
    version: 1, purpose: 'business', action: 'issue', event: 'password-login', project,
    uid: intent.uid, session_id: intent.sessionId, epoch: Number(intent.epoch), proof_id: intent.proofId,
    key_id: intent.keyId, issued_at: Math.floor(Date.now() / 1000), expires_at: intent.expiresAt,
  };
  proof.payload_digest = await sha256(grantBytes(proof));
  return proof;
}
const sign = proof => createHmac('sha256', key).update(proofBytes(proof)).digest('hex');
const register = proof => registrar.query('SELECT goal_c_r3_private.register($1::jsonb) AS registered', [proof]);
const connectNative = (role, password, appName) => new pg.Client({
  host: '127.0.0.1', port: pgPort, database: 'postgres', user: role,
  password, ssl: verifiedTls, application_name: appName,
});
const revokeSession = actor => authJson('/logout?scope=local', {
  method: 'POST', headers: { Authorization: 'Bearer ' + actor.token },
});

try {
  await admin.connect();
  const baseline = (await admin.query(`
    SELECT inet_server_addr() IS NULL AND current_setting('server_version_num')='170012'
    AND EXISTS (SELECT FROM pg_roles WHERE oid=10 AND rolname='supabase_admin')
    AND (SELECT count(*) FROM site_data.sites)=0
    AND NOT EXISTS (SELECT FROM goal_c_r3_private.scope)
    AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname=ANY($1::text[]) AND rolcanlogin)
    AS isolated`, [[verifierRole, registrarRole, apiRole, requestRole]])).rows[0];
  assert.deepEqual(baseline, { isolated: true });
  let jwks;
  for (let attempt = 0; !jwks && attempt < 50; ++attempt) {
    try { jwks = await authJson('/.well-known/jwks.json'); } catch { await wait(50); }
  }
  assert.deepEqual(jwks?.keys.map(({ alg }) => alg), ['ES256']);
  const alice = await login('alice');
  const bob = await login('bob');
  await admin.query(`INSERT INTO site_private.proof_generations(key_id,not_before,sign_until,verify_until)
    VALUES($1,clock_timestamp()-interval '1 second',clock_timestamp()+interval '5 minutes',clock_timestamp()+interval '6 minutes')`, [keyId]);
  await admin.query(`INSERT INTO goal_c_r3_private.scope VALUES
    (1,$1,$2,$5,clock_timestamp()+interval '5 minutes'), (2,$3,$4,$5,clock_timestamp()+interval '5 minutes')`,
  [alice.uid, alice.sid, bob.uid, bob.sid, keyId]);
  enabled = true;
  for (const [role, password] of passwords) await admin.query("ALTER ROLE " + role + " LOGIN PASSWORD '" + password + "'");

  const uri = new URL('postgresql://localhost:' + pgPort + '/postgres');
  uri.username = apiRole;
  uri.password = passwords.get(apiRole);
  uri.searchParams.set('hostaddr', '127.0.0.1');
  uri.searchParams.set('sslmode', 'verify-full');
  uri.searchParams.set('sslrootcert', caPath);
  const targetFingerprint = createHash('sha256').update(project + '/postgres/170012').digest('hex');
  postgrest = await startPrivatePostgrest({
    binary: binaries.rest.path, databaseUri: uri.href, jwtSecret: JSON.stringify(jwks), audience: 'authenticated',
    schema: 'goal_c_r3_api', socketPath: join(run, 'http-' + randomBytes(4).toString('hex'), 'postgres.sock'), transactionEnd: 'commit',
    identityRpc: 'identity', identityToken: alice.token, connectionRole: apiRole, executionRole: requestRole, targetFingerprint,
    jwtRoleClaimKey: '.__ecv_r3_db_role',
  });
  console.log('PASS signed GoTrue JWT, native PostgREST login/role and pinned private socket');

  const absent = await rpc('reserve_owner_qualification_intent');
  assert.ok([401, 403].includes(absent.status));
  const [header, payload, signature] = alice.token.split('.');
  const modified = payload.slice(0, -2) + (payload.at(-2) === 'a' ? 'b' : 'a') + payload.at(-1);
  assert.equal((await rpc('reserve_owner_qualification_intent', [header, modified, signature].join('.'))).status, 401);
  assert.equal((await rpc('get_my_site', alice.token)).status, 404);
  assert.equal((await rpc('register', alice.token)).status, 404);
  const acl = (await admin.query(`SELECT
    NOT pg_has_role($1,$2,'MEMBER') AND NOT pg_has_role($3,$2,'MEMBER') AS isolated,
    NOT has_function_privilege($3,'goal_c_r3_private.register(jsonb)','EXECUTE')
      AND NOT has_function_privilege($2,'goal_c_r3_private.register(jsonb)','EXECUTE') AS no_registration,
    NOT has_table_privilege($4,'goal_c_r3_private.authorizations','SELECT,INSERT,UPDATE')
      AND NOT has_function_privilege($4,'goal_c_r3_private.authorize_verified_proof(jsonb)','EXECUTE')
      AND NOT has_function_privilege($5,'goal_c_r3_private.register(jsonb)','EXECUTE')
      AND NOT has_function_privilege($3,'goal_c_r3_private.authorize_verified_proof(jsonb)','EXECUTE') AS isolated_verifier,
    NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('site_api','site_private','public') AND p.prosecdef
        AND has_function_privilege($3,p.oid,'EXECUTE')) AS legacy_definers_denied`,
  [apiRole, 'authenticated', requestRole, registrarRole, verifierRole])).rows[0];
  assert.deepEqual(acl, { isolated: true, no_registration: true, isolated_verifier: true, legacy_definers_denied: true });
  assert.ok([401, 403].includes((await rpc('prepare_owner_workspace', alice.token)).status));

  registrar = connectNative(registrarRole, passwords.get(registrarRole), 'goal-c-dev-r3-registrar');
  verifier = connectNative(verifierRole, passwords.get(verifierRole), 'goal-c-dev-r3-verifier');
  await registrar.connect();
  await verifier.connect();
  const now = Math.floor(Date.now() / 1000);
  const attest = createS3AcceptanceProofVerifier({ enabled: true, binding, identity,
    lookupKey: async id => id === keyId ? {
      id, project, revoked: false, notBefore: now - 1, signUntil: now + 300, verifyUntil: now + 360, macKey: keyMac,
    } : null,
    authorize: async proof => (await verifier.query(
      'SELECT goal_c_r3_private.authorize_verified_proof($1::jsonb) AS authorized', [proof],
    )).rows[0]?.authorized,
  });
  const native = (await registrar.query(`SELECT session_user AS login,current_user AS role,s.ssl
    FROM pg_stat_ssl s WHERE s.pid=pg_backend_pid()`)).rows[0];
  assert.deepEqual(native, { login: registrarRole, role: registrarRole, ssl: true });
  await assert.rejects(registrar.query('SELECT proof FROM goal_c_r3_private.authorizations'), { code: '42501' });
  console.log('PASS full TLS SCRAM and narrow catalog permissions');

  const first = await rpc('reserve_owner_qualification_intent', alice.token);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.state, 'claimed');
  const proof = await signedProof(first.body);
  const same = await rpc('reserve_owner_qualification_intent', alice.token);
  assert.deepEqual(same.body, { state: 'existing', proofId: proof.proof_id });
  await assert.rejects(attest(alice.passwordLogin, { proof, signature: '0'.repeat(64) }), { code: 'INVALID_PROOF' });
  await assert.rejects(register(proof), { code: '42501' });
  const unreserved = { ...proof, proof_id: randomUUID() };
  await assert.rejects(attest(alice.passwordLogin, { proof: unreserved, signature: sign(unreserved) }),
    { code: 'PROOF_AUTHORIZATION_UNKNOWN' });
  const wrongSession = { ...proof, session_id: bob.sid };
  wrongSession.payload_digest = await sha256(grantBytes(wrongSession));
  await assert.rejects(attest(alice.passwordLogin, { proof: wrongSession, signature: sign(wrongSession) }),
    { code: 'INVALID_PROOF' });
  const authorized = await attest(alice.passwordLogin, { proof, signature: sign(proof) });
  const receipt = { original_proof_id: proof.proof_id };
  const envelope = { envelope: { proof } };
  assert.deepEqual((await rpc('read_owner_qualification_receipt', alice.token, receipt)).body, { state: 'unknown' });
  assert.ok([401, 403].includes((await rpc('apply_business_grant', alice.token, envelope)).status));
  await assert.rejects(register({ ...proof, expires_at: proof.expires_at - 1 }), { code: '42501' });
  assert.equal((await register(authorized)).rows[0].registered, true);
  await assert.rejects(register(authorized), { code: '42501' });
  assert.deepEqual((await rpc('read_owner_qualification_receipt', alice.token, receipt)).body, { state: 'registered' });
  assert.deepEqual((await rpc('read_owner_qualification_receipt', bob.token, receipt)).body, { state: 'unknown' });
  assert.ok([401, 403].includes((await rpc('apply_business_grant', bob.token, envelope)).status));
  await rpc('apply_business_grant', alice.token, envelope, { discardReply: true });
  assert.deepEqual((await rpc('read_owner_qualification_receipt', alice.token, receipt)).body, { state: 'applied' });
  assert.ok([401, 403].includes((await rpc('apply_business_grant', alice.token, envelope)).status));
  console.log('PASS independent HMAC, reserved Proof and native login binding, atomic consumption and original-key lookup');

  const [firstSetup, duplicateSetup] = await Promise.all([rpc('prepare_owner_workspace', alice.token), rpc('prepare_owner_workspace', alice.token)]);
  assert.equal(firstSetup.status, 200, JSON.stringify(firstSetup.body));
  assert.deepEqual(duplicateSetup, firstSetup);
  const bobIntent = await rpc('reserve_owner_qualification_intent', bob.token);
  assert.equal(bobIntent.status, 200, JSON.stringify(bobIntent.body));
  const bobProof = await signedProof(bobIntent.body);
  const authorizedBob = await attest(bob.passwordLogin, { proof: bobProof, signature: sign(bobProof) });
  assert.equal((await register(authorizedBob)).rows[0].registered, true);
  assert.equal((await rpc('apply_business_grant', bob.token, { envelope: { proof: bobProof } })).status, 200);
  const bobSetup = await rpc('prepare_owner_workspace', bob.token);
  assert.equal(bobSetup.status, 200, JSON.stringify(bobSetup.body));
  assert.notEqual(bobSetup.body.siteId, firstSetup.body.siteId);
  const sites = (await admin.query('SELECT owner_auth_user_id,id FROM site_data.sites')).rows;
  assert.equal(sites.length, 2);
  assert.deepEqual(new Map(sites.map(row => [row.owner_auth_user_id,row.id])),
    new Map([[alice.uid,firstSetup.body.siteId],[bob.uid,bobSetup.body.siteId]]));
  const ledger = (await admin.query('SELECT count(*)::int AS count FROM site_private.grant_proofs WHERE key_id=$1', [keyId])).rows;
  assert.deepEqual(ledger, [{ count: 2 }]);
  const audit = (await admin.query(`SELECT proof_id,verifier_login,verifier_pid,registrar_login,registrar_pid,
    registration_xid::text,registered_at FROM goal_c_r3_private.authorizations
    WHERE verifier_login=$1 AND registrar_login=$2 AND registration_xid IS NOT NULL AND registered_at >= authorized_at`,
  [verifierRole, registrarRole])).rows;
  assert.deepEqual(new Set(audit.map(row => row.proof_id)), new Set([proof.proof_id, bobProof.proof_id]));
  await revokeSession(alice);
  assert.ok([401, 403].includes((await rpc('prepare_owner_workspace', alice.token)).status));
  await admin.query("UPDATE goal_c_r3_private.scope SET approved_until=clock_timestamp()-interval '1 second' WHERE uid=$1", [bob.uid]);
  assert.ok([401, 403].includes((await rpc('prepare_owner_workspace', bob.token)).status));
  console.log('PASS two real Auth Sessions, independent PostgreSQL workspaces, concurrent idempotency, logout and window expiry');

  const oldBackend = (await registrar.query('SELECT pg_backend_pid() AS pid')).rows[0];
  const rotatedPassword = randomBytes(32).toString('hex');
  await admin.query("ALTER ROLE " + registrarRole + " PASSWORD '" + rotatedPassword + "'");
  const connect = password => new pg.Client({ host: '127.0.0.1', port: pgPort, database: 'postgres', user: registrarRole,
    password, ssl: verifiedTls });
  const stale = connect(passwords.get(registrarRole));
  await assert.rejects(stale.connect(), { code: '28P01' });
  await stale.end();
  const replacement = connect(rotatedPassword);
  await replacement.connect();
  const bounded = `SELECT pid,backend_start::text,datname,application_name FROM pg_stat_activity WHERE pid=$1 AND usename=$2`;
  const saved = (await admin.query(bounded, [oldBackend.pid, registrarRole])).rows[0];
  assert.ok(saved && saved.application_name === 'goal-c-dev-r3-registrar');
  registrar.on('error', () => {});
  const stopped = (await admin.query(`SELECT pg_terminate_backend(pid,1000) AS stopped FROM pg_stat_activity
    WHERE pid=$1 AND usename=$2 AND backend_start::text=$3 AND datname=$4 AND application_name=$5`,
  [saved.pid,registrarRole,saved.backend_start,saved.datname,saved.application_name])).rows;
  assert.deepEqual(stopped, [{ stopped: true }]);
  await replacement.query('SELECT 1');
  await verifier.query('SELECT 1');
  await replacement.end();
  await revokeSession(bob);
  evidence = { environment: 'isolated OVH Dev', postgres: '17.12', hostedWrites: 0,
    originalKeyReceipt: 'applied', workspaces: sites, registrations: audit, exactRegistrarTermination: stopped[0].stopped };
  console.log('PASS rotation rejects old password, exact backend termination preserves replacement');
} finally {
  await postgrest?.close();
  await registrar?.end().catch(() => {});
  await verifier?.end().catch(() => {});
  if (enabled) {
    const operator = new pg.Client({ host: join(run, 'sock'), port: pgPort, user: 'postgres', database: 'postgres' });
    try {
      await operator.connect();
      const close = new URL('../../../supabase/candidates/goal-c-s3-r3/03-close.sql', import.meta.url);
      await operator.query(readFileSync(close, 'utf8'));
    } finally {
      await operator.end();
    }
    const closed = (await admin.query(`SELECT NOT EXISTS (SELECT FROM goal_c_r3_private.scope)
      AND NOT EXISTS (SELECT FROM pg_authid WHERE rolname=ANY($1::text[]) AND (rolcanlogin OR rolpassword IS NOT NULL))
      AND EXISTS (SELECT FROM site_private.proof_generations WHERE key_id=$2 AND revoked_at IS NOT NULL)
      AND NOT EXISTS (SELECT FROM pg_stat_activity WHERE usename=ANY($1::text[]))
      AND (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='site_private.auth_source_identity()'::regprocedure)
        ='1bf453cfc0dd9790312167c963c657885510670e49a50e273ca9197848328f40' AS closed`,
    [[verifierRole, registrarRole, apiRole], keyId])).rows[0].closed;
    assert.equal(closed, true);
    if (evidence) writeFileSync(join(run, 'evidence.json'), JSON.stringify({ ...evidence, closed }, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 });
    console.log('PASS scoped credentials revoked, no residual service connections and exact historical Auth body restored');
  }
  await admin.end();
  auth.kill('SIGTERM');
}
