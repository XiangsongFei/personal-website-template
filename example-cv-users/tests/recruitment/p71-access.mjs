import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { memberAccess } from '../../scripts/recruitment/member-access.mjs';
import { parseCommand, permits } from '../../lib/recruitment/contract.ts';
import { validTaskAccess } from '../../lib/recruitment/task-access.ts';
import { facts, fixture } from './fixture.mjs';
import { setup } from './worker.mjs';

const withMemberRead = (t, site) => setup(t, undefined, site, 'member-v1');
const transition = direction => `SET ecv.member_access='isolated-${direction}';` + memberAccess(direction);
const write = (op, args) => ({ op, request: crypto.randomUUID(), ...args });
async function via(c, cmd, status = 200, headers = {}) {
  const res = await c.visit('/api/recruitment', cmd, 'POST', headers);
  const data = await res.json();
  assert.equal(res.status, status, cmd.op + ' returned ' + res.status);
  assert.match(res.headers.get('cache-control'), /no-store/);
  if (status !== 200) assert.deepEqual(data, { unavailable: true });
  return data;
}
async function createTeam(f) {
  const audit = await f.account('independent');
  await f.sql(`INSERT INTO cv_recruit.staff VALUES('${audit.id}','review',now()+interval '1 hour')`);
  const {org} = await f.change('owner','createOrg',{name:'Paper Kite'});
  await f.change('owner','submitOrg',{org,revision:1});
  await f.change('independent','approve',{org,revision:2,human:true});
  return org;
}
async function admit(f, org, client, access) {
  const {application:id}=await via(client,write('apply',{org}));
  const [{revision}]=await f.post('owner',{op:'organizations'});
  await f.change('owner','admit',{org,id,revision,access,human:true});
  const [entry] = await via(client,{op:'organizations'});
  assert.equal(entry.org,org);
  assert.equal(entry.role,access);
  assert.notEqual(entry.memberRef,id);
  return entry.memberRef;
}
const shape = ['validUntil','create','activate','prepare','execute','expired','slotsFull','contactOwner','taskLimitReached','reason'].sort();
test('P74 strict read-only member capacity contract rejects injected data', () => {
  const org=crypto.randomUUID(), cmd={op:'taskAccess',org,revision:6};
  assert.deepEqual(parseCommand(cmd),cmd);
  for(const key of ['request','role','account','allowance','page','admin','ledger'])
    assert.equal(parseCommand({...cmd,[key]:org}),null);
  for(const stage of [9,11,12,13]) {
    const enabled=[8,9,10,11,12,13].filter(n=>n!==stage);
    assert.equal(permits(enabled,'taskAccess'),false);
    assert.equal(permits(enabled,'newTask'),false);
  }
  assert.equal(permits([9,12],'stopTask'),true);
  assert.equal(permits([9,12],'cancelTask'),true);
  assert.equal(validTaskAccess({create:true}),false);
  assert.throws(()=>memberAccess('grant'));
});
test('P74 reversible router replacement is opt-in and leaves actor, ACL and business state intact', async t=>{
  const f=await fixture(t);
  const snapshot=()=>f.sql(`SELECT encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex'),
    proowner, proacl, has_schema_privilege('ecv_product_writer','cv_recruit','CREATE'),
    pg_has_role('postgres','ecv_product_writer','SET'),
    (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.oid) FROM pg_auth_members r
      WHERE member='postgres'::regrole AND roleid='ecv_product_writer'::regrole) FROM pg_proc
    WHERE oid='cv_recruit.run(jsonb)'::regprocedure`);
  const prior=await snapshot();
  await assert.rejects(f.sql(memberAccess('apply')),{code:'42501'});
  await f.sql(transition('apply'));
  const next=await snapshot();
  assert.notEqual(next,prior);
  assert.equal(next.slice(64),prior.slice(64));
  await assert.rejects(f.sql(transition('apply')),{code:'42501'});
  await f.sql(transition('revert'));
  assert.equal(await snapshot(),prior);
  await assert.rejects(f.sql(transition('revert')),{code:'42501'});
  await f.sql(transition('apply'));
  assert.equal(await snapshot(),next);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.limits'),'0');
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.receipts'),'0');
});
test('P75 signed HR and admin status is scoped, has no ledger and fails closed on revocation', async t=>{
  const f=await withMemberRead(t);
  await f.open();
  const org=await createTeam(f);
  const hr=await f.session('hr'),admin=await f.session('manager'),viewer=await f.session('viewer');
  const cmd={op:'taskAccess',org,revision:6};
  const member=await admit(f,org,hr,'hr');
  await admit(f,org,admin,'admin');
  await admit(f,org,viewer,'viewer');
  await via(hr,cmd,400);
  await f.sql(transition('apply'));
  const before=await f.sql('SELECT count(*) FROM cv_recruit.receipts');
  for (const c of [hr,admin]) {
    const data=await via(c,cmd);
    assert.deepEqual(Object.keys(data).sort(),shape);
    assert.ok(validTaskAccess(data));
    assert.equal(data.reason,'unallocated');
    assert.equal(data.create,false);
    assert.ok(data.contactOwner);
    await via(c,{op:'usage',org},403);
    await via(c,{...cmd,org:crypto.randomUUID()},403);
    await via(c,{...cmd,role:'owner'},400);
  }
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.receipts'),before);
  await via(viewer,cmd,403);
  await via(hr,cmd,403,{'X-Workspace-Draft-Scope':admin.scope});
  await f.post('owner',cmd,403);
  assert.deepEqual((await f.post('owner',{op:'usage',org})).ledger,[]);
  await f.sql(`INSERT INTO cv_recruit.limits VALUES ('team:${org}',20,2,now()+interval '1 hour',1)`);
  await via(admin,{...cmd,revision:5},409);
  const {validUntil,...ready}=await via(admin,cmd);
  assert.ok(Date.parse(validUntil)>Date.now() && Date.parse(validUntil)<=Date.now()+15000);
  assert.deepEqual(ready,{reason:'ready',create:true,activate:true,prepare:true,execute:true,
    taskLimitReached:false,slotsFull:false,contactOwner:false,expired:false});
  await f.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=10');
  const closed=await via(hr,cmd);
  assert.ok(closed.create && !closed.prepare && !closed.execute);
  await f.open();
  const [{revision}]=await f.post('owner',{op:'organizations'});
  await f.change('owner','changeRole',{org,revision,id:member,access:'viewer',human:true});
  await via(hr,cmd,403);
  await f.change('owner','disableOrg',{org,revision:revision+1,human:true});
  await via(admin,cmd,403);
});

test('P76 Worker rejects expanded, expired and inconsistent responses without leaking a ledger', async t=>{
  const native=await fixture(t);
  let override;
  const f=await withMemberRead(t,{...native,wire:async (path,...args)=>{
    const result=await native.wire(path,...args);
    if (override && path==='/rpc/ecv_recruitment_v1' && result.status===200)
      return {...result,body:{...result.body,...override}};
    return result;
  }});
  await f.sql(transition('apply'));
  await f.open();
  const org=await createTeam(f);
  const c=await f.session('reader');
  await admit(f,org,c,'admin');
  const cmd={op:'taskAccess',org,revision:4};
  await via(c,cmd);
  for (override of [{ledger:[]},{used:1},{validUntil:new Date(0).toISOString()},
      {create:true},{contactOwner:'no'},{reason:'invalid'},{validUntil:new Date(Date.now()+60000).toISOString()}]) {
    await via(c,cmd,503);
  }
  override=null;
  await f.sql("UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=13");
  await via(c,cmd,403);
  await f.open();
  const {id}=await f.login('reader',false);
  await f.sql(`INSERT INTO cv_product_private.s5_suspended(owner_id) VALUES('${id}')`);
  await via(c,cmd,403);
});

test('P77–79 isolated trial, last unit race, receipts and maintenance after expiry', async t=>{
  const f=await withMemberRead(t);
  await f.sql(transition('apply'));
  await f.open();
  const org=await createTeam(f);
  const hr=await f.session('agent'),admin=await f.session('manager');
  await admit(f,org,hr,'hr');
  await admit(f,org,admin,'admin');
  const cmd={op:'taskAccess',org,revision:5};
  const trial=readFileSync(new URL('../../supabase/candidates/management-trial/trial.sql',import.meta.url),'utf8');
  await f.sql("SET ecv.management_trial='isolated-p48';"+trial);
  const issue=()=>f.sql(`SELECT cv_management_trial.issue('${org}',true)`);
  assert.equal(await issue(),'f');
  await f.sql("UPDATE cv_management_trial.budget SET enabled=true,authorized_until=now()+interval '1 hour',max_teams=1");
  assert.equal(await issue(),'t');
  assert.equal(await issue(),'f');
  const limits=await f.post('owner',{op:'usage',org});
  assert.equal(limits.limit,20);
  assert.equal(limits.slots,2);
  assert.equal(await f.sql(`SELECT count(*) FROM cv_recruit.limits WHERE scope='team:${org}' AND expires BETWEEN now()+interval '2159 hours 59 minutes' AND now()+interval '2160 hours'`),'1');
  assert.equal(await f.sql(`SELECT count(*) FROM cv_recruit.orgs WHERE id='${org}' AND expires<=now()+interval '7 days'`),'1');
  const {id:job}=await via(hr,write('saveJob',{org,revision:0,title:'Engineer',spec:facts}));
  const newTask=()=>write('newTask',{org,job,jobRevision:1,jd:'Review skills',title:'Role review'});
  const tasks=[];
  for(let i=0;i<3;i++) tasks.push((await via(hr,newTask())).task);
  const activate=task=>write('activate',{org,task,revision:1,human:true});
  await via(hr,activate(tasks[0]));
  const results=await Promise.all(tasks.slice(1).map(task=>hr.visit('/api/recruitment',activate(task))));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,429]);
  for(const r of results) await r.arrayBuffer();
  const full=await via(admin,cmd);
  assert.equal(full.reason,'slots_full');
  assert.ok(full.create && full.prepare && !full.activate && full.slotsFull);
  // Set up only the preceding synthetic units; both competing writes use
  // the original signed endpoint, organization lock and usage log.
  await f.sql(`INSERT INTO cv_recruit.usage(scope,request,actor,action)
    SELECT 'team:${org}',gen_random_uuid(),owner_id,'newTask' FROM cv_recruit.orgs,
      generate_series(1,16) WHERE id='${org}'`);
  const last=[newTask(),newTask()];
  const requests=await Promise.all([hr.visit('/api/recruitment',last[0]),admin.visit('/api/recruitment',last[1])]);
  assert.deepEqual(requests.map(r=>r.status).sort(),[200,429]);
  const index=requests.findIndex(r=>r.status===200);
  const winner=[hr,admin][index];
  const result=await requests[index].json();
  await requests[1-index].arrayBuffer();
  assert.deepEqual(await via(winner,last[index]),result);
  assert.equal((await via(winner,{op:'receipt',request:last[index].request})).recorded,true);
  await via([hr,admin][1-index],{op:'receipt',request:last[index].request},403);
  const empty=await via(hr,cmd);
  assert.equal(empty.reason,'exhausted');
  assert.ok(!empty.create && !empty.prepare && empty.execute);
  assert.equal((await f.post('owner',{op:'usage',org})).used,20);
  await via(admin,newTask(),429);
  await f.sql(`UPDATE cv_recruit.usage SET occurred=date_trunc('month',now(),'UTC')-interval '1 second' WHERE scope='team:${org}'`);
  assert.ok((await via(admin,cmd)).create);
  await f.sql(`UPDATE cv_recruit.limits SET expires=now()-interval '1 second' WHERE scope='team:${org}'`);
  const expired=await via(hr,cmd);
  assert.ok(expired.expired && expired.contactOwner && !expired.activate && !expired.create);
  await via(hr,newTask(),429);
  await f.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=13');
  await via(hr,cmd,403);
  await via(hr,newTask(),403);
  assert.ok((await via(hr,{op:'tasks',org})).length>0);
  await via(hr,write('stopTask',{org,task:tasks[0],revision:2}));
  await via(hr,write('cancelTask',{org,task:tasks[0],revision:3,human:true}));
  await f.open();
  assert.equal(await issue(),'f');
  const receipts=await f.sql('SELECT count(*) FROM cv_recruit.receipts');
  await f.sql(transition('revert'));
  await via(hr,cmd,400);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.receipts'),receipts);
  assert.equal((await f.post('owner',{op:'usage',org})).used,0);
});

test('P79 historical task ceiling is distinct from monthly units and revoked access', async t => {
  const f = await withMemberRead(t);
  await f.sql(transition('apply'));
  await f.open();
  const org = await createTeam(f);
  const hr = await f.session('task-limit');
  const member = await admit(f, org, hr, 'hr');
  const {id: job} = await via(hr, write('saveJob', {org, title:'Developer', revision:0, spec:facts}));
  await f.sql(`INSERT INTO cv_recruit.limits VALUES ('team:${org}',20,2,now()+interval '1 day',1);
    INSERT INTO cv_recruit.tasks(org,job,job_rev,owner_id,state,title,jd)
    SELECT id,'${job}',1,owner_id,'cancelled','Historical','Review'
    FROM cv_recruit.orgs, generate_series(1,100) WHERE id='${org}'`);
  const cmd={op:'taskAccess',org,revision:4};
  const view=await via(hr,cmd);
  assert.equal(view.reason,'task_limit');
  assert.ok(view.taskLimitReached && view.activate && !view.create && !view.slotsFull);
  const request=write('newTask',{org,job,jobRevision:1,title:'Review',jd:'Check skills'});
  await via(hr,request,429);
  assert.equal((await f.post('owner',{op:'usage',org})).used,0);
  await f.change('owner','remove',{id:member,org,revision:4,human:true});
  await via(hr,cmd,403);
  await via(hr,request,403);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.tasks'),'100');
});

test('P80–85 HR evidence, one confirmation, receipt replay, refusal and renewed access checks', async t=>{
  const f=await withMemberRead(t);
  await f.sql(transition('apply'));
  await f.open();
  const org=await createTeam(f);
  const hr=await f.session('recruiter');
  const member=await admit(f,org,hr,'hr');
  await f.sql(`INSERT INTO cv_recruit.limits VALUES ('team:${org}',2,1,now()+interval '1 hour',1)`);
  const disclosed={roles:[],skills:['react'],cities:[],years:null,type:[]};
  await f.change('person','saveDraft',{revision:0,spec:facts,details:{summary:'Private marker'}});
  await f.change('person','publishCard',{revision:1,show:['skills'],preview:{...disclosed,skills:facts.skills},
    search:true,agree:true,contact:true,consentVersion:2});
  const {id:job}=await via(hr,write('saveJob',{org,title:'Developer',spec:disclosed,revision:0}));
  const matches=await via(hr,{op:'match',org,job,jobRevision:1,page:0});
  assert.equal(matches.items.length,1);
  assert.doesNotMatch(JSON.stringify(matches),/Private marker|frontend|shanghai/);
  const [person]=matches.items;
  const {task}=await via(hr,write('newTask',{org,job,jobRevision:1,title:'Review',jd:'Review with a person'}));
  await via(hr,write('activate',{org,task,revision:1,human:true}));
  const basis={org,task,id:person.id,version:person.revision,human:true};
  const approval=write('arm',{...basis,revision:2});
  const first=await via(hr,approval);
  const cmd={op:'taskAccess',org,revision:4};
  const status=await via(hr,cmd);
  assert.ok(!status.prepare && status.execute && status.slotsFull);
  assert.equal((await via(hr,approval)).ticket,first.ticket);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'),'0');
  const send=write('execute',{...basis,ticket:first.ticket,revision:first.revision});
  const [a,b]=await Promise.all([via(hr,send),via(hr,send)]);
  assert.deepEqual(a,b);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.intents'),'1');
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'),'2');
  const receipt=await via(hr,{op:'receipt',request:send.request});
  assert.equal(receipt.operation,'execute');
  assert.ok(!('ticket' in receipt) && !('intent' in receipt));
  const inbox=await f.post('person',{op:'inbox',page:0});
  assert.equal(inbox.rows.length,1);
  await f.change('person','block',{org});
  assert.equal((await f.post('person',{op:'inbox',page:0})).rows[0].state,'cancelled');
  await f.change('person','withdraw',{revision:2,agree:true});
  assert.equal((await via(hr,{op:'browse',org,page:0})).items.length,0);
  await f.change('owner','remove',{org,revision:4,id:member,human:true});
  await via(hr,send,403);
  await via(hr,{op:'receipt',request:send.request},403);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'),'2');
});

test('V75 default and installed-but-off block member reads before RPC and protect charged writes', async t=>{
  const native=await fixture(t);
  const sent=[];
  const site={...native,async wire(path,method,body,token){
    if(path==='/rpc/ecv_recruitment_v1') sent.push(JSON.parse(body.payload).args.op);
    return native.wire(path,method,body,token);
  }};
  const f=await setup(t,undefined,site);
  await f.open();
  const org=await createTeam(f);
  await f.account('hr');
  const owner=await f.session('owner',false),hr=await f.session('hr',false),admin=await f.session('admin');
  const viewer=await f.session('viewer');
  const id=await admit(f,org,hr,'hr');
  await admit(f,org,admin,'admin');
  await admit(f,org,viewer,'viewer');
  const read={op:'taskAccess',org,revision:6};
  const checkOff=async c=>{
    assert.ok(!Object.hasOwn(await via(c,{op:'modules'}),'taskAccess'));
    await via(c,read,404,{'X-Task-Access':'member-v1'});
  };
  const {id:job}=await via(owner,write('saveJob',{org,title:'Reviewer',spec:facts,revision:0}));
  const jobArgs={org,job,jobRevision:1,title:'Check',jd:'Local rules'};
  await f.sql(`INSERT INTO cv_recruit.limits VALUES('team:${org}',5,2,now()+interval '1 hour',1)`);
  for(const c of [hr,admin,viewer,owner]) await checkOff(c);
  assert.equal(sent.includes('taskAccess'),false);
  for(const c of [hr,admin,viewer]) {
    await via(c,{op:'usage',org},403);
    await via(c,write('newTask',jobArgs),403);
    await via(c,write('arm',{org,task:crypto.randomUUID(),id:crypto.randomUUID(),revision:1,version:1,human:true}),403);
  }
  assert.ok(!sent.includes('newTask') && !sent.includes('arm'));
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'),'0');
  const once=write('newTask',jobArgs);
  const made=await via(owner,once);
  assert.deepEqual(await via(owner,once),made);
  assert.equal((await via(owner,{op:'usage',org})).used,1);
  const historical=write('newTask',jobArgs);
  const {task}=await f.post('hr',historical);
  await f.change('hr','activate',{task,org,revision:1,human:true});
  assert.equal((await via(hr,{op:'receipt',request:historical.request})).recorded,true);
  await via(admin,{op:'receipt',request:historical.request},403);
  await f.sql(transition('apply'));
  for(const c of [hr,admin,viewer,owner]) await checkOff(c);
  await via(admin,write('newTask',jobArgs),403);
  assert.equal(sent.includes('taskAccess'),false);
  assert.ok((await via(hr,{op:'tasks',org})).some(row=>row.id===task));
  await via(hr,write('stopTask',{org,task,revision:2}));
  await via(hr,write('cancelTask',{org,task,revision:3,human:true}));
  const disabled=await setup(t,'8,9,10,11,12',site,'member-v1');
  const limited=await disabled.session('admin',false);
  await checkOff(limited);
  await via(limited,write('newTask',jobArgs),404);
  const typo=await setup(t,undefined,site,'true');
  await checkOff(await typo.session('viewer',false));
  assert.equal(sent.includes('taskAccess'),false);
  const enabled=await withMemberRead(t,site);
  const reader=await enabled.session('admin',false);
  assert.equal((await via(reader,{op:'modules'})).taskAccess,true);
  assert.equal((await via(reader,read)).reason,'ready');
  assert.equal(sent.filter(op=>op==='taskAccess').length,1);
  await f.change('owner','remove',{org,revision:6,id,human:true});
  await via(hr,{op:'receipt',request:historical.request},403);
  await f.sql(`UPDATE cv_recruit.orgs SET expires=now()-interval '1 second' WHERE id='${org}'`);
  await via(reader,{...read,revision:7},403);
  assert.equal(await f.sql('SELECT count(*) FROM cv_recruit.usage'),'2');
});
