import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { stack } from '../../tests/recruitment/stack.mjs';
import { enrolled, envelope } from '../../tests/recruitment/native.mjs';
import { migration, facts } from '../../tests/recruitment/fixture.mjs';
import { localSignedReader } from '../../tests/fixtures/s5-p74-reader.mjs';
import { projection } from '../../tests/fixtures/s5-visitor.mjs';
import { TARGET } from '../../lib/config.ts';
import { emptyTextContent, textCommand } from '../../lib/editor/resume-text.ts';
import { renderAdminAi } from '../s36-hosted/render-admin-ai.mjs';
import { renderAlpha05DispatchReview } from '../s36-hosted/render-alpha05-dispatch-review.mjs';
import { productionInstall } from '../s5/production-install.mjs';
import { generalInstall, privateControl } from '../s5/general-install.mjs';
import { p74Install, p74Control } from '../s5/p74-install.mjs';
import { p75Install, p75Control } from '../s5/p75-install.mjs';
import { p76Install, p76Control } from '../s5/p76-install.mjs';
import { shutdown } from './install.mjs';

const read = (name) =>
  readFileSync('supabase/candidates/' + name + '.sql', 'utf8');
async function setup(t) {
  let readSite;
  const server = await stack(t, {
    beforeRest: async ({ sql }) => {
      const settings = { projectRef: TARGET, serverVersionNum: 170012 };
      async function execute(step, ddl) {
        console.log('local stage', step);
        await sql(ddl);
      }
      await execute('offline meter definitions', renderAdminAi(settings).sql);
      const review = renderAlpha05DispatchReview(settings);
      // Only the closed V41 marker is needed here. There is no storage binding.
      await execute(
        'history and local predecessor',
        `BEGIN;
   CREATE SCHEMA cv_v41_files;
   CREATE TABLE cv_v41_files.runtime(singleton boolean PRIMARY KEY,enabled boolean NOT NULL);
   INSERT INTO cv_v41_files.runtime VALUES(true,false);
   GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
   GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
   SET LOCAL ROLE ecv_product_writer;
   ${read('admin-history/history')}
   REVOKE ALL ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) TO ecv_product_request;
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;
   GRANT CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
   SET LOCAL ROLE ecv_product_request;
   ${review.after};
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;
   REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
   UPDATE cv_product_private.ai_runtime SET enabled=true,day_limit_nanos=90000000,month_limit_nanos=90000000;
   COMMIT;`,
      );
      const pin = (name) =>
        sql(
          `SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='${name}'::regprocedure`,
        );
      const actorHash = await pin('cv_product_private.actor(boolean)'),
        dispatchHash = await pin('cv_product_gate.dispatch(text,text)');
      await execute('private', productionInstall({ actorHash, dispatchHash }));
      await execute('workspace', generalInstall(actorHash));
      await execute('private control', privateControl('enable-private'));
      await execute('projection', projection);
      await execute('signed publication', p74Install(actorHash));
      console.log('isolated reader');
      readSite = (await localSignedReader(t, { sql })).read;
      for (const action of ['visitor-on', 'publish-on', 'path-on'])
        await execute(action, p74Control(action));
      await execute('address', p75Install(actorHash));
      await execute('rename', p75Control('on'));
      await execute('publication history', p76Install(actorHash));
      await execute('history controlled', p76Control(true));
      await execute('recruitment closed', migration);
      assert.equal(await pin('cv_product_private.actor(boolean)'), actorHash);
      assert.equal(
        await pin('cv_product_gate.dispatch(text,text)'),
        dispatchHash,
      );
    },
  });
  return { ...server, readSite };
}
test('private workspace and signed publication with the recruitment extension installed but closed', async (t) => {
  const f = await setup(t);
  const a = await enrolled(f, 'native-a');
  const r = await f.wire(
    '/rpc/ecv_recruitment_v1',
    'POST',
    await envelope(f, a, 'recruitment_v1', { op: 'self' }),
    a.token,
  );
  assert.equal(r.status, 403);
});

test(
  'native sessions and signed address, publication, private history and proposal scopes survive independent shutdown',
  { timeout: 160000 },
  async (t) => {
    const f = await setup(t);
    const a = await enrolled(f, 'candidate'),
      b = await enrolled(f, 'business'),
      r = await enrolled(f, 'review');
    const call = async (who, op, args, expected = 200) => {
      const rpc =
        op === 's5_release'
          ? 'ecv_s5_owner_v1'
          : op === 'recruitment_v1'
            ? 'ecv_recruitment_v1'
            : 'ecv_account_text_v1';
      const response = await f.wire(
        '/rpc/' + rpc,
        'POST',
        await envelope(f, who, op, args),
        who.token,
      );
      assert.equal(
        response.status,
        expected,
        op +
          ' ' +
          (args.op ?? args.view_key ?? '') +
          ' ' +
          response.status +
          ' ' +
          response.body?.code,
      );
      return response.body;
    };
    const release = (view_key, command = null, user = a, status = 200) =>
      call(user, 's5_release', { target: a.site, view_key, command }, status);
    const post = (user, op, attrs = {}, status = 200) =>
      call(user, 'recruitment_v1', { op, ...attrs }, status);
    const change = (user, op, attrs = {}) =>
      post(user, op, { request: randomUUID(), ...attrs });
    const save = async (expectedRevision, name) => {
      const content = emptyTextContent('profile');
      content.translations.zh.name = name;
      content.translations.en.name = 'Offline example';
      const input = textCommand({
        siteId: a.site,
        section: 'profile',
        requestId: randomUUID(),
        expectedRevision,
        content,
      });
      const out = await call(a, 'save_resume_text', {
        input,
        canonical: JSON.stringify(input),
      });
      assert.equal(out.snapshot.revision, expectedRevision + 1);
    };
    const pointer = async (slug, revision) => {
      const data = await release('source');
      const basis = {
        introduction: data.introduction.draft_revision,
        sections: Object.fromEntries(
          data.sections.map((v) => [v.section, v.revision]),
        ),
      };
      const prepared = await release('review', {
        purpose: 'public-link-noindex-v1',
        slug,
        revision,
        basis,
        contact: false,
        email: false,
        links: false,
      });
      assert.equal(prepared.routeState, 'reserved');
      const cmd = {
        action: 'publish',
        requestId: randomUUID(),
        sourceVersionId: prepared.versionId,
        publicationRevision: revision,
        confirmation: {
          version: prepared.versionId,
          accept: true,
          languages: ['zh', 'en'],
          contact: false,
          email: false,
          links: false,
          notice: 'public-link-noindex-v1',
          slug,
          routeState: 'reserved',
        },
      };
      const receipt = await release('submit', cmd);
      assert.equal(receipt.receipt.pointer.revision, revision + 1);
      assert.deepEqual(await release('receipt', cmd), receipt);
    };
    const old = () =>
      call(a, 'private_text_history', {
        target: a.site,
        section: 'profile',
        operation: 'list',
      });
    const log = () =>
      release('history-list', { tab: 'activity', before: null });
    const meter = () =>
      call(a, 'owner_ai_admission', {
        action: 'resolve',
        args: { requestId: randomUUID(), fingerprint: 'a'.repeat(64) },
      });
    const origin = 'https://sites.example-cv.com/';
    const site = (slug) => f.readSite(slug, origin + slug);
    await save(0, 'First publication');
    await release('reserve', { slug: 'orchid' });
    await pointer('orchid', 0);
    const original = await site('orchid');
    assert.equal(original.publicationRevision, 1);
    assert.equal((await old()).items.length, 1);
    assert.equal((await log()).items.length, 1);
    assert.equal((await meter()).state, 'unknown');
    await release('details', null, b, 403);
    await post(a, 'self', {}, 403);
    await f.sql(`UPDATE cv_recruit.rollout SET enabled=true,everyone=true;
 INSERT INTO cv_recruit.staff VALUES('${r.id}','review',clock_timestamp()+interval '1 hour')`);
    assert.equal((await post(a, 'self')).state, 'not_joined');
    const { org } = await change(b, 'createOrg', { name: 'Isolated business' });
    await change(b, 'submitOrg', { org, revision: 1 });
    await change(r, 'approve', { org, revision: 2, human: true });
    const list = () => post(b, 'browse', { org, page: 0 });
    assert.equal((await list()).items.length, 0);
    const details = {
      name: 'Candidate only',
      summary: 'Independent projection',
    };
    await change(a, 'saveDraft', { revision: 0, spec: facts, details });
    const publish = async (revision) => {
      const { link } = await post(a, 'website');
      assert.ok(link);
      await change(a, 'publishCard', {
        revision,
        show: [...Object.keys(facts), 'name', 'summary', 'website'],
        search: true,
        contact: false,
        agree: true,
        consentVersion: 2,
        preview: facts,
        disclosure: details,
        website: link,
      });
      return link;
    };
    const link = await publish(1);
    assert.deepEqual((await list()).items[0].website, link);
    assert.deepEqual(await site('orchid'), original);
    await save(1, 'Private update');
    assert.equal((await old()).items.length, 2);
    assert.deepEqual(await site('orchid'), original);
    assert.doesNotMatch(
      JSON.stringify(await list()),
      /Private update|First publication/,
    );
    await pointer('orchid', 1);
    assert.equal((await site('orchid')).publicationRevision, 2);
    assert.equal((await list()).items[0].website, null);
    const agreed = await publish(2);
    assert.equal(agreed.revision, 2);
    const live = await site('orchid');
    await release('rename', {
      oldSlug: 'orchid',
      slug: 'blue-orchid',
      oldState: 'reserved',
      publicationRevision: 2,
      snapshotId: live.snapshotId,
      requestId: randomUUID(),
      accept: true,
    });
    await assert.rejects(site('orchid'), { code: 'PT404' });
    const renamed = await site('blue-orchid');
    assert.equal((await list()).items[0].website, null);
    const updated = await publish(3);
    assert.equal(updated.url, origin + 'blue-orchid');
    assert.deepEqual((await list()).items[0].website, updated);
    await change(a, 'withdraw', { revision: 4, agree: true });
    assert.equal((await list()).items.length, 0);
    assert.deepEqual(await site('blue-orchid'), renamed);
    const history = await log(),
      personal = await old();
    await f.sql("SET ecv.recruit_stop='v70-stop';" + shutdown());
    await f.restart();
    await post(a, 'self', {}, 403);
    assert.deepEqual(await site('blue-orchid'), renamed);
    assert.deepEqual(await log(), history);
    assert.deepEqual(await old(), personal);
    assert.equal((await meter()).state, 'unknown');
    assert.equal(
      await f.sql('SELECT count(*) FROM cv_product_private.ai_receipts'),
      '0',
    );
    assert.equal(await f.sql('SELECT enabled FROM cv_v41_files.runtime'), 'f');
    await release('submit', {
      action: 'withdraw',
      requestId: randomUUID(),
      sourceVersionId: null,
      publicationRevision: renamed.publicationRevision,
    });
    await assert.rejects(site('blue-orchid'), { code: 'PT404' });
    assert.equal((await log()).items.length, history.items.length + 1);
  },
);

test(
  'one production-shaped Worker keeps signed self-publishing and recruitment available to the same workspace',
  { timeout: 120000 },
  async (t) => {
    const f = await setup(t);
    const { setup: attach } =
      await import('../../tests/recruitment/worker.mjs');
    const worker = await attach(t, '8,9,10,11,12,13', f);
    const { visit } = await worker.session('combined-user');
    async function publication() {
      const response = await visit('/api/sites/publication/releases');
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.revision, 0);
      assert.equal(body.verifiedOrigin, null);
      return body;
    }
    const before = await publication();
    const self = () => visit('/api/recruitment', { op: 'self' });
    assert.equal((await self()).status, 403);
    await f.sql('UPDATE cv_recruit.rollout SET enabled=true,everyone=true');
    assert.equal((await (await self()).json()).state, 'not_joined');
    const dashboard = await visit('/dashboard');
    assert.equal(dashboard.status, 200);
    const markup = await dashboard.text();
    assert.match(markup, /href="\/dashboard\/recruitment"/);
    assert.doesNotMatch(markup, /href="\/dashboard\/(?:files|shares)"/);
    const draft = await visit('/api/recruitment', {
      op: 'saveDraft',
      revision: 0,
      spec: facts,
      request: randomUUID(),
    });
    assert.equal(draft.status, 200);
    assert.equal((await (await self()).json()).state, 'draft');
    assert.deepEqual(await publication(), before);
    for (const action of [
      '/api/resume-shares',
      '/dashboard/shares',
      '/api/files',
      '/dashboard/files',
    ]) {
      const result = await visit(action);
      assert.equal(result.status, 404, action);
      await result.arrayBuffer();
    }
    await f.sql("SET ecv.recruit_stop='v70-stop';" + shutdown());
    assert.equal((await self()).status, 403);
    assert.deepEqual(await publication(), before);
    const logout = await visit('/api/account/logout', {});
    assert.equal(logout.status, 200);
  },
);
