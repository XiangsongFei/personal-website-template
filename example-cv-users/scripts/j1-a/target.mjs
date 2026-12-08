import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, lstatSync, openSync, closeSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createConnection, createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import {j6NativeRun,j6NativeTarget} from '../j6/native-target.mjs';
import { safeEnv } from './inputs.mjs';
import { literal } from './sql.mjs';
import {j5NativeTarget,nativeWorkspaceRun} from '../j5/native-target.mjs';
import {nativeFileBackendRoot} from '../j4/file-backup.mjs';

export async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

export async function portClosed(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port, timeout: 750 });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.once('connect', () => finish(false));
    socket.once('timeout', () => finish(false));
    socket.once('error', error => finish(error.code === 'ECONNREFUSED'));
  });
}

export function dbTarget(run, tools, meter, { businessRestore = false } = {}) {
  assert.ok(!businessRestore || /^j2-a-[a-f0-9]{16}$/.test(run), 'J2_C2_RESTORE_TARGET');
  const fileAcceptance = /^j4-[0-9a-f]{16}(?:-restore)?$/.test(run);
  const historyAcceptance = nativeWorkspaceRun.test(run);
  const releaseAcceptance = j6NativeRun.test(run);
  assert.ok(fileAcceptance || historyAcceptance || releaseAcceptance ||
    /^(j1-a|j1-b|j2-a|j2-b|j3)-[0-9a-f]{16}$/.test(run), 'JOINT_TARGET_RUN');
  const textAcceptance = run.startsWith('j3-');
  const dedicated = businessRestore || textAcceptance || fileAcceptance || historyAcceptance || releaseAcceptance;
  const jointMigration = /^j2-[ab]-/.test(run) || fileAcceptance || historyAcceptance || releaseAcceptance;
  const prefix = '/private/tmp/ecv-' + run.slice(0, 4).replace('-', '') + '-';
  const fileRoot = fileAcceptance ? nativeFileBackendRoot(run.replace(/-restore$/,'')) + (run.endsWith('-restore') ? '-restore' : '') : null;
  const root = fileRoot ?? (dedicated ? '/private/tmp/ecv-' + run : mkdtempSync(prefix));
  const socket = dedicated ? join(root, 'pgsock') : root;
  if (dedicated) {
    mkdirSync(root, { mode: 0o700 });
    mkdirSync(socket, { mode: 0o700 });
  }
  assert.equal(lstatSync(root).mode & 0o777, 0o700);
  const data = join(root, 'pg');
  const restSocket = join(root, 'rest.sock');
  const port = releaseAcceptance ? j6NativeTarget(run).postgresSocketPort :
    historyAcceptance ? j5NativeTarget(run).postgresSocketPort : fileAcceptance ? 55474 : textAcceptance ? 55473 : 55471;
  let mayBeStarted = false;
  function execute(tool, args, { input, env = {}, timeout = 30_000, maxBuffer } = {}) {
    // Do not copy DB stderr or child environment into a receipt.
    try {
      return execFileSync(tools[tool].path, args, {
        input, cwd: root, env: { ...safeEnv, ...env }, encoding: 'utf8', maxBuffer,
        stdio: ['pipe', 'pipe', 'pipe'], timeout, killSignal: 'SIGKILL',
      });
    } catch { throw Error('J1_A_NATIVE_' + tool.toUpperCase()); }
  }
  function queryDatabase(database, text, role = 'supabase_admin', settings = {}, directory = false) {
    assert.ok(mayBeStarted, 'J1_A_DB_NOT_STARTED');
    assert.ok(!directory || (jointMigration && role === 'supabase_admin' &&
      text.startsWith('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;')), 'J2_DIRECTORY_READ_ONLY');
    assert.ok(database === 'postgres' || (jointMigration &&
      ['template1','ecv_s49_r02','ecv_s411_local'].includes(database)), 'J1_A_DB_SCOPE');
    const options = Object.entries(settings);
    assert.ok(options.length === 0 || (jointMigration && options.every(([key, value]) =>
      /^ecv\.[a-z0-9_]+_target$/.test(key) && /^[a-z0-9-]+-local-candidate$/.test(value))), 'J1_A_DB_SETTINGS');
    return execute('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-w',
      '-h', socket, '-p', String(port), '-d', database, '-U', role], {
      input: text, env: { PGOPTIONS: (directory ? '-c statement_timeout=20000' : '-c statement_timeout=5000') + ' -c lock_timeout=3000'
        + options.map(([key, value]) => ' -c ' + key + '=' + value).join('') }, timeout: directory ? 30_000 : 8000, maxBuffer: directory ? 32 * 1024 ** 2 : undefined,
    });
  }
  const query = (text, role) => queryDatabase('postgres', text, role);
  const observe = text => {
    meter.sql();
    return JSON.parse(query('BEGIN READ ONLY;\n' + text + '\nROLLBACK;'));
  };
  return {
    root, data, restSocket, socket, port, query, queryDatabase, observe, execute,
    dsn(role, database = 'postgres') {
      assert.ok(database === 'postgres' || (jointMigration && database === 'ecv_s49_r02'), 'J1_A_DB_SCOPE');
      return `postgresql://${role}@localhost:${port}/${database}?host=${encodeURIComponent(socket)}&sslmode=disable`;
    },
    recoveryCommand(tool, database, extra) {
      assert.ok(mayBeStarted && jointMigration && database === 'ecv_s49_r02' &&
        ['pg_dump', 'pg_restore'].includes(tool) && Object.hasOwn(tools, tool), 'J2_RECOVERY_SCOPE');
      if (fileAcceptance || businessRestore) {
        const restore = businessRestore || run.endsWith('-restore');
        assert.equal(tool, restore ? 'pg_restore' : 'pg_dump', 'J4_RECOVERY_COMMAND');
        const exact = restore ? ['--single-transaction', '--exit-on-error', '--clean', '--if-exists', join(root, 'restore.dump')]
          : ['--format=custom', '--file=' + join(root, 'foundation.dump')];
        assert.deepEqual(extra, exact, 'J4_RECOVERY_ARGUMENTS');
      }
      return execute(tool, ['--no-password', '--host=' + socket, '--port=' + port, '--username=supabase_admin',
        '--dbname=' + database, ...extra], { timeout: 45_000 });
    },
    start() {
      execute('initdb', ['-D', data, '-U', 'supabase_admin', '--auth-local=trust', '--auth-host=reject',
        '--no-locale', '--encoding=UTF8']);
      mayBeStarted = true;
      const storageLogging = fileAcceptance || historyAcceptance || releaseAcceptance
        ? ' -c logging_collector=on -c log_destination=jsonlog -c log_directory=log -c log_file_mode=0600 -c log_connections=on'
        : '';
      execute('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-o',
        `-c listen_addresses='' -k ${socket} -p ${port} -c unix_socket_permissions=0700 -c j1a.run=${run}${storageLogging}`,
        '-t', '15', '-w', 'start']);
      const pin = observe(`
SELECT json_build_object('run',current_setting('j1a.run'),'socket',current_setting('unix_socket_directories'),
 'local',inet_server_addr() IS NULL AND current_setting('listen_addresses')='',
 'admin',current_user='supabase_admin' AND session_user=current_user
    AND EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname=current_user AND rolsuper),
 'identity',encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||
    (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex'));`);
      assert.deepEqual({ ...pin, identity: undefined }, { run, socket, local: true, admin: true, identity: undefined });
      assert.match(pin.identity, /^[a-f0-9]{64}$/);
      return pin.identity;
    },
    stop() {
      if (mayBeStarted && existsSync(join(data, 'postmaster.pid')))
        execute('pg_ctl', ['-D', data, '-m', 'fast', '-t', '15', '-w', 'stop']);
      assert.ok(!existsSync(join(data, 'postmaster.pid')) && !existsSync(join(socket, '.s.PGSQL.' + port)), 'J1_A_PG_SURVIVED');
      mayBeStarted = false;
    },
    remove() {
      assert.ok(!mayBeStarted && !existsSync(restSocket), 'J1_A_TARGET_STILL_ACTIVE');
      rmSync(root, { recursive: true });
    },
  };
}

export async function child(tool, cwd, args, env, name) {
  const fd = openSync(join(cwd, name + '.log'), 'wx', 0o600);
  try {
    const proc = spawn(tool.path, args, { cwd, env: { ...safeEnv, ...env }, stdio: ['ignore', fd, fd] });
    await once(proc, 'spawn');
    return proc;
  } finally { closeSync(fd); }
}

export async function stopChild(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = once(proc, 'exit');
  proc.kill('SIGTERM');
  const force = setTimeout(() => proc.kill('SIGKILL'), 4000);
  try {
    await Promise.race([exited, wait(8000, null, { ref: false }).then(() => { throw Error('J1_A_CHILD_SURVIVED'); })]);
  } finally { clearTimeout(force); }
}

export function assertListenerOwner(proc, port) {
  assert.ok(proc && proc.exitCode === null && proc.signalCode === null, 'J1_A_AUTH_EXITED');
  let owners;
  try {
    owners = execFileSync(process.platform==='linux'?'/usr/bin/lsof':'/usr/sbin/lsof', [
      '-nP', '-t', '-a', '-p', String(proc.pid), '-iTCP@127.0.0.1:' + port, '-sTCP:LISTEN',
    ], { env: safeEnv, encoding: 'utf8', timeout: 2000 }).trim().split(/\s+/);
  } catch { throw Error('J1_A_AUTH_LISTENER_OWNER'); }
  assert.deepEqual(owners, [String(proc.pid)], 'J1_A_AUTH_LISTENER_OWNER');
}

export function assertSocketIdentity(path, identity) {
  const info = lstatSync(path);
  assert.ok(info.isSocket() && info.uid === process.getuid() && (info.mode & 0o777) === 0o600 &&
    (!identity || (info.ino === identity.ino && info.dev === identity.dev)), 'J1_A_REST_SOCKET');
  return { ino: info.ino, dev: info.dev };
}

export async function waitForRest(proc, path) {
  for (let attempt = 0; attempt < 60; attempt++) {
    assert.equal(proc.exitCode, null, 'J1_A_REST_EXITED');
    if (existsSync(path)) return assertSocketIdentity(path);
    await wait(100);
  }
  throw Error('J1_A_REST_NOT_READY');
}

export function unixRpc(socketPath, name, args, token, profile = 'site_api', dispatchSignal, maxBytes = 65536) {
  assert.ok(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 2_001_024, 'J1_A_RPC_RESPONSE_LIMIT');
  const payload = JSON.stringify(args);
  const timeout = AbortSignal.timeout(4500);
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, path: '/rpc/' + name, method: 'POST', agent: false,
      signal: dispatchSignal ? AbortSignal.any([timeout, dispatchSignal]) : timeout,
      headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'Content-Profile': profile,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    }, async response => {
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          assert.ok(size <= maxBytes, 'J1_A_RPC_LIMIT');
          chunks.push(chunk);
        }
        assert.ok(response.complete);
        resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch (error) { reject(error); }
    });
    req.once('error', reject);
    req.end(payload);
  });
}

export const authCatalog = `SELECT json_build_object(
 'users',(SELECT count(*) FROM auth.users),'sessions',(SELECT count(*) FROM auth.sessions),
 'refresh',(SELECT count(*) FROM auth.refresh_tokens WHERE NOT revoked),
 'refreshRows',(SELECT count(*) FROM auth.refresh_tokens),
 'tcpClients',(SELECT count(*) FROM pg_stat_activity WHERE client_addr IS NOT NULL),
 'fixtureLogins',(SELECT count(*) FROM pg_roles WHERE rolname IN ('postgres','supabase_auth_admin') AND rolcanlogin),
 'otherClients',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`;

export function listedUsers(emails) {
  return `SELECT json_build_object('all',(SELECT count(*) FROM auth.users),'allowed',
    coalesce((SELECT json_agg(json_build_object('uid',id,'email',email)) FROM auth.users
      WHERE email IN (${emails.map(literal).join(',')})),'[]'::json));`;
}
