// Run S5_PRODUCTION_BUILD=1 npm run build before testing. Use local-only bindings and block outbound traffic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {runtime} from '../runtime.mjs';
import {env} from '../fixtures/product-text.mjs';
import {managedMode} from '../../lib/site/managed-product.ts';
import {profile} from './profiles.mjs';

for(const role of ['personal','hr','ops']){
 test(role+' preserves only the intended language on an anonymous workspace visit',async t=>{
  const settings=profile(role),origin=settings.USERS_APP_ORIGIN;
  const calls=[];
  const worker=runtime({
   bindings:{...env,...settings,USERS_PRODUCT_TEXT_MODE:managedMode,
    USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13',USERS_PRODUCT_RPC_SECRET:randomBytes(32).toString('hex')},
   async outboundService(){calls.push('unexpected');return new Response(null,{status:503});}
  });
  t.after(async()=>{await worker.dispose();assert.deepEqual(calls,[])});
  const path=role==='hr'?'/dashboard/enterprise':'/dashboard/management';
  const visit=url=>worker.dispatchFetch(origin+url,{redirect:'manual'});
  if(role!=='personal'){
   const bookmark=await visit(path+'/?lang=en');
   assert.equal(bookmark.status,303);
   assert.equal(bookmark.headers.get('location'),path+'?lang=en');
  }
  for(const [query,locale] of [['?lang=en&create=classic','en'],['?lang=zh','zh'],['?lang=en&lang=zh',null],['?lang=fr',null],['',null]]){
   const result=await visit(path+query);
   assert.equal(result.status,303);
   const expected=role==='personal'||!locale?'/login':'/login?lang='+locale+(role==='hr'?'#enterprise':'');
   assert.equal(result.headers.get('location'),expected);
   assert.match(result.headers.get('cache-control'),/no-store/);
  }
 });
}
