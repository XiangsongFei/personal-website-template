import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { inboxRelease } from '../../scripts/recruitment/inbox-release.mjs';

test('guarded P237 install and compatibility rollback preserve the function identity and authority', async (t) => {
  const { sql } = await fixture(t);
  assert.throws(() => inboxRelease('other'), /DIRECTION/);
  const body = () => sql("select pg_get_functiondef('cv_recruit.inbox(uuid,uuid,jsonb)'::regprocedure)");
  const state = () => sql(`select json_build_array(oid,proowner,proacl,proconfig,
    pg_has_role(current_user,'ecv_product_writer','SET'),
    has_schema_privilege('ecv_product_writer','cv_recruit','CREATE'))::text
    from pg_proc where oid='cv_recruit.inbox(uuid,uuid,jsonb)'::regprocedure`);
  const initial = await state();
  const current = await body();
  const run = (op, end = 'COMMIT') => sql('BEGIN;\n' + inboxRelease(op) + end + ';');
  // The fixture strips SQL messages. Check the exact exception in PG, then
  // independently require the complete transaction to reject with that SQLSTATE.
  async function refuses(op) {
    const source = inboxRelease(op);
    const block = source.split('DO $preflight$')[1].split('END $preflight$;')[0];
    await sql(`DO $check$ BEGIN
      ${block}
      EXCEPTION WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM = 'P237 unexpected predecessor' THEN RETURN; END IF;
        RAISE;
      END;
      RAISE EXCEPTION 'missing preflight failure';
    END $check$;`);
    await assert.rejects(run(op), { code: 'P0001' });
  }
  await refuses('up');
  await run('down', 'ROLLBACK');
  assert.equal(await state(), initial);
  assert.equal(await body(), current);
  await run('down');
  assert.equal(await state(), initial);
  assert.doesNotMatch(await body(), /blockedCompanies/);
  await refuses('down');
  await run('up');
  assert.equal(await state(), initial);
  assert.equal(await body(), current);
});
