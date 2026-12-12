import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { heifDecoderAssetPath, heifDecoderSha256 } from '../lib/assets/heif-decoder/asset-path.ts';
import { readStagingBuild, validateGeneratedStaging, validateStagingSource } from '../scripts/build-staging.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const sourcePath = join(root, 'wrangler.staging.json');
const source = JSON.parse(readFileSync(sourcePath, 'utf8'));
const { staging } = source.env;
const redirect = { configPath: '../../dist/server/wrangler.json', auxiliaryWorkers: [] };
const configPath = 'dist/server/wrangler.json';
const digest = value => createHash('sha256').update(value).digest('hex');

function generatedConfig(workspace) {
  return {
    ...structuredClone(staging),
    assets: { ...staging.assets, directory: '../client' },
    compatibility_date: source.compatibility_date,
    compatibility_flags: source.compatibility_flags,
    main: 'index.js',
    topLevelName: source.name,
    definedEnvironments: ['staging'],
    targetEnvironment: 'staging',
    configPath: join(workspace, 'wrangler.jsonc'),
    userConfigPath: join(workspace, 'wrangler.jsonc'),
    no_bundle: true,
  };
}

function temporaryDirectory(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'ecv-staging-test-')));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('Staging rejects open, incomplete, and unexpected source settings', () => {
  assert.doesNotThrow(() => validateStagingSource(source));
  const edits = [
    config => { config.env.staging.workers_dev = true; },
    config => { config.env.staging.routes = ['wrong.example.invalid/*']; },
    config => { config.env.staging.vars.USERS_MODE = 'production'; },
    config => { config.env.staging.services = [{ binding: 'EXTRA', service: 'wrong' }]; },
    config => { config.account_id = 'unexpected-account'; },
    config => { delete config.env.staging.assets; },
  ];
  for (const edit of edits) {
    const candidate = structuredClone(source);
    edit(candidate);
    assert.throws(() => validateStagingSource(candidate), /Staging source/);
  }
});

test('a missing Staging section stops the CLI before Vite runs', t => {
  const workspace = temporaryDirectory(t);
  for (const path of ['scripts/build-staging.mjs', 'scripts/heif-decoder-asset.mjs', 'lib/assets/heif-decoder/asset-path.ts', 'package.json']) {
    const destination = join(workspace, path);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(root, path), destination);
  }
  writeFileSync(join(workspace, 'wrangler.staging.json'), JSON.stringify({ ...source, env: {} }));
  const vite = join(workspace, 'node_modules/vite/bin/vite.js');
  mkdirSync(dirname(vite), { recursive: true });
  writeFileSync(vite, "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./ran', import.meta.url), 'ran');");

  assert.throws(() => execFileSync(process.execPath, [join(workspace, 'scripts/build-staging.mjs')], { stdio: 'pipe' }),
    error => error.status !== 0 && /missing env\.staging/.test(error.stderr));
  assert.equal(existsSync(join(dirname(vite), 'ran')), false);
  assert.equal(existsSync(join(workspace, '.runtime')), false);
});

test('a staging-named generated Worker still needs exact variables and closed bindings', () => {
  const workspace = '/offline/workspace';
  const stagedSource = join(workspace, 'wrangler.jsonc');
  const config = generatedConfig(workspace);
  assert.doesNotThrow(() => validateGeneratedStaging(config, stagedSource));
  assert.throws(() => validateGeneratedStaging({ ...config, definedEnvironments: [] }, stagedSource), /definedEnvironments/);
  assert.throws(() => validateGeneratedStaging({ ...config, targetEnvironment: 'production' }, stagedSource), /targetEnvironment/);
  assert.throws(() => validateGeneratedStaging({ ...config, vars: { USERS_MODE: 'disabled' } }, stagedSource), /invalid vars/);
  assert.throws(() => validateGeneratedStaging({ ...config, configPath: '/other/wrangler.jsonc' }, stagedSource), /invalid configPath/);
  assert.throws(() => validateGeneratedStaging({ ...config, services: [{ binding: 'UNEXPECTED' }] }, stagedSource), /unexpected setting services/);
});

test('the generated Vite pointer must select only this build', t => {
  const workspace = temporaryDirectory(t);
  const pointer = join(workspace, '.wrangler/deploy/config.json');
  mkdirSync(dirname(pointer), { recursive: true });
  mkdirSync(join(workspace, 'dist/server'), { recursive: true });
  mkdirSync(join(workspace, 'dist/client'), { recursive: true });
  writeFileSync(join(workspace, configPath), JSON.stringify(generatedConfig(workspace)));
  writeFileSync(join(workspace, 'dist/server/index.js'), '// test fixture');
  writeFileSync(pointer, JSON.stringify({ ...redirect, configPath: '../../other/wrangler.json' }));
  assert.throws(() => readStagingBuild(workspace), /did not point exclusively/);
  writeFileSync(pointer, JSON.stringify({ ...redirect, auxiliaryWorkers: [{ configPath }] }));
  assert.throws(() => readStagingBuild(workspace), /did not point exclusively/);
  writeFileSync(pointer, JSON.stringify(redirect));
  assert.doesNotThrow(() => readStagingBuild(workspace));
});

test('the real offline build stages a distinct artifact without changing ordinary build outputs', { timeout: 100_000 }, t => {
  const ordinary = ['dist/server/wrangler.json', '.wrangler/deploy/config.json'].map(path => join(root, path));
  const snapshot = () => ordinary.map(path => existsSync(path) ? digest(readFileSync(path)) : null);
  const previous = snapshot();
  const stdout = execFileSync(process.execPath, ['scripts/build-staging.mjs'], {
    cwd: root,
    env: { ...process.env, CLOUDFLARE_ENV: 'other' },
    encoding: 'utf8',
    timeout: 90_000,
  });
  const artifact = stdout.match(/^Staging artifact: (.+)$/m)?.[1];
  assert.ok(artifact);
  assert.equal(dirname(artifact), join(root, '.runtime/staging-builds'));
  t.after(() => rmSync(artifact, { recursive: true, force: true }));
  assert.deepEqual(snapshot(), previous);
  const configBytes = readFileSync(join(artifact, 'wrangler.readback.json'));
  const config = JSON.parse(configBytes);
  assert.equal(config.name, 'example-cv-users-staging');
  assert.deepEqual(config.vars, staging.vars);
  assert.deepEqual(JSON.parse(readFileSync(join(artifact, 'manifest.json'), 'utf8')), {
    environment: 'staging',
    mode: 'disabled',
    workerName: config.name,
    sourceConfigSha256: digest(readFileSync(sourcePath)),
    generatedConfigSha256: digest(configBytes),
  });
  assert.equal(existsSync(join(artifact, '.wrangler')), false);
  assert.equal(existsSync(join(artifact, configPath)), false);
  assert.equal(existsSync(join(artifact, 'dist/server/.dev.vars')), false);
  assert.equal(digest(readFileSync(join(artifact, 'dist/client', '.' + heifDecoderAssetPath))), heifDecoderSha256);
});
