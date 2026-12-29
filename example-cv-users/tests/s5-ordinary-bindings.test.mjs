// Exercise the compiled Worker, including the file dispatch before S5 authorization.
// All identities are synthetic. No storage connection or provider is used.
import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {productionFixture} from './fixtures/production-shaped.mjs';
import {runtime} from './runtime.mjs';
import {TARGET} from '../lib/config.ts';
import {TEST_KEY} from './auth-fixture.mjs';

const origin='https://admin.example-cv.com';
const base={
  USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:origin,
  USERS_SUPABASE_URL:'https://'+TARGET+'.supabase.co',USERS_CURRENT_PASSWORD_POLICY:'ON',
  USERS_PRODUCT_TEXT_MODE:'account-text-managed-v1',USERS_PRODUCT_RPC_SECRET:'c'.repeat(64),
  USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_PRIVATE_TEXT_HISTORY:'private-text-v1',
  USERS_S5_SITE_MODE:'workspace-v1',USERS_S5_PUBLISH_MODE:'self-publish-v1',
  USERS_AI_MODE:'account-text-meter-v1',USERS_AI_AUDIENCE:'all',USERS_AI_INLINE_FAST:'on',
  USERS_OWNER_AI_OPENAI_KEY:'sk-proj-SYNTHETIC_ONLY_DO_NOT_CALL',
};
const mode={USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1'};
const directory=productionFixture(after);
const matrix=[
  ['V82 recruitment without files',{USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13'},false,'text'],
  ['unapproved combined configuration remains closed',{...mode,USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13'},true],

  ['V70 without files',{},false,'text'],
  ['ordinary pair',mode,true,'ordinary'],
  ['missing mode',{},true],
  ['missing bucket',mode,false],
  ['incomplete bucket',{...mode,USERS_PRIVATE_FILE_R2:{get:true}},false],
  ['unsupported mode',{USERS_OWNER_FILE_MANAGED_MODE:'other'},true],
  ['history mode',{...mode,USERS_J5_METADATA_MODE:'managed-history-v1'},true],
  ['retired pilot',{...mode,USERS_S5_OWNER_PIN:'a'.repeat(64)},true],
  ['mixed legacy adapter',{...mode,USERS_OWNER_FILE_CATALOG_MODE:'owner-read-v1'},true],
  ['unapproved binding',{...mode,USERS_UNKNOWN:'unapproved'},true],
];
for(const [label,extra,bucket,profile] of matrix){
  test('S5 ordinary configuration: '+label,async t=>{
    const worker=runtime({bindings:{...base,...extra},
      r2Buckets:bucket?{USERS_PRIVATE_FILE_R2:'synthetic-s5-only'}:{}},directory);
    t.after(()=>worker.dispose());
    const get=async (path,method='GET')=>{
      const r=await worker.dispatchFetch(origin+path,{method,redirect:'manual'});
      await r.arrayBuffer();
      return r.status;
    };
    const publication=await get('/api/sites/publication/releases');
    const catalog=await get('/api/files');
    const history=await get('/api/files/history/latest');
    assert.equal(history,404);
    if(profile!=='ordinary'){
      assert.equal(await get('/api/files/upload','POST'),404);
      assert.equal(await get('/api/files/reference','POST'),404);
      assert.equal(await get('/dashboard/files'),404);
      assert.equal(await get('/dashboard/files','HEAD'),404);
    }
    if(profile){
      assert.ok([401,403].includes(publication),'publication requires login: '+publication);
      if(profile==='ordinary')assert.ok([401,403].includes(catalog),'catalog requires login: '+catalog);
      else assert.equal(catalog,404);
    }else{
      assert.equal(publication,404,'invalid S5 combination');
      assert.equal(catalog,404,'invalid configuration must not expose a file adapter');
    }
  });
}
