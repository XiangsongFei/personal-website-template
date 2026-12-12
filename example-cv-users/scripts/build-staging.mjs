import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { writeHeifDecoderAsset } from './heif-decoder-asset.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const topLevelName = 'example-cv-users-offline';
const workerName = 'example-cv-users-staging';
const sourceFilename = 'wrangler.staging.json';
const generatedConfigPath = 'dist/server/wrangler.json';
const closedRouting = { workers_dev: false, preview_urls: false, routes: [] };
const compatibility = {
  compatibility_date: '2026-08-15',
  compatibility_flags: ['nodejs_compat', 'enable_request_signal'],
};
const staging = {
  name: workerName,
  ...closedRouting,
  vars: {
    USERS_MODE: 'disabled',
    USERS_CURRENT_PASSWORD_POLICY: 'UNVERIFIED',
    USERS_APP_ORIGIN: 'https://app.staging.example.invalid',
  },
  assets: { directory: 'dist/client', binding: 'ASSETS', run_worker_first: true },
  durable_objects: { bindings: [{ name: 'USERS_RECOVERY_STATE', class_name: 'RecoveryState' }] },
  migrations: [{ tag: 'users-v1', new_sqlite_classes: ['RecoveryState'] }],
  observability: { enabled: false },
  cache: { enabled: false, cross_version_cache: false },
};

function requireFields(actual, expected, label) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) throw Error(`${label} must be an object`);
  for (const [key, value] of Object.entries(expected)) {
    if (!Object.hasOwn(actual, key) || !isDeepStrictEqual(actual[key], value)) throw Error(`${label}: invalid ${key}`);
  }
}

export function validateStagingSource(config) {
  const expected = {
    name: topLevelName,
    main: 'worker/index.ts',
    ...compatibility,
    ...closedRouting,
    env: { staging },
  };
  if (!config?.env?.staging) throw Error('Staging source is missing env.staging');
  requireFields(config, expected, 'Staging source');
  if (Object.keys(config).length !== Object.keys(expected).length) throw Error('Staging source has unexpected top-level settings');
}

export function validateGeneratedStaging(config, stagedSourcePath) {
  const expected = {
    ...staging,
    ...compatibility,
    main: 'index.js',
    assets: { ...staging.assets, directory: '../client' },
    topLevelName,
    definedEnvironments: ['staging'],
    targetEnvironment: 'staging',
    configPath: stagedSourcePath,
    userConfigPath: stagedSourcePath,
    no_bundle: true,
  };
  // A pinned Wrangler build adds metadata and empty binding containers.
  // Reject unexpected active settings, including bindings absent from the source.
  const toolingDefaults = {
    jsx_factory: 'React.createElement',
    jsx_fragment: 'React.Fragment',
    rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }],
    queues: { producers: [], consumers: [] },
    logfwdr: { bindings: [] },
    upload_source_maps: true,
    python_modules: { exclude: ['**/*.pyc'] },
    dev: { ip: 'localhost', local_protocol: 'http', upstream_protocol: 'http', enable_containers: true, generate_types: false },
  };
  requireFields(config, expected, 'Generated Staging config');
  for (const [key, value] of Object.entries(config)) {
    if (Object.hasOwn(expected, key)) continue;
    if (Object.hasOwn(toolingDefaults, key) && isDeepStrictEqual(value, toolingDefaults[key])) continue;
    if (value && typeof value === 'object' && Object.keys(value).length === 0) continue;
    throw Error(`Generated Staging config: unexpected setting ${key}`);
  }
}

export function readStagingBuild(workspace) {
  const redirect = JSON.parse(readCheckedFile(workspace, '.wrangler/deploy/config.json'));
  const expected = { configPath: '../../dist/server/wrangler.json', auxiliaryWorkers: [] };
  if (!isDeepStrictEqual(redirect, expected)) throw Error('Vite did not point exclusively to this Staging build');

  const generated = readCheckedFile(workspace, generatedConfigPath);
  validateGeneratedStaging(JSON.parse(generated), join(workspace, 'wrangler.jsonc'));
  readCheckedFile(workspace, 'dist/server/index.js');
  if (realpathSync(join(workspace, 'dist/client')) !== join(workspace, 'dist/client') ||
      !lstatSync(join(workspace, 'dist/client')).isDirectory()) throw Error('Staging client output is not a local directory');
  return generated;
}

function readCheckedFile(workspace, relativePath) {
  const path = join(workspace, relativePath);
  if (!lstatSync(path).isFile() || realpathSync(path) !== path) throw Error(`Staging file is not local: ${relativePath}`);
  return readFileSync(path, 'utf8');
}

function ensureDirectory(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700, recursive: true });
  if (!lstatSync(path).isDirectory()) throw Error('Staging output path must be a normal directory');
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function buildStaging() {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines.node;
  if (process.versions.node !== version) throw Error(`Use Node v${version} for the offline Staging build`);
  const source = readFileSync(join(root, sourceFilename), 'utf8');
  validateStagingSource(JSON.parse(source));

  const runtime = realpathSync(root);
  ensureDirectory(join(runtime, '.runtime'));
  const output = join(runtime, '.runtime/staging-builds');
  ensureDirectory(output);
  const pending = mkdtempSync(join(output, '.pending-'));
  const workspace = join(pending, 'workspace');
  const artifact = join(pending, 'artifact');
  try {
    mkdirSync(workspace);
    const buildInputs = [
      'app', 'lib', 'worker', 'next.config.ts', 'package.json', 'tsconfig.json', 'vite.config.ts',
      'scripts/j6/public-file-contract.mjs', 'scripts/j6/public-text-contract.mjs',
    ];
    for (const path of buildInputs) {
      const destination = join(workspace, path);
      mkdirSync(dirname(destination), { recursive: true });
      cpSync(join(runtime, path), destination, {
        recursive: true,
        filter(sourcePath) {
          if (lstatSync(sourcePath).isSymbolicLink()) throw Error('Staging build inputs must be local files');
          return true;
        },
      });
    }
    writeFileSync(join(workspace, 'wrangler.jsonc'), source);
    const home = join(pending, 'home');
    mkdirSync(home);
    const result = spawnSync(process.execPath, [join(runtime, 'node_modules/vite/bin/vite.js'), 'build'], {
      cwd: workspace,
      env: {
        PATH: dirname(process.execPath) + ':/usr/bin:/bin',
        HOME: home,
        CLOUDFLARE_ENV: 'staging',
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
        WRANGLER_SEND_METRICS: 'false',
        CI: '1',
      },
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error('Staging Vite build did not complete successfully');

    const generated = readStagingBuild(workspace);
    writeHeifDecoderAsset(workspace, join(workspace, 'dist/client'));
    mkdirSync(artifact);
    // Keep Vite's verified config as evidence without its deployment filename or redirect.
    renameSync(join(workspace, generatedConfigPath), join(artifact, 'wrangler.readback.json'));
    renameSync(join(workspace, 'dist'), join(artifact, 'dist'));
    writeFileSync(join(artifact, 'manifest.json'), JSON.stringify({
      environment: 'staging',
      mode: 'disabled',
      workerName,
      sourceConfigSha256: digest(source),
      generatedConfigSha256: digest(generated),
    }, null, 2) + '\n');

    const complete = join(output, basename(pending).replace('.pending-', 'build-'));
    renameSync(artifact, complete);
    return complete;
  } finally {
    rmSync(pending, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) throw Error('Offline Staging build does not accept overrides');
  console.log(`Staging artifact: ${buildStaging()}`);
}
