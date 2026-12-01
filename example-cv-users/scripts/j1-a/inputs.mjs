import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statfsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative as pathRelative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const app = realpathSync(new URL('../../', import.meta.url));
export const baseline = 'b8e9bba14d7956653f6246b76689aaf9db4e134b';
export const privateRoot = join(app, '.runtime/s3-s4-joint/J1');
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const textDigest = '97b2017168b197ba6d006050717207535b6a56d3dcd5f1116b386313575bb175';
const s47 = {
  '01-resume-text.sql': 'c943f33b10bff5733ce1ec4c6f7df15cfaa6eb02c67a0c7803cc0524445a5097',
  '02-repeatable-text.sql': '03018cf0d5c31e52244a6742020b67e4b04dc8092ebb88f7ca41c8cab1fb1134',
  '03-introduction-receipt.sql': '9e7b7f96f1c5fa51f94e486a10d2b22fdb8fed8e5e5a8ef3f80f1cc36580855c',
};
const native = {
  postgres: ['c01cdac17d86c454bbf87f434133676792686a5d1614000142872d1f36dedde0', ['--version'], 'postgres (PostgreSQL) 17.12'],
  initdb: ['3673f0b4ff67961bf755f64db140d9163366d0ec1387a32ed845a6a78bfc1541', ['--version'], 'initdb (PostgreSQL) 17.12'],
  pg_ctl: ['58c7f37d7599e7e0700ea485c9040bed72c68d6230901c2784fd577eaae1698f', ['--version'], 'pg_ctl (PostgreSQL) 17.12'],
  psql: ['03da776383efc2409d06bb042c2f61ec2c3f16cc6c2b8cc299a1498712fadf7a', ['--version'], 'psql (PostgreSQL) 17.12'],
  rest: ['458c268cd6099659e9ef985520d857000b5c99f5f9076e31a7dc8acfe70dbe92', ['--version'], 'PostgREST 16.6'],
  auth: ['0d9fed811548b67c45b6a97306ca4eefcb6714011e5294c836e8abdaacfaeda1', ['version'], 'v2.198.0'],
};
export const safeEnv = Object.freeze({ PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' });
export function checkedFile(path, digest) {
  assert.ok(typeof path === 'string' && isAbsolute(path) && realpathSync(path) === path, 'J1_A_FILE_PATH');
  assert.ok(lstatSync(path).isFile(), 'J1_A_FILE_TYPE');
  const bytes = readFileSync(path);
  assert.ok(digest === undefined || sha256(bytes) === digest, 'J1_A_FILE_DIGEST');
  return bytes;
}
export function replaceOnce(source, before, after) {
  assert.ok(before && source.split(before).length === 2, 'J1_A_REPLACEMENT');
  return source.replace(before, after);
}
function sqlEntry(name, source, digest) {
  assert.equal(sha256(source), digest, name);
  const text = source.toString('utf8');
  assert.match(text, /^\s*(?:--[^\n]*\n\s*)*BEGIN;/i, name);
  assert.match(text, /\bCOMMIT;\s*$/i, name);
  return { name, sha256: digest, sql: text };
}
export function loadSql(textPath) {
  const originals = JSON.parse(readFileSync(join(app, 'tests/s3/migration-source-contract.json')));
  const pin = JSON.parse(readFileSync(join(app, 'docs/s3/S3.6-HOSTED-TARGET-MANIFEST.PG17.12.json'))).m7Adaptation;
  assert.equal(Object.keys(originals).length, 7);
  const entries = Object.entries(originals).map(([name, digest]) =>
    sqlEntry(name, checkedFile(join(app, 'supabase/migrations', name), digest), digest));
  const original = entries.at(-1);
  assert.equal(original.name, pin.file);
  assert.equal(original.sha256, pin.originalSha256);
  const derived = sqlEntry(pin.file + ':pg17.12', Buffer.from(replaceOnce(original.sql, pin.before, pin.after)), pin.newSha256);
  return {
    originalM7: { name: original.name, sha256: original.sha256 },
    entries: [...entries.slice(0,-1), derived,
      sqlEntry('S3.6 Text 01', checkedFile(textPath, textDigest), textDigest),
      ...Object.entries(s47).map(([name, digest]) =>
        sqlEntry(name, checkedFile(join(app, 'supabase/candidates/s47', name), digest), digest))],
  };
}
export function nativeBinaries(paths) {
  return Object.fromEntries(Object.entries(native).map(([kind, [expected, args, version]]) => {
    const path = paths[kind];
    const digest = sha256(checkedFile(path, expected ?? undefined));
    assert.equal(execFileSync(path, args, { env: safeEnv, timeout: 5000 }).toString().trim(), version);
    return [kind, { path, sha256: digest, version }];
  }));
}
function tree(directory, path = '', excludeNestedModules = false) {
  return readdirSync(join(directory, path)).sort().flatMap(name => {
    if (excludeNestedModules && name === 'node_modules') return [];
    const relative = path ? path + '/' + name : name;
    const full = join(directory, relative);
    const entry = lstatSync(full);
    if (entry.isDirectory()) return tree(directory, relative, excludeNestedModules);
    assert.ok(entry.isFile(), 'J1_A_BUILD_FILE_TYPE');
    return [[relative, sha256(readFileSync(full))]];
  });
}
export function miniflareDependencyFiles(root = app) {
  const dependencyRoot = join(root, 'node_modules');
  const packages = new Set();
  const files = [];
  function add(name, directory, optional = false) {
    assert.match(name, /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i, 'J1_A_PACKAGE_NAME');
    const candidates = createRequire(join(directory, 'package.json')).resolve.paths(name) ?? [];
    const location = candidates.filter(path => path === dependencyRoot || path.startsWith(dependencyRoot + sep))
      .map(path => join(path, name)).find(path => existsSync(join(path, 'package.json')));
    if (!location && optional) return;
    assert.ok(location && realpathSync(location) === location, 'J1_A_PACKAGE_LOCATION');
    if (packages.has(location)) return;
    packages.add(location);
    const pkg = JSON.parse(checkedFile(join(location, 'package.json')));
    assert.equal(pkg.name, name, 'J1_A_PACKAGE_IDENTITY');
    const relative = pathRelative(root, location);
    files.push(...tree(location, '', true).map(([path, digest]) => [join(relative, path), digest]));
    const dependencies = { ...pkg.peerDependencies, ...pkg.dependencies, ...pkg.optionalDependencies };
    for (const dependency of Object.keys(dependencies).sort()) {
      add(dependency, location, Object.hasOwn(pkg.optionalDependencies ?? {}, dependency)
        || (!Object.hasOwn(pkg.dependencies ?? {}, dependency) && pkg.peerDependenciesMeta?.[dependency]?.optional));
    }
  }
  add('miniflare', root);
  return Object.fromEntries(files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}
export function stageWorkerArtifact(source, destination, files, executables = []) {
  mkdirSync(destination, { mode: 0o700 });
  for (const [relative, digest] of Object.entries(files)) {
    assert.ok(relative.split('/').every(part => part && !['.', '..'].includes(part)), 'J1_A_BUILD_PATH');
    const bytes = checkedFile(join(source, relative), digest);
    const target = join(destination, relative);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, bytes, { flag: 'wx', mode: executables.includes(relative) ? 0o500 : 0o400 });
  }
  return destination;
}
export function freeGiB(path) {
  const { bsize, bavail } = statfsSync(path);
  return bsize * bavail / 1024 ** 3;
}
export function inspect(config, { workerDirectory = join(app, 'dist') } = {}) {
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.equal(process.versions.node, '24.22.1');
  assert.ok(freeGiB(app) >= 8 && freeGiB('/private/tmp') >= 8, 'J1_A_DISK_FLOOR');
  const git = args => execFileSync('/usr/bin/git', args, { cwd: app, env: safeEnv, timeout: 5000 }).toString().trim();
  const head = git(['rev-parse', 'HEAD']);
  assert.equal(git(['merge-base', baseline, head]), baseline);
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'J1_A_WORKTREE_DIRTY');
  const sql = loadSql(config.text);
  assert.ok(isAbsolute(workerDirectory) && realpathSync(workerDirectory) === workerDirectory
    && lstatSync(workerDirectory).isDirectory(), 'J1_A_BUILD_DIRECTORY');
  const files = Object.fromEntries(tree(workerDirectory));
  assert.ok(files['server/index.js'] && Object.keys(files).some(name => name.startsWith('client/')));
  const packages = Object.fromEntries(['wrangler','miniflare','@cloudflare/workerd-darwin-arm64'].map(name => [
    name, JSON.parse(readFileSync(join(app, 'node_modules', name, 'package.json'))).version,
  ]));
  const workerd = join(app, 'node_modules/@cloudflare/workerd-darwin-arm64/bin/workerd');
  const scripts = Object.fromEntries(tree(join(app, 'scripts/j1-a')));
  const runtimeModule = 'tests/runtime.mjs';
  const runtimeDigest = sha256(checkedFile(join(app, runtimeModule)));
  const executionModules = Object.fromEntries(Object.entries(scripts)
    .map(([path, digest]) => [pathToFileURL(join(app, 'scripts/j1-a', path)).href, digest]));
  const dependencies = miniflareDependencyFiles();
  const workerdRelative = pathRelative(app, workerd);
  assert.equal(dependencies[workerdRelative], sha256(checkedFile(workerd)), 'J1_A_WORKERD_DEPENDENCY');
  return {
    sql, executionModules, workerFiles: files, workerdRelative, runtimeModule,
    workerRuntimeFiles: { ...dependencies, [runtimeModule]: runtimeDigest },
    binding: {
      baseline, head, sql: sql.entries.map(({name, sha256}) => ({name, sha256})),
      originalM7: sql.originalM7, text: config.text,
      tools: nativeBinaries(config.tools), node: { version: process.versions.node, sha256: sha256(readFileSync(process.execPath)) },
      packages, workerd: sha256(checkedFile(workerd)), lockfile: sha256(readFileSync(join(app, 'package-lock.json'))),
      worker: { files: Object.keys(files).length, entry: files['server/index.js'], sha256: sha256(JSON.stringify(files)) },
      scripts: sha256(JSON.stringify(scripts)), runtimeModule: { path: runtimeModule, sha256: runtimeDigest },
      workerRuntime: { files: Object.keys(dependencies).length, sha256: sha256(JSON.stringify(dependencies)) },
    },
  };
}
