import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, origin } from './worker.mjs';
import { facts, fixture } from './fixture.mjs';

const enterprise = '/dashboard/enterprise';
async function page(client, path, status = 200, method = 'GET') {
  const res = await client.visit(path, undefined, method);
  const text = await res.text();
  assert.equal(res.status, status, path);
  assert.match(res.headers.get('cache-control'), /no-store/);
  if (status >= 400 || method === 'HEAD') assert.equal(text.length, 0);
  return text;
}
async function api(client, cmd, status = 200, scope) {
  const r = await client.visit('/api/recruitment', cmd, 'POST',
    scope ? { 'X-Workspace-Draft-Scope': scope } : {});
  assert.equal(r.status, status, cmd.op);
  assert.match(r.headers.get('cache-control'), /no-store/);
  return r.json();
}
test('P51 signed enterprise access, stage withdrawal and role boundaries', async t => {
  const f = await setup(t);
  await f.open();
  const c = await f.session('p51');
  for (const method of ['GET','HEAD']) {
    const anon = await f.mf.dispatchFetch(origin + enterprise, { method, redirect: 'manual' });
    assert.equal(anon.status, 303);
    assert.equal(anon.headers.get('location'), '/login');
    await anon.arrayBuffer();
    await page(c, enterprise, 200, method);
  }
  for (const alias of [enterprise+'/',enterprise+'.rsc','/dashboard/Enterprise','/dashboard/%65nterprise',enterprise+'/jobs'])
    await page(c,alias,404);
  const home = await page(c, '/dashboard?personal=1');
  assert.doesNotMatch(home,/href="\/dashboard\/enterprise"/);
  assert.doesNotMatch(home,/staff-work|data-staff-panel|name="org"/);
  const hub = await page(c, enterprise+'?role=owner&duty=operations');
  // Confirm the independent enterprise shell before client-side data reads.
  assert.match(hub, /<main class="dashboard enterprise-shell">/);
  assert.match(hub, /<h1>企业工作台<\/h1>/);
  assert.doesNotMatch(hub, /href="\/dashboard\?personal=1"|切换到个人工作台/);
  assert.match(hub, /href="\/account\?workspace=enterprise&amp;lang=zh"/);
  assert.match(hub, /role="status">正在核对企业权限/);
  assert.doesNotMatch(hub, /data-team|data-ticket|data-staff-panel|dashboard-sidebar|job-home/);
  assert.doesNotMatch(hub,/staff-work|data-choice|\/dashboard\/talent|synthetic-only/);
  await page(c,'/dashboard/management?role=review',403);
  const {id} = await f.login('p51',false);
  await f.sql("UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=9");
  await page(c,enterprise,403);
  assert.doesNotMatch(await page(c,'/dashboard'),/href="\/dashboard\/enterprise"/);
  await api(c,{op:'organizations'},403);
  await f.open();
  await f.sql(`INSERT INTO cv_recruit.staff VALUES('${id}','operations',now()+interval '10 minutes')`);
  await page(c,enterprise+'?personal=1',403);
  await page(c,'/dashboard/management');
  const personal = await page(c,'/dashboard?personal=1');
  assert.doesNotMatch(personal,/href="\/dashboard\/enterprise"/);
  assert.match(personal,/href="\/dashboard\/management"/);
});
test('P51 configuration off and malformed or unavailable duties deny enterprise', async t => {
  const base = await fixture(t);
  let failure = false;
  const f = await setup(t,'8,9,10,11,12,13',{ ...base, wire:async (path,...args) => {
    if (failure && path === '/rpc/ecv_recruitment_v1') return failure === 'outage'
      ? {status:503,body:{code:'PT503'}}
      : {status:200,body:{stages:[8,9],duty:'unexpected'}};
    return base.wire(path,...args);
  }});
  await f.open();
  const c = await f.session('problem');
  for (failure of ['outage','invalid']) {
    await page(c,enterprise,503);
    assert.doesNotMatch(await page(c,'/dashboard'),/href="\/dashboard\/enterprise"/);
  }
  failure = false;
  await page(c,enterprise);
  const closed = await setup(t,'8,10,11,12,13');
  await closed.open();
  const member = await closed.session('closed-org');
  await page(member,enterprise,404);
  await api(member,{op:'organizations'},404);
});
test('P51 personal projections never include drafts, messages, blocked teams or other scopes', async t => {
  const f = await setup(t);
  await f.open();
  const c = await f.session('owner');
  const another = await f.session('other');
  const personal = () => api(c,{op:'visibility'});
  const pref = () => api(c,{op:'invitationPreference'});
  assert.deepEqual(await personal(), {state:'not_joined',saved:false,contact:false});
  await api(c,{op:'visibility',org:crypto.randomUUID()},400);
  await api(c,{op:'invitationPreference',page:0},400);
  await api(c,{op:'visibility'},403,another.scope);
  const change = (op,args) => api(c,{op,...args,request:crypto.randomUUID()});
  await change('saveDraft',{revision:0,spec:facts,details:{summary:'Private notes'}});
  assert.deepEqual(await personal(),{state:'draft',saved:true,contact:false});
  const preview={...facts,years:null,cities:[],roles:[],type:[]};
  await change('publishCard',{revision:1,preview,show:['skills'],agree:true,search:true,contact:true,consentVersion:2,disclosure:{}});
  assert.deepEqual(await personal(),{state:'active',saved:true,contact:true});
  assert.deepEqual(await pref(),{accepting:true});
  await change('preferences',{revision:0,badge:true,accepting:false});
  assert.deepEqual(await pref(),{accepting:false});
  assert.deepEqual(await api(another,{op:'visibility'}),{state:'not_joined',saved:false,contact:false});
  await change('pause',{revision:2});
  assert.deepEqual(await personal(),{state:'paused',saved:true,contact:false});
  await f.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage IN (8,10)');
  await api(c,{op:'visibility'},403);
  await api(c,{op:'invitationPreference'},403);
});
