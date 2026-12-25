import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {runtime} from './runtime.mjs';
import {TEST_KEY,TEST_ORIGIN} from './auth-fixture.mjs';
import {env as production} from './fixtures/product-text.mjs';
import {configuration} from '../lib/config.ts';
import {managedPublishing} from '../lib/site/managed-publishing.ts';
import {managedMode} from '../lib/site/managed-product.ts';
import {productText} from '../lib/site/product-text.ts';
import {rehearsalOrigin,textReviewPath} from '../lib/publication/text-review.ts';

const secret=randomBytes(32).toString('hex');
const bindings={USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_APP_ORIGIN:TEST_ORIGIN,
  USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,
  USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRODUCT_TEXT_MODE:managedMode,
  USERS_S5_MANAGED_MODE:'signed-v1',USERS_PRODUCT_RPC_SECRET:secret};

test('signed mode is distinct from live product, files, legacy bindings and pilot configurations',()=>{
  assert.equal(productText(bindings).endpoint,bindings.USERS_SUPABASE_URL);
  for(const patch of [{USERS_MODE:'production'},production,{USERS_PROJECT_REF:production.USERS_PROJECT_REF},
    {USERS_SUPABASE_URL:production.USERS_SUPABASE_URL},{USERS_APP_ORIGIN:'https://example.invalid'},
    {USERS_PRODUCT_RPC_SECRET:undefined},{USERS_S5_MANAGED_MODE:'wrong'},{USERS_INTRODUCTION_MODE:'synthetic'},
    {USERS_PUBLICATION_PUBLIC_MODE:'candidate'},{USERS_J6_PUBLIC_RELEASE:{fetch}},{USERS_PRIVATE_FILE_R2:{}},
    {USERS_OWNER_DRAFT_TEXT_RPC:{fetch}},{USERS_PRODUCT_TEXT_RPC:{fetch}},{USERS_J5_METADATA_MODE:'candidate'}]){
    assert.ok(!managedPublishing({...bindings,...patch}));
  }
  for(const option of ['ownerAi','history','ownerFiles','ownerFileHistory']){
    assert.ok(!productText({...bindings,...production,USERS_MODE:'isolated',
      USERS_PRODUCT_TEXT_MODE:managedMode},{[option]:true}));
  }
});

test('private pilot denies production and unapproved endpoints before authentication',()=>{
  for(const patch of [production,bindings,{...bindings,USERS_PROJECT_REF:'a'.repeat(20)},
    {...bindings,USERS_S5_PRIVATE_UNTIL:String(Date.now()-1)}]){
    assert.throws(()=>configuration({...patch,USERS_MODE:'s5-private',USERS_APP_ORIGIN:'https://localhost:8795',
      USERS_S5_MANAGED_MODE:'signed-v1',USERS_S5_OWNER_PINS:'0'.repeat(64)}));
  }
});

test('mixed isolated settings fail closed without reaching an old owner or public projection',async t=>{
  let attempts=0;
  const never=()=>{attempts++;throw Error('unexpected RPC');};
  const mf=runtime({bindings:{...bindings,USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate',USERS_J6_OWNER_MODE:'candidate'},
    serviceBindings:{USERS_J6_PUBLIC_RELEASE:never,USERS_J6_OWNER_RPC:never},outboundService:never});
  t.after(()=>mf.dispose());
  for(const path of [TEST_ORIGIN+textReviewPath,rehearsalOrigin('alice'),rehearsalOrigin('alice')+'/en']){
    const result=await mf.dispatchFetch(path);
    assert.equal(result.status,503);
    assert.match(result.headers.get('cache-control'),/no-store/);
  }
  assert.equal(attempts,0);
});

test('signed visitor request sends only hostname to the fixed RPC with no credentials from the visitor',async t=>{
  const seen=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const {payload,proof}=JSON.parse(init.body);
    assert.ok(proof===createHmac('sha256',secret).update(payload).digest('hex'));
    const data=JSON.parse(payload);
    assert.equal(url,bindings.USERS_SUPABASE_URL+'/rest/v1/rpc/ecv_s5_public_v1');
    assert.equal(init.redirect,'manual');
    assert.equal(new Headers(init.headers).has('authorization'),false);
    assert.equal(new Headers(init.headers).has('cookie'),false);
    assert.equal(data.op,'s5_public');
    assert.deepEqual(Object.keys(data).sort(),['args','at','nonce','op','project','v']);
    assert.deepEqual(data.args,{hostname:'alice.sites.example.test'});
    seen.push(data.nonce);
    return Response.json({code:'PT404'},{status:404});
  });
  const {visitor,endpoint}=managedPublishing(bindings);
  const send=hostname=>visitor.fetch(endpoint+'/current',{method:'POST',redirect:'manual',body:JSON.stringify({hostname}),
    signal:AbortSignal.timeout(3000)});
  assert.equal((await send('admin.sites.example.test')).status,503);
  assert.equal((await send('alice.sites.example.test')).status,404);
  assert.equal((await send('alice.sites.example.test')).status,404);
  assert.equal(new Set(seen).size,2);
});

test('no file, history or sharing binding can piggyback on the signed text mode',()=>{
  for(const key of ['USERS_HISTORY_MODE','USERS_PRIVATE_ASSETS_MODE','USERS_PDF_SHARE_MODE','USERS_J6_PUBLIC_FILE',
    'USERS_PRIVATE_ASSET_CONTENT','USERS_HISTORY_RPC','USERS_OWNER_RELEASE_PUBLIC','USERS_OWNER_AI_OPENAI_KEY']){
    assert.equal(managedPublishing({...bindings,[key]:'candidate'}),undefined,key);
  }
});
