import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const readbackName = 'wrangler.readback.json';
const sha256Pattern = /^[a-f0-9]{64}$/;

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function fingerprintStagingArtifact(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  const byName = new Map(entries.map(entry => [entry.name, entry]));
  if (!byName.get('dist')?.isDirectory() || !byName.get(readbackName)?.isFile())
    throw Error('Staging artifact needs a local dist directory and Wrangler readback');
  if (entries.some(entry => entry.name !== 'dist' && entry.name !== readbackName &&
      !(entry.name === 'manifest.json' && entry.isFile())))
    throw Error('Staging artifact has unexpected top-level entries');

  const files = [readbackName];
  for (const entry of readdirSync(join(directory, 'dist'), { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw Error('Staging artifact accepts only regular files and directories');
    files.push(relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  if (!files.includes('dist/server/index.js') || !files.some(path => path.startsWith('dist/client/')))
    throw Error('Staging artifact is missing the Worker entry or client assets');

  const inventory = files.sort().map(path => ({ path, sha256: sha256(readFileSync(join(directory, path))) }));
  return {
    artifactSha256: sha256(JSON.stringify(inventory)),
    generatedConfigSha256: inventory.find(entry => entry.path === readbackName).sha256,
    files: inventory,
  };
}

export function verifyStagingArtifact(directory, expectedSha256) {
  const path = join(directory, 'manifest.json');
  if (!lstatSync(path).isFile()) throw Error('Staging artifact manifest must be a regular file');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  if (manifest?.version !== 1) throw Error('Staging artifact has no supported file manifest; use a new offline build');
  if (manifest.environment !== 'staging' || manifest.mode !== 'disabled')
    throw Error('Staging artifact manifest is not for a closed Staging build');
  if (expectedSha256 !== undefined && !sha256Pattern.test(expectedSha256))
    throw Error('Expected Staging artifact digest must be a lowercase SHA-256');

  const actual = fingerprintStagingArtifact(directory);
  if (!isDeepStrictEqual(manifest.files, actual.files) ||
      manifest.artifactSha256 !== actual.artifactSha256 ||
      manifest.generatedConfigSha256 !== actual.generatedConfigSha256)
    throw Error('Staging artifact files do not match the manifest');
  if (expectedSha256 !== undefined && expectedSha256 !== actual.artifactSha256)
    throw Error('Staging artifact does not match the expected digest');
  return actual.artifactSha256;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, expectedSha256, ...extra] = process.argv.slice(2);
  if (!directory || extra.length) throw Error('Usage: npm run verify:staging -- <artifact-directory> [expected-sha256]');
  console.log(`Staging artifact SHA-256: ${verifyStagingArtifact(resolve(directory), expectedSha256)}`);
}
