import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openOwnerUpload } from '../ops/sgp1/owner-upload.mjs';
import { createUploadVerifier } from '../ops/sgp1/upload-verifier.mjs';

const role = 'ecv_owner_upload_verifier_login';
const direct = 'db.makwjnbubmrmopjhzror.supabase.co';
const pooled = 'aws-0-ap-southeast-1.pooler.supabase.com';
const sql = 'SELECT site_private.record_owner_upload_observation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::integer,$9::text,$10::text) AS recorded';
const params = [...Array(7).fill('00000000-0000-4000-8000-000000000000'), 8, 'a'.repeat(64), 'b'.repeat(64)];

function mockDatabase({ authorized = true, recorded = true, lostCommit = false } = {}) {
  const options = [];
  const calls = [];
  class Client {
    constructor(config) { options.push(config); }
    on() {}
    async connect() { calls.push('connect'); }
    async end() { calls.push('end'); }
    async query(statement, values) {
      calls.push(statement);
      if (statement.startsWith('BEGIN ')) return { command: 'BEGIN' };
      if (statement.includes('session_user=$1::name')) {
        assert.match(statement, /transaction_isolation.*read committed/);
        assert.deepEqual(values, [role]);
        return { command: 'SELECT', rows: [{ authorized }] };
      }
      if (statement === sql) {
        assert.deepEqual(values, params);
        return { command: 'SELECT', rows: [{ recorded }] };
      }
      assert.equal(statement, 'COMMIT');
      if (lostCommit) throw new Error('LOST_COMMIT');
      return { command: 'COMMIT' };
    }
  }
  return { Client, options, calls };
}

test('the upload verifier checks its dedicated role and commits only the fixed observation statement', async () => {
  for (const [host, user] of [[direct, role], [pooled, role + '.makwjnbubmrmopjhzror']]) {
    const db = mockDatabase();
    const execute = createUploadVerifier({ Client: db.Client, host, ca: 'fixture CA', password: ' local password ' });
    await assert.rejects(execute('SELECT 1', params), /UPLOAD_DATABASE_SCOPE/);
    assert.deepEqual(db.options, []);
    assert.deepEqual(await execute(sql, params), [{ recorded: true }]);
    assert.deepEqual(db.calls.filter(call=>!call.includes('session_user=$1')),
      ['connect', 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE', sql, 'COMMIT', 'end']);
    assert.equal(db.options[0].user, user);
    assert.equal(db.options[0].ssl.servername, host);
    assert.equal(db.options[0].ssl.rejectUnauthorized, true);
    assert.equal(db.options[0].password(), ' local password ');
  }
});

test('the upload verifier closes invalid calls and leaves a lost commit to original-key reconciliation', async () => {
  for (const [fixture, error, records, commits] of [
    [{ authorized: false }, /UPLOAD_DATABASE_IDENTITY/, 0, 0],
    [{ recorded: false }, /UPLOAD_DATABASE_RESULT/, 1, 0],
    [{ lostCommit: true }, /LOST_COMMIT/, 1, 1],
  ]) {
    const db = mockDatabase(fixture);
    const execute = createUploadVerifier({ Client: db.Client, host: direct, ca: 'fixture CA', password: 'local' });
    await assert.rejects(execute(sql, params, AbortSignal.abort()), { name: 'AbortError' });
    assert.equal(db.options.length, 0);
    await assert.rejects(execute(sql, params), error);
    assert.equal(db.options.length, 1);
    assert.equal(db.calls.filter(call=>call===sql).length, records);
    assert.equal(db.calls.filter(call=>call==='COMMIT').length, commits);
    assert.equal(db.calls.at(-1), 'end');
  }
});

test('the unit binds the frozen upload receiver and fails closed without independent Storage providers', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ecv-owner-upload-service-'));
  t.after(()=>rm(directory, { recursive: true, force: true }));
  const host = 'owner-file-upload.internal.example-cv.com';
  const pin = Array(32).fill('A3').join(':');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Upload fixture',
    '-addext','subjectAltName=DNS:'+host,'-keyout',join(directory,'tls-key'),'-out',join(directory,'tls-cert')], {stdio:'ignore'});
  await Promise.all([
    copyFile(join(directory,'tls-cert'),join(directory,'tls-ca')),
    copyFile(join(directory,'tls-cert'),join(directory,'verifier-ca')),
    writeFile(join(directory,'verifier-password'),'local verifier'),
    writeFile(join(directory,'publishable-key'),'sb_publishable_LOCAL_UPLOAD_FIXTURE'),
    writeFile(join(directory,'settings'),JSON.stringify({enabled:true,databaseHost:direct,peerFingerprint:pin})),
  ]);
  const db = mockDatabase();
  const runtime = { Client: db.Client, createBusinessBinding(binding) { return binding; } };
  const forbidden = ()=>assert.fail('receiver must fail closed');
  await assert.rejects(openOwnerUpload(directory,{load:async()=>({...runtime,startOwnerUploadService:forbidden})}),
    /UPLOAD_STORAGE_AUTHORITY_REQUIRED/);
  const incomplete = { ...runtime,startOwnerUploadService:forbidden,
    loadStorageProvider:async()=>({createUploadStorageBindings:()=>({lease:forbidden})}),
  };
  await assert.rejects(openOwnerUpload(directory,{load:async()=>incomplete}), /UPLOAD_STORAGE_AUTHORITY_REQUIRED/);
  const options = await openOwnerUpload(directory,{load:async()=>({
    ...runtime,
    loadStorageProvider:async()=>({createUploadStorageBindings(scope){
      assert.equal(scope.credentialsDirectory,directory);
      return {lease:forbidden,observe:forbidden};
    }}),
    startOwnerUploadService(config){ return config; },
  })});
  assert.equal(options.listenHost,'127.0.0.1');
  assert.equal(options.listenPort,9449);
  assert.equal(options.trustedFingerprint,pin);
  assert.equal(options.binding.privateOrigin,'https://'+host);
  assert.equal(options.binding.socketPath,'/run/ecv-private/postgrest.sock');
  assert.deepEqual(options.peerPolicy,{uid:711,gid:729,access:'group'});
  assert.equal(db.options.length,0);
  assert.deepEqual(await options.executeVerifier(sql,params),[{recorded:true}]);
});
