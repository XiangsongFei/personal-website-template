import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { request } from 'node:http';
import { constants } from 'node:os';
import { dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const modulePath = fileURLToPath(import.meta.url);
const identifier = value => typeof value === 'string' && /^[a-z_][a-z0-9_]*$/.test(value);
const jwt = value => typeof value === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(value);
const fail = code => { throw new Error('PRIVATE_POSTGREST_' + code); };

function ownedDirectory(path, mode = 0o700) {
  const info = lstatSync(path);
  if (realpathSync(path) !== path || !info.isDirectory() || info.uid !== process.getuid() ||
      (info.mode & 0o7777) !== mode) fail('DIRECTORY');
  return info;
}

function socketIdentity(path, directoryIdentity, groupAccess) {
  const parent = ownedDirectory(dirname(path), groupAccess ? 0o750 : 0o700);
  if (parent.dev !== directoryIdentity.dev || parent.ino !== directoryIdentity.ino) fail('DIRECTORY_CHANGED');
  const socket = lstatSync(path, { throwIfNoEntry: false });
  if (!socket?.isSocket() || socket.uid !== parent.uid || socket.gid !== parent.gid ||
      (socket.mode & 0o7777) !== (groupAccess ? 0o660 : 0o600)) fail('SOCKET');
  return [parent.dev, parent.ino, socket.dev, socket.ino].join('/');
}

function inspect(binary, env) {
  let values;
  try {
    const dump = execFileSync(binary, ['--dump-config'], {
      env, encoding: 'utf8', timeout: 5000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore'],
    });
    values = new Map(dump.split('\n').map(line => {
      const split = line.indexOf(' = ');
      return [line.slice(0, split), line.slice(split + 3)];
    }));
  } catch {
    fail('CONFIG');
  }
  for (const [key, value] of Object.entries({
    'db-config': 'false', 'db-channel-enabled': 'false', 'db-anon-role': JSON.stringify(env.PGRST_DB_ANON_ROLE ?? ''),
    ...(env.PGRST_DB_POOL === undefined ? {} : { 'db-pool': env.PGRST_DB_POOL }),
    'db-schemas': JSON.stringify(env.PGRST_DB_SCHEMAS),
    'db-tx-end': JSON.stringify(env.PGRST_DB_TX_END),
    'jwt-aud': JSON.stringify(env.PGRST_JWT_AUD),
    'jwt-role-claim-key': JSON.stringify(env.PGRST_JWT_ROLE_CLAIM_KEY ? '."' + env.PGRST_JWT_ROLE_CLAIM_KEY.slice(1) + '"' : '$$.role'),
    'openapi-mode': '"disabled"',
    'server-unix-socket': JSON.stringify(env.PGRST_SERVER_UNIX_SOCKET),
    'server-unix-socket-mode': JSON.stringify(env.PGRST_SERVER_UNIX_SOCKET_MODE),
  })) if (values.get(key) !== value) fail('CONFIG');
}

function observeIdentity(path, rpc, token, signal) {
  return new Promise((resolve, reject) => {
    const pending = request({
      socketPath: path, path: '/rpc/' + rpc, method: 'GET', agent: false, signal,
      headers: { authorization: 'Bearer ' + token, accept: 'application/json' },
    }, async response => {
      try {
        if (response.statusCode === 503) {
          response.destroy();
          resolve(null);
          return;
        }
        if (response.statusCode !== 200 || response.headers['content-type']?.split(';')[0] !== 'application/json')
          fail('IDENTITY');
        const chunks = [];
        let bytes = 0;
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > 4096) fail('IDENTITY');
          chunks.push(chunk);
        }
        if (!response.complete) fail('IDENTITY');
        resolve(JSON.parse(Buffer.concat(chunks)));
      } catch {
        response.destroy();
        reject(new Error('PRIVATE_POSTGREST_IDENTITY'));
      }
    });
    pending.on('error', () => resolve(null));
    pending.end();
  });
}

// Keep the supervisor status separate from the actual PostgREST result.
// Existing callers only check code. A missing or conflicting report must never yield 0.
const receipts = new WeakSet();
const validSignal = name => typeof name === 'string' && Object.hasOwn(constants.signals, name);

function terminal(record, wrapperCode, signal, cause, broken) {
  let stopSignal = null, stopRequested = null, overrun = null;
  const result = (kind, childCode = null, childSignal = null) => Object.freeze({
    kind, code: kind !== 'normal' && wrapperCode === 0 ? 1 : wrapperCode,
    signal, wrapperCode, childCode, childSignal, stopSignal, stopRequested, overrun,
  });
  if (signal !== null) return result(wrapperCode === null && validSignal(signal) ? 'signal' : 'unknown');
  if (broken || !Number.isInteger(wrapperCode)) return result('unknown');
  let row;
  try { row = JSON.parse(record); } catch { return result('unknown'); }
  if (!Array.isArray(row) || row.length !== 5 || JSON.stringify(row) !== record) return result('unknown');
  const [code, childSignal, asked, late, interrupted] = row;
  if (![null, 'SIGINT', 'SIGTERM', 'fault'].includes(interrupted) ||
      typeof asked !== 'boolean' || typeof late !== 'boolean' ||
      !((Number.isInteger(code) && code >= 0 && code <= 255 && childSignal === null) ||
        (code === null && validSignal(childSignal)))) return result('unknown');
  stopSignal = validSignal(interrupted) ? interrupted : null;
  stopRequested = asked;
  overrun = late;
  const clean = asked && !late && !interrupted && code === 0;
  if (cause === 'fault' || (asked && cause === undefined) || wrapperCode !== (clean ? 0 : 1))
    return result('unknown', code, childSignal);
  if (late || cause === 'timeout') return result('timeout', code, childSignal);
  if (interrupted === 'fault') return result('unknown', code, childSignal);
  if (interrupted || childSignal !== null) return result('signal', code, childSignal);
  if (!clean) return result('abnormal', code, childSignal);
  return result(cause === 'stop' ? 'normal' : 'unknown', code, childSignal);
}

function supervise(binary, env, signal) {
  const supervisor = spawn(process.execPath, [modulePath, binary], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  let record = '', broken = false, cause, outcome;
  const fault = () => { broken = true; };
  supervisor.stdin.on('error', fault);
  supervisor.stdout.on('error', fault);
  supervisor.stdout.on('data', bytes => {
    if (record.length + bytes.length > 128) fault();
    else record += bytes.toString('latin1');
  });
  const exited = new Promise(resolve => {
    supervisor.once('error', fault);
    supervisor.once('close', (code, exitSignal) => {
      outcome = terminal(record, code, exitSignal, cause, broken);
      receipts.add(outcome);
      resolve(outcome);
    });
  });
  const stop = () => {
    if (cause !== undefined || outcome) return;
    cause = !signal?.aborted || signal.reason?.name === 'AbortError' ? 'stop' :
      signal.reason?.name === 'TimeoutError' ? 'timeout' : 'fault';
    supervisor.stdin.end('S');
  };
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  void exited.then(() => signal?.removeEventListener('abort', stop));
  return { exited, stop, finished: () => outcome !== undefined };
}

// Never log launch options or exceptions. A handle alone does not imply readiness.
function noteExit(status, launchFailed) {
  const local = receipts.has(status) ? status : { kind: 'unknown' };
  console.error('PRIVATE_POSTGREST_PROCESS', JSON.stringify({
    pid: process.pid, at: Date.now(), tick: process.hrtime.bigint().toString(), launchFailed, local,
  }));
}

export async function observeApiLaunch(start, options) {
  try {
    const handle = await start(options);
    void handle.exited.then(status => noteExit(status, false));
    return handle;
  } catch (error) {
    noteExit(error?.exit, true);
    throw error;
  }
}

// This only attests a local process exit. Network drain requires independent evidence.
export function requireApiStop(status, signal, deadline) {
  const expired = signal?.reason?.name === 'TimeoutError' ||
    (Number.isSafeInteger(deadline) && Date.now() >= deadline);
  if ((deadline !== null && !Number.isSafeInteger(deadline)) || expired ||
      !signal?.aborted || signal.reason?.name !== 'AbortError' || !receipts.has(status) ||
      status.kind !== 'normal' || status.wrapperCode !== 0 || status.stopRequested !== true ||
      status.overrun !== false || status.stopSignal !== null || status.code !== 0 ||
      status.signal !== null || status.childCode !== 0 || status.childSignal !== null) {
    const reason = expired ? 'timeout' :
      ['abnormal', 'timeout', 'signal'].includes(status?.kind) ? status.kind : 'unknown';
    console.error('PRIVATE_POSTGREST_LOCAL_EXIT', reason);
    throw Error('PRIVATE_POSTGREST_STOP_' + reason.toUpperCase());
  }
}

// The caller supplies the approved database URI, JWT configuration and a
// read-only identity RPC in the selected schema.
// A mapped claim uses only the supplied narrow execution role as fallback.
// Every RPC in that schema must deny the fallback context if it has no JWT.
export async function startPrivatePostgrest({
  binary, databaseUri, jwtSecret, audience, schema, socketPath, transactionEnd = 'rollback',
  identityRpc, identityToken, connectionRole, executionRole, targetFingerprint, signal, startupMs = 5000,
  jwtRoleClaimKey, poolSize, groupAccess = false,
} = {}) {
  if (!isAbsolute(binary ?? '') || !isAbsolute(socketPath ?? '') ||
      !/^postgres(?:ql)?:\/\//.test(databaseUri ?? '') || typeof jwtSecret !== 'string' || !jwtSecret.length ||
      ![audience, schema, identityRpc, connectionRole, executionRole].every(identifier) ||
      !jwt(identityToken) || !/^[a-f0-9]{64}$/.test(targetFingerprint ?? '') || !['rollback', 'commit'].includes(transactionEnd) ||
      !Number.isInteger(startupMs) || startupMs < 1 || startupMs > 15000 ||
      typeof groupAccess !== 'boolean' ||
      (poolSize !== undefined && (!Number.isInteger(poolSize) || poolSize < 1 || poolSize > 2147483647)) ||
      (jwtRoleClaimKey !== undefined && !/^\.__[a-z_][a-z0-9_]*$/.test(jwtRoleClaimKey))) fail('OPTIONS');
  signal?.throwIfAborted();
  const directory = dirname(socketPath);
  ownedDirectory(dirname(directory), groupAccess ? 0o750 : 0o700);
  // The caller's enclosing directory is private. An exclusive per-launch
  // directory prevents two launchers from accepting each other's socket.
  try { mkdirSync(directory, { mode: 0o700 }); } catch (error) {
    if (error.code === 'EEXIST') fail('SOCKET_DIRECTORY_EXISTS');
    throw error;
  }
  if (groupAccess) chmodSync(directory,0o750);
  const directoryIdentity = ownedDirectory(directory,groupAccess ? 0o750 : 0o700);
  // Do not inherit PGRST_*, PG*, or other configuration from the launcher.
  const env = {
    PGRST_DB_URI: databaseUri, PGRST_DB_CONFIG: 'false', PGRST_DB_CHANNEL_ENABLED: 'false',
    PGRST_DB_SCHEMAS: schema, PGRST_DB_TX_END: transactionEnd,
    PGRST_JWT_SECRET: jwtSecret, PGRST_JWT_AUD: audience,
    PGRST_OPENAPI_MODE: 'disabled', PGRST_SERVER_UNIX_SOCKET: socketPath, PGRST_SERVER_UNIX_SOCKET_MODE: groupAccess ? '660' : '600',
  };
  if (poolSize !== undefined) env.PGRST_DB_POOL = String(poolSize);
  if (jwtRoleClaimKey !== undefined) {
    env.PGRST_JWT_ROLE_CLAIM_KEY = jwtRoleClaimKey;
    env.PGRST_DB_ANON_ROLE = executionRole;
  }
  inspect(binary, env);
  const { exited, stop, finished } = supervise(binary, env, signal);
  try {
    const expired = AbortSignal.timeout(startupMs);
    const startupSignal = signal ? AbortSignal.any([signal, expired]) : expired;
    while (!startupSignal.aborted && !finished()) {
      if (!lstatSync(socketPath, { throwIfNoEntry: false })) {
        await delay(25);
        continue;
      }
      const before = socketIdentity(socketPath, directoryIdentity, groupAccess);
      const who = await observeIdentity(socketPath, identityRpc, identityToken,
        AbortSignal.any([startupSignal, AbortSignal.timeout(400)]));
      if (before !== socketIdentity(socketPath, directoryIdentity, groupAccess)) fail('SOCKET_CHANGED');
      if (who) {
        if (who.connection_role !== connectionRole || who.execution_role !== executionRole ||
            who.target_fingerprint !== targetFingerprint) fail('IDENTITY');
        if (startupSignal.aborted || finished()) break;
        return Object.freeze({ socketPath, connectionRole, executionRole, targetFingerprint, exited,
          close: async () => { stop(); return exited; } });
      }
      await delay(25);
    }
    fail(finished() ? 'EXIT' : 'NOT_READY');
  } catch (error) {
    stop();
    const exit = await exited;
    throw Object.assign(error, { exit });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [binary] = process.argv.slice(2);
  if (process.argv.length !== 3 || !isAbsolute(binary)) process.exit(1);
  // The socket must be private from bind(), before PostgREST applies its chmod.
  // This dedicated supervisor does not change the caller's process mask.
  process.umask(process.env.PGRST_SERVER_UNIX_SOCKET_MODE==='660'?0o117:0o177);
  const child = spawn(binary, [], { env: process.env, stdio: 'ignore' });
  let force, limit, requested = false, escalated = false, interrupted = null, marker = false;
  function stop(reason = null) {
    if (reason !== null) interrupted = reason;
    if (force || child.exitCode !== null || child.signalCode !== null) return;
    limit = process.hrtime.bigint() + 1_000_000_000n;
    requested = child.kill('SIGTERM');
    force = setTimeout(() => {
      escalated = true;
      child.kill('SIGKILL');
    }, 1000);
    force.unref();
  }
  // An EOF without the single stop marker (e.g. launcher death) still stops the child.
  process.stdin.on('data', bytes => {
    if (bytes.length !== 1 || bytes[0] !== 'S'.charCodeAt(0) || marker) stop('fault');
    else marker = true;
  });
  process.stdin.once('end', () => stop(marker ? null : 'fault')).on('error', () => stop('fault')).resume();
  process.once('SIGTERM', () => stop('SIGTERM'));
  process.once('SIGINT', () => stop('SIGINT'));
  child.on('error', () => { interrupted = 'fault'; });
  child.once('close', (code, signal) => {
    clearTimeout(force);
    process.stdin.destroy();
    const late = escalated || (limit !== undefined && process.hrtime.bigint() >= limit);
    const asked = requested && marker;
    process.exitCode = asked && !late && !interrupted && code === 0 && signal === null ? 0 : 1;
    process.stdout.write(JSON.stringify([code, signal, asked, late, interrupted]));
  });
}
