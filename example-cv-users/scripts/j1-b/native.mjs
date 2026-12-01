import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { existsSync, unlinkSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { createBusinessBinding } from '../../lib/business/binding.mjs';
import { accountContext, createIdentityAdapter } from '../../lib/business/identity.mjs';
import { createBytes, grantBytes, hex, proofBytes, sha256, uuid } from '../../lib/business/protocol.mjs';
import { verifySecurityEnvelope } from '../../lib/business/r3-verifier.mjs';
import { freeGiB } from '../j1-a/inputs.mjs';
import { apiLogin, authAcl, authLogin, bootstrap, closeTransport, issuer, literal, localBridge, project } from '../j1-a/sql.mjs';
import { assertListenerOwner, assertSocketIdentity, child, dbTarget, freePort, portClosed, stopChild, unixRpc, waitForRest } from '../j1-a/target.mjs';

const registrar = 'ecv_s3_registration_login';
const signatures = Object.freeze({
  get_my_site: '', read_introduction: 'uuid', create_site: 'jsonb',
  read_create_operation: 'jsonb', apply_business_grant: 'jsonb',
});
const closedRoles = ['postgres', authLogin, apiLogin, registrar];
const apiFunctions = Object.entries(signatures).map(([name, types]) => 'site_api.' + name + '(' + types + ')');
const epochSeconds = () => Math.floor(Date.now() / 1000);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const code = 'J1_B_COMMIT_UNKNOWN';
const unknown = () => Object.assign(Error(code), { status: 'UNKNOWN' });
const actorOf = session => session?.startsWith('alice') ? 'alice' : 'bob';
const gateCheck = 'business_runtime_proof_verifier_ready_check';
const genName = run => 'native-' + run;

export function nativeDriver({ run, inputs, persistTarget, persistReconciliation, interrupted, textProfile }) {
  const textBinding=textProfile?.binding;
  const textAcceptance=!!textBinding;
  assert.equal(run.startsWith('j3-'),textAcceptance,'J3_NATIVE_PROFILE');
  if(textAcceptance){
    assert.equal(textBinding.profile,'J3');
    assert.equal(textBinding.run,run);
    assert.equal(textBinding.targets.source.root,'/private/tmp/ecv-'+run);
    assert.equal(textBinding.targets.source.ports.auth,19342);
  }
  if(textAcceptance)assert.deepEqual(textBinding.sql.transportPatches.source,textProfile.bridge,'J3_NATIVE_BRIDGE_CHANGED');
  const target = dbTarget(run, inputs.binding.tools, { sql() {} });
  const account = Object.fromEntries(['alice', 'bob'].map(name => [name, {
    email: run + '-' + name + '@example.invalid', password: randomBytes(24).toString('base64url'),
  }]));
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const kid = run;
  const jwk = { ...pair.privateKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig', key_ops: ['sign'] };
  const sessions = new Map();
  const generation = genName(run);
  let auth, rest, socketIdentity, authPort, targetIdentity, textTransport=false, initialized = false, migrated = false, installed = false, closing = false, signing;
  const charge = (hop, ...kinds) => {
    if (!closing) assert.ok(!interrupted() && freeGiB('/private/tmp') >= 6, 'J1_B_LOCAL_STOP');
    hop(...kinds);
  };
  const query = (hop, sql, role) => { charge(hop, 'sql'); return target.query(sql, role).trim(); };
  const observe = (hop, sql, ...kinds) => {
    charge(hop, 'sql', ...kinds);
    return JSON.parse(target.query('BEGIN READ ONLY;\n' + sql + '\nROLLBACK;'));
  };
  const lookup = id => {
    assert.ok(sessions.has(id), 'J1_B_SESSION_SCOPE');
    return sessions.get(id);
  };
  function adminToken() {
    const content = encode({ alg: 'ES256', kid, typ: 'JWT' }) + '.' + encode({ role: 'service_role', exp: epochSeconds() + 60 });
    return content + '.' + sign('sha256', Buffer.from(content), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  }
  function authenticate(token) {
    const [header, payload, signature, ...extra] = token.split('.');
    const h = JSON.parse(Buffer.from(header, 'base64url'));
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    assert.ok(!extra.length && h.alg === 'ES256' && h.kid === kid &&
      verify('sha256', Buffer.from(header + '.' + payload), { key: pair.publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url')) && uuid(claims.sub) && uuid(claims.session_id) &&
      claims.iss === issuer && claims.aud === 'authenticated' && claims.role === 'authenticated' &&
      claims.is_anonymous === false && claims.amr?.some(value => value.method === 'password') && claims.exp > epochSeconds(),
    'J1_B_JWT_SCOPE');
    return claims;
  }
  async function authRequest(hop, path, { token, method = 'GET', body, readiness = false } = {}) {
    charge(hop, readiness ? 'readiness' : 'auth');
    assertListenerOwner(auth, authPort);
    const response = await fetch('http://127.0.0.1:' + authPort + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(3800),
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  function rpc(hop, name, args, token, ...kinds) {
    const allowed=textTransport?textProfile.signatures.some(signature=>signature.startsWith('site_api.'+name+'(')):Object.hasOwn(signatures,name);
    assert.ok(!closing && allowed, 'J1_B_RPC_SCOPE');
    assertSocketIdentity(target.restSocket, socketIdentity);
    charge(hop, 'rpc', ...kinds);
    return unixRpc(target.restSocket, name, args, token);
  }
  function witness(hop) {
    const row = observe(hop, `SELECT coalesce(json_agg(json_build_object('pid',pid,'started',backend_start,
      'xact',xact_start,'stateChanged',state_change)),'[]'::json) FROM pg_stat_activity
      WHERE backend_type='client backend' AND usename=${literal(apiLogin)} AND client_addr IS NULL;`);
    assert.ok(row.length === 1 && row[0].xact === null, 'J1_B_BACKEND_WITNESS');
    return row[0];
  }
  async function startRest(label){
    const publicJwk = { ...pair.publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' };
    rest = await child(inputs.binding.tools.rest, target.root, [], {
      PGRST_DB_URI: target.dsn(apiLogin), PGRST_DB_SCHEMAS: 'site_api', PGRST_DB_CONFIG: 'false',
      PGRST_DB_CHANNEL_ENABLED: 'false', PGRST_DB_POOL: '1', PGRST_OPENAPI_MODE: 'disabled',
      PGRST_JWT_AUD: 'authenticated', PGRST_JWT_SECRET: JSON.stringify({ keys: [publicJwk] }),
      PGRST_SERVER_UNIX_SOCKET: target.restSocket, PGRST_SERVER_UNIX_SOCKET_MODE: '600', PGRST_LOG_LEVEL: 'crit',
    }, label);
    socketIdentity = await waitForRest(rest, target.restSocket);
  }
  const dbScope = `current_setting('j1a.run')=${literal(run)} AND current_database()='postgres'
    AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''`;
  const fixtureGuard = `DO $guard$ BEGIN IF NOT (${dbScope}) THEN RAISE EXCEPTION 'J1_B_LOCAL_SCOPE'; END IF; END $guard$;`;
  const emails = Object.values(account).map(value => literal(value.email)).join(',');
  const cleanupLogin = async (hop, session) => {
    const response = await authRequest(hop, '/logout?scope=local', { token: session.token, method: 'POST' });
    assert.ok(response.status === 200 || response.status === 204, 'J1_B_LOGOUT');
    session.revoked = true;
  };

  return {
    async start(hop) {
      persistTarget({ root: target.root });
      charge(hop, 'sql');
      const identity = target.start();
      targetIdentity=identity;
      initialized = true;
      persistTarget({ root: target.root, identity });
      query(hop, 'BEGIN;\n' + bootstrap + '\nCOMMIT;');
      authPort = textAcceptance?textBinding.targets.source.ports.auth:await freePort();
      if(textAcceptance)assert.ok(await portClosed(authPort),'J3_NATIVE_AUTH_PORT_IN_USE');
      const url = 'http://127.0.0.1:' + authPort;
      const env = {
        GOTRUE_JWT_SECRET: randomBytes(32).toString('hex'), GOTRUE_JWT_KEYS: JSON.stringify([jwk]),
        GOTRUE_JWT_ISSUER: issuer, GOTRUE_JWT_EXP: '1200', GOTRUE_JWT_AUD: 'authenticated',
        GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated', GOTRUE_JWT_ADMIN_ROLES: 'service_role',
        GOTRUE_DB_DRIVER: 'postgres', DB_NAMESPACE: 'auth', DATABASE_URL: target.dsn(authLogin),
        API_EXTERNAL_URL: url, GOTRUE_SITE_URL: url, GOTRUE_API_HOST: '127.0.0.1', PORT: String(authPort),
        GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true', GOTRUE_DISABLE_SIGNUP: 'true', GOTRUE_MAILER_AUTOCONFIRM: 'true',
        GOTRUE_SMTP_HOST: '127.0.0.1', GOTRUE_SMTP_PORT: '1',
      };
      charge(hop, 'sql');
      target.execute('auth', ['migrate'], { env });
      migrated = true;
      query(hop, 'BEGIN;\n' + authAcl + '\nCOMMIT;');
      for (const [index, entry] of inputs.sql.entries.slice(0, 7).entries()) {
        query(hop, entry.sql, 'postgres');
        if (index === 0) query(hop, 'GRANT USAGE ON SCHEMA site_data,site_private,site_api TO postgres;');
        if (index === 2) query(hop, 'GRANT SELECT ON site_private.business_runtime TO postgres;');
      }
      query(hop, textAcceptance?textProfile.bridge.sql:localBridge(inputs.sql.entries, 'j1-b'));
      query(hop, closeTransport);
      installed = true;
      auth = await child(inputs.binding.tools.auth, target.root, ['serve'], env, 'auth');
      let jwks;
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          const response = await authRequest(hop, '/.well-known/jwks.json', { readiness: true });
          if (response.status === 200) { jwks = response.body; break; }
        } catch (error) {
          if (/^J1_B_/.test(error.message)) throw error;
        }
        await wait(100);
      }
      const expected = pair.publicKey.export({ format: 'jwk' });
      assert.ok(jwks?.keys.length === 1 && jwks.keys[0].kid === kid &&
        ['kty', 'crv', 'x', 'y'].every(key => jwks.keys[0][key] === expected[key]) && !jwks.keys[0].d, 'J1_B_JWKS');
      const health = await authRequest(hop, '/health', { readiness: true });
      assert.ok(health.status === 200 && health.body.version === 'v2.198.0', 'J1_B_AUTH_VERSION');
      return jwks;
    },
    async createAccount(hop, actor) {
      const person = account[actor];
      const response = await authRequest(hop, '/admin/users', { method: 'POST', token: adminToken(),
        body: { email: person.email, password: person.password, email_confirm: true } });
      assert.ok(response.status === 200 && response.body.email === person.email && uuid(response.body.id), 'J1_B_AUTH_CREATE');
      person.uid = response.body.id;
    },
    async login(hop, id) {
      const person = account[actorOf(id)];
      const response = await authRequest(hop, '/token?grant_type=password', {
        method: 'POST', body: { email: person.email, password: person.password },
      });
      assert.equal(response.status, 200, 'J1_B_AUTH_LOGIN');
      const token = response.body.access_token;
      const claims = authenticate(token);
      assert.equal(claims.sub, person.uid, 'J1_B_LOGIN_IDENTITY');
      const session = { uid: claims.sub, sid: claims.session_id, token };
      sessions.set(id, session);
      const profile = await authRequest(hop, '/user', { token });
      assert.ok(profile.status === 200 && profile.body.id === person.uid && profile.body.email === person.email &&
        typeof profile.body.email_confirmed_at === 'string', 'J1_B_EMAIL_VERIFICATION');
      return { uid: session.uid, sid: session.sid, emailVerified: true };
    },
    async openIsolatedGate(hop) {
      const now = epochSeconds();
      const macKey = await crypto.subtle.importKey('raw', randomBytes(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      signing = { project, id: generation, notBefore: now - 5, signUntil: now + (textAcceptance?1200:900), verifyUntil: now + (textAcceptance?1260:960), revoked: false, macKey };
      assert.ok(installed && sessions.size === (textAcceptance?2:4) && Object.values(account).every(person => uuid(person.uid)), 'J1_B_OPEN_SCOPE');
      query(hop, `BEGIN;${fixtureGuard}
        SELECT pg_advisory_xact_lock(3303,5);
        INSERT INTO site_private.proof_generations(key_id,not_before,sign_until,verify_until)
        VALUES(${literal(generation)},to_timestamp(${signing.notBefore}),to_timestamp(${signing.signUntil}),to_timestamp(${signing.verifyUntil}));
        INSERT INTO site_private.user_security_state(auth_user_id,business_enabled,security_hold,hold_reason)
        VALUES(${literal(account.alice.uid)},true,false,'none'),(${literal(account.bob.uid)},true,false,'none');
        ALTER TABLE site_private.business_runtime DROP CONSTRAINT ${gateCheck};
        UPDATE site_private.business_runtime SET enabled=true,proof_verifier_ready=true WHERE singleton;
        GRANT EXECUTE ON FUNCTION ${apiFunctions.join(',')} TO authenticated;
        ALTER ROLE ${apiLogin} LOGIN;
        ALTER ROLE ${registrar} LOGIN;
        COMMIT;`);
      await startRest('rest');
    },
    qualification(hop, id) {
      const { uid, sid } = lookup(id);
      return observe(hop, `SELECT json_build_object(
        'gate',${dbScope} AND (SELECT enabled AND proof_verifier_ready FROM site_private.business_runtime WHERE singleton),
        'identity',EXISTS (SELECT FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id
          WHERE u.id=${literal(uid)} AND s.id=${literal(sid)} AND u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
          AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) AND (s.not_after IS NULL OR s.not_after>clock_timestamp())),
        'eligible',EXISTS (SELECT FROM site_private.user_security_state WHERE auth_user_id=${literal(uid)}
          AND business_enabled AND NOT security_hold AND hold_reason='none'),
        'grant',EXISTS (SELECT FROM site_private.business_session_grants g
          JOIN site_private.user_security_state s USING(auth_user_id)
          JOIN site_private.proof_generations k ON g.issuer_version='r3-ticket-v1:'||k.key_id
          WHERE g.auth_user_id=${literal(uid)} AND g.auth_session_id=${literal(sid)} AND g.security_epoch=s.security_epoch
          AND g.purpose='business' AND g.revoked_at IS NULL AND g.issued_at<=clock_timestamp()
          AND g.last_renewed_at<=clock_timestamp() AND g.expires_at>clock_timestamp()
          AND g.absolute_expires_at>clock_timestamp() AND k.revoked_at IS NULL));`);
    },
    async grant(hop, id, action) {
      const actor = lookup(id);
      const identity = createIdentityAdapter({ issuer, auth: {
        getClaims: async token => ({ data: { claims: authenticate(token) } }),
        getUser: async token => {
          const response = await authRequest(hop, '/user', { token });
          assert.equal(response.status, 200, 'J1_B_GRANT_LIVE_AUTH');
          return { data: { user: response.body } };
        },
      } });
      const binding = createBusinessBinding({ project, authIssuer: issuer, privateOrigin: 'https://j1-b.example.invalid',
        registrarHost: 'db.j1-b.example.invalid', testOnly: true });
      const handle = await identity.verifyAccount(actor.token);
      assert.deepEqual(accountContext(handle), { uid: actor.uid, session_id: actor.sid });
      const issued = epochSeconds();
      const proof = { version: 1, project, action, purpose: 'business', uid: actor.uid, session_id: actor.sid, epoch: 0,
        proof_id: randomUUID(), issued_at: issued, expires_at: issued + 50, payload_digest: '', key_id: generation,
        event: action === 'issue' ? 'password-login' : 'account-session' };
      proof.payload_digest = await sha256(grantBytes(proof));
      const signature = hex(await crypto.subtle.sign('HMAC', signing.macKey, proofBytes(proof)));
      const checked = await verifySecurityEnvelope(action, handle, { proof, signature }, {
        binding, identity, enabled: true, lookupKey: async id => id === generation ? signing : null,
      });
      try {
        charge(hop, 'sql', 'grant');
        assert.equal(target.query(`SELECT site_private.register_business_ticket(${literal(JSON.stringify(checked))}::jsonb);`, registrar).trim(), 't');
        const response = await rpc(hop, 'apply_business_grant', { envelope: { proof: checked } }, actor.token);
        assert.equal(response.status, 200);
        return textAcceptance?{...response.body,proofId:proof.proof_id}:response.body;
      } catch { throw unknown(); }
    },
    rpc(hop, id, name, args, options) {
      let token;
      if (id === 'wrong-token') {
        const segments = lookup('bob').token.split('.');
        segments[2] = (segments[2][0] === 'A' ? 'B' : 'A') + segments[2].slice(1);
        token = segments.join('.');
      } else if (id !== 'anonymous') token = lookup(id).token;
      assert.notEqual(name, 'apply_business_grant', 'J1_B_USE_REGISTERED_PROOF');
      return rpc(hop, name, args, token, ...(options.originalKey ? ['originalKey'] : []));
    },
    observeOwnerMirrors(hop, created) {
      return observe(hop, `SELECT to_json((SELECT count(*) FROM site_data.sites)=2
        AND (SELECT count(*) FROM site_data.site_members)=2
        AND (SELECT count(*) FROM site_data.sites s JOIN site_data.site_members m
          ON m.site_id=s.id AND m.auth_user_id=s.owner_auth_user_id AND m.role='owner' AND m.state='active'
          WHERE (s.id,s.owner_auth_user_id) IN ((${literal(created.alice.site_id)}::uuid,${literal(account.alice.uid)}::uuid),
          (${literal(created.bob.site_id)}::uuid,${literal(account.bob.uid)}::uuid)) AND s.draft_revision=0)=2);`);
    },
    observeCreateAtomicity(hop, created) {
      return observe(hop, `SELECT to_json((SELECT count(*) FROM site_private.operation_requests WHERE operation='create_site')=2
        AND (SELECT count(*) FROM site_data.draft_revisions WHERE site_revision=0)=2
        AND (SELECT count(*) FROM site_private.site_audit_events WHERE action='create_site')=2
        AND (SELECT count(*) FROM site_data.site_locales WHERE site_id IN
          (${literal(created.alice.site_id)},${literal(created.bob.site_id)}))=4
        AND (SELECT count(*) FROM site_data.site_domains)=2 AND (SELECT count(*) FROM site_data.site_publications)=2);`);
    },
    ordinaryDirectAccessDenied(hop) {
      return observe(hop, `DO $probe$ DECLARE who text; BEGIN
        FOREACH who IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
          EXECUTE format('SET SESSION AUTHORIZATION %I',who);
          BEGIN PERFORM site_api.get_my_site(); RAISE EXCEPTION 'unexpected RPC';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
          BEGIN PERFORM 1 FROM site_data.sites; RAISE EXCEPTION 'unexpected table';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
          RESET SESSION AUTHORIZATION;
        END LOOP;
      END $probe$; SELECT 'true';`);
    },
    invalidateOldSession: (hop, id) => cleanupLogin(hop, lookup(id)),
    expireSession(hop, id) {
      const { uid, sid } = lookup(id);
      assert.equal(query(hop, `BEGIN;${fixtureGuard}
        UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second'
        WHERE id=${literal(sid)} AND user_id=${literal(uid)} AND (not_after IS NULL OR not_after>clock_timestamp()) RETURNING 1;
        COMMIT;`), '1');
    },
    takeBackendWitness: witness,
    finishBackendWitness(hop, before) {
      const after = witness(hop);
      assert.ok(after.pid === before.pid && after.started === before.started && after.stateChanged !== before.stateChanged,
        'J1_B_BACKEND_NOT_REUSED');
      return { pid: after.pid, started: after.started };
    },
    async emergencyClose(hop) {
      closing = true;
      try {
        if (installed) query(hop, `BEGIN;${fixtureGuard}
        SELECT pg_advisory_xact_lock(3303,5);
        UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false WHERE singleton;
        DO $close$ BEGIN IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass
          AND conname='${gateCheck}') THEN ALTER TABLE site_private.business_runtime ADD CONSTRAINT ${gateCheck}
          CHECK(NOT proof_verifier_ready); END IF; END $close$;
        UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE revoked_at IS NULL;
        UPDATE site_private.proof_generations SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
        UPDATE site_private.user_security_state SET business_enabled=false,security_hold=true,hold_reason='administrative';
        ${closedRoles.slice(2).map(role => 'ALTER ROLE ' + role + ' NOLOGIN;').join('\n')}
        REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA site_api FROM PUBLIC,anon,authenticated,authenticator,service_role;
        COMMIT;`);
      } finally { await stopChild(rest); }
      return true;
    },
    async closeSessions(hop) {
      let confirmed = true;
      for (const [id, session] of sessions) {
        if (!session.revoked && id !== 'bob-expiring') {
          try { await cleanupLogin(hop, session); }
          catch { confirmed = false; }
        }
      }
      await stopChild(auth);
      if (migrated) query(hop, `BEGIN;${fixtureGuard}
        DO $identity$ BEGIN IF EXISTS(SELECT FROM auth.users WHERE email NOT IN (${emails}) OR email IS NULL)
          THEN RAISE EXCEPTION 'J1_B_UNKNOWN_AUTH_ROWS'; END IF; END $identity$;
        DELETE FROM auth.refresh_tokens;
        DELETE FROM auth.sessions;
        ${closedRoles.slice(0, 2).map(role => 'ALTER ROLE ' + role + ' NOLOGIN;').join('\n')}
        COMMIT;`);
      return confirmed;
    },
    async reconcileOriginalKeys(hop, dispatched, created) {
      let confirmed = true;
      for (const { actor, input, reply } of dispatched) {
        const observed = observe(hop, `SELECT coalesce((SELECT json_build_object('digest',payload_digest,'result',result,
          'complete',state='succeeded' AND (SELECT count(*) FROM site_data.draft_revisions d
          WHERE d.operation_id=r.id AND d.site_id=r.site_id)=1 AND (SELECT count(*) FROM site_private.site_audit_events e
          WHERE e.operation_id=r.id AND e.site_id=r.site_id)=1)
          FROM site_private.operation_requests r WHERE operation='create_site'
          AND actor_auth_user_id=${literal(account[actor].uid)} AND request_id=${literal(input.request_id)}),'null'::json);`, 'originalKey');
        const complete = observed?.complete === true && observed.digest === await sha256(createBytes(input));
        const outcome = observed === null ? 'NOT_OBSERVED' : complete ? 'PERSISTED' : 'INCONSISTENT';
        persistReconciliation({ actor, requestId: input.request_id, reply, outcome });
        if (reply === 'PERSISTED') {
          assert.ok(complete, 'J1_B_RECONCILIATION_DIGEST');
          assert.deepEqual(observed.result, created[actor]);
        } else if (reply === 'CONFLICT') assert.equal(observed, null);
        else confirmed = false;
      }
      return confirmed;
    },
    observeIndependentClosure(hop) {
      if (!initialized) return true;
      if (installed) assert.equal(observe(hop, `SELECT to_json(${dbScope}
        AND EXISTS (SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
        AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass AND conname='${gateCheck}' AND convalidated)
        AND NOT EXISTS(SELECT FROM site_private.business_session_grants WHERE revoked_at IS NULL)
        AND NOT EXISTS(SELECT FROM site_private.proof_generations WHERE revoked_at IS NULL)
        AND NOT EXISTS(SELECT FROM site_private.user_security_state WHERE business_enabled OR NOT security_hold)
        AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN (${closedRoles.map(literal).join(',')}) AND rolcanlogin)
        AND NOT EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='site_api'
          AND has_function_privilege('authenticated',p.oid,'EXECUTE')));`), true);
      if (migrated) assert.equal(observe(hop, `SELECT to_json(
        NOT EXISTS(SELECT FROM auth.users WHERE email NOT IN (${emails}) OR email IS NULL)
        AND NOT EXISTS(SELECT FROM auth.sessions) AND NOT EXISTS(SELECT FROM auth.refresh_tokens)
        AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`), true);
      return true;
    },
    ...(textAcceptance?{text:{
      target:()=>({run,identity:targetIdentity}),
      root:target.root,
      identitySlot(name){
        assert.ok(Object.hasOwn(account,name),'J3_NATIVE_ACTOR');
        const {email,password}=account[name];
        return {email,password};
      },
      async authHop(hop,request,publishableKey,loginSlot){
        const url=new URL(request.url);
        assert.equal(url.origin,new URL(issuer).origin,'J3_NATIVE_AUTH_ORIGIN');
        assert.ok(url.pathname.startsWith('/auth/v1/')&&request.headers.get('apikey')===publishableKey,
          'J3_NATIVE_AUTH_BINDING');
        const path=url.pathname.slice('/auth/v1'.length)+url.search;
        const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
        const json=(status,body)=>status===204?new Response(null,{status}):Response.json(body,{status});
        if(request.method==='POST'&&path==='/token?grant_type=password'){
          const actor=account[actorOf(loginSlot)];
          const body=await request.json();
          // A login slot is selected before the Worker request, and can be
          // used only once. The native account and the Cookie share one SID.
          assert.ok(!!loginSlot&&!sessions.has(loginSlot)&&actor&&body.email===actor.email&&
            body.password===actor.password,'J3_NATIVE_AUTH_ACTOR');
          charge(hop,'password');
          const result=await authRequest(hop,path,{method:'POST',body});
          if(result.status===200){
            const claims=authenticate(result.body.access_token);
            assert.equal(claims.sub,actor.uid,'J3_NATIVE_AUTH_UID');
            sessions.set(loginSlot,{uid:claims.sub,sid:claims.session_id,expiresAt:claims.exp*1000,token:result.body.access_token});
          }
          return json(result.status,result.body);
        }
        if(request.method==='GET'&&path==='/.well-known/jwks.json'){
          const result=await authRequest(hop,path);
          return json(result.status,result.body);
        }
        assert.ok((request.method==='GET'&&path==='/user'||request.method==='POST'&&path==='/logout?scope=local')&&
          token&&[...sessions.values()].some(session=>session.token===token),'J3_NATIVE_AUTH_PATH');
        const result=await authRequest(hop,path,{method:request.method,token});
        return json(result.status,result.body);
      },
      generationDeadline:()=>signing?.verifyUntil*1000,
      beginClose(){closing=true;},
      session(label){
        const {uid,sid,expiresAt}=lookup(label);
        return {uid,sid,expiresAt};
      },
      async closeBootstrap(hop){
        await stopChild(rest);
        if(existsSync(target.restSocket)){
          assertSocketIdentity(target.restSocket,socketIdentity);
          unlinkSync(target.restSocket);
        }
        query(hop,`BEGIN;${textProfile.fence({run,identity:targetIdentity})}
          SELECT pg_advisory_xact_lock(3303,5);
          UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false WHERE singleton;
          ALTER TABLE site_private.business_runtime ADD CONSTRAINT ${gateCheck} CHECK(NOT proof_verifier_ready);
          ALTER ROLE ${apiLogin} NOLOGIN;
          ALTER ROLE ${registrar} NOLOGIN;
          REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA site_api FROM PUBLIC,anon,authenticated,authenticator,service_role;
          COMMIT;`);
      },
      async connectText(hop){
        assert.equal(textTransport,false,'J3_NATIVE_TEXT_TRANSPORT_REUSE');
        charge(hop,'rpc');
        await startRest('text-rest');
        textTransport=true;
      },
      async textHop(hop,request){
        assert.equal(textTransport,true,'J3_NATIVE_CLOSED_TRANSPORT');
        const url=new URL(request.url);
        assert.ok(['https://users.draft.example.invalid','https://users.resume.example.invalid'].includes(url.origin)&&
          request.method==='POST'&&!url.search&&/^[/]rpc[/][a-z_]+$/.test(url.pathname)&&!request.headers.has('cookie'),
          'J3_NATIVE_WORKER_BINDING');
        const name=url.pathname.slice(5);
        assert.notEqual(name,'apply_business_grant','J3_NATIVE_USE_REGISTERED_PROOF');
        const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
        assert.ok(token&&[...sessions.values()].some(session=>session.token===token),'J3_NATIVE_RPC_SESSION');
        const writing=name==='save_text_draft'||name==='save_resume_text';
        charge(hop,'binding');
        const result=await rpc(hop,name,await request.json(),token,...(writing?['write']:[]));
        return Response.json(result.body,{status:result.status});
      },
      query: (hop,sql,role)=>query(hop,sql,role),
      async drain(){
        await stopChild(rest);
        await stopChild(auth);
      },
    }}:{}),
    async closeOwnedResources(_hop, removalAllowed) {
      await stopChild(rest);
      await stopChild(auth);
      if (existsSync(target.restSocket)) {
        assertSocketIdentity(target.restSocket, socketIdentity);
        unlinkSync(target.restSocket);
      }
      target.stop();
      assert.ok(authPort === undefined || await portClosed(authPort));
      assert.ok(!existsSync(target.restSocket));
      if (removalAllowed) target.remove();
      return true;
    },
  };
}
