import test from 'node:test';
import assert from 'node:assert/strict';
import { stack } from './stack.mjs';
import { enrolled, envelope } from './native.mjs';
import { prerequisite, migration, facts, fixture } from './fixture.mjs';
import { shutdown } from '../../scripts/recruitment/install.mjs';

test('transaction rollback, repeat admission, owner scope, no direct grants and default closure', async (t) => {
  const f = await stack(t, {
    beforeRest: async ({ sql }) => {
      await prerequisite(sql);
      await assert.rejects(
        sql(
          migration.replace(
            "SET ecv.recruit_install='v70-closed-v1'",
            "SET ecv.recruit_install='other'",
          ),
        ),
        { code: '42501' },
      );
      await assert.rejects(
        sql(migration.replace('COMMIT;', 'SELECT 1/0; COMMIT;')),
        { code: '22012' },
      );
      assert.equal(
        await sql("SELECT to_regnamespace('cv_recruit') IS NULL"),
        't',
      );
      await sql(migration);
      await assert.rejects(sql(migration), { code: '42501' });
      assert.equal(
        await sql(
          'SELECT count(*) FROM cv_recruit.rollout WHERE enabled OR everyone',
        ),
        '0',
      );
      assert.equal(
        await sql(
          "SELECT count(*) FROM pg_class WHERE relnamespace='cv_recruit'::regnamespace AND relkind='r' AND (NOT relrowsecurity OR NOT relforcerowsecurity)",
        ),
        '0',
      );
      for (const role of [
        'anon',
        'authenticated',
        'authenticator',
        'service_role',
      ]) {
        assert.equal(
          await sql(
            "SELECT count(*) FROM pg_class WHERE relnamespace='cv_recruit'::regnamespace AND relkind='r' AND has_table_privilege('" +
              role +
              "',oid,'SELECT,INSERT,UPDATE,DELETE')",
          ),
          '0',
        );
        assert.equal(
          await sql(
            "SELECT has_function_privilege('" +
              role +
              "','cv_recruit.run(jsonb)','EXECUTE')",
          ),
          'f',
        );
      }
    },
  });
  const a = await enrolled(f, 'guard-a'),
    b = await enrolled(f, 'guard-b');
  await f.sql(
    `UPDATE cv_recruit.rollout SET enabled=true WHERE stage=8;INSERT INTO cv_recruit.cohort VALUES(8,'${a.id}')`,
  );
  const call = (u, p) => f.wire('/rpc/ecv_recruitment_v1', 'POST', p, u.token);
  const payload = await envelope(f, a, 'recruitment_v1', { op: 'self' });
  assert.equal((await call(b, payload)).status, 403);
  assert.equal(
    (await call(b, await envelope(f, b, 'recruitment_v1', { op: 'self' })))
      .status,
    403,
  );
  assert.equal((await call(a, payload)).status, 200);
  assert.equal((await call(a, payload)).status, 403);
  assert.equal(
    (await call(a, await envelope(f, a, 'get_my_site'))).status,
    403,
  );
  assert.equal(
    (await f.wire('/rest/drafts', 'GET', null, a.token)).status,
    404,
  );
  assert.equal(
    (await f.wire('/rpc/ecv_recruitment_v1', 'POST', payload)).status,
    401,
  );
  await f.sql(
    `INSERT INTO cv_product_private.s5_suspended(owner_id) VALUES('${a.id}')`,
  );
  assert.equal(
    (await call(a, await envelope(f, a, 'recruitment_v1', { op: 'self' })))
      .status,
    403,
  );
});
test('shutdown leaves dated consent and private workspace intact and does not disable account RPC', async (t) => {
  const f = await fixture(t);
  await f.open();
  const a = await f.account('shutdown');
  await f.change('shutdown', 'saveDraft', { revision: 0, spec: facts });
  await f.change('shutdown', 'publishCard', {
    revision: 1,
    consentVersion: 1,
    search: true,
    agree: true,
    contact: false,
    show: ['skills', 'type', 'roles', 'cities', 'years'],
    preview: facts,
  });
  await assert.rejects(f.sql(shutdown()), { code: '42501' });
  await f.sql("SET ecv.recruit_stop='v70-stop';" + shutdown());
  await f.post('shutdown', { op: 'self' }, 403);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.consents'), '1');
  assert.equal(
    await f.sql('SELECT count(*) FROM cv_recruit.rollout WHERE enabled'),
    '0',
  );
  const response = await f.wire(
    '/rpc/ecv_account_text_v1',
    'POST',
    await envelope(f, a, 'get_my_site'),
    a.token,
  );
  assert.equal(response.status, 200);
  assert.equal(response.body.site.id, a.site);
  await f.restart();
  await f.post('shutdown', { op: 'self' }, 403);
});

test('missing reviewed revocation support cannot be overridden by rollout switches', async (t) => {
  const { baseMigration, reviewedEvents } = await import('./fixture.mjs');
  const f = await stack(t, {
    beforeRest: async ({ sql }) => {
      await prerequisite(sql);
      await sql(baseMigration);
    },
  });
  const a = await enrolled(f, 'hook-check');
  const submit = async () =>
    f.wire(
      '/rpc/ecv_recruitment_v1',
      'POST',
      await envelope(f, a, 'recruitment_v1', { op: 'self' }),
      a.token,
    );
  await f.sql('UPDATE cv_recruit.rollout SET enabled=true,everyone=true');
  assert.equal((await submit()).status, 403);
  await assert.rejects(f.sql(reviewedEvents), { code: '42501' });
  await f.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false');
  await assert.rejects(
    f.sql(reviewedEvents.replace('reviewed-v1', 'unapproved')),
    { code: '42501' },
  );
  await f.sql(reviewedEvents);
  await f.sql('UPDATE cv_recruit.rollout SET enabled=true,everyone=true');
  assert.equal((await submit()).status, 200);
  assert.equal(
    await f.sql(
      "SELECT has_function_privilege('authenticated','cv_recruit.retire_pending()','EXECUTE')",
    ),
    'f',
  );
  assert.equal(
    await f.sql(
      "SELECT count(*) FROM pg_trigger t WHERE tgrelid='auth.users'::regclass AND tgname='ecv_owner_credential_changed' AND tgenabled='O'",
    ),
    '1',
  );
});
