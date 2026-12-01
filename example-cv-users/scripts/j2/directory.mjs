import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../j1-a/inputs.mjs';
import { literal } from '../j1-a/sql.mjs';

const hex = /^[a-f0-9]{64}$/;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort(compare).map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}
export const digest = value => sha256(canonical(value));

export function directoryQuery(sql, pin, sequences) {
  assert.ok(hex.test(pin.identity) && typeof sequences === 'boolean', 'J2_DIRECTORY_BINDING');
  const expected = { ...pin, actor: 'supabase_admin', role: 'supabase_admin', readOnly: true, local: true, exclusive: true };
  assert.ok(expected.socket && expected.socket.startsWith('/private/tmp/'), 'J2_DIRECTORY_SOCKET');
  const [catalog, state] = sql.split('-- J2_SEQUENCE_STATE_SQL');
  assert.ok(state && catalog.includes('@TARGET@'), 'J2_DIRECTORY_SQL');
  return { expected, query: catalog.replace('@TARGET@', () => literal(canonical(expected)) + '::jsonb')
    + (sequences ? state : '') };
}

export function readDirectory(output, expected, sequences) {
  const lines = output.trimEnd().split('\n');
  assert.equal(lines.length, sequences ? 2 : 1, 'J2_DIRECTORY_OUTPUT');
  const result = JSON.parse(lines[0]);
  const states = sequences ? JSON.parse(lines[1]) : [];
  assert.ok(Array.isArray(states), 'J2_DIRECTORY_SEQUENCE');
  const defined = result.rows.filter(([kind]) => kind === 'sequence').map(row => canonical(row[1])).sort(compare);
  const observed = states.map(([kind, key, state]) => {
    assert.ok(kind === 'sequenceState' && /^-?\d+$/.test(state.lastValue) && typeof state.isCalled === 'boolean',
      'J2_DIRECTORY_SEQUENCE');
    return canonical(key);
  }).sort(compare);
  assert.deepEqual(observed, sequences ? defined : [], 'J2_DIRECTORY_SEQUENCE');
  return normalizeDirectory({ ...result, rows: [...result.rows, ...states] }, expected);
}

export function normalizeDirectory(result, expected) {
  assert.deepEqual(result.witness, expected, 'J2_DIRECTORY_TARGET');
  assert.ok(Array.isArray(result.rows) && result.rows.length, 'J2_DIRECTORY_EMPTY');
  const guards = result.rows.filter(row => row[0] === 'authorityGuard');
  assert.equal(guards.length, 1, 'J2_DIRECTORY_AUTHORITY_GUARD');
  assert.deepEqual(guards[0][2], {
    subscriptions: 0, replicationSlots: 0, foreignWrappers: 0, foreignServers: 0, userMappings: 0, foreignTables: 0,
  }, 'J2_DIRECTORY_OUT_OF_SCOPE_AUTHORITY');
  const rows = new Map();
  const counts = {};
  const schemas = [];
  for (const row of result.rows) {
    assert.ok(Array.isArray(row) && row.length === 3 && /^[A-Za-z]+$/.test(row[0]) && Array.isArray(row[1]),
      'J2_DIRECTORY_ROW');
    const [kind, key] = row;
    assert.ok(key.every(part => part === null || typeof part === 'string' || Number.isSafeInteger(part)), 'J2_DIRECTORY_KEY');
    const address = canonical([kind, key]);
    assert.ok(!rows.has(address), 'J2_DIRECTORY_DUPLICATE');
    rows.set(address, row);
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (kind === 'schema') schemas.push(key[0]);
  }
  assert.equal(counts.database, 1, 'J2_DIRECTORY_DATABASE');
  assert.ok(counts.role && schemas.includes('public'), 'J2_DIRECTORY_SCOPE');
  const normalized = [...rows.entries()].sort(([a], [b]) => compare(a, b)).map(([, row]) => row);
  return { witness: expected, sha256: digest(normalized), counts, schemas: schemas.sort(compare), rows: normalized };
}

export function directoryDiff(before, after) {
  const key = row => canonical(row.slice(0, 2));
  const old = new Map(before.rows.map(row => [key(row), row]));
  const next = new Map(after.rows.map(row => [key(row), row]));
  return [...new Set([...old.keys(), ...next.keys()])].sort(compare).flatMap(address => {
    const a = old.get(address), b = next.get(address);
    if (a && b && canonical(a[2]) === canonical(b[2])) return [];
    return [{ kind: (a ?? b)[0], key: (a ?? b)[1], before: a ? [a[2]] : [], after: b ? [b[2]] : [] }];
  });
}

export function globalDirectory(directory) {
  return { rows: directory.rows.filter(([kind, key]) => ['database', 'role', 'membership', 'roleSetting', 'tablespace', 'authorityGuard'].includes(kind)
    || (['acl', 'effective'].includes(kind) && ['database', 'role', 'parameter', 'tablespace'].includes(key[0]))) };
}

export function transitionEvidence(step, before, after) {
  const entries = directoryDiff(before, after);
  return { step, before: before.sha256, after: after.sha256, changes: entries.length, diffSha256: digest(entries), entries };
}

export function exactTransition(allowed, evidence) {
  assert.deepEqual({ step: evidence.step, before: evidence.before, after: evidence.after,
    changes: evidence.changes, diffSha256: evidence.diffSha256 }, allowed, 'J2_DIRECTORY_TRANSITION');
}

export function evidenceWriter(root) {
  mkdirSync(root, { mode: 0o700 });
  return (label, payload) => {
    assert.match(label, /^[a-z0-9-]+$/);
    const bytes = canonical(payload) + '\n';
    const file = join(root, label + '.json');
    writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
    return { file, bytes: Buffer.byteLength(bytes), sha256: sha256(bytes) };
  };
}

export const directoryStages = (plan, extras) => [
  { id: 'legacy-baseline', ...extras.baseline },
  ...plan.entries.slice(7).flatMap(({ id, source, sha256 }) => [
    ...(id.startsWith('s49/03-') ? [{ id: 'stock-storage-schema', ...extras.stock }] : []),
    { id, source, sha256, rationale: 'Apply the frozen transaction and account for only its exact catalog changes.' },
    ...(id === '03-introduction-receipt.sql' ? [{ id: 'close-foundation-transport', ...extras.transport }] : []),
    ...(id.startsWith('s49/01-') ? [{ id: 'legacy-file-references', ...extras.fixtures }] : []),
  ]),
  { id: 'closed-directory', ...extras.closure },
];

export function validatePolicy(policy, stages) {
  assert.deepEqual(policy.map(p => p.step), stages.map(({ id }) => id), 'J2_DIRECTORY_POLICY_ORDER');
  assert.match(policy[0].sha256, hex, 'J2_DIRECTORY_POLICY_BASELINE');
  for (const [index, p] of policy.entries()) {
    if (!index) continue;
    assert.equal(p.before, policy[index - 1].after ?? policy[index - 1].sha256, 'J2_DIRECTORY_POLICY_CHAIN');
    assert.match(p.after, hex);
    assert.match(p.diffSha256, hex);
    assert.ok(Number.isSafeInteger(p.changes) && p.changes >= 0, 'J2_DIRECTORY_POLICY_COUNT');
    if (p.step === 'legacy-file-references') assert.equal(p.changes, 0, 'J2_DIRECTORY_FIXTURE_DDL');
  }
}

export function upgradeObserver(policy, stages, observe, record) {
  validatePolicy(policy, stages);
  let prior, index = 0;
  return function checkpoint(step) {
    const expected = policy[index];
    const source = stages[index];
    assert.ok(expected && expected.step === step, 'J2_DIRECTORY_POLICY_ORDER');
    const next = observe(false);
    const transition = prior ? transitionEvidence(step, prior, next) : undefined;
    const { entries, ...summary } = transition ?? {};
    const matches = transition ? canonical(summary) === canonical(expected) : next.sha256 === expected.sha256;
    const label = 'upgrade-' + String(index).padStart(2, '0');
    if (!prior || !matches || index === policy.length - 1) record(label + '-snapshot', next);
    if (transition) {
      record(label + '-diff', { source, before: prior.witness, after: next.witness, summary, changes: entries });
      exactTransition(expected, summary);
    } else assert.equal(next.sha256, expected.sha256, 'J2_DIRECTORY_BASELINE');
    prior = next;
    index += 1;
  };
}
