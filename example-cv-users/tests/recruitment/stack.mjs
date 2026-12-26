import { execFile } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { renderMinimalSave } from '../../scripts/s36-hosted/render-minimal-save.mjs';
import { TARGET } from '../../lib/config.ts';
import assert from 'node:assert/strict';

const fresh = () => randomBytes(32).toString('hex');
const issuer = 'https://' + TARGET + '.supabase.co/auth/v1';
const images = {
  pg: 'postgres:17.12-bookworm',
  auth: 'ghcr.io/supabase/gotrue:v2.198.0',
  rest: 'ghcr.io/supabase/postgrest:v16.6',
};
// No host mounts or published ports. The three containers share only a
// loopback namespace. No real project keys, accounts or outbound connections.
async function docker(args, body = '', extra = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'docker',
      args,
      {
        timeout: 40000,
        maxBuffer: 2 ** 22,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, ...extra },
      },
      (err, out, stderr) => {
        if (!err) return resolve(out.trim());
        const state = stderr.match(/(?:ERROR|FATAL):\s+([A-Z0-9]{5}):/)?.[1];
        const message = stderr
          .match(/(?:ERROR|FATAL):\s+(?:[A-Z0-9]{5}: )?([a-zA-Z_ ]+)/)?.[1]
          ?.slice(0, 55);
        reject(
          Object.assign(
            new Error(
              'Local ' +
                args[0] +
                ' failed ' +
                (state ?? err.code) +
                ' ' +
                (message ?? '') +
                ' ' +
                (stderr.match(/stdin>:\d+/)?.[0] ?? ''),
            ),
            { code: state ?? err.code },
          ),
        );
      },
    );
    child.stdin.on('error', (e) => reject(new Error('stdin ' + e.code)));
    child.stdin.end(body);
  });
}
const boot = `set -eu
if [ ! -s "$PGDATA/PG_VERSION" ];then
 initdb -U supabase_admin --auth-local=trust --auth-host=scram-sha-256 --encoding=UTF8 --locale=C -D "$PGDATA" >/dev/null
 cd "$PGDATA"; umask 077
 openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 -keyout server.key -out server.crt
fi
exec postgres -D "$PGDATA" -c listen_addresses=127.0.0.1 -c ssl=on -c ssl_cert_file=server.crt -c ssl_key_file=server.key -c log_min_error_statement=panic
`;
async function eventually(check, label) {
  let reason;
  for (let i = 0; i < 80; i++) {
    try {
      if (await check()) return;
    } catch (e) {
      reason = e.code ?? 'not ready';
    }
    await wait(150);
  }
  throw new Error(label + ' unavailable ' + (reason ?? ''));
}
export async function stack(t, { beforeRest } = {}) {
  assert.match(
    await docker([
      'context',
      'inspect',
      '--format',
      '{{.Endpoints.docker.Host}}',
    ]),
    /^unix:\/\//,
  );
  const keys = {
    jwt: fresh(),
    gate: fresh(),
    pg: fresh(),
    auth: fresh(),
    rest: fresh(),
    password: fresh() + 'Z!',
  };
  const ids = {},
    slug = 'ecv-night-' + randomUUID();
  async function create(k, options, extra = {}, cmd = []) {
    const id = await docker(
      [
        'create',
        '--pull=never',
        '--log-driver=none',
        '--name',
        slug + '-' + k,
        '--label',
        'ecv.test=' + slug,
        '--network',
        k === 'pg' ? 'none' : 'container:' + ids.pg,
        ...options,
        ...Object.keys(extra).flatMap((n) => ['-e', n]),
        images[k],
        ...cmd,
      ],
      '',
      extra,
    );
    assert.match(id, /^[0-9a-f]{64}$/);
    ids[k] = id;
    await docker(['start', id]);
  }
  async function close() {
    const failures = [];
    for (const k of ['rest', 'auth', 'pg'])
      if (ids[k]) {
        try {
          assert.equal(
            await docker([
              'inspect',
              '--format',
              '{{index .Config.Labels "ecv.test"}}',
              ids[k],
            ]),
            slug,
          );
          await docker(['rm', '-fv', ids[k]]);
          delete ids[k];
        } catch (e) {
          failures.push(e);
        }
      }
    if (failures.length)
      throw new AggregateError(failures, 'fixture cleanup failed');
  }
  t.after(close);
  for (const v of Object.values(images))
    assert.match(
      await docker(['image', 'inspect', v, '--format', '{{.Id}}']),
      /^sha256:/,
    );
  await create('pg', ['--user', 'postgres', '--entrypoint', '/bin/sh'], {}, [
    '-ec',
    boot,
  ]);
  const exec = (...args) => docker(['exec', ids.pg, ...args]);
  async function ready() {
    await eventually(
      async () =>
        (await exec(
          'pg_isready',
          '-q',
          '-U',
          'supabase_admin',
          '-d',
          'postgres',
        )) === '',
      'postgres',
    );
  }
  await ready();
  const sql = (query, mode = false) => {
    assert.ok([true, false, 'authenticator'].includes(mode));
    const admin = mode === true;
    const gateway = mode === 'authenticator';
    return docker(
      [
        'exec',
        '-i',
        ...(admin
          ? []
          : [
              '-e',
              'PGPASSWORD',
              '-e',
              'PGSSLMODE=verify-full',
              '-e',
              'PGSSLROOTCERT=/var/lib/postgresql/data/server.crt',
            ]),
        ids.pg,
        'psql',
        '-XAtqw',
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'VERBOSITY=verbose',
        '-h',
        admin ? '/var/run/postgresql' : '127.0.0.1',
        '-U',
        admin ? 'supabase_admin' : gateway ? 'authenticator' : 'postgres',
        '-d',
        'postgres',
        '-f',
        '-',
      ],
      query,
      admin ? {} : { PGPASSWORD: gateway ? keys.rest : keys.pg },
    );
  };
  await sql(
    `CREATE ROLE postgres LOGIN CREATEROLE NOSUPERUSER BYPASSRLS PASSWORD '${keys.pg}';
 ALTER DATABASE postgres OWNER TO postgres;
 GRANT pg_read_all_stats TO postgres;
 CREATE ROLE authenticated NOLOGIN;CREATE ROLE anon NOLOGIN;CREATE ROLE service_role NOLOGIN NOINHERIT;
 CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD '${keys.rest}';
 GRANT authenticated,anon TO authenticator;
 CREATE ROLE auth_admin LOGIN NOINHERIT PASSWORD '${keys.auth}';
 CREATE SCHEMA auth AUTHORIZATION auth_admin;
 ALTER ROLE auth_admin SET search_path TO auth,public;
 CREATE SCHEMA extensions AUTHORIZATION postgres;
 CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
 GRANT USAGE ON SCHEMA extensions TO postgres WITH GRANT OPTION;
 GRANT USAGE,CREATE ON SCHEMA public TO postgres;
 REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 GRANT CREATE ON DATABASE postgres TO postgres;
 `,
    true,
  );
  const db = (user, key) =>
    'postgres://' +
    user +
    ':' +
    key +
    '@127.0.0.1:5432/postgres?sslmode=require';
  await create('auth', [], {
    GOTRUE_JWT_SECRET: keys.jwt,
    GOTRUE_JWT_ISSUER: issuer,
    GOTRUE_JWT_EXP: '3600',
    GOTRUE_JWT_AUD: 'authenticated',
    GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
    GOTRUE_DB_DRIVER: 'postgres',
    DB_NAMESPACE: 'auth',
    DATABASE_URL: db('auth_admin', keys.auth),
    API_EXTERNAL_URL: 'http://127.0.0.1:9999',
    GOTRUE_SITE_URL: 'http://127.0.0.1:45180',
    GOTRUE_API_HOST: '127.0.0.1',
    PORT: '9999',
    GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true',
    GOTRUE_DISABLE_SIGNUP: 'false',
    GOTRUE_MAILER_AUTOCONFIRM: 'true',
    GOTRUE_SMTP_HOST: '127.0.0.1',
    GOTRUE_SMTP_PORT: '1',
    GOTRUE_RATE_LIMIT_EMAIL_SENT: '10',
  });
  async function wire(path, method = 'POST', input, token, extra = {}) {
    const port =
      path.startsWith('/rpc/') || path.startsWith('/rest/') ? 3000 : 9999;
    const body = input ? JSON.stringify(input) : '';
    const uri = path.replace(/^\/rest/, '');
    const req = [
      method + ' ' + uri + ' HTTP/1.0',
      'Host: 127.0.0.1',
      'Connection: close',
      'Content-Type: application/json',
      'Content-Length: ' + Buffer.byteLength(body),
      ...(token ? ['Authorization: Bearer ' + token] : []),
      ...Object.entries(extra).map(([k, v]) => k + ': ' + v),
      '',
      body,
    ].join('\r\n');
    const raw = await docker(
      [
        'exec',
        '-i',
        ids.pg,
        'bash',
        '-ec',
        'exec 3<>/dev/tcp/127.0.0.1/' + port + '; cat >&3; cat <&3',
      ],
      req,
    );
    const status = Number(raw.split(' ')[1]);
    assert.ok(status >= 100 && status < 600, 'missing response');
    const value = raw.split('\r\n\r\n')[1];
    return { status, body: value ? JSON.parse(value) : null };
  }
  await eventually(
    async () => (await wire('/health', 'GET')).status === 200,
    'GoTrue',
  );
  await sql(
    'GRANT USAGE ON SCHEMA auth TO postgres; GRANT SELECT,REFERENCES,TRIGGER ON auth.users TO postgres; GRANT SELECT ON auth.sessions TO postgres;',
    true,
  );
  const base = renderMinimalSave({
    projectRef: TARGET,
    serverVersionNum: 170012,
  });
  for (const [name, ddl] of base.install) {
    console.log('predecessor', name);
    await sql(ddl);
  }
  await sql(base.activate);
  await sql(
    `INSERT INTO cv_product_gate.signing_key VALUES(true,'${keys.gate}'); UPDATE cv_product_private.runtime SET enabled=true;`,
  );
  if (beforeRest) await beforeRest({ sql });
  await create('rest', [], {
    PGRST_DB_URI: db('authenticator', keys.rest),
    PGRST_DB_SCHEMAS: 'public',
    PGRST_DB_CONFIG: 'false',
    PGRST_DB_CHANNEL_ENABLED: 'false',
    PGRST_DB_ANON_ROLE: 'anon',
    PGRST_JWT_SECRET: keys.jwt,
    PGRST_JWT_AUD: 'authenticated',
    PGRST_SERVER_HOST: '127.0.0.1',
    PGRST_OPENAPI_MODE: 'disabled',
    PGRST_LOG_LEVEL: 'crit',
  });
  const alive = async () => {
    await eventually(
      async () => (await wire('/rest/absent', 'GET')).status === 404,
      'PostgREST',
    );
  };
  await alive();
  async function login(tag, signup = true) {
    const credentials = {
      email: 'night-' + tag + '@example.invalid',
      password: keys.password,
    };
    const r = await wire(
      signup ? '/signup' : '/token?grant_type=password',
      'POST',
      credentials,
    );
    assert.equal(
      r.status,
      200,
      'GoTrue ' +
        (signup ? 'registration' : 'login') +
        ' ' +
        r.status +
        ' ' +
        (r.body?.error_code ?? ''),
    );
    if (signup) return login(tag, false);
    assert.ok(r.body?.access_token);
    return { token: r.body.access_token, id: r.body.user.id };
  }
  async function restart() {
    for (const k of ['rest', 'auth', 'pg'])
      await docker(['stop', '-t', '10', ids[k]]);
    await docker(['start', ids.pg]);
    await ready();
    for (const k of ['auth', 'rest']) await docker(['start', ids[k]]);
    await alive();
    await eventually(
      async () => (await wire('/health', 'GET')).status === 200,
      'GoTrue',
    );
  }
  return {
    sql,
    wire,
    login,
    restart,
    // Capture only synthetic business rows from this exact throwaway cluster.
    // No logins, claims, messages, contact approvals, staff or entitlements.
    async rehearsalRows() {
      assert.equal(
        await docker([
          'inspect',
          '--format',
          '{{index .Config.Labels "ecv.test"}}:{{.HostConfig.NetworkMode}}',
          ids.pg,
        ]),
        slug + ':none',
      );
      return exec(
        'pg_dump',
        '-U',
        'supabase_admin',
        '-d',
        'postgres',
        '--data-only',
        '--no-owner',
        '--no-privileges',
        '--column-inserts',
        ...['drafts', 'consents', 'orgs', 'jobs', 'tasks', 'reports'].flatMap(
          (name) => ['--table', 'cv_recruit.' + name],
        ),
      );
    },
    secret: keys.gate,
    credentials: (tag) => ({
      email: 'night-' + tag + '@example.invalid',
      password: keys.password,
    }),
  };
}
