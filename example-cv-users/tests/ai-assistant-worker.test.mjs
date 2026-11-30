import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {workspaceScopeHeader as scopeKey} from '../lib/editor/introduction-dto.ts';
import {aiFingerprint} from '../lib/ai/fingerprint.ts';
import {exampleInput} from '../lib/ai/mock.ts';
import {aiFixture} from './fixtures/ai-assistant.mjs';
import {TEST_PASSWORD} from './auth-fixture.mjs';

const localOrigin='https://localhost:8795';
const productionOrigin='https://admin.example-cv.com';
const cookieFrom=response=>response.headers.getSetCookie().map(cookie=>cookie.split(';')[0]).join('; ');
async function login(app,user,origin=localOrigin){
  const response=await app.mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200,await response.clone().text());
  const cookie=cookieFrom(response);
  const page=await app.mf.dispatchFetch(origin+'/dashboard/ai',{method:'HEAD',headers:{Cookie:cookie},redirect:'manual'});
  assert.equal(page.status,200);
  const scope=page.headers.get(scopeKey);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}
function post(app,actor,input,{path='',headers={},origin=localOrigin}={}){
  return app.mf.dispatchFetch(origin+'/api/ai/suggest'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
    ...(actor?{Cookie:actor.cookie,[scopeKey]:actor.scope}:{}),...headers},body:JSON.stringify(input)});
}
const fixture=(binding=null)=>({...exampleInput('translate','projects','zh'),binding,requestId:randomUUID()});

test('production AI workspace requires sign-in and closes API even with mock bindings present',async t=>{
  const app=await aiFixture({production:true,origin:productionOrigin});t.after(()=>app.mf.dispose());
  const guest=await app.mf.dispatchFetch(productionOrigin+'/dashboard/ai',{redirect:'manual'});
  assert.equal(guest.status,303);
  const actor=await login(app,'a',productionOrigin),response=await post(app,actor,fixture(),{origin:productionOrigin});
  assert.equal(response.status,404);
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  assert.equal(app.events.length,0);
});

test('isolated Worker enforces authenticity, request schema, scope, site, record and current revision before issuing suggestions',async t=>{
  const app=await aiFixture();t.after(()=>app.mf.dispose());
  const alice=await login(app,'a'),bob=await login(app,'b');
  const site=app.sites.get(app.auth.ids.A);
  const request=fixture({field:'description',siteId:site.id,section:'projects',recordId:site.record,revision:1});
  for(const [actor,input,headers] of [
    [null,request,{}],[alice,request,{Origin:'https://unknown.example.invalid'}],[alice,request,{[scopeKey]:bob.scope}],
    [alice,{...request,mode:'response-agent'},{}],
  ])assert.ok([400,401,403,409].includes((await post(app,actor,input,{headers})).status));
  assert.equal(app.events.length,0);
  assert.equal((await post(app,bob,request)).status,403);
  assert.equal((await post(app,alice,{...request,binding:{...request.binding,recordId:randomUUID()}})).status,403);
  assert.equal((await post(app,alice,{...request,binding:{...request.binding,revision:0}})).status,409);
  assert.equal(app.receipts.size,0);
  const result=await post(app,alice,request);
  assert.equal(result.status,200,await result.clone().text());
  assert.match(result.headers.get('Cache-Control'),/private, no-store/);
  assert.equal(result.headers.get(scopeKey),alice.scope);
  const output=await result.json();
  assert.equal(output.requestId,request.requestId);
  assert.equal(output.synthetic,true);
  assert.equal(output.model,'mock-s412-v1');
  const receipt={requestId:request.requestId,fingerprint:await aiFingerprint(request)};
  assert.equal((await post(app,bob,request)).status,403);
  assert.equal((await post(app,alice,request)).status,409);
  assert.deepEqual(await (await post(app,alice,receipt,{path:'/receipt'})).json(),{requestId:request.requestId,state:'complete'});
  assert.equal(app.events.filter(event=>event.action==='finish').length,1);
  for(const [setting,value,expected] of [['revoked',true,403],['eligible',false,403],['quota',true,429],['closed',true,404]]){
    const old=app.controls[setting];app.controls[setting]=value;
    assert.equal((await post(app,alice,fixture())).status,expected);
    app.controls[setting]=old;
  }
  const logout=await app.mf.dispatchFetch(localOrigin+'/api/account/logout',{method:'POST',headers:{Origin:localOrigin,Cookie:alice.cookie,'Content-Type':'application/json'},body:'{}'});
  assert.equal(logout.status,200);
  assert.ok([401,403].includes((await post(app,alice,fixture())).status));
  assert.equal(app.receipts.size,1);
});

test('expired sessions and unverified accounts cannot reach the admission transport',async t=>{
  let stamp=Date.now();
  const app=await aiFixture({now:()=>stamp,sessionLifetime:1_000});
  t.after(()=>app.mf.dispose());
  const alice=await login(app,'a');
  stamp+=2_000;
  const expired=await post(app,alice,fixture());
  assert.ok([401,403].includes(expired.status));
  const signup=await app.mf.dispatchFetch(localOrigin+'/api/account/register',{method:'POST',
    headers:{Origin:localOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'unverified@example.invalid',password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD})});
  assert.equal(signup.status,200);
  const unverified=await app.mf.dispatchFetch(localOrigin+'/api/account/login',{method:'POST',
    headers:{Origin:localOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'unverified@example.invalid',password:TEST_PASSWORD})});
  assert.ok([400,403].includes(unverified.status));
  assert.equal(cookieFrom(unverified).includes('__Host-ecv-users-session='),false);
  assert.equal(app.events.length,0);
});

test('inline project title uses the existing Worker admission and deducts one original-key reservation',async t=>{
  const app=await aiFixture();t.after(()=>app.mf.dispose());
  const actor=await login(app,'a');
  const site=app.sites.get(app.auth.ids.A);
  const binding={field:'title',siteId:site.id,section:'projects',recordId:site.record,revision:1};
  const request={...fixture(binding),text:'社区地图',targetDigest:'a'.repeat(64)};
  const first=await post(app,actor,request);
  assert.equal(first.status,200);
  const result=await first.json();
  assert.equal(result.promptVersion,'translate-title-v2');
  assert.equal(result.data.suggestion,'Community Map');
  assert.equal((await post(app,actor,{...request,targetDigest:'b'.repeat(64)})).status,409);
  const second=await post(app,actor,request);
  assert.equal(second.status,409);
  assert.equal(app.events.filter(row=>row.action==='finish').length,1);
  assert.doesNotMatch(JSON.stringify([...app.receipts.values()]),/社区地图|Community Map/);
});

test('an aged reservation rejects late finish and stops blocking a new key at the same site',async t=>{
  const app=await aiFixture();
  t.after(()=>app.mf.dispose());
  const actor=await login(app,'a');
  const original=fixture();
  const arrived=Promise.withResolvers(), release=Promise.withResolvers();
  app.controls.holdFinish=requestId=>{
    assert.equal(requestId,original.requestId);
    arrived.resolve();
    return release.promise;
  };
  const outstanding=post(app,actor,original);
  try{
    await Promise.race([arrived.promise,outstanding.then(()=>assert.fail('original finished before the hold'))]);
    app.controls.holdFinish=null;
    app.controls.agedRequests.add(original.requestId);
    const receipt={requestId:original.requestId,fingerprint:await aiFingerprint(original)};
    const checked=await post(app,actor,receipt,{path:'/receipt'});
    assert.deepEqual([checked.status,(await checked.json()).state],[200,'unknown']);
    assert.equal((await post(app,actor,fixture())).status,200);
  }finally{release.resolve();}
  const late=await outstanding;
  assert.deepEqual([late.status,(await late.json()).state],[503,'unknown']);
  const reservations=[...app.receipts.values()];
  assert.deepEqual(reservations.map(({state,units})=>[state,units]),[['pending',31500],['complete',0]]);
});
