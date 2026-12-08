// Uses the disposable CMS lab and publishes only a loopback preview over TLS.
/* global AbortController, AbortSignal, console, fetch, process */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, URL} from 'node:url';
import {preview} from 'vite';
import {withStagedLocalSupabase} from './stage-local-supabase.mjs';

const cms = fileURLToPath(new URL('../../', import.meta.url));
const local = fileURLToPath(new URL('../../../example-cv-users/.runtime/dev-preview/', import.meta.url));
const tls = {key: readFileSync(join(local, 'server.key')), cert: readFileSync(join(local, 'server.pem'))};
const origin = 'https://localhost:4174';
const email = 'qa-preview@example.invalid';
const password = randomBytes(24).toString('base64url') + 'Aa1!';

function run(command, args, options) {
  try {
    return execFileSync(command, args, {encoding: 'utf8', timeout: 45000, stdio: ['pipe', 'pipe', 'pipe'], ...options});
  } catch {
    throw Error(`CMS preview setup failed during ${command} ${args[0]}`);
  }
}

const directory = mkdtempSync(join(local, 'cms-'));
const abort = new AbortController();
const stop = () => abort.abort();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
try {
  await withStagedLocalSupabase(async stage => {
    if (abort.signal.aborted) return;
    const {apiUrl, dbContainer, stagedRoot} = stage;
    assert.equal(new URL(apiUrl).hostname, '127.0.0.1');
    const output = run('supabase', ['status', '-o', 'json'], {cwd: stagedRoot});
    const {SERVICE_ROLE_KEY: service, ANON_KEY: publishable} = JSON.parse(output);
    assert.ok(typeof service === 'string' && typeof publishable === 'string' && service !== publishable);
    const created = await fetch(apiUrl + '/auth/v1/admin/users', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: {apikey: service, Authorization: 'Bearer ' + service, 'Content-Type': 'application/json'},
      body: JSON.stringify({email, password, email_confirm: true}),
    });
    assert.equal(created.status, 200, 'Synthetic CMS user creation');
    const {id} = await created.json();
    assert.match(id, /^[a-f0-9-]{36}$/);
    const assigned = run('docker', ['exec', '-i', dbContainer, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
      '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', `preview_user=${id}`], {input: `
      UPDATE public.cms_admins SET user_id = :'preview_user'::uuid
      WHERE user_id = '10000000-0000-4000-8000-000000000002'
        AND role = 'qa' AND resume_id = 'ea111111-1111-4111-8111-111111111111'
      RETURNING role;`});
    assert.equal(assigned.trim(), 'qa');

    const assetsDirectory = join(directory, 'dist');
    run(process.execPath, [join(cms, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', assetsDirectory], {
      cwd: cms, env: {...process.env, VITE_SUPABASE_URL: origin, VITE_SUPABASE_PUBLISHABLE_KEY: publishable},
    });
    if (abort.signal.aborted) return;
    const proxy = Object.fromEntries(['/auth/v1', '/rest/v1', '/storage/v1'].map(path => [path, {target: apiUrl, changeOrigin: true}]));
    const server = await preview({root: cms, configFile: false, build: {outDir: assetsDirectory},
      preview: {host: '127.0.0.1', port: 4174, strictPort: true, https: tls, proxy}});
    try {
      const accountFile = join(directory, 'account.json');
      writeFileSync(accountFile, JSON.stringify({email, password}), {flag: 'wx', mode: 0o600});
      console.log(`Synthetic CMS preview at ${origin}. Local account file: ${accountFile}`);
      if (!abort.signal.aborted) await new Promise(resolve => abort.signal.addEventListener('abort', resolve, {once: true}));
    } finally {
      await new Promise((resolve, reject) => {
        server.httpServer.close(error => error ? reject(error) : resolve());
        server.httpServer.closeAllConnections();
      });
    }
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : 'CMS preview failed');
  process.exitCode = 1;
} finally {
  for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, stop);
  rmSync(directory, {recursive: true, force: true});
}
