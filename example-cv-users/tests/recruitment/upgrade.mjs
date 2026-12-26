import { stack } from './stack.mjs';
import { enrolled, envelope } from './native.mjs';
import { migration, prerequisite } from './fixture.mjs';
import { emptyTextContent, textCommand } from '../../lib/editor/resume-text.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

test('upgrade on a nonempty managed workspace is closed, byte-preserving, and does not enroll users', async (t) => {
  const f = await stack(t, { beforeRest: ({ sql }) => prerequisite(sql) });
  const a = await enrolled(f, 'existing'),
    b = await enrolled(f, 'other');
  const sign = async (person, op, args) =>
    f.wire(
      '/rpc/ecv_account_text_v1',
      'POST',
      await envelope(f, person, op, args),
      person.token,
    );
  const content = emptyTextContent('profile');
  content.translations.zh.name = '仅限私人草稿';
  const input = textCommand({
    siteId: a.site,
    section: 'profile',
    content,
    expectedRevision: 0,
    requestId: crypto.randomUUID(),
  });
  const saved = await sign(a, 'save_resume_text', {
    input,
    canonical: JSON.stringify(input),
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.snapshot.revision, 1);
  const read = (person) =>
    sign(person, 'read_resume_text', {
      target: a.site,
      section_key: 'profile',
    });
  const before = await read(a);
  assert.equal(before.status, 200);
  assert.equal((await read(b)).status, 403);
  const hash = () =>
    f.sql(
      "SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(r) ORDER BY owner_id,site_id,rev)::text,'UTF8')),'hex') FROM cv_product_private.revisions r",
    );
  const original = await hash();
  await f.sql(migration);
  await f.restart();
  assert.equal((await read(b)).status, 403);
  assert.deepEqual((await read(a)).body, before.body);
  assert.equal(await hash(), original);
  for (const table of [
    'drafts',
    'cards',
    'consents',
    'members',
    'staff',
    'limits',
    'intents',
    'tickets',
  ]) {
    assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.' + table), '0');
  }
  const mine = async () =>
    f.wire(
      '/rpc/ecv_recruitment_v1',
      'POST',
      await envelope(f, a, 'recruitment_v1', { op: 'self' }),
      a.token,
    );
  assert.equal((await mine()).status, 403);
  await f.sql(
    `INSERT INTO cv_recruit.cohort VALUES(8,'${a.id}');UPDATE cv_recruit.rollout SET enabled=true WHERE stage=8`,
  );
  const reviewed = await mine();
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.state, 'not_joined');
  assert.equal(reviewed.body.draft, null);
  assert.equal(reviewed.body.contact, false);
  assert.equal(reviewed.body.approved, null);
  assert.equal(await hash(), original);
});
