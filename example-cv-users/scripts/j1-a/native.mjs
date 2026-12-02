import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { existsSync, unlinkSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { app, freeGiB, sha256, stageWorkerArtifact } from './inputs.mjs';
import { authAcl, authLogin, apiLogin, bootstrap, catalog, closeTransport, issuer, localBridge,
  openReadTransport, project, readFunctions } from './sql.mjs';
import { assertListenerOwner, assertSocketIdentity, authCatalog, child, dbTarget, freePort, listedUsers, portClosed, stopChild, unixRpc, waitForRest } from './target.mjs';

const authOrigin = new URL(issuer).origin;
const privateOrigin = 'https://users.draft.example.invalid';
const keyName = 'sb_publishable_SYNTHETIC_J1_A';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const routes = {
  'GET /.well-known/jwks.json': 'jwks', 'GET /user': 'user',
  'POST /token?grant_type=password': 'password', 'POST /logout?scope=local': 'logout',
};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const within = (job, ms, code) => {
  let timer;
  return Promise.race([job, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(code)), ms); })])
    .finally(() => clearTimeout(timer));
};

export async function boundedDispatch(start, { controller, pending, quarantine, timeout = 22_000, drainTimeout = 8_000 }) {
  const job = Promise.resolve().then(() => start(controller.signal));
  try {
    return await within(job, timeout, 'J1_A_WORKER_TIMEOUT');
  } catch (error) {
    controller.abort(error);
    // Disposal stops code in workerd, including work that outlives its client.
    // Await the dispatched request and already-admitted outbound I/O as well.
    const outcomes = await within(Promise.allSettled([job, ...pending, quarantine()]),
      drainTimeout, 'J1_A_WORKER_DRAIN_UNKNOWN');
    if (outcomes.at(-1).status !== 'fulfilled') throw Error('J1_A_WORKER_DRAIN_UNKNOWN');
    throw error;
  }
}

export function syntheticPeople(run) {
  return ['a','b'].map(label => ({ label, email: run + '-' + label + '@example.invalid',
    password: randomBytes(24).toString('base64url'), key: randomUUID() }));
}
function identityFromToken(token, pair, person) {
  const [header, payload, mac, ...unexpected] = token.split('.');
  const h = JSON.parse(Buffer.from(header, 'base64url'));
  const p = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.ok(!unexpected.length && h.alg === 'ES256' &&
    verify('sha256', Buffer.from(header + '.' + payload), { key: pair.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(mac, 'base64url')),
    'J1_A_TOKEN_SIGNATURE');
  assert.ok(p.sub === person.uid && p.iss === issuer && p.aud === 'authenticated' && p.role === 'authenticated' &&
    p.is_anonymous === false && p.amr?.some(entry => entry.method === 'password') && p.exp > Date.now() / 1000,
    'J1_A_TOKEN_SCOPE');
  assert.match(p.session_id, uuid);
  return p.session_id;
}

export function nativeIo({ run, inputs, meter, people, receipt, persist, interrupted }) {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const kid = 'j1-a-' + randomBytes(8).toString('hex');
  const jwk = { ...pair.privateKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig', key_ops: ['sign'] };
  const target = dbTarget(run, inputs.binding.tools, meter);
  let pinned = false, migrated = false, installed = false, auth, rest, restIdentity, worker, authPort, workerPort, origin, authBase, active, last;
  let workerDisposal, workerResolution;
  function admin() {
    const header = encode({ alg: 'ES256', kid, typ: 'JWT' });
    const claims = encode({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 60 });
    const input = header + '.' + claims;
    return input + '.' + sign('sha256', Buffer.from(input), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  }
  async function goTrue(hop, kind, path, method = 'GET', token, body, dispatchSignal) {
    dispatchSignal?.throwIfAborted();
    if (kind !== 'readiness') assertListenerOwner(auth, authPort);
    hop(kind);
    const timeout = AbortSignal.timeout(3800);
    return fetch(authBase + path, { method, redirect: 'error', signal: dispatchSignal ? AbortSignal.any([timeout, dispatchSignal]) : timeout,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
  }
  function verifyCatalog(transport) {
    const observed = target.observe(catalog(transport));
    assert.equal(observed.scope, run);
    assert.ok(Object.entries(observed).every(([name, value]) => name === 'scope' || value === true), 'J1_A_CATALOG');
    return Object.keys(observed).filter(name => name !== 'scope');
  }
  function noStop() {
    assert.ok(!interrupted(), 'J1_A_INTERRUPTED');
    assert.ok(freeGiB('/private/tmp') >= 6, 'J1_A_DISK_STOP');
  }
  function disposeWorker() {
    if (worker) workerDisposal ??= worker.dispose();
    return workerDisposal;
  }
  function workerStep(id, path, { method = 'GET', person, body, headers = {} } = {}) {
    return meter.step(id, async hop => {
      if (!id.startsWith('logout-')) noStop();
      const controller = new AbortController();
      const pending = new Set();
      active = { id, hop, person, signal: controller.signal, pending };
      try {
        return await boundedDispatch(async signal => {
          hop('worker');
          const response = await worker.dispatchFetch(origin + path, {
            method, redirect: 'manual', signal,
            headers: { ...headers, ...(body ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
              ...(person?.cookie ? { Cookie: person.cookie } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
          const value = await response.json();
          return { status: response.status, body: value, headers: response.headers };
        }, { controller, pending, quarantine: disposeWorker });
      } finally { active = undefined; }
    });
  }
  function requireContext(context) {
    assert.ok(context && active === context, 'J1_A_PROXY_FLOW_CHANGED');
    context.signal.throwIfAborted();
  }
  function trackProxy(handler) {
    return async request => {
      const context = active;
      requireContext(context);
      const job = handler(request, context);
      context.pending.add(job);
      try { return await job; }
      finally { context.pending.delete(job); }
    };
  }
  async function authProxy(request, context) {
    const url = new URL(request.url);
    assert.ok(context && url.origin === authOrigin && url.pathname.startsWith('/auth/v1/') &&
      request.headers.get('apikey') === keyName, 'J1_A_AUTH_PROXY_SCOPE');
    const path = url.pathname.slice('/auth/v1'.length) + url.search;
    const kind = routes[request.method + ' ' + path];
    assert.ok(kind, 'J1_A_AUTH_PROXY_ROUTE');
    const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '');
    let body;
    if (kind === 'password') {
      body = await request.json();
      assert.ok(active === context && body.email === context.person?.email && body.password === context.person?.password,
        'J1_A_AUTH_IDENTITY_SCOPE');
    }
    if (kind === 'user' || kind === 'logout') {
      assert.ok(context.person?.token && bearer === context.person.token, 'J1_A_AUTH_TOKEN_SCOPE');
    }
    requireContext(context);
    const response = await goTrue(context.hop, kind, path, request.method, kind === 'user' || kind === 'logout' ? bearer : undefined,
      body, context.signal);
    if (kind === 'password' && response.ok) {
      const data = await response.clone().json();
      requireContext(context);
      assert.equal(data.user?.id, context.person.uid);
      context.person.sid = identityFromToken(data.access_token, pair, context.person);
      context.person.token = data.access_token;
    }
    return response;
  }
  async function privateProxy(request, context) {
    const url = new URL(request.url);
    const token = request.headers.get('authorization');
    assert.ok(context && /^worker-[ab]$/.test(context.id) && request.method === 'POST' &&
      url.origin === privateOrigin && url.pathname === '/rpc/get_my_site' && !url.search && !request.headers.has('cookie') &&
      token === 'Bearer ' + context.person.token, 'J1_A_PRIVATE_PROXY_SCOPE');
    assert.deepEqual(await request.json(), {});
    requireContext(context);
    assertSocketIdentity(target.restSocket, restIdentity);
    context.hop('binding');
    context.hop('rpc');
    const r = await unixRpc(target.restSocket, 'get_my_site', {}, context.person.token, 'site_api', context.signal);
    last = { name: 'get_my_site', status: r.status, code: r.body.code };
    return Response.json(r.body, { status: r.status });
  }
  return {
    async setup() {
      noStop();
      receipt.targetRoot = target.root;
      persist();
      const workerDirectory = stageWorkerArtifact(join(app, 'dist'), join(target.root, 'worker-dist'), inputs.workerFiles);
      const runtimeDirectory = stageWorkerArtifact(app, join(target.root, 'worker-runtime'), inputs.workerRuntimeFiles,
        [inputs.workerdRelative]);
      const runtimePrefix = pathToFileURL(runtimeDirectory + '/').href;
      workerResolution = registerHooks({
        resolve(specifier, context, next) {
          const resolved = next(specifier, context);
          if (context.parentURL?.startsWith(runtimePrefix))
            assert.ok(resolved.url.startsWith(runtimePrefix) || resolved.url.startsWith('node:'), 'J1_A_RUNTIME_IMPORT_ESCAPE');
          return resolved;
        },
      });
      const { runtime: makeWorker } = await import(pathToFileURL(join(runtimeDirectory, inputs.runtimeModule)).href);
      receipt.dbFingerprint = target.start();
      pinned = true;
      persist();
      target.query('BEGIN;\n' + bootstrap + '\nCOMMIT;');
      authPort = await freePort();
      authBase = 'http://127.0.0.1:' + authPort;
      const env = {
        GOTRUE_JWT_SECRET: randomBytes(32).toString('hex'), GOTRUE_JWT_KEYS: JSON.stringify([jwk]),
        GOTRUE_JWT_ISSUER: issuer, GOTRUE_JWT_EXP: '1200', GOTRUE_JWT_AUD: 'authenticated',
        GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated', GOTRUE_JWT_ADMIN_ROLES: 'service_role',
        GOTRUE_DB_DRIVER: 'postgres', DB_NAMESPACE: 'auth', DATABASE_URL: target.dsn(authLogin),
        API_EXTERNAL_URL: authBase, GOTRUE_SITE_URL: authBase, GOTRUE_API_HOST: '127.0.0.1', PORT: String(authPort),
        GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true', GOTRUE_DISABLE_SIGNUP: 'true', GOTRUE_MAILER_AUTOCONFIRM: 'true',
        GOTRUE_SMTP_HOST: '127.0.0.1', GOTRUE_SMTP_PORT: '1',
      };
      target.execute('auth', ['migrate'], { env });
      migrated = true;
      target.query('BEGIN;\n' + authAcl + '\nCOMMIT;');
      for (const [index, entry] of inputs.sql.entries.entries()) {
        noStop();
        if (index === 7) target.query(localBridge(inputs.sql.entries));
        target.query(entry.sql, 'postgres');
        if (index === 0) target.query('GRANT USAGE ON SCHEMA site_data,site_private,site_api TO postgres;');
        if (index === 2) target.query('GRANT SELECT ON site_private.business_runtime TO postgres;');
        receipt.lastInstalled = entry.name;
        persist();
      }
      // First inspect complete closed ACLs; temporary access is read-only and scope-limited.
      target.query(closeTransport);
      installed = true;
      receipt.install = verifyCatalog(false);
      target.query(openReadTransport);
      receipt.readTransport = verifyCatalog(true);
      auth = await child(inputs.binding.tools.auth, target.root, ['serve'], env, 'auth');
      const keys = await meter.step('auth-ready', async hop => {
        for (let attempt = 0; attempt < 8; attempt++) {
          noStop();
          let jwks;
          try {
            const response = await goTrue(hop, 'readiness', '/.well-known/jwks.json');
            if (response.ok) jwks = await response.json();
          } catch (error) {
            if (/^J1_A_/.test(error.message)) throw error;
          }
          if (jwks) {
            const expected = pair.publicKey.export({ format: 'jwk' });
            assert.ok(jwks.keys?.length === 1 && ['kty','crv','x','y'].every(k => jwks.keys[0][k] === expected[k]) &&
              jwks.keys[0].kid === kid && !jwks.keys[0].d, 'J1_A_JWKS');
            const health = await goTrue(hop, 'health', '/health');
            assert.ok(health.ok && (await health.json()).version === 'v2.198.0', 'J1_A_AUTH_HEALTH');
            return jwks;
          }
          await wait(125);
        }
        throw Error('J1_A_AUTH_NOT_READY');
      });
      rest = await child(inputs.binding.tools.rest, target.root, [], {
        PGRST_DB_URI: target.dsn(apiLogin), PGRST_DB_SCHEMAS: 'site_api', PGRST_DB_CONFIG: 'false',
        PGRST_DB_CHANNEL_ENABLED: 'false', PGRST_DB_POOL: '1', PGRST_OPENAPI_MODE: 'disabled',
        PGRST_JWT_AUD: 'authenticated', PGRST_JWT_SECRET: JSON.stringify(keys), PGRST_DB_TX_END: 'rollback',
        PGRST_SERVER_UNIX_SOCKET: target.restSocket, PGRST_SERVER_UNIX_SOCKET_MODE: '600',
        PGRST_SERVER_HOST: '127.0.0.1', PGRST_LOG_LEVEL: 'crit',
      }, 'rest');
      restIdentity = await waitForRest(rest, target.restSocket);
      origin = 'http://127.0.0.1:8795';
      // This process is dedicated to the approved runner. Miniflare retains
      // these private paths for startup and static asset reads.
      process.env.MINIFLARE_WORKERD_PATH = join(runtimeDirectory, inputs.workerdRelative);
      worker = makeWorker({
        host: '127.0.0.1', port: 0,
        bindings: {
          USERS_MODE: 'isolated', USERS_PROJECT_REF: project, USERS_APP_ORIGIN: origin, USERS_SUPABASE_URL: authOrigin,
          USERS_PUBLISHABLE_KEY: keyName, USERS_CURRENT_PASSWORD_POLICY: 'ON', USERS_INTRODUCTION_MODE: 'synthetic',
        },
        outboundService: trackProxy(authProxy), serviceBindings: { USERS_INTRODUCTION_RPC: trackProxy(privateProxy) },
      }, workerDirectory);
      const address = await within(worker.ready, 15_000, 'J1_A_WORKER_NOT_READY');
      assert.equal(address.hostname, '127.0.0.1');
      workerPort = Number(address.port);
      assert.ok(Number.isInteger(workerPort) && workerPort > 0 && workerPort !== authPort, 'J1_A_WORKER_PORT');
    },
    async create(person) {
      noStop();
      await meter.step('create-' + person.label, async hop => {
        const r = await goTrue(hop, 'create', '/admin/users', 'POST', admin(),
          { email: person.email, password: person.password, email_confirm: true });
        assert.equal(r.status, 200);
        const u = await r.json();
        assert.match(u.id, uuid);
        assert.equal(u.email, person.email);
        person.uid = u.id;
      });
    },
    async login(person) {
      const r = await workerStep('login-' + person.label, '/api/account/login',
        { method: 'POST', body: { email: person.email, password: person.password }, person });
      assert.ok(r.status === 200 && r.body.user?.id === person.uid && person.token && person.sid, 'J1_A_WORKER_LOGIN');
      const cookies = r.headers.getSetCookie().filter(line => line.startsWith('__Host-ecv-users-session'));
      assert.ok(cookies.length && cookies.every(line => /; HttpOnly/i.test(line) && /; Secure/i.test(line)), 'J1_A_COOKIE_SCOPE');
      person.cookie = cookies.map(line => line.split(';', 1)[0]).join('; ');
    },
    observeIdentities() {
      const counts = target.observe(authCatalog);
      assert.deepEqual([counts.users, counts.sessions, counts.refresh, counts.tcpClients], [2, 2, 2, 0]);
      const pairs = people.map(({ uid, sid }) => `('${uid}'::uuid,'${sid}'::uuid)`).join(',');
      const found = target.observe(`SELECT json_build_object('n', count(*)) FROM auth.sessions WHERE (user_id,id) IN (${pairs});`);
      assert.equal(found.n, 2);
      receipt.identityCounts = counts;
    },
    async workerRead(person) {
      const r = await workerStep(person ? 'worker-' + person.label : 'anonymous-worker', '/api/sites/introduction',
        { person, headers: person ? { 'X-Workspace-Draft-Scope': sha256(JSON.stringify(['workspace-draft', person.uid, person.sid])) } : {} });
      assert.equal(r.headers.get('cache-control'), 'private, no-store');
      assert.equal(r.headers.getSetCookie().length, 0);
      return r;
    },
    lastRpc: () => last,
    nativeRead(id, name, args, person, profile) {
      noStop();
      assert.ok(Object.hasOwn(readFunctions, name) && (profile === undefined || profile === 'public'), 'J1_A_NATIVE_SCOPE');
      return meter.step(id, hop => {
        assertSocketIdentity(target.restSocket, restIdentity);
        hop('rpc');
        return unixRpc(target.restSocket, name, args, person?.token, profile);
      });
    },
    observeBusiness() { receipt.probeCatalog = verifyCatalog(true); },
    revokeTransport() { if (pinned) target.query(closeTransport); },
    async stopRest() {
      await stopChild(rest);
      if (existsSync(target.restSocket)) {
        assertSocketIdentity(target.restSocket, restIdentity);
        unlinkSync(target.restSocket);
      }
    },
    async logout(person) {
      if (workerDisposal) {
        await meter.step('logout-' + person.label, async hop => {
          assert.ok(person.token, 'J1_A_CLEANUP_TOKEN_MISSING');
          const response = await goTrue(hop, 'logout', '/logout?scope=local', 'POST', person.token);
          assert.ok(response.status === 200 || response.status === 204, 'J1_A_CLEANUP_LOGOUT_UNCONFIRMED');
        });
      } else {
        const result = await workerStep('logout-' + person.label, '/api/account/logout', { method: 'POST', person, body: {} });
        assert.equal(result.status, 200);
      }
      person.cookie = undefined;
    },
    async stopWorker() {
      try { if (worker) await within(disposeWorker(), 8000, 'J1_A_WORKER_SURVIVED'); }
      finally { workerResolution?.deregister(); }
    },
    findCleanupIdentities() {
      if (!migrated) return;
      const rows = target.observe(listedUsers(people.map(person => person.email)));
      assert.equal(rows.all, rows.allowed.length, 'J1_A_UNEXPECTED_AUTH_ROWS');
      for (const row of rows.allowed) {
        const person = people.find(item => item.email === row.email);
        assert.ok(person && (!person.uid || row.uid === person.uid));
        assert.match(row.uid, uuid);
        person.cleanupUid = row.uid;
      }
    },
    async deleteIdentity(person) {
      await meter.step('delete-' + person.label, async hop => {
        const r = await goTrue(hop, 'delete', '/admin/users/' + person.cleanupUid, 'DELETE', admin());
        assert.ok(r.status === 200 || r.status === 204, 'J1_A_AUTH_DELETE_UNCONFIRMED');
      });
    },
    async stopAuth() {
      await stopChild(auth);
      if (pinned) target.query(`DO $close$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='supabase_auth_admin') THEN
  ALTER ROLE supabase_auth_admin NOLOGIN;
 END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='postgres') THEN
  ALTER ROLE postgres NOLOGIN;
 END IF;
END
$close$;`);
    },
    verifyClosed() {
      if (installed) receipt.finalCatalog = verifyCatalog(false);
      if (migrated) {
        const counts = target.observe(authCatalog);
        assert.deepEqual(Object.values(counts), [0, 0, 0, 0, 0, 0, 0], 'J1_A_FINAL_CONNECTION_OR_IDENTITY');
        receipt.finalCounts = counts;
      }
    },
    stopDb: target.stop,
    async verifyListeners() {
      for (const port of [workerPort, authPort]) {
        if (port !== undefined) assert.ok(await portClosed(port), 'J1_A_LISTENER_SURVIVED');
      }
      assert.ok(!existsSync(target.restSocket), 'J1_A_REST_SURVIVED');
    },
    removeTarget: target.remove,
  };
}
