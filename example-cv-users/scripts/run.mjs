import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {heifDecoderAssetPath,heifDecoderSha256} from '../lib/assets/heif-decoder/asset-path.ts';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const task = process.argv[2];
if(process.versions.node!=='24.22.1')throw Error('Use the existing Node v24.22.1 executable');
const commands = { build: ['node_modules/vite/bin/vite.js', 'build'], dev: ['scripts/local.mjs'], https: ['scripts/local-https.mjs'], types: ['node_modules/wrangler/bin/wrangler.js', 'types'] };
if (!Object.hasOwn(commands, task)) throw Error('unsupported_local_task');
mkdirSync(resolve(root,'.runtime'),{recursive:true});
if(task==='build') {
  const dist=resolve(root,'dist');
  if(existsSync(dist)&&lstatSync(dist).isSymbolicLink())throw Error('build_directory_symlink');
  rmSync(dist,{recursive:true,force:true}); // Only this package's generated build.
}
const env = { PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
  WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve(root, '.runtime/wrangler.log'),
  CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false', CI: '1' };
const child = spawn(process.execPath, commands[task], { cwd: root, env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => {
  process.exitCode = code ?? 1;
  if(code===0&&task==='build'){
    const wasm=readFileSync(resolve(root,'lib/assets/heif-decoder/heif-decoder.wasm'));
    const digest=createHash('sha256').update(wasm).digest('hex');
    if(digest!==heifDecoderSha256||heifDecoderAssetPath!=='/_next/static/media/heif-decoder-'+digest.slice(0,16)+'.wasm')
      throw Error('HEIF decoder asset fingerprint mismatch');
    // The browser Worker loads Wasm on demand. Ship it as a client asset only.
    const destination=resolve(root,'dist','client','.'+heifDecoderAssetPath);
    mkdirSync(dirname(destination),{recursive:true});
    writeFileSync(destination,wasm);
  }
});
