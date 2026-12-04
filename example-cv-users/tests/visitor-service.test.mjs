import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createVisitorQuery } from '../ops/sgp1/visitor-query.mjs';
import { openVisitor } from '../ops/sgp1/visitor.mjs';

const baseHost = 'db.makwjnbubmrmopjhzror.supabase.co';
const poolerHost = 'aws-0-ap-southeast-1.pooler.supabase.com';
const roles = ['ecv_owner_projection_login', 'ecv_owner_pdf_recipient_login'];
const queryText = 'SELECT site_api.read_owner_pdf_recipient($1::text) AS share';
const argumentsForQuery = ['0'.repeat(64)];

function connection(authorized) {
  const calls = [];
  const options = [];
  const result = [{ share: null }];
  class Client {
    constructor(config) { options.push(config); }
    on() {}
    async connect() { calls.push('connect'); }
    async end() { calls.push('end'); }
    async query(sql, params) {
      calls.push(sql);
      if (sql.includes('transaction_read_only')) {
        assert.match(sql, /current_user=session_user/);
        assert.deepEqual(params, [options.at(-1).application_name]);
        return { command: 'SELECT', rows: [{ authorized }] };
      }
      if (sql === queryText) {
        assert.deepEqual(params, argumentsForQuery);
        return { command: 'SELECT', rows: result };
      }
      assert.ok(sql === 'BEGIN READ ONLY' || sql === 'COMMIT');
      return { command: sql === 'COMMIT' ? 'COMMIT' : 'BEGIN' };
    }
  }
  return { Client, calls, options, result };
}

test('visitor reads run under the exact dedicated login and a read-only transaction', async () => {
  for (const [role, host, user] of [[roles[0], baseHost, roles[0]], [roles[1], poolerHost, roles[1] + '.makwjnbubmrmopjhzror']]) {
    const f = connection(true);
    const read = createVisitorQuery({ Client: f.Client, host, role, ca: 'synthetic CA', password: ' scoped password ' });
    assert.equal(await read(queryText, argumentsForQuery), f.result);
    assert.deepEqual(f.calls.filter(call=>!call.includes('transaction_read_only')),
      ['connect', 'BEGIN READ ONLY', queryText, 'COMMIT', 'end']);
    assert.equal(f.options[0].user, user);
    assert.equal(f.options[0].database, 'postgres');
    assert.equal(f.options[0].ssl.rejectUnauthorized, true);
    assert.equal(f.options[0].ssl.servername, host);
    assert.equal(f.options[0].password(), ' scoped password ');
  }
});

test('wrong database identity or pre-aborted request sends no visitor RPC', async () => {
  const f = connection(false);
  const authorized = { Client: f.Client, host: baseHost, role: roles[0], ca: 'synthetic CA', password: 'synthetic' };
  assert.throws(()=>createVisitorQuery({ ...authorized, role: 'postgres' }), /NOT_CONFIGURED/);
  assert.throws(()=>createVisitorQuery({ ...authorized, host: 'unexpected.example.invalid' }), /NOT_CONFIGURED/);
  const read = createVisitorQuery(authorized);
  await assert.rejects(read(queryText, argumentsForQuery, AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(f.calls, []);
  await assert.rejects(read(queryText, argumentsForQuery), /VISITOR_DATABASE_IDENTITY/);
  assert.ok(!f.calls.includes(queryText));
  assert.equal(f.calls.at(-1), 'end');
});

test('visitor services use distinct listener identities and require an approved fixed-version authority', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ecv-visitor-launcher-'));
  t.after(()=>rm(root, { recursive:true, force:true }));
  const profiles = [['site-projection', 9453], ['site-media', 9454], ['pdf-share-reader', 9455]];
  const names = profiles.map(([name])=>'DNS:'+name+'.internal.example-cv.com');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Visitor fixture',
    '-addext','subjectAltName='+names.join(','),'-keyout',join(root,'tls-key'),'-out',join(root,'tls-cert')], {stdio:'ignore'});
  const pin = Array(32).fill('B2').join(':');
  await Promise.all([
    copyFile(join(root,'tls-cert'),join(root,'tls-ca')), copyFile(join(root,'tls-cert'),join(root,'db-ca')),
    writeFile(join(root,'db-password'),'synthetic client'),
    writeFile(join(root,'storage-publishable-key'),'sb_publishable_LOCAL_VISITOR_FIXTURE'),
    writeFile(join(root,'settings'),JSON.stringify({enabled:true,databaseHost:baseHost,peerFingerprint:pin})),
  ]);
  const f = connection(true);
  const forbidden = ()=>assert.fail('receiver must stay closed');
  const leaseVersion = async ()=>assert.fail('startup must not acquire a lease');
  const observe = async ()=>assert.fail('startup must not observe a Storage read');
  await assert.rejects(openVisitor('site-media',root,{load:async()=>({Client:f.Client,start:forbidden})}),
    /VISITOR_STORAGE_AUTHORITY_REQUIRED/);
  await assert.rejects(openVisitor('pdf-share-reader',root,{load:async()=>({Client:f.Client,start:forbidden,
    loadStorageProvider:async()=>({createScopedStorageBindings:async()=>({leaseVersion})})})}),
  /VISITOR_STORAGE_AUTHORITY_REQUIRED/);
  for (const [instance,port] of profiles) {
    const needsStorage = instance !== 'site-projection';
    const options = await openVisitor(instance,root,{load:async name=>{
      assert.equal(name,instance);
      return {Client:f.Client, start:config=>config, loadStorageProvider:needsStorage?async()=>({async createScopedStorageBindings(scope){
        assert.equal(scope.credentialsDirectory,root);
        return {leaseVersion,observe};
      }}):undefined};
    }});
    assert.equal(options.listenHost,'127.0.0.1');
    assert.equal(options.listenPort,port);
    assert.equal(options.trustedFingerprint,pin);
    assert.equal(Boolean(options.storage),needsStorage);
    if(needsStorage)assert.equal(options.storage.publishableKey,'sb_publishable_LOCAL_VISITOR_FIXTURE');
    await options.queryReadOnly(queryText,argumentsForQuery);
    assert.equal(f.options.at(-1).application_name, instance==='pdf-share-reader'?roles[1]:roles[0]);
  }
});
