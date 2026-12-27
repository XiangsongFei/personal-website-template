import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, facts } from './fixture.mjs';
import { parseCommand } from '../../lib/recruitment/contract.ts';
import { emptyTextContent, textCommand } from '../../lib/editor/resume-text.ts';
import { envelope } from './native.mjs';
const preview = { ...facts, years: null, type: [], cities: [] };
const consent = {
  op: 'publishCard',
  request: crypto.randomUUID(),
  revision: 1,
  preview,
  disclosure: { name: 'Mei', summary: 'Writing tools' },
  show: ['roles', 'skills', 'name', 'summary'],
  consentVersion: 2,
  search: true,
  agree: true,
  contact: false,
};
async function team(f) {
  const r = await f.account('reviewer');
  await f.sql(
    `INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`,
  );
  const { org } = await f.change('o', 'createOrg', { name: 'Gallery' });
  await f.change('o', 'submitOrg', { org, revision: 1 });
  await f.change('reviewer', 'approve', { org, revision: 2, human: true });
  return org;
}
async function editName(f, name, expectedRevision) {
  const a = await f.account('a'),
    content = emptyTextContent('profile');
  content.translations.zh.name = name;
  const input = textCommand({
    siteId: a.site,
    section: 'profile',
    content,
    expectedRevision,
    requestId: crypto.randomUUID(),
  });
  const signed = await envelope(f, a, 'save_resume_text', {
    input,
    canonical: JSON.stringify(input),
  });
  const r = await f.wire('/rpc/ecv_account_text_v1', 'POST', signed, a.token);
  assert.equal(r.status, 200);
}
test('extended card remains opt-in, name is required for narrative, no hidden contacts', () => {
  assert.ok(parseCommand(consent));
  for (const v of [
    'alpha@example.invalid',
    '６６６６６６６６',
    'www.example.invalid',
    '+86 138 0000 0000',
    'QQ: 33333333',
    '微信 demo',
    'https://else.invalid',
    '𝟏𝟐𝟑𝟒𝟓𝟔𝟕',
    'sample\u200Bexample',
  ]) {
    assert.equal(
      parseCommand({ ...consent, disclosure: { name: 'Mei', summary: v } }),
      null,
    );
  }
  for (const c of [
    { consentVersion: 1 },
    { disclosure: { summary: 'private' } },
    { disclosure: { name: 'Mei', summary: 'Ok', contact: 'private' } },
    {
      show: ['roles', 'skills', 'summary'],
      disclosure: { summary: 'private' },
    },
    { website: { revision: 1, url: 'https://else.invalid' } },
    { agree: false },
  ])
    assert.equal(parseCommand({ ...consent, ...c }), null);
  assert.equal(parseCommand({ op: 'source', section: 'contact' }), null);
  assert.equal(parseCommand({ op: 'source', section: 'links' }), null);
});
test('selective references are owner-only, revisions cannot expand a live projection', async (t) => {
  const f = await fixture(t);
  await f.open();
  const org = await team(f);
  await editName(f, 'Mei', 0);
  const source = { op: 'source', section: 'profile' };
  assert.deepEqual(await f.post('a', source), {
    revision: 1,
    items: [{ value: 'Mei', locale: 'zh' }],
  });
  assert.deepEqual((await f.post('o', source)).items, []);
  await f.post('a', { op: 'source', section: 'contact' }, 400);
  const details = {
    ...consent.disclosure,
    education: 'Hidden education',
    projects: 'Line editor',
    industry: ['tech'],
    languages: ['zh', 'en'],
  };
  await f.change('a', 'saveDraft', {
    revision: 0,
    spec: facts,
    details,
    sources: { profile: 1 },
  });
  assert.deepEqual((await f.post('o', { op: 'browse', org })).items, []);
  await f.post(
    'a',
    {
      ...consent,
      disclosure: { name: 'Someone else', summary: 'Writing tools' },
    },
    400,
  );
  await f.post('a', { ...consent, consentVersion: 1 }, 400);
  const chosen = {
    ...consent,
    show: [...consent.show, 'projects', 'languages'],
    disclosure: {
      ...consent.disclosure,
      projects: details.projects,
      languages: details.languages,
    },
  };
  await f.post('a', chosen);
  const list = await f.post('o', { op: 'browse', org });
  const [card] = list.items;
  assert.equal(card.disclosure.name, 'Mei');
  assert.ok(!Object.hasOwn(card.disclosure, 'projects'));
  assert.doesNotMatch(
    JSON.stringify(list),
    /Hidden education|Line editor|sources|draft|account/,
  );
  const inspect = { op: 'inspect', org, id: card.id, revision: card.revision };
  assert.deepEqual(
    (await f.post('o', inspect)).items[0].disclosure,
    chosen.disclosure,
  );
  await editName(f, 'New private name', 1);
  assert.deepEqual((await f.post('a', { op: 'self' })).changed, ['profile']);
  assert.deepEqual(
    (await f.post('o', inspect)).items[0].disclosure,
    chosen.disclosure,
  );
  await f.post(
    'a',
    { ...chosen, request: crypto.randomUUID(), revision: 2 },
    409,
  );
  assert.doesNotMatch(
    JSON.stringify(await f.post('a', { op: 'consentLog' })),
    /Mei|editor|private name/,
  );
  await f.change('a', 'saveDraft', {
    revision: 2,
    spec: facts,
    details: { name: 'Mei', summary: 'Private text alpha@example.invalid' },
  });
  await f.post(
    'a',
    {
      ...consent,
      request: crypto.randomUUID(),
      revision: 3,
      disclosure: {
        name: 'Mei',
        summary: 'Private text alpha@example.invalid',
      },
    },
    400,
  );
  await f.post('a', {
    ...consent,
    request: crypto.randomUUID(),
    revision: 3,
    show: ['roles', 'skills'],
    disclosure: {},
  });
  assert.equal((await f.post('o', inspect)).items.length, 0);
  assert.deepEqual(
    (await f.post('o', { op: 'browse', org })).items[0].disclosure,
    {},
  );
  assert.equal((await f.post('a', source)).items[0].value, 'New private name');
});
async function routeFixture(f, a) {
  const key = (randomId) => "'" + randomId + "'";
  // Minimal synthetic tables for the actual V70 route predicate. No site is published.
  const ddl = readFileSync('supabase/candidates/s5-p74/03-reader.sql', 'utf8');
  const proof = ddl.slice(
    ddl.indexOf('CREATE FUNCTION cv_s5_gate.is_current_route('),
    ddl.indexOf('GRANT EXECUTE ON FUNCTION cv_s5_gate.is_current_route('),
  );
  assert.ok(proof.includes('public-link-noindex-v1'));
  await f.sql(`CREATE SCHEMA cv_s5_gate;
 CREATE TABLE cv_product_private.s5_addresses(owner_id uuid,site_id uuid,slug text,route_state text,publication_revision bigint);
 CREATE TABLE cv_product_private.s5_policy(singleton boolean,visitor_enabled boolean,path_ready boolean);
 CREATE TABLE cv_product_private.s5_domains(owner_id uuid,site_id uuid,slug text,state text);
 CREATE TABLE cv_product_private.s5_confirmations(site_id uuid,owner_id uuid,slug text,publication_revision bigint,route_state text,version_id uuid,snapshot_id uuid,confirmation jsonb);
 CREATE TABLE cv_product_private.s5_site_stops(site_id uuid);
 ${proof}
 INSERT INTO cv_product_private.s5_policy VALUES(true,true,true);
 INSERT INTO cv_product_private.s5_domains VALUES(${key(a.id)},${key(a.site)},'orchid','reserved');
 INSERT INTO cv_product_private.s5_addresses VALUES(${key(a.id)},${key(a.site)},'orchid','reserved',1);
 INSERT INTO cv_product_private.s5_confirmations VALUES(${key(a.site)},${key(a.id)},'orchid',1,'reserved',gen_random_uuid(),gen_random_uuid(),'{"accept":true,"notice":"public-link-noindex-v1"}');`);
}
test('only a matching live S5 public route can be explicitly shown and later versions do not inherit consent', async (t) => {
  const f = await fixture(t);
  await f.open();
  const org = await team(f),
    a = await f.account('a');
  assert.equal((await f.post('a', { op: 'website' })).link, null);
  await routeFixture(f, a);
  const link = (await f.post('a', { op: 'website' })).link;
  assert.equal(link.url, 'https://sites.example-cv.com/orchid');
  assert.equal((await f.post('o', { op: 'website' })).link, null);
  await f.change('a', 'saveDraft', {
    spec: facts,
    revision: 0,
    details: consent.disclosure,
  });
  await f.post(
    'a',
    {
      ...consent,
      show: [...consent.show, 'website'],
      website: { ...link, revision: 9 },
    },
    400,
  );
  await f.post('a', {
    ...consent,
    show: [...consent.show, 'website'],
    website: link,
  });
  const view = async () =>
    (await f.post('o', { op: 'browse', org })).items[0].website;
  assert.deepEqual(await view(), link);
  await f.sql('UPDATE cv_product_private.s5_policy SET visitor_enabled=false');
  assert.equal(await view(), null);
  await f.sql(
    'UPDATE cv_product_private.s5_policy SET visitor_enabled=true;UPDATE cv_product_private.s5_addresses SET publication_revision=2;UPDATE cv_product_private.s5_confirmations SET publication_revision=2',
  );
  assert.equal((await f.post('a', { op: 'website' })).link.revision, 2);
  assert.equal(await view(), null);
});

for (const action of [
  'withdraw',
  'revokeContact',
  'preferences',
  'job',
  'bookmark',
]) {
  test(
    'a delayed detail must reject a projection superseded by ' + action,
    async (t) => {
      const f = await fixture(t);
      await f.open();
      const org = await team(f),
        a = await f.account('a');
      await routeFixture(f, a);
      const { link } = await f.post('a', { op: 'website' });
      await f.change('a', 'saveDraft', {
        spec: facts,
        revision: 0,
        details: consent.disclosure,
      });
      await f.post('a', {
        ...consent,
        contact: true,
        show: [...consent.show, 'website'],
        website: link,
      });
      const [row] = (await f.post('o', { op: 'browse', org })).items;
      assert.equal(row.contact, true);
      assert.deepEqual(row.website, link);
      const target = { org, id: row.id, revision: row.revision };
      let read = { op: 'inspect', ...target };
      if (action === 'job') {
        const { id: job } = await f.change('o', 'saveJob', {
          org,
          title: 'Analyst',
          spec: preview,
          revision: 0,
        });
        read = { op: 'match', org, job, jobRevision: 1, page: 0 };
      }
      if (action === 'bookmark') {
        await f.change('o', 'star', target);
        read = { op: 'browse', org, saved: true, page: 0 };
      }
      assert.equal((await f.post('o', read)).items.length, 1);
      const locked = async (waiting) => {
        for (let i = 0; i < 12; i++) {
          const selected = await f.sql(
            "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND classid=3303 AND objid=55 AND granted=" +
              (waiting ? 'false' : 'true'),
          );
          if (Number(selected) > 0) return;
          await new Promise((r) => setTimeout(r, 35));
        }
        assert.fail(
          waiting ? 'detail did not block on route' : 'no S5 interlock',
        );
      };
      const barrier = f.sql(
        'BEGIN;SELECT pg_advisory_xact_lock(3303,55);SELECT pg_sleep(3);COMMIT;',
      );
      await locked(false);
      const result = Promise.allSettled([f.post('o', read, 409), barrier]);
      await locked(true);
      const args =
        action === 'preferences'
          ? { revision: 0, accepting: false, badge: true }
          : action === 'withdraw'
            ? { revision: 2, agree: true }
            : { revision: 2 };
      if (action === 'job')
        await f.change('o', 'saveJob', {
          org,
          id: read.job,
          title: 'Updated',
          spec: { ...preview, years: 10 },
          revision: 1,
        });
      else if (action === 'bookmark')
        await f.change('o', 'unstar', { org, id: row.id });
      else await f.change('a', action, args);
      await locked(true);
      const [detail, released] = await result;
      if (released.status === 'rejected') throw released.reason;
      if (detail.status === 'rejected') throw detail.reason;
      assert.equal(detail.value.code, 'PT409');
      assert.doesNotMatch(
        JSON.stringify(detail.value),
        /Mei|orchid|Writing tools/,
      );
      if (action === 'job') {
        await f.post('o', read, 409);
        read = { ...read, jobRevision: 2 };
      }
      const after = await f.post('o', read);
      if (action === 'preferences') assert.equal(after.items[0].contact, false);
      else assert.equal(after.items.length, 0);
    },
  );
}
