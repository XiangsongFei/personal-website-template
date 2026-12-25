// Pure contract and Worker gate checks for normal CI. Real PostgreSQL runs separately.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {runtime} from './runtime.mjs';
import {env} from './fixtures/product-text.mjs';
import {j6OwnerPath} from '../lib/publication/j6-release-contract.ts';
import {textPostgresBindings} from '../lib/publication/postgres-text.node.mjs';
import {readReviewInput,readTextStatus,rehearsalOrigin,textReviewPath} from '../lib/publication/text-review.ts';
import {jsonSQL} from '../scripts/s5/postgres-repository.mjs';

test('PG review requires three explicit visibility choices and a stable local address',()=>{
  const siteId=randomUUID();
  const input={siteId,revision:1,slug:'river-map',contact:false,email:true,links:false};
  assert.equal(readReviewInput(input,siteId,true).email,true);
  assert.throws(()=>readReviewInput(input,siteId,false));
  const {email,...old}=input;
  assert.throws(()=>readReviewInput(old,siteId,true));
  assert.throws(()=>readReviewInput(input,randomUUID(),true));
  for(const slug of ['admin','api','ab','xn--test','upperCase','a'.repeat(49),'abc/def','abc.test','x@y','abc\n']){
    assert.equal(rehearsalOrigin(slug),null);
    assert.throws(()=>readReviewInput({...input,slug},siteId,true));
  }
});

test('PG status rejects a changed site, origin, missing time or ambiguous visibility',()=>{
  const siteId=randomUUID(),now=new Date().toISOString();
  const status={siteId,revision:1,verifiedOrigin:rehearsalOrigin('local-owner'),
    sourceVersionId:randomUUID(),snapshotId:randomUUID()};
  const item={status,slug:'local-owner',email:false,links:true,contact:false,pendingChanges:true,
    changedAt:now,publishedAt:now};
  assert.equal(readTextStatus(item,siteId,true).slug,item.slug);
  for(const patch of [{slug:'other'},{status:{...status,siteId:randomUUID()}},{email:null},
    {changedAt:null},{publishedAt:'bad'},{status:{...status,verifiedOrigin:'https://example.invalid'}}])
    assert.throws(()=>readTextStatus({...item,...patch},siteId,true));
});

test('isolated RPC bindings separate verified owner and anonymous traffic',async()=>{
  const who={id:randomUUID(),sid:randomUUID()};
  let identity=who;
  const owners=[],visitors=[];
  const bindings=textPostgresBindings({identify:()=>identity,
    ownerQuery:async(...args)=>{owners.push(args);return {state:'unknown'};},
    visitorQuery:async host=>{visitors.push(host);return null;},
    reportError:(op,error)=>assert.fail(op+' '+error.name)});
  const owner=bindings.USERS_J6_OWNER_RPC,visitor=bindings.USERS_J6_PUBLIC_RELEASE;
  const endpoint='https://users.j6-owner-release.example.invalid/rpc/j6_owner_release';
  const projection='https://users.j6-projection.example.invalid/current';
  const req=(url,headers={})=>new Request(url,{method:'POST',headers,body:JSON.stringify({hostname:'alice.sites.example.test'})});
  assert.equal((await owner(req(endpoint))).status,200);
  assert.deepEqual(owners[0][0],{uid:who.id,sid:who.sid});
  identity=null;
  assert.equal((await owner(req(endpoint))).status,403);
  identity={...who,recovery:true};
  assert.equal((await owner(req(endpoint))).status,403);
  assert.equal((await owner(req(projection))).status,403);
  assert.equal((await visitor(req(projection,{cookie:'synthetic'}))).status,404);
  assert.equal((await visitor(req(endpoint))).status,404);
  assert.equal((await visitor(req(projection))).status,200);
  assert.deepEqual(visitors,['alice.sites.example.test']);
  assert.equal(owners.length,1);
});

test('local psql transport never interpolates user text into statement syntax',()=>{
  const data={zh:"O'Brien\n\\example\t",en:'A&B 語言'};
  const code=jsonSQL(data);
  const encoded=code.match(/^convert_from\(decode\('([0-9a-f]+)','hex'\),'UTF8'\)::jsonb$/);
  assert.ok(encoded);
  assert.deepEqual(JSON.parse(Buffer.from(encoded[1],'hex').toString()),data);
});

test('production mode refuses isolated PG owner and public routes even with candidate bindings',async t=>{
  let attempts=0;
  const blocked=()=>{attempts++;throw Error('unexpected binding call');};
  const worker=runtime({bindings:{...env,USERS_J6_OWNER_MODE:'text-postgres',
    USERS_J5_METADATA_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate',USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private'},
    serviceBindings:{USERS_J6_OWNER_RPC:blocked,USERS_J6_PUBLIC_RELEASE:blocked,USERS_J5_METADATA_RPC:blocked},
    outboundService:blocked});
  t.after(()=>worker.dispose());
  for(const path of [j6OwnerPath,textReviewPath,j6OwnerPath+'/receipt']){
    const res=await worker.dispatchFetch(env.USERS_APP_ORIGIN+path);
    assert.equal(res.status,404);
    await res.arrayBuffer();
  }
  assert.equal((await worker.dispatchFetch(rehearsalOrigin('test-owner'))).status,421);
  assert.equal(attempts,0);
});

test('the isolated appearance binding does not enable restore or method-pair APIs',async t=>{
  const {TEST_ORIGIN,TEST_KEY}=await import('./auth-fixture.mjs');
  let calls=0;
  const never=()=>{calls++;throw Error('unsupported operation reached the binding');};
  const worker=runtime({
    bindings:{USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:TEST_ORIGIN,
      USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic',USERS_J5_METADATA_MODE:'candidate',
      USERS_J6_OWNER_MODE:'text-postgres',USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},
    serviceBindings:{USERS_INTRODUCTION_RPC:never,USERS_RESUME_TEXT_RPC:never,USERS_J5_METADATA_RPC:never,
      USERS_J6_OWNER_RPC:never,USERS_J6_PUBLIC_RELEASE:never},
  });
  t.after(()=>worker.dispose());
  for(const path of ['/api/site-versions','/api/site-versions/receipt','/api/project-method-pairs']){
    const response=await worker.dispatchFetch(TEST_ORIGIN+path);
    assert.equal(response.status,404);
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.equal(await response.text(),'');
  }
  assert.equal((await worker.dispatchFetch(TEST_ORIGIN+'/api/appearance')).status,401);
  assert.equal(calls,0);
});
