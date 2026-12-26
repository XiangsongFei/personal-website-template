import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { stack } from '../../tests/recruitment/stack.mjs';
import {
  prerequisite,
  reviewedEvents,
  facts,
} from '../../tests/recruitment/fixture.mjs';
import { enrolled, envelope } from '../../tests/recruitment/native.mjs';
import { execFileSync } from 'node:child_process';
import { TARGET } from '../../lib/config.ts';
import { renderMinimalSave } from '../s36-hosted/render-minimal-save.mjs';
import { terms } from '../../lib/matching/model.ts';

// Read only reviewed fragments from the immutable first draft tree. No
// checkout, network, arbitrary SQL input or dependency on a particular ref.
function legacy() {
  const first = 'd3d1b321f7a45922eacede4d34862a9993eb9f77';
  const read = (name) =>
    execFileSync(
      'git',
      [
        'cat-file',
        'blob',
        first +
          ':example-cv-users/supabase/candidates/recruitment/' +
          name +
          '.sql',
      ],
      { encoding: 'utf8' },
    );
  const sql = read('20261226162341_recruitment_private');
  const routines = [
    'checks',
    'profile',
    'organizations',
    'inbox',
    'jobs',
    'tasks',
    'controls',
    'router',
  ]
    .map(read)
    .join('\n');
  const vocab = JSON.stringify(
    Object.fromEntries(
      Object.entries(terms).map(([k, v]) => [k, Object.keys(v)]),
    ),
  );
  const actor = renderMinimalSave({
    projectRef: TARGET,
    serverVersionNum: 170012,
  })
    .install.get('authority.sql')
    .split('$actor$')[1];
  return sql
    .replace('-- @routines', () => routines)
    .replace('-- @entry', () => read('entry'))
    .replaceAll('__PROJECT__', TARGET)
    .replaceAll('__VOCAB__', vocab)
    .replaceAll('__ACTOR__', digest(actor));
}
import { upgradeFromFirst } from './install.mjs';
const digest = (s) => createHash('sha256').update(s).digest('hex');
const pinned = legacy();
const upgrade =
  "SET ecv.recruit_upgrade='closed-first-to-second';\n" + upgradeFromFirst();
assert.equal(
  digest(pinned),
  'fd764edfc633f289da3566a106431d7a8c53d05d3515763e3645c114f672461a',
);
const service = async (t) => {
  const f = await stack(t, {
    beforeRest: async ({ sql }) => {
      await prerequisite(sql);
      await sql("SET ecv.recruit_install='v70-closed-v1';" + pinned);
    },
  });
  const accounts = {};
  const acct = async (tag) => (accounts[tag] ??= await enrolled(f, tag));
  async function post(tag, x, status = 200) {
    const user = await acct(tag);
    const r = await f.wire(
      '/rpc/ecv_recruitment_v1',
      'POST',
      await envelope(f, user, 'recruitment_v1', x),
      user.token,
    );
    assert.equal(
      r.status,
      status,
      x.op + ' status ' + r.status + ' ' + r.body?.code,
    );
    return r.body;
  }
  const change = (tag, op, args = {}, status) =>
    post(tag, { op, request: crypto.randomUUID(), ...args }, status);
  return { ...f, acct, post, change };
};
test('predecessor transition refuses wrong approval, drift, extra grants and an unreviewed dependency', async (t) => {
  const { sql } = await service(t);
  await assert.rejects(sql(upgradeFromFirst()), { code: '42501' });
  await assert.rejects(
    sql('GRANT SELECT ON cv_recruit.drafts TO anon;' + upgrade),
    { code: '42501' },
  );
  await sql('REVOKE SELECT ON cv_recruit.drafts FROM anon;');
  await sql(
    "CREATE FUNCTION cv_recruit.unknown_legacy() RETURNS integer LANGUAGE sql AS 'SELECT 1'",
  );
  await assert.rejects(sql(upgrade), { code: '42501' });
  assert.equal(
    await sql("SELECT to_regclass('cv_recruit.restrictions') IS NULL"),
    't',
  );
});
test('nonempty first draft to current candidate, transaction failure rollback, no inferred permissions or OR', async (t) => {
  const { sql, acct, post, change, restart } = await service(t);
  await sql('UPDATE cv_recruit.rollout SET enabled=true,everyone=true');
  const r = await acct('review');
  await sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const { org } = await change('owner', 'createOrg', { name: 'Upgrade lab' });
  await change('owner', 'submitOrg', { org, revision: 1 });
  await change('review', 'approve', { org, human: true, revision: 2 });
  for (const [tag, skills] of [
    ['one', ['react']],
    ['both', ['react', 'sql']],
  ]) {
    const spec = { ...facts, skills };
    await change(tag, 'saveDraft', { spec, revision: 0 });
    await change(tag, 'publishCard', {
      show: Object.keys(facts),
      preview: spec,
      contact: true,
      agree: true,
      consentVersion: 1,
      search: true,
      revision: 1,
    });
  }
  const { id: job } = await change('owner', 'saveJob', {
    org,
    title: 'Old job',
    spec: facts,
    revision: 0,
  });
  const req = { op: 'match', org, job, jobRevision: 1, page: 0 };
  const initial = await post('owner', req);
  assert.equal(initial.items.length, 1);
  const hit = initial.items[0];
  await change('owner', 'star', { org, id: hit.id, revision: hit.revision });
  await change('owner', 'propose', {
    org,
    id: hit.id,
    human: true,
    revision: hit.revision,
  });
  await change('one', 'apply', { org });
  await change('one', 'report', { subject: 'consent' });
  await assert.rejects(sql(upgrade), { code: '42501' });
  await sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false');
  const ledger = () =>
    sql(`SELECT encode(sha256(convert_to(jsonb_build_array(
(SELECT jsonb_agg(to_jsonb(c) ORDER BY account) FROM cv_recruit.consents c),
(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM cv_recruit.jobs j),
(SELECT jsonb_agg(to_jsonb(r) ORDER BY actor,request) FROM cv_recruit.receipts r),
(SELECT jsonb_agg(to_jsonb(d) ORDER BY owner_id) FROM cv_product_private.workspaces d),
(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM cv_recruit.intents i),
(SELECT jsonb_agg(to_jsonb(s) ORDER BY handle) FROM cv_recruit.saved s))::text,'UTF8')),'hex')`);
  const old = await ledger();
  const exists = () =>
    sql("SELECT to_regclass('cv_recruit.restrictions') IS NULL");
  await assert.rejects(sql(upgrade.replace('COMMIT;', 'SELECT 1/0;COMMIT;')), {
    code: '22012',
  });
  assert.equal(await exists(), 't');
  assert.equal(await ledger(), old);
  assert.equal(
    await sql(
      'SELECT count(*) FROM cv_recruit.membership_requests WHERE expires>now()',
    ),
    '1',
  );
  await sql(upgrade);
  assert.equal(await exists(), 'f');
  assert.equal(await ledger(), old);
  assert.equal(
    await sql(
      'SELECT count(*) FROM cv_recruit.membership_requests WHERE expires>now()',
    ),
    '0',
  );
  assert.equal(
    await sql(
      'SELECT count(*) FROM cv_recruit.rollout WHERE enabled OR everyone',
    ),
    '0',
  );
  await assert.rejects(sql(upgrade), { code: '42501' });
  await post('both', { op: 'self' }, 403);
  await sql(reviewedEvents);
  await restart();
  assert.equal(await ledger(), old);
  await post('owner', req, 403);
  await sql('UPDATE cv_recruit.rollout SET enabled=true,everyone=true');
  const now = await post('owner', req);
  assert.equal(now.items.length, 1);
  assert.equal(now.items[0].id, hit.id);
  assert.deepEqual(now.items[0].disclosure, {});
  assert.equal(now.items[0].website, null);
  assert.ok(now.items[0].saved);
  const own = await post('both', { op: 'self' });
  assert.deepEqual(own.approved, facts);
  assert.deepEqual(own.details, {});
  assert.deepEqual(own.sources, {});
  assert.equal((await post('both', { op: 'consentLog' }))[0].version, 1);
  assert.equal(
    (await post('both', { op: 'inbox' })).rows[0].state,
    'cancelled',
  );
  assert.equal((await post('one', { op: 'reports' }))[0].note, null);
  const [original] = await post('owner', { op: 'jobs', org });
  assert.deepEqual(original.spec, facts);
  await change('owner', 'saveJob', {
    org,
    id: job,
    title: 'New explicit choice',
    spec: { ...facts, skillMode: 'any' },
    revision: 1,
  });
  await post('owner', req, 409);
  assert.equal(
    (await post('owner', { ...req, jobRevision: 2 })).items.length,
    2,
  );
  console.log(
    'legacy receipts, approval hashes, workspace, job, saved references and cancelled contact preserved; old drafts disclose no new fields',
  );
});

test('an independently tightened read policy is never overwritten and pending records roll back', async (t) => {
  const { sql, acct } = await service(t);
  const p = await acct('applicant');
  await sql(`WITH o AS (INSERT INTO cv_recruit.orgs(owner_id,label) VALUES('${p.id}','Offline') RETURNING id)
 INSERT INTO cv_recruit.membership_requests(org,applicant) SELECT id,'${p.id}' FROM o;
 ALTER POLICY internal ON cv_recruit.cards USING(false)`);
  await assert.rejects(sql(upgrade), { code: '42501' });
  assert.equal(
    await sql(
      "SELECT pg_get_expr(polqual,polrelid) FROM pg_policy WHERE polrelid='cv_recruit.cards'::regclass AND polname='internal'",
    ),
    'false',
  );
  assert.equal(
    await sql(
      'SELECT count(*) FROM cv_recruit.membership_requests WHERE expires>now()',
    ),
    '1',
  );
  assert.equal(
    await sql("SELECT to_regclass('cv_recruit.restrictions') IS NULL"),
    't',
  );
});
