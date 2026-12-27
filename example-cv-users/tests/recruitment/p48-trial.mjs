import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import { fixture, facts } from './fixture.mjs';

// Fixture only. No automatic grants in the application or production installer.
test('P48: approved organization trial is bounded, non-renewing and independent of verification', async t => {
  const f = await fixture(t);
  await f.open();
  const { sql, account, change, post } = f;
  const reviewer = await account('review');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '90 days')`);
  const { org } = await change('owner','createOrg',{name:'Trial lab'});
  await install(sql);
  const grant = (costOK = false) => sql(
    `SELECT cv_management_trial.issue('${org}',${costOK === true ? 'true':'false'})::int`,
  );
  assert.equal(await grant(true),'0');
  await sql(openBudget);
  assert.equal(await grant(true),'0');
  await change('owner','submitOrg',{org,revision:1});
  assert.equal(await grant(true),'0');
  await change('review','approve',{org,revision:2,human:true});
  assert.equal(await grant(),'0');
  const grants = await Promise.all([grant(true),grant(true)]);
  assert.deepEqual(grants.sort(),['0','1']);
  assert.equal(await sql(`SELECT count(*) FROM cv_recruit.limits WHERE scope='team:${org}' AND allowance=20 AND slots=2 AND rev=1 AND expires BETWEEN now()+interval '2159 hours 59 minutes' AND now()+interval '2160 hours'`),'1');
  assert.equal(await grant(true),'0');
  const {id: job} = await change('owner','saveJob',{org,title:'Engineer',revision:0,spec:facts});
  const create = (status=200) => change('owner','newTask',{org,job,jobRevision:1,title:'Review',jd:'Review skills'},status);
  for (let n=0;n<3;n++) {
    const {task}=await create();
    await change('owner','activate',{org,task,revision:1,human:true},n===2?429:200);
  }
  for(let n=3;n<19;n++) await create();
  const commands=[crypto.randomUUID(),crypto.randomUUID()].map(request=>({
    op:'newTask',request,org,job,jobRevision:1,title:'Last unit',jd:'Check evidence',
  }));
  const results=await Promise.allSettled(commands.map(c=>post('owner',c)));
  const win=results.findIndex(r=>r.status==='fulfilled');
  assert.notEqual(win,-1);
  const other=results[1-win];
  assert.equal(other.status,'rejected');
  assert.equal(other.reason.actual,429);
  assert.equal((await post('owner',commands[win])).task,results[win].value.task);
  assert.equal(await sql(`SELECT count(*) FROM cv_recruit.tasks WHERE org='${org}'`),'20');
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
  const expiry=await sql(`SELECT expires FROM cv_recruit.limits WHERE scope='team:${org}'`);
  await change('owner','editOrg',{org,revision:3,name:'Trial lab renewed'});
  await change('owner','submitOrg',{org,revision:4});
  await change('review','approve',{org,revision:5,human:true});
  assert.equal(await grant(true),'0');
  assert.equal(await sql(`SELECT expires FROM cv_recruit.limits WHERE scope='team:${org}'`),expiry);
  assert.equal((await post('owner',{op:'usage',org})).used,1);
  await change('owner','disableOrg',{org,revision:6,human:true});
  await create(403);
  assert.equal(await grant(true),'0');
});

const ddl = readFileSync(new URL('../../supabase/candidates/management-trial/trial.sql',import.meta.url),'utf8');
const install = sql => sql("SET ecv.management_trial='isolated-p48';"+ddl);
const openBudget = `UPDATE cv_management_trial.budget SET enabled=true,
  authorized_until=clock_timestamp()+interval '1 hour',max_teams=1`;

test('P48: default stop, conflicts, global budget, precise revocation and grants', async t=>{
  const f=await fixture(t);
  const {sql,account,change,post}=f;
  await f.open();
  await assert.rejects(sql(ddl),{code:'42501'});
  await install(sql);
  for(const role of ['anon','authenticated','service_role','authenticator','ecv_product_request','ecv_product_writer']){
    assert.equal(await sql(`SELECT has_schema_privilege('${role}','cv_management_trial','USAGE')
      OR has_table_privilege('${role}','cv_management_trial.budget','UPDATE')
      OR has_function_privilege('${role}','cv_management_trial.issue(uuid,boolean)','EXECUTE')
      OR has_function_privilege('${role}','cv_management_trial.revoke_trial(uuid)','EXECUTE')`),'f');
  }
  const auditor=await account('audit');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${auditor.id}','review',now()+interval '1 hour')`);
  async function verify(tag){
    const {org}=await change(tag,'createOrg',{name:'Eligible team'});
    await change(tag,'submitOrg',{org,revision:1});
    await change('audit','approve',{org,revision:2,human:true});
    return org;
  }
  const a=await verify('a'),b=await verify('b');
  const issue=id=>sql(`SELECT cv_management_trial.issue('${id}',true)`);
  const revoke=id=>sql(`SELECT cv_management_trial.revoke_trial('${id}')`);
  const expiry=()=>sql(`SELECT expires FROM cv_recruit.orgs WHERE id='${a}'`);
  const initial=await expiry();
  assert.equal(await issue(a),'f');
  await sql(openBudget);
  const owner=await account('a');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${owner.id}','operations',now()+interval '1 hour')`);
  assert.equal(await issue(a),'f');
  await sql(`DELETE FROM cv_recruit.staff WHERE account='${owner.id}';
    INSERT INTO cv_product_private.s5_suspended(owner_id) VALUES('${owner.id}')`);
  assert.equal(await issue(a),'f');
  await sql(`DELETE FROM cv_product_private.s5_suspended WHERE owner_id='${owner.id}';
    UPDATE cv_management_trial.budget SET authorized_until=clock_timestamp()-interval '1 second'`);
  assert.equal(await issue(a),'f');
  await sql(openBudget);
  assert.equal(await issue(a),'t');
  assert.equal(await expiry(),initial);
  assert.equal(await issue(b),'f');
  assert.equal((await post('a',{op:'usage',org:a})).provisioned,true);
  await sql('UPDATE cv_management_trial.budget SET enabled=false,max_teams=2');
  assert.equal(await issue(b),'f');
  assert.equal(await revoke(a),'t');
  assert.equal(await revoke(a),'f');
  assert.equal((await post('a',{op:'usage',org:a})).provisioned,false);
  await sql('UPDATE cv_management_trial.budget SET enabled=true');
  assert.equal(await issue(a),'f');
  assert.equal(await issue(b),'t');
  await sql(`UPDATE cv_recruit.limits SET rev=rev+1 WHERE scope='team:${b}'`);
  await assert.rejects(revoke(b),{code:'PT409'});
  assert.equal((await post('b',{op:'usage',org:b})).provisioned,true);
});

test('P48: issue requires a live owner and stage, revocation invalidates an outstanding approval', async t=>{
  const f=await fixture(t);
  const {sql,account,change,post}=f;
  await f.open();
  await install(sql);
  await sql(openBudget);
  const reviewer=await account('trial-reviewer');
  const owner=await account('trial-owner');
  await sql(`INSERT INTO cv_recruit.staff VALUES('${reviewer.id}','review',now()+interval '1 hour')`);
  const {org}=await change('trial-owner','createOrg',{name:'Trial isolation'});
  await change('trial-owner','submitOrg',{org,revision:1});
  await change('trial-reviewer','approve',{org,revision:2,human:true});
  const issue=()=>sql(`SELECT cv_management_trial.issue('${org}',true)`);
  await sql("UPDATE cv_recruit.rollout SET enabled=false WHERE stage=12");
  assert.equal(await issue(),'f');
  await sql(`UPDATE cv_recruit.rollout SET enabled=true WHERE stage=12;
    UPDATE cv_product_private.accounts SET security_hold=true WHERE uid='${owner.id}'`);
  assert.equal(await issue(),'f');
  await sql(`UPDATE cv_product_private.accounts SET security_hold=false WHERE uid='${owner.id}'`);
  // The old session stays revoked. Use a freshly authenticated HR member.
  const person=await account('hr');
  await sql(`INSERT INTO cv_recruit.members(org,account,access) VALUES('${org}','${person.id}','hr')`);
  assert.equal(await issue(),'t');
  await change('talent','saveDraft',{revision:0,spec:facts});
  await change('talent','publishCard',{revision:1,preview:facts,show:Object.keys(facts),search:true,contact:true,agree:true,consentVersion:1});
  const {id:job}=await change('hr','saveJob',{org,title:'Trial role',revision:0,spec:facts});
  const {task}=await change('hr','newTask',{org,job,jobRevision:1,title:'Review',jd:'Check skills'});
  await change('hr','activate',{org,task,revision:1,human:true});
  const card=(await post('hr',{op:'browse',org,page:0})).items[0];
  const args={org,task,id:card.id,version:card.revision,human:true};
  const approval=await change('hr','arm',{...args,revision:2});
  assert.equal(await sql(`SELECT cv_management_trial.revoke_trial('${org}')`),'t');
  assert.equal(await sql(`SELECT expires<=clock_timestamp() FROM cv_recruit.tickets WHERE id='${approval.ticket}'`),'t');
  await change('hr','execute',{...args,ticket:approval.ticket,revision:3},429);
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.intents'),'0');
  assert.equal(await sql('SELECT count(*) FROM cv_recruit.usage'),'2');
  await change('hr','stopTask',{org,task,revision:3});
});
