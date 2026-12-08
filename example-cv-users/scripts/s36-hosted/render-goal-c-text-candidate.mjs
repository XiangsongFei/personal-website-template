import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspaceCandidate } from './goal-c-workspace.mjs';

const relative = path => new URL(path, import.meta.url);
const artifacts = relative('../../supabase/candidates/goal-c-hosted-text/');
const originalRef = 'makwjnbubmrmopjhzror';
const previousRef = 'vellypyadcxkvqftsbrg';
const manifest = JSON.parse(readFileSync(new URL('sources.json', artifacts), 'utf8'));
const overlaySources = new Map([
  [1, '01-isolated-identity.sql'],
  [2, '02-qualification.sql'],
  [4, '03-close.sql'],
]);
const sha = value => createHash('sha256').update(value).digest('hex');

function checkHash(bytes, expected, label) {
  if (sha(bytes) !== expected) throw new Error('Unexpected source fingerprint for ' + label);
}

function replacePinned(source, expected, replacement) {
  if (!source.includes(expected)) throw new Error('Missing pinned SQL fingerprint or version');
  return source.replaceAll(expected, replacement);
}

function definitionHash(sql, name) {
  const definition = new RegExp('^CREATE (?:OR REPLACE )?FUNCTION site_private\\.' + name +
    '\\([^\\n]*\\n[^\\n]* AS \\$fn\\$([\\s\\S]*?)^\\$fn\\$;', 'm');
  const body = sql.match(definition)?.[1];
  if (!body) throw new Error('Missing sealed function body: ' + name);
  return sha(body);
}

export function renderCandidate({ stagesDirectory, projectRef, includePlatformAcl = false }) {
  if (!/^[a-z]{20}$/.test(projectRef ?? '')) throw new Error('Expected an explicit Supabase project ref');

  const frozen = new Map(manifest.stages.map(({ stage, source, sha256 }) => {
    const bytes = readFileSync(join(stagesDirectory, source));
    checkHash(bytes, sha256, source);
    return [stage, bytes.toString('utf8')];
  }));
  const stages = new Map([...frozen].map(([stage, sql]) => [stage, sql.replaceAll(originalRef, projectRef)]));

  const initialAuth = definitionHash(stages.get(3), 'auth_source_identity');
  const initialProof = definitionHash(stages.get(3), 'verify_business_proof');
  stages.set(5, replacePinned(
    replacePinned(stages.get(5), definitionHash(frozen.get(3), 'auth_source_identity'), initialAuth),
    definitionHash(frozen.get(3), 'verify_business_proof'), initialProof,
  ));
  const stage7 = replacePinned(stages.get(7), "server_version_num') <> '170011'", "server_version_num') <> '170012'");
  stages.set(7, replacePinned(
    replacePinned(stage7, definitionHash(frozen.get(3), 'auth_source_identity'), initialAuth),
    definitionHash(frozen.get(7), 'auth_source_identity'), definitionHash(stage7, 'auth_source_identity'),
  ));
  const authHash = definitionHash(stages.get(7), 'auth_source_identity');
  const ticketHash = definitionHash(stages.get(5), 'check_ticket_claims');

  const files = new Map();
  for (const { stage, hostedSha256 } of manifest.stages) {
    const path = 'stage-' + String(stage).padStart(2, '0') + '.sql';
    const sql = stages.get(stage);
    if (projectRef === manifest.testedProject) checkHash(sql, hostedSha256, path);
    files.set(path, sql);
  }
  const addTemplate = name => {
    const sql = readFileSync(new URL(name, artifacts), 'utf8').replaceAll('__GOAL_C_PROJECT_REF__', projectRef);
    const hostedHash = manifest.hostedTemplates[name];
    if (projectRef === manifest.testedProject && hostedHash) checkHash(sql, hostedHash, name);
    files.set(name, sql);
  };
  addTemplate('session-policy-closed.sql');

  const addOverlay = index => {
    const pin = manifest.identityOverlays[index - 1];
    const sourceName = overlaySources.get(index);
    const source = sourceName
      ? readFileSync(relative('../../supabase/candidates/goal-c-s3-r3/' + sourceName), 'utf8')
      : workspaceCandidate();
    checkHash(source, pin.sourceSha256, sourceName ?? pin.path);
    let sql = source.replaceAll(previousRef, projectRef);
    if (index === 1 || index === 4)
      sql = replacePinned(sql, '1bf453cfc0dd9790312167c963c657885510670e49a50e273ca9197848328f40', authHash);
    if (index === 1)
      sql = replacePinned(sql, '79e0de89dd29479c96b377be6f46f3db0120de54c76dde5e5bff5b767bf5b644', ticketHash);
    if (projectRef === manifest.testedProject) checkHash(sql, pin.hostedSha256, pin.path);
    if (index === 1 && includePlatformAcl) {
      const baselineEnd = '\n$baseline$;\n';
      if (sql.split(baselineEnd).length !== 2) throw new Error('Missing unique identity baseline anchor');
      const delta = readFileSync(new URL('platform-rls-acl.sql', artifacts), 'utf8');
      sql = sql.replace(baselineEnd, () => baselineEnd + delta);
    }
    files.set(pin.path, sql);
  };
  addOverlay(1);
  addOverlay(2);
  addOverlay(3);
  addTemplate('text-rpcs.sql');
  addTemplate('workspace-read.sql');
  addTemplate('worker-read-contracts.sql');
  const installOrder = [...files.keys()];
  addOverlay(4);

  return {
    files,
    manifest: {
      projectRef,
      authIssuer: 'https://' + projectRef + '.supabase.co/auth/v1',
      serverVersionNum: manifest.serverVersionNum,
      approval: 'NOT_APPROVED_FOR_DEPLOYMENT',
      frozenSources: manifest.stages.map(({ source, sha256 }) => ({ source, sha256 })),
      installOrder,
      roleAndProofRetirement: 'overlay-04.sql',
      platformAclIncluded: includePlatformAcl,
      postgrest: { poolSize: manifest.postgrestRoleConnectionLimit, roleConnectionLimit: manifest.postgrestRoleConnectionLimit },
      files: Object.fromEntries([...files].map(([path, value]) => [path, sha(value)])),
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [stagesDirectory, projectRef, outputDirectory, acl, ...extra] = process.argv.slice(2);
  if (!stagesDirectory || !projectRef || !outputDirectory || (acl && acl !== '--include-platform-acl') || extra.length)
    throw new Error('Usage: render-goal-c-text-candidate.mjs <sealed-stages-directory> <project-ref> <new-output-directory> [--include-platform-acl]');
  const bundle = renderCandidate({ stagesDirectory, projectRef, includePlatformAcl: acl === '--include-platform-acl' });
  mkdirSync(outputDirectory, { mode: 0o700 });
  for (const [name, sql] of bundle.files) writeFileSync(join(outputDirectory, name), sql, { mode: 0o600, flag: 'wx' });
  writeFileSync(join(outputDirectory, 'manifest.json'), JSON.stringify(bundle.manifest, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}
