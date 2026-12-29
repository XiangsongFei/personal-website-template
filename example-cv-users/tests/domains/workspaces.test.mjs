import {test} from 'node:test';
import assert from 'node:assert/strict';
import {origins,workspaceOrigin,previewRoute} from '../../lib/workspace-origin.ts';
import {profile} from './profiles.mjs';
for(const role of ['personal','hr','ops']){
 test(role+' scoped landing and separate origins',()=>{
  const env=profile(role),origin=origins[role];
  assert.ok(workspaceOrigin(env));
  const route=path=>previewRoute(env,new Request(origin+path));
  if(role==='personal'){
   for(const p of ['/dashboard/enterprise','/dashboard/management','/dashboard','/dashboard/editor'])assert.equal(route(p),undefined);
  }else{
   assert.equal(workspaceOrigin({USERS_APP_ORIGIN:origin}),false);
   const dest=role==='hr'?'/dashboard/enterprise':'/dashboard/management';
   for(const path of ['/','/dashboard','/dashboard/'])assert.equal(route(path).headers.get('location'),dest);
   assert.equal(route('/dashboard?personal=1').headers.get('location'),origins.personal+'/dashboard?personal=1');
   for(const l of ['zh','en']){
    assert.equal(route('/dashboard?lang='+l+'&personal=1').headers.get('location'),origins.personal+'/dashboard?personal=1&lang='+l);
    assert.equal(route('/dashboard?personal=1&lang='+l).headers.get('location'),origins.personal+'/dashboard?personal=1&lang='+l);
   }
   assert.equal(route('/dashboard?personal=1&personal=1').headers.get('location'),dest);
   assert.equal(route(dest),undefined);
   assert.equal(route('/dashboard/editor').status,404);
   assert.equal(route('/dashboard?lang=en&extra=ignored').headers.get('location'),dest+'?lang=en');
  }
 });
}
test('contact confirmation routes only when explicitly enabled for the HR preview',()=>{
 for(const role of ['hr','ops']){
  const settings=profile(role),path=origins[role]+'/api/contact-exchange';
  const post=new Request(path,{method:'POST'});
  assert.equal(previewRoute(settings,post).status,404);
  const enabled={...settings,ECV_CONTACT_EXCHANGE:'confirmed-email-v1'};
  assert.equal(previewRoute(enabled,new Request(path)).status,404);
  assert.equal(previewRoute(enabled,new Request(path+'?other=1',{method:'POST'})).status,404);
  if(role==='hr')assert.equal(previewRoute(enabled,post),undefined);
  else assert.equal(previewRoute(enabled,post).status,404);
 }
});
