import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';

// Fixture only. No automatic grants in the application or production installer.
test('P39: approved organization trial is bounded, non-renewing and independent of verification', async t => {
  const f = await fixture(t);
  await f.open();
  const { sql, account, change, post } = f;
  const reviewer = await account('review');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '90 days')`);
  const { org } = await change('owner','createOrg',{name:'Trial lab'});
  const grant = async (costOK = false) => sql(`
    WITH issued AS (
      INSERT INTO cv_recruit.limits(scope,allowance,slots,expires,rev)
      SELECT 'team:'||id,20,2,now()+interval '2160 hours',1
      FROM cv_recruit.orgs WHERE id='${org}' AND state='approved' AND expires>now()
      AND NOT EXISTS(SELECT FROM cv_recruit.restrictions WHERE released IS NULL AND org=cv_recruit.orgs.id)
      AND EXISTS(SELECT FROM cv_product_private.accounts a WHERE a.uid=owner_id AND a.enabled AND NOT a.security_hold)
      AND NOT EXISTS(SELECT FROM cv_product_private.s5_suspended ss WHERE ss.owner_id=cv_recruit.orgs.owner_id)
      AND EXISTS(SELECT FROM auth.users u WHERE u.id=owner_id AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
        AND NOT u.is_anonymous AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())) AND ${costOK === true ? 'TRUE':'FALSE'}
      ON CONFLICT(scope) DO NOTHING RETURNING scope
    ) SELECT count(*) FROM issued`);
  assert.equal(await grant(true),'0');
  await change('owner','submitOrg',{org,revision:1});
  assert.equal(await grant(true),'0');
  await change('review','approve',{org,revision:2,human:true});
  assert.equal(await grant(),'0');
  assert.equal(await grant(true),'1');
  assert.equal(await grant(true),'0');
  const {id: job} = await change('owner','saveJob',{org,title:'Engineer',revision:0,spec:facts});
  const create = (status=200) => change('owner','newTask',{org,job,jobRevision:1,title:'Review',jd:'Review skills'},status);
  for (let n=0;n<3;n++) {
    const {task}=await create();
    await change('owner','activate',{org,task,revision:1,human:true},n===2?429:200);
  }
  for(let n=3;n<20;n++) await create();
  await create(429);
  assert.equal((await post('owner',{op:'usage',org})).used,20);
  await sql(`UPDATE cv_recruit.usage SET occurred=date_trunc('month',now(),'UTC')-interval '1 second' WHERE scope='team:${org}'`);
  assert.equal((await post('owner',{op:'usage',org})).used,0);
  await create();
  await sql(`UPDATE cv_recruit.limits SET expires=now()-interval '1 second' WHERE scope='team:${org}'`);
  assert.equal(await grant(true),'0');
  await create(429);
  await sql(`UPDATE cv_recruit.limits SET expires=now()+interval '1 day' WHERE scope='team:${org}';
    UPDATE cv_recruit.orgs SET expires=now()-interval '1 second' WHERE id='${org}'`);
  await create(403);
});
