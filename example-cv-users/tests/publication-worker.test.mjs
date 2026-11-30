import assert from 'node:assert/strict';
import test from 'node:test';
import {TEST_KEY,TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {request} from './helpers.mjs';
import {runtime} from './runtime.mjs';
import {publicationFixture} from './fixtures/publication-rpc.mjs';

const root='/api/sites/publication';
const scopeKey='X-Workspace-Draft-Scope';

async function signIn(miniflare,name){
  const context={mf:miniflare,jar:new Map()};
  assert.equal((await request(context,'login',{email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})).status,200);
  const cookie=[...context.jar].map(row=>row.join('=')).join('; ');
  const page=await miniflare.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
  return {context,cookie,scope:page.headers.get(scopeKey)};
}

function publicationRequest(miniflare,actor,{suffix='',body,headers={}}={}){
  return miniflare.dispatchFetch(TEST_ORIGIN+root+suffix,{
    method:body?'POST':'GET',headers:{Cookie:actor?.cookie??'',[scopeKey]:actor?.scope??'',
      ...(body?{Origin:TEST_ORIGIN,'Content-Type':'application/json'}:{}),...headers},
    ...(body?{body:JSON.stringify(body)}:{})});
}

test('private publication Worker validates authority and same-key durable receipts through the isolated binding',async t=>{
  const {miniflare,siteA,draft,basis,nativeHits,pointers,controls}=await publicationFixture();
  t.after(()=>miniflare.dispose());
  const call=(actor,input)=>publicationRequest(miniflare,actor,input);
  const alice=await signIn(miniflare,'a'),bob=await signIn(miniflare,'b');
  assert.equal((await call(null)).status,401);
  assert.equal((await call({...bob,scope:alice.scope})).status,409);
  assert.equal((await call(alice,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
  controls.hideSite=true;
  assert.deepEqual(await (await call(alice)).json(),{status:'no-site'});
  controls.hideSite=false;
  assert.equal(nativeHits.length,0);
  assert.equal((await (await call(alice)).json()).status,'unpublished');

  const body={siteId:siteA,command:{action:'publish',requestId:crypto.randomUUID(),publicationRevision:0,expected:basis,snapshotId:null}};
  assert.equal((await call(bob,{body})).status,403);
  assert.equal((await call(alice,{body,headers:{Origin:'https://untrusted.example.invalid'}})).status,403);
  controls.lose=true;
  const lost=await call(alice,{body});
  assert.equal(lost.status,503);
  assert.deepEqual(await lost.json(),{code:'COMMIT_UNKNOWN'});
  assert.equal(pointers.get(siteA).revision,1);
  const settled=await (await call(alice,{suffix:'/receipt',body})).json();
  assert.equal(settled.state,'confirmed');
  assert.equal(settled.receipt.requestId,body.command.requestId);
  assert.deepEqual(await (await call(alice,{body})).json(),settled);
  assert.equal(pointers.get(siteA).revision,1);
  assert.equal((await call(alice,{body:{...body,command:{...body.command,publicationRevision:1}}})).status,409);
  const neverSent={...body,command:{...body.command,requestId:crypto.randomUUID()}};
  assert.deepEqual(await (await call(alice,{suffix:'/receipt',body:neverSent})).json(),{state:'unknown'});
  controls.corrupt=true;
  assert.equal((await call(alice,{suffix:'/receipt',body})).status,503);
  controls.corrupt=false;
  const projection=await call(alice);
  assert.equal(projection.status,200);
  assert.equal(projection.headers.getSetCookie().length,0);
  for(const header of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])assert.match(projection.headers.get(header),/no-store/);
  const projected=await projection.json();
  assert.equal(projected.status,'published');
  assert.deepEqual(projected.review.en,{name:'Example portfolio',introduction:'This is the first saved example.'});
  assert.equal(projected.preview.snapshot.introduction.record.translations.zh,draft.introduction.record.translations.zh);
  assert.equal(projected.preview.snapshot.sections.find(row=>row.section==='profile').content.translations.en.avatarLabel,'');
  assert.equal((await (await call(bob)).json()).status,'unpublished');
  const withdraw={siteId:siteA,command:{action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:1}};
  assert.equal((await call(alice,{body:withdraw})).status,200);
  assert.equal((await (await call(alice)).json()).status,'withdrawn');
  controls.badStatus=true;
  assert.equal((await call(alice)).status,503);
  controls.badStatus=false;
  controls.deny=true;
  assert.equal((await call(alice,{suffix:'/receipt',body})).status,403);
  controls.deny=false;
  await request(alice.context,'logout',{});
  assert.equal((await call(alice)).status,401);
});

test('expired publication qualification and expired Auth session deny independently on the same Worker',async t=>{
  const started=Date.now();
  let now=started;
  const {miniflare,auth,siteA,basis,nativeHits,state,controls}=await publicationFixture({
    clock:()=>now,sessionLifetime:3_000,
  });
  t.after(()=>miniflare.dispose());
  const alice=await signIn(miniflare,'a');
  controls.qualificationExpiry.set(auth.ids.A,started+1_000);
  const call=input=>publicationRequest(miniflare,alice,input);
  const publish={siteId:siteA,command:{action:'publish',requestId:crypto.randomUUID(),
    publicationRevision:0,expected:basis,snapshotId:null}};
  const withdraw={siteId:siteA,command:{action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:1}};
  const operations=[{}, {body:withdraw}, {suffix:'/receipt',body:publish}];
  assert.equal((await call({body:publish})).status,200);
  const published=state(siteA);
  assert.equal(published.pointer.revision,1);
  assert.equal(published.receipts.length,1);
  assert.equal(published.events.length,1);
  assert.equal(published.outbox.length,1);

  now=started+1_000;
  const beforeQualificationExpiry=nativeHits.length;
  for(const input of operations){
    const response=await call(input);
    assert.equal(response.status,403);
    assert.deepEqual(await response.json(),{code:'BUSINESS_DENIED'});
    assert.match(response.headers.get('cache-control'),/no-store/);
  }
  assert.deepEqual(nativeHits.slice(beforeQualificationExpiry).map(hit=>hit.view),['status','submit','receipt']);
  assert.deepEqual(state(siteA),published);

  controls.qualificationExpiry.set(auth.ids.A,started+6_000);
  assert.equal((await call()).status,200);
  assert.equal((await call({suffix:'/receipt',body:publish})).status,200);
  const beforeSessionExpiry=nativeHits.length;
  now=started+3_000;
  for(const input of operations){
    const response=await call(input);
    assert.equal(response.status,401);
    assert.deepEqual(await response.json(),{code:'IDENTITY_REQUIRED'});
    assert.match(response.headers.get('cache-control'),/no-store/);
  }
  assert.equal(nativeHits.length,beforeSessionExpiry);
  assert.equal(auth.events.filter(event=>event.grant==='refresh_token').length,0);
  assert.deepEqual(state(siteA),published);
});

test('default Worker and production even with candidate bindings hold publication closed',async t=>{
  const defaultWorker=runtime();
  const production='https://admin.example-cv.com';
  const prod=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:'makwjnbubmrmopjhzror',
    USERS_SUPABASE_URL:'https://makwjnbubmrmopjhzror.supabase.co',USERS_APP_ORIGIN:production,USERS_PUBLISHABLE_KEY:TEST_KEY,
    USERS_INTRODUCTION_MODE:'synthetic',USERS_PUBLICATION_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'candidate'},serviceBindings:{
    USERS_INTRODUCTION_RPC:()=>assert.fail('production dispatched introduction'),
    USERS_PUBLICATION_RPC:()=>assert.fail('production dispatched publication'),
    USERS_PUBLICATION_PUBLIC_RPC:()=>assert.fail('production dispatched public publication'),
  }});
  t.after(async()=>{await defaultWorker.dispose();await prod.dispose();});
  assert.equal((await prod.dispatchFetch('https://alice.sites.example.test/')).status,421);
  for(const [worker,origin] of [[defaultWorker,TEST_ORIGIN],[prod,production]]){
    const result=await worker.dispatchFetch(origin+root);
    assert.equal(result.status,404);
    assert.match(result.headers.get('cache-control'),/no-store/);
  }
});
