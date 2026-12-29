import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, origin } from './worker.mjs';
import { fixture } from './fixture.mjs';

test('dedicated workspaces verify every visit without querying S5 publication admission', async (t) => {
  const native = await fixture(t);
  const calls = [];
  const f = await setup(t, '8,9,10,11,12,13', {
    ...native,
    wire(path, ...args) {
      calls.push(path.split('?')[0]);
      return native.wire(path, ...args);
    },
  });
  await f.open();
  for (const path of ['/login','/dashboard','/dashboard/recruitment','/dashboard/enterprise','/dashboard/management']) {
    calls.length = 0;
    const r = await f.mf.dispatchFetch(origin+path, {redirect:'manual'});
    assert.equal(r.status, path === '/login' ? 200 : 303);
    if (path !== '/login') assert.equal(r.headers.get('location'), '/login');
    await r.arrayBuffer();
    assert.equal(calls.length, 0);
  }
  const user = await f.session('visit');
  const staff = await f.session('staff');
  const {id} = await f.login('staff', false);
  await f.sql(`INSERT INTO cv_recruit.staff VALUES ('${id}', 'review', now()+interval '1 hour')`);
  const observations = [];
  for (const [client,path] of [
    [user,'/dashboard'],[user,'/dashboard/recruitment'],
    [user,'/dashboard/enterprise'],[staff,'/dashboard/management'],
    [user,'/dashboard/enterprise'],[staff,'/dashboard/management'],
  ]) {
    calls.length=0;
    const before = performance.now();
    const res = await client.visit(path);
    await res.arrayBuffer();
    assert.equal(res.status,200);
    assert.match(res.headers.get('cache-control'),/no-store/);
    const count = key => calls.filter(x => x === key).length;
    const row = {path,ms:Math.round(performance.now()-before),auth:count('/user'),
      modules:count('/rpc/ecv_recruitment_v1'),site:count('/rpc/ecv_s5_owner_v1')};
    t.diagnostic(JSON.stringify(row));
    observations.push(row);
  }
  assert.ok(observations[0].site > 0);
  for (const row of observations.slice(2)) {
    assert.equal(row.modules,1);
    assert.ok(row.auth>0);
    assert.equal(row.site,0);
  }
});

test('enterprise login keeps a single explicit language and no unrelated intent',async t=>{
 const f=await setup(t);
 for(const [query,dest] of [['?lang=en&create=classic','/login?lang=en#enterprise'],['?lang=zh','/login?lang=zh#enterprise'],['?lang=zh&lang=en','/login'],['?lang=fr','/login'],['','/login']]){
  const res=await f.mf.dispatchFetch(origin+'/dashboard/enterprise'+query,{redirect:'manual'});
  assert.equal(res.status,303);assert.equal(res.headers.get('location'),dest);
 }
});
