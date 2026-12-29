import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runtime} from './runtime.mjs';
import {TARGET} from '../lib/config.ts';
import {TEST_KEY} from './auth-fixture.mjs';
const origin='https://admin.example-cv.com';
test('explicit isolated profile admits all three authenticated routes without opening history',async t=>{
 const worker=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:origin,
 USERS_SUPABASE_URL:'https://'+TARGET+'.supabase.co',USERS_CURRENT_PASSWORD_POLICY:'ON',
 USERS_PRODUCT_TEXT_MODE:'account-text-managed-v1',USERS_PRODUCT_RPC_SECRET:'c'.repeat(64),
 USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_PRIVATE_TEXT_HISTORY:'private-text-v1',
 USERS_S5_SITE_MODE:'workspace-v1',USERS_S5_PUBLISH_MODE:'self-publish-v1',
 USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13',USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1',
 ECV_TEST_PAIR:'local-p325'},r2Buckets:{USERS_PRIVATE_FILE_R2:'synthetic-only'},
 outboundService:()=>{throw Error('No external calls in the profile contract');}});
 t.after(()=>worker.dispose());
 for(const path of ['/api/files','/api/sites/publication/releases','/api/recruitment','/api/files/history/latest']){
  const r=await worker.dispatchFetch(origin+path,{redirect:'manual'});await r.arrayBuffer();
  console.log(path,r.status);
  if(path.includes('history'))assert.equal(r.status,404);
  else if(path==='/api/recruitment')assert.ok([401,403,405].includes(r.status));
  else assert.ok([401,403].includes(r.status));
 }
});
