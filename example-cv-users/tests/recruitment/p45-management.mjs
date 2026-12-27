import assert from 'node:assert/strict';
import test from 'node:test';
import { setup, origin } from './worker.mjs';
import { fixture } from './fixture.mjs';

const route = '/dashboard/management';
const dutyStage = { review: 9, operations: 13 };

async function visit(client, path, expected, method = 'GET') {
  const response = await client.visit(path, undefined, method);
  const body = await response.text();
  assert.equal(response.status, expected, path);
  assert.match(response.headers.get('cache-control'), /no-store/);
  if (expected === 403 || expected === 503 || method === 'HEAD') {
    assert.equal(body, '');
  }
  return { response, body };
}
async function who(f, tag, duty) {
  const client = await f.session(tag);
  const { id } = await f.login(tag, false);
  if (duty) {
    assert.ok(Object.hasOwn(dutyStage, duty));
    await f.sql(`INSERT INTO cv_recruit.staff VALUES('${id}','${duty}',clock_timestamp()+interval '20 minutes')`);
  }
  return { ...client, id };
}

test('P45 anonymous, personal and company identities cannot acquire a duty by navigation', async t => {
  const f = await setup(t);
  await f.open();
  const a = await who(f, 'personal');
  for (const method of ['GET', 'HEAD']) {
    const anon = await f.mf.dispatchFetch(origin + route, { method, redirect: 'manual' });
    assert.equal(anon.status, 303);
    assert.equal(anon.headers.get('location'), '/login');
    assert.match(anon.headers.get('cache-control'), /no-store/);
    await anon.arrayBuffer();
    await visit(a, route, 403, method);
  }
  const fake = await a.visit(route + '?duty=operations&role=review&personal=1', undefined, 'GET', {
    'X-Staff-Duty': 'operations', 'X-Workspace-Draft-Scope': 'untrusted',
  });
  assert.equal(fake.status, 403);
  assert.equal(await fake.text(), '');
  for (const alias of [route + '/', route + '.rsc', '/dashboard/%6danagement', '/dashboard/Management']) {
    await visit(a, alias, 404);
  }
  const home = await visit(a, '/dashboard?duty=review', 200);
  assert.doesNotMatch(home.body, /href="\/dashboard\/management/);
  assert.match(home.body, /href="\/dashboard\/recruitment/);
  const company = await a.visit('/api/recruitment', {
    op: 'createOrg', name: 'P45 example', request: crypto.randomUUID(),
  });
  assert.equal(company.status, 200);
  const { org } = await company.json();
  await visit(a, route, 403);
  const unverified = await a.visit('/api/recruitment', { op: 'browse', org, page: 0 });
  assert.equal(unverified.status, 403);
  await unverified.arrayBuffer();
  const staff = await who(f, 'reviewer', 'review');
  for (const [op, revision, user] of [['submitOrg', 1, a], ['approve', 2, staff]]) {
    const r = await user.visit('/api/recruitment', { op, org, revision, request: crypto.randomUUID(), ...(op==='approve'?{human:true}:{}) });
    assert.equal(r.status, 200);
    await r.arrayBuffer();
  }
  await visit(a, route, 403);
  assert.doesNotMatch((await visit(a, '/dashboard', 200)).body, /href="\/dashboard\/management/);
  await visit(a, '/dashboard/platform', 404);
});

for (const [duty, stage] of Object.entries(dutyStage)) {
  test('P45 signed landing, stage filtering, revocation, expiry and freeze: ' + duty, async t => {
    const f = await setup(t);
    const c = await who(f, 'agent-' + duty, duty);
    await visit(c, route, 403);
    await f.open();
    for (const path of ['/dashboard', '/dashboard?personal=0', '/dashboard?personal=1&personal=1']) {
      const {response} = await visit(c, path, 303);
      assert.equal(response.headers.get('location'), route);
    }
    const back = await visit(c, '/dashboard?personal=1', 200);
    assert.match(back.body, /href="\/dashboard\/management"/);
    assert.match(back.body, /href="\/dashboard\/recruitment/);
    const admin = await visit(c, route + '?duty=' + (duty === 'review' ? 'operations' : 'review'), 200);
    // vinext serializes the flight payload as an escaped JS string.
    const content = admin.body.replaceAll(String.raw`\"`, '"');
    const delivered = [...content.matchAll(/"duty":"(review|operations)"/g)].map(m => m[1]);
    assert.deepEqual([...new Set(delivered)], [duty]);
    assert.doesNotMatch(admin.body, /name="org"|data-choice=|data-show=/);
    await visit(c, route, 200, 'HEAD');
    const op = duty === 'review' ? 'reviewQueue' : 'desk';
    const other = duty === 'review' ? 'desk' : 'reviewQueue';
    for (const [command, status] of [[op,200], [other,403]]) {
      const r = await c.visit('/api/recruitment', {op:command});
      assert.equal(r.status,status);
      assert.match(r.headers.get('cache-control'), /no-store/);
      await r.arrayBuffer();
    }
    await f.sql('UPDATE cv_recruit.rollout SET enabled=false WHERE stage='+stage);
    await visit(c, route, 403);
    const mod = await c.visit('/api/recruitment', {op:'modules'});
    assert.equal((await mod.json()).duty,null);
    await f.sql(`UPDATE cv_recruit.rollout SET enabled=true WHERE stage=${stage};
      UPDATE cv_recruit.staff SET expires=clock_timestamp()-interval '1 second' WHERE account='${c.id}'`);
    await visit(c, route, 403);
    assert.doesNotMatch((await visit(c,'/dashboard',200)).body,/href="\/dashboard\/management"/);
    await f.sql(`UPDATE cv_recruit.staff SET expires=now()+interval '1 hour' WHERE account='${c.id}'`);
    await visit(c,route,200);
    await f.sql(`DELETE FROM cv_recruit.staff WHERE account='${c.id}'`);
    await visit(c,route,403);
    await f.sql(`INSERT INTO cv_recruit.staff VALUES('${c.id}','${duty}',now()+interval '1 hour');
      UPDATE cv_product_private.accounts SET security_hold=true WHERE uid='${c.id}'`);
    await visit(c,route,403);
  });
}
test('P45 role lookup outage denies management and retains the personal dashboard',async t=>{
  const base=await fixture(t);
  let offline=false;
  const f=await setup(t,'8,9,10,11,12,13',{...base,wire:async (path,...args)=>{
    if(offline && path==='/rpc/ecv_recruitment_v1')return {status:503,body:{code:'PT503'}};
    return base.wire(path,...args);
  }});
  await f.open();
  const c=await who(f,'interrupted','review');
  await visit(c,route,200);
  offline=true;
  await visit(c,route,503);
  const home=await visit(c,'/dashboard',200);
  assert.doesNotMatch(home.body,/href="\/dashboard\/management/);
  offline=false;
  await visit(c,route,200);
});

test('P45 Worker configuration cannot be opened by a database duty alone', async t => {
  const f = await setup(t, '8,9,10,11,12');
  await f.open();
  const c = await who(f, 'stage-bound', 'operations');
  await visit(c,route,403);
  const modules = await c.visit('/api/recruitment',{op:'modules'});
  assert.equal(modules.status,200);
  const data=await modules.json();
  assert.equal(data.duty,null);
  assert.equal(data.stages.includes(13),false);
  const desk=await c.visit('/api/recruitment',{op:'desk'});
  assert.equal(desk.status,404);
  await desk.arrayBuffer();
  assert.doesNotMatch((await visit(c,'/dashboard',200)).body,/href="\/dashboard\/management/);
});

test('P45 rejects malformed permissions, cross-session scope and a suspended workspace', async t => {
  const base=await fixture(t);
  let damaged=false;
  const f=await setup(t,'8,9,10,11,12,13',{...base,wire:async (path,...args)=>{
    const result=await base.wire(path,...args);
    if(damaged && path==='/rpc/ecv_recruitment_v1' && result.status===200){
      return {...result,body:{...result.body,stages:[9,9]}};
    }
    return result;
  }});
  await f.open();
  const reviewer=await who(f,'integrity-review','review');
  const another=await who(f,'integrity-person');
  const request=await reviewer.visit('/api/recruitment',{op:'reviewQueue'},'POST',{
    'X-Workspace-Draft-Scope':another.scope,
  });
  assert.equal(request.status,403);
  await request.arrayBuffer();
  damaged=true;
  await visit(reviewer,route,503);
  const invalid=await reviewer.visit('/api/recruitment',{op:'modules'});
  assert.equal(invalid.status,503);
  assert.deepEqual(await invalid.json(),{unavailable:true});
  damaged=false;
  await visit(reviewer,route,200);
  await f.sql(`INSERT INTO cv_product_private.s5_suspended(owner_id) VALUES('${reviewer.id}')`);
  await visit(reviewer,route,403);
  assert.doesNotMatch((await visit(reviewer,'/dashboard?personal=1',200)).body,/href="\/dashboard\/management/);
});
