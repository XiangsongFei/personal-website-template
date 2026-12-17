import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productText,productOrigin} from '../lib/site/product-text.ts';
import {ownerDraftTextOrigin} from '../lib/site/owner-text-contract.ts';
import {startProductTextPostgrest} from '../scripts/s36-hosted/goal-c-text-postgrest.mjs';
import {workspaceScopeHeader as scopeHeader} from '../lib/editor/introduction-dto.ts';
import {checkProductSession} from '../lib/editor/session-check.ts';
import {emptyTextContent,textCommand,textCommandDigest,resumeTextPath} from '../lib/editor/resume-text.ts';
import {TEST_PASSWORD,TEST_OTP} from './auth-fixture.mjs';
import {env,setup} from './fixtures/product-text.mjs';

test('product mode is explicit, bound to the existing account project and mutually exclusive with pilot',()=>{
  const config={...env,USERS_PRODUCT_TEXT_RPC:{fetch:async()=>Response.json({})}};
  assert.ok(productText(config));
  assert.equal(productText(env),undefined);
  for(const override of [{USERS_MODE:'staging-candidate'},{USERS_PROJECT_REF:'other'},{USERS_OWNER_TEXT_AUDIENCE:''},
    {USERS_OWNER_QUALIFICATION_HANDOFF_MODE:'owner-r3-v1'},{USERS_RESUME_TEXT_MODE:'owner-v1'},
    {USERS_CURRENT_PASSWORD_POLICY:'UNVERIFIED'},{USERS_PRODUCT_TEXT_MODE:'off'},{USERS_TEXT_RECOVERY_KEY:'x'}])
    assert.equal(productText({...config,...override}),undefined);
});

test('three normal accounts, signup confirmation, independent saves, same-SID refresh and saved preview',async t=>{
  const f=await setup(t);
  const clients=[f.client(),f.client(),f.client()];
  const third='third@example.invalid';
  assert.equal((await clients[2].visit('/api/account/register',{email:third,password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD})).status,200);
  const confirmed=await clients[2].visit('/api/account/verify-email',{email:third,token:TEST_OTP});
  assert.equal((await confirmed.json()).next,'/login');
  assert.equal(f.sites.size,0);
  for(const [index,email] of ['user-a@example.invalid','user-b@example.invalid',third].entries()){
    const c=clients[index],scope=await c.login(email);
    const dashboard=await c.visit('/dashboard');
    assert.ok((await dashboard.text()).includes('href="/dashboard/editor?preview=saved"'));
    const response=await c.visit(resumeTextPath+'/profile');
    assert.equal(response.status,200);
    const {siteId,revision}=await response.json();
    assert.equal(revision,0);
    const content=emptyTextContent('profile');
    content.translations.zh.name='作者'+index;
    content.translations.en.name='Writer '+index;
    const cmd=textCommand({siteId,section:'profile',requestId:randomUUID(),expectedRevision:0,content});
    const saved=await c.visit(resumeTextPath+'/save',cmd);
    assert.equal(saved.status,200);
    assert.deepEqual((await saved.json()).snapshot.content,content);
    assert.equal((await c.visit('/api/account/refresh',{})).status,200);
    const check=await c.check();
    assert.equal(check.headers.get(scopeHeader),scope);
    assert.equal(check.headers.get('X-Product-Text-Check'),'confirmed');
    const key={siteId,section:'profile',requestId:cmd.requestId,expectedRevision:0,digest:await textCommandDigest(cmd)};
    assert.equal((await (await c.visit(resumeTextPath+'/operation',key)).json()).state,'saved');
  }
  assert.equal(f.sites.size,3);
  assert.equal(new Set(f.sites.values()).size,3);
  assert.equal(f.calls.filter(x=>x.endsWith('prepare_private_workspace')).length,3);
  for(const [index,c] of clients.entries()){
    const preview=await c.visit(resumeTextPath+'/preview');
    assert.equal(preview.status,200);
    const {snapshot}=await preview.json();
    assert.equal(snapshot.sections.find(s=>s.section==='profile').content.translations.en.name,'Writer '+index);
    assert.equal((await c.visit(resumeTextPath+'/preview',undefined,'HEAD')).status,200);
  }
  assert.equal(f.db.writes,3);
});

test('workspace unavailable leaves account accessible; revoked product admission cannot read or save',async t=>{
  const f=await setup(t),a=f.client();
  await a.login('user-a@example.invalid');
  f.allowed.clear();
  assert.equal((await a.visit(resumeTextPath+'/profile')).status,403);
  const command=textCommand({siteId:f.sites.values().next().value,section:'profile',requestId:randomUUID(),
    expectedRevision:0,content:emptyTextContent('profile')});
  assert.equal((await a.visit(resumeTextPath+'/save',command)).status,403);
  f.fail();
  const b=f.client();
  await b.login('user-b@example.invalid','unconfirmed');
  assert.equal((await b.visit('/account')).status,200);
  const dashboard=await (await b.visit('/dashboard')).text();
  assert.ok(dashboard.includes('私人工作区尚未确认'));
  assert.ok(!dashboard.includes('href="/dashboard/editor?preview=saved"'));
  assert.equal((await b.visit('/api/account/logout',{})).status,200);
  assert.equal(f.db.writes,0);
});

test('session preflight coalesces a concurrent check and fails on a changed scope without dispatching a command',async t=>{
  const scope='a'.repeat(64);
  const calls=[];
  let match=true,status=200;
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    calls.push([path,options.method]);
    return new Response(null,{status,headers:{[scopeHeader]:match?scope:'b'.repeat(64),'X-Product-Text-Check':'confirmed'}});
  });
  assert.deepEqual(await Promise.all([checkProductSession(scope),checkProductSession(scope)]),['confirmed','confirmed']);
  match=false;
  assert.equal(await checkProductSession(scope),'changed');
  for(status of [401,409,503])assert.equal(await checkProductSession(scope),status===503?'unavailable':'changed');
  assert.deepEqual(calls,Array(5).fill(['/dashboard/editor','HEAD']));
});

test('legacy ports and staging launch inputs cannot select the product database profile',async()=>{
  assert.notEqual(productOrigin,ownerDraftTextOrigin);
  const fixed={projectRef:env.USERS_PROJECT_REF,serverVersionNum:170012,groupAccess:true,socketPath:'/run/ecv-product-api/rpc/postgrest.sock'};
  for(const patch of [{projectRef:'other'},{socketPath:'/run/ecv-phase1-api/rpc/postgrest.sock'},
    {groupAccess:false},{serverVersionNum:170011}])
    await assert.rejects(startProductTextPostgrest({...fixed,...patch}),/PRODUCT_POSTGREST_SCOPE/);
});

test('expired native session stops the editor check and prevents further RPC calls',async t=>{
  const f=await setup(t),a=f.client();
  await a.login('user-a@example.invalid');
  assert.equal((await a.check()).status,200);
  f.auth.expireSession([...f.allowed][0]);
  const before=f.calls.length;
  assert.equal((await a.check()).status,401);
  assert.equal((await a.visit(resumeTextPath+'/profile')).status,401);
  assert.equal(f.calls.length,before);
});

test('a new password login has a different workspace scope and the editor checks the current one',async t=>{
  const f=await setup(t),client=f.client();
  const initial=await client.login('user-a@example.invalid');
  assert.equal((await client.visit('/api/account/logout',{})).status,200);
  const current=await client.login('user-a@example.invalid');
  assert.notEqual(initial,current);
  assert.equal(f.sites.size,1);
  const result=await client.visit('/dashboard/editor',undefined,'HEAD',{
    [scopeHeader]:initial,'X-Product-Text-Check':'1'});
  assert.equal(result.status,409);
  assert.equal(result.headers.get('X-Product-Text-Check'),null);
  assert.equal((await client.check()).status,200);
  assert.equal(f.db.writes,0);
});

test('a still-valid password session can save after a simulated six minutes, then refresh without a new admission',async t=>{
  // Only the synthetic issuer clock advances. Native PG lifetime is a separate test.
  const present=Date.now();
  let time=present-360_000;
  const f=await setup(t,()=>time);
  const a=f.client(),scope=await a.login('user-a@example.invalid');
  time=present;
  const get=await a.visit(resumeTextPath+'/profile');
  assert.equal(get.status,200);
  const {siteId}=await get.json();
  const content=emptyTextContent('profile');
  content.translations.en.name='Test writer';
  const cmd=textCommand({siteId,section:'profile',requestId:randomUUID(),expectedRevision:0,content});
  assert.equal((await a.visit(resumeTextPath+'/save',cmd)).status,200);
  assert.equal((await a.visit('/api/account/refresh',{})).status,200);
  assert.equal((await a.check()).headers.get(scopeHeader),scope);
  assert.equal(f.calls.filter(path=>path.endsWith('prepare_private_workspace')).length,1);
  assert.deepEqual((await (await a.visit(resumeTextPath+'/profile')).json()).content,content);
  assert.equal(f.db.writes,1);
});
